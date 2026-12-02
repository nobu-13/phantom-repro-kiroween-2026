// HD-0036-B2-P2 (P2C): the Production Facts Adapter over TEST sources, and one integration of the P2 cores over the
// in-memory fakes (facts -> start V2 -> WATCH_STARTED through the file system binding -> registration -> a Watchdog Human
// Gate -> its persistence). This file imports no node:fs and no node:os; nothing real is read or written. PRODUCTION is
// refused before any source is asked; no facts value reaches a production entry.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { canonicalJson } from '../src/canonical-digest.ts';
import { createEvidenceStorePortV31 } from '../src/reference-probe-evidence-fs-binding.ts';
import type { EvidenceStorePortV31 } from '../src/reference-probe-evidence-store.ts';
import { decideLifecycleStartV2 } from '../src/reference-probe-lifecycle.ts';
import { appendLifecycleEventFile, decideRunRegistration, persistHumanGate } from '../src/reference-probe-lifecycle-writer.ts';
import {
  BOOT_SESSION_SOURCE_AVAILABLE, PRODUCTION_RECORD_READERS_BOUND, collectProductionFacts, isIssuedTestProductionFacts, issueTestProductionFactSources, toProductionPreflightFacts,
} from '../src/reference-probe-production-facts-adapter.ts';
import { PRODUCTION_PREFLIGHT_FACTS_BOUND, evaluateReferenceProbePreflight } from '../src/reference-probe-production-preflight.ts';
import { driveWatchdogLifecycleStep, issueFakeWatchdogOperations } from '../src/reference-probe-watchdog-driver.ts';
import { fakeFs } from './support/evidence-fs-fake.ts';

const RUN = 'rp-ctl-plain-0001';
const VM = 'prc-0123456789abcdef';
const NONCE = '0123456789abcdef0123456789abcdef';
const BOOT = '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B';
const ROOT = '/Users/op/evidence';
const envelope = (over: Record<string, unknown> = {}) => new TextEncoder().encode(`${canonicalJson({
  format: 'phantom-repro/reference-probe-authorization/v2', keyId: 'synthetic-key', signatureBase64: 'AAAA',
  payload: { nonce: NONCE, operation: 'REFERENCE_PROBE_1TRIAL', execution: { probeRunId: RUN, executionVmName: VM, executionTrialIndex: 0 }, ...over },
})}\n`);
const rootFact = { kind: 'DIRECTORY', realPath: ROOT, ownerUid: 501, mode: 0o40700, ancestorHasLink: false, dev: 16777230, ino: 4242 };
const script = (over: Record<string, unknown> = {}) => JSON.stringify({ uid: 501, root: rootFact, bootSessionText: BOOT, registry: 'NOT_REGISTERED', ledger: 'NO_ENTRY', journal: 'ABSENT', ...over });
const req = (over: Record<string, unknown> = {}) => ({ origin: 'TEST', envelopeBytes: envelope(), runId: RUN, vmName: VM, evidenceRoot: ROOT, ...over });

test('B2-P2 facts adapter: TEST facts from TEST sources; run, nonce and VM from the envelope; every fact TEST_FAKE or NOT_AVAILABLE; never usable in production', () => {
  const c = collectProductionFacts(req(), issueTestProductionFactSources(script()));
  assert.equal(c.status, 'TEST_FACTS'); assert.equal(c.trust, 'TEST_ONLY'); assert.equal(c.executionPermission, 'NOT_GRANTED');
  const f = c.facts!;
  assert.ok(isIssuedTestProductionFacts(f)); assert.equal(isIssuedTestProductionFacts({ ...f }), false);
  assert.deepEqual([f.run.runId, f.run.vmName, f.run.nonceDigest, f.run.source, f.run.signature], [RUN, VM, `sha256:${createHash('sha256').update(NONCE).digest('hex')}`, 'AUTHORIZATION_ENVELOPE', 'NOT_VERIFIED_HERE']);
  assert.deepEqual([f.evidenceRoot.dev, f.evidenceRoot.ino, f.bootSession.id, f.bootSession.trust, f.runnerIdentity.trust], [16777230, 4242, BOOT, 'TEST_FAKE', 'NOT_AVAILABLE']);
  assert.ok(c.productionUse.includes('production_facts_issuer_not_bound') && c.productionUse.includes('facts_origin_not_production'));
  assert.equal(c.registration, 'NOT_REGISTERED');
  const none = collectProductionFacts(req(), issueTestProductionFactSources(script({ bootSessionText: null })));
  assert.equal(none.facts!.bootSession.trust, 'NOT_AVAILABLE'); assert.equal(none.facts!.bootSession.id, null);
  assert.equal(BOOT_SESSION_SOURCE_AVAILABLE, false); assert.equal(PRODUCTION_RECORD_READERS_BOUND, false); assert.equal(PRODUCTION_PREFLIGHT_FACTS_BOUND, false);
});

