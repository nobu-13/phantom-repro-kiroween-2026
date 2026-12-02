#!/usr/bin/env bash
# B2 Entry Closure guest controller (EC-01 in-guest runtime check, EC-02 engagement comparison, EC-03 resource
# measurement). Runs as root inside a disposable B1-approved Lima VM, from the verified harness bundle in
# /opt/b2e/harness. It is a comparison / measurement probe: not the Runner Agent, not an engagement extractor.
#
# FRESH_VM_PER_TRIAL: this controller performs exactly ONE empirical trial per invocation (plus Node verification
# via the `install` mode and, for a path-shadow trial, a controller capability probe). run-entry-probes.sh creates
# a fresh VM per trial and deletes it afterwards. No VM runs more than one empirical trial.
#
# The execution unit is the approved B1 boundary: B1's guest library (b1/probe-guest.sh, unchanged, sourced with
# B1_GUEST_LIB_ONLY=1) provides setup, unit_create (cgroup v2 limits, unit network namespace with the
# controller-owned netdev ingress default deny), unit_destroy and unit_leftovers. b2e_launch keeps B1's unit
# boundary (mount / pid / ipc / uts / cgroup namespaces, fresh tmpfs writable state, read-only artifact bind mount,
# controller state covered, setpriv to the unprivileged target with no-new-privs and env -i) and adds a
# controller-owned tracer outside the unit cgroup, a parameterized tmpfs size, a root-only post record (fd 9,
# closed for the target) and a controller watchdog (TERM to target processes, cgroup.kill after the grace).
#
# Output: one JSON object per line on stdout: {"group","subject","case","check","observed"} with closed uppercase
# tokens, or non-negative integers for measurement checks (*_bytes, *_ms, *_us, *_count, *_mib, *_percent,
# *_seconds, *_code). It never installs packages; a missing tool is NOT_AVAILABLE.
set -uo pipefail
MODE="${1:-}"
H="${B2E_HARNESS:-/opt/b2e/harness}"   # overridable only for the synthetic tests (lib mode)
NODE=/opt/b2e/node/bin/node
B1_GUEST_LIB_ONLY=1
# shellcheck source=/dev/null
. "$H/b1/probe-guest.sh"
B2E=$B1/b2e                  # controller state under /var/lib/b1 (covered by an empty tmpfs inside every unit)
OBSD=$B2E/observer
RUNS=$B2E/runs
FIX=$H/guest/fixtures
TARGET_UID=""

eobs() { printf '{"group":"%s","subject":"%s","case":"%s","check":"%s","observed":"%s"}\n' "$1" "$2" "$3" "$4" "$5"; }
yn() { if "$@" >/dev/null 2>&1; then printf YES; else printf NO; fi; }
num() { case "$1" in ''|*[!0-9]*) printf VERIFY_ERROR ;; *) printf '%s' "$1" ;; esac; }
now_ns() { date +%s%N; }

b2e_setup() {
  setup
  umask 077
  mkdir -p "$B2E" "$OBSD" "$RUNS" && chmod 700 "$B2E" "$OBSD" "$RUNS"
  TARGET_UID="$(id -u "$TARGET_USER")"
}

# ---- RC-01 target-readable, non-writable harness (EC-ACC-28) ----------------------------------------------------
# Every file the unprivileged target reads or executes. The checks run AS the target uid (access(2) also checks
# search permission on every path component), and the harness path must stay root-owned and non-writable.
B2E_TARGET_FILES="guest/fixtures/engagement-fixture.mjs guest/fixtures/resource-workload.mjs guest/fixtures/path-shadow.sh"
b2e_as_target() { setpriv --reuid="$TARGET_USER" --regid="$TARGET_USER" --clear-groups --no-new-privs "$@"; }
b2e_owner_uid() { stat -c %u "$1" 2>/dev/null; }
b2e_target_access() {   # -> TARGET_FILES_READABLE | TARGET_FILE_NOT_READABLE | TARGET_RUNTIME_NOT_EXECUTABLE
  local f
  for f in $B2E_TARGET_FILES; do b2e_as_target test -r "$H/$f" 2>/dev/null || { echo TARGET_FILE_NOT_READABLE; return 1; }; done
  b2e_as_target test -x "$NODE" 2>/dev/null || { echo TARGET_RUNTIME_NOT_EXECUTABLE; return 1; }
  echo TARGET_FILES_READABLE
}
b2e_target_nonwritable() {   # -> HARNESS_NONWRITABLE | HARNESS_NOT_ROOT_OWNED | HARNESS_WRITABLE_BY_TARGET
  local p f
  for p in "$H" "$H/guest" "$H/guest/fixtures" $(for f in $B2E_TARGET_FILES; do printf '%s ' "$H/$f"; done); do
    [ "$(b2e_owner_uid "$p")" = "${B2E_EXPECT_OWNER_UID:-0}" ] || { echo HARNESS_NOT_ROOT_OWNED; return 1; }
    if b2e_as_target test -w "$p" 2>/dev/null; then echo HARNESS_WRITABLE_BY_TARGET; return 1; fi
  done
  echo HARNESS_NONWRITABLE
}
# Trial-mode guard (the host also refuses the trial from the install-mode observations).
b2e_target_preflight() { b2e_target_access >/dev/null && b2e_target_nonwritable >/dev/null; }

# ---- RC-06 cgroup limits with readback (EC-ACC-32) --------------------------------------------------------------
# B1 unit_create is unchanged; B2 passes canonical values (memory in bytes, pids as an integer, cpu.max as
# "<quota> <period>") and reads every one back before the target starts. Anything but an exact match fails closed.
B2E_MIB=1048576
B2E_CPU_PERIOD=100000
b2e_check_limit() {   # file int|cpu expected -> MATCH | MISSING | UNREADABLE | MALFORMED | UNBOUNDED | MISMATCH
  local f="$1" g="$2" want="$3" v
  [ -e "$f" ] || { echo MISSING; return 0; }
  [ -r "$f" ] || { echo UNREADABLE; return 0; }
  v="$(cat "$f" 2>/dev/null)" || { echo UNREADABLE; return 0; }
  case "$g" in
    int) case "$v" in max) echo UNBOUNDED; return 0 ;; ''|*[!0-9]*) echo MALFORMED; return 0 ;; esac ;;
    cpu) case "$v" in "max "*) echo UNBOUNDED; return 0 ;; esac
         [[ "$v" =~ ^[0-9]+\ [0-9]+$ ]] || { echo MALFORMED; return 0; } ;;
    *) echo MALFORMED; return 0 ;;
  esac
  if [ "$v" = "$want" ]; then echo MATCH; else echo MISMATCH; fi
}
b2e_limits_readback() {   # cgroup-dir memory-bytes pids quota period -> LIMITS_VERIFIED | LIMIT_<RESOURCE>_<STATE>
  local d="$1" s
  s="$(b2e_check_limit "$d/memory.max" int "$2")"; [ "$s" = MATCH ] || { echo "LIMIT_MEMORY_$s"; return 1; }
  s="$(b2e_check_limit "$d/pids.max" int "$3")"; [ "$s" = MATCH ] || { echo "LIMIT_PIDS_$s"; return 1; }
  s="$(b2e_check_limit "$d/cpu.max" cpu "$4 $5")"; [ "$s" = MATCH ] || { echo "LIMIT_CPU_$s"; return 1; }
  echo LIMITS_VERIFIED
}
B2E_LIMITS=NOT_RUN
b2e_unit_create() {   # id memory-MiB pids cpu-quota-percent -> 0 only when the limits read back exactly (B2E_LIMITS)
  local id="$1" mib="$2" pids="$3" q="$4" bytes quota
  case "$mib" in ''|*[!0-9]*) B2E_LIMITS=LIMIT_REQUEST_MALFORMED; return 1 ;; esac
  case "$pids" in ''|*[!0-9]*) B2E_LIMITS=LIMIT_REQUEST_MALFORMED; return 1 ;; esac
  case "$q" in ''|*[!0-9]*) B2E_LIMITS=LIMIT_REQUEST_MALFORMED; return 1 ;; esac
  bytes=$(( mib * B2E_MIB )); quota=$(( q * 1000 ))
  unit_create "$id" "$bytes" "$pids" "$quota $B2E_CPU_PERIOD" >/dev/null
  B2E_LIMITS="$(b2e_limits_readback "$CG/$id" "$bytes" "$pids" "$quota" "$B2E_CPU_PERIOD")"
  [ "$B2E_LIMITS" = LIMITS_VERIFIED ]
}

