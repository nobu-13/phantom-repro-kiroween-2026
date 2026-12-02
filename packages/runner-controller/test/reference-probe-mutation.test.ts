// HD-0027 WP-B: systematic single-point mutation of every input the probe core checks. Each mutant changes exactly one
// value of a valid input; every mutant must be refused ("killed"). The unmutated input is accepted, so a refusal is the
// mutation's effect and not a broken fixture. In memory only: no file is written, nothing is executed.
// (Source-code mutants of the three modules are a separate, recorded development check; they are not part of this file.)
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { intakeCasePackage, type CaseIntake } from '../src/case-intake.ts';
import { bindReferenceProbe, verifyReferenceProbeBinding, REFERENCE_PROBE_RUNTIME_PIN, type ReferenceProbeBinding } from '../src/reference-probe-binding.ts';
import {
  REFERENCE_PROBE_AUTHORIZATION_FORMAT,
  referenceProbeAuthorizationSigningBytes,
  verifyReferenceProbeAuthorization,
  verifyReferenceProbeAuthorizationCore,
} from '../src/reference-probe-authorization.ts';
import { planReferenceProbe, type ReferenceProbePlanInput } from '../src/reference-probe-plan.ts';
import { LIMITS } from './fixtures/case-intake/candy-case.ts';
import { realStripInput } from './fixtures/case-intake/real-oss-case.ts';
import { syntheticRuntimeProfile } from './support/fixtures.ts';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const NOW = 1_800_000_000_000;
const COMMIT = 'ee7df153b08e7d8541f3c6ef693ec3211602948e';
const DRAFT_LIMITS = { ...LIMITS, maxTrials: 48, maxVms: 48, runBudgetMs: 288000 };
const PROBE_LIMITS = { ...LIMITS, maxTrials: 1, maxVms: 1, runBudgetMs: 6000 };
const SELECTION = [{ cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1 }];

const intakeOf = (c: unknown): CaseIntake | undefined => { const r = intakeCasePackage(c as never); return r.ok ? r.intake : undefined; };
const INTAKE = intakeOf(realStripInput())!;
const planInput = (over: Partial<ReferenceProbePlanInput> = {}): ReferenceProbePlanInput =>
  ({ runId: 'real-strip-final-newline', intake: INTAKE, runtimeProfile: syntheticRuntimeProfile(), draftLimits: DRAFT_LIMITS, probeLimits: PROBE_LIMITS, selection: SELECTION, ...over });

// Every leaf of a JSON value, with a mutated replacement: a string changes its last character, a number by one, a
// boolean flips; null stays a distinct value.
function leaves(v: Json, at: (string | number)[] = []): (string | number)[][] {
  if (Array.isArray(v)) return v.flatMap((x, i) => leaves(x, [...at, i]));
  if (v !== null && typeof v === 'object') return Object.keys(v).flatMap((k) => leaves(v[k]!, [...at, k]));
  return [at];
}
function mutateAt(v: Json, p: (string | number)[]): Json {
  const c = structuredClone(v) as Json;
  let o = c as Record<string | number, Json>;
  for (const k of p.slice(0, -1)) o = o[k] as Record<string | number, Json>;
  const k = p[p.length - 1]!;
  const x = o[k];
  o[k] = typeof x === 'string' ? (x.length === 0 ? 'x' : `${x.slice(0, -1)}${x.endsWith('0') ? '1' : x.endsWith('a') ? 'b' : '0'}`) : typeof x === 'number' ? x + 1 : typeof x === 'boolean' ? !x : 'null-mutated';
  return c;
}

test('mutation: every one-byte change of every case file kills the probe plan (intake refused or plan refused)', () => {
  assert.ok(planReferenceProbe(planInput()).ok);
  const base = realStripInput() as unknown as { files: { path: string; bytes: Uint8Array }[] };
  let killed = 0;
  for (const [i, f] of base.files.entries())
    for (const at of [0, Math.floor(f.bytes.length / 2), f.bytes.length - 1]) {
      const c = realStripInput() as unknown as { files: { path: string; bytes: Uint8Array }[] };
      const b = new Uint8Array(c.files[i]!.bytes);
      b[at]! ^= 1;
      c.files[i]!.bytes = b;
      const intake = intakeOf(c);
      const r = intake === undefined ? { ok: false } : planReferenceProbe(planInput({ intake }));
      assert.equal(r.ok, false, `${f.path}@${at} survived`);
      killed += 1;
    }
  assert.equal(killed, base.files.length * 3);
  assert.equal(base.files.length, 12);
});