test('B2-P2 facts adapter: PRODUCTION is refused before any source is asked; caller values different from the envelope, an unissued source, a bad root or uid are refused', () => {
  let asked = 0;
  const spy = new Proxy({}, { get: () => { asked += 1; return undefined; } });
  const p = collectProductionFacts(req({ origin: 'PRODUCTION' }), spy);
  assert.equal(p.status, 'REFUSED'); assert.deepEqual([...p.rules], ['production_facts_issuer_not_bound', 'boot_session_source_not_available', 'production_record_readers_not_bound']);
  assert.equal(asked, 0, 'nothing of the sources is touched');
  assert.deepEqual([...p.productionUse], ['production_facts_issuer_not_bound']); assert.equal(p.trust, 'NONE'); assert.equal(p.facts, undefined);
  const src = () => issueTestProductionFactSources(script());
  for (const [over, rule] of [[{ runId: 'rp-other-0002' }, 'run_id_not_envelope'], [{ vmName: 'prc-ffffffffffffffff' }, 'vm_name_not_envelope'], [{ envelopeBytes: new Uint8Array([1]) }, 'authorization_envelope_unreadable'],
    [{ origin: 'STAGING' }, 'production_facts_origin_invalid'], [{ evidenceRoot: 'relative' }, 'evidence_root_not_normalized_absolute']] as const) {
    const c = collectProductionFacts(req(over), src());
    assert.equal(c.status, 'REFUSED', JSON.stringify(over)); assert.ok(c.rules.includes(rule), `${JSON.stringify(over)} ${c.rules}`); assert.equal(c.facts, undefined);
  }
  assert.ok(collectProductionFacts(req(), { origin: 'TEST' }).rules.includes('fact_sources_not_issued'));
  for (const [over, rule] of [[{ uid: 0 }, 'effective_uid_unavailable_or_root'], [{ uid: null }, 'effective_uid_unavailable_or_root'], [{ root: null }, 'root:root_fact_unavailable'],
    [{ root: { ...rootFact, kind: 'SYMLINK' } }, 'root:root_is_symlink'], [{ root: { ...rootFact, mode: 0o40755 } }, 'root:root_not_owner_only'], [{ root: { ...rootFact, ino: 0 } }, 'root:root_fact_identity_unavailable'],
    [{ root: { ...rootFact, ownerUid: 502 } }, 'root:root_not_owned_by_user']] as const) {
    const c = collectProductionFacts(req(), issueTestProductionFactSources(script(over)));
    assert.ok(c.rules.includes(rule), `${JSON.stringify(over)} ${c.rules}`); assert.equal(c.status, 'REFUSED');
  }
  for (const bad of [undefined, {}, '{}', script({ extra: 1 }), script({ registry: 'MAYBE' }), script({ root: { ...rootFact, extra: 1 } }), 'x'.repeat(5000)])
    assert.equal(issueTestProductionFactSources(bad), undefined, String(bad).slice(0, 30));
});

test('B2-P2 facts adapter: the Preflight connection always refuses; TEST facts handed to the Production Preflight are refused there; trust never rises', () => {
  const c = collectProductionFacts(req(), issueTestProductionFactSources(script()));
  const t = toProductionPreflightFacts(c.facts);
  assert.equal(t.status, 'REFUSED'); assert.ok(t.rules.includes('production_preflight_facts_not_bound') && t.rules.includes('test_facts_never_production') && t.rules.includes('production_facts_issuer_not_bound'));
  assert.ok(toProductionPreflightFacts(undefined).rules.includes('production_facts_schema_invalid'));
  const pre = evaluateReferenceProbePreflight('PRODUCTION', {}, ROOT, c.facts);
  assert.equal(pre.ok, false); assert.deepEqual(pre.ok ? [] : [...pre.rules], ['production_preflight_facts_not_bound']); assert.equal(pre.executionPermission, 'NOT_GRANTED');
  for (const k of ['run', 'effectiveUid', 'evidenceRoot', 'bootSession', 'registry', 'ledger', 'journal', 'runnerIdentity'] as const)
    assert.ok(['TEST_FAKE', 'NOT_AVAILABLE'].includes(c.facts![k].trust), k);
});

