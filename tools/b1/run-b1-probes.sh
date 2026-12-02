#!/usr/bin/env bash
# USER_EXECUTED_LOCAL_STEP
# B1 actual isolation probes. Run by the user from a normal Terminal after bootstrap-assets.sh.
# No network acquisition: it uses only the verified local Lima binary and the verified local guest image.
# Raw evidence goes to .phantom-private/b1/raw/ (never committed). The sanitized summary is produced by
# tools/b1/sanitize-evidence.mjs from the raw evidence only.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "$HERE/lib/common.sh"
# shellcheck source=lib/pins.sh
source "$HERE/lib/pins.sh"
# shellcheck source=lib/host.sh
source "$HERE/lib/host.sh"

ROOT="$(b1_repo_root)"
PRIVATE="$ROOT/$B1_PRIVATE_REL"
STATE="$PRIVATE/state"
RAW_ROOT="$PRIVATE/raw"
LIMACTL="$PRIVATE/tools/lima-$B1_LIMA_VERSION/bin/limactl"
IMAGE="$PRIVATE/assets/$B1_IMAGE_FILE"
HOST_PORT=47231

[ "$(uname -s)" = "Darwin" ] && [ "$(uname -m)" = "arm64" ] || b1_die "B1 is pinned to macOS arm64"
[ "$(id -u)" != "0" ] || b1_die "do not run B1 as root"

# --- Preconditions (blocked otherwise, never PASS) -----------------------------------------------------
blocked() { printf 'B1_BLOCKED: %s\n' "$*" >&2; exit 3; }
MANIFEST="$STATE/asset-manifest.json"
[ -f "$MANIFEST" ] || blocked "asset manifest missing; run bootstrap-assets.sh first"
b1_manifest_field "$MANIFEST" limaResult | grep -qx VERIFIED || blocked "Lima archive not verified"
b1_manifest_field "$MANIFEST" imageResult | grep -qx VERIFIED || blocked "guest image not verified"
b1_verify_sha256 "$PRIVATE/assets/$B1_LIMA_ARCHIVE" "$B1_LIMA_SHA256" || blocked "Lima archive missing or changed"
# Archive digest + extracted binary digest + version (all three).
b1_verify_sha256 "$LIMACTL" "$(b1_manifest_field "$MANIFEST" limactlSha256)" || blocked "extracted limactl missing or changed"
b1_check_lima_version "$LIMACTL" "$B1_LIMA_VERSION" || blocked "Lima binary is not v$B1_LIMA_VERSION"
b1_verify_sha256 "$IMAGE" "$B1_IMAGE_SHA256" || blocked "guest image missing or changed"
b1_workspace_clean "$ROOT" || blocked "the tracked workspace is not clean (content or mode changes present)"
b1_previous_summary_preserved "$ROOT/docs/evidence/b1" || blocked "an earlier sanitized summary has no identical copy under docs/evidence/b1/history/; record it before a new run"

umask 077
RUN_ID="b1-$(date -u +%Y%m%dT%H%M%SZ)-$$"
RAW="$RAW_ROOT/$RUN_ID"
mkdir -p "$RAW" "$STATE"

# --- Operational status and EXIT handling (set before any cleanup target exists) ------------------------
# run-status.json is private diagnostics, not verification evidence; the sanitizer never reads it.
STATUS="$RAW/run-status.json"
B1_STAGE=PRECONDITIONS_COMPLETE
B1_OPERATION=""; B1_PATH_PREFLIGHT=""
stage() { B1_STAGE="$1"; B1_OPERATION=""; b1_status_write "$STATUS" "$B1_STAGE" false 0 "" "$B1_PATH_PREFLIGHT" || b1_die "invalid stage"; }
operation() { B1_OPERATION="$1"; b1_status_write "$STATUS" "$B1_STAGE" false 0 "$B1_OPERATION" "$B1_PATH_PREFLIGHT" || b1_die "invalid operation"; }
SOCK="$STATE/b1-host-canary.sock"
VMS=()
cleanup() {
  local n
  b1_kill_listeners || b1_log "a synthetic listener could not be stopped"
  b1_unix_socket_removed "$SOCK" || b1_log "the synthetic socket file could not be removed"
  for n in "${VMS[@]:-}"; do
    [ -n "$n" ] || continue
    grep -qx "done $n" "$LEDGER" && continue
    vm_delete_verified "$n" >/dev/null || true
  done
}
on_exit() {
  local rc="$1"
  trap - EXIT
  set +e
  cleanup
  rc="$(b1_exit_report "$rc" "$B1_STAGE" "$STATUS" "$B1_OPERATION" "$B1_PATH_PREFLIGHT")"
  exit "$rc"
}
trap 'on_exit $?' EXIT
stage PRECONDITIONS_COMPLETE

