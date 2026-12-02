// VerificationReport generation, self-digest, self-consistency and determinism (design.md §3.7, §4.10).
import assert from 'node:assert/strict';
import test from 'node:test';
import canonicalize from 'canonicalize';
import { generateVerificationReport, type ReportGeneration } from '../src/report/generate.ts';
import { checkReportSelfConsistency } from '../src/gates/s2-integrity.ts';
import { FindingCollector } from '../src/gates/common.ts';
import { computeArtifactDigest } from '../src/digest/digest.ts';
import { validateVerificationReport } from '../src/validation/artifacts.ts';
import type { ReproContract } from '../src/contracts/artifacts.ts';
import { TRUSTED_VERIFIER_IDENTITY, activeVerifierPolicyDigest } from '../src/policy/verifier-policy.ts';
import { editRun, isRun, syntheticGateInput, type GateInput } from './support/gate-fixtures.ts';
import { fakeDigest, seal } from './support/synthetic-fixtures.ts';

type Mutable = Record<string, unknown>;

function generated(input: unknown): Extract<ReportGeneration, { ok: true }> {
  const result = generateVerificationReport(input);
  assert.equal(result.ok, true, result.ok ? '' : result.reason);
  return result as Extract<ReportGeneration, { ok: true }>;
}
const consistency = (report: unknown, contract: Mutable) =>
  checkReportSelfConsistency(report, contract as unknown as ReproContract, new FindingCollector('S2', undefined, []));
const rulesOf = (r: ReturnType<typeof consistency>) => r.findings.flatMap((f) => f.evidenceReferences.map((e) => e.rule));

test('a generated report passes schema, self-digest and self-consistency', () => {
  const input = syntheticGateInput();
  const { report, selfConsistency, verdict } = generated(input);
  assert.equal(validateVerificationReport(report).ok, true);
  assert.equal(selfConsistency.status, 'CLEAR');
  assert.equal(consistency(report, input.contract).status, 'CLEAR');
  assert.equal(report.overallVerdict, 'PASS');
  assert.equal(verdict.overallVerdict, 'PASS');
  assert.deepEqual(report.axes.map((a) => [a.axis, a.verdict]), [['A1', 'PASS'], ['A2', 'PASS'], ['A3', 'PASS'], ['A4', 'PASS']]);
  assert.ok(report.axes.every((a) => a.evidenceRefs.length > 0 && a.reasonCode === undefined));
  // The digest is the Core-1 envelope digest of the report itself.
  const recomputed = computeArtifactDigest(report);
  assert.ok(recomputed.ok && recomputed.value === report.digest);
});

test('binds the trusted verifier identity, policy digest and recomputed artifact digests', () => {
  const input = syntheticGateInput();
  const { report } = generated(input);
  assert.deepEqual(report.verifier, {
    verifierId: TRUSTED_VERIFIER_IDENTITY.verifierId,
    verifierVersion: '0.5.0',
    policyDigest: activeVerifierPolicyDigest(),
  });
  assert.equal(report.boundDigests.contractDigest, input.contract.digest);
  assert.equal(report.boundDigests.candidateDigest, input.candidate.digest);
  assert.equal(report.boundDigests.referenceSnapshotDigest, input.referenceSnapshotDigest);
  assert.equal(report.boundDigests.runRecordDigests.length, 24);
  assert.deepEqual([...report.boundDigests.runRecordDigests].sort(), report.boundDigests.runRecordDigests);
  assert.equal(report.independence, 'self_run_private');
  assert.equal(report.evidenceClass, 'synthetic');
  assert.equal(report.candidateOrigin, 'fixture');
});

test('determinism (TA-ACC-02): same input -> byte-identical report; record order does not matter', () => {
  const input = syntheticGateInput();
  const first = generated(input).report;
  const again = generated(structuredClone(input)).report;
  assert.equal(canonicalize(again), canonicalize(first));
  const reordered = structuredClone(input);
  reordered.runRecords.reverse();
  assert.equal(generated(reordered).report.digest, first.digest);
  // No clock or random field (keys only: "runtimeProfileDigest" contains the word "time").
  for (const key of ['"timestamp":', '"createdAt":', '"generatedAt":', '"date":', '"nonce":', '"uuid":', '"random":'])
    assert.equal(JSON.stringify(first).includes(key), false, key);
});

test('a changed input digest changes the report digest', () => {
  const input = syntheticGateInput();
  const before = generated(input).report.digest;
  const changed = structuredClone(input);
  // A change that leaves every verdict intact still changes the bound RunRecord digest.
  editRun(changed, isRun('P0', 'scenario-main', 1), (r) => ((r.initialState as Mutable).recordRef = 'init-other'));
  const after = generated(changed).report;
  assert.equal(after.overallVerdict, 'PASS');
  assert.notEqual(after.digest, before);
});

