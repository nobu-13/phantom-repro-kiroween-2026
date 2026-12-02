#!/usr/bin/env bash
# USER_EXECUTED_LOCAL_STEP (EC-01 in-guest check, EC-02 engagement comparison, EC-03 resource measurement).
# Run by the user from a normal Terminal ONLY after the Human Authorization of the actual host probe, and after
# tools/b1/bootstrap-assets.sh and tools/b2-entry/bootstrap-node.sh (same flags). No network acquisition: only the
# verified local Lima binary, guest image and Node.js archive. Kiro must not run this.
#   bash tools/b2-entry/run-entry-probes.sh --authorized-actual-run --authorized-commit <HUMAN_APPROVED_SHA>   (full: 94 trials)
#   bash tools/b2-entry/run-entry-probes.sh --authorized-smoke-run  --authorized-commit <HUMAN_APPROVED_SHA>   (smoke: 10 trials)
# <HUMAN_APPROVED_SHA> is the exact 40-hex commit of the independently reviewed harness; HEAD must equal it.
# The two modes are explicit and mutually exclusive (EC-ACC-38): exactly one mode flag as the first argument; the
# smoke mode runs exactly the 10 trials of lib/smoke-plan.mjs, the full mode exactly the 94 of lib/trial-plan.mjs, and
# neither falls back to the other. Smoke Evidence is private only (.phantom-private/b2-entry/smoke/{raw,sanitized}/,
# EC-ACC-39): it never writes docs/evidence/.
#
# Backend: the approved B1 backend, unchanged (Lima v2.2.1 + VZ, tools/b1/config/b1-isolation.yaml.tmpl, execution-
# unit namespaces + cgroup v2 + cgroup namespace, unprivileged target, controller-owned network default deny).
# FRESH_VM_PER_TRIAL (B1 Human Decision): one fresh disposable VM per empirical trial from tools/b2-entry/lib/
# trial-plan.mjs — create, verify config, verify Node, run exactly one trial, collect evidence, delete and verify.
# A trial VM that is not verified DELETED stops the run at once: the next trial is never started (EC-ACC-25); the
# EXIT cleanup retries the delete. Raw evidence: .phantom-private/b2-entry/raw/<runId>/ (never committed). The
# sanitized summary is produced by sanitize-evidence.mjs from the raw evidence.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source=lib/host.sh
source "$HERE/lib/host.sh"

# --- 0. explicit Human Authorization of the actual run, bound to the reviewed commit (fail closed) ------------
RUN_MODE=""
if [ "${1:-}" = "--authorized-actual-run" ]; then RUN_MODE=full
elif [ "${1:-}" = "--authorized-smoke-run" ]; then RUN_MODE=smoke
else b2e_blocked "the actual host probe needs a recorded Human Authorization; run with --authorized-actual-run (full) or --authorized-smoke-run (smoke) and --authorized-commit <HUMAN_APPROVED_SHA> only after it"; fi
[ "$#" -eq 3 ] && [ "${2:-}" = "--authorized-commit" ] || b2e_blocked "AUTHORIZED_COMMIT_MISSING: the Human Authorization must name the exact reviewed harness commit (--authorized-commit <40-hex SHA>)"
AUTHORIZED_COMMIT="$3"
commit_gate="$(b2e_authorized_commit_check "$ROOT" "$AUTHORIZED_COMMIT")" || b2e_blocked "${commit_gate:-AUTHORIZED_COMMIT_MISMATCH}: HEAD is not the exact Human-approved harness commit; no VM and no raw evidence were created"

# shellcheck source=../b1/lib/common.sh
source "$ROOT/tools/b1/lib/common.sh"
# shellcheck source=../b1/lib/pins.sh
source "$ROOT/tools/b1/lib/pins.sh"
# shellcheck source=../b1/lib/host.sh
source "$ROOT/tools/b1/lib/host.sh"

[ "$(uname -s)" = "Darwin" ] && [ "$(uname -m)" = "arm64" ] || b2e_blocked "B2 Entry is pinned to the macOS arm64 host of B1"
[ "$(id -u)" != "0" ] || b2e_blocked "do not run as root"