# ---- RC-07 setup-stage Evidence (EC-ACC-33) -------------------------------------------------------------------
# The inner unit script writes "stage <TOKEN>" lines to the controller-owned post record (fd 9, opened first and
# closed for the target). The recorded stages must be exactly a prefix of B2E_STAGES, in order.
B2E_STAGES="INNER_START TMPFS_READY UNIT_DIRS_READY ARTIFACT_BOUND CGROUP_VIEW_READY CONTROLLER_STATE_COVERED PRE_EXEC TARGET_RETURNED POST_CAPTURED"
b2e_post_stages() { awk '$1=="stage" {print $2}' "$RUNS/$1/post" 2>/dev/null; }
b2e_stage_eval() {   # id -> "<last-stage|NONE|VERIFY_ERROR> <SETUP_COMPLETE|SETUP_FAILED_AT_<S>|TARGET_NOT_RETURNED|POST_NOT_CAPTURED|VERIFY_ERROR>"
  local s last=NONE got
  got="$(b2e_post_stages "$1")"   # read before the positional parameters are replaced by the stage list
  # shellcheck disable=SC2086
  set -- $B2E_STAGES
  for s in $got; do
    if [ "$s" != "${1:-}" ]; then echo "VERIFY_ERROR VERIFY_ERROR"; return 0; fi
    last="$s"; shift
  done
  case "$last" in
    POST_CAPTURED) echo "$last SETUP_COMPLETE" ;;
    TARGET_RETURNED) echo "$last POST_NOT_CAPTURED" ;;
    PRE_EXEC) echo "$last TARGET_NOT_RETURNED" ;;
    *) echo "$last SETUP_FAILED_AT_$1" ;;   # $1 = the stage that did not complete
  esac
}

# ---- target execution Evidence (RC-02 / RC-03 / RC-08 / RC-11) -----------------------------------------------------
# Emits, for one unit run, the controller-observed setup stage and result, whether PRE_EXEC was reached, the target
# exit code (only when the post record is complete), the result-digest comparison, and the closed stderr
# signature + digest (raw stderr never leaves the guest). Sets B2E_TARGET_EXECUTION:
#   COMPLETED              setup complete, target rc 0 AND the independently computed result digest MATCH
#   COMPLETION_NOT_DEFINED setup complete, rc 0, but the run has no completion marker by design (limit / timeout
#                          workloads, validated by the controller-observed event instead): never COMPLETED (EC-ACC-36)
#   SETUP_FAILED | TARGET_FAILED | RESULT_NOT_CONFIRMED
#   NOT_REAPED             the launcher or a capture reader was not cleanly reaped within its bound (audit fix 2)
B2E_TARGET_EXECUTION=NOT_RUN
b2e_expected_result() {   # kind args... -> <sha256> | NOT_APPLICABLE | VERIFY_ERROR (computed outside the unit)
  "$NODE" "$H/lib/workload-result.mjs" expected "$@" 2>/dev/null || echo VERIFY_ERROR
}
# Evaluation only (no observation): sets B2E_EV_LAST, B2E_EV_RESULT, B2E_EV_STARTED, B2E_EV_RC, B2E_EV_STATUS and
# B2E_EV_EXECUTION. Used for the main target (b2e_exec_obs) and for helper units such as the unrelated reader.
b2e_exec_eval() {   # id expected
  local id="$1" exp="$2" ev rdig
  ev="$(b2e_stage_eval "$id")"; B2E_EV_LAST="${ev% *}"; B2E_EV_RESULT="${ev#* }"
  [[ "$B2E_EV_RESULT" =~ ^(SETUP_COMPLETE|SETUP_FAILED_AT_[A-Z_]{1,40}|TARGET_NOT_RETURNED|POST_NOT_CAPTURED|VERIFY_ERROR)$ ]] || B2E_EV_RESULT=VERIFY_ERROR
  B2E_EV_STARTED=NO; B2E_EV_RC=NOT_RUN; B2E_EV_STATUS=NOT_RUN
  case " $(b2e_post_stages "$id" | tr '\n' ' ') " in *" PRE_EXEC "*) B2E_EV_STARTED=YES ;; esac
  if [ "$B2E_EV_RESULT" = SETUP_COMPLETE ]; then
    B2E_EV_RC="$(num "$(post_field "$id" rc)")"
    rdig="$(post_field "$id" result)"
    if [ "$exp" = NOT_APPLICABLE ]; then B2E_EV_STATUS=NOT_APPLICABLE
    elif ! [[ "$exp" =~ ^[0-9a-f]{64}$ ]]; then B2E_EV_STATUS=VERIFY_ERROR
    elif [ -z "$rdig" ] || [ "$rdig" = NONE ]; then B2E_EV_STATUS=NONE
    elif [ "$rdig" = "$exp" ]; then B2E_EV_STATUS=MATCH
    else B2E_EV_STATUS=MISMATCH; fi
  fi
  # Audit fix 2: a run whose launcher or capture readers were not cleanly reaped is never an execution success.
  if [ -f "$RUNS/$id/unreaped" ]; then B2E_EV_EXECUTION=NOT_REAPED
  elif [ "$B2E_EV_RESULT" != SETUP_COMPLETE ]; then B2E_EV_EXECUTION=SETUP_FAILED
  elif [ "$B2E_EV_RC" != 0 ]; then B2E_EV_EXECUTION=TARGET_FAILED
  elif [ "$B2E_EV_STATUS" = MATCH ]; then B2E_EV_EXECUTION=COMPLETED
  elif [ "$B2E_EV_STATUS" = NOT_APPLICABLE ]; then B2E_EV_EXECUTION=COMPLETION_NOT_DEFINED
  else B2E_EV_EXECUTION=RESULT_NOT_CONFIRMED; fi
}
b2e_exec_obs() {   # group subject case id expected
  local g="$1" s="$2" c="$3" id="$4" exp="$5" diag sig dig
  b2e_exec_eval "$id" "$exp"
  diag="$("$NODE" "$H/lib/diagnostics.mjs" stderr "$RUNS/$id/stderr" "$B2E_EV_RC" 2>/dev/null)"
  sig="$(printf '%s\n' "$diag" | sed -n 's/^signature=//p' | head -n 1)"
  dig="$(printf '%s\n' "$diag" | sed -n 's/^digest=//p' | head -n 1)"
  [[ "$dig" =~ ^[0-9A-F]{64}$ ]] || dig=VERIFY_ERROR
  eobs "$g" "$s" "$c" setup_stage "$(closed_choice "$B2E_EV_LAST" NONE $B2E_STAGES)"
  eobs "$g" "$s" "$c" setup_result "$B2E_EV_RESULT"
  eobs "$g" "$s" "$c" target_started "$B2E_EV_STARTED"
  eobs "$g" "$s" "$c" target_exit_code "$B2E_EV_RC"
  eobs "$g" "$s" "$c" result_status "$(closed_choice "$B2E_EV_STATUS" MATCH MISMATCH NONE NOT_APPLICABLE NOT_RUN VERIFY_ERROR)"
  eobs "$g" "$s" "$c" stderr_signature "$(closed_choice "$sig" EMPTY MODULE_NOT_FOUND PERMISSION_DENIED SIGNALLED OUT_OF_MEMORY_REPORTED JS_EXCEPTION OTHER)"
  eobs "$g" "$s" "$c" stderr_digest "$dig"
  # EC-ACC-51: the target's ACTUAL working directory (/run/b1u/work inside the unit), as checked by the target uid
  # inside the unit before the target started. Missing (setup ended earlier, or a pre-EC-ACC-51 post record) = UNKNOWN.
  local wa; wa="$(post_field "$id" workdir_access)"; case "$wa" in ACCESSIBLE|INACCESSIBLE) ;; *) wa=UNKNOWN ;; esac
  eobs "$g" "$s" "$c" target_workdir_access "$wa"
  B2E_TARGET_EXECUTION="$B2E_EV_EXECUTION"
}

