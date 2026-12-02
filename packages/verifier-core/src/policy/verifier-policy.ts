// Trusted package configuration for S2 (HD-G-02, HD-G-03).
// Expected verifier identity, version and policy come from here, never from VerificationInput.
// ACTIVE_VERIFIER_POLICY contains only fixed policy that affects verification semantics.
// It deliberately excludes implementation authorization, git state and anything from prep-policy.json.
import { MINIMUM_TRIALS } from '../contracts/enums.ts';
import { digestTrustedJson } from '../digest/digest.ts';
import type { DigestString } from '../validation/primitives.ts';

export interface TrustedVerifierIdentity {
  readonly verifierId: string;
  readonly verifierVersion: string;
}

// verifierVersion policy: bump it whenever a change affects verification semantics in a way that
// matters for compatibility (for example a reason mapping). A git commit SHA is not used as the version.
// It matches the version of the @phantom-repro/verifier-core package.
export const TRUSTED_VERIFIER_IDENTITY: TrustedVerifierIdentity = Object.freeze({
  verifierId: 'phantom-repro-verifier-core',
  verifierVersion: '0.5.0',
});

// HD-F-01: the version of the approval binding / stale-check rules applied to ApprovalRecord (S3).
// Independent of verifierVersion and of policyVersion.
export const TRUSTED_APPROVAL_CHECK_VERSION = 'approval-check/v1';

export const ACTIVE_VERIFIER_POLICY = Object.freeze({
  policyId: 'phantom-repro-verifier-policy',
  // '1' -> '2': approvalCheckVersion added (HD-F-01).
  policyVersion: '2',
  // TA-REQ-27 / design.md §5.6: measured PASS is not available.
  measuredPassAvailable: false,
  minimumTrials: MINIMUM_TRIALS,
  evidenceClasses: Object.freeze(['synthetic', 'measured']),
  // Only runner_recorded evidence may decide a result (design.md §2.3).
  decisiveProvenance: Object.freeze(['runner_recorded']),
  // TA-REQ-26: the only independence value this Verifier may output.
  independenceOutput: Object.freeze(['self_run_private']),
  // RuntimeProfile capability flags the gates read (requirements.md §3.2).
  runtimeCapabilityFlags: Object.freeze(['engagementObservation', 'changeApplicationEvidence']),
  approvalCheckVersion: TRUSTED_APPROVAL_CHECK_VERSION,
});

// SHA-256(UTF-8(JCS(ACTIVE_VERIFIER_POLICY))), recomputed from the trusted object.
export function activeVerifierPolicyDigest(): DigestString {
  return digestTrustedJson(ACTIVE_VERIFIER_POLICY);
}
