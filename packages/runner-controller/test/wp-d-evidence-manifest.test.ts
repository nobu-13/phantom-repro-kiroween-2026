// HD-0034 WP-D3: Evidence Manifest v1 (reference-probe-evidence-manifest.ts). Pure, in-memory tests: synthetic artifact
// bytes and one TEST authorization envelope signed by the existing fixture's in-memory test key. Nothing is read from a
// run, written or published. The digest is an integrity check only (never authenticity or attestation).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT } from '../src/reference-probe-authorization-v2.ts';
import {
  AUTHORIZATION_V2_FORMAT,
  EVIDENCE_ARTIFACT_ROLES,
  buildReferenceProbeEvidenceManifest,
  canonicalEvidenceJson,
  classifyCommandOp,
  evidenceManifestDigest,
  evidenceManifestSchemaRules,
  readAuthorizationFacts,
  referenceProbeEvidenceSummary,
  type EvidenceManifestInput,
  type ReferenceProbeEvidenceManifest,
} from '../src/reference-probe-evidence-manifest.ts';
import { bytesOf, envelopeOf, fixture, payloadOf, testKey } from './support/reference-probe-c3c4-fixtures.ts';

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const KEY = testKey();
const FIX = fixture();
const ENVELOPE = bytesOf(envelopeOf(KEY, payloadOf(FIX, KEY)));
const NONCE = '0123456789abcdef0123456789abcdef';
const input = (over: Partial<EvidenceManifestInput> = {}): EvidenceManifestInput => ({
  evidenceClass: 'SYNTHETIC_PIPELINE',
  identity: { headSha: 'a'.repeat(40), policySha256: 'b'.repeat(64), eimV2Digest: `eim-v2:sha256:${'c'.repeat(64)}`, guestAgentDigest: `sha256:${'d'.repeat(64)}`, nodeRuntimeSha256: 'e'.repeat(64),
    archiveSha256: 'f'.repeat(64), archivePinMode: 'SYNTHETIC_TEST_PIN', probeRunId: 'rp-ctl-plain-0001', stagingTrialId: 'rp-ctl-plain-0001-trial-0', goldenDigest: `sha256:${'1'.repeat(64)}`, humanGateDigest: `sha256:${'2'.repeat(64)}` },
  environment: { hostOs: 'darwin', hostArch: 'arm64', nodeVersionDigest: null, limaVersionDigest: null, hostClockSource: 'VIRTUAL_TEST_CLOCK', clockUncertaintyMs: 0 },
  timing: { registeredWallEpochMs: null, startedMonotonicMs: null, endedMonotonicMs: null, softAtMs: null, hardAtMs: null },
  outcome: { result: 'NOT_EXECUTED', stage: 'NONE', rules: [], staging: 'NONE', closed: 'NONE', finalState: null, fence: { state: 'NONE', reason: 'NONE', commandsAfterSeal: null }, cancellation: [], recovery: 'NONE', processState: 'NOT_STARTED' },
  artifacts: [{ role: 'authorization', bytes: ENVELOPE }, { role: 'preflight', bytes: new TextEncoder().encode('{"preflight":true}\n') },
    { role: 'orchestrator-report', failure: 'NOT_APPLICABLE' }, { role: 'registry', failure: 'NOT_APPLICABLE' }, { role: 'ledger', failure: 'NOT_APPLICABLE' }, { role: 'journal', failure: 'NOT_APPLICABLE' }],
  ...over,
});
function build(over: Partial<EvidenceManifestInput> = {}): ReferenceProbeEvidenceManifest {
  const b = buildReferenceProbeEvidenceManifest(input(over));
  if (!b.ok) throw new Error(b.rules.join(','));
  return b.manifest;
}
const clone = (m: unknown) => structuredClone(m) as Record<string, any>;

