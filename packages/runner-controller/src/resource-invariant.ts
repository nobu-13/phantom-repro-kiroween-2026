// Resource Policy invariant and default adoption (b2-p0-design-closure.md §5.2・§5.3, B2P-ACC-20・21).
// T-B (one tmpfs with bind mounts):  memory.max >= diskLimit + workingMemory
// T-A (four tmpfs, for comparison):  memory.max >= 4 x diskLimit + workingMemory
// Values are MiB safe integers. The functions decide only; they never pick or adopt a value.
import { isPlainDataRecord } from './canonical-digest.ts';
import { checkedProduct, checkedSum, isPositiveSafeInteger } from './numeric.ts';
import { NOT_COMPUTABLE, isMemberOf, type NotComputable } from './reasons.ts';
import { TMPFS_LAYOUTS, type TmpfsLayout } from './policy.ts';

export interface ResourceCombination {
  readonly memoryMaxMiB: number;
  readonly diskLimitMiB: number;
  readonly workingMemoryMiB: number;
}

export const TMPFS_COUNT: Readonly<Record<TmpfsLayout, number>> = Object.freeze({
  SINGLE_TMPFS_BIND_MOUNTS: 1,
  FOUR_TMPFS: 4,
});

export type ResourceInvariantResult =
  | { readonly status: 'CONSISTENT'; readonly requiredMemoryMiB: number }
  | { readonly status: 'RESOURCE_POLICY_INCONSISTENT'; readonly requiredMemoryMiB: number | NotComputable; readonly rule: string };

export function checkResourceInvariant(combination: unknown, layout: unknown): ResourceInvariantResult {
  const reject = (rule: string, requiredMemoryMiB: number | NotComputable = NOT_COMPUTABLE): ResourceInvariantResult =>
    Object.freeze({ status: 'RESOURCE_POLICY_INCONSISTENT' as const, requiredMemoryMiB, rule });
  if (!isMemberOf(TMPFS_LAYOUTS, layout)) return reject('unknown_tmpfs_layout');
  if (typeof combination !== 'object' || combination === null) return reject('expected_resource_combination');
  const { memoryMaxMiB, diskLimitMiB, workingMemoryMiB } = combination as Record<string, unknown>;
  if (!isPositiveSafeInteger(memoryMaxMiB) || !isPositiveSafeInteger(diskLimitMiB) || !isPositiveSafeInteger(workingMemoryMiB))
    return reject('expected_positive_safe_integer_mib');
  const tmpfsTotal = checkedProduct(TMPFS_COUNT[layout], diskLimitMiB);
  const required = tmpfsTotal === undefined ? undefined : checkedSum([tmpfsTotal, workingMemoryMiB]);
  if (required === undefined) return reject('required_memory_overflow');
  if (memoryMaxMiB < required) return reject('memory_max_below_tmpfs_plus_working_memory', required);
  return Object.freeze({ status: 'CONSISTENT' as const, requiredMemoryMiB: required });
}

// --- Default adoption (B2P-ACC-21; Human Review B2_P1A_CHANGES_REQUIRED, P1-2) --------------------
// A product default is never promoted from a candidate. Adoption needs a Human Decision for exactly this
// combination, the invariant, and measured PASS Evidence of B2P-ACC-16 (memory x tmpfs) and B2P-ACC-17
// (combination). B2-P1a cannot verify the authenticity of a Human Decision or of measured Evidence: a
// record's humanGateDecisionId, "PASS" and evidenceClass "measured" are claims made by whoever wrote the
// record. This function therefore only checks the combination and the structure of the claimed
// prerequisites, and ALWAYS returns NOT_ADOPTED / NOT_VERIFIED. There is no ADOPTED outcome in B2-P1a.
// The ADOPTED decision belongs to a later work package that verifies the Human Decision and pinned
// measured Evidence (digest, issuer, target combination) independently.

// EC-03 initial design basis (b2e-11 decision record; NOT_ADOPTED). Recorded as a candidate only.
export const RESOURCE_CANDIDATES = Object.freeze([
  Object.freeze({ candidateId: 'ec-03-initial', memoryMaxMiB: 128, diskLimitMiB: 64, workingMemoryMiB: 96, status: 'CANDIDATE_NOT_ADOPTED' as const }),
]);