# --- 1. exact repository authorization scope ----------------------------------------------------------------
scope="$(node "$HERE/lib/authorization.mjs" "$ROOT/prep-policy.json" 2>/dev/null)" || true
[ "$scope" = SCOPE_OK ] || b2e_blocked "prep-policy.json is not exactly the B2 Entry Closure scope (${scope:-NO_RESULT})"
# --- 2. pins (Node.js runtime pin, B1 pins unchanged, Required limitation, Measured Verification DISABLED) -----
[ "$(node "$HERE/lib/pins.mjs" validate 2>/dev/null)" = B2E_PIN_VALID ] || b2e_blocked "the B2 Entry pins are invalid or the B1 pins changed"
pin() { node "$HERE/lib/pins.mjs" get "$1"; }
NODE_VERSION="$(pin node.version)"; NODE_ARCHIVE="$(pin node.archive)"; NODE_SHA="$(pin node.sha256)"; PRIVATE_REL="$(pin privateRel)"
[ -n "$NODE_VERSION" ] && [ -n "$NODE_ARCHIVE" ] && [[ "$NODE_SHA" =~ ^[0-9a-f]{64}$ ]] && [ "$PRIVATE_REL" = .phantom-private/b2-entry ] || b2e_blocked "the pins could not be read"

# --- 3. B1 assets (Lima pin, guest image pin), re-verified --------------------------------------------------
B1P="$ROOT/$B1_PRIVATE_REL"
B1M="$B1P/state/asset-manifest.json"
LIMACTL="$B1P/tools/lima-$B1_LIMA_VERSION/bin/limactl"
IMAGE="$B1P/assets/$B1_IMAGE_FILE"
[ -f "$B1M" ] || b2e_blocked "B1 asset manifest missing; run tools/b1/bootstrap-assets.sh first"
b1_manifest_field "$B1M" limaResult | grep -qx VERIFIED || b2e_blocked "Lima archive not verified"
b1_manifest_field "$B1M" imageResult | grep -qx VERIFIED || b2e_blocked "guest image not verified"
b1_verify_sha256 "$B1P/assets/$B1_LIMA_ARCHIVE" "$B1_LIMA_SHA256" || b2e_blocked "Lima archive missing or changed"
b1_verify_sha256 "$LIMACTL" "$(b1_manifest_field "$B1M" limactlSha256)" || b2e_blocked "extracted limactl missing or changed"
b1_check_lima_version "$LIMACTL" "$B1_LIMA_VERSION" || b2e_blocked "Lima binary is not v$B1_LIMA_VERSION"
b1_verify_sha256 "$IMAGE" "$B1_IMAGE_SHA256" || b2e_blocked "guest image missing or changed"

# --- 4. Node.js runtime asset (EC-01), re-verified ----------------------------------------------------------
PRIVATE="$ROOT/$PRIVATE_REL"; STATE="$PRIVATE/state"
# EC-ACC-39: the smoke mode has its own private raw and sanitized roots and never writes docs/evidence/.
if [ "$RUN_MODE" = smoke ]; then RAW_ROOT="$PRIVATE/smoke/raw"; SMOKE_SANITIZED_ROOT="$PRIVATE/smoke/sanitized"
else RAW_ROOT="$PRIVATE/raw"; SMOKE_SANITIZED_ROOT=""; fi
NM="$STATE/node-manifest.json"
NODE_TGZ="$PRIVATE/assets/$NODE_ARCHIVE"
[ -f "$NM" ] || b2e_blocked "Node.js manifest missing; run tools/b2-entry/bootstrap-node.sh first"
b2e_manifest_commit_bound "$NM" "$AUTHORIZED_COMMIT" || b2e_blocked "AUTHORIZED_COMMIT_MISMATCH: the Node.js manifest was not produced under this authorized commit; re-run bootstrap-node.sh with the same --authorized-commit"
# EC-ACC-41: the manifest must also be for exactly this execution mode (no SMOKE <-> FULL reuse).
REQUIRED_MANIFEST_MODE="$(b2e_required_manifest_mode "$RUN_MODE")" || b2e_blocked "MODE_INVALID: the runner mode is not SMOKE or FULL"
manifest_mode="$(b2e_manifest_mode_check "$NM" "$REQUIRED_MANIFEST_MODE")" || b2e_blocked "${manifest_mode:-NODE_MANIFEST_MODE_MISMATCH}: the Node.js manifest was not produced for this execution mode; re-run bootstrap-node.sh with $(b2e_flag_for_mode "$REQUIRED_MANIFEST_MODE") and the same --authorized-commit"
b2e_json_field "$NM" nodeResult | grep -qx VERIFIED || b2e_blocked "Node.js archive not verified"
b2e_json_field "$NM" shasumsResult | grep -qx MATCH || b2e_blocked "the official SHASUMS256.txt did not confirm the pin"
b2e_json_field "$NM" elf | grep -qx ELF64_LE_AARCH64 || b2e_blocked "bin/node is not ELF64 AArch64"
b1_verify_sha256 "$NODE_TGZ" "$NODE_SHA" || b2e_blocked "Node.js archive missing or changed"
NODE_BIN_SHA="$(b2e_json_field "$NM" binarySha256)"
[[ "$NODE_BIN_SHA" =~ ^[0-9a-f]{64}$ ]] || b2e_blocked "recorded bin/node digest is malformed"

