// EC-ACC-25: a trial deletion that is not verified DELETED prevents the next trial from starting. The real trial
// driver (lib/host.sh b2e_run_trials) and the real B1 delete verification (tools/b1/lib/host.sh) run against a local
// limactl stub in a throwaway Lima home. No Lima, no VM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { B2E, ROOT, run, tmp } from './support.mjs';

const B1_HOST = path.join(ROOT, 'tools/b1/lib/host.sh');
const B2_HOST = path.join(B2E, 'lib/host.sh');
const PLAN = ['t1 st EC02 availability availability strace', 't2 fa EC02 availability availability fanotify', 't3 in EC02 availability availability inotify'];

// policy: ok | fail_once (delete exits 1 the first time) | fail_always | leftover (delete exits 0, VM stays) |
// list_error (the inspection fails). It applies to the VM with index `target`; the other VMs delete normally.
function scenario(t, policy, target = 1) {
  const d = tmp(t, 'b2e-trial-');
  const home = path.join(d, 'home'), stub = path.join(d, 'stub');
  fs.mkdirSync(home, { mode: 0o700 }); fs.mkdirSync(stub);
  fs.writeFileSync(path.join(stub, 'policy'), policy);
  const limactl = path.join(d, 'limactl');
  fs.writeFileSync(limactl, `#!/bin/sh
S='${stub}'
p="$(cat "$S/policy")"
case "$1" in
  delete)
    n="$3"; echo "delete $n" >> "$S/calls"
    c=$(( $(cat "$S/count.$n" 2>/dev/null || echo 0) + 1 )); echo "$c" > "$S/count.$n"
    case "$n" in *-${target})
      case "$p" in
        fail_once) [ "$c" -eq 1 ] && exit 1 ;;
        fail_always) exit 1 ;;
        leftover) exit 0 ;;
      esac ;;
    esac
    rm -rf "$LIMA_HOME/$n"; exit 0 ;;
  list)
    case "$p" in list_error) [ -e "$S/listfail" ] && exit 1 ;; esac
    ls "$LIMA_HOME"; exit 0 ;;
esac
exit 2
`, { mode: 0o755 });
  const plan = path.join(d, 'plan'); fs.writeFileSync(plan, `${PLAN.join('\n')}\n`);
  const ledger = path.join(d, 'ledger'), log = path.join(d, 'vm-delete.log'), out = path.join(d, 'out');
  fs.writeFileSync(ledger, '');
  // The caller side mirrors run-entry-probes.sh: the trial body records the VM in VMS and the ledger, the EXIT trap
  // runs the real cleanup retry (b2e_cleanup_trial_vms) with the recorded VMs.
  const script = `set -euo pipefail
source '${B1_HOST}'; source '${B2_HOST}'
LIMACTL='${limactl}'; LEDGER='${ledger}'; LOG='${log}'; LH='${home}'; OUT='${out}'; S='${stub}'
VMS=()
b2e_trial_execute() {
  local n="b2e-t-$1"
  echo "start $2" >> "$OUT"
  echo "intent $n $LH" >> "$LEDGER"; VMS+=("$n")
  mkdir "$LH/$n"; echo "created $n" >> "$LEDGER"
  [ "$(cat "$S/policy")" = list_error ] && [ "$1" = ${target} ] && touch "$S/listfail"
  B2E_TRIAL_VM="$n"
}
b2e_trial_observe() { echo "obs $1 $2 $3 $4" >> "$OUT"; }
on_exit() {
  local rc="$1"; trap - EXIT; set +e
  if b2e_cleanup_trial_vms "$LIMACTL" "$LEDGER" "$LOG" "$LH" "\${VMS[@]:-}"; then echo cleanup_ok >> "$OUT"; else echo cleanup_incomplete >> "$OUT"; fi
  exit "$rc"
}
trap 'on_exit $?' EXIT
b2e_run_trials '${plan}' "$LIMACTL" "$LEDGER" "$LOG" "$LH"
b2e_trial_vms_resolved "$LEDGER" "\${VMS[@]:-}" || b2e_blocked "unresolved"
echo all_trials_finished >> "$OUT"
`;
  const r = run('/bin/bash', ['-c', script]);
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);
  return { r, out: read(out), ledger: read(ledger), cleanup: read(`${log}.cleanup`), calls: read(path.join(stub, 'calls')), present: fs.readdirSync(home) };
}
const starts = (s) => s.out.filter((l) => l.startsWith('start ')).map((l) => l.slice(6));