test('B2-P2 integration over fakes: facts, start V2, WATCH_STARTED through the binding, registration, a Watchdog gate and its persistence; a failed gate write never becomes monitoring', () => {
  const fs = fakeFs();
  fs.tree.makeDir('/Users', 0o40755, 0); fs.tree.makeDir('/Users/op', 0o40750); fs.tree.makeDir(ROOT); fs.tree.makeDir(`${ROOT}/lifecycle`); fs.tree.makeDir(`${ROOT}/lifecycle/${RUN}`);
  const bind = createEvidenceStorePortV31('TEST', fs.syscalls);
  const port = (bind as { port: EvidenceStorePortV31 }).port;
  const described = port.describeRoot(ROOT)!;
  const facts = collectProductionFacts(req(), issueTestProductionFactSources(script({ root: described })));
  assert.equal(facts.status, 'TEST_FACTS', String(facts.rules));
  const lifecycleRoot = `${ROOT}/lifecycle/${RUN}`;
  const base = { runId: facts.facts!.run.runId, nonceDigest: facts.facts!.run.nonceDigest, watchdogSession: 'a'.repeat(32), bootSessionId: facts.facts!.bootSession.id, runRegistration: facts.registration, watchdogMonoMs: 5,
    evidenceRoot: facts.facts!.evidenceRoot.path };
  const start = decideLifecycleStartV2({ files: [], directory: 'ABSENT', origin: 'TEST', ...base } as never);
  assert.equal(start.decision, 'START_MONITORING'); assert.equal(start.lifecycleRoot, lifecycleRoot);
  const a = appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot, file: start.appendEvent }, port);
  assert.equal(a.persistence, 'PERSISTED_PER_PORT');
  assert.equal(decideRunRegistration({ origin: 'TEST', start, append: a }).decision, 'REGISTER_TEST_ONLY');
  assert.equal(fs.openFds(), 0);
  // The Watchdog step decides the Human Gate (no ownership view: the gate); the gate is persisted through the binding.
  const files = fs.tree.names(lifecycleRoot).map((name) => ({ name, text: new TextDecoder().decode(fs.tree.read(`${lifecycleRoot}/${name}`)) }));
  const ops = issueFakeWatchdogOperations(JSON.stringify({ nowMs: 6, heartbeatText: null, bootSessionText: BOOT, statusText: null, reaped: null, processGroupGone: null, vm: null, instanceDirectory: null, hostagent: null, signal: null, unavailable: [] }))!;
  const step = driveWatchdogLifecycleStep({ lifecycleFiles: files, runId: RUN, nonceDigest: base.nonceDigest, watchdogSession: base.watchdogSession, ownershipView: undefined, limits: undefined }, ops);
  assert.equal(step.outcome, 'HUMAN_GATE');
  const g = persistHumanGate({ origin: 'TEST', lifecycleRoot, gate: step }, port);
  assert.equal(g.gatePersistence, 'GATE_PERSISTED_PER_PORT'); assert.equal(fs.tree.names(lifecycleRoot).length, 2);
  const after = fs.tree.names(lifecycleRoot).map((name) => ({ name, text: new TextDecoder().decode(fs.tree.read(`${lifecycleRoot}/${name}`)) }));
  assert.equal(decideLifecycleStartV2({ files: after, directory: 'PRESENT_WITH_RECORD', origin: 'TEST', ...base } as never).decision, 'HUMAN_GATE');
  assert.equal(decideLifecycleStartV2({ files: after, directory: 'PRESENT_WITH_RECORD', origin: 'TEST', ...base } as never).gatePersistence, 'ALREADY_RECORDED');
  // The same gate written on a port whose disk is full: GATE_PERSIST_FAILED, a partial entry left, the next start the gate.
  const fs2 = fakeFs({ spaceLeft: 2 });
  fs2.tree.makeDir('/Users', 0o40755, 0); fs2.tree.makeDir('/Users/op', 0o40750); fs2.tree.makeDir(ROOT); fs2.tree.makeDir(`${ROOT}/lifecycle`); fs2.tree.makeDir(lifecycleRoot);
  fs2.tree.putFile(`${lifecycleRoot}/${files[0]!.name}`, new TextEncoder().encode(files[0]!.text));
  const port2 = (createEvidenceStorePortV31('TEST', fs2.syscalls) as { port: EvidenceStorePortV31 }).port;
  const g2 = persistHumanGate({ origin: 'TEST', lifecycleRoot, gate: step }, port2);
  assert.equal(g2.gatePersistence, 'GATE_PERSIST_FAILED'); assert.equal(g2.operatorNotice, 'HUMAN_GATE_NOT_PERSISTED'); assert.equal(g2.monitoring, 'STOPPED');
  const left = fs2.tree.names(lifecycleRoot).map((name) => ({ name, text: new TextDecoder().decode(fs2.tree.read(`${lifecycleRoot}/${name}`)) }));
  const next = decideLifecycleStartV2({ files: left, directory: 'PRESENT_WITH_RECORD', origin: 'TEST', ...base } as never);
  assert.equal(next.decision, 'HUMAN_GATE'); assert.ok(next.reasons.includes('lifecycle_event_torn'));
  assert.equal(fs2.openFds(), 0);
});
