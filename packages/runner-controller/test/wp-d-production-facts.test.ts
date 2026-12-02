// HD-0036-B2-P2 (P2A): the closed schema of the Production Facts. Plain data only; nothing is observed. No issuer exists:
// no value is ever usable by a production entry, and the schema has no TRUSTED status.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FACT_TRUST_STATUSES, PRODUCTION_FACTS_ISSUER_BOUND, PRODUCTION_FACTS_SCHEMA, checkProductionFacts, productionFactsUseRules } from '../src/reference-probe-production-facts.ts';

const NONCE = `sha256:${'a'.repeat(64)}`;
const m = (source: string, trust = 'TEST_FAKE', observedAt = 'PREFLIGHT') => ({ source, trust, observedAt });
export const testFacts = () => ({
  schema: PRODUCTION_FACTS_SCHEMA, origin: 'TEST',
  run: { ...m('AUTHORIZATION_ENVELOPE'), runId: 'rp-ctl-plain-0001', nonceDigest: NONCE, vmName: 'prc-0123456789abcdef', signature: 'NOT_VERIFIED_HERE' },
  effectiveUid: { ...m('TEST_FAKE', 'TEST_FAKE', 'STARTUP'), uid: 501 },
  evidenceRoot: { ...m('TEST_FAKE'), path: '/Users/op/.prc-private/evidence', dev: 1, ino: 2, ownerUid: 501, mode: 0o40700 },
  entries: [{ ...m('TEST_FAKE', 'TEST_FAKE', 'STORE_OPERATION'), key: '0000000000.json', dev: 1, ino: 3 }],
  bootSession: { ...m('NONE', 'NOT_AVAILABLE', 'NOT_OBSERVED'), id: null },
  registry: { ...m('NOT_BOUND', 'NOT_AVAILABLE', 'NOT_OBSERVED'), status: 'NOT_BOUND' },
  ledger: { ...m('NOT_BOUND', 'NOT_AVAILABLE', 'NOT_OBSERVED'), status: 'NOT_BOUND' },
  journal: { ...m('NOT_BOUND', 'NOT_AVAILABLE', 'NOT_OBSERVED'), status: 'NOT_BOUND' },
  runnerIdentity: { ...m('NONE', 'NOT_AVAILABLE', 'NOT_OBSERVED'), status: 'NOT_AVAILABLE' },
});

test('B2-P2 production facts: the closed TEST value is well formed; the trust statuses have no TRUSTED; no value is usable in production', () => {
  assert.deepEqual(checkProductionFacts(testFacts()), []);
  assert.deepEqual([...FACT_TRUST_STATUSES], ['TEST_FAKE', 'OBSERVED_NOT_VERIFIED', 'NOT_AVAILABLE']);
  assert.equal(PRODUCTION_FACTS_ISSUER_BOUND, false);
  const u = productionFactsUseRules(testFacts());
  assert.ok(u.includes('production_facts_issuer_not_bound') && u.includes('facts_origin_not_production') && u.includes('no_trusted_fact_status_exists'));
  // Even a PRODUCTION value with only observed facts is not usable (no issuer, nothing trusted).
  const p = testFacts() as Record<string, any>;
  p.origin = 'PRODUCTION';
  for (const k of ['run', 'effectiveUid', 'evidenceRoot']) p[k].trust = 'OBSERVED_NOT_VERIFIED';
  p.effectiveUid.source = 'PROCESS_EFFECTIVE_UID'; p.evidenceRoot.source = 'LSTAT_REALPATH_OPEN_FSTAT'; p.entries = [];
  assert.deepEqual(checkProductionFacts(p), []);
  const pu = productionFactsUseRules(p);
  assert.ok(pu.includes('production_facts_issuer_not_bound') && pu.includes('bootSession:not_available') && pu.includes('no_trusted_fact_status_exists'));
  assert.ok(pu.length > 1);
});

test('B2-P2 production facts: a TEST fact in a PRODUCTION value, a TRUSTED status, an open schema, a bad binding and inconsistent availability are refused', () => {
  const cases: [string, (f: Record<string, any>) => void, string][] = [
    ['test fact in production', (f) => { f.origin = 'PRODUCTION'; }, 'run:test_fact_in_production'],
    ['trusted', (f) => { f.run.trust = 'TRUSTED'; }, 'run:trust_invalid'],
    ['extra key', (f) => { f.extra = 1; }, 'production_facts_schema_invalid'],
    ['fact extra key', (f) => { f.run.extra = 1; }, 'run:fact_shape_invalid'],
    ['caller source', (f) => { f.run.source = 'CALLER_REQUEST'; }, 'run:source_invalid'],
    ['bad nonce', (f) => { f.run.nonceDigest = 'x'; }, 'run:binding_invalid'],
    ['bad vm', (f) => { f.run.vmName = 'Bad VM'; }, 'run:binding_invalid'],
    ['signature claimed', (f) => { f.run.signature = 'VERIFIED'; }, 'run:binding_invalid'],
    ['root uid 0', (f) => { f.effectiveUid.uid = 0; }, 'effectiveUid:value_invalid'],
    ['boot id without source', (f) => { f.bootSession.id = '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B'; }, 'bootSession:value_invalid'],
    ['availability', (f) => { f.registry.trust = 'TEST_FAKE'; }, 'registry:availability_inconsistent'],
    ['runner identity', (f) => { f.runnerIdentity.status = 'OBSERVED'; }, 'runnerIdentity:status_invalid'],
    ['too many entries', (f) => { f.entries = Array.from({ length: 17 }, () => f.entries[0]); }, 'entries:invalid'],
    ['observed in test', (f) => { f.run.trust = 'OBSERVED_NOT_VERIFIED'; }, 'run:observed_fact_in_test'],
    ['schema', (f) => { f.schema = 'x'; }, 'production_facts_schema_invalid'],
    ['origin', (f) => { f.origin = 'STAGING'; }, 'production_facts_origin_invalid'],
  ];
  for (const [name, mutate, rule] of cases) {
    const f = testFacts() as Record<string, any>;
    mutate(f);
    assert.ok(checkProductionFacts(f).includes(rule), `${name}: ${checkProductionFacts(f)}`);
  }
  assert.deepEqual([...checkProductionFacts(undefined)], ['production_facts_schema_invalid']);
});