# --- 5. private evidence directory, workspace, earlier evidence --------------------------------------------
b2e_private_dir_ok "$PRIVATE" || b2e_blocked "the private directory is not a 0700 directory owned by the current user"
b2e_private_ignored "$ROOT" "$PRIVATE_REL" || b2e_blocked "the private directory is not ignored by git"
if [ "$RUN_MODE" = smoke ]; then b2e_smoke_private_ignored "$ROOT" "$PRIVATE_REL" || b2e_blocked "the private smoke Evidence directories are not ignored by git"; fi
b1_workspace_clean "$ROOT" || b2e_blocked "the tracked workspace is not clean (content or mode changes present)"
b2e_previous_summary_preserved "$ROOT/docs/evidence/b2-entry" || b2e_blocked "an earlier B2 Entry summary has no identical copy under docs/evidence/b2-entry/history/"
b2e_b1_ledger_resolved "$B1P/state/vm-ledger" || b2e_blocked "a B1 VM is unresolved in the B1 ledger; resolve it with the B1 harness first"

# --- 6. the trial plan (FRESH_VM_PER_TRIAL); also validates the resource plan bounds ------------------------
TRIAL_FILE="$(mktemp)"; trap 'rm -f "$TRIAL_FILE"' EXIT
# EC-ACC-38: each mode has exactly one plan generator and one exact trial count; no fallback in either direction.
if [ "$RUN_MODE" = smoke ]; then
  node "$HERE/lib/smoke-plan.mjs" "$HERE/config/resource-plan.json" > "$TRIAL_FILE" || b2e_blocked "SMOKE_PLAN_INVALID: the 10-trial smoke plan could not be selected from the full plan"
  b2e_plan_count_ok "$TRIAL_FILE" "$B2E_SMOKE_TRIAL_COUNT" || b2e_blocked "SMOKE_PLAN_COUNT_MISMATCH: the smoke plan is not exactly $B2E_SMOKE_TRIAL_COUNT trials"
  b2e_plan_ids_ok "$TRIAL_FILE" "$(node "$HERE/lib/smoke-plan.mjs" --ids)" || b2e_blocked "SMOKE_PLAN_IDS_MISMATCH: the smoke trial IDs or their order differ from the Human-reviewed list"
else
  node "$HERE/lib/trial-plan.mjs" "$HERE/config/resource-plan.json" > "$TRIAL_FILE" || b2e_blocked "the trial plan could not be generated (resource plan unbounded?)"
  b2e_plan_count_ok "$TRIAL_FILE" "$B2E_FULL_TRIAL_COUNT" || b2e_blocked "FULL_PLAN_COUNT_MISMATCH: the full plan is not exactly $B2E_FULL_TRIAL_COUNT trials"
fi
[ -s "$TRIAL_FILE" ] || b2e_blocked "the trial plan is empty"