test('D3: a manifest is closed, frozen, sealed by its digest and carries the fixed constants (no Measured, no grant, the Human Final Review pending)', () => {
  const m = build();
  assert.deepEqual(evidenceManifestSchemaRules(m), []);
  assert.equal(m.integrity.manifestDigest, evidenceManifestDigest(m));
  assert.equal(m.schema, 'phantom-repro/reference-probe-evidence-manifest/v1');
  assert.equal(m.productMeasuredEvidence, false);
  assert.equal(m.executionPermission, 'NOT_GRANTED');
  assert.equal(m.humanFinalReview, 'PENDING');
  assert.deepEqual(m.identity.trialSlot, { cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1, executionTrialIndex: 0 });
  assert.ok(Object.isFrozen(m) && Object.isFrozen(m.identity) && Object.isFrozen(m.artifacts) && Object.isFrozen(m.artifacts[0]));
  assert.deepEqual(m.artifacts.map((a) => a.role), [...EVIDENCE_ARTIFACT_ROLES]);
  assert.equal(AUTHORIZATION_V2_FORMAT, REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT);
});

test('D3: the authorization and nonce digests come from the authorization bytes (the gate digest); the raw nonce is never in the manifest', () => {
  const m = build();
  const facts = readAuthorizationFacts(ENVELOPE)!;
  assert.equal(m.identity.authorizationDigest, facts.authorizationDigest);
  assert.equal(m.identity.nonceDigest, `sha256:${sha(NONCE)}`);
  assert.equal(facts.authorizationDigest, `sha256:${sha(`${REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT}\n${canonicalEvidenceJson(payloadOf(FIX, KEY))}`)}`);
  assert.ok(!JSON.stringify(m).includes(NONCE));
  // Without authorization bytes the digests are null (never declared by the caller).
  const none = build({ artifacts: input().artifacts.map((a) => (a.role === 'authorization' ? { role: 'authorization' as const, failure: 'MISSING' as const } : a)) });
  assert.deepEqual([none.identity.authorizationDigest, none.identity.nonceDigest], [null, null]);
  for (const bad of [new Uint8Array(), new TextEncoder().encode('{}\n'), new TextEncoder().encode(' {"a":1}\n'), 'text']) assert.equal(readAuthorizationFacts(bad), undefined);
});

test('D3: every artifact is recorded with its SHA-256 and size, or with why it is not there; a failure is listed and never a pass', () => {
  const report = new TextEncoder().encode('{"result":"REFUSED"}\n');
  const m = build({ artifacts: [...input().artifacts.filter((a) => a.role !== 'orchestrator-report' && a.role !== 'registry'), { role: 'orchestrator-report', bytes: report }, { role: 'registry', failure: 'LOCKED' }] });
  const rec = (r: string) => m.artifacts.find((a) => a.role === r)!;
  assert.deepEqual(rec('orchestrator-report'), { role: 'orchestrator-report', status: 'COLLECTED', sha256: sha(report), bytes: report.length, location: 'PRIVATE' });
  assert.deepEqual(rec('registry'), { role: 'registry', status: 'LOCKED', sha256: null, bytes: null, location: 'PRIVATE' });
  assert.deepEqual(rec('ledger').status, 'NOT_APPLICABLE');
  assert.deepEqual(m.collection.failures, ['registry']);
  // An artifact the caller does not mention at all is MISSING (and listed).
  const missing = build({ artifacts: input().artifacts.filter((a) => a.role !== 'journal') });
  assert.equal(missing.artifacts.find((a) => a.role === 'journal')!.status, 'MISSING');
  assert.deepEqual(missing.collection.failures, ['journal']);
  // An expected but absent journal leaves the ownership UNCONFIRMED (never NONE_RECORDED).
  assert.equal(missing.outcome.ownership, 'UNCONFIRMED');
  assert.equal(build().outcome.ownership, 'NONE_RECORDED');
  const dup = buildReferenceProbeEvidenceManifest(input({ artifacts: [...input().artifacts, { role: 'ledger', failure: 'MISSING' }] }));
  assert.deepEqual(dup, { ok: false, rules: ['artifact_role_duplicated'] });
});

