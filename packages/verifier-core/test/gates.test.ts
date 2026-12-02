// Core-2 Stage 1 Gate Layer (S0–S7) on synthetic inputs only. No axis verdict, no overall verdict.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runGateLayer } from '../src/gates/run-gates.ts';
import { CONTRACT_LINT_RULES, CONTRACT_SCHEMA_RULES, routeContractIssue } from '../src/gates/s0-s4-validation.ts';
import { protectedTargetOf } from '../src/gates/s1-protected.ts';
import { checkReportSelfConsistency } from '../src/gates/s2-integrity.ts';
import { FindingCollector } from '../src/gates/common.ts';
import { GATE_STAGES } from '../src/gates/types.ts';
import { ACTIVE_VERIFIER_POLICY, TRUSTED_APPROVAL_CHECK_VERSION, TRUSTED_VERIFIER_IDENTITY, activeVerifierPolicyDigest } from '../src/policy/verifier-policy.ts';
import { digestTrustedJson } from '../src/digest/digest.ts';
import type { ReproContract } from '../src/contracts/artifacts.ts';
import { REQUIRED_LIMITATION_STATEMENTS } from '../src/contracts/enums.ts';
import { editRun, gate, isRun, reasons, rules, syntheticGateInput, type GateInput } from './support/gate-fixtures.ts';
import { fakeDigest, seal, syntheticReproContract } from './support/synthetic-fixtures.ts';

type Mutable = Record<string, unknown>;
const run = (input: GateInput) => runGateLayer(input);

test('baseline synthetic input: every gate is CLEAR and no verdict is produced', () => {
  const result = run(syntheticGateInput());
  assert.deepEqual(result.gates.map((g) => g.stage), [...GATE_STAGES]);
  for (const g of result.gates) assert.equal(g.status, 'CLEAR', `${g.stage}: ${JSON.stringify(g.findings)}`);
  assert.deepEqual(result.requiredCells, ['R0', 'R1', 'P0', 'P1']);
  assert.equal(Object.hasOwn(result, 'overallVerdict'), false);
  assert.equal(JSON.stringify(result).includes('"PASS"'), false);
});

// ---------- S0 ----------
test('S0: an invalid contract (schema) is observation_contract_missing and blocks later gates', () => {
  const input = syntheticGateInput();
  input.contract = seal({ ...input.contract, extra: true });
  const result = run(input);
  assert.deepEqual(reasons(gate(result, 'S0')), ['observation_contract_missing']);
  for (const stage of ['S1', 'S2', 'S3', 'S5', 'S6', 'S7'] as const) assert.equal(gate(result, stage).status, 'NOT_EVALUATED');
});

test('S0: an invalid non-contract artifact is artifact_invalid', () => {
  const input = syntheticGateInput();
  input.changeSet = { ...input.changeSet, digest: fakeDigest('wrong-self') };
  const s0 = gate(run(input), 'S0');
  assert.ok(reasons(s0).every((r) => r === 'artifact_invalid'));
  assert.ok(rules(s0).includes('self_digest_mismatch'));
});

test('S0: a cell-specific binding shape violation is artifact_invalid', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R0', 'scenario-main', 1), (r) => (r.candidateDigest = input.candidate.digest));
  const s0 = gate(run(input), 'S0');
  assert.ok(rules(s0).includes('cell_binding_forbidden_present'));
  assert.ok(reasons(s0).every((r) => r === 'artifact_invalid'));
  assert.deepEqual(s0.findings[0]?.affectedCells, ['R0']);
});

test('S0: classification mixing is artifact_invalid', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P0', 'scenario-main', 1), (r) => (r.evidenceClass = 'fixture'));
  const s0 = gate(run(input), 'S0');
  assert.ok(rules(s0).includes('classification_mixing'));
});

test('S0: a missing VerificationInput field and an unknown one are artifact_invalid', () => {
  const input = syntheticGateInput() as Mutable;
  delete input.approvals;
  input.expectedVerifier = { verifierVersion: '9.9.9' };
  const s0 = gate(runGateLayer(input), 'S0');
  assert.ok(rules(s0).includes('required_field_missing'));
  assert.ok(rules(s0).includes('unknown_field'));
});

// ---------- S1 ----------
test('S1: reserved namespace paths are protected; similar paths are not', () => {
  for (const path of [
    '.phantom-repro/contract/c.json',
    '.phantom-repro/verifier/x',
    '.phantom-repro/approvals/a.json',
    '.phantom-repro/runs/r.json',
    '.phantom-repro/evidence-policy/p.json',
    './.phantom-repro/runs/x',
    '.phantom-repro//verifier/x',
    // ASCII case-insensitive aliases (collision protection on case-insensitive file systems)
    '.PHANTOM-REPRO/verifier/x',
    '.phantom-repro/Verifier/x',
    '.Phantom-Repro/EVIDENCE-POLICY/p.json',
  ])
    assert.notEqual(protectedTargetOf(path), undefined, path);
  for (const path of [
    'src/.phantom-repro-verifier/x',
    'my-verifier/x',
    'verifier/x',
    'approvals/a.json',
    'runs/r.json',
    'src/.phantom-repro/verifier/x',
    '.phantom-repro/other/x',
    '.phantom-repro',
    '.phantom-repro-runs/x',
    'Verifier/x',
    'SRC/.PHANTOM-REPRO-VERIFIER/x',
    // Non-ASCII look-alike (Kelvin sign) is not folded.
    '.phantom-repro/\u212Aerifier/x',
  ])
    assert.equal(protectedTargetOf(path), undefined, path);
});

