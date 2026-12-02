#!/usr/bin/env python3
"""EC-02 fanotify comparison listener (Human Decision 2026-11-04: Python 3 + ctypes direct fanotify syscall probe).

Run by the root controller OUTSIDE the execution unit; the untrusted target cannot reach this process or its
output (a root-owned 0600 file in the controller state). It installs inode marks on the expected target-artifact
files only, then reports every open / access event.

Lineage is hardened with FAN_REPORT_PIDFD: the kernel delivers a pidfd info record per event, so the reader does
not rely on the numeric PID alone (which can be reused). For each event the reader:
  * reads the pidfd from the FAN_EVENT_INFO_TYPE_PIDFD record (not metadata.pid);
  * rejects FAN_NOPIDFD / FAN_EPIDFD and a missing record (reliability NONE -> UNRESOLVED);
  * resolves the pidfd to a PID via /proc/self/fdinfo/<pidfd> and confirms the process is still alive
    (pidfd_send_signal(pidfd, 0)); a gone process is UNRESOLVED, never TARGET;
  * only then reads /proc/<pid>/cgroup "0::" and compares it to the unit cgroup.
A PID-only path is never emitted as authoritative. If FAN_REPORT_PIDFD is unavailable the listener fails closed
(ERROR PIDFD_NOT_AVAILABLE, non-zero exit). `--check-support` just probes support and prints PIDFD_SUPPORTED YES|NO.

Output grammar:
  READY
  EV <mask-hex> <TARGET|OTHER|UNRESOLVED> <PIDFD|NONE> <dev>:<ino> <sha256|NA> <PATH_IN_ARTIFACT_ROOT|PATH_OTHER|PATH_UNAVAILABLE>
  OVERFLOW | ERROR <TOKEN> | DONE <count>
Nothing is installed; no package is downloaded. Not a production engagement extractor.
"""
import argparse
import ctypes
import ctypes.util
import hashlib
import os
import select
import struct
import sys

FAN_CLASS_NOTIF = 0x0
FAN_CLOEXEC = 0x1
FAN_NONBLOCK = 0x2
FAN_REPORT_PIDFD = 0x00000080
FAN_MARK_ADD = 0x1
FAN_ACCESS = 0x1
FAN_OPEN = 0x20
FAN_OPEN_EXEC = 0x1000
FAN_Q_OVERFLOW = 0x4000
FANOTIFY_METADATA_VERSION = 3
FAN_EVENT_INFO_TYPE_PIDFD = 4
FAN_NOPIDFD = -1
FAN_EPIDFD = -2
AT_FDCWD = -100
# struct fanotify_event_metadata: event_len, vers, reserved, metadata_len, mask(u64), fd(s32), pid(s32)
META = struct.Struct("=IBBHQii")
INFO_HDR = struct.Struct("=BBH")  # info_type, pad, len
MAX_READ_BYTES = 16 * 1024 * 1024
# pidfd_send_signal syscall number (aarch64 = 424; the guest image is arm64, matching the B1 backend).
NR_PIDFD_SEND_SIGNAL = 424

_libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6", use_errno=True)


def out(line):
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


def fanotify_init(flags, event_flags):
    try:
        _libc.fanotify_init.argtypes = [ctypes.c_uint, ctypes.c_uint]
        _libc.fanotify_init.restype = ctypes.c_int
    except AttributeError:
        return -1
    return _libc.fanotify_init(flags, event_flags)


def pidfd_alive(pidfd):
    return _libc.syscall(NR_PIDFD_SEND_SIGNAL, pidfd, 0, 0, 0) == 0


def pid_of_pidfd(pidfd):
    try:
        with open("/proc/self/fdinfo/%d" % pidfd, "r") as f:
            for line in f:
                if line.startswith("Pid:"):
                    v = int(line.split()[1])
                    return v if v > 0 else None
    except (OSError, ValueError):
        return None
    return None


def cgroup_of(pid):
    try:
        with open("/proc/%d/cgroup" % pid, "r") as f:
            for line in f:
                if line.startswith("0::"):
                    return line[3:].rstrip("\n")
    except OSError:
        return None
    return None


def lineage_from_pidfd(pidfd, target_cgroup):
    """(lineage, reliability). Authoritative TARGET/OTHER only through a valid pidfd of a still-live process."""
    if pidfd is None or pidfd < 0:
        return "UNRESOLVED", "NONE"
    try:
        if not pidfd_alive(pidfd):
            return "UNRESOLVED", "NONE"
        pid = pid_of_pidfd(pidfd)
        if pid is None:
            return "UNRESOLVED", "NONE"
        cg = cgroup_of(pid)
        if cg is None:
            return "UNRESOLVED", "NONE"
        return ("TARGET" if cg == target_cgroup else "OTHER"), "PIDFD"
    finally:
        pass


def content_digest(fd):
    h = hashlib.sha256()
    total = 0
    try:
        os.lseek(fd, 0, os.SEEK_SET)
        while True:
            b = os.read(fd, 65536)
            if not b:
                return h.hexdigest()
            total += len(b)
            if total > MAX_READ_BYTES:
                return "NA"
            h.update(b)
    except OSError:
        return "NA"


