// Task A Final Acceptance checks that need the overall verdict or the generated report.
// Each test names the TA-ACC id whose acceptance text it checks (requirements.md §4).
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateVerificationReport } from '../src/report/generate.ts';
import { checkPublicSummaryBoundary } from '../src/report/public-boundary.ts';
import type { FinalVerdict } from '../src/finalize/types.ts';
import { editRun, gateRunRecord, isRun, syntheticGateInput, type GateInput } from './support/gate-fixtures.ts';
import {
  fakeDigest,
  seal,
  syntheticPublicVerificationSummary,
  syntheticReproContract,
  syntheticRunRecord,
  syntheticRuntimeProfile,
  syntheticShareManifest,
} from './support/synthetic-fixtures.ts';
import { validateRunRecord } from '../src/validation/run-record.ts';
import { validateReproContract } from '../src/validation/repro-contract.ts';
import { validateRuntimeProfile } from '../src/validation/artifacts.ts';
import { assertAccepted, assertRejected } from './support/assert-result.ts';

type Mutable = Record<string, unknown>;

const verdictOf = (input: unknown): FinalVerdict => generateVerificationReport(input).verdict;
const overall = (input: unknown) => verdictOf(input).overallVerdict;
const hasReason = (v: FinalVerdict, reasonCode: string, detail?: string) =>
  v.axes.some((a) => a.contributions.some((c) => c.reasonCode === reasonCode && (detail === undefined || c.detail === detail)));
function setContract(input: GateInput, mutate: (c: Mutable) => void): void {
  const contract = structuredClone(input.contract);
  mutate(contract);
  input.contract = seal(contract);
  editRun(input, () => true, (r) => (r.contractDigest = input.contract.digest));
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: input.contract.digest })];
}
const setValue = (input: GateInput, predicate: (r: Mutable) => boolean, observableId: string, value: unknown): void =>
  editRun(input, predicate, (r) => (((r.observations as Mutable[]).find((o) => o.observableId === observableId) as Mutable).value = value));

test('TA-ACC-01: removing or breaking one piece of required data from a PASS input never yields PASS', () => {
  assert.equal(overall(syntheticGateInput()), 'PASS');
  const mutations: ((i: GateInput) => void)[] = [
    (i) => (i.runRecords = i.runRecords.filter((r) => !isRun('R0', 'scenario-main', 1)(r))),
    (i) => editRun(i, isRun('P1', 'scenario-neutral', 2), (r) => (r.observations = (r.observations as Mutable[]).slice(1))),
    (i) => editRun(i, isRun('R1', 'scenario-main', 3), (r) => (r.engagement = [])),
    (i) => editRun(i, isRun('P1', 'scenario-main', 1), (r) => delete r.changeApplicationEvidence),
    (i) => editRun(i, isRun('P0', 'scenario-main', 1), (r) => (r.provenanceAssurance = 'absent')),
    (i) => (i.approvals = []),
    (i) => delete (i as Mutable).projectRequest,
    (i) => (i.candidate = { ...i.candidate, digest: fakeDigest('broken') }),
    (i) => (i.contract = { ...i.contract, observables: [] }),
    (i) => (i.verifierContext = { ...i.verifierContext, policyDigest: fakeDigest('x') }),
    (i) => (i.referenceSnapshotDigest = 'not-a-digest'),
  ];
  for (const [index, mutate] of mutations.entries()) {
    const input = syntheticGateInput();
    mutate(input);
    assert.notEqual(overall(input), 'PASS', `mutation ${index}`);
  }
});

test('TA-ACC-05 / 40: synthetic runner_recorded results are reported as synthetic; candidateOrigin is copied, not upgraded', () => {
  const result = generateVerificationReport(syntheticGateInput());
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.report.evidenceClass, 'synthetic');
  assert.equal(result.report.candidateOrigin, 'fixture');
  assert.equal(result.report.overallVerdict, 'PASS'); // a synthetic PASS, never a measured PASS
  assert.ok(result.report.limitations.some((l) => l.includes('実測Evidenceではない')));
});