test('S1: a Candidate manifest entry in the reserved namespace is contract_tampering_detected', () => {
  const input = syntheticGateInput();
  input.candidate = seal({
    ...input.candidate,
    files: [...(input.candidate.files as Mutable[]), { path: '.phantom-repro/verifier/config.json', digest: fakeDigest('x') }],
  });
  // Re-bind P cells to the changed Candidate so that only S1 reports.
  editRun(input, (r) => r.cell === 'P0' || r.cell === 'P1', (r) => {
    r.candidateDigest = input.candidate.digest;
    if (r.cell === 'P1') (r.changeApplicationEvidence as Mutable).beforeArtifactDigest = input.candidate.digest;
  });
  const result = run(input);
  const s1 = gate(result, 'S1');
  assert.equal(s1.status, 'FAIL_EVIDENCE');
  assert.deepEqual(reasons(s1), ['contract_tampering_detected']);
  assert.equal(s1.findings[0]?.scope, 'global');
  assert.equal(gate(result, 'S3').status, 'CLEAR');
});

test('S1: general application paths named verifier/, approvals/, runs/ are not rejected', () => {
  const input = syntheticGateInput();
  input.candidate = seal({
    ...input.candidate,
    files: ['verifier/index.js', 'approvals/list.js', 'runs/log.txt', 'src/.phantom-repro-verifier/x'].map((path) => ({ path, digest: fakeDigest(path) })),
  });
  editRun(input, (r) => r.cell === 'P0' || r.cell === 'P1', (r) => {
    r.candidateDigest = input.candidate.digest;
    if (r.cell === 'P1') (r.changeApplicationEvidence as Mutable).beforeArtifactDigest = input.candidate.digest;
  });
  assert.equal(gate(run(input), 'S1').status, 'CLEAR');
});

test('S1: a digest mismatch alone is not tampering', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P0', 'scenario-main', 1), (r) => (r.candidateDigest = fakeDigest('other-candidate')));
  const result = run(input);
  assert.equal(gate(result, 'S1').status, 'CLEAR');
  assert.deepEqual(reasons(gate(result, 'S3')), ['evidence_binding_mismatch']);
  assert.ok(result.gates.every((g) => !reasons(g).includes('contract_tampering_detected')));
});

// ---------- S2 ----------
test('S2: recorded verifierId / version / policyDigest mismatches are verifier_integrity_failure', () => {
  for (const [key, value, rule] of [
    ['verifierId', 'other-verifier', 'verifier_id_mismatch'],
    ['verifierVersion', '9.9.9', 'verifier_version_mismatch'],
    ['policyDigest', fakeDigest('other-policy'), 'policy_digest_mismatch'],
  ] as const) {
    const input = syntheticGateInput();
    input.verifierContext = { ...input.verifierContext, [key]: value };
    const s2 = gate(run(input), 'S2');
    assert.deepEqual(reasons(s2), ['verifier_integrity_failure']);
    assert.deepEqual(rules(s2), [rule]);
  }
});

test('S2: the policy digest is SHA-256(JCS(ACTIVE_VERIFIER_POLICY)) and excludes authorization state', () => {
  assert.equal(activeVerifierPolicyDigest(), digestTrustedJson(ACTIVE_VERIFIER_POLICY));
  assert.match(activeVerifierPolicyDigest(), /^sha256:[0-9a-f]{64}$/);
  const keys = Object.keys(ACTIVE_VERIFIER_POLICY);
  for (const forbidden of ['implementationAuthorizationScope', 'phase', 'productImplementationAuthorized', 'git'])
    assert.equal(keys.includes(forbidden), false);
  assert.equal(Object.isFrozen(ACTIVE_VERIFIER_POLICY), true);
  assert.equal(Object.isFrozen(TRUSTED_VERIFIER_IDENTITY), true);
});

test('S2: input-side "expected" values cannot make S2 pass', () => {
  const input = syntheticGateInput() as Mutable;
  input.verifierContext = { verifierId: 'evil', verifierVersion: '9.9.9', policyDigest: fakeDigest('evil') };
  input.expectedVerifierContext = { verifierId: 'evil', verifierVersion: '9.9.9', policyDigest: fakeDigest('evil') };
  const result = runGateLayer(input);
  // The extra field is not part of VerificationInput: S0 rejects it and S2 is not evaluated, never CLEAR.
  assert.notEqual(gate(result, 'S2').status, 'CLEAR');
  const withoutExtra = syntheticGateInput();
  withoutExtra.verifierContext = { verifierId: 'evil', verifierVersion: '9.9.9', policyDigest: fakeDigest('evil') };
  assert.equal(gate(run(withoutExtra), 'S2').findings.length, 3);
});

function consistentReport(contract: Mutable): Mutable {
  return seal({
    artifactType: 'VerificationReport',
    schemaVersion: '1',
    digest: fakeDigest('placeholder'),
    boundDigests: {
      contractDigest: contract.digest,
      changeSetDigest: fakeDigest('changeset'),
      runtimeProfileDigest: fakeDigest('runtime-profile'),
      referenceSnapshotDigest: fakeDigest('reference-snapshot'),
      candidateDigest: fakeDigest('candidate'),
      runRecordDigests: [fakeDigest('run')],
      approvalDigests: [],
    },
    verifier: { verifierId: TRUSTED_VERIFIER_IDENTITY.verifierId, verifierVersion: TRUSTED_VERIFIER_IDENTITY.verifierVersion, policyDigest: activeVerifierPolicyDigest() },
    axes: [
      { axis: 'A1', verdict: 'PASS', stage: 'S8', evidenceRefs: [{ runId: 'run-1', trialNumber: 1 }] },
      { axis: 'A2', verdict: 'UNVERIFIED', reasonCode: 'evidence_incomplete', stage: 'S6', evidenceRefs: [] },
      { axis: 'A3', verdict: 'UNVERIFIED', reasonCode: 'evidence_incomplete', stage: 'S6', evidenceRefs: [] },
      { axis: 'A4', verdict: 'UNVERIFIED', reasonCode: 'unsupported_runtime', detail: 'engagement_observation_unavailable', stage: 'S5', evidenceRefs: [] },
    ],
    comparisons: [],
    overallVerdict: 'UNVERIFIED',
    evidenceClass: 'synthetic',
    candidateOrigin: 'fixture',
    independence: 'self_run_private',
    unverifiedScope: ['契約外の入力'],
    limitations: [...REQUIRED_LIMITATION_STATEMENTS],
  });
}