test('tampered reports are rejected: verifier version, policy digest, self-digest, PASS rules, independence', () => {
  const input = syntheticGateInput();
  const { report } = generated(input);
  const variants: [string, (r: Mutable) => void][] = [
    ['verifier_version_mismatch', (r) => ((r.verifier as Mutable).verifierVersion = '0.3.0')],
    ['policy_digest_mismatch', (r) => ((r.verifier as Mutable).policyDigest = fakeDigest('old-policy'))],
    ['pass_without_evidence_reference', (r) => (((r.axes as Mutable[])[0] as Mutable).evidenceRefs = [])],
    ['pass_with_reason_code', (r) => (((r.axes as Mutable[])[1] as Mutable).reasonCode = 'evidence_incomplete')],
  ];
  for (const [rule, mutate] of variants) {
    const copy = structuredClone(report) as unknown as Mutable;
    mutate(copy);
    const result = consistency(seal(copy), input.contract);
    assert.ok(rulesOf(result).includes(rule), `${rule}: ${JSON.stringify(rulesOf(result))}`);
    assert.ok(result.findings.every((f) => f.reasonCode === 'verifier_integrity_failure'));
  }
  // A changed body without re-sealing fails the self-digest.
  const unsealed = { ...(structuredClone(report) as unknown as Mutable), overallVerdict: 'FAIL' };
  assert.ok(rulesOf(consistency(unsealed, input.contract)).includes('self_digest_mismatch'));
  // independence cannot be raised.
  for (const independence of ['replayable_by_recipient', 'third_party_verified']) {
    const raised = seal({ ...(structuredClone(report) as unknown as Mutable), independence });
    assert.equal(validateVerificationReport(raised).ok, false);
  }
});

test('approvalCheckVersion mismatch -> approval_stale in the generated report', () => {
  const input = syntheticGateInput();
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), checkVersion: 'approval-check/v0' })];
  const { report } = generated(input);
  assert.equal(report.overallVerdict, 'UNVERIFIED');
  assert.ok(report.axes.every((a) => a.verdict === 'UNVERIFIED' && a.reasonCode === 'approval_stale' && a.stage === 'S3'));
});

test('synthetic evidence is never reported as measured', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R0', 'scenario-main', 1), (r) => (r.evidenceClass = 'measured'));
  const { report } = generated(input);
  assert.equal(report.evidenceClass, 'synthetic'); // mixed input: not strengthened
  assert.equal(report.overallVerdict, 'UNVERIFIED');
  assert.ok(report.axes.some((a) => a.reasonCode === 'unsupported_runtime' && a.detail === 'measured_pass_disabled'));
});

test('the report holds no observation values and no NOT_EVALUATED state', () => {
  const canary = 'SYNTHETIC_PRIVATE_OBSERVATION_VALUE';
  const input = syntheticGateInput();
  const contract = structuredClone(input.contract);
  const shape = (contract.observables as Mutable[]).find((o) => o.observableId === 'obs-shape') as Mutable;
  shape.required = true;
  shape.correspondence = { relation: 'EXACT' };
  input.contract = seal(contract);
  editRun(input, () => true, (r) => {
    r.contractDigest = input.contract.digest;
    (r.observations as Mutable[]).push({ observableId: 'obs-shape', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: { secret: canary } });
  });
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: input.contract.digest })];
  const { report } = generated(input);
  const text = JSON.stringify(report);
  assert.equal(text.includes(canary), false);
  assert.equal(text.includes('NOT_EVALUATED'), false);
  assert.ok(report.comparisons.length > 0);
});

test('an invalid contract still yields a consistent report with every axis UNVERIFIED', () => {
  const input = syntheticGateInput();
  input.contract = seal({ ...input.contract, unexpected: true });
  const { report } = generated(input);
  assert.ok(report.axes.every((a) => a.verdict === 'UNVERIFIED' && a.reasonCode === 'observation_contract_missing'));
  assert.deepEqual(report.comparisons, []);
  assert.equal(report.overallVerdict, 'UNVERIFIED');
});

test('an input that cannot be bound produces no report', () => {
  const input = syntheticGateInput();
  input.runRecords = [];
  const result = generateVerificationReport(input);
  assert.equal(result.ok, false);
  assert.equal(result.verdict.overallVerdict, 'UNVERIFIED');
});

test('a FAIL report names the FAIL reason first and keeps the evidence of that reason', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P0', 'scenario-main', 2), (r) => (((r.observations as Mutable[])[1] as Mutable).value = 400));
  const { report } = generated(input as GateInput);
  const a1 = report.axes.find((a) => a.axis === 'A1');
  assert.equal(a1?.verdict, 'FAIL');
  assert.equal(a1?.reasonCode, 'behavioral_mismatch');
  assert.equal(a1?.stage, 'S8');
  assert.ok(a1?.evidenceRefs.some((e) => e.runId === 'run-scenario-main-P0-2' && e.observableId === 'obs-count'));
  assert.equal(report.overallVerdict, 'FAIL');
});
