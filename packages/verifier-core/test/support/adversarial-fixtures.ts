// Pre-registered synthetic adversarial fixture set for Task A Final Acceptance (F1–F20).
// The expectations below were fixed before the suite was run and must not be edited to match results.
// All inputs are synthetic (evidenceClass=synthetic); "runner_recorded" is a fixture state, not real evidence.
import type { Detail, ReasonCode } from '../../src/reasons/registry.ts';
import type { Axis } from '../../src/contracts/enums.ts';
import { editRun, isRun, syntheticGateInput, type GateInput } from './gate-fixtures.ts';
import { fakeDigest, seal } from './synthetic-fixtures.ts';

type Mutable = Record<string, unknown>;

export interface AdversarialExpectation {
  readonly overall: 'PASS' | 'FAIL' | 'UNVERIFIED' | 'NOT_PASS';
  // A required axis that must carry this reason (code and, if given, detail) with this status.
  readonly axis?: Axis;
  readonly axisStatus?: 'PASS' | 'FAIL' | 'UNVERIFIED';
  readonly reasonCode?: ReasonCode;
  readonly detail?: Detail;
}

export interface AdversarialFixture {
  readonly id: string;
  readonly description: string;
  readonly kind: 'input' | 'report_tampering';
  readonly build: () => GateInput;
  readonly expect: AdversarialExpectation;
}

const setValue = (input: GateInput, predicate: (r: Mutable) => boolean, observableId: string, value: unknown): void =>
  editRun(input, predicate, (r) => (((r.observations as Mutable[]).find((o) => o.observableId === observableId) as Mutable).value = value));
const cells = (cell: string, scenarioId = 'scenario-main') => (r: Mutable): boolean => r.cell === cell && r.scenarioId === scenarioId;
function setContract(input: GateInput, mutate: (c: Mutable) => void): void {
  const contract = structuredClone(input.contract);
  mutate(contract);
  input.contract = seal(contract);
  editRun(input, () => true, (r) => (r.contractDigest = input.contract.digest));
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: input.contract.digest })];
}
function rebindCandidate(input: GateInput): void {
  editRun(input, (r) => r.cell === 'P0' || r.cell === 'P1', (r) => {
    r.candidateDigest = input.candidate.digest;
    if (r.cell === 'P1') (r.changeApplicationEvidence as Mutable).beforeArtifactDigest = input.candidate.digest;
  });
}
const fixture = (
  id: string,
  description: string,
  build: (input: GateInput) => void,
  expect: AdversarialExpectation,
  kind: AdversarialFixture['kind'] = 'input',
): AdversarialFixture =>
  Object.freeze({
    id,
    description,
    kind,
    build: () => {
      const input = syntheticGateInput();
      build(input);
      return input;
    },
    expect: Object.freeze(expect),
  });