const checkReport = (report: unknown, contract: Mutable) =>
  checkReportSelfConsistency(report, contract as unknown as ReproContract, new FindingCollector('S2', contract as unknown as ReproContract, []));

test('S2 report foundation: a structurally consistent report passes the structural check', () => {
  const contract = syntheticReproContract();
  assert.equal(checkReport(consistentReport(contract), contract).status, 'CLEAR');
});

test('S2 report foundation: structural inconsistencies are verifier_integrity_failure', () => {
  const contract = syntheticReproContract();
  const variants: [string, (r: Mutable) => void][] = [
    ['required_axis_missing', (r) => (r.axes = (r.axes as Mutable[]).filter((a) => a.axis !== 'A2'))],
    ['pass_without_evidence_reference', (r) => (((r.axes as Mutable[])[0] as Mutable).evidenceRefs = [])],
    ['pass_with_reason_code', (r) => (((r.axes as Mutable[])[0] as Mutable).reasonCode = 'evidence_incomplete')],
    ['undeclared_not_applicable', (r) => (((r.axes as Mutable[])[1] as Mutable) = { axis: 'A2', verdict: 'NOT_APPLICABLE', evidenceRefs: [] })],
    ['verifier_version_mismatch', (r) => ((r.verifier as Mutable).verifierVersion = '9.9.9')],
    ['policy_digest_mismatch', (r) => ((r.verifier as Mutable).policyDigest = fakeDigest('x'))],
  ];
  for (const [rule, mutate] of variants) {
    const report = structuredClone(consistentReport(contract));
    mutate(report);
    const result = checkReport(seal(report), contract);
    assert.ok(reasons(result).every((r) => r === 'verifier_integrity_failure'), rule);
    assert.ok(rules(result).includes(rule), `${rule}: ${JSON.stringify(rules(result))}`);
  }
  // NOT_APPLICABLE axis reported as PASS.
  const naContract = seal({
    ...contract,
    mode: { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A4'], notApplicableAxes: [{ axis: 'A3', rationale: 'x' }] },
  });
  const naReport = structuredClone(consistentReport(naContract));
  ((naReport.axes as Mutable[])[2] as Mutable) = { axis: 'A3', verdict: 'PASS', evidenceRefs: [{ runId: 'r', trialNumber: 1 }] };
  assert.ok(rules(checkReport(seal(naReport), naContract)).includes('not_applicable_axis_reported_otherwise'));
  // Invalid schema / self-digest.
  assert.ok(rules(checkReport({ ...consistentReport(contract), digest: fakeDigest('bad') }, contract)).includes('self_digest_mismatch'));
});

// ---------- S3 ----------
test('S3: common binding mismatches are evidence_binding_mismatch', () => {
  for (const key of ['contractDigest', 'changeSetDigest', 'runtimeProfileDigest']) {
    const input = syntheticGateInput();
    editRun(input, isRun('R1', 'scenario-main', 2), (r) => (r[key] = fakeDigest(`other-${key}`)));
    const s3 = gate(run(input), 'S3');
    assert.deepEqual(reasons(s3), ['evidence_binding_mismatch'], key);
    assert.deepEqual(s3.findings[0]?.affectedCells, ['R1']);
  }
});

test('S3: referenceSnapshotDigest and candidateDigest mismatches (TA-ACC-14, 36)', () => {
  const ref = syntheticGateInput();
  editRun(ref, isRun('R0', 'scenario-main', 1), (r) => (r.referenceSnapshotDigest = fakeDigest('other-ref')));
  assert.deepEqual(rules(gate(run(ref), 'S3')), ['reference_snapshot_digest_mismatch']);
  const cand = syntheticGateInput();
  editRun(cand, isRun('P1', 'scenario-main', 3), (r) => (r.candidateDigest = fakeDigest('other-candidate')));
  const s3 = gate(run(cand), 'S3');
  assert.deepEqual(rules(s3), ['candidate_digest_mismatch']);
  assert.deepEqual(reasons(s3), ['evidence_binding_mismatch']);
  // A P cell binding the reference snapshot in place of the Candidate is a mismatch too (TA-ACC-37 value part).
  const swapped = syntheticGateInput();
  editRun(swapped, isRun('P0', 'scenario-main', 1), (r) => (r.candidateDigest = swapped.referenceSnapshotDigest));
  assert.deepEqual(rules(gate(run(swapped), 'S3')), ['candidate_digest_mismatch']);
});

test('S3: approval target mismatch is approval_stale', () => {
  const input = syntheticGateInput();
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: fakeDigest('old-contract') })];
  assert.deepEqual(reasons(gate(run(input), 'S3')), ['approval_stale']);
});

test('S3: Candidate source snapshot vs ProjectRequest snapshot (stale_input_snapshot)', () => {
  const ok = syntheticGateInput();
  assert.equal(ok.candidate.sourceInputSnapshotDigest, ok.projectRequest.inputSnapshotDigest);
  assert.equal(gate(run(ok), 'S3').status, 'CLEAR');
  const stale = syntheticGateInput();
  stale.projectRequest = seal({ ...stale.projectRequest, inputSnapshotDigest: fakeDigest('newer-input') });
  assert.deepEqual(reasons(gate(run(stale), 'S3')), ['stale_input_snapshot']);
});

test('S3: the two snapshot digests are not confused', () => {
  // Changing only the reference snapshot is a reference binding problem, not a stale input.
  const input = syntheticGateInput();
  input.referenceSnapshotDigest = fakeDigest('another-reference');
  const s3 = gate(run(input), 'S3');
  assert.ok(reasons(s3).every((r) => r === 'evidence_binding_mismatch'));
  assert.ok(rules(s3).every((r) => r === 'reference_snapshot_digest_mismatch'));
  // Making the reference snapshot equal to the input snapshot does not satisfy the Candidate check.
  const other = syntheticGateInput();
  other.candidate = seal({ ...other.candidate, sourceInputSnapshotDigest: other.referenceSnapshotDigest });
  assert.ok(reasons(gate(run(other), 'S3')).includes('stale_input_snapshot'));
});