test('D3: the closed schema refuses any unexpected field, free text, a path, a Measured claim and a completed Human Final Review', () => {
  const m = build();
  const mutations: [string, (x: Record<string, any>) => void, string][] = [
    ['extra top-level', (x) => { x.note = 'free text'; }, 'manifest_fields_not_closed'],
    ['extra identity', (x) => { x.identity.nonce = NONCE; }, 'identity_fields_not_closed'],
    ['extra environment', (x) => { x.environment.hostname = 'mac'; }, 'environment_fields_not_closed'],
    ['extra outcome', (x) => { x.outcome.stdout = 'x'; }, 'outcome_fields_not_closed'],
    ['extra artifact field', (x) => { x.artifacts[0].path = '/Users/op/x'; }, 'artifact_authorization_invalid'],
    ['path in rules', (x) => { x.outcome.rules = ['/Users/op/.prc-lima']; }, 'outcome_rules_invalid'],
    ['free text in rules', (x) => { x.outcome.rules = ['Contains Spaces']; }, 'outcome_rules_invalid'],
    ['measured', (x) => { x.productMeasuredEvidence = true; }, 'product_measured_evidence_not_false'],
    ['measured class', (x) => { x.evidenceClass = 'MEASURED'; }, 'evidence_class_invalid'],
    ['human review done', (x) => { x.humanFinalReview = 'COMPLETED'; }, 'human_final_review_not_pending'],
    ['execution granted', (x) => { x.executionPermission = 'GRANTED'; }, 'execution_permission_not_not_granted'],
    ['run id', (x) => { x.identity.probeRunId = '/tmp/x'; }, 'identity_probe_run_id_invalid'],
    ['slot', (x) => { x.identity.trialSlot = { ...x.identity.trialSlot, trialNumber: 2 }; }, 'identity_trial_slot_not_probe_slot'],
    ['command argv', (x) => { x.commands = [{ seq: 0, op: 'lima-create', argvDigest: `sha256:${'0'.repeat(64)}`, resultStatus: 'RESOLVED', argv: 'x' }]; }, 'command_0_invalid'],
    ['command op', (x) => { x.commands = [{ seq: 0, op: 'rm', argvDigest: `sha256:${'0'.repeat(64)}`, resultStatus: 'RESOLVED' }]; }, 'command_0_invalid'],
    ['collected without digest', (x) => { x.artifacts[0].sha256 = null; }, 'artifact_authorization_invalid'],
    ['missing with digest', (x) => { x.artifacts[2].sha256 = '0'.repeat(64); }, 'artifact_orchestrator-report_invalid'],
    ['artifact order', (x) => { x.artifacts.reverse(); }, 'artifact_authorization_invalid'],
    ['fence', (x) => { x.outcome.fence.state = 'MAYBE'; }, 'outcome_fence_invalid'],
    ['location', (x) => { x.artifacts[1].location = 'PUBLIC'; }, 'artifact_preflight_invalid'],
  ];
  for (const [name, f, rule] of mutations) {
    const x = clone(m);
    f(x);
    assert.ok(evidenceManifestSchemaRules(x).includes(rule), `${name}: ${JSON.stringify(evidenceManifestSchemaRules(x))}`);
  }
  assert.deepEqual(evidenceManifestSchemaRules('x'), ['manifest_fields_not_closed']);
});

test('D3: the digest changes with every field, is not the authenticity of anything, and a build with an invalid field fails closed', () => {
  const m = build();
  const x = clone(m);
  x.outcome.recovery = 'OPERATOR_REQUIRED';
  assert.notEqual(evidenceManifestDigest(x), m.integrity.manifestDigest);
  const y = clone(m);
  y.integrity.manifestDigest = `sha256:${'9'.repeat(64)}`;
  assert.equal(evidenceManifestDigest(y), m.integrity.manifestDigest, 'the integrity field itself is not covered');
  const bad = buildReferenceProbeEvidenceManifest(input({ outcome: { ...input().outcome, rules: ['/Users/op/secret'] } }));
  assert.equal(bad.ok, false);
  assert.equal(canonicalEvidenceJson({ a: undefined }), undefined);
  assert.equal(canonicalEvidenceJson({ a: 1.5 }), undefined);
  assert.equal(canonicalEvidenceJson({ b: null, a: [1, 'x'] }), '{"a":[1,"x"],"b":null}');
});