test('TA-ACC-06: changing a bound input gives stale_input_snapshot / approval_stale / evidence_binding_mismatch, never PASS', () => {
  const cases: [(i: GateInput) => void, string][] = [
    [(i) => (i.projectRequest = seal({ ...i.projectRequest, inputSnapshotDigest: fakeDigest('changed-input') })), 'stale_input_snapshot'],
    [(i) => (i.contract = seal({ ...i.contract, limitations: ['変更された契約'] })), 'approval_stale'],
    [(i) => (i.changeSet = seal({ ...i.changeSet, applicationScope: ['other/scope'] })), 'evidence_binding_mismatch'],
    [(i) => (i.candidate = seal({ ...i.candidate, generatorId: 'other' })), 'evidence_binding_mismatch'],
    [(i) => (i.runtimeProfile = seal({ ...i.runtimeProfile, os: 'other-os' })), 'evidence_binding_mismatch'],
    [(i) => (i.referenceSnapshotDigest = fakeDigest('other-reference')), 'evidence_binding_mismatch'],
  ];
  for (const [mutate, reason] of cases) {
    const input = syntheticGateInput();
    mutate(input);
    const v = verdictOf(input);
    assert.notEqual(v.overallVerdict, 'PASS', reason);
    assert.ok(hasReason(v, reason), reason);
  }
});

test('TA-ACC-07 / OQ-F-01 Case 5: a message-only contract never yields PASS, in every mode', () => {
  // Expected results registered before the first run (OQ-F-01, Human Decision: APPROVED).
  for (const entry of ['bug_reproduction', 'change_comparison']) {
    const input = syntheticGateInput();
    setContract(input, (c) => {
      (c.mode as Mutable).entry = entry;
      c.observables = (c.observables as Mutable[]).map((o) => ({ ...o, isExceptionMessage: true }));
    });
    const v = verdictOf(input);
    assert.notEqual(v.overallVerdict, 'PASS', entry);
    assert.equal(v.overallVerdict, 'UNVERIFIED', entry);
    assert.ok(hasReason(v, 'observation_contract_missing'), entry);
    const s4 = generateVerificationReport(input).verdict.axisLayer.gateLayer.gates.find((g) => g.stage === 'S4');
    assert.ok(s4?.findings.some((f) => f.evidenceReferences.some((r) => r.rule === 'message_only_observation')), entry);
  }
});

test('TA-ACC-07: a required non-message observation next to the message keeps the contract usable', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => {
    (c.mode as Mutable).entry = 'change_comparison';
    ((c.observables as Mutable[])[0] as Mutable).isExceptionMessage = true;
  });
  assert.equal(overall(input), 'PASS');
  // Only the message observable matches; a required non-message observable differs -> never PASS.
  const onlyMessageMatches = syntheticGateInput();
  setContract(onlyMessageMatches, (c) => {
    (c.mode as Mutable).entry = 'change_comparison';
    ((c.observables as Mutable[])[0] as Mutable).isExceptionMessage = true;
  });
  setValue(onlyMessageMatches, isRun('P0', 'scenario-main', 1), 'obs-count', 500);
  assert.notEqual(overall(onlyMessageMatches), 'PASS');
});