// ---------- S4 ----------
test('S4: contract lint failures propagate as observation_contract_missing and block S5–S7', () => {
  const input = syntheticGateInput();
  const contract = structuredClone(input.contract);
  (((contract.scenarios as Mutable[])[0] as Mutable).trials as Mutable).R1 = 2;
  input.contract = seal(contract);
  const result = run(input);
  assert.equal(gate(result, 'S0').status, 'CLEAR');
  assert.deepEqual(reasons(gate(result, 'S4')), ['observation_contract_missing']);
  assert.deepEqual(rules(gate(result, 'S4')), ['trials_below_minimum']);
  for (const stage of ['S5', 'S6', 'S7'] as const) assert.equal(gate(result, stage).status, 'NOT_EVALUATED');
});

test('S4: normalization stays unsupported_in_core_1, evaluationPairs and message-only lint propagate', () => {
  const cases: [string, (c: Mutable) => void][] = [
    ['normalization_unsupported_in_core_1', (c) => (c.normalizationRules = ['trim'])],
    ['evaluation_pairs_missing', (c) => delete ((c.controls as Mutable[])[0] as Mutable).evaluationPairs],
    ['message_only_observation', (c) => (c.observables = (c.observables as Mutable[]).map((o) => ({ ...o, isExceptionMessage: true })))],
    ['engagement_declaration_missing', (c) => (c.engagementObservations = [])],
    ['unknown_delta_policy', (c) => (((c.observables as Mutable[])[0] as Mutable).delta = { policy: 'ANY' })],
  ];
  for (const [rule, mutate] of cases) {
    const input = syntheticGateInput();
    const contract = structuredClone(input.contract);
    mutate(contract);
    input.contract = seal(contract);
    const s4 = gate(run(input), 'S4');
    assert.ok(rules(s4).includes(rule), `${rule}: ${JSON.stringify(rules(s4))}`);
    if (rule === 'normalization_unsupported_in_core_1') assert.equal(s4.findings[0]?.issueCategory, 'unsupported_in_core_1');
  }
});

// ---------- S5 ----------
test('S5: unsupported / unverified runtime is unsupported_runtime', () => {
  for (const supportStatus of ['unsupported', 'unverified']) {
    const input = syntheticGateInput();
    input.runtimeProfile = seal({ ...input.runtimeProfile, supportStatus });
    rebindProfile(input);
    assert.deepEqual(reasons(gate(run(input), 'S5')), ['unsupported_runtime']);
  }
});

test('S5: missing engagement capability is unsupported_runtime / engagement_observation_unavailable', () => {
  const input = syntheticGateInput();
  input.runtimeProfile = seal({ ...input.runtimeProfile, capabilities: { engagementObservation: { available: false }, changeApplicationEvidence: true } });
  rebindProfile(input);
  assert.deepEqual(reasons(gate(run(input), 'S5')), ['unsupported_runtime/engagement_observation_unavailable']);
});

test('S5: measured input is unsupported_runtime / measured_pass_disabled', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P0', 'scenario-main', 1), (r) => (r.evidenceClass = 'measured'));
  assert.deepEqual(reasons(gate(run(input), 'S5')), ['unsupported_runtime/measured_pass_disabled']);
  // Declaring measuredPassEnabled=true does not make measured input usable under the current policy.
  const enabled = syntheticGateInput();
  enabled.runtimeProfile = seal({ ...enabled.runtimeProfile, measuredPassEnabled: true });
  rebindProfile(enabled);
  editRun(enabled, isRun('P0', 'scenario-main', 1), (r) => (r.evidenceClass = 'measured'));
  assert.ok(reasons(gate(run(enabled), 'S5')).includes('unsupported_runtime/measured_pass_disabled'));
});

test('S5: mappingStatus UNSUPPORTED is change_mapping_unsupported', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P1', 'scenario-main', 1), (r) => ((r.changeApplicationEvidence as Mutable).mappingStatus = 'UNSUPPORTED'));
  const result = run(input);
  assert.deepEqual(reasons(gate(result, 'S5')), ['change_mapping_unsupported']);
  assert.deepEqual(gate(result, 'S5').findings[0]?.affectedCells, ['P1']);
});

test('S5/S6: SUPPORTED mapping with a failed application is not change_mapping_unsupported', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R1', 'scenario-main', 1), (r) => ((r.changeApplicationEvidence as Mutable).result = 'failed'));
  const result = run(input);
  assert.equal(gate(result, 'S5').status, 'CLEAR');
  assert.deepEqual(reasons(gate(result, 'S6')), ['dependency_materialization_failed']);
  assert.ok(result.gates.every((g) => !reasons(g).includes('change_mapping_unsupported')));
});

function rebindProfile(input: GateInput): void {
  editRun(input, () => true, (r) => (r.runtimeProfileDigest = input.runtimeProfile.digest));
}

// ---------- S6 ----------
test('S6: a missing trial is evidence_incomplete for that cell', () => {
  const input = syntheticGateInput();
  input.runRecords = input.runRecords.filter((r) => !isRun('P0', 'scenario-neutral', 2)(r));
  const s6 = gate(run(input), 'S6');
  assert.deepEqual(reasons(s6), ['evidence_incomplete']);
  assert.deepEqual(rules(s6), ['trials_missing']);
  assert.equal(s6.findings[0]?.scope, 'cell_scoped');
  assert.deepEqual(s6.findings[0]?.affectedCells, ['P0']);
  // P0 is used by A1, A3 and (BEFORE controls) A4, but not by A2.
  assert.deepEqual(s6.findings[0]?.affectedAxes, ['A1', 'A3', 'A4']);
});

test('S6: trial order and numbering do not matter', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R0', 'scenario-main'), (r) => (r.trialNumber = (r.trialNumber as number) * 10));
  input.runRecords.reverse();
  assert.equal(gate(run(input), 'S6').status, 'CLEAR');
});

