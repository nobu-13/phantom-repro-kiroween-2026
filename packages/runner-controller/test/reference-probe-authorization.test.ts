// HD-0027 WP-B: the Reference Probe authorization schema and core verifier. Throw-away test keys only (generated here,
// never stored); a synthetic success of the core is not a proof that any human authorized anything, and it grants
// nothing (executionPermission NOT_GRANTED). The production verifier is always REFUSED. No file is written.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { test } from 'node:test';
import { intakeCasePackage, type CaseIntake } from '../src/case-intake.ts';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes, verifyCandidateAuthorization, verifyCandidateAuthorizationCore } from '../src/candidate-run-authorization.ts';
import { verifyHumanAuthorization } from '../src/human-authorization.ts';
import { REFERENCE_PROBE_RUNTIME_PIN, bindReferenceProbe, type ReferenceProbeBinding } from '../src/reference-probe-binding.ts';
import {
  MAX_REFERENCE_PROBE_AUTHORIZATION_VALIDITY_MS,
  REFERENCE_PROBE_AUTHORIZATION_FORMAT,
  REFERENCE_PROBE_OPERATION_ENABLED,
  referenceProbeAuthorizationSigningBytes,
  validateReferenceProbeAuthorizationPayload,
  verifyReferenceProbeAuthorization,
  verifyReferenceProbeAuthorizationCore,
  type ReferenceProbeAuthorizationContext,
  type ReferenceProbeTrustAnchor,
} from '../src/reference-probe-authorization.ts';
import { planReferenceProbe } from '../src/reference-probe-plan.ts';
import { LIMITS } from './fixtures/case-intake/candy-case.ts';
import { realStripInput } from './fixtures/case-intake/real-oss-case.ts';
import { syntheticRuntimeProfile } from './support/fixtures.ts';

const NOW = 1_800_000_000_000;
const COMMIT = 'ee7df153b08e7d8541f3c6ef693ec3211602948e';
const PROBE_LIMITS = Object.freeze({ ...LIMITS, maxTrials: 1, maxVms: 1, runBudgetMs: 6000 });

const r = intakeCasePackage(realStripInput() as never);
assert.ok(r.ok);
const INTAKE = (r as { intake: CaseIntake }).intake;
const planned = planReferenceProbe({
  runId: 'real-strip-final-newline', intake: INTAKE, runtimeProfile: syntheticRuntimeProfile(), draftLimits: { ...LIMITS, maxTrials: 48, maxVms: 48, runBudgetMs: 288000 },
  probeLimits: PROBE_LIMITS, selection: [{ cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1 }],
});
assert.ok(planned.ok);
const PLAN = planned as Extract<typeof planned, { ok: true }>;
const bound = bindReferenceProbe({ plan: PLAN.plan, planDigest: PLAN.planDigest, integrityManifestDigest: `eim-v2:sha256:${'a'.repeat(64)}`, guestAgentDigest: `sha256:${'b'.repeat(64)}` });
assert.ok(bound.ok);
const BINDING = (bound as { binding: ReferenceProbeBinding }).binding;
const BINDING_DIGEST = (bound as { bindingDigest: string }).bindingDigest;

const KEY_ID = 'test-reference-probe-key';
const keys = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const anchorOf = (k: KeyObject, keyId = KEY_ID): ReferenceProbeTrustAnchor => ({
  keyId, publicKeySpkiBase64: k.export({ format: 'der', type: 'spki' }).toString('base64'), validFromEpochMs: NOW - 1000, validUntilEpochMs: NOW + 86_400_000,
});
const ANCHORS = [anchorOf(keys.publicKey)];