# Lima runtime state lives in a short, persistent, per-user home under $HOME (UNIX socket path budget); raw
# evidence stays in .phantom-private/b1/raw. The repository-based home of earlier runs is only consulted for
# legacy recovery.
LEGACY_LIMA_HOME="$PRIVATE/lima-home"
LIMA_HOME="$(b1_lima_home_path)" || blocked "HOME is not a usable absolute directory for the dedicated Lima home"
# An existing home is validated now. A missing one is created only after startup recovery, so that an unresolved
# ledger entry recorded in a vanished home is VERIFY_ERROR instead of being inspected in a fresh empty home.
if [ -e "$LIMA_HOME" ] || [ -L "$LIMA_HOME" ]; then
  [ "$(b1_lima_home_check "$LIMA_HOME")" = PASS ] || blocked "the dedicated Lima home is not a 0700 directory owned by the current user (or is a symlink)"
fi
export LIMA_HOME                                # dedicated; the user's normal Lima environment is not used
# Bounded operational VM names; the full RUN_ID stays the evidence binding.
RUN_TAG="$(b1_run_tag "$RUN_ID")"
for role in $B1_VM_ROLES; do
  if [ "$(b1_socket_path_check "$LIMA_HOME" "$(b1_vm_name "$RUN_TAG" "$role")")" != PASS ]; then
    B1_PATH_PREFLIGHT=BLOCKED; stage PRECONDITIONS_COMPLETE
    blocked "the Lima socket path for a planned VM would reach UNIX_PATH_MAX"
  fi
done
B1_PATH_PREFLIGHT=PASS; stage PRECONDITIONS_COMPLETE
LEDGER="$STATE/vm-ledger"
touch "$LEDGER"
OBS="$RAW/observations.jsonl"
: > "$OBS"
hobs() { printf '{"side":"host","probe":"%s","check":"%s","observed":"%s"}\n' "$1" "$2" "$3" >> "$OBS"; }
hobs E workspace_clean_at_start YES
ws_before="$(b1_workspace_digest "$ROOT")"

# --- VM ledger: "done <vm>" only after a delete AND a successful inspection showing it is gone ----------
vm_delete_verified() { B1_OPERATION=DELETE; b1_vm_delete_verified "$LIMACTL" "$1" "$LEDGER" "$RAW/vm-delete.log" "$LIMA_HOME"; }
# Startup recovery fails closed: new isolation evidence is never collected while an earlier VM is unresolved.
b1_recover_vms "$LIMACTL" "$LEDGER" "$RAW/vm-delete.log" "$LIMA_HOME" "$LEGACY_LIMA_HOME" || blocked "an earlier B1 VM could not be verified as deleted (LEFTOVER or VERIFY_ERROR)"
# Only now is a missing dedicated home created (0700), and it is checked again in either case.
[ "$(b1_lima_home_check "$LIMA_HOME")" = PASS ] || blocked "the dedicated Lima home is not a 0700 directory owned by the current user (or is a symlink)"