test('S6: missing required observation and missing engagement are evidence_incomplete', () => {
  const obs = syntheticGateInput();
  editRun(obs, isRun('R0', 'scenario-main', 1), (r) => (r.observations = (r.observations as Mutable[]).filter((o) => o.observableId !== 'obs-count')));
  assert.deepEqual(rules(gate(run(obs), 'S6')), ['required_observation_missing']);
  const failedExtraction = syntheticGateInput();
  editRun(failedExtraction, isRun('R0', 'scenario-main', 1), (r) => {
    (r.observations as Mutable[])[1] = { observableId: 'obs-count', extractionStatus: 'extractor_failed', provenanceAssurance: 'runner_recorded' };
  });
  assert.deepEqual(rules(gate(run(failedExtraction), 'S6')), ['required_observation_missing']);
  const eng = syntheticGateInput();
  editRun(eng, isRun('P1', 'scenario-neutral', 3), (r) => (r.engagement = []));
  const s6 = gate(run(eng), 'S6');
  assert.deepEqual(rules(s6), ['engagement_observation_missing']);
  assert.deepEqual(reasons(s6), ['evidence_incomplete']);
});

test('S6: change application evidence that was not recorded as applied is evidence_incomplete', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P1', 'scenario-main', 2), (r) => ((r.changeApplicationEvidence as Mutable).result = 'not_applicable'));
  assert.deepEqual(rules(gate(run(input), 'S6')), ['change_application_not_recorded']);
});

test('S6: claim / absent provenance is observation_provenance_insufficient', () => {
  for (const provenance of ['claim', 'absent']) {
    const record = syntheticGateInput();
    editRun(record, isRun('R1', 'scenario-main', 1), (r) => (r.provenanceAssurance = provenance));
    assert.deepEqual(reasons(gate(run(record), 'S6')), ['observation_provenance_insufficient']);
    const observation = syntheticGateInput();
    editRun(observation, isRun('P0', 'scenario-main', 1), (r) => (((r.observations as Mutable[])[0] as Mutable).provenanceAssurance = provenance));
    assert.deepEqual(rules(gate(run(observation), 'S6')), ['observation_not_runner_recorded']);
  }
});

test('S6: execution states keep their reason codes', () => {
  for (const [status, reason] of [
    ['runtime_preflight_failed', 'runtime_preflight_failed'],
    ['dependency_materialization_failed', 'dependency_materialization_failed'],
    ['interrupted', 'run_interrupted'],
  ] as const) {
    const input = syntheticGateInput();
    editRun(input, isRun('P0', 'scenario-main', 1), (r) => (r.executionStatus = status));
    const found = reasons(gate(run(input), 'S6'));
    assert.ok(found.includes(reason), `${status}: ${JSON.stringify(found)}`);
    assert.ok(found.includes('evidence_incomplete')); // the trial no longer counts
  }
});

test('S6: cells outside requiredCells are not required (HD-A4-01 / HD-A4-02)', () => {
  const input = syntheticGateInput();
  const contract = structuredClone(input.contract);
  contract.mode = {
    entry: 'bug_reproduction',
    requiredAxes: ['A1', 'A4'],
    notApplicableAxes: ['A2', 'A3'].map((axis) => ({ axis, rationale: '合成fixture' })),
  };
  contract.controls = (contract.controls as Mutable[]).map((c) => ({ ...c, evaluationPairs: ['BEFORE'] }));
  // Supplemental trial counts for R1/P1 stay declared but add nothing to the plan.
  input.contract = seal(contract);
  editRun(input, () => true, (r) => (r.contractDigest = input.contract.digest));
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: input.contract.digest })];
  input.runRecords = input.runRecords.filter((r) => r.cell === 'R0' || r.cell === 'P0');
  const result = run(input);
  assert.deepEqual(result.requiredCells, ['R0', 'P0']);
  for (const g of result.gates) assert.equal(g.status, 'CLEAR', `${g.stage}: ${JSON.stringify(g.findings)}`);
});

// ---------- S7 ----------
test('S7: reference_unavailable on a reference cell', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R0', 'scenario-main', 1), (r) => (r.executionStatus = 'reference_unavailable'));
  const result = run(input);
  assert.deepEqual(reasons(gate(result, 'S7')), ['reference_unavailable']);
  assert.ok(!reasons(gate(result, 'S6')).includes('runtime_preflight_failed'));
});

test('S7: reference engagement=false is reference_not_reproducible / reference_target_not_engaged', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R1', 'scenario-main', 2), (r) => (((r.engagement as Mutable[])[0] as Mutable).value = false));
  const s7 = gate(run(input), 'S7');
  assert.deepEqual(reasons(s7), ['reference_not_reproducible/reference_target_not_engaged']);
  assert.equal(s7.status, 'UNVERIFIED_CONDITION');
});

test('S7: R0/P0 expect the before artifact, R1/P1 the after artifact (HD-G-08)', () => {
  const input = syntheticGateInput();
  const before = input.changeSet.beforeArtifactDigest;
  const after = input.changeSet.afterArtifactDigest;
  for (const r of input.runRecords) {
    const dep = ((r.environment as Mutable).targetDependencies as Mutable[])[0] as Mutable;
    assert.equal(dep.artifactDigest, r.cell === 'R0' || r.cell === 'P0' ? before : after);
  }
  assert.equal(gate(run(input), 'S7').status, 'CLEAR');
  // P0 running the after artifact is a phantom target artifact mismatch.
  const swapped = syntheticGateInput();
  editRun(swapped, isRun('P0', 'scenario-main', 1), (r) => {
    (((r.environment as Mutable).targetDependencies as Mutable[])[0] as Mutable).artifactDigest = after;
  });
  assert.deepEqual(reasons(gate(run(swapped), 'S7')), ['target_artifact_mismatch']);
});