test('EC-ACC-25 every trial VM verified DELETED: all trials run, no cleanup retry needed', (t) => {
  const s = scenario(t, 'ok');
  assert.equal(s.r.status, 0, s.r.stderr);
  assert.deepEqual(starts(s), ['t1', 't2', 't3']);
  for (const [i, sc] of [[1, 'st'], [2, 'fa'], [3, 'in']]) { assert.ok(s.out.includes(`obs ${sc} t${i} vm_deleted DELETED`)); assert.ok(s.ledger.includes(`done b2e-t-${i}`)); }
  assert.ok(s.out.includes('all_trials_finished')); assert.ok(s.out.includes('cleanup_ok'));
  assert.deepEqual(s.cleanup, []); assert.deepEqual(s.present, []);
});
test('EC-ACC-25 deletion failure: the run stops at once, the next trial never starts, the cleanup retries', (t) => {
  const s = scenario(t, 'fail_always');
  assert.equal(s.r.status, 3);
  assert.match(s.r.stderr, /B2E_BLOCKED: trial t1: the trial VM was not verified as deleted \(VERIFY_ERROR\); no further trial is started \(FRESH_VM_PER_TRIAL\)/);
  assert.deepEqual(starts(s), ['t1']);
  assert.ok(s.out.includes('obs st t1 vm_deleted VERIFY_ERROR'));
  assert.ok(!s.out.includes('all_trials_finished'));
  // EXIT cleanup retried the delete once more; it still failed, so the VM stays unresolved (no "done").
  assert.deepEqual(s.calls, ['delete b2e-t-1', 'delete b2e-t-1']);
  assert.deepEqual(s.cleanup, ['b2e-t-1 VERIFY_ERROR']);
  assert.ok(s.out.includes('cleanup_incomplete'));
  assert.ok(!s.ledger.includes('done b2e-t-1'));
  assert.deepEqual(s.present, ['b2e-t-1']);
});
test('EC-ACC-25 VERIFY_ERROR (inspection failure after delete) stops the run; nothing is inferred as DELETED', (t) => {
  const s = scenario(t, 'list_error');
  assert.equal(s.r.status, 3);
  assert.match(s.r.stderr, /trial t1: the trial VM was not verified as deleted \(VERIFY_ERROR\)/);
  assert.deepEqual(starts(s), ['t1']);
  assert.deepEqual(s.cleanup, ['b2e-t-1 VERIFY_ERROR']);
  assert.ok(!s.ledger.includes('done b2e-t-1'));
});
test('EC-ACC-25 LEFTOVER (delete reported success, VM still present) stops the run', (t) => {
  const s = scenario(t, 'leftover');
  assert.equal(s.r.status, 3);
  assert.match(s.r.stderr, /trial t1: the trial VM was not verified as deleted \(LEFTOVER\)/);
  assert.deepEqual(starts(s), ['t1']);
  assert.ok(s.out.includes('obs st t1 vm_deleted LEFTOVER'));
  assert.deepEqual(s.cleanup, ['b2e-t-1 LEFTOVER']); assert.ok(s.out.includes('cleanup_incomplete'));
});
test('EC-ACC-25 cleanup retry: a VM whose first delete failed is deleted by the EXIT retry, and the run still fails', (t) => {
  const s = scenario(t, 'fail_once');
  assert.equal(s.r.status, 3);   // the retry succeeding never turns the stopped run into a success
  assert.deepEqual(starts(s), ['t1']);
  assert.ok(s.out.includes('obs st t1 vm_deleted VERIFY_ERROR'));
  assert.deepEqual(s.calls, ['delete b2e-t-1', 'delete b2e-t-1']);
  assert.deepEqual(s.cleanup, ['b2e-t-1 DELETED']);
  assert.ok(s.ledger.includes('done b2e-t-1')); assert.ok(s.out.includes('cleanup_ok'));
  assert.deepEqual(s.present, []);
  assert.ok(!s.out.includes('all_trials_finished'));
});
test('EC-ACC-25 a failure in a middle trial stops before the following trial; earlier verified VMs are not retried', (t) => {
  const s = scenario(t, 'fail_always', 2);
  assert.equal(s.r.status, 3);
  assert.deepEqual(starts(s), ['t1', 't2']);
  assert.ok(s.ledger.includes('done b2e-t-1'));
  assert.deepEqual(s.calls, ['delete b2e-t-1', 'delete b2e-t-2', 'delete b2e-t-2']);
  assert.deepEqual(s.cleanup, ['b2e-t-2 VERIFY_ERROR']);
});
test('EC-ACC-25 run-entry-probes.sh uses the stopping driver and the cleanup retry (no deferred ALL_DELETED)', () => {
  const sh = fs.readFileSync(path.join(B2E, 'run-entry-probes.sh'), 'utf8');
  const host = fs.readFileSync(B2_HOST, 'utf8');
  assert.match(sh, /^b2e_run_trials "\$TRIAL_FILE" "\$LIMACTL" "\$LEDGER" "\$RAW\/vm-delete\.log" "\$LIMA_HOME"$/m);
  assert.match(sh, /b2e_cleanup_trial_vms "\$LIMACTL" "\$LEDGER" "\$RAW\/vm-delete\.log" "\$\{LIMA_HOME:-\}" "\$\{VMS\[@\]:-\}"/);
  assert.match(sh, /^b2e_trial_execute\(\) \{/m);
  assert.doesNotMatch(sh, /ALL_DELETED/);
  assert.doesNotMatch(sh, /while read -r trialId/);   // the only trial loop is the stopping driver in lib/host.sh
  // The driver blocks inside the loop, right after the verified delete.
  const loop = host.slice(host.indexOf('b2e_run_trials() {'), host.indexOf('\n}\n', host.indexOf('b2e_run_trials() {')));
  const iDel = loop.indexOf('b1_vm_delete_verified'), iObs = loop.indexOf('b2e_trial_observe'), iGate = loop.indexOf('if [ "$del" != DELETED ]; then'), iBlock = loop.indexOf('b2e_blocked "trial $trialId: the trial VM was not verified as deleted'), iDone = loop.indexOf('done');
  assert.ok(iDel > 0 && iDel < iObs && iObs < iGate && iGate < iBlock && iBlock < iDone, `${iDel} ${iObs} ${iGate} ${iBlock} ${iDone}`);
});