test('D3: the review summary is allowlisted: digests, outcome enums and artifact digests only; no run id, trial id, nonce, rule, command, path or timing', () => {
  const m = build({ outcome: { ...input().outcome, rules: ['nonce_replayed'] } });
  const s = referenceProbeEvidenceSummary(m)!;
  assert.deepEqual(Object.keys(s).sort(), ['artifacts', 'evidenceClass', 'identityDigests', 'manifestDigest', 'outcome', 'productMeasuredEvidence', 'schema']);
  assert.deepEqual(Object.keys(s.identityDigests).sort(), ['authorizationDigest', 'eimV2Digest', 'headSha', 'nodeRuntimeSha256', 'policySha256']);
  const text = JSON.stringify(s);
  for (const v of ['rp-ctl-plain-0001', m.identity.nonceDigest!, NONCE, 'nonce_replayed', 'commands', 'timing', 'environment']) assert.ok(!text.includes(v), v);
  const tampered = clone(m);
  tampered.outcome.result = 'RUN_FINISHED';
  assert.equal(referenceProbeEvidenceSummary(tampered as ReferenceProbeEvidenceManifest), undefined, 'no summary of a manifest whose digest does not hold');
});

test('D3: command operations are classified into a closed set; the argument vector is kept as a digest only', () => {
  assert.equal(classifyCommandOp('/opt/lima/bin/x create --name=prc-0123456789abcdef'), 'lima-create');
  assert.equal(classifyCommandOp('/opt/lima/bin/x delete --force prc-0123456789abcdef'), 'lima-delete');
  assert.equal(classifyCommandOp('/opt/lima/bin/x shell prc-0 -- node agent.js'), 'lima-shell');
  assert.equal(classifyCommandOp('/bin/sh -c rm'), 'other');
  assert.equal(classifyCommandOp('x'), 'other');
  assert.equal(classifyCommandOp('x '), 'other');
});

test('HD-0035-A1: EXECUTION_ERROR is a closed outcome: only with UNKNOWN process state, UNCONFIRMED ownership, OPERATOR_REQUIRED recovery and no closed or removed claim; the builder never confirms the ownership after it', () => {
  const errorOutcome = { result: 'EXECUTION_ERROR' as const, stage: 'NONE' as const, rules: ['execution_error'], staging: 'UNCONFIRMED' as const, closed: 'NOT_CLOSED' as const, finalState: null,
    fence: { state: 'NONE' as const, reason: 'OTHER' as const, commandsAfterSeal: null }, cancellation: [], recovery: 'OPERATOR_REQUIRED' as const, processState: 'UNKNOWN' as const };
  const m = build({ outcome: errorOutcome });
  assert.deepEqual(evidenceManifestSchemaRules(m), []);
  // The journal is NOT_APPLICABLE in this input, which would otherwise give NONE_RECORDED: forced UNCONFIRMED.
  assert.equal(m.outcome.ownership, 'UNCONFIRMED');
  assert.equal(build().outcome.ownership, 'NONE_RECORDED', 'other results unchanged');
  for (const [k, v] of [['processState', 'REPORTED_ENDED'], ['processState', 'NOT_STARTED'], ['recovery', 'NONE'], ['closed', 'CLOSED'], ['staging', 'REMOVED']] as const)
    assert.equal(buildReferenceProbeEvidenceManifest(input({ outcome: { ...errorOutcome, [k]: v } })).ok, false, `${k}=${v}`);
  const x = clone(m);
  x.outcome.ownership = 'ALL_RESOLVED_PER_JOURNAL';
  assert.ok(evidenceManifestSchemaRules(x).includes('outcome_execution_error_inconsistent'));
  // The existing results keep their contract (a finished run may still claim a cleaned run).
  for (const result of ['NOT_EXECUTED', 'REFUSED', 'RUN_FINISHED', 'TIMED_OUT']) { const y = clone(build()); y.outcome.result = result; assert.ok(!evidenceManifestSchemaRules(y).includes('outcome_execution_error_inconsistent'), result); }
  // Only the fixed rule code, never a message, can be recorded.
  assert.equal(buildReferenceProbeEvidenceManifest(input({ outcome: { ...errorOutcome, rules: ['Error: boom secret=/Users/op/.ssh/id'] } })).ok, false);
});