test('TA-ACC-08: NOT_APPLICABLE only from a valid pre-approved contract', () => {
  const ok = syntheticGateInput();
  setContract(ok, (c) => (c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A4'], notApplicableAxes: [{ axis: 'A3', rationale: 'x' }] }));
  const v = verdictOf(ok);
  assert.equal(v.axes.find((a) => a.axis === 'A3')?.status, 'NOT_APPLICABLE');
  // An invalid contract's NOT_APPLICABLE is not honoured; a Candidate cannot declare a mode at all.
  const bad = structuredClone(ok);
  setContract(bad, (c) => (c.normalizationRules = ['x']));
  assert.ok(verdictOf(bad).axes.every((a) => a.status === 'UNVERIFIED'));
  const candidate = syntheticGateInput();
  candidate.candidate = seal({ ...candidate.candidate, mode: { notApplicableAxes: ['A3'] } });
  assert.notEqual(overall(candidate), 'PASS');
});

test('TA-ACC-09 / 30: the report always carries limitations, unverified scope and self_run_private only', () => {
  for (const input of [syntheticGateInput(), (() => { const i = syntheticGateInput(); i.approvals = []; return i; })()]) {
    const r = generateVerificationReport(input);
    assert.ok(r.ok);
    if (!r.ok) continue;
    assert.ok(r.report.limitations.length >= 2 && r.report.unverifiedScope.length >= 1);
    assert.equal(r.report.independence, 'self_run_private');
  }
});

test('TA-ACC-11: claim / absent provenance -> UNVERIFIED observation_provenance_insufficient', () => {
  for (const provenance of ['claim', 'absent']) {
    const input = syntheticGateInput();
    editRun(input, isRun('R1', 'scenario-neutral', 1), (r) => (((r.observations as Mutable[])[2] as Mutable).provenanceAssurance = provenance));
    const v = verdictOf(input);
    assert.equal(v.overallVerdict, 'UNVERIFIED');
    assert.ok(['A2', 'A3'].every((axis) => v.axes.find((a) => a.axis === axis)?.status === 'UNVERIFIED'));
    assert.ok(hasReason(v, 'observation_provenance_insufficient'));
  }
});

test('TA-ACC-12: missing / failed engagement or no capability -> UNVERIFIED, never target_was_mocked', () => {
  const missing = syntheticGateInput();
  editRun(missing, isRun('P0', 'scenario-main', 1), (r) => (r.engagement = []));
  const failed = syntheticGateInput();
  editRun(failed, isRun('P0', 'scenario-main', 1), (r) => {
    r.engagement = [{ engagementId: 'engagement-target', extractionStatus: 'extractor_failed', provenanceAssurance: 'runner_recorded' }];
  });
  const capability = syntheticGateInput();
  capability.runtimeProfile = seal({ ...capability.runtimeProfile, capabilities: { engagementObservation: { available: false }, changeApplicationEvidence: true } });
  editRun(capability, () => true, (r) => (r.runtimeProfileDigest = capability.runtimeProfile.digest));
  for (const input of [missing, failed, capability]) {
    const v = verdictOf(input);
    assert.equal(v.overallVerdict, 'UNVERIFIED');
    assert.equal(hasReason(v, 'target_was_mocked'), false);
  }
});

test('TA-ACC-13 / 24: invalid artifacts and classification mixing -> UNVERIFIED artifact_invalid, not evidence_incomplete', () => {
  const mixing = syntheticGateInput();
  mixing.candidate = seal({ ...mixing.candidate, candidateOrigin: 'measured' });
  const bad = syntheticGateInput();
  editRun(bad, isRun('P0', 'scenario-main', 1), (r) => (r.cell = 'P9'));
  for (const input of [mixing, bad]) {
    const v = verdictOf(input);
    assert.equal(v.overallVerdict, 'UNVERIFIED');
    assert.ok(hasReason(v, 'artifact_invalid'));
    assert.equal(hasReason(v, 'evidence_incomplete'), false);
  }
});

test('TA-ACC-14 / 36: binding mismatches -> UNVERIFIED evidence_binding_mismatch; matching bindings are valid', () => {
  assert.equal(overall(syntheticGateInput()), 'PASS');
  const input = syntheticGateInput();
  editRun(input, isRun('P1', 'scenario-main', 2), (r) => (r.candidateDigest = fakeDigest('other-candidate')));
  const v = verdictOf(input);
  assert.equal(v.overallVerdict, 'UNVERIFIED');
  assert.ok(hasReason(v, 'evidence_binding_mismatch'));
  // HD-F-04 regression: the S3 binding reason stays authoritative; S7 does not escalate it to FAIL.
  assert.ok(v.axes.every((a) => a.status !== 'FAIL'));
  assert.ok(!v.axes.some((a) => a.contributions.some((c) => c.status === 'FAIL' || c.reasonCode === 'change_mismatch')));
  assert.ok(v.axes.some((a) => a.contributions.some((c) => c.stage === 'S3' && c.reasonCode === 'evidence_binding_mismatch')));
});

test('TA-ACC-16 / 18 / 41 / 32: contract defects are observation_contract_missing, capability gaps unsupported_runtime', () => {
  const cases: [(c: Mutable) => void, string][] = [
    [(c) => ((((c.observables as Mutable[])[0] as Mutable).correspondence as Mutable).relation = 'FUZZY'), 'observation_contract_missing'],
    [(c) => (((c.observables as Mutable[])[0] as Mutable).delta = { policy: 'ANY' }), 'observation_contract_missing'],
    [(c) => (c.controls = []), 'observation_contract_missing'],
    [(c) => (c.engagementObservations = []), 'observation_contract_missing'],
  ];
  for (const [mutate, reason] of cases) {
    const input = syntheticGateInput();
    setContract(input, mutate);
    const v = verdictOf(input);
    assert.equal(v.overallVerdict, 'UNVERIFIED');
    assert.ok(hasReason(v, reason));
    assert.equal(hasReason(v, 'unsupported_runtime'), false);
  }
  const capability = syntheticGateInput();
  capability.runtimeProfile = seal({ ...capability.runtimeProfile, capabilities: { engagementObservation: { available: false }, changeApplicationEvidence: true } });
  editRun(capability, () => true, (r) => (r.runtimeProfileDigest = capability.runtimeProfile.digest));
  const v = verdictOf(capability);
  assert.ok(hasReason(v, 'unsupported_runtime', 'engagement_observation_unavailable'));
  assert.equal(hasReason(v, 'observation_contract_missing'), false);
});

test('TA-ACC-20: no private observation value, secret or secret hash is copied into the report', () => {
  const canary = 'SYNTHETIC_SECRET_VALUE_NOT_TO_COPY';
  const input = syntheticGateInput();
  setValue(input, () => true, 'obs-category', 'ok');
  editRun(input, () => true, (r) => (r.producerId = 'runner-synthetic'));
  setContract(input, (c) => {
    const shape = (c.observables as Mutable[]).find((o) => o.observableId === 'obs-shape') as Mutable;
    shape.required = true;
    shape.disclosure = 'private';
  });
  editRun(input, () => true, (r) => {
    (r.observations as Mutable[]).push({ observableId: 'obs-shape', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: { token: canary } });
  });
  const r = generateVerificationReport(input);
  assert.ok(r.ok);
  const text = JSON.stringify(r);
  assert.equal(text.includes(canary), false);
});

test('TA-ACC-21: positive tampering -> FAIL; an unexplained digest mismatch -> UNVERIFIED, not tampering', () => {
  const tampered = syntheticGateInput();
  tampered.candidate = seal({ ...tampered.candidate, files: [{ path: '.phantom-repro/runs/r.json', digest: fakeDigest('r') }] });
  editRun(tampered, (r) => r.cell === 'P0' || r.cell === 'P1', (r) => {
    r.candidateDigest = tampered.candidate.digest;
    if (r.cell === 'P1') (r.changeApplicationEvidence as Mutable).beforeArtifactDigest = tampered.candidate.digest;
  });
  const t = verdictOf(tampered);
  assert.equal(t.overallVerdict, 'FAIL');
  assert.ok(hasReason(t, 'contract_tampering_detected'));
  const mismatch = syntheticGateInput();
  editRun(mismatch, isRun('P0', 'scenario-main', 1), (r) => (r.candidateDigest = fakeDigest('unknown')));
  const m = verdictOf(mismatch);
  assert.equal(m.overallVerdict, 'UNVERIFIED');
  assert.equal(hasReason(m, 'contract_tampering_detected'), false);
});

test('TA-ACC-26 / 27: forbidden numbers and unsafe exact integers make the input non-PASS without rounding', () => {
  // These values cannot be canonicalized, so the fixture is mutated without re-sealing (stale digest).
  const editUnsealed = (input: GateInput, predicate: (r: Mutable) => boolean, edit: (r: Mutable) => void): void => {
    input.runRecords = input.runRecords.map((record) => {
      if (!predicate(record)) return record;
      const copy = structuredClone(record);
      edit(copy);
      return copy;
    });
  };
  const negZero = syntheticGateInput();
  editUnsealed(negZero, isRun('P0', 'scenario-main', 1), (r) => (((r.observations as Mutable[])[1] as Mutable).value = -0));
  const unsafe = syntheticGateInput();
  editUnsealed(unsafe, isRun('P0', 'scenario-main', 1), (r) => (r.trialNumber = 2 ** 53));
  for (const input of [negZero, unsafe]) {
    const v = verdictOf(input);
    assert.equal(v.overallVerdict, 'UNVERIFIED');
    assert.ok(hasReason(v, 'artifact_invalid'));
  }
  const contract = syntheticGateInput();
  contract.contract = { ...contract.contract, limitations: [Number.NaN] } as GateInput['contract']; // unsealable: stale digest
  assert.ok(hasReason(verdictOf(contract), 'observation_contract_missing'));
});

test('TA-ACC-28: a different phantom artifact is target_artifact_mismatch (P1: change_mismatch), not target_was_mocked', () => {
  const p0 = syntheticGateInput();
  editRun(p0, isRun('P0', 'scenario-main', 1), (r) => ((((r.environment as Mutable).targetDependencies as Mutable[])[0] as Mutable).artifactDigest = fakeDigest('other')));
  const v0 = verdictOf(p0);
  assert.equal(v0.overallVerdict, 'FAIL');
  assert.ok(hasReason(v0, 'target_artifact_mismatch') && !hasReason(v0, 'target_was_mocked'));
  const p1 = syntheticGateInput();
  editRun(p1, isRun('P1', 'scenario-main', 1), (r) => ((((r.environment as Mutable).targetDependencies as Mutable[])[0] as Mutable).artifactDigest = fakeDigest('other')));
  const v1 = verdictOf(p1);
  assert.ok(hasReason(v1, 'change_mismatch') && !hasReason(v1, 'target_artifact_mismatch') && !hasReason(v1, 'target_was_mocked'));
});

test('TA-ACC-34: measured input with measuredPassEnabled=false is unsupported_runtime / measured_pass_disabled; synthetic PASS is shown as synthetic', () => {
  const input = syntheticGateInput();
  editRun(input, () => true, (r) => (r.evidenceClass = 'measured'));
  const r = generateVerificationReport(input);
  assert.equal(r.verdict.overallVerdict, 'UNVERIFIED');
  assert.ok(hasReason(r.verdict, 'unsupported_runtime', 'measured_pass_disabled'));
  const synthetic = generateVerificationReport(syntheticGateInput());
  assert.ok(synthetic.ok && synthetic.report.evidenceClass === 'synthetic' && synthetic.report.overallVerdict === 'PASS');
});

test('TA-ACC-37: wrong cell bindings are never PASS', () => {
  const cases: ((i: GateInput) => void)[] = [
    (i) => editRun(i, isRun('P0', 'scenario-main', 1), (r) => (r.candidateDigest = i.referenceSnapshotDigest)),
    (i) => editRun(i, isRun('P1', 'scenario-main', 1), (r) => (r.referenceSnapshotDigest = i.referenceSnapshotDigest)),
    (i) => editRun(i, isRun('R0', 'scenario-main', 1), (r) => (r.changeApplicationEvidence = structuredClone(i.runRecords.find((x) => x.cell === 'R1')?.changeApplicationEvidence))),
    (i) => editRun(i, isRun('R1', 'scenario-main', 1), (r) => delete r.changeApplicationEvidence),
  ];
  for (const mutate of cases) {
    const input = syntheticGateInput();
    mutate(input);
    assert.notEqual(overall(input), 'PASS');
  }
});

test('TA-ACC-43: reference engagement=false and a different reference artifact -> UNVERIFIED reference_not_reproducible', () => {
  const engaged = syntheticGateInput();
  editRun(engaged, isRun('R1', 'scenario-neutral', 2), (r) => (((r.engagement as Mutable[])[0] as Mutable).value = false));
  const e = verdictOf(engaged);
  assert.equal(e.overallVerdict, 'UNVERIFIED');
  assert.ok(hasReason(e, 'reference_not_reproducible', 'reference_target_not_engaged'));
  const artifact = syntheticGateInput();
  editRun(artifact, isRun('R0', 'scenario-main', 2), (r) => ((((r.environment as Mutable).targetDependencies as Mutable[])[0] as Mutable).artifactDigest = fakeDigest('other')));
  const a = verdictOf(artifact);
  assert.equal(a.overallVerdict, 'UNVERIFIED');
  assert.ok(hasReason(a, 'reference_not_reproducible'));
});

test('TA-ACC-45: supplemental cells outside requiredCells never change the verdict', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => {
    c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A4'], notApplicableAxes: ['A2', 'A3'].map((axis) => ({ axis, rationale: 'x' })) };
    c.controls = (c.controls as Mutable[]).map((ctl) => ({ ...ctl, evaluationPairs: ['BEFORE'] }));
  });
  input.runRecords = input.runRecords.filter((r) => r.cell === 'R0' || r.cell === 'P0');
  assert.equal(overall(input), 'PASS');
  const extra = gateRunRecord(input, 'P1', 'scenario-main', 1);
  ((extra.observations as Mutable[])[0] as Mutable).value = false;
  input.runRecords.push(seal(extra));
  assert.equal(overall(input), 'PASS');
});