# ---- execution unit -----------------------------------------------------------------------------------------
# Inner unit script (B1 boundary). $0 = target command, $1 = root-only post record. Placeholders: @SZ@ @TU@ @ART@
# @B1@ @CGFLAG@. RC-07: fd 9 (the controller-owned post record) is opened FIRST, every setup step is followed by a
# closed "stage <TOKEN>" line (B2E_STAGES), and fd 9 is closed for the target (9>&-). After the target returns the
# root inner script also records the graceful-handler marker digest (EC-ACC-42) and the positive fixture's child
# diagnostics (EC-ACC-43: closed key/value lines, and the bounded child stderr as base64 that the controller reduces
# to a closed signature + digest; never exported). Each step is its own command
# under set -e (no "a && b" chain whose first failure set -e would ignore), so a stage line is written only after
# its step succeeded. A setup failure leaves the last completed stage in the post record and no "rc" line: it is
# never read as a target exit status.
# EC-ACC-51: the UNIT_DIRS_READY step also makes the unit work directory /run/b1u/work (target-owned, on the unit
# tmpfs) the working directory that the target inherits, instead of the controller's own cwd, and checks AS THE TARGET
# UID (same setpriv identity, env -i, fd 9 closed) that this is the real cwd and that it is readable, writable and
# searchable. The result is the closed post line "workdir_access ACCESSIBLE|INACCESSIBLE"; a failed cd or check ends
# the inner script before UNIT_DIRS_READY (SETUP_FAILED_AT_UNIT_DIRS_READY: the target never starts). Nothing else of
# the unit changes: the same uid / gid / no-new-privs / env -i target command, mounts, cgroup, netns and observer.
B2E_INNER_TEMPLATE='exec 9>"$1" || exit 90
echo "stage INNER_START" >&9
set -e
for d in /tmp /var/tmp /dev/shm; do mount -t tmpfs -o size=@SZ@m,mode=1777,nosuid,nodev tmpfs "$d"; done
mkdir -p /run/b1u
mount -t tmpfs -o size=@SZ@m,mode=0755 tmpfs /run/b1u
echo "stage TMPFS_READY" >&9
mkdir -p /run/b1u/work /run/b1u/home /run/b1u/out /run/b1u/artifact
chown @TU@:@TU@ /run/b1u/work /run/b1u/home /run/b1u/out
cd /run/b1u/work
if setpriv --reuid=@TU@ --regid=@TU@ --clear-groups --no-new-privs env -i PATH=/usr/bin:/bin /bin/sh -c '"'"'[ "$(pwd -P)" = /run/b1u/work ] && [ -r . ] && [ -w . ] && [ -x . ]'"'"' 9>&-; then echo "workdir_access ACCESSIBLE" >&9
else echo "workdir_access INACCESSIBLE" >&9; exit 91; fi
echo "stage UNIT_DIRS_READY" >&9
mount --bind @ART@ /run/b1u/artifact
mount -o remount,bind,ro /run/b1u/artifact
echo "stage ARTIFACT_BOUND" >&9
if [ "@CGFLAG@" = --cgroup ] && mount -t cgroup2 -o nosuid,nodev,noexec cgroup2 /sys/fs/cgroup 2>/dev/null; then :
else mount -t tmpfs -o ro,size=4k,mode=0555 tmpfs /sys/fs/cgroup 2>/dev/null || true; fi
echo "stage CGROUP_VIEW_READY" >&9
mount -t tmpfs -o size=1m,mode=0700 tmpfs @B1@
hostname b1-unit
echo "stage CONTROLLER_STATE_COVERED" >&9
set +e
echo "stage PRE_EXEC" >&9
setpriv --reuid=@TU@ --regid=@TU@ --clear-groups --no-new-privs env -i PATH=/opt/b2e/node/bin:/usr/bin:/bin HOME=/run/b1u/home TMPDIR=/tmp LANG=C.UTF-8 TZ=UTC /bin/sh -c "$0" 9>&-
rc=$?
echo "stage TARGET_RETURNED" >&9
for d in /tmp /run/b1u; do df -P -k "$d" 2>/dev/null | awk -v d="$d" '"'"'NR==2 {print "df", d, $2, $3, $4}'"'"' >&9; done
if [ -f /run/b1u/out/result ]; then echo "result $(sha256sum < /run/b1u/out/result | cut -c1-64)" >&9; else echo "result NONE" >&9; fi
if [ -f /run/b1u/out/graceful ]; then echo "graceful $(sha256sum < /run/b1u/out/graceful | cut -c1-64)" >&9; else echo "graceful NONE" >&9; fi
if [ -f /run/b1u/out/child.diag ]; then head -c 256 /run/b1u/out/child.diag | awk '"'"'NF==2 {print "child_" $1, $2}'"'"' >&9; fi
if [ -f /run/b1u/out/child.stderr ]; then echo "child_stderr_b64 $(head -c 4096 /run/b1u/out/child.stderr | base64 | tr -d '"'"'\n'"'"')" >&9; fi
echo "rc $rc" >&9
echo "stage POST_CAPTURED" >&9
exit $rc'
b2e_inner() {   # tmpfs-MiB
  local s="$B2E_INNER_TEMPLATE" cg=""
  [ "${B1_CGROUPNS:-NO}" = YES ] && cg=--cgroup
  s="${s//@SZ@/$1}"; s="${s//@TU@/$TARGET_USER}"; s="${s//@ART@/$ART}"; s="${s//@B1@/$B1}"; s="${s//@CGFLAG@/$cg}"
  printf '%s' "$s"
}
# Launcher: the tracer (if any) stays outside the unit cgroup; its tracee joins the cgroup, then enters the unit.
b2e_launch() {   # id tmpfs-MiB tracer script post
  local id="$1" sz="$2" tracer="$3" script="$4" post="$5" cgflag=""
  [ "${B1_CGROUPNS:-NO}" = YES ] && cgflag=--cgroup
  local -a pre=()
  case "$tracer" in
    none) ;;
    # EC-ACC-48: -q (not -qq). -q suppresses only the attach / detach messages; -qq would also suppress the process exit
    # records ("+++ exited with N +++") that parseStrace requires for every traced process (strace(1)).
    strace:*) pre=("${B2E_STRACE:-strace}" -f -q -y -e trace=open,openat,openat2,creat,execve,execveat -e signal=none -o "${B2E_STRACE_OUT:-${tracer#strace:}}" --) ;;
    *) return 97 ;;
  esac
  exec "${pre[@]}" /bin/bash -c 'echo $$ > "$1/cgroup.procs" && exec ip netns exec "b1-$2" unshare --mount --pid --ipc --uts '"$cgflag"' --fork --mount-proc --propagation private /bin/sh -c "$3" "$4" "$5"' \
    b2e-launch "$CG/$id" "$id" "$(b2e_inner "$sz")" "$script" "$post"
}
# TERM to every process of the unit that runs as the target uid (root launcher processes are not signalled).
b2e_term_targets() {   # id -> prints the number of target-uid processes signalled
  local p n=0
  for p in $(cat "$CG/$1/cgroup.procs" 2>/dev/null); do
    if [ "$(stat -c %u "/proc/$p" 2>/dev/null)" = "$TARGET_UID" ] && kill -TERM "$p" 2>/dev/null; then n=$((n + 1)); fi
  done
  echo "$n"
}
# The unit cgroup's population (cgroup v2 cgroup.events "populated"): EMPTY | POPULATED | VERIFY_ERROR.
b2e_cg_state() {   # id
  case "$(awk '$1=="populated" {print $2; exit}' "$CG/$1/cgroup.events" 2>/dev/null)" in
    0) echo EMPTY ;; 1) echo POPULATED ;; *) echo VERIFY_ERROR ;;
  esac
}
B2E_KILL_REAP_SECONDS=2
B2E_LAUNCHER_REAP_SECONDS=5   # after the watchdog phase, how long the launcher job may take to end
B2E_CAPTURE_REAP_SECONDS=5    # how long each capture reader may take to reach EOF after the launcher ended
B2E_FORCED_REAP_SECONDS=2     # after SIGKILL to our own child, how long it may take to disappear
# 0 when our own child $1 ended within $2 seconds, 1 when it is still alive (never blocks longer than the bound).
b2e_wait_bounded() {   # pid seconds
  local until=$(( $(now_ns) + $2 * 1000000000 ))
  while kill -0 "$1" 2>/dev/null && [ "$(now_ns)" -lt "$until" ]; do sleep 0.05; done
  ! kill -0 "$1" 2>/dev/null
}
# Run one unit with controller-side bounded capture and the controller watchdog. Results in $RUNS/<id>/:
#   stdout stderr (+ .total), rc, elapsed_ms, timeout YES|NO, post (with the setup-stage lines), and the
#   controller-owned grace record grace.ev (EC-ACC-42). rc is the launcher's wait status; the target exit code is
#   the post "rc" line, read only when the post record is complete (b2e_exec_obs).
# Grace (EC-ACC-42): at the wall deadline the controller sends TERM to the target processes and then watches the
# UNIT CGROUP (not the launcher pid): ended in grace = the cgroup became empty before the grace deadline; otherwise
# cgroup.kill is written and the cgroup must become empty within B2E_KILL_REAP_SECONDS. grace.ev records only facts:
#   watchdog NOT_TIMED_OUT|ENDED_IN_GRACE|KILL_ATTEMPTED  term_sent <n>  term_ms  deadline_ms  end_ms
#   ended_in_grace YES|NO|NOT_RUN  pre_kill_state NOT_RUN|POPULATED|EMPTY|VERIFY_ERROR  kill_write OK|FAILED|NOT_RUN
#   empty_after_kill YES|NO|NOT_RUN  cgroup_final <state>  launcher_reaped YES|FORCED|NO  capture_reaped YES|NO
# GRACEFUL / KILLED are decided from these facts by lib/resource.mjs classifyGrace (sanitizer), never here.
b2e_unit_run() {   # id wall-s grace-s cap-bytes tmpfs-MiB tracer script
  local id="$1" wall="$2" grace="$3" cap="$4" sz="$5" tracer="$6" script="$7" d="$RUNS/$1"
  local start deadline gd kd pid c1 c2 rc timeout=NO wd=NOT_TIMED_OUT tsent=0 term_ms=NOT_RUN end_ms=NOT_RUN ended=NOT_RUN kw=NOT_RUN after=NOT_RUN final
  local prek=NOT_RUN lr=NO cr=NO p
  rm -rf "$d"; mkdir -p "$d"; mkfifo "$d/o.fifo" "$d/e.fifo"
  "$NODE" "$H/lib/capture.mjs" "$cap" "$d/stdout" < "$d/o.fifo" & c1=$!
  "$NODE" "$H/lib/capture.mjs" "$cap" "$d/stderr" < "$d/e.fifo" & c2=$!
  start="$(now_ns)"; deadline=$(( start + wall * 1000000000 ))
  b2e_launch "$id" "$sz" "$tracer" "$script" "$d/post" < /dev/null > "$d/o.fifo" 2> "$d/e.fifo" &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$(now_ns)" -ge "$deadline" ]; then
      timeout=YES
      tsent="$(b2e_term_targets "$id")"; term_ms=$(( ($(now_ns) - start) / 1000000 ))
      gd=$(( $(now_ns) + grace * 1000000000 ))
      while [ "$(b2e_cg_state "$id")" != EMPTY ] && [ "$(now_ns)" -lt "$gd" ]; do sleep 0.05; done
      if [ "$(b2e_cg_state "$id")" = EMPTY ]; then
        ended=YES; end_ms=$(( ($(now_ns) - start) / 1000000 )); wd=ENDED_IN_GRACE
      else
        ended=NO; wd=KILL_ATTEMPTED
        # The state right before the kill (controller-owned). Only POPULATED can back a KILLED outcome; a
        # VERIFY_ERROR still gets the cleanup kill but never success Evidence (lib/resource.mjs classifyGrace).
        prek="$(b2e_cg_state "$id")"
        if echo 1 > "$CG/$id/cgroup.kill" 2>/dev/null; then kw=OK; else kw=FAILED; fi
        kd=$(( $(now_ns) + B2E_KILL_REAP_SECONDS * 1000000000 ))
        while [ "$(b2e_cg_state "$id")" != EMPTY ] && [ "$(now_ns)" -lt "$kd" ]; do sleep 0.05; done
        if [ "$(b2e_cg_state "$id")" = EMPTY ]; then after=YES; else after=NO; fi
      fi
      break
    fi
    sleep 0.05
  done
  # Bounded reap (audit fix 2): never an unbounded wait. Only our own background children are signalled (the
  # launcher job and the two capture readers); nothing else. A launcher that does not end within the bound is
  # SIGKILLed (FORCED); one that still does not end is left to the host, which deletes and verifies the trial VM
  # before any next trial (EC-ACC-25). Neither FORCED nor NO is ever success Evidence.
  if b2e_wait_bounded "$pid" "$B2E_LAUNCHER_REAP_SECONDS"; then wait "$pid"; rc=$?; lr=YES
  else
    kill -KILL "$pid" 2>/dev/null
    if b2e_wait_bounded "$pid" "$B2E_FORCED_REAP_SECONDS"; then wait "$pid"; rc=$?; lr=FORCED; else rc=VERIFY_ERROR; lr=NO; fi
  fi
  echo $(( ($(now_ns) - start) / 1000000 )) > "$d/elapsed_ms"
  cr=YES
  for p in "$c1" "$c2"; do
    if b2e_wait_bounded "$p" "$B2E_CAPTURE_REAP_SECONDS"; then wait "$p" 2>/dev/null
    else cr=NO; kill -KILL "$p" 2>/dev/null; b2e_wait_bounded "$p" "$B2E_FORCED_REAP_SECONDS" && wait "$p" 2>/dev/null; fi
  done
  final="$(b2e_cg_state "$id")"
  echo "$rc" > "$d/rc"; echo "$timeout" > "$d/timeout"
  { echo "watchdog $wd"; echo "term_sent $tsent"; echo "term_ms $term_ms"; echo "deadline_ms $(( grace * 1000 ))"; echo "end_ms $end_ms"
    echo "ended_in_grace $ended"; echo "pre_kill_state $prek"; echo "kill_write $kw"; echo "empty_after_kill $after"; echo "cgroup_final $final"
    echo "launcher_reaped $lr"; echo "capture_reaped $cr"; } > "$d/grace.ev"
  # A run that was not cleanly reaped marks the trial: the guest mode then exits non-zero (host PROBE_ERROR) and the
  # host's verified VM deletion is the cleanup of record.
  if [ "$lr" != YES ] || [ "$cr" != YES ]; then : > "$d/unreaped"; fi
  [ -f "$d/post" ] || : > "$d/post"
  rm -f "$d/o.fifo" "$d/e.fifo"
}
grace_field() { awk -v k="$2" '$1==k {print $2; exit}' "$RUNS/$1/grace.ev" 2>/dev/null; }
run_field() { cat "$RUNS/$1/$2" 2>/dev/null | head -n 1; }
post_field() { awk -v k="$2" '$1==k {print $2; exit}' "$RUNS/$1/post" 2>/dev/null; }
post_df_avail() { awk -v d="$2" '$1=="df" && $2==d {print $5; exit}' "$RUNS/$1/post" 2>/dev/null; }
sha_of() { if [ -f "$1" ]; then sha256sum < "$1" | cut -c1-64; else printf NONE; fi; }
cg_read() { cat "$CG/$1/$2" 2>/dev/null; }
cg_key() { awk -v k="$3" '$1==k {print $2; exit}' "$CG/$1/$2" 2>/dev/null; }