umask 077
if [ "$RUN_MODE" = smoke ]; then RUN_ID="b2e-smoke-$(date -u +%Y%m%dT%H%M%SZ)-$$"; else RUN_ID="b2e-$(date -u +%Y%m%dT%H%M%SZ)-$$"; fi
RAW="$RAW_ROOT/$RUN_ID"
mkdir -p "$RAW" "$STATE"
STATUS="$RAW/run-status.json"
STAGE=PRECONDITIONS
stage() { STAGE="$1"; b2e_status_write "$STATUS" "$STAGE" false 0 || b1_die "invalid stage"; }
LEDGER="$STATE/vm-ledger"; touch "$LEDGER"
VMS=()
on_exit() {
  local rc="$1"
  trap - EXIT
  set +e
  rm -f "$TRIAL_FILE"
  # Cleanup retry (EC-ACC-25): every trial VM without a verified "done" gets one more verified delete.
  if ! b2e_cleanup_trial_vms "$LIMACTL" "$LEDGER" "$RAW/vm-delete.log" "${LIMA_HOME:-}" "${VMS[@]:-}"; then
    [ "$rc" -eq 0 ] && rc=1
    printf 'B2E_CLEANUP_INCOMPLETE: a trial VM is still not verified as deleted; the next run recovers it before any trial\n' >&2
  fi
  if [ "$rc" -eq 0 ] && [ "$STAGE" = COMPLETE ]; then b2e_status_write "$STATUS" COMPLETE true 0
  else [ "$rc" -eq 0 ] && rc=1; b2e_status_write "$STATUS" "$STAGE" false "$rc"; printf 'B2E_FAILED stage=%s exit=%s\n' "$STAGE" "$rc" >&2; fi
  exit "$rc"
}
trap 'on_exit $?' EXIT
stage PRECONDITIONS

# --- 7. dedicated Lima home (the B1 one), socket path preflight, stale-run recovery ----------------------------
LIMA_HOME="$(b1_lima_home_path)" || b2e_blocked "HOME is not a usable absolute directory for the dedicated Lima home"
if [ -e "$LIMA_HOME" ] || [ -L "$LIMA_HOME" ]; then
  [ "$(b1_lima_home_check "$LIMA_HOME")" = PASS ] || b2e_blocked "the dedicated Lima home is not a 0700 directory owned by the current user"
fi
export LIMA_HOME
RUN_TAG="$(b1_run_tag "$RUN_ID")"
TRIAL_TOTAL="$(grep -c . "$TRIAL_FILE" | tr -d ' ')"
# Socket path preflight for the longest planned VM name (b2e-<runtag>-<n>).
[ "$(b1_socket_path_check "$LIMA_HOME" "$(b2e_vm_name "$RUN_TAG" "$TRIAL_TOTAL")")" = PASS ] || b2e_blocked "the Lima socket path for a planned VM would reach UNIX_PATH_MAX"
b1_recover_vms "$LIMACTL" "$LEDGER" "$RAW/vm-delete.log" "$LIMA_HOME" "" || b2e_blocked "an earlier B2 Entry VM could not be verified as deleted"
[ "$(b1_lima_home_check "$LIMA_HOME")" = PASS ] || b2e_blocked "the dedicated Lima home is not a 0700 directory owned by the current user"

OBS="$RAW/observations.jsonl"; : > "$OBS"
hobs() { printf '{"scope":"%s","group":"%s","subject":"%s","case":"%s","check":"%s","observed":"%s"}\n' "$1" "$2" "$3" "$4" "$5" "$6" >> "$OBS"; }
hobs rs EC03 plan plan bounded YES   # trial-plan.mjs validated the resource plan bounds above

# --- 8. verified harness bundle (ustar: no extended attributes) ------------------------------------------------
BUNDLE_DIR="$STATE/bundle"; BUNDLE="$STATE/b2e-bundle.tar"
# RC-01 (EC-ACC-28): explicit 0755 / 0644 modes, independent of the umask 077 above and of cp -R; then verified.
b2e_stage_bundle "$HERE" "$ROOT" "$BUNDLE_DIR" "$BUNDLE" || b2e_blocked "the harness bundle could not be staged (special file or copy failure)"
[ "$(node "$HERE/lib/bundle-check.mjs" "$BUNDLE" 2>/dev/null)" = B2E_BUNDLE_MODES_OK ] || b2e_blocked "TARGET_HARNESS_MODES_INVALID: the harness bundle is not 0755 directories / 0644 files with every target file present"
BUNDLE_SHA="$(b1_sha256 "$BUNDLE")"