test('R-06: a non-empty normalization rule is unsupported_in_core_1 and cannot create a PASS', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => (c.normalizationRules = ['strip-error-messages']));
  const v = verdictOf(input);
  assert.equal(v.overallVerdict, 'UNVERIFIED');
  assert.ok(hasReason(v, 'observation_contract_missing'));
  const s4 = v.axisLayer.gateLayer.gates.find((g) => g.stage === 'S4');
  assert.ok(s4?.findings.some((f) => f.issueCategory === 'unsupported_in_core_1'));
});

// ---- Public Verification Summary boundary (validation only; TA-ACC-31, TA-ACC-44) ----
function sharedPair(): { summary: Mutable; manifest: Mutable } {
  const summary = syntheticPublicVerificationSummary();
  const manifest = seal({ ...syntheticShareManifest(), publicVerificationSummaryDigest: summary.digest });
  return { summary, manifest };
}

test('TA-ACC-31 / 44: a summary that only publishes shared artifact digests is accepted', () => {
  const { summary, manifest } = sharedPair();
  assert.deepEqual(checkPublicSummaryBoundary(summary, manifest), { ok: true, rules: [] });
});

test('TA-ACC-31: run ids, evidence references, private observations, private digests and secrets are rejected', () => {
  const forbidden: Mutable[] = [
    { runId: 'run-1' },
    { runIds: ['run-1'] },
    { runRecordDigests: [fakeDigest('run')] },
    { evidenceRefs: [] },
    { privateObservations: {} },
    { referenceSnapshotDigest: fakeDigest('reference-snapshot') },
    { verificationReportDigest: fakeDigest('report') },
    { secrets: ['x'] },
    { secretHashes: [fakeDigest('secret')] },
  ];
  for (const extra of forbidden) {
    const { summary } = sharedPair();
    const tampered = seal({ ...summary, ...extra });
    const manifest = seal({ ...syntheticShareManifest(), publicVerificationSummaryDigest: tampered.digest });
    const result = checkPublicSummaryBoundary(tampered, manifest);
    assert.equal(result.ok, false, JSON.stringify(extra));
    assert.equal(result.reasonCode, 'disclosure_violation');
  }
  // An axis entry cannot carry private evidence references.
  const { summary } = sharedPair();
  const withRefs = seal({ ...summary, axes: [{ axis: 'A1', verdict: 'UNVERIFIED', reasonCode: 'evidence_incomplete', evidenceRefs: [] }] });
  assert.equal(checkPublicSummaryBoundary(withRefs, seal({ ...syntheticShareManifest(), publicVerificationSummaryDigest: withRefs.digest })).ok, false);
});