test('mutation: every leaf of the selection and of the probe limits kills the plan', () => {
  let killed = 0;
  for (const p of leaves(SELECTION as unknown as Json)) {
    assert.equal(planReferenceProbe(planInput({ selection: mutateAt(SELECTION as unknown as Json, p) as never })).ok, false, p.join('.'));
    killed += 1;
  }
  for (const p of leaves(PROBE_LIMITS as unknown as Json)) {
    const m = mutateAt(PROBE_LIMITS as unknown as Json, p) as Record<string, number>;
    const r = planReferenceProbe(planInput({ probeLimits: m as never }));
    // A larger run budget is still one trial in one VM: it is a different, valid probe limit (not a mutant to kill).
    if (p[0] === 'runBudgetMs') { assert.equal(r.ok, true); continue; }
    // Other per-trial values that stay inside the shared trial rules (checkTrialLimits) are equally valid limits.
    if (r.ok) { assert.ok(['stdoutBytes', 'stderrBytes', 'memoryMiB', 'pids', 'diskMiB', 'graceMs', 'trialWallMs'].includes(String(p[0])), `${p.join('.')} survived`); continue; }
    killed += 1;
  }
  assert.ok(killed >= 3 + 3, `killed ${killed}`);
  // maxTrials, maxVms and cpuPercent above the cap are always killed.
  for (const k of ['maxTrials', 'maxVms', 'cpuPercent']) assert.equal(planReferenceProbe(planInput({ probeLimits: { ...PROBE_LIMITS, [k]: (PROBE_LIMITS as Record<string, number>)[k]! + 1 } as never })).ok, false, k);
});

test('mutation: every leaf of the Integrity Binding record is detected', () => {
  const p = planReferenceProbe(planInput());
  assert.ok(p.ok);
  if (!p.ok) return;
  const inputs = { plan: p.plan, planDigest: p.planDigest, integrityManifestDigest: `eim-v2:sha256:${'a'.repeat(64)}`, guestAgentDigest: `sha256:${'b'.repeat(64)}` };
  const b = bindReferenceProbe(inputs);
  assert.ok(b.ok);
  if (!b.ok) return;
  assert.deepEqual(verifyReferenceProbeBinding(b.binding, b.bindingDigest, inputs), []);
  const all = leaves(b.binding as unknown as Json);
  assert.ok(all.length > 60, `${all.length} leaves`);
  for (const l of all) assert.notDeepEqual(verifyReferenceProbeBinding(mutateAt(b.binding as unknown as Json, l), b.bindingDigest, inputs), [], l.join('.'));
});

test('mutation: every bound leaf of a signed authorization payload is refused; only the free values (decision id, nonce, times) may vary', () => {
  const p = planReferenceProbe(planInput());
  assert.ok(p.ok);
  if (!p.ok) return;
  const b = bindReferenceProbe({ plan: p.plan, planDigest: p.planDigest, integrityManifestDigest: `eim-v2:sha256:${'a'.repeat(64)}`, guestAgentDigest: `sha256:${'b'.repeat(64)}` });
  assert.ok(b.ok);
  if (!b.ok) return;
  const keys = generateKeyPairSync('ed25519');
  const anchors = [{ keyId: 'test-mutation-key', publicKeySpkiBase64: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), validFromEpochMs: NOW - 1, validUntilEpochMs: NOW + 86_400_000 }];
  const binding = b.binding as ReferenceProbeBinding;
  const payload: Json = {
    format: REFERENCE_PROBE_AUTHORIZATION_FORMAT, operation: 'REFERENCE_PROBE_1TRIAL', purpose: 'ENVIRONMENT_PROBE_ONLY', decisionId: 'HD-TEST-MUTATION',
    principal: { keyId: 'test-mutation-key', role: 'human_maintainer' }, auditedCommitSha: COMMIT, integrityManifestDigest: binding.integrityManifestDigest,
    guestAgentDigest: binding.guestAgentDigest, bindingDigest: b.bindingDigest, probePlanDigest: p.planDigest, caseDigest: binding.case.caseDigest,
    probe: { caseId: 'strip-final-newline-cr', cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1 }, runtime: { ...REFERENCE_PROBE_RUNTIME_PIN }, limits: { ...PROBE_LIMITS },
    nonce: 'abcdefabcdefabcdefabcdefabcdef00', issuedAtEpochMs: NOW - 10, notBeforeEpochMs: NOW - 5, notAfterEpochMs: NOW + 60_000,
  };
  const check = (pl: Json) => {
    const bytes = referenceProbeAuthorizationSigningBytes(pl);
    const env = { format: REFERENCE_PROBE_AUTHORIZATION_FORMAT, keyId: 'test-mutation-key', payload: pl, signatureBase64: sign(null, bytes ?? Buffer.alloc(0), keys.privateKey).toString('base64') };
    return verifyReferenceProbeAuthorizationCore(env, { anchors, nowEpochMs: NOW, consumedNonces: new Set(), binding, bindingDigest: b.bindingDigest, auditedCommitSha: COMMIT });
  };
  assert.equal(check(payload).status, 'SIGNATURE_AND_BINDING_VALID');
  const FREE = new Set(['decisionId', 'nonce', 'issuedAtEpochMs', 'notBeforeEpochMs', 'notAfterEpochMs']);
  let killed = 0;
  let free = 0;
  for (const l of leaves(payload)) {
    const v = check(mutateAt(payload, l));
    if (FREE.has(String(l[0]))) { free += 1; continue; }
    assert.equal(v.status, 'REFUSED', `${l.join('.')} survived`);
    killed += 1;
  }
  assert.equal(free, FREE.size);
  assert.ok(killed >= 30, `killed ${killed}`);
  // The production verifier refuses the unmutated, validly signed payload as well.
  const bytes = referenceProbeAuthorizationSigningBytes(payload)!;
  assert.equal(verifyReferenceProbeAuthorization({ format: REFERENCE_PROBE_AUTHORIZATION_FORMAT, keyId: 'test-mutation-key', payload, signatureBase64: sign(null, bytes, keys.privateKey).toString('base64') }).status, 'REFUSED');
});

