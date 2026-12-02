# shellcheck shell=bash
# Host-side helpers of the B2 Entry Closure harness (bash 3.2 compatible). No network access happens here.
# The approved B1 host helpers (tools/b1/lib/{common,pins,host}.sh) are sourced read-only by the callers.

b2e_blocked() { printf 'B2E_BLOCKED: %s\n' "$*" >&2; exit 3; }
b2e_log() { printf 'B2E: %s\n' "$*" >&2; }

# Reads one string field of a private JSON manifest with a JSON parser (not grep).
b2e_json_field() {
  node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=m[process.argv[2]];if(typeof v!=="string"||v==="")process.exit(1);process.stdout.write(v)' "$1" "$2"
}

# The private directory must be ignored by git (raw evidence and assets can never be staged by accident).
b2e_private_ignored() {   # root relative-path
  git -C "$1" check-ignore -q "$2/raw/probe-ignore-check" 2>/dev/null && git -C "$1" check-ignore -q "$2/assets/probe-ignore-check" 2>/dev/null
}

# A real 0700 directory (not a symlink) owned by the current user. Reuses the B1 stat helpers (OS dialect).
b2e_private_dir_ok() {
  [ -d "$1" ] && [ ! -L "$1" ] && [ "$(b1_stat_uid "$1" 2>/dev/null)" = "$(id -u)" ] && [ "$(b1_stat_mode "$1" 2>/dev/null)" = 700 ]
}

# Every existing sanitized summary needs a byte-identical copy under <dir>/history/*/ before a new run.
b2e_previous_summary_preserved() {   # evidence-dir
  local dir="$1" f h found
  for f in b2-entry-summary.json b2-entry-summary.md; do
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

# Read-only check of the B1 VM ledger: every recorded VM has a "done" line. B2 Entry never edits it.
b2e_b1_ledger_resolved() {   # ledger
  local name
  [ -f "$1" ] || return 0
  for name in $(awk '$1=="intent"||$1=="vm"||$1=="created"{print $2}' "$1" | sort -u); do
    grep -qx "done $name" "$1" || return 1
  done
  return 0
}

# --- Human Authorization bound to the independently reviewed harness commit (EC-ACC-27) -------------------
# Prints one token; returns 0 only for AUTHORIZED_COMMIT_OK. Only an exact 40-hex lowercase commit SHA is accepted
# (no branch name, no short SHA, no ref expression), and it must equal the checked-out HEAD. Pure git; no network,
# no file is written.
b2e_authorized_commit_check() {   # root authorized-sha
  local root="$1" want="$2" head
  if [ -z "$want" ]; then echo AUTHORIZED_COMMIT_MISSING; return 1; fi
  if [ "${#want}" -ne 40 ] || ! [[ "$want" =~ ^[0-9a-f]{40}$ ]]; then echo AUTHORIZED_COMMIT_MALFORMED; return 1; fi
  head="$(git -C "$root" rev-parse --verify -q HEAD 2>/dev/null)" || { echo HEAD_UNREADABLE; return 1; }
  if ! [[ "$head" =~ ^[0-9a-f]{40}$ ]]; then echo HEAD_UNREADABLE; return 1; fi
  if [ "$head" != "$want" ]; then echo AUTHORIZED_COMMIT_MISMATCH; return 1; fi
  echo AUTHORIZED_COMMIT_OK
}
# --- explicit execution mode of the Human Authorization (EC-ACC-41) --------------------------------------------
# The only two authorization modes. Nothing is inferred: an unknown, empty or missing value is refused.
#   --authorized-smoke-run  -> SMOKE  (the 10-trial smoke plan)
#   --authorized-actual-run -> FULL   (the 94-trial full plan)
b2e_mode_from_flag() {   # flag -> SMOKE | FULL (0) ; MODE_FLAG_INVALID (1)
  case "$1" in
    --authorized-smoke-run) echo SMOKE ;;
    --authorized-actual-run) echo FULL ;;
    *) echo MODE_FLAG_INVALID; return 1 ;;
  esac
}
b2e_flag_for_mode() {   # SMOKE | FULL -> the runner flag of exactly that mode
  case "$1" in
    SMOKE) echo --authorized-smoke-run ;;
    FULL) echo --authorized-actual-run ;;
    *) echo MODE_INVALID; return 1 ;;
  esac
}
# The manifest mode a runner mode requires (run-entry-probes.sh RUN_MODE smoke | full).
b2e_required_manifest_mode() {   # smoke | full -> SMOKE | FULL
  case "$1" in
    smoke) echo SMOKE ;;
    full) echo FULL ;;
    *) echo MODE_INVALID; return 1 ;;
  esac
}
# The private Node.js manifest was produced for exactly this execution mode. Prints one closed token; 0 only for
# NODE_MANIFEST_MODE_OK. No manifest value or path is printed.
b2e_manifest_mode_check() {   # node-manifest SMOKE|FULL
  case "$2" in SMOKE|FULL) ;; *) echo NODE_MANIFEST_MODE_REQUEST_INVALID; return 1 ;; esac
  local out
  out="$(node -e '
    const fs = require("fs"); let m;
    try { m = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch { console.log("NODE_MANIFEST_UNREADABLE"); process.exit(1); }
    if (!m || typeof m !== "object" || Array.isArray(m)) { console.log("NODE_MANIFEST_UNREADABLE"); process.exit(1); }
    if (!Object.hasOwn(m, "authorizationMode")) { console.log("NODE_MANIFEST_MODE_MISSING"); process.exit(1); }
    const v = m.authorizationMode;
    if (v !== "SMOKE" && v !== "FULL") { console.log("NODE_MANIFEST_MODE_UNKNOWN"); process.exit(1); }
    if (v !== process.argv[2]) { console.log("NODE_MANIFEST_MODE_MISMATCH"); process.exit(1); }
    console.log("NODE_MANIFEST_MODE_OK");' "$1" "$2" 2>/dev/null)" || { echo "${out:-NODE_MANIFEST_UNREADABLE}"; return 1; }
  [ "$out" = NODE_MANIFEST_MODE_OK ] || { echo NODE_MANIFEST_UNREADABLE; return 1; }
  echo "$out"
}
# The private Node.js manifest must have been produced by bootstrap-node.sh under the same authorized commit.
b2e_manifest_commit_bound() {   # node-manifest authorized-sha
  local got
  got="$(b2e_json_field "$1" authorizedHarnessCommit 2>/dev/null)" || return 1
  [[ "$got" =~ ^[0-9a-f]{40}$ ]] && [ "$got" = "$2" ]
}