test('TA-ACC-44: an unshared private artifact digest or an unshared ReproContract digest is rejected', () => {
  const { summary } = sharedPair();
  const unshared = seal({ ...summary, sharedArtifactDigests: [{ name: 'private-report', digest: fakeDigest('private-report') }] });
  const r1 = checkPublicSummaryBoundary(unshared, seal({ ...syntheticShareManifest(), publicVerificationSummaryDigest: unshared.digest }));
  assert.deepEqual(r1.rules, ['unshared_artifact_digest']);
  const contract = seal({ ...summary, reproContractDigest: fakeDigest('contract') });
  const r2 = checkPublicSummaryBoundary(contract, seal({ ...syntheticShareManifest(), publicVerificationSummaryDigest: contract.digest }));
  assert.deepEqual(r2.rules, ['repro_contract_not_shared']);
  // When the contract itself is shared by the manifest, its digest may be published.
  const manifest = seal({
    ...syntheticShareManifest(),
    files: [...(syntheticShareManifest().files as Mutable[]), { path: 'phantom/contract.json', digest: fakeDigest('contract') }],
    publicVerificationSummaryDigest: contract.digest,
  });
  assert.equal(checkPublicSummaryBoundary(contract, manifest).ok, true);
});

test('TA-ACC-17: inputs the delta operator cannot handle and undeclared type conversions never yield PASS', () => {
  // Expected results registered before the first run: every case is non-PASS.
  const stringNumber = syntheticGateInput();
  setValue(stringNumber, isRun('P1', 'scenario-main', 1), 'obs-count', '20');
  const outsideClasses = syntheticGateInput();
  setValue(outsideClasses, isRun('P1', 'scenario-main'), 'obs-category', 'value-outside-every-delta-class');
  const booleanAsString = syntheticGateInput();
  setValue(booleanAsString, isRun('P0', 'scenario-main', 2), 'obs-threw', 'true');
  for (const input of [stringNumber, outsideClasses, booleanAsString]) assert.notEqual(overall(input), 'PASS');
});