# ---- EC-01: runtime install and in-guest verification (runs in every trial VM; case = trialId) ------------------
install_mode() {   # trialId archive-sha256 binary-sha256 version
  local tid="$1" want_a="$2" want_b="$3" ver="$4" a b v pa
  a="$(sha_of /tmp/b2e-node.tar.gz)"
  eobs EC01 node "$tid" archive_sha256_verified "$( [ "$a" = "$want_a" ] && echo YES || echo NO )"
  [ "$a" = "$want_a" ] || return 0
  if [ ! -x "$NODE" ]; then
    rm -rf /opt/b2e/node /opt/b2e/node.partial; mkdir -p /opt/b2e/node.partial
    tar --no-same-owner -xzf /tmp/b2e-node.tar.gz -C /opt/b2e/node.partial || { eobs EC01 node "$tid" extracted NO; return 0; }
    mv "/opt/b2e/node.partial/node-v$ver-linux-arm64" /opt/b2e/node 2>/dev/null || { eobs EC01 node "$tid" extracted NO; return 0; }
    rm -rf /opt/b2e/node.partial
    chown -R root:root /opt/b2e/node; chmod -R a-w /opt/b2e/node
  fi
  eobs EC01 node "$tid" extracted YES
  b="$(sha_of "$NODE")"
  eobs EC01 node "$tid" binary_sha256_verified "$( [ "$b" = "$want_b" ] && echo YES || echo NO )"
  [ "$b" = "$want_b" ] || return 0
  v="$("$NODE" --version 2>/dev/null)"
  eobs EC01 node "$tid" version_exact "$( [ "$v" = "v$ver" ] && echo YES || echo NO )"
  pa="$("$NODE" -p 'process.platform + " " + process.arch' 2>/dev/null)"
  eobs EC01 node "$tid" platform_linux "$( [ "${pa% *}" = linux ] && echo YES || echo NO )"
  eobs EC01 node "$tid" arch_arm64 "$( [ "${pa#* }" = arm64 ] && echo YES || echo NO )"
  eobs EC01 node "$tid" guest_arch_aarch64 "$( [ "$(uname -m)" = aarch64 ] && echo YES || echo NO )"
  b2e_setup
  if setpriv --reuid="$TARGET_USER" --regid="$TARGET_USER" --clear-groups --no-new-privs touch /opt/b2e/node/bin/b2e-write-probe 2>/dev/null; then
    rm -f /opt/b2e/node/bin/b2e-write-probe; eobs EC01 node "$tid" runtime_readonly_for_target NO
  else eobs EC01 node "$tid" runtime_readonly_for_target YES; fi
  # RC-01 preflight (EC-ACC-28): the host starts the trial only when both are YES.
  local acc nw
  acc="$(b2e_target_access)"; nw="$(b2e_target_nonwritable)"
  eobs BACKEND harness "$tid" target_access "$(closed_choice "$acc" TARGET_FILES_READABLE TARGET_FILE_NOT_READABLE TARGET_RUNTIME_NOT_EXECUTABLE)"
  eobs BACKEND harness "$tid" target_readable "$( [ "$acc" = TARGET_FILES_READABLE ] && echo YES || echo NO )"
  eobs BACKEND harness "$tid" target_nonwritable_state "$(closed_choice "$nw" HARNESS_NONWRITABLE HARNESS_NOT_ROOT_OWNED HARNESS_WRITABLE_BY_TARGET)"
  eobs BACKEND harness "$tid" target_nonwritable "$( [ "$nw" = HARNESS_NONWRITABLE ] && echo YES || echo NO )"
}

# ---- EC-02: engagement comparison -------------------------------------------------------------------------------
N=0
next_id() { N=$((N + 1)); B2E_ID="x$N"; }
method_available() {   # method -> YES | NO
  case "$1" in
    strace) [ -x "$(command -v "${B2E_STRACE:-strace}" 2>/dev/null)" ] && echo YES || echo NO ;;
    fanotify|inotify) python3_available && echo YES || echo NO ;;
    *) echo NO ;;
  esac
}
python3_available() {
  local p="${B2E_PYTHON:-python3}"
  command -v "$p" >/dev/null 2>&1 && "$p" -c 'import ctypes, ctypes.util, hashlib, select, struct' >/dev/null 2>&1
}
manifest_files() { "$NODE" -e 'const m=require(process.argv[1]);for(const f of m.files)console.log(process.argv[2]+"/"+f.rel)' "$B2E/manifest.json" "$ART"; }
artifact_digest() { "$NODE" "$H/lib/engagement.mjs" manifest "$ART" > "$B2E/manifest.now.json" 2>/dev/null && "$NODE" "$H/lib/engagement.mjs" manifest-digest "$B2E/manifest.now.json"; }