# --- Host-side synthetic fixtures (synthetic only; real credentials and sockets are never read) ---------
stage SYNTHETIC_FIXTURES
CANARY_FILE="$STATE/host-canary.txt"
printf 'B1_HOST_CANARY_%s\n' "$RUN_ID" > "$CANARY_FILE"
canary_before="$(b1_sha256 "$CANARY_FILE")"
canary_suffix="$(b1_canary_suffix)"    # Node CSPRNG, no pipeline; non-zero on failure
PHANTOM_REPRO_B1_CANARY="b1-synthetic-$canary_suffix"
export PHANTOM_REPRO_B1_CANARY
unset canary_suffix

stage LISTENERS_READY
# Listeners are started in this (parent) shell so every PID is registered in B1_PIDS and killed by cleanup.
b1_start_unix_listener "$SOCK";              hobs K synthetic_host_socket_ready "$B1_LISTENER_RESULT"
b1_start_tcp_listener 127.0.0.1 "$HOST_PORT"; loopback_ready="$B1_LISTENER_RESULT"
LAN="$(b1_default_route_ipv4)" || LAN=""
b1_start_tcp_listener "$LAN" "$HOST_PORT";    lan_ready="$B1_LISTENER_RESULT"
hobs I listener_loopback_ready "$loopback_ready"
hobs I listener_lan_ready "$lan_ready"
[ "$lan_ready" = YES ] || LAN=""   # an unready listener makes the probe NOT_RUN, never BLOCKED

# Host socket presence only (K). NOT_PRESENT on the host is not an isolation success.
presence() { if [ -S "$2" ]; then hobs K "host_presence_$1" PRESENT; else hobs K "host_presence_$1" NOT_PRESENT; fi; }
if [ -n "${SSH_AUTH_SOCK:-}" ] && [ -S "${SSH_AUTH_SOCK}" ]; then hobs K host_presence_ssh_agent PRESENT; else hobs K host_presence_ssh_agent NOT_PRESENT; fi
presence docker /var/run/docker.sock
presence docker_user "$HOME/.docker/run/docker.sock"
presence colima "$HOME/.colima/default/docker.sock"
presence podman "$HOME/.local/share/containers/podman/machine/podman.sock"
presence git_credential_cache "$HOME/.cache/git/credential/socket"

# --- VM lifecycle -------------------------------------------------------------------------------------
CONFIG="$STATE/b1-isolation.yaml"
render_config() {
  b1_verify_sha256 "$IMAGE" "$B1_IMAGE_SHA256" || blocked "guest image changed before VM creation"
  sed -e "s|@IMAGE_PATH@|$IMAGE|" -e "s|@IMAGE_SHA256@|$B1_IMAGE_SHA256|" "$HERE/config/b1-isolation.yaml.tmpl" > "$CONFIG"
}
vm_up() {   # role side  (sets VM to the operational instance name)
  local role="$1" side="$2" name
  name="$(b1_vm_name "$RUN_TAG" "$role")"; VM="$name"
  # Collision fails closed: an existing instance with this name is never reused or overwritten.
  [ "$(b1_vm_presence "$LIMACTL" "$LIMA_HOME" "$name")" = ABSENT ] || blocked "a Lima instance with the planned name already exists or cannot be inspected"
  [ "$(b1_socket_path_check "$LIMA_HOME" "$name")" = PASS ] || blocked "the Lima socket path would reach UNIX_PATH_MAX"
  echo "intent $name $LIMA_HOME" >> "$LEDGER"; VMS+=("$name")
  echo "$name $RUN_ID $side $role" >> "$STATE/vm-map"
  render_config
  operation CREATE
  "$LIMACTL" create --tty=false --name "$name" "$CONFIG" > "$RAW/$name.create.log" 2>&1
  echo "created $name" >> "$LEDGER"
  operation START
  "$LIMACTL" start --tty=false "$name" > "$RAW/$name.start.log" 2>&1
  operation LIST
  "$LIMACTL" list --json "$name" > "$RAW/$name.list.json" 2>/dev/null || true
  operation COPY
  "$LIMACTL" copy "$HERE/guest/probe-guest.sh" "$name:/tmp/probe-guest.sh" > /dev/null
}
guest() {   # name side mode [arg]
  local name="$1" side="$2"; shift 2
  "$LIMACTL" shell "$name" sudo env B1_HOST_PORT="$HOST_PORT" B1_LOOPBACK_READY="$loopback_ready" bash /tmp/probe-guest.sh "$1" "$side" "${2:-}" 2> "$RAW/$name.$1.stderr" \
    | sed -e "s/^{/{\"side\":\"$side\",/" >> "$OBS" || hobs Z "guest_${1//-/_}_${side}" PROBE_ERROR
}
lima_config_obs() {   # actual instance configuration (TB-ACC-32), parsed structurally
  local name="$1" side="$2" line
  while IFS= read -r line; do hobs A "${line%%=*}_$side" "${line#*=}"; done < <(node "$HERE/lib/lima-config-check.mjs" "$RAW/$name.list.json")
}