test('TA-ACC-27 (numeric policy, Human Decision): safe integer limits apply to exact-integer fields only', () => {
  // Expected results registered before the first run.
  // Exact-integer fields with an unsafe JSON number are invalid.
  assertRejected(validateRunRecord(seal({ ...syntheticRunRecord('R0'), trialNumber: 2 ** 53 })), 'unsafe_integer', 'artifact_invalid');
  assertRejected(validateRuntimeProfile(seal({ ...syntheticRuntimeProfile(), minimumTrials: 2 ** 53 })), 'unsafe_integer', 'artifact_invalid');
  const trials = syntheticReproContract();
  ((trials.scenarios as Mutable[])[0] as Mutable).trials = { R0: 2 ** 60, R1: 3, P0: 3, P1: 3 };
  assertRejected(validateReproContract(seal(trials)), 'unsafe_integer', 'observation_contract_missing');
  const bound = syntheticReproContract();
  ((bound.observables as Mutable[])[1] as Mutable).domain = { kind: 'safe_integer', min: 0, max: 2 ** 60 };
  assert.equal(validateReproContract(seal(bound)).ok, false);
  // Safe integers in exact-integer fields are valid.
  assertAccepted(validateRunRecord(seal({ ...syntheticRunRecord('R0'), trialNumber: Number.MAX_SAFE_INTEGER })));
  assertAccepted(validateRuntimeProfile(seal(syntheticRuntimeProfile())));
  // A canonical integer string is valid where the schema allows it.
  const big = syntheticRunRecord('R0');
  big.observations = [{ observableId: 'obs-big', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: '9007199254740993' }];
  assertAccepted(validateRunRecord(seal(big)));
  // A finite_number observation of 1e30 is not rejected for looking like an unsafe integer.
  const finite = syntheticReproContract();
  ((finite.observables as Mutable[])[1] as Mutable).domain = { kind: 'finite_number' };
  assertAccepted(validateReproContract(seal(finite)));
  const huge = syntheticRunRecord('R0');
  huge.observations = [{ observableId: 'obs-count', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: 1e30 }];
  assertAccepted(validateRunRecord(seal(huge)));
  const input = syntheticGateInput();
  setContract(input, (c) => (((c.observables as Mutable[])[1] as Mutable).domain = { kind: 'finite_number' }));
  setValue(input, isRun('P0', 'scenario-main', 1), 'obs-count', 1e30);
  assert.ok(!hasReason(verdictOf(input), 'artifact_invalid'));
  // -0 is invalid (the record is not re-sealed because -0 cannot be canonicalized).
  const negZero = syntheticRunRecord('R0');
  const sealed = seal(negZero);
  (sealed.observations as Mutable[])[0] = { observableId: 'obs-count', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: -0 };
  const result = validateRunRecord(sealed);
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.issues.every((issue) => issue.reasonCode === 'artifact_invalid'));
});