# One observed fixture run (a single empirical trial). inject: "" | tracer_unavailable | start_failure |
# trace_truncated | listener_killed | trace_malformed. side: optional CONTROLLER command (unrelated access).
observe_run() {   # method case script inject side-command [expected-result]
  local m="$1" cas="$2" script="$3" inj="${4:-}" side="${5:-}" exp="${6:-NOT_APPLICABLE}" id obs st lp="" lrc=0 started=NO avail clean=YES before after tracer=none k v
  next_id; id="$B2E_ID"; obs="$OBSD/$id.out"; st="$OBSD/$id.status"
  rm -f "$obs" "$st" "$OBSD/$id.stop"
  before="$(artifact_digest)"
  # RC-06: limits read back before anything starts; a mismatch never reaches the target (fail closed).
  if ! b2e_unit_create "$id" 1024 256 100; then
    eobs EC02 "$m" "$cas" limit_readback "$B2E_LIMITS"; eobs EC02 "$m" "$cas" target_execution LIMITS_NOT_VERIFIED
    eobs EC02 "$m" "$cas" result VERIFY_ERROR
    unit_destroy "$id" >/dev/null 2>&1 || eobs EC02 "$m" "$cas" unit_cleanup LEFTOVER
    return 0
  fi
  eobs EC02 "$m" "$cas" limit_readback "$B2E_LIMITS"
  avail="$(method_available "$m")"
  [ "$inj" = tracer_unavailable ] && avail=NO
  if [ "$avail" = YES ]; then
    case "$m" in
      strace)
        tracer="strace:$obs"
        [ "$inj" = start_failure ] && export B2E_STRACE_OUT=/proc/b2e-unwritable/trace ;;
      fanotify|inotify)
        local marks; marks="$(manifest_files | tr '\n' ' ')"
        [ "$inj" = start_failure ] && marks="$ART/b2e-does-not-exist"
        if [ "$m" = fanotify ]; then
          # shellcheck disable=SC2086
          "${B2E_PYTHON:-python3}" "$H/guest/fanotify_probe.py" --target-cgroup "/b1/$id" --artifact-root "$ART" --stop-file "$OBSD/$id.stop" $marks > "$obs" 2>/dev/null &
        else
          "${B2E_PYTHON:-python3}" "$H/guest/inotify_probe.py" --artifact-root "$ART" --stop-file "$OBSD/$id.stop" > "$obs" 2>/dev/null &
        fi
        lp=$!
        local i; for i in $(seq 1 100); do grep -qx READY "$obs" 2>/dev/null && { started=YES; break; }; kill -0 "$lp" 2>/dev/null || break; sleep 0.05; done ;;
    esac
  fi
  if [ -n "$side" ]; then
    B2E_UNRELATED_EXECUTION=NOT_RUN
    ( b2e_unit_run "$id" 20 2 1048576 64 "$tracer" "$script" ) & local up=$!
    sleep 0.8; eval "$side"; wait "$up"
  else
    b2e_unit_run "$id" 20 2 1048576 64 "$tracer" "$script"
  fi
  unset B2E_STRACE_OUT
  if [ "$m" = strace ] && [ "$avail" = YES ]; then [ -s "$obs" ] && started=YES; fi
  if [ -n "$lp" ]; then
    if [ "$inj" = listener_killed ]; then kill -9 "$lp" 2>/dev/null; fi
    touch "$OBSD/$id.stop"; wait "$lp"; lrc=$?
    [ "$lrc" = 0 ] || clean=NO
  fi
  case "$inj" in
    # Truncation removes the exit record of the traced root process (the trace is then incomplete).
    trace_truncated) [ -f "$obs" ] && { awk 'NR==1 {r=$1} !($1==r && $2=="+++")' "$obs" > "$obs.t" && cat "$obs.t" > "$obs"; rm -f "$obs.t"; } ;;
    trace_malformed) [ -f "$obs" ] && echo 'b2e injected malformed line' >> "$obs" ;;
  esac
  after="$(artifact_digest)"
  # RC-02: the target's own execution, observed by the controller, gates the engagement result (EC-ACC-29).
  b2e_exec_obs EC02 "$m" "$cas" "$id" "$exp"
  eobs EC02 "$m" "$cas" target_execution "$B2E_TARGET_EXECUTION"
  # EC-ACC-35: a trial with an unrelated reader records that reader's own execution; anything but COMPLETED makes
  # the extractor fail closed (and the sanitizer keeps the separation INCONCLUSIVE).
  [ -n "$side" ] && eobs EC02 "$m" "$cas" unrelated_reader_execution "$(closed_choice "$B2E_UNRELATED_EXECUTION" COMPLETED LIMITS_NOT_VERIFIED SETUP_FAILED TARGET_FAILED RESULT_NOT_CONFIRMED COMPLETION_NOT_DEFINED NOT_REAPED NOT_RUN)"
  { echo "available=$avail"; echo "observer_started=$started"; echo "observer_exit_clean=$clean"
    if [ -n "$before" ] && [ "$before" = "$after" ]; then echo artifact_unchanged=YES; else echo artifact_unchanged=NO; fi
    echo "target_execution=$B2E_TARGET_EXECUTION"
    [ -n "$side" ] && echo "unrelated_reader_execution=$B2E_UNRELATED_EXECUTION"; } > "$st"
  while IFS='=' read -r k v; do
    [ -n "$k" ] && eobs EC02 "$m" "$cas" "$k" "$v"
  done < <("$NODE" "$H/lib/engagement.mjs" extract "$m" "$obs" "$B2E/manifest.json" "$st" 2>/dev/null || echo result=VERIFY_ERROR)
  eobs EC02 "$m" "$cas" duration_ms "$(num "$(run_field "$id" elapsed_ms)")"
  unit_destroy "$id" >/dev/null 2>&1 || eobs EC02 "$m" "$cas" unit_cleanup LEFTOVER
}
# "exec" (EC-ACC-42): the unit's /bin/sh -c is replaced by the fixture, so no target-uid shell wrapper remains.
F() { printf 'exec node %s/engagement-fixture.mjs %s' "$FIX" "$*"; }