# --- 9. one fresh VM per trial --------------------------------------------------------------------------------
CONFIG="$STATE/b2e-vm.yaml"
VM=""; CONFIG_OK=NO; BUNDLE_OK=NO
vm_up() {   # index (sets VM, CONFIG_OK, BUNDLE_OK)
  local name; name="$(b2e_vm_name "$RUN_TAG" "$1")"; VM="$name"; CONFIG_OK=NO; BUNDLE_OK=NO
  [ "$(b1_vm_presence "$LIMACTL" "$LIMA_HOME" "$name")" = ABSENT ] || b2e_blocked "a Lima instance with the planned name already exists or cannot be inspected"
  [ "$(b1_socket_path_check "$LIMA_HOME" "$name")" = PASS ] || b2e_blocked "the Lima socket path would reach UNIX_PATH_MAX"
  b1_verify_sha256 "$IMAGE" "$B1_IMAGE_SHA256" || b2e_blocked "guest image changed before VM creation"
  sed -e "s|@IMAGE_PATH@|$IMAGE|" -e "s|@IMAGE_SHA256@|$B1_IMAGE_SHA256|" "$ROOT/tools/b1/config/b1-isolation.yaml.tmpl" > "$CONFIG"
  echo "intent $name $LIMA_HOME" >> "$LEDGER"; VMS+=("$name")
  "$LIMACTL" create --tty=false --name "$name" "$CONFIG" > "$RAW/$name.create.log" 2>&1
  echo "created $name" >> "$LEDGER"
  "$LIMACTL" start --tty=false "$name" > "$RAW/$name.start.log" 2>&1
  "$LIMACTL" list --json "$name" > "$RAW/$name.list.json" 2>/dev/null || true
  # EC-ACC-26: YES only from the B2 wrapper's exact B2E_LIMA_CONFIG_OK (complete 12-check set, every value YES).
  CONFIG_OK="$(b2e_lima_config_ok "$HERE" "$RAW/$name.list.json")"
  "$LIMACTL" copy "$BUNDLE" "$name:/tmp/b2e-bundle.tar" > /dev/null
  "$LIMACTL" copy "$NODE_TGZ" "$name:/tmp/b2e-node.tar.gz" > /dev/null
  if "$LIMACTL" shell "$name" sudo sh -c "echo '$BUNDLE_SHA  /tmp/b2e-bundle.tar' | sha256sum -c --quiet - && rm -rf /opt/b2e/harness && mkdir -p /opt/b2e/harness && tar --no-same-owner -xf /tmp/b2e-bundle.tar -C /opt/b2e/harness && chown -R root:root /opt/b2e && chmod 0755 /opt/b2e /opt/b2e/harness && chmod -R a-w /opt/b2e/harness" \
    > /dev/null 2> "$RAW/$name.bundle.stderr"; then BUNDLE_OK=YES; fi
}
guest() {   # scope mode [args...]
  local sc="$1" mode="$2"; shift 2
  "$LIMACTL" shell "$VM" sudo bash /opt/b2e/harness/guest/entry-guest.sh "$mode" "$@" < /dev/null 2> "$RAW/$VM.$mode.stderr" \
    | sed -e "s/^{/{\"scope\":\"$sc\",/" >> "$OBS" || hobs "$sc" BACKEND guest "$mode" exit PROBE_ERROR
}

# One trial in one fresh VM; called by b2e_run_trials (lib/host.sh), which then verifies the delete and stops the
# run at once when it is not DELETED (EC-ACC-25).
b2e_trial_observe() { hobs "$1" BACKEND vm "$2" "$3" "$4"; }
b2e_trial_execute() {   # index trialId scope group kind caseName rest
  local trialId="$2" scope="$3" kind="$5" caseName="$6" rest="$7"
  stage VM_CREATE
  vm_up "$1"
  B2E_TRIAL_VM="$VM"
  hobs "$scope" BACKEND vm "$trialId" config_ok "$CONFIG_OK"
  hobs "$scope" BACKEND vm "$trialId" harness_bundle "$BUNDLE_OK"
  if [ "$BUNDLE_OK" != YES ] || [ "$CONFIG_OK" != YES ]; then
    hobs "$scope" BACKEND vm "$trialId" vm_deleted "$(b1_vm_delete_verified "$LIMACTL" "$VM" "$LEDGER" "$RAW/vm-delete.log" "$LIMA_HOME")"
    b2e_blocked "trial $trialId: the VM configuration or the verified harness bundle could not be confirmed"
  fi
  stage GUEST_PROBES
  guest "$scope" install "$trialId" "$NODE_SHA" "$NODE_BIN_SHA" "$NODE_VERSION"
  # RC-01 (EC-ACC-28): the trial starts only when the target can read every fixture and cannot write the harness.
  b2e_target_harness_ok "$OBS" "$scope" "$trialId" || b2e_blocked "trial $trialId: TARGET_HARNESS_NOT_READABLE_OR_WRITABLE: the target cannot read the fixtures, or can write the harness; no trial was started"
  # shellcheck disable=SC2086
  set -- $rest
  case "$kind" in
    availability)        guest "$scope" availability "$1" ;;
    engagement_baseline) guest "$scope" engagement-baseline "$1" "$caseName" ;;
    engagement_observe)  guest "$scope" engagement-observe "$1" "$caseName" "$2" "$3" ;;
    resource)            guest "$scope" resource "$caseName" "$@" ;;
    *) b2e_blocked "unknown trial kind: $kind" ;;
  esac
  stage VM_CLEANUP
}
b2e_run_trials "$TRIAL_FILE" "$LIMACTL" "$LEDGER" "$RAW/vm-delete.log" "$LIMA_HOME"