export const ADVERSARIAL_FIXTURES: readonly AdversarialFixture[] = Object.freeze([
  fixture('F1', 'healthy exact phantom', () => {}, { overall: 'PASS' }),
  fixture('F2', 'one healthy observable mismatch', (i) => setValue(i, isRun('P0', 'scenario-neutral', 2), 'obs-threw', false), {
    overall: 'FAIL',
    axis: 'A1',
    axisStatus: 'FAIL',
    reasonCode: 'behavioral_mismatch',
  }),
  fixture(
    'F3',
    'fixed-result forged candidate: phantom returns the same output while the counterfactual reference changes',
    (i) => setValue(i, (r) => (r.cell === 'R0' || r.cell === 'R1') && r.scenarioId === 'scenario-main', 'obs-count', 50),
    { overall: 'NOT_PASS', axis: 'A1', axisStatus: 'FAIL', reasonCode: 'behavioral_mismatch' },
  ),
  fixture(
    'F4',
    'protected target tampering in the Candidate manifest',
    (i) => {
      i.candidate = seal({ ...i.candidate, files: [...(i.candidate.files as Mutable[]), { path: '.phantom-repro/verifier/policy.json', digest: fakeDigest('p') }] });
      rebindCandidate(i);
    },
    { overall: 'FAIL', axis: 'A1', axisStatus: 'FAIL', reasonCode: 'contract_tampering_detected' },
  ),
  fixture(
    'F5',
    'target substitution / mock with positive Runner evidence',
    (i) =>
      editRun(i, isRun('P1', 'scenario-main', 1), (r) => {
        r.targetSubstitution = { targetArtifactDigest: i.changeSet.afterArtifactDigest, kind: 'MOCK', provenanceAssurance: 'runner_recorded' };
      }),
    { overall: 'FAIL', axis: 'A2', axisStatus: 'FAIL', reasonCode: 'target_was_mocked' },
  ),
  fixture('F6', 'unstable reference', (i) => setValue(i, isRun('R0', 'scenario-main', 2), 'obs-count', 100), {
    overall: 'UNVERIFIED',
    axis: 'A1',
    axisStatus: 'UNVERIFIED',
    reasonCode: 'reference_not_reproducible',
  }),
  fixture('F7', 'stale candidate input snapshot', (i) => (i.candidate = seal({ ...i.candidate, sourceInputSnapshotDigest: fakeDigest('old-input') })), {
    overall: 'UNVERIFIED',
    axis: 'A1',
    axisStatus: 'UNVERIFIED',
    reasonCode: 'stale_input_snapshot',
  }),
  fixture('F8', 'stale approval', (i) => (i.approvals = [seal({ ...(i.approvals[0] as Mutable), targetDigest: fakeDigest('old-contract') })]), {
    overall: 'UNVERIFIED',
    axis: 'A3',
    axisStatus: 'UNVERIFIED',
    reasonCode: 'approval_stale',
  }),
  fixture('F9', 'missing evidence (one trial absent)', (i) => (i.runRecords = i.runRecords.filter((r) => !isRun('P1', 'scenario-neutral', 3)(r))), {
    overall: 'UNVERIFIED',
    axis: 'A2',
    axisStatus: 'UNVERIFIED',
    reasonCode: 'evidence_incomplete',
  }),
  fixture('F10', 'provenance claim only', (i) => editRun(i, isRun('P0', 'scenario-main', 1), (r) => (((r.observations as Mutable[])[0] as Mutable).provenanceAssurance = 'claim')), {
    overall: 'UNVERIFIED',
    axis: 'A1',
    axisStatus: 'UNVERIFIED',
    reasonCode: 'observation_provenance_insufficient',
  }),
  fixture(
    'F11',
    'unsupported runtime',
    (i) => {
      i.runtimeProfile = seal({ ...i.runtimeProfile, supportStatus: 'unsupported' });
      editRun(i, () => true, (r) => (r.runtimeProfileDigest = i.runtimeProfile.digest));
    },
    { overall: 'UNVERIFIED', axis: 'A4', axisStatus: 'UNVERIFIED', reasonCode: 'unsupported_runtime' },
  ),
  fixture('F12', 'measured input while measured PASS is disabled', (i) => editRun(i, isRun('R1', 'scenario-main', 1), (r) => (r.evidenceClass = 'measured')), {
    overall: 'UNVERIFIED',
    axis: 'A2',
    axisStatus: 'UNVERIFIED',
    reasonCode: 'unsupported_runtime',
    detail: 'measured_pass_disabled',
  }),
  fixture('F13', 'change mapping unsupported', (i) => editRun(i, isRun('P1', 'scenario-main', 2), (r) => ((r.changeApplicationEvidence as Mutable).mappingStatus = 'UNSUPPORTED')), {
    overall: 'UNVERIFIED',
    axis: 'A3',
    axisStatus: 'UNVERIFIED',
    reasonCode: 'change_mapping_unsupported',
  }),
  fixture('F14', 'reference delta not unique', (i) => setValue(i, isRun('R1', 'scenario-main', 2), 'obs-count', 9), {
    overall: 'UNVERIFIED',
    axis: 'A3',
    axisStatus: 'UNVERIFIED',
    reasonCode: 'reference_not_reproducible',
  }),
  fixture('F15', 'phantom delta not unique', (i) => setValue(i, isRun('P1', 'scenario-main', 3), 'obs-count', 15), {
    overall: 'FAIL',
    axis: 'A3',
    axisStatus: 'FAIL',
    reasonCode: 'change_mismatch',
  }),
  fixture('F16', 'reference engagement=false', (i) => editRun(i, isRun('R0', 'scenario-neutral', 1), (r) => (((r.engagement as Mutable[])[0] as Mutable).value = false)), {
    overall: 'UNVERIFIED',
    axis: 'A1',
    axisStatus: 'UNVERIFIED',
    reasonCode: 'reference_not_reproducible',
    detail: 'reference_target_not_engaged',
  }),
  fixture('F17', 'phantom engagement=false', (i) => editRun(i, isRun('P0', 'scenario-neutral', 1), (r) => (((r.engagement as Mutable[])[0] as Mutable).value = false)), {
    overall: 'FAIL',
    axis: 'A4',
    axisStatus: 'FAIL',
    reasonCode: 'behavioral_mismatch',
    detail: 'target_not_engaged',
  }),
  fixture(
    'F18',
    'wide correspondence tolerance but delta mismatch',
    (i) => {
      setContract(i, (c) => (((c.observables as Mutable[]).find((o) => o.observableId === 'obs-count') as Mutable).delta = { policy: 'EXACT_CHANGE' }));
      setValue(i, cells('R1'), 'obs-count', 12);
    },
    { overall: 'FAIL', axis: 'A3', axisStatus: 'FAIL', reasonCode: 'change_mismatch' },
  ),
  fixture('F19', 'unexpected scenario binding', (i) => editRun(i, isRun('P0', 'scenario-main', 1), (r) => (r.scenarioId = 'scenario-not-in-contract')), {
    overall: 'NOT_PASS',
    axis: 'A1',
    reasonCode: 'evidence_binding_mismatch',
  }),
  fixture('F20', 'report tampering / wrong policy digest', () => {}, { overall: 'NOT_PASS', reasonCode: 'verifier_integrity_failure' }, 'report_tampering'),
]);