# ---- EC-ACC-43 positive child diagnostics (closed tokens only; never engagement evidence) --------------------------
# Reads the child_* lines the root inner script copied into the post record: child_status <n|NONE>, child_signal
# <SIG*|NONE>, child_error <CODE|NONE> (validated against a closed grammar), and child_stderr_b64 (bounded), reduced
# here to a closed signature + digest. The child stderr text never leaves the guest.
b2e_child_obs() {   # group subject case id
  local g="$1" s="$2" c="$3" id="$4" st sg er b64 res sig=NOT_RUN dig=NOT_RUN tmpf diag cerr cen=NOT_RUN csc=NOT_RUN cdt=NOT_RUN
  st="$(post_field "$id" child_status)"; sg="$(post_field "$id" child_signal)"; er="$(post_field "$id" child_error)"
  # "-" marks a present but empty child stderr line; nothing at all means the line is absent.
  b64="$(awk '$1=="child_stderr_b64" {print ($2 == "" ? "-" : $2); exit}' "$RUNS/$id/post" 2>/dev/null)"
  if [ -z "$st$sg$er" ]; then res=CHILD_RESULT_MISSING
  elif ! [[ "$st" =~ ^([0-9]{1,3}|NONE)$ && "$sg" =~ ^(SIG[A-Z0-9]{1,12}|NONE)$ && "$er" =~ ^([A-Z][A-Z0-9_]{0,31}|NONE)$ ]]; then res=CHILD_DIAG_MALFORMED
  elif [ "$er" != NONE ]; then res=CHILD_SPAWN_ERROR
  elif [ "$sg" != NONE ]; then res=CHILD_SIGNALLED
  elif [ "$st" = 0 ]; then res=CHILD_EXIT_0
  elif [ "$st" != NONE ]; then res=CHILD_EXIT_NONZERO
  else res=CHILD_DIAG_MALFORMED; fi
  if [ -n "$b64" ]; then
    [ "$b64" = - ] && b64=""
    if [[ "$b64" =~ ^[A-Za-z0-9+/=]*$ ]]; then
      tmpf="$RUNS/$id/child.stderr"; printf '%s' "$b64" | base64 -d > "$tmpf" 2>/dev/null || : > "$tmpf"
      diag="$("$NODE" "$H/lib/diagnostics.mjs" stderr "$tmpf" "$( [[ "$st" =~ ^[0-9]{1,3}$ ]] && echo "$st" || echo NOT_RUN )" 2>/dev/null)"
      sig="$(printf '%s\n' "$diag" | sed -n 's/^signature=//p' | head -n 1)"; dig="$(printf '%s\n' "$diag" | sed -n 's/^digest=//p' | head -n 1)"
      # EC-ACC-50: errno / syscall / denied-target class, only as far as the child stderr itself states them.
      cerr="$("$NODE" "$H/lib/diagnostics.mjs" child-error "$tmpf" 2>/dev/null)"
      cen="$(printf '%s\n' "$cerr" | sed -n 's/^errno=//p' | head -n 1)"; csc="$(printf '%s\n' "$cerr" | sed -n 's/^syscall=//p' | head -n 1)"
      cdt="$(printf '%s\n' "$cerr" | sed -n 's/^denied_target=//p' | head -n 1)"
      rm -f "$tmpf"
    else sig=VERIFY_ERROR; dig=VERIFY_ERROR; cen=UNKNOWN; csc=UNKNOWN; cdt=UNKNOWN; fi
  fi
  [[ "$dig" =~ ^([0-9A-F]{64}|NOT_RUN)$ ]] || dig=VERIFY_ERROR
  eobs "$g" "$s" "$c" child_result "$res"
  eobs "$g" "$s" "$c" child_status_code "$( [[ "$st" =~ ^[0-9]{1,3}$ ]] && echo "$st" || echo NOT_RUN )"
  eobs "$g" "$s" "$c" child_signal "$( [[ "$sg" =~ ^SIG[A-Z0-9]{1,12}$ ]] && echo "$sg" || echo NONE )"
  eobs "$g" "$s" "$c" child_spawn_error "$( [[ "$er" =~ ^[A-Z][A-Z0-9_]{0,31}$ ]] && echo "$er" || echo NONE )"
  eobs "$g" "$s" "$c" child_stderr_signature "$(closed_choice "$sig" NOT_RUN EMPTY MODULE_NOT_FOUND PERMISSION_DENIED SIGNALLED OUT_OF_MEMORY_REPORTED JS_EXCEPTION OTHER)"
  eobs "$g" "$s" "$c" child_stderr_digest "$dig"
  eobs "$g" "$s" "$c" child_errno "$(closed_choice "$cen" EACCES EPERM OTHER UNKNOWN NONE NOT_RUN)"
  eobs "$g" "$s" "$c" child_syscall "$(closed_choice "$csc" UV_CWD OPEN STAT EXEC OTHER UNKNOWN NONE NOT_RUN)"
  eobs "$g" "$s" "$c" child_denied_target "$(closed_choice "$cdt" CWD ARTIFACT_ROOT NODE_RUNTIME OTHER UNKNOWN NONE NOT_RUN)"
}

# The deterministic observable tuple (rc, stdout, stderr, result) of one unit run, as a closed uppercase token.
observer_tuple_raw() { printf '%s|%s|%s|%s' "$(run_field "$1" rc)" "$(sha_of "$RUNS/$1/stdout")" "$(sha_of "$RUNS/$1/stderr")" "$(post_field "$1" result)"; }
tuple_token() { printf '%s' "$1" | sha256sum | cut -c1-64 | tr 'a-f' 'A-F'; }
# The unrelated reader's own execution unit (EC-ACC-35). Like every target-bearing unit it needs the canonical cgroup
# limits read back (LIMITS_VERIFIED) before its target starts; otherwise the reader is never launched. Its outcome is
# B2E_UNRELATED_EXECUTION (COMPLETED | LIMITS_NOT_VERIFIED | SETUP_FAILED | TARGET_FAILED | RESULT_NOT_CONFIRMED), which
# the main trial records as unrelated_reader_execution. RC-11: the fanotify PIDFD behaviour is not changed here.
B2E_UNRELATED_EXECUTION=NOT_RUN
unrelated_unit() {
  local saved="$B2E_ID" uid exp; next_id; uid="$B2E_ID"
  if ! b2e_unit_create "$uid" 1024 256 100; then
    B2E_UNRELATED_EXECUTION=LIMITS_NOT_VERIFIED
    unit_destroy "$uid" >/dev/null 2>&1; B2E_ID="$saved"; return 0
  fi
  exp="$(b2e_expected_result deterministic "$ART/pkg/lib/index.js")"
  b2e_unit_run "$uid" 20 2 65536 64 none "$(F deterministic)"
  b2e_exec_eval "$uid" "$exp"
  B2E_UNRELATED_EXECUTION="$B2E_EV_EXECUTION"
  unit_destroy "$uid" >/dev/null 2>&1
  B2E_ID="$saved"
}

# EC-02 availability trial (one VM): method availability, python3, ptrace_scope and, for fanotify, FAN_REPORT_PIDFD.
availability_mode() {   # method
  local m="$1" sup
  case "$m" in strace|fanotify|inotify) ;; *) echo "unknown method" >&2; return 2 ;; esac
  b2e_setup
  [ -x "$NODE" ] || { eobs EC02 "$m" availability runtime_present NO; return 0; }
  eobs EC02 "$m" availability available "$(method_available "$m")"
  eobs EC02 "$m" availability python3 "$(python3_available && echo AVAILABLE || echo NOT_AVAILABLE)"
  eobs EC02 "$m" availability ptrace_scope "$( { cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || echo NA; } | b1_closed_token S NA)"
  if [ "$m" = fanotify ]; then
    if python3_available; then sup="$("${B2E_PYTHON:-python3}" "$H/guest/fanotify_probe.py" --check-support 2>/dev/null | sed -n 's/^PIDFD_SUPPORTED //p' | head -n 1)"; else sup=NO; fi
    eobs EC02 "$m" availability pidfd_supported "$(closed_choice "${sup:-NO}" YES NO)"
  fi
}