# --- Lima configuration of a trial VM (EC-ACC-26) ----------------------------------------------------------
# YES only when the B2 wrapper (lib/lima-config-verify.mjs) prints exactly B2E_LIMA_CONFIG_OK. No output, any other
# output or a non-zero exit is NO: an empty checker output can never leave the configuration confirmed.
b2e_lima_config_ok() {   # here list-json
  local out
  out="$(node "$1/lib/lima-config-verify.mjs" "$2" 2>/dev/null)" || { echo NO; return 0; }
  if [ "$out" = B2E_LIMA_CONFIG_OK ]; then echo YES; else echo NO; fi
}

# --- FRESH_VM_PER_TRIAL trial driver (EC-ACC-25) ---------------------------------------------------------
# The caller defines:
#   b2e_trial_execute <index> <trialId> <scope> <group> <kind> <case> <rest>  creates one fresh VM, sets
#                     B2E_TRIAL_VM to its name and runs exactly one trial in it
#   b2e_trial_observe <scope> <trialId> <check> <value>                        records a BACKEND observation
# After every trial the VM delete is verified with the B1 helper. A state other than DELETED (LEFTOVER,
# VERIFY_ERROR, empty) is recorded and stops the run at once (B2E_BLOCKED, exit 3): the next trial is never
# started. The caller's EXIT cleanup (b2e_cleanup_trial_vms) then retries the delete.
B2E_TRIAL_VM=""
b2e_run_trials() {   # trial-file limactl ledger delete-log home
  local file="$1" limactl="$2" ledger="$3" log="$4" home="$5" index=0 trialId scope group kind caseName rest del
  exec 3< "$file"
  while read -r trialId scope group kind caseName rest <&3; do
    [ -n "${trialId:-}" ] || continue
    index=$((index + 1))
    B2E_TRIAL_VM=""
    b2e_trial_execute "$index" "$trialId" "$scope" "$group" "$kind" "$caseName" "${rest:-}"
    [ -n "$B2E_TRIAL_VM" ] || { exec 3<&-; b2e_blocked "trial $trialId: no trial VM was recorded"; }
    del="$(b1_vm_delete_verified "$limactl" "$B2E_TRIAL_VM" "$ledger" "$log" "$home")" || del=VERIFY_ERROR
    b2e_trial_observe "$scope" "$trialId" vm_deleted "${del:-VERIFY_ERROR}"
    if [ "$del" != DELETED ]; then
      exec 3<&-
      b2e_blocked "trial $trialId: the trial VM was not verified as deleted (${del:-VERIFY_ERROR}); no further trial is started (FRESH_VM_PER_TRIAL)"
    fi
  done
  exec 3<&-
}
# EXIT cleanup retry: one more verified delete for every trial VM without a "done" ledger line. Outcomes
# "<vm> <STATE>" are appended to "<delete-log>.cleanup" (operational, no paths). Returns 0 only when every retried
# VM is DELETED; otherwise the VM stays unresolved in the ledger and the next run's recovery must resolve it first.
b2e_cleanup_trial_vms() {   # limactl ledger delete-log home vm...
  local limactl="$1" ledger="$2" log="$3" home="$4" n st ok=0
  shift 4
  for n in "$@"; do
    [ -n "$n" ] || continue
    grep -qx "done $n" "$ledger" 2>/dev/null && continue
    st="$(b1_vm_delete_verified "$limactl" "$n" "$ledger" "$log" "$home")" || st=VERIFY_ERROR
    echo "$n ${st:-VERIFY_ERROR}" >> "$log.cleanup"
    [ "$st" = DELETED ] || ok=1
  done
  return "$ok"
}
# Defense in depth after the loop: every created trial VM has a verified "done" ledger line.
b2e_trial_vms_resolved() {   # ledger vm...
  local ledger="$1" n
  shift
  for n in "$@"; do
    [ -n "$n" ] || continue
    grep -qx "done $n" "$ledger" 2>/dev/null || return 1
  done
  return 0
}