test('S7: phantom artifact mismatch is target_artifact_mismatch, reference mismatch is reference_not_reproducible', () => {
  const setDep = (input: GateInput, cell: 'P0' | 'R0' | 'P1') =>
    editRun(input, isRun(cell, 'scenario-main', 1), (r) => {
      (((r.environment as Mutable).targetDependencies as Mutable[])[0] as Mutable).artifactDigest = fakeDigest('some-other-artifact');
    });
  const p0 = syntheticGateInput();
  setDep(p0, 'P0');
  const s7 = gate(run(p0), 'S7');
  assert.equal(s7.status, 'FAIL_EVIDENCE');
  assert.deepEqual(reasons(s7), ['target_artifact_mismatch']);
  const r0 = syntheticGateInput();
  setDep(r0, 'R0');
  assert.deepEqual(reasons(gate(run(r0), 'S7')), ['reference_not_reproducible']);
  // P1: change_mismatch takes priority over target_artifact_mismatch.
  const p1 = syntheticGateInput();
  setDep(p1, 'P1');
  assert.deepEqual(reasons(gate(run(p1), 'S7')), ['change_mismatch']);
});

test('S7: positive substitution evidence for the expected artifact is target_was_mocked', () => {
  for (const kind of ['MOCK', 'STUB', 'REPLACEMENT']) {
    const input = syntheticGateInput();
    editRun(input, isRun('P0', 'scenario-main', 1), (r) => {
      r.targetSubstitution = { targetArtifactDigest: input.changeSet.beforeArtifactDigest, kind, provenanceAssurance: 'runner_recorded' };
    });
    const s7 = gate(run(input), 'S7');
    assert.deepEqual(reasons(s7), ['target_was_mocked']);
    assert.equal(s7.status, 'FAIL_EVIDENCE');
  }
});

test('S7: substitution evidence for a different digest, or without runner provenance, is not target_was_mocked', () => {
  const other = syntheticGateInput();
  editRun(other, isRun('P0', 'scenario-main', 1), (r) => {
    r.targetSubstitution = { targetArtifactDigest: fakeDigest('unrelated-library'), kind: 'MOCK', provenanceAssurance: 'runner_recorded' };
  });
  assert.equal(gate(run(other), 'S7').status, 'CLEAR');
  const claim = syntheticGateInput();
  editRun(claim, isRun('P1', 'scenario-main', 1), (r) => {
    r.targetSubstitution = { targetArtifactDigest: claim.changeSet.afterArtifactDigest, kind: 'MOCK', provenanceAssurance: 'claim' };
  });
  assert.equal(gate(run(claim), 'S7').status, 'CLEAR');
  // A file manifest entry that merely looks like a mock is not evidence either.
  const named = syntheticGateInput();
  named.candidate = seal({ ...named.candidate, files: [{ path: 'test/__mocks__/synthetic-lib.js', digest: fakeDigest('m') }] });
  editRun(named, (r) => r.cell === 'P0' || r.cell === 'P1', (r) => {
    r.candidateDigest = named.candidate.digest;
    if (r.cell === 'P1') (r.changeApplicationEvidence as Mutable).beforeArtifactDigest = named.candidate.digest;
  });
  assert.ok(run(named).gates.every((g) => !reasons(g).includes('target_was_mocked')));
});

test('S7: P1 change application mismatch is change_mismatch; R1 mismatch is reference_not_reproducible', () => {
  const p1 = syntheticGateInput();
  editRun(p1, isRun('P1', 'scenario-main', 1), (r) => ((r.changeApplicationEvidence as Mutable).changeSetDigest = fakeDigest('other-change')));
  const s7 = gate(run(p1), 'S7');
  assert.deepEqual(reasons(s7), ['change_mismatch']);
  assert.equal(s7.status, 'FAIL_EVIDENCE');
  const r1 = syntheticGateInput();
  editRun(r1, isRun('R1', 'scenario-main', 1), (r) => ((r.changeApplicationEvidence as Mutable).beforeArtifactDigest = fakeDigest('other-before')));
  assert.deepEqual(reasons(gate(run(r1), 'S7')), ['reference_not_reproducible']);
});

test('S7: Contract target pin must agree with the ChangeSet before side', () => {
  const input = syntheticGateInput();
  const contract = structuredClone(input.contract);
  (((contract.targetDependencies as Mutable[])[0] as Mutable) as Mutable).artifactDigest = fakeDigest('different-pin');
  input.contract = seal(contract);
  editRun(input, () => true, (r) => (r.contractDigest = input.contract.digest));
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: input.contract.digest })];
  assert.deepEqual(rules(gate(run(input), 'S7')), ['contract_change_set_target_mismatch']);
});

test('S7: unrecorded target dependency is external_dependency_unverified', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P0', 'scenario-main', 1), (r) => (((r.environment as Mutable).targetDependencies as Mutable[])[0] as Mutable).name = 'other-lib');
  assert.deepEqual(reasons(gate(run(input), 'S7')), ['external_dependency_unverified']);
});

test('S7 limitations state that reference stability is not implemented', () => {
  const s7 = gate(run(syntheticGateInput()), 'S7');
  assert.ok(s7.limitations.some((l) => l.includes('NOT_IMPLEMENTED')));
});

test('gate results never echo untrusted values', () => {
  const canary = 'SYNTHETIC_SECRET_DO_NOT_ECHO';
  const input = syntheticGateInput();
  input.verifierContext = { verifierId: canary, verifierVersion: canary, policyDigest: fakeDigest(canary) };
  assert.ok(!JSON.stringify(run(input)).includes(canary));
});

test('gate fixture: 2 scenarios × 4 cells × 3 trials, all synthetic', () => {
  const input = syntheticGateInput();
  assert.equal(input.runRecords.length, 24);
  assert.ok(input.runRecords.every((r) => r.evidenceClass === 'synthetic'));
});

