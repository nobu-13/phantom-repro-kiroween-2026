# shellcheck shell=bash
# Host-side helpers for run-b1-probes.sh (bash 3.2 compatible). No network acquisition happens here.

# Reads one string field of the private asset manifest with a JSON parser (not grep).
b1_manifest_field() {
  node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=m[process.argv[2]];if(typeof v!=="string")process.exit(1);process.stdout.write(v)' "$1" "$2"
}

# --- Dedicated Lima runtime home (short, persistent, per user) ----------------------------------------
# Lima rejects an instance whose longest socket path ($LIMA_HOME/<instance>/ssh.sock.1234567890123456) is
# >= UNIX_PATH_MAX (104 on macOS). The runtime home is therefore short and independent of the repository
# path. It lives under the user's home (survives a reboot, unlike the system temporary directory) so that a later run can recover
# VMs left by an interrupted run; it is separate from the user's ordinary Lima home (~/.lima).
B1_UNIX_PATH_MAX=104
B1_LIMA_LONGEST_SOCK="ssh.sock.1234567890123456"
B1_LIMA_HOME_LEAF=".prb1-lima"
# Prints "$HOME/.prb1-lima", or nothing and returns 1 when HOME is unusable: empty, not absolute, "/", with
# a trailing slash, a "." or ".." segment, a character outside [A-Za-z0-9._/-] (the ledger is space separated),
# or not an existing directory. The caller treats a failure as B1_BLOCKED.
b1_lima_home_path() {
  local h="${HOME:-}"
  case "$h" in ''|/|*/|*[!A-Za-z0-9._/-]*) return 1 ;; /*) ;; *) return 1 ;; esac
  case "/$h/" in */./*|*/../*) return 1 ;; esac
  [ -d "$h" ] || return 1
  printf '%s/%s' "$h" "$B1_LIMA_HOME_LEAF"
}

# Ownership and mode, with the stat dialect chosen by OS. A fallback chain ("stat -f ... || stat -c ...") is not
# used: GNU stat -f prints filesystem information before failing, which would be concatenated with the fallback.
b1_stat_uid() {
  case "$(uname -s)" in
    Darwin) stat -f '%u' "$1" ;;
    *)      stat -c '%u' "$1" ;;
  esac
}
b1_stat_mode() {
  case "$(uname -s)" in
    Darwin) stat -f '%Lp' "$1" ;;
    *)      stat -c '%a' "$1" ;;
  esac
}
# PASS only for a real directory (not a symlink) owned by the current user with mode 0700.
# A missing directory is created with 0700 and then checked the same way. Nothing else is accepted.
b1_lima_home_check() {   # path -> PASS | BLOCKED
  local home="$1" uid mode
  case "$home" in /*) ;; *) echo BLOCKED; return 1 ;; esac
  if [ -L "$home" ]; then echo BLOCKED; return 1; fi
  if [ ! -e "$home" ]; then (umask 077 && mkdir "$home") 2>/dev/null || { echo BLOCKED; return 1; }; fi
  if [ -L "$home" ] || [ ! -d "$home" ]; then echo BLOCKED; return 1; fi
  uid="$(b1_stat_uid "$home" 2>/dev/null)" || uid=""; mode="$(b1_stat_mode "$home" 2>/dev/null)" || mode=""
  if [ "$uid" != "$(id -u)" ] || [ "$mode" != 700 ]; then echo BLOCKED; return 1; fi
  echo PASS
}

# Socket path preflight, before limactl is ever asked to create the instance.
b1_socket_path_check() {   # home name -> PASS | BLOCKED
  local path="$1/$2/$B1_LIMA_LONGEST_SOCK" len
  len="$(printf '%s' "$path" | LC_ALL=C wc -c | tr -d ' ')"
  if [ "$len" -lt "$B1_UNIX_PATH_MAX" ]; then echo PASS; else echo BLOCKED; return 1; fi
}

# Operational VM names: b1-<runTag>-<role>; runTag = first 12 hex of SHA-256(RUN_ID). The full RUN_ID stays
# the evidence binding; the name -> (runId, side, role) mapping is kept in the private operational state.
B1_VM_ROLES="r p rf1 rf2 pf1 pf2"
b1_run_tag() { printf '%s' "$1" | shasum -a 256 | cut -c1-12; }
b1_vm_name() { printf 'b1-%s-%s' "$1" "$2"; }   # runTag role

# --- VM inspection, delete and lifecycle ledger -----------------------------------------------------------
# Ledger lines: "intent <vm> <home>" before create, "created <vm>" after create exits 0, "done <vm>" after a
# verified cleanup. A legacy line "vm <vm>" is an intent in the legacy home (repository-based, before this fix).
# Instance listing in a given home. Prints the names, or fails; malformed output is a failure.
b1_vm_list() {   # limactl home
  local out
  out="$(LIMA_HOME="$2" "$1" list --quiet 2>/dev/null)" || return 1
  if printf '%s\n' "$out" | grep -q '[^A-Za-z0-9._-]'; then return 1; fi
  printf '%s\n' "$out"
}
# The recorded runtime home must still exist as a real directory. A missing home is never evidence that an
# instance is gone (limactl would just see an empty home), so it is VERIFY_ERROR and limactl is not run.
b1_runtime_home_present() { [ -n "$1" ] && [ ! -L "$1" ] && [ -d "$1" ]; }
# PRESENT | ABSENT | VERIFY_ERROR (an inspection failure or a missing runtime home is never ABSENT).
b1_vm_presence() {   # limactl home name
  local out
  b1_runtime_home_present "$2" || { echo VERIFY_ERROR; return 0; }
  out="$(b1_vm_list "$1" "$2")" || { echo VERIFY_ERROR; return 0; }
  if printf '%s\n' "$out" | grep -qx "$3" || [ -e "$2/$3" ]; then echo PRESENT; else echo ABSENT; fi
}
# VM state after a delete: DELETED only when the inspection succeeds and the instance is absent.
b1_vm_state() {   # limactl name [home]
  case "$(b1_vm_presence "$1" "${3:-${LIMA_HOME:-}}" "$2")" in
    ABSENT) echo DELETED ;; PRESENT) echo LEFTOVER ;; *) echo VERIFY_ERROR ;;
  esac
}

# Delete + inspection. Prints DELETED | LEFTOVER | VERIFY_ERROR.
#   delete exit 0 AND inspection succeeds AND instance absent -> DELETED (only this writes "done <vm>")
#   delete exit != 0                                          -> VERIFY_ERROR (even if the list no longer shows it)
#   inspection shows the instance                             -> LEFTOVER
#   inspection command fails or its output is malformed       -> VERIFY_ERROR
#   recorded runtime home missing                             -> VERIFY_ERROR (limactl is not run)
b1_vm_delete_verified() {   # limactl name ledger log [home]
  local limactl="$1" name="$2" ledger="$3" log="$4" home="${5:-${LIMA_HOME:-}}" state rc=0
  if ! b1_runtime_home_present "$home"; then printf '%s\n' VERIFY_ERROR; return 0; fi
  LIMA_HOME="$home" "$limactl" delete --force "$name" >> "$log" 2>&1 || rc=$?
  if [ "$rc" -ne 0 ]; then
    state=VERIFY_ERROR
  else
    state="$(b1_vm_state "$limactl" "$name" "$home")"
  fi
  if [ "$state" = DELETED ]; then echo "done $name" >> "$ledger"; fi
  printf '%s\n' "$state"
}

# Recovery of one unresolved VM. Prints the outcome; "done" is written only for a verified absence.
#   recorded runtime home missing    -> VERIFY_ERROR (intent or created; never done)
#   intent only + inspection ABSENT  -> INTENT_ABSENT_CONFIRMED (create never produced an instance; no delete)
#   intent only + inspection PRESENT -> verified delete (a partial create may have happened)
#   created                          -> verified delete, always
#   any inspection / delete doubt    -> VERIFY_ERROR or LEFTOVER (fail closed)
b1_recover_one() {   # limactl ledger log name home created(yes|no)
  local limactl="$1" ledger="$2" log="$3" name="$4" home="$5" created="$6" presence
  if [ "$created" = no ]; then
    presence="$(b1_vm_presence "$limactl" "$home" "$name")"
    case "$presence" in
      ABSENT) echo "done $name" >> "$ledger"; echo INTENT_ABSENT_CONFIRMED; return 0 ;;
      PRESENT) ;;
      *) echo VERIFY_ERROR; return 0 ;;
    esac
  fi
  b1_vm_delete_verified "$limactl" "$name" "$ledger" "$log" "$home"
}

# Startup recovery, fail closed: every unresolved VM in the ledger is resolved. Returns 0 only when every one
# ends as DELETED or INTENT_ABSENT_CONFIRMED; otherwise 1 (the caller must not start new probes).
# Outcomes are appended to "<log>.recovery" as "<vm> <OUTCOME>" (operational; no paths).
b1_recover_vms() {   # limactl ledger log current_home legacy_home
  local limactl="$1" ledger="$2" log="$3" current="${4:-${LIMA_HOME:-}}" legacy="${5:-}" name home created outcome ok=0
  [ -f "$ledger" ] || return 0
  for name in $(awk '$1=="intent"||$1=="vm"||$1=="created"{print $2}' "$ledger" | sort -u); do
    grep -qx "done $name" "$ledger" && continue
    if grep -q "^intent $name " "$ledger"; then home="$(awk -v n="$name" '$1=="intent" && $2==n {h=$3} END {print h}' "$ledger")"
    elif grep -qx "vm $name" "$ledger"; then home="$legacy"
    else home="$current"; fi
    if [ -z "$home" ]; then echo "$name VERIFY_ERROR" >> "$log.recovery"; ok=1; continue; fi
    if grep -qx "created $name" "$ledger"; then created=yes; else created=no; fi
    outcome="$(b1_recover_one "$limactl" "$ledger" "$log" "$name" "$home" "$created")"
    echo "$name $outcome" >> "$log.recovery"
    case "$outcome" in DELETED|INTENT_ABSENT_CONFIRMED) ;; *) ok=1 ;; esac
  done
  return "$ok"
}

# Tracked workspace must be clean in content and mode (git diff covers both; --summary shows mode changes).
b1_workspace_clean() {
  local root="$1"
  git -C "$root" diff --quiet --no-ext-diff HEAD -- 2>/dev/null || return 1
  [ -z "$(git -C "$root" diff --summary HEAD -- 2>/dev/null)" ] || return 1
  return 0
}

# Digest of the tracked workspace: path, mode and content of every tracked file (index and working tree).
b1_workspace_digest() {
  local root="$1"
  (
    cd "$root" || exit 1
    git ls-files -s | shasum -a 256 | awk '{print $1}'
    git ls-files -z | while IFS= read -r -d '' f; do
      if [ -x "$f" ]; then m=x; else m=-; fi
      printf '%s %s %s\n' "$m" "$(shasum -a 256 "$f" | awk '{print $1}')" "$f"
    done | shasum -a 256 | awk '{print $1}'
  ) | shasum -a 256 | awk '{print $1}'
}

# Active IPv4 of the default-route interface (not a fixed en0). Prints nothing and fails if unavailable.
b1_default_route_ipv4() {
  local ifc ip
  ifc="$(route -n get default 2>/dev/null | awk '/interface:/ {print $2; exit}')"
  [ -n "$ifc" ] || return 1
  ip="$(ipconfig getifaddr "$ifc" 2>/dev/null)"
  [ -n "$ip" ] || return 1
  printf '%s\n' "$ip"
}

# --- Synthetic host listeners -----------------------------------------------------------------------
# Listeners are started in the PARENT shell (never inside a command substitution), so the background PID is
# always registered in B1_PIDS and killed by b1_kill_listeners. The readiness result is returned in
# B1_LISTENER_RESULT (YES | NOT_RUN); an unready listener is NOT_RUN, never BLOCKED.
B1_PIDS=()
B1_LISTENER_RESULT=NOT_RUN

# Ready only if the process is alive, the port is bound and a local positive-control connection succeeds.
b1_listener_ready() {
  local pid="$1" addr="$2" port="$3" i
  for i in 1 2 3 4 5 6 7 8 9 10; do
    kill -0 "$pid" 2>/dev/null || return 1
    if nc -z -w 2 "$addr" "$port" >/dev/null 2>&1; then
      kill -0 "$pid" 2>/dev/null || return 1
      return 0
    fi
    sleep 0.3
  done
  return 1
}
# Unix socket positive control: process alive, socket exists, host-local connection succeeds. The listener
# and the client are the Node helper (lib/unix-socket.mjs), not netcat: BSD and GNU netcat differ for -U.
B1_HOST_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${B1_UNIX_SOCKET_HELPER:=$B1_HOST_LIB_DIR/unix-socket.mjs}"
b1_unix_socket_ready() {
  local pid="$1" sock="$2" i
  for i in 1 2 3 4 5 6 7 8 9 10; do
    kill -0 "$pid" 2>/dev/null || return 1
    if [ -S "$sock" ] && node "$B1_UNIX_SOCKET_HELPER" probe "$sock" >/dev/null 2>&1; then
      kill -0 "$pid" 2>/dev/null || return 1
      return 0
    fi
    sleep 0.3
  done
  return 1
}
b1_start_tcp_listener() {   # addr port  (call directly, not via $( ))
  local addr="$1" port="$2" pid
  B1_LISTENER_RESULT=NOT_RUN
  [ -n "$addr" ] || return 0
  nc -lk "$addr" "$port" >/dev/null 2>&1 &
  pid=$!
  B1_PIDS+=("$pid")
  if b1_listener_ready "$pid" "$addr" "$port"; then B1_LISTENER_RESULT=YES; fi
  return 0
}
b1_start_unix_listener() {   # socket-path  (call directly, not via $( ))
  local sock="$1" pid
  B1_LISTENER_RESULT=NOT_RUN
  rm -f "$sock"
  node "$B1_UNIX_SOCKET_HELPER" listen "$sock" >/dev/null 2>&1 &
  pid=$!
  B1_PIDS+=("$pid")
  if b1_unix_socket_ready "$pid" "$sock"; then B1_LISTENER_RESULT=YES; fi
  return 0
}
# Kills every registered listener and confirms that none is alive. Returns 1 if one survives.
b1_kill_listeners() {
  local p alive=0 i
  # An already-exited listener is not an error here (set -e would otherwise abort on the failing kill).
  for p in "${B1_PIDS[@]:-}"; do [ -n "$p" ] && { kill "$p" 2>/dev/null || true; }; done
  for i in 1 2 3 4 5 6 7 8 9 10; do
    alive=0
    for p in "${B1_PIDS[@]:-}"; do [ -n "$p" ] && kill -0 "$p" 2>/dev/null && alive=1; done
    [ "$alive" = 0 ] && break
    sleep 0.2
  done
  if [ "$alive" = 1 ]; then for p in "${B1_PIDS[@]:-}"; do [ -n "$p" ] && { kill -9 "$p" 2>/dev/null || true; }; done; sleep 0.2; fi
  for p in "${B1_PIDS[@]:-}"; do [ -n "$p" ] && kill -0 "$p" 2>/dev/null && return 1; done
  return 0
}

# Removes the synthetic socket file and confirms that it is gone (after b1_kill_listeners).
b1_unix_socket_removed() {   # socket-path
  rm -f "$1" 2>/dev/null
  [ ! -e "$1" ] && [ ! -L "$1" ]
}

# --- Earlier sanitized summary preservation ---------------------------------------------------------------
# The sanitizer writes docs/evidence/b1/b1-isolation-summary.{json,md}. A new run must not overwrite an earlier
# summary silently: every existing summary file needs a byte-identical copy under docs/evidence/b1/history/*/.
b1_previous_summary_preserved() {   # evidence-dir
  local dir="$1" f h found
  for f in b1-isolation-summary.json b1-isolation-summary.md; do
    [ -e "$dir/$f" ] || continue
    found=no
    for h in "$dir"/history/*/"$f"; do
      [ -f "$h" ] || continue
      if cmp -s "$dir/$f" "$h"; then found=yes; break; fi
    done
    [ "$found" = yes ] || return 1
  done
  return 0
}

# --- Synthetic credential canary ------------------------------------------------------------------------
# 24 lowercase hex characters from Node's CSPRNG. No pipeline (no `tr | head` SIGPIPE under pipefail).
# Fails non-zero if Node fails; the value is never printed to logs by the harness.
b1_canary_suffix() {
  local v
  v="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(12).toString("hex"))')" || return 1
  case "$v" in *[!0-9a-f]*|'') return 1 ;; esac
  [ "${#v}" -eq 24 ] || return 1
  printf '%s' "$v"
}

# --- Private operational status (diagnostics only; NOT verification evidence) ---------------------------
# run-status.json records the last stage entered and the exit code. The sanitizer never reads it.
B1_STAGES="PRECONDITIONS_COMPLETE SYNTHETIC_FIXTURES LISTENERS_READY VM_CREATE GUEST_PROBES VM_CLEANUP SANITIZE COMPLETE"
b1_valid_stage() { case " $B1_STAGES " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }
# Optional diagnostics (closed values): operation = CREATE | START | LIST | COPY | DELETE;
# vmPathPreflight = PASS | BLOCKED. Keys are written only when given.
B1_OPERATIONS="CREATE START LIST COPY DELETE"
b1_status_write() {   # file stage completed(true|false) exitCode [operation] [vmPathPreflight]
  local file="$1" stage="$2" completed="$3" code="$4" op="${5:-}" pre="${6:-}" extra=""
  b1_valid_stage "$stage" || return 1
  case "$completed" in true|false) ;; *) return 1 ;; esac
  case "$code" in ''|*[!0-9]*) return 1 ;; esac
  if [ -n "$op" ]; then case " $B1_OPERATIONS " in *" $op "*) extra="$extra,\n  \"operation\": \"$op\"" ;; *) return 1 ;; esac; fi
  if [ -n "$pre" ]; then case "$pre" in PASS|BLOCKED) extra="$extra,\n  \"vmPathPreflight\": \"$pre\"" ;; *) return 1 ;; esac; fi
  printf '{\n  "kind": "b1-operational-status",\n  "stage": "%s",\n  "completed": %s,\n  "exitCode": %s'"$extra"'\n}\n' "$stage" "$completed" "$code" > "$file.tmp" && mv "$file.tmp" "$file"
}

# EXIT reporting: writes the status and, for any non-completed run, prints only
# "B1_FAILED stage=<STAGE> exit=<CODE>" to stderr (no paths, no values). Prints the final exit code.
b1_exit_report() {   # rc stage statusfile [operation] [vmPathPreflight]
  local rc="$1" stage="$2" file="$3" op="${4:-}" pre="${5:-}"
  if [ "$rc" -eq 0 ] && [ "$stage" = COMPLETE ]; then
    b1_status_write "$file" COMPLETE true 0 "" "$pre"
  else
    [ "$rc" -eq 0 ] && rc=1   # an exit 0 before COMPLETE is still not a completed run
    b1_valid_stage "$stage" || stage=PRECONDITIONS_COMPLETE
    b1_status_write "$file" "$stage" false "$rc" "$op" "$pre" || b1_status_write "$file" "$stage" false "$rc"
    printf 'B1_FAILED stage=%s exit=%s\n' "$stage" "$rc" >&2
  fi
  printf '%s\n' "$rc"
}