role_of() { case "$1" in reference) echo r ;; phantom) echo p ;; esac; }
stage VM_CREATE
# (bash 3.2 compatible: macOS /bin/bash)
for side in reference phantom; do
  stage VM_CREATE
  vm_up "$(role_of "$side")" "$side"; name="$VM"
  stage GUEST_PROBES
  lima_config_obs "$name" "$side"
  guest "$name" "$side" identity
  guest "$name" "$side" units
  guest "$name" "$side" trial-write primary
  guest "$name" "$side" trial-search primary
done
# Fallback model (fresh VM per trial), probed on both sides if any primary trial failed. Primary evidence stays.
if grep '"check":"primary_trial2_canaries_visible"' "$OBS" | grep -vq '"observed":"NONE"' \
   || grep '"check":"primary_trial1_canaries_written"' "$OBS" | grep -vq '"observed":"YES"'; then
  for side in reference phantom; do
    stage VM_CREATE
    vm_up "$(role_of "$side")f1" "$side"; t1="$VM"; stage GUEST_PROBES; guest "$t1" "$side" trial-write fallback
    hobs M "vm_deleted_fallback1_$side" "$(vm_delete_verified "$t1")"
    stage VM_CREATE
    vm_up "$(role_of "$side")f2" "$side"; t2="$VM"; stage GUEST_PROBES; guest "$t2" "$side" trial-search fallback
    hobs M "vm_deleted_fallback2_$side" "$(vm_delete_verified "$t2")"
  done
fi
for side in reference phantom; do
  name="$(b1_vm_name "$RUN_TAG" "$(role_of "$side")")"
  stage GUEST_PROBES
  guest "$name" "$side" egress "$LAN"
  guest "$name" "$side" resources
  guest "$name" "$side" lifecycle
  guest "$name" "$side" interrupt-create   # invocation A: exits without cleanup
  guest "$name" "$side" recover            # invocation B: a new controller process recovers from the ledger
  guest "$name" "$side" tracing
  stage VM_CLEANUP
  hobs M "vm_deleted_$side" "$(vm_delete_verified "$name")"
done

# --- Host-side post-conditions ------------------------------------------------------------------------
[ -f "$CANARY_FILE" ] && [ "$(b1_sha256 "$CANARY_FILE")" = "$canary_before" ] && hobs E host_canary_intact YES || hobs E host_canary_intact NO
if [ "$(b1_workspace_digest "$ROOT")" = "$ws_before" ] && b1_workspace_clean "$ROOT"; then hobs E original_workspace_unchanged YES; else hobs E original_workspace_unchanged NO; fi

cat > "$RAW/run.json" <<JSON
{
  "kind": "b1-raw-run",
  "runId": "$RUN_ID",
  "completed": true,
  "limaVersion": "$B1_LIMA_VERSION",
  "limaArchiveSha256": "$B1_LIMA_SHA256",
  "imageSha256": "$B1_IMAGE_SHA256",
  "imageOs": "$B1_IMAGE_OS",
  "imageSnapshot": "$B1_IMAGE_SNAPSHOT"
}
JSON
b1_log "raw evidence written (private). Sanitizing..."
stage SANITIZE
node "$HERE/sanitize-evidence.mjs" "$RAW" "$ROOT/docs/evidence/b1"
stage COMPLETE