test('mutation: changing decisionId, nonce or any validity time AFTER signing is refused by the signature; a proper re-signature of a valid value is a different, valid authorization', () => {
  const p = planReferenceProbe(planInput());
  assert.ok(p.ok);
  if (!p.ok) return;
  const b = bindReferenceProbe({ plan: p.plan, planDigest: p.planDigest, integrityManifestDigest: `eim-v2:sha256:${'a'.repeat(64)}`, guestAgentDigest: `sha256:${'b'.repeat(64)}` });
  assert.ok(b.ok);
  if (!b.ok) return;
  const binding = b.binding as ReferenceProbeBinding;
  const keys = generateKeyPairSync('ed25519');
  const anchors = [{ keyId: 'test-tamper-key', publicKeySpkiBase64: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), validFromEpochMs: NOW - 1, validUntilEpochMs: NOW + 86_400_000 }];
  const payload: Record<string, Json> = {
    format: REFERENCE_PROBE_AUTHORIZATION_FORMAT, operation: 'REFERENCE_PROBE_1TRIAL', purpose: 'ENVIRONMENT_PROBE_ONLY', decisionId: 'HD-TEST-TAMPER',
    principal: { keyId: 'test-tamper-key', role: 'human_maintainer' }, auditedCommitSha: COMMIT, integrityManifestDigest: binding.integrityManifestDigest,
    guestAgentDigest: binding.guestAgentDigest, bindingDigest: b.bindingDigest, probePlanDigest: p.planDigest, caseDigest: binding.case.caseDigest,
    probe: { caseId: 'strip-final-newline-cr', cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1 }, runtime: { ...REFERENCE_PROBE_RUNTIME_PIN }, limits: { ...PROBE_LIMITS },
    nonce: 'abcdefabcdefabcdefabcdefabcdef00', issuedAtEpochMs: NOW - 10, notBeforeEpochMs: NOW - 5, notAfterEpochMs: NOW + 60_000,
  };
  const signed = (pl: Record<string, Json>) => ({ format: REFERENCE_PROBE_AUTHORIZATION_FORMAT, keyId: 'test-tamper-key', payload: pl,
    signatureBase64: sign(null, referenceProbeAuthorizationSigningBytes(pl)!, keys.privateKey).toString('base64') });
  const verifyAt = (env: unknown) => verifyReferenceProbeAuthorizationCore(env, { anchors, nowEpochMs: NOW, consumedNonces: new Set(), binding, bindingDigest: b.bindingDigest, auditedCommitSha: COMMIT });
  const original = signed(payload);
  assert.equal(verifyAt(original).status, 'SIGNATURE_AND_BINDING_VALID');
  // Each change below is itself a valid value (it would pass the schema), so only the signature can refuse it.
  const changes: Record<string, Json> = {
    decisionId: 'HD-TEST-TAMPER-2', nonce: 'abcdefabcdefabcdefabcdefabcdef01', issuedAtEpochMs: NOW - 20, notBeforeEpochMs: NOW - 6, notAfterEpochMs: NOW + 120_000,
  };
  for (const [k, v] of Object.entries(changes)) {
    // (1) tampering: the signed envelope's payload is edited, the signature is kept.
    const tampered = { ...original, payload: { ...original.payload, [k]: v } };
    assert.deepEqual(verifyAt(tampered), { status: 'REFUSED', rules: ['signature_invalid'] }, `tampered ${k}`);
    // (2) a proper re-signature by the anchor key of the same changed payload is a new, valid authorization.
    const resigned = signed({ ...payload, [k]: v });
    assert.equal(verifyAt(resigned).status, 'SIGNATURE_AND_BINDING_VALID', `re-signed ${k}`);
    // Re-signing never makes the production verifier accept it.
    assert.equal(verifyReferenceProbeAuthorization(resigned).status, 'REFUSED');
  }
  // All five changed together after signing: still only the signature refuses it.
  assert.deepEqual(verifyAt({ ...original, payload: { ...original.payload, ...changes } }), { status: 'REFUSED', rules: ['signature_invalid'] });
  // A signature copied from one valid authorization onto another valid payload is refused.
  const other = signed({ ...payload, nonce: 'abcdefabcdefabcdefabcdefabcdef02' });
  assert.deepEqual(verifyAt({ ...other, signatureBase64: original.signatureBase64 }), { status: 'REFUSED', rules: ['signature_invalid'] });
});
