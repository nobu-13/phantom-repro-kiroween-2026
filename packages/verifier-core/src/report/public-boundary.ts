// Public Verification Summary boundary check (design.md §3.10, §6; TA-ACC-31, TA-ACC-44). Validation only:
// Task A does not generate Public Verification Summaries or ShareManifests.
// Checks the summary schema (forbidden private fields) and that every digest it publishes belongs to an
// artifact the ShareManifest actually shares. Failures are disclosure findings (disclosure_violation); they
// are a sharing-axis concern and never part of the overall verdict (TA-REQ-24).
import type { PublicVerificationSummary, ShareManifest } from '../contracts/artifacts.ts';
import { validatePublicVerificationSummary, validateShareManifest } from '../validation/artifacts.ts';

export interface PublicBoundaryResult {
  readonly ok: boolean;
  readonly reasonCode?: 'disclosure_violation';
  readonly rules: readonly string[];
}

export function checkPublicSummaryBoundary(summary: unknown, shareManifest: unknown): PublicBoundaryResult {
  const rules = new Set<string>();
  const summaryCheck = validatePublicVerificationSummary(summary);
  if (!summaryCheck.ok) for (const issue of summaryCheck.issues) rules.add(issue.rule);
  const manifestCheck = validateShareManifest(shareManifest);
  if (!manifestCheck.ok) rules.add('share_manifest_invalid');
  if (summaryCheck.ok && manifestCheck.ok) {
    const s: PublicVerificationSummary = summaryCheck.value;
    const m: ShareManifest = manifestCheck.value;
    const shared = new Set<string>(m.files.map((f) => f.digest));
    // Only digests of artifacts the ShareManifest actually shares may be published (FQ-06).
    if (s.sharedArtifactDigests.some((entry) => !shared.has(entry.digest))) rules.add('unshared_artifact_digest');
    // The ReproContract digest only when the contract itself is shared.
    if (s.reproContractDigest !== undefined && !shared.has(s.reproContractDigest)) rules.add('repro_contract_not_shared');
    // The manifest refers to this summary.
    if (m.publicVerificationSummaryDigest !== s.digest) rules.add('summary_not_bound_to_manifest');
  }
  const list = Object.freeze([...rules].sort());
  return Object.freeze(list.length === 0 ? { ok: true, rules: list } : { ok: false, reasonCode: 'disclosure_violation' as const, rules: list });
}