function payload(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: REFERENCE_PROBE_AUTHORIZATION_FORMAT,
    operation: 'REFERENCE_PROBE_1TRIAL',
    purpose: 'ENVIRONMENT_PROBE_ONLY',
    decisionId: 'HD-TEST-PROBE-1',
    principal: { keyId: KEY_ID, role: 'human_maintainer' },
    auditedCommitSha: COMMIT,
    integrityManifestDigest: BINDING.integrityManifestDigest,
    guestAgentDigest: BINDING.guestAgentDigest,
    bindingDigest: BINDING_DIGEST,
    probePlanDigest: PLAN.planDigest,
    caseDigest: BINDING.case.caseDigest,
    probe: { caseId: 'strip-final-newline-cr', cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1 },
    runtime: { ...REFERENCE_PROBE_RUNTIME_PIN },
    limits: { ...PROBE_LIMITS },
    nonce: '0123456789abcdef0123456789abcdef',
    issuedAtEpochMs: NOW - 500,
    notBeforeEpochMs: NOW - 100,
    notAfterEpochMs: NOW + 3_600_000,
    ...over,
  };
}
// A non-canonical payload has no signing bytes; it is signed over nothing so that the schema check is what refuses it.
const signBytes = (bytes: Buffer | undefined, k: KeyObject = keys.privateKey) => sign(null, bytes ?? Buffer.alloc(0), k).toString('base64');
const envelope = (p: Record<string, unknown> = payload(), k: KeyObject = keys.privateKey) =>
  ({ format: REFERENCE_PROBE_AUTHORIZATION_FORMAT, keyId: KEY_ID, payload: p, signatureBase64: signBytes(referenceProbeAuthorizationSigningBytes(p), k) });
const ctx = (over: Partial<ReferenceProbeAuthorizationContext> = {}): ReferenceProbeAuthorizationContext =>
  ({ anchors: ANCHORS, nowEpochMs: NOW, consumedNonces: new Set(), binding: BINDING, bindingDigest: BINDING_DIGEST, auditedCommitSha: COMMIT, ...over });
const rulesOf = (v: ReturnType<typeof verifyReferenceProbeAuthorizationCore>) => (v.status === 'REFUSED' ? v.rules : []);

test('the core accepts exactly a well-formed, signed, bound, unexpired, unused probe authorization and still grants nothing', () => {
  const v = verifyReferenceProbeAuthorizationCore(envelope(), ctx());
  assert.equal(v.status, 'SIGNATURE_AND_BINDING_VALID', JSON.stringify(v));
  assert.deepEqual(v, { status: 'SIGNATURE_AND_BINDING_VALID', operation: 'REFERENCE_PROBE_1TRIAL', decisionId: 'HD-TEST-PROBE-1', nonce: '0123456789abcdef0123456789abcdef',
    executionPermission: 'NOT_GRANTED', executionStatus: 'NOT_RUN', liveGate: 'NOT_ENABLED' });
  assert.ok(Object.isFrozen(v));
  assert.deepEqual(validateReferenceProbeAuthorizationPayload(payload(), KEY_ID), []);
});

test('signature anomalies are refused: another key, a changed payload, a truncated or empty signature, an unknown or expired key, no anchor', () => {
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload(), other.privateKey), ctx())), ['signature_invalid']);
  const e = envelope();
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore({ ...e, payload: { ...e.payload, decisionId: 'HD-TEST-PROBE-2' } }, ctx())), ['signature_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore({ ...e, signatureBase64: e.signatureBase64.slice(0, -4) }, ctx())), ['signature_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore({ ...e, signatureBase64: '' }, ctx())), ['signature_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(e, ctx({ anchors: [] }))), ['trust_anchor_absent']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(e, ctx({ anchors: [anchorOf(keys.publicKey, 'another-key')] }))), ['key_unknown']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(e, ctx({ anchors: [{ ...ANCHORS[0]!, validUntilEpochMs: NOW }] }))), ['key_not_valid_now']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(e, ctx({ anchors: [{ ...ANCHORS[0]!, publicKeySpkiBase64: 'AAAA' }] }))), ['signature_invalid']);
  // A non-Ed25519 anchor key is never accepted.
  const rsa = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(e, ctx({ anchors: [{ ...ANCHORS[0]!, publicKeySpkiBase64: rsa.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }] }))), ['signature_invalid']);
  // The principal must be the signing key.
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ principal: { keyId: 'someone-else', role: 'human_maintainer' } })), ctx())), ['principal_key_mismatch']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ principal: { keyId: KEY_ID, role: 'agent' } })), ctx())), ['principal_key_mismatch']);
});