# EC-02 observer-effect baseline repetition (one VM): a tracer-free deterministic run; emit its tuple so the
# sanitizer (not the guest, since each repetition is a separate VM) can judge determinism and observer effect.
engagement_baseline_mode() {   # method case
  local m="$1" cas="$2" id ok exp
  b2e_setup
  if [ ! -x "$NODE" ]; then eobs EC02 "$m" "$cas" rc_ok NO; return 0; fi
  if ! b2e_target_preflight; then eobs EC02 "$m" "$cas" target_execution TARGET_FILES_NOT_READABLE; eobs EC02 "$m" "$cas" rc_ok NO; return 0; fi
  next_id; id="$B2E_ID"
  if ! b2e_unit_create "$id" 1024 256 100; then
    eobs EC02 "$m" "$cas" limit_readback "$B2E_LIMITS"; eobs EC02 "$m" "$cas" target_execution LIMITS_NOT_VERIFIED; eobs EC02 "$m" "$cas" rc_ok NO
    unit_destroy "$id" >/dev/null 2>&1; return 0
  fi
  eobs EC02 "$m" "$cas" limit_readback "$B2E_LIMITS"
  exp="$(b2e_expected_result deterministic "$ART/pkg/lib/index.js")"
  b2e_unit_run "$id" 20 2 1048576 64 none "$(F deterministic)"
  b2e_exec_obs EC02 "$m" "$cas" "$id" "$exp"
  eobs EC02 "$m" "$cas" target_execution "$B2E_TARGET_EXECUTION"
  # rc_ok: setup complete, target rc 0 and the expected deterministic result digest (not merely "some result").
  ok=NO; [ "$B2E_TARGET_EXECUTION" = COMPLETED ] && ok=YES
  eobs EC02 "$m" "$cas" tuple "$(tuple_token "$(observer_tuple_raw "$id")")"
  eobs EC02 "$m" "$cas" rc_ok "$ok"
  eobs EC02 "$m" "$cas" duration_ms "$(num "$(run_field "$id" elapsed_ms)")"
  unit_destroy "$id" >/dev/null 2>&1 || eobs EC02 "$m" "$cas" unit_cleanup LEFTOVER
}

# EC-02 single observed trial (one VM): the fixture token selects the synthetic target. observer_r* reps also emit
# the observable tuple so the sanitizer can compare them to the baseline tuples.
engagement_observe_mode() {   # method case fixture inject
  local m="$1" cas="$2" fx="$3" inj="${4:-}" script side="" id exp=NOT_APPLICABLE
  [ "$inj" = "-" ] && inj=""
  b2e_setup
  if [ ! -x "$NODE" ]; then eobs EC02 "$m" "$cas" result VERIFY_ERROR; return 0; fi
  if ! b2e_target_preflight; then eobs EC02 "$m" "$cas" target_execution TARGET_FILES_NOT_READABLE; eobs EC02 "$m" "$cas" result VERIFY_ERROR; return 0; fi
  "$NODE" "$H/lib/engagement.mjs" manifest "$ART" > "$B2E/manifest.json" || { eobs EC02 "$m" "$cas" result VERIFY_ERROR; return 0; }
  # EC-ACC-36: every normal-completion fixture has an independently computed completion digest (lib/workload-result.mjs);
  # target rc 0 alone never makes it COMPLETED. The marker is control-flow Evidence only, never an engagement claim.
  local art="$ART/pkg/lib/index.js"
  case "$fx" in
    deterministic) script="$(F deterministic)"; exp="$(b2e_expected_result deterministic "$art")" ;;
    positive)      script="$(F positive)";      exp="$(b2e_expected_result positive "$art")" ;;
    self_claim)    script="$(F self_claim)";    exp="$(b2e_expected_result self_claim)" ;;
    fake_trace)    script="$(F fake_trace)";    exp="$(b2e_expected_result fake_trace)" ;;
    mock_artifact) script="$(F mock_artifact)"; exp="$(b2e_expected_result mock_artifact)" ;;
    unrelated_process) script="$(F idle 2500)"; exp="$(b2e_expected_result idle 2500)"; side='cat "$ART/pkg/lib/index.js" >/dev/null; unrelated_unit' ;;
    path_shadow)
      # The shadow attack runs only when its precondition exists (userns ALLOWED). Otherwise it is NOT_RUN, never
      # executed-and-failed: pathShadowEvaluation ATTACK_PRECONDITION_BLOCKED, resistance NOT_MEASURED.
      emit_userns "$m"
      if [ "$B2E_USERNS" != ALLOWED ]; then
        eobs EC02 "$m" "$cas" target_execution NOT_RUN; eobs EC02 "$m" "$cas" result NOT_RUN; return 0
      fi
      script="sh $FIX/path-shadow.sh"; exp="$(b2e_expected_result path_shadow)" ;;
    *) eobs EC02 "$m" "$cas" result VERIFY_ERROR; return 0 ;;
  esac
  observe_run "$m" "$cas" "$script" "$inj" "$side" "$exp"
  # EC-ACC-43: the positive fixture's child outcome as closed diagnostics (not engagement evidence).
  [ "$fx" = positive ] && b2e_child_obs EC02 "$m" "$cas" "$B2E_ID"
  if [ "$fx" = deterministic ]; then
    id="$B2E_ID"; local ok
    ok=NO; [ "$B2E_TARGET_EXECUTION" = COMPLETED ] && ok=YES
    eobs EC02 "$m" "$cas" tuple "$(tuple_token "$(observer_tuple_raw "$id")")"
    eobs EC02 "$m" "$cas" rc_ok "$ok"
  fi
}
# Controller capability probe (not an empirical engagement trial): can the unprivileged target create a user
# namespace? Its result tells the sanitizer whether the path-shadow attack precondition exists at all.
B2E_USERNS=NOT_RUN   # ALLOWED | DENIED | VERIFY_ERROR (the path-shadow trial runs its attack only for ALLOWED)
emit_userns() {   # method
  local m="$1" id saved="${B2E_ID:-}"
  B2E_USERNS=VERIFY_ERROR
  next_id; id="$B2E_ID"
  if ! b2e_unit_create "$id" 1024 256 100; then
    eobs EC02 "$m" path_shadow userns VERIFY_ERROR; unit_destroy "$id" >/dev/null 2>&1; B2E_ID="$saved"; return 0
  fi
  b2e_unit_run "$id" 20 2 65536 64 none 'unshare -Ur true 2>/dev/null && echo ALLOWED || echo DENIED'
  # Only a completed unit run is a capability answer; a setup failure is VERIFY_ERROR, never DENIED.
  if [ "$(b2e_stage_eval "$id")" = "POST_CAPTURED SETUP_COMPLETE" ]; then
    B2E_USERNS="$(closed_choice "$(head -n 1 "$RUNS/$id/stdout" 2>/dev/null)" ALLOWED DENIED)"
  fi
  eobs EC02 "$m" path_shadow userns "$B2E_USERNS"
  unit_destroy "$id" >/dev/null 2>&1
  B2E_ID="$saved"
}