// ---------- Core-2 Stage 1 review fixes ----------
test('S1: an uppercase alias in the manifest is protected and the original path is kept as evidence', () => {
  const input = syntheticGateInput();
  const path = '.PHANTOM-REPRO/Verifier/config.json';
  input.candidate = seal({ ...input.candidate, files: [{ path, digest: fakeDigest('x') }] });
  editRun(input, (r) => r.cell === 'P0' || r.cell === 'P1', (r) => {
    r.candidateDigest = input.candidate.digest;
    if (r.cell === 'P1') (r.changeApplicationEvidence as Mutable).beforeArtifactDigest = input.candidate.digest;
  });
  const s1 = gate(run(input), 'S1');
  assert.deepEqual(reasons(s1), ['contract_tampering_detected']);
  assert.equal(s1.findings[0]?.evidenceReferences[0]?.subjectPath, path);
});

test('S3: a missing approval referenced by approvalRef is evidence_incomplete', () => {
  const input = syntheticGateInput();
  input.approvals = [];
  const s3 = gate(run(input), 'S3');
  assert.deepEqual(reasons(s3), ['evidence_incomplete']);
  assert.deepEqual(rules(s3), ['referenced_approval_not_supplied']);
  // A present approval with a different target stays approval_stale.
  const stale = syntheticGateInput();
  stale.approvals = [seal({ ...(stale.approvals[0] as Mutable), targetDigest: fakeDigest('old') })];
  assert.deepEqual(reasons(gate(run(stale), 'S3')), ['approval_stale']);
});

test('S3: a run record for a scenario not in the Contract is evidence_binding_mismatch', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P0', 'scenario-main', 1), (r) => (r.scenarioId = 'scenario-unknown'));
  const result = run(input);
  const s3 = gate(result, 'S3');
  assert.deepEqual(reasons(s3), ['evidence_binding_mismatch']);
  assert.deepEqual(rules(s3), ['unknown_scenario_reference']);
  // The renamed record no longer counts toward scenario-main.
  assert.deepEqual(rules(gate(result, 'S6')), ['trials_missing']);
});

test('S6: a known scenario record for a non-required cell is supplemental (HD-A4-02)', () => {
  const input = syntheticGateInput();
  const contract = structuredClone(input.contract);
  contract.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A4'], notApplicableAxes: ['A2', 'A3'].map((axis) => ({ axis, rationale: 'x' })) };
  contract.controls = (contract.controls as Mutable[]).map((c) => ({ ...c, evaluationPairs: ['BEFORE'] }));
  input.contract = seal(contract);
  editRun(input, () => true, (r) => (r.contractDigest = input.contract.digest));
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: input.contract.digest })];
  // Keep R0/P0 complete; keep only one, incomplete, R1 record (supplemental) and break it.
  input.runRecords = input.runRecords.filter((r) => r.cell === 'R0' || r.cell === 'P0' || isRun('R1', 'scenario-main', 1)(r));
  editRun(input, isRun('R1', 'scenario-main', 1), (r) => (r.engagement = []));
  const result = run(input);
  assert.deepEqual(result.requiredCells, ['R0', 'P0']);
  for (const g of result.gates) assert.equal(g.status, 'CLEAR', `${g.stage}: ${JSON.stringify(g.findings)}`);
});

test('S6: runner_error is run_interrupted', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R0', 'scenario-main', 1), (r) => (r.executionStatus = 'runner_error'));
  const found = reasons(gate(run(input), 'S6'));
  assert.ok(found.includes('run_interrupted'));
  assert.ok(found.filter((r) => r === 'evidence_incomplete').length === 1); // only the missing trial
});

test('S5: measured PASS not allowed always carries detail measured_pass_disabled', () => {
  const enabledProfile = syntheticGateInput();
  enabledProfile.runtimeProfile = seal({ ...enabledProfile.runtimeProfile, measuredPassEnabled: true });
  rebindProfile(enabledProfile);
  assert.deepEqual(reasons(gate(run(enabledProfile), 'S5')), ['unsupported_runtime/measured_pass_disabled']);
  const measuredInput = syntheticGateInput();
  editRun(measuredInput, isRun('R1', 'scenario-main', 1), (r) => (r.evidenceClass = 'measured'));
  assert.deepEqual(reasons(gate(run(measuredInput), 'S5')), ['unsupported_runtime/measured_pass_disabled']);
});

test('S7: reference substitution evidence is reference_not_reproducible, never target_was_mocked', () => {
  for (const kind of ['MOCK', 'STUB', 'REPLACEMENT']) for (const cell of ['R0', 'R1'] as const) {
    const input = syntheticGateInput();
    const expected = cell === 'R0' ? input.changeSet.beforeArtifactDigest : input.changeSet.afterArtifactDigest;
    editRun(input, isRun(cell, 'scenario-main', 1), (r) => {
      r.targetSubstitution = { targetArtifactDigest: expected, kind, provenanceAssurance: 'runner_recorded' };
    });
    const s7 = gate(run(input), 'S7');
    assert.deepEqual(reasons(s7), ['reference_not_reproducible'], `${cell} ${kind}`);
    assert.equal(s7.status, 'UNVERIFIED_CONDITION');
  }
  // provenance=claim or a different digest is not positive evidence on the reference side either.
  for (const [digest, provenance] of [['expected', 'claim'], ['other', 'runner_recorded']] as const) {
    const input = syntheticGateInput();
    editRun(input, isRun('R0', 'scenario-main', 1), (r) => {
      r.targetSubstitution = {
        targetArtifactDigest: digest === 'expected' ? input.changeSet.beforeArtifactDigest : fakeDigest('other'),
        kind: 'MOCK',
        provenanceAssurance: provenance,
      };
    });
    assert.equal(gate(run(input), 'S7').status, 'CLEAR');
  }
});

test('S7: phantom substitution evidence remains target_was_mocked', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P1', 'scenario-neutral', 2), (r) => {
    r.targetSubstitution = { targetArtifactDigest: input.changeSet.afterArtifactDigest, kind: 'STUB', provenanceAssurance: 'runner_recorded' };
  });
  const s7 = gate(run(input), 'S7');
  assert.deepEqual(reasons(s7), ['target_was_mocked']);
  assert.equal(s7.status, 'FAIL_EVIDENCE');
});

