// Stage 2A (G-13): the request to run one admitted Candidate against its reference, as a closed data contract.
// Fixed here: the artifacts and their digests, the pinned guest runtime, the contract compatibility with this Runner,
// one bundle per cell (R0, R1, P0, P1), the invocation (H-11) and a CANDIDATE_RUN authorization envelope (H-15) whose
// payload must be well formed and bound to the request's Candidate and integrity digests.
// Still held: the engagement observer (H-13), the trust anchor and the trusted clock, and Stages 2B / 2C.
// candidateRunReadiness never reports ready and never grants execution. Execution itself is a later stage (2B / 2C)
// with its own Policy migration and Human Authorization.
import { validateChangeSet, validateReproContract, validateRuntimeProfile } from '@phantom-repro/verifier-core';
import { checkRunnerContractCompatibility } from './candidate-contract-compat.ts';
import { parseCandidateIntegrityDigest } from './candidate-integrity.ts';
import { buildInvocation } from './candidate-invocation.ts';
import { validateCandidateAuthorizationPayload } from './candidate-run-authorization.ts';
import { canonicalJson } from './canonical-digest.ts';
import { NODE_RUNTIME_PIN } from './runtime-pin.ts';

export const CANDIDATE_RUN_REQUEST_FORMAT = 'phantom-repro/candidate-run-request/v1' as const;
export const BLOCKED_BY_HUMAN_GATE = 'BLOCKED_BY_HUMAN_GATE' as const;
export const CANDIDATE_RUN_HELD_GATES = Object.freeze(['H-13', 'TRUST_ANCHOR', 'TRUSTED_CLOCK', 'STAGE_2B', 'STAGE_2C'] as const);

const KEYS = ['format', 'runId', 'runtimeProfile', 'reproContract', 'changeSet', 'guestRuntime', 'integrityManifestDigest', 'candidate', 'bundles', 'invocation', 'authorization'];
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export type RunRequestValidation = { readonly ok: true } | { readonly ok: false; readonly rules: readonly string[] };

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export function validateCandidateRunRequest(input: unknown): RunRequestValidation {
  const rules: string[] = [];
  if (!isRecord(input)) return Object.freeze({ ok: false as const, rules: Object.freeze(['request_not_object']) });
  for (const k of Object.keys(input)) if (!KEYS.includes(k)) rules.push(`unknown_field:${k}`);
  for (const k of KEYS) if (!Object.hasOwn(input, k)) rules.push(`missing_field:${k}`);
  if (input.format !== CANDIDATE_RUN_REQUEST_FORMAT) rules.push('format_unsupported');
  if (typeof input.runId !== 'string' || !RUN_ID.test(input.runId)) rules.push('run_id_invalid');
  if (!validateRuntimeProfile(input.runtimeProfile).ok) rules.push('runtime_profile_invalid');
  if (!validateReproContract(input.reproContract).ok) rules.push('contract_invalid');
  if (!validateChangeSet(input.changeSet).ok) rules.push('change_set_invalid');
  const compat = checkRunnerContractCompatibility(input.runtimeProfile, input.reproContract);
  if (!compat.ok) rules.push(...compat.rules);
  // Guest runtime: only the approved pin (Node.js 26.13.0 linux-arm64, archive SHA-256). Anything else is unsupported.
  const rt = input.guestRuntime;
  if (!isRecord(rt) || Object.keys(rt).length !== 4 || rt.version !== NODE_RUNTIME_PIN.version || rt.platform !== NODE_RUNTIME_PIN.platform ||
    rt.arch !== NODE_RUNTIME_PIN.arch || rt.archiveSha256 !== NODE_RUNTIME_PIN.sha256) rules.push('unsupported_guest_runtime');
  const integrity = parseCandidateIntegrityDigest(input.integrityManifestDigest);
  if (!integrity.ok) rules.push(integrity.rule);
  const cand = input.candidate;
  const candOk = isRecord(cand) && Object.keys(cand).sort().join(',') === 'candidateDigest,entry,manifestDigest' && typeof cand.manifestDigest === 'string' && DIGEST.test(cand.manifestDigest) &&
    typeof cand.candidateDigest === 'string' && DIGEST.test(cand.candidateDigest) && typeof cand.entry === 'string';
  if (!candOk) rules.push('candidate_identity_invalid');
  const bundles = input.bundles;
  if (!Array.isArray(bundles) || bundles.length !== 4) rules.push('bundles_invalid');
  else {
    const cells = bundles.map((b) => (isRecord(b) ? b.cell : undefined));
    if (JSON.stringify(cells) !== JSON.stringify(['R0', 'R1', 'P0', 'P1'])) rules.push('bundles_invalid');
    for (const b of bundles) if (!isRecord(b) || Object.keys(b).length !== 2 || typeof b.bundleDigest !== 'string' || !DIGEST.test(b.bundleDigest)) rules.push('bundles_invalid');
  }
  // H-11: the invocation is exactly the fixed contract for the Candidate entry.
  const inv = candOk ? buildInvocation(cand.entry as string) : undefined;
  if (inv === undefined || !inv.ok || canonicalJson(input.invocation) !== canonicalJson(inv.invocation)) rules.push('invocation_not_canonical');
  // H-15: a CANDIDATE_RUN envelope, well formed and bound to this request. Not verified here (no trust anchor exists).
  const auth = input.authorization;
  if (!isRecord(auth) || Object.keys(auth).sort().join(',') !== 'format,keyId,payload,signatureBase64' || typeof auth.keyId !== 'string') rules.push('authorization_envelope_invalid');
  else {
    const p = auth.payload;
    const problems = validateCandidateAuthorizationPayload(p, auth.keyId);
    if (problems.length > 0 || !isRecord(p) || p.operation !== 'CANDIDATE_RUN') rules.push(...problems.map((x) => `authorization:${x}`), 'authorization_payload_invalid');
    else if (!candOk || p.candidateManifestDigest !== cand.manifestDigest || p.candidateDigest !== cand.candidateDigest || p.integrityManifestDigest !== input.integrityManifestDigest)
      rules.push('authorization_not_bound_to_request');
  }
  return rules.length === 0 ? Object.freeze({ ok: true as const }) : Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });
}

export interface CandidateRunReadiness {
  readonly ready: false;
  readonly executionPermission: 'NOT_GRANTED';
  readonly requestValid: boolean;
  readonly rules: readonly string[];
  readonly heldBy: readonly string[];
}

export function candidateRunReadiness(input: unknown): CandidateRunReadiness {
  const v = validateCandidateRunRequest(input);
  return Object.freeze({
    ready: false as const,
    executionPermission: 'NOT_GRANTED' as const,
    requestValid: v.ok,
    rules: v.ok ? Object.freeze([]) : v.rules,
    heldBy: CANDIDATE_RUN_HELD_GATES,
  });
}