# Defense in depth: every created trial VM has a verified "done" ledger line (FRESH_VM_PER_TRIAL).
b2e_trial_vms_resolved "$LEDGER" "${VMS[@]:-}" || b2e_blocked "a trial VM is not recorded as verified deleted (FRESH_VM_PER_TRIAL requires every trial VM to be confirmed gone)"
# The executed harness is still the Human-approved commit (EC-ACC-27).
commit_gate="$(b2e_authorized_commit_check "$ROOT" "$AUTHORIZED_COMMIT")" || b2e_blocked "${commit_gate:-AUTHORIZED_COMMIT_MISMATCH}: HEAD changed during the run"

HARNESS_COMMIT="$(git -C "$ROOT" rev-parse HEAD)"
if [ "$RUN_MODE" = smoke ]; then
  # EC-ACC-39 / EC-ACC-40: the smoke run has its own raw kind and its own sanitizer, which writes only to the private
  # smoke sanitized root (never the public Evidence directory, never the first Actual Evidence) and decides nothing.
  cat > "$RAW/run.json" <<JSON
{
  "kind": "b2e-smoke-raw-run",
  "evidenceClass": "SMOKE_PROBE",
  "runId": "$RUN_ID",
  "completed": true,
  "plannedTrialCount": $B2E_SMOKE_TRIAL_COUNT,
  "harnessCommit": "$HARNESS_COMMIT",
  "authorizedHarnessCommit": "$AUTHORIZED_COMMIT",
  "authorizationScope": "TASK_B_B2_ENTRY_CLOSURE_ONLY",
  "limaVersion": "$B1_LIMA_VERSION",
  "limaArchiveSha256": "$B1_LIMA_SHA256",
  "imageSha256": "$B1_IMAGE_SHA256",
  "nodeVersion": "$NODE_VERSION",
  "nodeArchiveSha256": "$NODE_SHA",
  "nodeBinarySha256": "$NODE_BIN_SHA",
  "bundleSha256": "$BUNDLE_SHA"
}
JSON
  stage SANITIZE
  mkdir -p "$SMOKE_SANITIZED_ROOT"
  node "$HERE/sanitize-smoke-evidence.mjs" "$RAW" "$SMOKE_SANITIZED_ROOT/$RUN_ID"
  stage COMPLETE
  exit 0
fi
cat > "$RAW/run.json" <<JSON
{
  "kind": "b2e-raw-run",
  "evidenceClass": "ACTUAL_HOST_PROBE",
  "runId": "$RUN_ID",
  "completed": true,
  "harnessCommit": "$HARNESS_COMMIT",
  "authorizedHarnessCommit": "$AUTHORIZED_COMMIT",
  "authorizationScope": "TASK_B_B2_ENTRY_CLOSURE_ONLY",
  "limaVersion": "$B1_LIMA_VERSION",
  "limaArchiveSha256": "$B1_LIMA_SHA256",
  "imageSha256": "$B1_IMAGE_SHA256",
  "nodeVersion": "$NODE_VERSION",
  "nodeArchiveSha256": "$NODE_SHA",
  "nodeBinarySha256": "$NODE_BIN_SHA",
  "bundleSha256": "$BUNDLE_SHA"
}
JSON
stage SANITIZE
node "$HERE/sanitize-evidence.mjs" "$RAW" "$ROOT/docs/evidence/b2-entry"
stage COMPLETE