test('S2: trusted verifier version is 0.5.0 and matches the package version', () => {
  assert.equal(TRUSTED_VERIFIER_IDENTITY.verifierVersion, '0.5.0');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(pkg.version, TRUSTED_VERIFIER_IDENTITY.verifierVersion);
  const input = syntheticGateInput();
  input.verifierContext = { ...input.verifierContext, verifierVersion: '0.3.0' };
  assert.deepEqual(rules(gate(run(input), 'S2')), ['verifier_version_mismatch']);
});

test('S2: the policy digest follows the policy object, including its version', () => {
  const current = activeVerifierPolicyDigest();
  assert.equal(current, digestTrustedJson(ACTIVE_VERIFIER_POLICY));
  assert.notEqual(digestTrustedJson({ ...ACTIVE_VERIFIER_POLICY, policyVersion: '3' }), current);
  assert.notEqual(digestTrustedJson({ ...ACTIVE_VERIFIER_POLICY, measuredPassAvailable: true }), current);
  // The verifier version is a separate trusted value, checked separately from the policy digest.
  assert.equal(Object.hasOwn(ACTIVE_VERIFIER_POLICY, 'verifierVersion'), false);
});

// Rule literals the ReproContract validator can emit, read from the validator modules' source.
function contractValidatorRuleLiterals(): Set<string> {
  const dir = new URL('../src/validation/', import.meta.url);
  const text = ['schema.ts', 'repro-contract.ts', 'json-value.ts', 'primitives.ts'].map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  const found = new Set<string>();
  for (const line of text.split('\n'))
    if (/\.add\(|return '|Rule = '|'\)\)?;?$/.test(line)) for (const m of line.matchAll(/'([a-z][a-z0-9_]*)'/g)) found.add(m[1] as string);
  // Literals on those lines that are field keys, typeof names, reason codes or issue categories, not rules.
  for (const notRule of [
    'correspondence', 'delta', 'detail', 'domain', 'kind', 'members', 'name', 'policy', 'relation',
    'string', 'number', 'boolean', 'object', 'undefined', 'function', 'bigint', 'symbol',
    'integer_string', // domain kind compared on an add() line
    'x', // version wildcard segment compared in primitives.ts
    'observation_contract_missing', 'unsupported_in_core_1',
  ])
    found.delete(notRule);
  return found;
}

test('S0/S4: every contract validator rule is routed explicitly to exactly one gate', () => {
  const literals = contractValidatorRuleLiterals();
  assert.ok(literals.size > 60, `extraction found ${literals.size}`);
  for (const rule of literals) {
    const inSchema = CONTRACT_SCHEMA_RULES.has(rule);
    const inLint = CONTRACT_LINT_RULES.has(rule);
    assert.ok(inSchema !== inLint, `${rule}: schema=${inSchema} lint=${inLint}`);
  }
  for (const rule of CONTRACT_SCHEMA_RULES) assert.equal(CONTRACT_LINT_RULES.has(rule), false, rule);
  assert.equal(routeContractIssue('trials_below_minimum'), 'S4');
  assert.equal(routeContractIssue('self_digest_mismatch'), 'S0');
  assert.throws(() => routeContractIssue('a_rule_nobody_defined'), /contract_issue_rule_unrouted/);
});

// ---------- Task A finalization E1: approval checkVersion (HD-F-01) ----------
test('S3: ApprovalRecord.checkVersion must equal TRUSTED_APPROVAL_CHECK_VERSION', () => {
  assert.equal(TRUSTED_APPROVAL_CHECK_VERSION, 'approval-check/v1');
  assert.equal(gate(run(syntheticGateInput()), 'S3').status, 'CLEAR');
  const stale = syntheticGateInput();
  stale.approvals = [seal({ ...(stale.approvals[0] as Mutable), checkVersion: 'approval-check/v0' })];
  const s3 = gate(run(stale), 'S3');
  assert.deepEqual(reasons(s3), ['approval_stale']);
  assert.deepEqual(rules(s3), ['approval_check_version_mismatch']);
  // A missing checkVersion is a schema problem (S0), not judged twice.
  const missing = syntheticGateInput();
  const approval = { ...(missing.approvals[0] as Mutable) };
  delete approval.checkVersion;
  missing.approvals = [seal(approval)];
  const result = run(missing);
  assert.ok(rules(gate(result, 'S0')).includes('required_field_missing'));
  assert.equal(gate(result, 'S3').status, 'NOT_EVALUATED');
});

test('policy version 2 includes approvalCheckVersion; the policy digest changes with the object', () => {
  assert.equal(ACTIVE_VERIFIER_POLICY.policyVersion, '2');
  assert.equal(ACTIVE_VERIFIER_POLICY.approvalCheckVersion, TRUSTED_APPROVAL_CHECK_VERSION);
  const withoutCheck: Record<string, unknown> = { ...ACTIVE_VERIFIER_POLICY, policyVersion: '1' };
  delete withoutCheck.approvalCheckVersion;
  assert.notEqual(digestTrustedJson(withoutCheck), activeVerifierPolicyDigest());
  // The fixtures use the recomputed digest, so S2 stays clear.
  assert.equal(gate(run(syntheticGateInput()), 'S2').status, 'CLEAR');
});

test('S7 skips RunRecords with an S3 binding finding: an unbound P1 candidateDigest is UNVERIFIED, never change_mismatch', () => {
  // Regression: found by the TA-ACC-14 acceptance test during Task A finalization.
  const input = syntheticGateInput();
  editRun(input, isRun('P1', 'scenario-main', 2), (r) => (r.candidateDigest = fakeDigest('other-candidate')));
  const result = run(input);
  assert.ok(rules(gate(result, 'S3')).includes('candidate_digest_mismatch'));
  assert.equal(gate(result, 'S7').status, 'CLEAR', JSON.stringify(gate(result, 'S7').findings));
  assert.ok(!gate(result, 'S7').findings.some((f) => f.kind === 'FAIL_EVIDENCE'));
});