# --- RC-01 target-readable harness bundle (EC-ACC-28) ----------------------------------------------------------
# Stages the harness bundle with EXPLICIT modes: every directory 0755, every regular file 0644, never inherited from
# the caller's umask (run-entry-probes.sh runs under umask 077) or from cp -R. Any symlink or special file is
# refused. The guest extracts it root:root and a-w, so the target can read and traverse it but never write it.
b2e_stage_bundle() {   # here root stage-dir bundle-tar
  local here="$1" root="$2" dir="$3" tar="$4"
  rm -rf "$dir" "$tar"
  mkdir -p "$dir/b1" || return 1
  cp -R "$here/lib" "$here/config" "$here/guest" "$dir/" || return 1
  cp "$root/tools/b1/guest/probe-guest.sh" "$dir/b1/probe-guest.sh" || return 1
  find "$dir" -name __pycache__ -prune -exec rm -rf {} +   # only committed sources enter the guest
  [ -z "$(find "$dir" ! -type f ! -type d)" ] || return 1
  find "$dir" -type d -exec chmod 0755 {} + || return 1
  find "$dir" -type f -exec chmod 0644 {} + || return 1
  ( cd "$dir" && COPYFILE_DISABLE=1 tar --format ustar -cf "$tar" lib config guest b1 )
}
# The install-mode preflight of this trial reported target_readable YES and target_nonwritable YES (exact lines).
b2e_target_harness_ok() {   # observations scope trialId
  grep -Fqx "{\"scope\":\"$2\",\"group\":\"BACKEND\",\"subject\":\"harness\",\"case\":\"$3\",\"check\":\"target_readable\",\"observed\":\"YES\"}" "$1" 2>/dev/null \
    && grep -Fqx "{\"scope\":\"$2\",\"group\":\"BACKEND\",\"subject\":\"harness\",\"case\":\"$3\",\"check\":\"target_nonwritable\",\"observed\":\"YES\"}" "$1" 2>/dev/null
}

# --- explicit smoke / full modes (EC-ACC-38) ---------------------------------------------------------------------
# The exact trial count of each mode (lib/smoke-plan.mjs SMOKE_TRIAL_COUNT / FULL_TRIAL_COUNT; a test checks they agree).
B2E_SMOKE_TRIAL_COUNT=10
B2E_FULL_TRIAL_COUNT=94
b2e_plan_count_ok() {   # trial-file expected-count
  local n
  n="$(grep -c . "$1" 2>/dev/null | tr -d ' ')" || return 1
  [ -n "$n" ] && [ "$n" = "$2" ]
}
# The first column of the trial file is exactly the expected space-separated ID list, in order.
b2e_plan_ids_ok() {   # trial-file "id1 id2 ..."
  local got
  got="$(awk 'NF {printf "%s%s", (n++ ? " " : ""), $1}' "$1" 2>/dev/null)" || return 1
  [ -n "$2" ] && [ "$got" = "$2" ]
}
# The private smoke Evidence roots are ignored by git (EC-ACC-39).
b2e_smoke_private_ignored() {   # root relative-private-path
  git -C "$1" check-ignore -q "$2/smoke/raw/probe-ignore-check" 2>/dev/null && git -C "$1" check-ignore -q "$2/smoke/sanitized/probe-ignore-check" 2>/dev/null
}

B2E_VM_ROLES="st fa in rs"
b2e_vm_name() { printf 'b2e-%s-%s' "$1" "$2"; }   # runTag role

# Private operational status (diagnostics only; the sanitizer never reads it).
B2E_STAGES="PRECONDITIONS VM_CREATE GUEST_PROBES VM_CLEANUP SANITIZE COMPLETE"
b2e_status_write() {   # file stage completed exitCode
  case " $B2E_STAGES " in *" $2 "*) ;; *) return 1 ;; esac
  case "$3" in true|false) ;; *) return 1 ;; esac
  case "$4" in ''|*[!0-9]*) return 1 ;; esac
  printf '{\n  "kind": "b2e-operational-status",\n  "stage": "%s",\n  "completed": %s,\n  "exitCode": %s\n}\n' "$2" "$3" "$4" > "$1.tmp" && mv "$1.tmp" "$1"
}