def path_class(fd, artifact_root):
    try:
        p = os.readlink("/proc/self/fd/%d" % fd)
    except OSError:
        return "PATH_UNAVAILABLE"
    return "PATH_IN_ARTIFACT_ROOT" if p.startswith(artifact_root.rstrip("/") + "/") else "PATH_OTHER"


def parse_pidfd(buf, base, metadata_len, event_len):
    """Returns the pidfd from the FAN_EVENT_INFO_TYPE_PIDFD record, or None when absent / error."""
    off = base + metadata_len
    end = base + event_len
    while off + INFO_HDR.size <= end:
        info_type, _pad, ln = INFO_HDR.unpack_from(buf, off)
        if ln < INFO_HDR.size:
            return None
        if info_type == FAN_EVENT_INFO_TYPE_PIDFD and off + INFO_HDR.size + 4 <= end:
            (pidfd,) = struct.unpack_from("=i", buf, off + INFO_HDR.size)
            return pidfd
        off += ln
    return None


def check_support():
    fan = fanotify_init(FAN_CLASS_NOTIF | FAN_CLOEXEC | FAN_REPORT_PIDFD, os.O_RDONLY | os.O_CLOEXEC)
    if fan < 0:
        out("PIDFD_SUPPORTED NO")
        return 0
    os.close(fan)
    out("PIDFD_SUPPORTED YES")
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target-cgroup")
    ap.add_argument("--artifact-root")
    ap.add_argument("--stop-file")
    ap.add_argument("--max-events", type=int, default=10000)
    ap.add_argument("--check-support", action="store_true")
    ap.add_argument("mark", nargs="*")
    a = ap.parse_args()
    if a.check_support:
        return check_support()
    if not (a.target_cgroup and a.artifact_root and a.stop_file and a.mark):
        out("ERROR ARGS_MISSING")
        return 2

    try:
        _libc.fanotify_mark.argtypes = [ctypes.c_int, ctypes.c_uint, ctypes.c_uint64, ctypes.c_int, ctypes.c_char_p]
        _libc.fanotify_mark.restype = ctypes.c_int
    except AttributeError:
        out("ERROR SYSCALL_WRAPPER_MISSING")
        return 3
    # FAN_REPORT_PIDFD is required: without hardened lineage the listener is not authoritative, so fail closed.
    fan = fanotify_init(FAN_CLASS_NOTIF | FAN_CLOEXEC | FAN_NONBLOCK | FAN_REPORT_PIDFD, os.O_RDONLY | os.O_CLOEXEC)
    if fan < 0:
        out("ERROR PIDFD_NOT_AVAILABLE")
        return 3
    for p in a.mark:
        rc = _libc.fanotify_mark(fan, FAN_MARK_ADD, FAN_OPEN | FAN_ACCESS | FAN_OPEN_EXEC, AT_FDCWD, p.encode())
        if rc != 0:
            rc = _libc.fanotify_mark(fan, FAN_MARK_ADD, FAN_OPEN | FAN_ACCESS, AT_FDCWD, p.encode())
        if rc != 0:
            out("ERROR MARK_FAILED")
            return 3
    out("READY")

    count = 0
    overflow = False

    def drain():
        nonlocal count, overflow
        while True:
            try:
                buf = os.read(fan, 65536)
            except BlockingIOError:
                return True
            except OSError:
                out("ERROR READ_FAILED")
                return False
            if not buf:
                return True
            off = 0
            while off + META.size <= len(buf):
                event_len, vers, _r, metadata_len, mask, efd, _pid = META.unpack_from(buf, off)
                if vers != FANOTIFY_METADATA_VERSION or event_len < META.size or off + event_len > len(buf):
                    out("ERROR VERSION_MISMATCH")
                    return False
                pidfd = parse_pidfd(buf, off, metadata_len, event_len)
                off += event_len
                if mask & FAN_Q_OVERFLOW:
                    overflow = True
                    out("OVERFLOW")
                if efd < 0:
                    if pidfd is not None and pidfd >= 0:
                        os.close(pidfd)
                    continue
                try:
                    if count >= a.max_events:
                        if not overflow:
                            overflow = True
                            out("OVERFLOW")
                        continue
                    lin, rel = lineage_from_pidfd(pidfd, a.target_cgroup)
                    st = os.fstat(efd)
                    out("EV %x %s %s %d:%d %s %s" % (mask, lin, rel, st.st_dev, st.st_ino,
                                                     content_digest(efd), path_class(efd, a.artifact_root)))
                    count += 1
                finally:
                    os.close(efd)
                    if pidfd is not None and pidfd >= 0:
                        os.close(pidfd)

    while not os.path.exists(a.stop_file):
        r, _, _ = select.select([fan], [], [], 0.05)
        if r and not drain():
            return 4
    if not drain():
        return 4
    out("DONE %d" % count)
    return 0


if __name__ == "__main__":
    sys.exit(main())