// Adopted product defaults. Empty in B2-P1a; only a later, verifying work package may add to it (HD-B2P-16).
export const ADOPTED_RESOURCE_DEFAULTS: readonly ResourceCombination[] = Object.freeze([]);

// Structural rules about the record and the combination. Always followed by the authenticity rule.
export const RESOURCE_ADOPTION_RULES = Object.freeze([
  'adoption_record_missing',
  'adoption_record_malformed',
  'human_gate_decision_missing',
  'combination_mismatch',
  'invariant_not_satisfied',
  'acc16_not_passed_measured',
  'acc17_not_passed_measured',
  'evidence_authenticity_not_verified_in_p1a',
] as const);
export type ResourceAdoptionRule = (typeof RESOURCE_ADOPTION_RULES)[number];

// STRUCTURALLY_COMPLETE means only that every claimed prerequisite is present and consistent with the
// combination. It is not a verification and not an adoption.
export interface ResourceAdoptionResult {
  readonly status: 'NOT_ADOPTED';
  readonly verification: 'NOT_VERIFIED';
  readonly structure: 'STRUCTURALLY_COMPLETE' | 'STRUCTURALLY_INCOMPLETE';
  readonly rules: readonly ResourceAdoptionRule[];
}

const ADOPTION_RECORD_FIELDS = ['humanGateDecisionId', 'combination', 'tmpfsLayout', 'acc16', 'acc17'];
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/;

function claimsMeasuredPass(value: unknown): boolean {
  if (!isPlainDataRecord(value)) return false;
  const keys = Object.keys(value).sort();
  return keys.length === 2 && keys[0] === 'evidenceClass' && keys[1] === 'result' && value.result === 'PASS' && value.evidenceClass === 'measured';
}

function sameCombination(a: unknown, b: ResourceCombination): boolean {
  if (!isPlainDataRecord(a)) return false;
  return (
    Object.keys(a).sort().join(',') === 'diskLimitMiB,memoryMaxMiB,workingMemoryMiB' &&
    a.memoryMaxMiB === b.memoryMaxMiB &&
    a.diskLimitMiB === b.diskLimitMiB &&
    a.workingMemoryMiB === b.workingMemoryMiB
  );
}

export function evaluateResourceAdoption(combination: ResourceCombination, layout: TmpfsLayout, record: unknown): ResourceAdoptionResult {
  const structural: ResourceAdoptionRule[] = [];
  if (record === undefined || record === null) structural.push('adoption_record_missing');
  else if (!isPlainDataRecord(record)) structural.push('adoption_record_malformed');
  if (checkResourceInvariant(combination, layout).status !== 'CONSISTENT') structural.push('invariant_not_satisfied');
  if (isPlainDataRecord(record)) {
    const keys = Object.keys(record);
    if (keys.length !== ADOPTION_RECORD_FIELDS.length || !keys.every((k) => ADOPTION_RECORD_FIELDS.includes(k))) structural.unshift('adoption_record_malformed');
    if (typeof record.humanGateDecisionId !== 'string' || !IDENTIFIER.test(record.humanGateDecisionId)) structural.push('human_gate_decision_missing');
    if (!sameCombination(record.combination, combination) || record.tmpfsLayout !== layout) structural.push('combination_mismatch');
    if (!claimsMeasuredPass(record.acc16)) structural.push('acc16_not_passed_measured');
    if (!claimsMeasuredPass(record.acc17)) structural.push('acc17_not_passed_measured');
  }
  return Object.freeze({
    status: 'NOT_ADOPTED' as const,
    verification: 'NOT_VERIFIED' as const,
    structure: structural.length === 0 ? ('STRUCTURALLY_COMPLETE' as const) : ('STRUCTURALLY_INCOMPLETE' as const),
    rules: Object.freeze([...structural, 'evidence_authenticity_not_verified_in_p1a' as const]),
  });
}

// The product default combination. NOT_ESTABLISHED while no combination is adopted; a candidate is
// never returned in its place.
export function productResourceDefault(): ResourceCombination | 'NOT_ESTABLISHED' {
  const adopted = ADOPTED_RESOURCE_DEFAULTS[0];
  return ADOPTED_RESOURCE_DEFAULTS.length === 1 && adopted !== undefined ? adopted : 'NOT_ESTABLISHED';
}
