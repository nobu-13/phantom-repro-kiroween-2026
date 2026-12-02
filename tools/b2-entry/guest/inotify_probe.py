#!/usr/bin/env python3
"""EC-02 inotify listener: SUPPLEMENTAL ONLY, never authoritative (inotify reports no process identity).

Run by the root controller outside the execution unit (Python 3 + ctypes; nothing is installed). Watches the
artifact directories and reports open / access events of their files:

  READY | EV <relative-path> <IN_OPEN|IN_ACCESS> | OVERFLOW | ERROR <TOKEN> | DONE <count>
"""
import argparse
import ctypes
import ctypes.util
import os
import re
import select
import struct
import sys

IN_ACCESS = 0x1
IN_OPEN = 0x20
IN_Q_OVERFLOW = 0x4000
IN_ISDIR = 0x40000000
IN_NONBLOCK = 0x800
IN_CLOEXEC = 0x80000
EV = struct.Struct("=iIII")
SAFE = re.compile(r"^[A-Za-z0-9._/-]{1,512}$")


def out(line):
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--artifact-root", required=True)
    ap.add_argument("--stop-file", required=True)
    ap.add_argument("--max-events", type=int, default=10000)
    a = ap.parse_args()
    libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6", use_errno=True)
    try:
        libc.inotify_init1.argtypes = [ctypes.c_int]
        libc.inotify_add_watch.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_uint32]
    except AttributeError:
        out("ERROR SYSCALL_WRAPPER_MISSING")
        return 3
    fd = libc.inotify_init1(IN_NONBLOCK | IN_CLOEXEC)
    if fd < 0:
        out("ERROR INIT_FAILED")
        return 3
    root = a.artifact_root.rstrip("/")
    wds = {}
    for d, _dirs, _files in os.walk(root):
        wd = libc.inotify_add_watch(fd, d.encode(), IN_OPEN | IN_ACCESS)
        if wd < 0:
            out("ERROR MARK_FAILED")
            return 3
        wds[wd] = os.path.relpath(d, root)
    out("READY")
    count = 0

    def drain():
        nonlocal count
        while True:
            try:
                buf = os.read(fd, 65536)
            except BlockingIOError:
                return True
            except OSError:
                out("ERROR READ_FAILED")
                return False
            off = 0
            while off + EV.size <= len(buf):
                wd, mask, _cookie, ln = EV.unpack_from(buf, off)
                name = buf[off + EV.size: off + EV.size + ln].split(b"\0", 1)[0].decode("utf-8", "replace")
                off += EV.size + ln
                if mask & IN_Q_OVERFLOW:
                    out("OVERFLOW")
                    continue
                if not name or mask & IN_ISDIR or wd not in wds:
                    continue
                if count >= a.max_events:
                    out("OVERFLOW")
                    continue
                rel = os.path.normpath(os.path.join(wds[wd], name))
                rel = rel if SAFE.match(rel) else "_unrepresentable_"
                out("EV %s %s" % (rel, "IN_OPEN" if mask & IN_OPEN else "IN_ACCESS"))
                count += 1

    while not os.path.exists(a.stop_file):
        r, _, _ = select.select([fd], [], [], 0.05)
        if r and not drain():
            return 4
    if not drain():
        return 4
    out("DONE %d" % count)
    return 0


if __name__ == "__main__":
    sys.exit(main())
