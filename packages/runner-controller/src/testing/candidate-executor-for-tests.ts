// Test-only factory for the Candidate executor (Stage 2A WP2). Not exported by the package entry and not imported by any
// product module. It constructs CandidateGuestAgent only when the run identities pass checkExecutorInput AND a
// CANDIDATE_RUN authorization verifies against caller-supplied test anchors and a caller-supplied time, bound to this
// handoff and these limits, with an unused nonce. The verification still says executionPermission NOT_GRANTED: the
// executor then only talks to the injected fake transports of the test.
import { CandidateGuestAgent, checkExecutorInput, type CandidateExecutorInput, type CreateExecutorResult, type StagingWriter, type TransferTransport } from '../candidate-executor.ts';
import { verifyCandidateAuthorizationCore, type CandidateAuthorizationContext } from '../candidate-run-authorization.ts';
import type { AuthorizedLimits } from '../candidate-run-orchestrator.ts';

export interface TestAuthorization {
  readonly envelope: unknown;
  readonly anchors: CandidateAuthorizationContext['anchors'];
  readonly nowEpochMs: number;
  // Nonces already used; the factory adds the accepted nonce (a replayed authorization is refused).
  readonly consumedNonces: Set<string>;
  readonly limits: AuthorizedLimits;
}

// `syntheticRuntimeArchiveSha256` stands in for the pin's archive digest: tests never have the real archive.
export function createCandidateGuestAgentForTests(input: CandidateExecutorInput, auth: TestAuthorization, transport: TransferTransport, staging: StagingWriter,
  syntheticRuntimeArchiveSha256: string): CreateExecutorResult {
  const rules: string[] = [...checkExecutorInput(input, syntheticRuntimeArchiveSha256)];
  const h = input.handoff;
  const v = verifyCandidateAuthorizationCore(auth.envelope, {
    operation: 'CANDIDATE_RUN', anchors: auth.anchors, nowEpochMs: auth.nowEpochMs, consumedNonces: auth.consumedNonces,
    expected: { integrityManifestDigest: h.integrityManifestDigest, candidateManifestDigest: h.manifestDigest, candidateDigest: h.candidateDigest, admissionRecordDigest: h.admissionRecordDigest,
      referenceAppSnapshotDigest: h.referenceApp.snapshotDigest, generationRequestDigest: h.generationRequestDigest, limits: auth.limits },
  });
  if (v.status === 'REFUSED') rules.push(...v.rules);
  if (input.plan.trials.length > auth.limits.maxTrials || input.plan.trials.length > auth.limits.maxVms) rules.push('plan_exceeds_authorized_limits');
  for (const t of input.plan.trials) {
    const l = t.agentRequest.limits;
    if (l.trialWallMs !== auth.limits.trialWallMs || l.graceMs !== auth.limits.graceMs || l.stdoutBytes !== auth.limits.stdoutBytes || l.stderrBytes !== auth.limits.stderrBytes ||
      l.memoryMiB !== auth.limits.memoryMiB || l.pids !== auth.limits.pids || l.diskMiB !== auth.limits.diskMiB || l.cpuPercent !== auth.limits.cpuPercent) { rules.push('trial_limits_not_authorized'); break; }
  }
  if (rules.length > 0 || v.status !== 'SIGNATURE_AND_BINDING_VALID') return Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });
  auth.consumedNonces.add(v.nonce);
  return Object.freeze({ ok: true as const, agent: new CandidateGuestAgent(input, transport, staging) });
}
