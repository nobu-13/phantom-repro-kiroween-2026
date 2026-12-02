// TA-ACC-04 (registry part): 26 reason codes, 5 details, closed pairing.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DETAIL_REGISTRY,
  DETAILS,
  REASON_CODE_REGISTRY,
  REASON_CODES,
  checkReasonDetailPair,
  isDetail,
  isReasonCode,
} from '../src/reasons/registry.ts';

// Literal copy of design.md §7.1 / §7.2 so that the registry cannot drift silently.
const EXPECTED_REASON_CODES = [
  'unsupported_runtime',
  'reference_not_reproducible',
  'observation_contract_missing',
  'target_was_mocked',
  'behavioral_mismatch',
  'change_mismatch',
  'external_dependency_unverified',
  'disclosure_violation',
  'disclosure_review_required',
  'search_budget_exhausted',
  'approval_stale',
  'evidence_incomplete',
  'runtime_preflight_failed',
  'dependency_materialization_failed',
  'reference_unavailable',
  'observation_provenance_insufficient',
  'local_generator_unavailable',
  'stale_input_snapshot',
  'share_policy_missing',
  'run_interrupted',
  'verifier_integrity_failure',
  'contract_tampering_detected',
  'change_mapping_unsupported',
  'evidence_binding_mismatch',
  'artifact_invalid',
  'target_artifact_mismatch',
];

const EXPECTED_DETAIL_PAIRS: readonly (readonly [string, string])[] = [
  ['reference_domain_mismatch', 'observation_contract_missing'],
  ['target_not_engaged', 'behavioral_mismatch'],
  ['engagement_observation_unavailable', 'unsupported_runtime'],
  ['measured_pass_disabled', 'unsupported_runtime'],
  ['reference_target_not_engaged', 'reference_not_reproducible'],
];

test('registry holds exactly the 26 reason codes of the Design Closure', () => {
  assert.equal(REASON_CODES.length, 26);
  assert.deepEqual([...REASON_CODES].sort(), [...EXPECTED_REASON_CODES].sort());
  assert.equal(new Set(REASON_CODES).size, 26);
  for (const code of EXPECTED_REASON_CODES) assert.equal(isReasonCode(code), true, code);
});

test('registry keeps 20 baseline codes and 6 human-decision codes', () => {
  const bySource = (source: string) => REASON_CODE_REGISTRY.filter((entry) => entry.source === source).length;
  assert.equal(bySource('baseline_v1.0_section_8'), 12);
  assert.equal(bySource('baseline_v1.1_section_3'), 8);
  assert.equal(bySource('human_decision'), 6);
});

test('registry entries carry no verdict or outcome', () => {
  for (const entry of REASON_CODE_REGISTRY) assert.deepEqual(Object.keys(entry).sort(), ['code', 'source']);
  for (const entry of DETAIL_REGISTRY) assert.deepEqual(Object.keys(entry).sort(), ['detail', 'reasonCode']);
});

test('registries are frozen', () => {
  assert.equal(Object.isFrozen(REASON_CODE_REGISTRY), true);
  assert.equal(Object.isFrozen(DETAIL_REGISTRY), true);
  assert.equal(Object.isFrozen(REASON_CODE_REGISTRY[0]), true);
});

test('unknown reason codes are rejected', () => {
  for (const value of ['unknown_code', 'ARTIFACT_INVALID', 'artifact_invalid ', '', null, 3, undefined]) {
    assert.equal(isReasonCode(value), false);
    assert.equal(checkReasonDetailPair(value, undefined), 'unknown_reason_code');
  }
});

test('the 5 details are accepted with their registered reason code', () => {
  assert.equal(DETAILS.length, 5);
  assert.deepEqual(
    DETAIL_REGISTRY.map((entry) => [entry.detail, entry.reasonCode]),
    EXPECTED_DETAIL_PAIRS.map((pair) => [...pair]),
  );
  for (const [detail, reasonCode] of EXPECTED_DETAIL_PAIRS) {
    assert.equal(isDetail(detail), true);
    assert.equal(checkReasonDetailPair(reasonCode, detail), undefined);
  }
});

test('unknown details are rejected', () => {
  for (const value of ['unknown_detail', 'TARGET_NOT_ENGAGED', '', null, false]) {
    assert.equal(isDetail(value), false);
    assert.equal(checkReasonDetailPair('behavioral_mismatch', value), 'unknown_detail');
  }
});

test('a detail paired with any other reason code is rejected', () => {
  for (const [detail, pairedCode] of EXPECTED_DETAIL_PAIRS)
    for (const code of EXPECTED_REASON_CODES)
      if (code !== pairedCode) assert.equal(checkReasonDetailPair(code, detail), 'invalid_reason_detail_pair', `${code}+${detail}`);
});

test('a reason code without detail is accepted', () => {
  for (const code of EXPECTED_REASON_CODES) assert.equal(checkReasonDetailPair(code, undefined), undefined);
});