test('domain separation: a probe payload signed in the Candidate domain, or a probe envelope given to the Candidate / B2 verifiers, never validates', () => {
  const p = payload();
  const candidateSigned = { format: REFERENCE_PROBE_AUTHORIZATION_FORMAT, keyId: KEY_ID, payload: p, signatureBase64: signBytes(candidateAuthorizationSigningBytes(p)) };
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(candidateSigned, ctx())), ['signature_invalid']);
  // Raw canonical payload without the domain separator.
  const raw = { ...candidateSigned, signatureBase64: signBytes(Buffer.from(JSON.stringify(p))) };
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(raw, ctx())), ['signature_invalid']);
  assert.ok(referenceProbeAuthorizationSigningBytes(p)!.toString('utf8').startsWith(`${REFERENCE_PROBE_AUTHORIZATION_FORMAT}\n`));
  assert.notEqual(referenceProbeAuthorizationSigningBytes(p)!.toString('utf8'), candidateAuthorizationSigningBytes(p)!.toString('utf8'));
  // The other verifiers refuse the probe envelope (other format, other operation).
  const e = envelope();
  const c = verifyCandidateAuthorizationCore(e, { operation: 'CANDIDATE_RUN', anchors: ANCHORS, nowEpochMs: NOW, consumedNonces: new Set(), expected: {} });
  assert.equal(c.status, 'REFUSED');
  assert.equal(verifyCandidateAuthorization(e, 'CANDIDATE_RUN').status, 'REFUSED');
  assert.equal(verifyCandidateAuthorization(e, 'RUNTIME_VALIDATION_1VM').status, 'REFUSED');
  assert.equal(verifyHumanAuthorization(e, {} as never, new Set()).status, 'REFUSED');
  // A Candidate-format envelope (even with a probe payload) is refused here.
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore({ ...e, format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT }, ctx())), ['envelope_schema_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT })), ctx())), ['format_unsupported']);
});

test('operation, purpose and probe anomalies are refused', () => {
  for (const operation of ['B2_SMOKE_1VM', 'RUNTIME_VALIDATION_1VM', 'CANDIDATE_RUN'])
    assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ operation })), ctx())), ['operation_not_reference_probe'], operation);
  for (const operation of ['REFERENCE_PROBE', 'REFERENCE_PROBE_4CELL', '', 1])
    assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ operation })), ctx())), ['operation_unknown'], String(operation));
  for (const purpose of ['MEASURED_EVIDENCE', 'VERIFICATION', ''])
    assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ purpose })), ctx())), ['purpose_invalid'], purpose);
  for (const probe of [{ caseId: 'strip-final-newline-cr', cell: 'R0', scenarioId: 'ctl-plain', trialNumber: 1 }, { caseId: 'strip-final-newline-cr', cell: 'R1', scenarioId: 'bug-cr', trialNumber: 1 },
    { caseId: 'strip-final-newline-cr', cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 2 }, { caseId: 'trim-final-cr', cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1 },
    { caseId: 'strip-final-newline-cr', cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1, extra: true }])
    assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ probe })), ctx())), ['probe_not_fixed_target'], JSON.stringify(probe));
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ limits: { ...PROBE_LIMITS, maxTrials: 48, maxVms: 48, runBudgetMs: 288000 } })), ctx())), ['limits_not_one_trial', 'limits_not_one_vm']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ limits: { ...PROBE_LIMITS, cpuPercent: 5 } })), ctx())), ['limits_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ runtime: { ...REFERENCE_PROBE_RUNTIME_PIN, nodeVersion: '26.8.1' } })), ctx())), ['runtime_pin_mismatch']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ integrityManifestDigest: `eim-v3:sha256:${'a'.repeat(64)}` })), ctx())), ['integrity_manifest_version_confusion']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ integrityManifestDigest: `sha256:${'a'.repeat(64)}` })), ctx())), ['integrity_digest_v1_not_accepted']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ auditedCommitSha: 'ee7df15' })), ctx())), ['audited_commit_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ decisionId: 'x' })), ctx())), ['decision_id_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ bindingDigest: 'sha256:00' })), ctx())), ['artifact_digest_invalid']);
});

test('strict fields: a missing, extra or renamed field, or a malformed envelope, is refused before any signature check', () => {
  for (const k of Object.keys(payload())) {
    const p = payload();
    delete p[k];
    const v = rulesOf(verifyReferenceProbeAuthorizationCore(envelope(p), ctx()));
    assert.ok(v.includes('payload_schema_invalid') || (k === 'operation' && v.includes('operation_unknown')), `${k}: ${v.join(',')}`);
  }
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ executionPermission: 'GRANTED' })), ctx())), ['payload_schema_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ maxVms: 1 })), ctx())), ['payload_schema_invalid']);
  const e = envelope();
  for (const bad of [null, [], 'x', { ...e, extra: 1 }, { format: e.format, keyId: e.keyId, payload: e.payload }, { ...e, keyId: 1 }, { ...e, signatureBase64: null }])
    assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(bad, ctx())), ['envelope_schema_invalid'], JSON.stringify(bad)?.slice(0, 60));
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore({ ...e, payload: 'x' }, ctx())), ['payload_schema_invalid']);
});