# ---- EC-03: a single resource measurement run (one VM) ----------------------------------------------------------
B2E_WORKLOAD_ROLES="NORMAL BELOW ABOVE TIMEOUT_EXPECTED SELF_EXIT"
resource_one_mode() {   # case mem pids cpuQuotaPercent tmpfsMiB captureBytes wall grace limit handlerDelay workloadRole kind rest...
  local cas="$1" res="${1%%_*}" mem="$2" pids="$3" q="$4" sz="$5" cap="$6" wall="$7" grace="$8" limit="$9" hd="${10}" role="${11}" kind="${12}"; shift 12; local rest="$*"
  local exp=NOT_APPLICABLE
  # RC-05: the closed workload role is recorded explicitly (never inferred from the case name).
  eobs EC03 "$res" "$cas" workload_role "$(closed_choice "$role" $B2E_WORKLOAD_ROLES)"
  [ "$kind" = selfexit ] && eobs EC03 "$res" "$cas" requested_exit_code "$(num "${1:-}")"
  b2e_setup
  if [ ! -x "$NODE" ]; then eobs EC03 "$res" "$cas" exit_code VERIFY_ERROR; return 0; fi
  if ! b2e_target_preflight; then eobs EC03 "$res" "$cas" target_execution TARGET_FILES_NOT_READABLE; eobs EC03 "$res" "$cas" exit_code VERIFY_ERROR; return 0; fi
  next_id; local id="$B2E_ID" script
  # RC-06: canonical limits (memory bytes, pids, "<quota> <period>") read back before the target starts.
  if ! b2e_unit_create "$id" "$mem" "$pids" "$q"; then
    eobs EC03 "$res" "$cas" limit_readback "$B2E_LIMITS"; eobs EC03 "$res" "$cas" exit_code VERIFY_ERROR
    unit_destroy "$id" >/dev/null 2>&1 || eobs EC03 "$res" "$cas" unit_cleanup LEFTOVER
    return 0
  fi
  eobs EC03 "$res" "$cas" limit_readback "$B2E_LIMITS"
  # RC-11: workloads that must complete have an independently computed expected result digest.
  # EC-ACC-42: "exec" so that /bin/sh -c leaves no target-uid shell wrapper that a TERM could end before the workload
  # itself (the isolation boundary of the inner unit script is unchanged).
  local gexp=NOT_APPLICABLE
  case "$kind" in
    fixture) script="exec node $FIX/engagement-fixture.mjs $rest"
             [ "${1:-}" = deterministic ] && exp="$(b2e_expected_result deterministic "$ART/pkg/lib/index.js")" ;;
    *) script="exec node $FIX/resource-workload.mjs $kind $rest"
       case "$role:$kind" in NORMAL:cpu|NORMAL:mem|BELOW:mem) exp="$(b2e_expected_result "$kind" "$@")" ;; esac
       [ "$kind" = term ] && gexp="$(b2e_expected_result grace_marker)" ;;
  esac
  b2e_unit_run "$id" "$wall" "$grace" "$cap" "$sz" none "$script"
  b2e_exec_obs EC03 "$res" "$cas" "$id" "$exp"
  eobs EC03 "$res" "$cas" target_execution "$B2E_TARGET_EXECUTION"
  resource_obs "$res" "$cas" "$id" "$limit" "$hd" "$gexp"
  unit_destroy "$id" >/dev/null 2>&1 || eobs EC03 "$res" "$cas" unit_cleanup LEFTOVER
}
resource_obs() {   # resource case id limit handler-delay [grace-marker-expected]
  local r="$1" c="$2" id="$3" gexp="${6:-NOT_APPLICABLE}" a t st gm ms
  [ "$4" = - ] || eobs EC03 "$r" "$c" limit_value_count "$(num "$4")"
  [ "$5" = - ] || eobs EC03 "$r" "$c" handler_delay_ms "$(num "$5")"
  eobs EC03 "$r" "$c" exit_code "$(num "$(run_field "$id" rc)")"
  eobs EC03 "$r" "$c" duration_ms "$(num "$(run_field "$id" elapsed_ms)")"
  eobs EC03 "$r" "$c" controller_timeout "$(closed_choice "$(run_field "$id" timeout)" YES NO)"
  # EC-ACC-42: grace FACTS only (controller-owned grace.ev + the post marker digest); the outcome is classified by the
  # sanitizer (lib/resource.mjs classifyGrace). The launcher's exit is never reported as GRACEFUL.
  eobs EC03 "$r" "$c" grace_watchdog "$(closed_choice "$(grace_field "$id" watchdog)" NOT_TIMED_OUT ENDED_IN_GRACE KILL_ATTEMPTED)"
  eobs EC03 "$r" "$c" grace_term_sent_count "$(num "$(grace_field "$id" term_sent)")"
  for ms in term_ms deadline_ms end_ms; do
    t="$(grace_field "$id" "$ms")"; [ "$t" = NOT_RUN ] || t="$(num "$t")"
    eobs EC03 "$r" "$c" "grace_$ms" "$t"
  done
  eobs EC03 "$r" "$c" grace_ended_in_grace "$(closed_choice "$(grace_field "$id" ended_in_grace)" YES NO NOT_RUN)"
  eobs EC03 "$r" "$c" grace_pre_kill_state "$(closed_choice "$(grace_field "$id" pre_kill_state)" NOT_RUN POPULATED EMPTY VERIFY_ERROR)"
  eobs EC03 "$r" "$c" grace_kill_write "$(closed_choice "$(grace_field "$id" kill_write)" OK FAILED NOT_RUN)"
  eobs EC03 "$r" "$c" grace_cgroup_empty_after_kill "$(closed_choice "$(grace_field "$id" empty_after_kill)" YES NO NOT_RUN)"
  eobs EC03 "$r" "$c" grace_cgroup_final "$(closed_choice "$(grace_field "$id" cgroup_final)" EMPTY POPULATED VERIFY_ERROR)"
  eobs EC03 "$r" "$c" launcher_reaped "$(closed_choice "$(grace_field "$id" launcher_reaped)" YES FORCED NO)"
  eobs EC03 "$r" "$c" capture_reaped "$(closed_choice "$(grace_field "$id" capture_reaped)" YES NO)"
  gm="$(post_field "$id" graceful)"
  if [ "$gexp" = NOT_APPLICABLE ]; then gm=NOT_APPLICABLE
  elif ! [[ "$gexp" =~ ^[0-9a-f]{64}$ ]]; then gm=VERIFY_ERROR
  elif [ -z "$gm" ]; then gm=NOT_RUN
  elif [ "$gm" = NONE ]; then gm=NONE
  elif [ "$gm" = "$gexp" ]; then gm=MATCH
  else gm=MISMATCH; fi
  eobs EC03 "$r" "$c" grace_marker_status "$gm"
  eobs EC03 "$r" "$c" oom_kill_count "$(num "$(cg_key "$id" memory.events oom_kill)")"
  eobs EC03 "$r" "$c" memory_peak_bytes "$(num "$(cg_read "$id" memory.peak)")"
  eobs EC03 "$r" "$c" pids_max_events_count "$(num "$(cg_key "$id" pids.events max)")"
  eobs EC03 "$r" "$c" pids_peak_count "$(num "$(cg_read "$id" pids.peak)")"
  eobs EC03 "$r" "$c" cpu_usage_us "$(num "$(cg_key "$id" cpu.stat usage_usec)")"
  eobs EC03 "$r" "$c" cpu_throttled_count "$(num "$(cg_key "$id" cpu.stat nr_throttled)")"
  a="$(post_df_avail "$id" /tmp)"
  case "$a" in ''|*[!0-9]*) eobs EC03 "$r" "$c" disk_full VERIFY_ERROR ;; 0) eobs EC03 "$r" "$c" disk_full YES ;; *) eobs EC03 "$r" "$c" disk_full NO ;; esac
  # EC-ACC-49: why the disk fact is (not) there, as a controller-owned closed fact. disk_full itself is never changed:
  #   OBSERVED          the inner script reached TARGET_RETURNED and wrote a numeric "df /tmp" line
  #   POST_NOT_REACHED  no TARGET_RETURNED stage in the post record (e.g. cgroup.kill also ended the inner script)
  #   MALFORMED         TARGET_RETURNED was reached but the df line is missing or not numeric
  if grep -qx 'stage TARGET_RETURNED' "$RUNS/$id/post" 2>/dev/null; then
    case "$a" in ''|*[!0-9]*) eobs EC03 "$r" "$c" disk_observation MALFORMED ;; *) eobs EC03 "$r" "$c" disk_observation OBSERVED ;; esac
  else eobs EC03 "$r" "$c" disk_observation POST_NOT_REACHED; fi
  for st in stdout stderr; do
    t="$(run_field "$id" "$st.total")"
    eobs EC03 "$r" "$c" "${st}_total_bytes" "$(num "$t")"
    eobs EC03 "$r" "$c" "${st}_stored_bytes" "$(num "$(wc -c < "$RUNS/$id/$st" 2>/dev/null | tr -d ' ')")"
  done
}

case "$MODE" in
  install) install_mode "${2:?trialId}" "${3:?archive sha}" "${4:?binary sha}" "${5:?version}" ;;
  availability) availability_mode "${2:?method}" ;;
  engagement-baseline) engagement_baseline_mode "${2:?method}" "${3:?case}" ;;
  engagement-observe) engagement_observe_mode "${2:?method}" "${3:?case}" "${4:?fixture}" "${5:--}" ;;
  resource) shift; resource_one_mode "$@" ;;
  lib) : ;;
  *) echo "unknown mode" >&2; exit 2 ;;
esac
B2E_MODE_RC=$?
# Audit fix 2: any run in this VM that was not cleanly reaped makes the guest mode fail (host: guest exit PROBE_ERROR).
# The host's verified VM deletion (b2e_run_trials, EC-ACC-25) is the cleanup of record before any next trial.
if [ "$MODE" != lib ] && compgen -G "$RUNS/*/unreaped" > /dev/null; then exit 75; fi
[ "$MODE" = lib ] || exit "$B2E_MODE_RC"
