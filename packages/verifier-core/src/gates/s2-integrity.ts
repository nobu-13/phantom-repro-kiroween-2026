// S2 Verifier integrity (design.md §2.4, §4.2 S2; HD-G-02, HD-G-03, HD-G-09).
// Compares recorded claims with trusted package configuration. It does not prove the integrity of
// the running binary, the process, the OS, or any cryptographic authenticity.
import type { ReproContract, VerificationReport } from '../contracts/artifacts.ts';
import { AXES } from '../contracts/enums.ts';
import { TRUSTED_VERIFIER_IDENTITY, activeVerifierPolicyDigest } from '../policy/verifier-policy.ts';
import { validateVerificationReport } from '../validation/artifacts.ts';
import { FindingCollector } from './common.ts';
import type { GateResult, VerificationInput } from './types.ts';

export const S2_LIMITATIONS = Object.freeze([
  'S2 compares recorded verifier identity, version and policy digest with trusted package configuration.',
  'It does not prove the integrity of the running binary, the process or the OS, nor cryptographic authenticity.',
]);

export function runS2(input: VerificationInput, collector: FindingCollector): GateResult {
  const claim = input.verifierContext;
  const cells = [...collector.requiredCells];
  const mismatch = (locator: string, rule: string): void =>
    collector.add({ reasonCode: 'verifier_integrity_failure', cells, references: [{ source: 'verifierContext', locator, rule }] });
  if (claim.verifierId !== TRUSTED_VERIFIER_IDENTITY.verifierId) mismatch('/verifierId', 'verifier_id_mismatch');
  if (claim.verifierVersion !== TRUSTED_VERIFIER_IDENTITY.verifierVersion) mismatch('/verifierVersion', 'verifier_version_mismatch');
  if (claim.policyDigest !== activeVerifierPolicyDigest()) mismatch('/policyDigest', 'policy_digest_mismatch');
  return collector.result(S2_LIMITATIONS);
}

// HD-G-09: structural / internal consistency of a given VerificationReport. Stage 1 never generates
// reports. Passing this check does not mean the report's content is true.
export function checkReportSelfConsistency(report: unknown, contract: ReproContract, collector: FindingCollector): GateResult {
  const cells = [...collector.requiredCells];
  const fail = (locator: string, rule: string): void =>
    collector.add({ reasonCode: 'verifier_integrity_failure', cells, references: [{ source: 'verificationReport', locator, rule }] });
  const validation = validateVerificationReport(report);
  if (!validation.ok) {
    for (const issue of validation.issues) fail(issue.path === '' ? '/' : issue.path, issue.rule);
    return collector.result([...S2_LIMITATIONS, 'Report consistency is structural only; content truth is not established.']);
  }
  const value: VerificationReport = validation.value;
  const required = new Set<string>(contract.mode.requiredAxes);
  const notApplicable = new Set<string>(contract.mode.notApplicableAxes.map((entry) => entry.axis));
  const byAxis = new Map(value.axes.map((entry, index) => [entry.axis, { entry, index }] as const));
  for (const axis of AXES) {
    const found = byAxis.get(axis);
    // TA-ACC-48: every axis A1–A4 appears exactly once (duplicates are rejected by the schema validator).
    if (found === undefined) fail('/axes', 'axis_missing');
    if (required.has(axis) && found === undefined) fail('/axes', 'required_axis_missing');
    if (found === undefined) continue;
    const at = `/axes/${found.index}`;
    if (notApplicable.has(axis) && found.entry.verdict !== 'NOT_APPLICABLE') fail(at, 'not_applicable_axis_reported_otherwise');
    if (required.has(axis) && found.entry.verdict === 'NOT_APPLICABLE') fail(at, 'undeclared_not_applicable');
    if (found.entry.verdict === 'PASS') {
      if (found.entry.evidenceRefs.length === 0) fail(at, 'pass_without_evidence_reference');
      if (found.entry.reasonCode !== undefined) fail(at, 'pass_with_reason_code');
    }
  }
  // TA-ACC-48: the overall verdict must follow from the reported axes (design.md §4.4): any FAIL → FAIL,
  // else any UNVERIFIED → UNVERIFIED, else PASS. NOT_APPLICABLE axes are excluded; an overall
  // NOT_APPLICABLE never holds. This re-derivation uses the report's own axes only.
  const counted = value.axes.filter((entry) => entry.verdict !== 'NOT_APPLICABLE');
  const recomputed = counted.some((entry) => entry.verdict === 'FAIL')
    ? 'FAIL'
    : counted.some((entry) => entry.verdict === 'UNVERIFIED')
      ? 'UNVERIFIED'
      : counted.length > 0
        ? 'PASS'
        : undefined;
  if (recomputed === undefined || value.overallVerdict !== recomputed) fail('/overallVerdict', 'overall_verdict_mismatch');
  if (value.verifier.verifierId !== TRUSTED_VERIFIER_IDENTITY.verifierId) fail('/verifier/verifierId', 'verifier_id_mismatch');
  if (value.verifier.verifierVersion !== TRUSTED_VERIFIER_IDENTITY.verifierVersion)
    fail('/verifier/verifierVersion', 'verifier_version_mismatch');
  if (value.verifier.policyDigest !== activeVerifierPolicyDigest()) fail('/verifier/policyDigest', 'policy_digest_mismatch');
  return collector.result([...S2_LIMITATIONS, 'Report consistency is structural only; content truth is not established.']);
}