test('validity and nonce anomalies are refused: not yet valid, expired, too long, inverted, issued after notBefore, replayed, malformed nonce', () => {
  const e = envelope();
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(e, ctx({ nowEpochMs: NOW - 101 }))), ['not_yet_valid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(e, ctx({ nowEpochMs: NOW + 3_600_000 }))), ['expired']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ notAfterEpochMs: NOW - 100 + MAX_REFERENCE_PROBE_AUTHORIZATION_VALIDITY_MS + 1 })), ctx())), ['validity_too_long']);
  assert.equal(verifyReferenceProbeAuthorizationCore(envelope(payload({ notAfterEpochMs: NOW - 100 + MAX_REFERENCE_PROBE_AUTHORIZATION_VALIDITY_MS })), ctx()).status, 'SIGNATURE_AND_BINDING_VALID');
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ notAfterEpochMs: NOW - 100 })), ctx())), ['validity_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ issuedAtEpochMs: NOW })), ctx())), ['validity_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ notBeforeEpochMs: 1.5 })), ctx())), ['validity_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(e, ctx({ consumedNonces: new Set(['0123456789abcdef0123456789abcdef']) }))), ['nonce_replayed']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ nonce: '0123' })), ctx())), ['nonce_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ nonce: '0123456789ABCDEF0123456789ABCDEF' })), ctx())), ['nonce_invalid']);
});

test('binding anomalies are refused: another binding digest, plan, case, Agent, code tree, commit, or an edited binding record', () => {
  for (const [k, v] of [['bindingDigest', `sha256:${'1'.repeat(64)}`], ['probePlanDigest', `sha256:${'2'.repeat(64)}`], ['caseDigest', `sha256:${'3'.repeat(64)}`],
    ['guestAgentDigest', `sha256:${'4'.repeat(64)}`], ['integrityManifestDigest', `eim-v2:sha256:${'5'.repeat(64)}`], ['auditedCommitSha', '24560d7985edc8098d9ffa3ce62b15023860d76e']] as const)
    assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(payload({ [k]: v })), ctx())), ['binding_mismatch'], k);
  const edited = structuredClone(BINDING) as unknown as Record<string, Record<string, unknown>>;
  edited.r1Bundle!.bundleDigest = `sha256:${'6'.repeat(64)}`;
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(), ctx({ binding: edited as unknown as ReferenceProbeBinding }))), ['binding_invalid']);
  assert.deepEqual(rulesOf(verifyReferenceProbeAuthorizationCore(envelope(), ctx({ auditedCommitSha: '24560d7985edc8098d9ffa3ce62b15023860d76e' }))), ['binding_mismatch']);
});

test('the production verifier is always REFUSED, even for a validly signed and bound envelope; the operation stays disabled', () => {
  assert.equal(REFERENCE_PROBE_OPERATION_ENABLED, false);
  const valid = envelope();
  assert.equal(verifyReferenceProbeAuthorizationCore(valid, ctx()).status, 'SIGNATURE_AND_BINDING_VALID');
  const prod = verifyReferenceProbeAuthorization(valid);
  assert.deepEqual(prod, { status: 'REFUSED', rules: ['trust_anchor_absent', 'trusted_clock_absent', 'operation_not_enabled'] });
  for (const bad of [undefined, null, {}, 'x', { ...valid, format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT }, envelope(payload({ operation: 'CANDIDATE_RUN' }))]) {
    const v = verifyReferenceProbeAuthorization(bad);
    assert.equal(v.status, 'REFUSED');
    for (const rule of ['trust_anchor_absent', 'trusted_clock_absent', 'operation_not_enabled']) assert.ok(v.rules.includes(rule as never), rule);
  }
  // The production verifier takes no anchor, time or nonce set: its arity is one.
  assert.equal(verifyReferenceProbeAuthorization.length, 1);
});
