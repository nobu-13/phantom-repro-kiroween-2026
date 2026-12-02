// HD-0036-A WP-4 (WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY): the inspection of an UNSIGNED Reference Probe
// Authorization v2 payload before a human signs it. Pure: the payload is passed in; nothing is signed, verified,
// registered, consumed or written here, and no key is read or generated. The output is a summary for the human signer:
//   - the SHA-256 of the exact bytes a signature would cover (the v2 domain separator line and the canonical payload;
//     equal to referenceProbeAuthorizationV2SigningBytes of reference-probe-authorization-v2.ts, pinned by a test);
//   - the operation, the purpose and the scope: one trial, one VM, trial index 0, R1 x ctl-plain x trial 1;
//   - the validity window (issuedAt <= notBefore < notAfter, at most 24 hours) against a DECLARED reference time (not
//     a trusted clock): the reference time must lie inside the window;
//   - the nonce as its SHA-256 only (the raw nonce is never in the summary), and whether that digest is in a declared
//     list of consumed nonce digests (a replay is refused here already; the durable registry stays the only consumer);
//   - the key id, the decision id and the audited commit, and digests of the probe run id and the execution VM name;
//   - optionally, expected values of the operator (audited commit, probe run id, VM name): each must be equal.
// READY_FOR_HUMAN_REVIEW is not an authorization and grants nothing (signing NOT_PERFORMED, executionPermission
// NOT_GRANTED). The signature is checked only by the gate, against the trusted key list, which stays empty.
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';

// Equal to reference-probe-authorization-v2.ts REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT and
// MAX_REFERENCE_PROBE_AUTHORIZATION_V2_VALIDITY_MS, reference-probe-binding.ts REFERENCE_PROBE_OPERATION and
// reference-probe-plan.ts REFERENCE_PROBE_PURPOSE (pinned by a test; not imported, this module stays a leaf).
export const INSPECT_AUTHORIZATION_FORMAT = 'phantom-repro/reference-probe-authorization/v2' as const;
export const INSPECT_OPERATION = 'REFERENCE_PROBE_1TRIAL' as const;
export const INSPECT_PURPOSE = 'ENVIRONMENT_PROBE_ONLY' as const;
export const INSPECT_MAX_VALIDITY_MS = 24 * 60 * 60 * 1000;

export interface AuthorizationInspectInput {
  readonly payload: unknown;
  // The key id the human intends to sign with (must equal the payload principal).
  readonly keyId: unknown;
  // A declared reference time (not a trusted clock).
  readonly referenceEpochMs: unknown;
  // Declared digests (sha256:<hex> of the raw nonce) of nonces already consumed.
  readonly consumedNonceDigests?: unknown;
  readonly expected?: { readonly auditedCommitSha?: unknown; readonly probeRunId?: unknown; readonly executionVmName?: unknown };
}
export interface AuthorizationInspectSummary {
  readonly format: string;
  readonly operation: string;
  readonly purpose: string;
  readonly decisionId: string;
  readonly keyId: string;
  readonly auditedCommitSha: string;
  readonly probeRunIdDigest: string;
  readonly executionVmNameDigest: string;
  readonly nonceDigest: string;
  readonly signingBytesDigest: string;
  readonly signingBytesLength: number;
  readonly issuedAtEpochMs: number;
  readonly notBeforeEpochMs: number;
  readonly notAfterEpochMs: number;
  readonly validityMs: number;
  readonly limits: { readonly maxTrials: number; readonly maxVms: number };
  readonly slot: { readonly cell: string; readonly scenarioId: string; readonly trialNumber: number; readonly executionTrialIndex: number };
}
export interface AuthorizationInspection {
  readonly status: 'READY_FOR_HUMAN_REVIEW' | 'REFUSED';
  readonly rules: readonly string[];
  readonly summary: AuthorizationInspectSummary | undefined;
  readonly text: string | undefined;
  readonly signing: 'NOT_PERFORMED';
  readonly executionPermission: 'NOT_GRANTED';
  readonly referenceTime: 'DECLARED_NOT_TRUSTED';
}

const HEX40 = /^[0-9a-f]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const NONCE = /^[0-9a-f]{32}$/;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/;
const DECISION_ID = /^HD-[0-9]{4}(?:-[A-Za-z0-9]{1,16})?$/;
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const VM_NAME = /^prc-[0-9a-f]{16}$/;
const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const sha = (v: string | Uint8Array) => `sha256:${createHash('sha256').update(v).digest('hex')}`;
const rec = (v: unknown): Record<string, unknown> => (isPlainDataRecord(v) ? v : {});

// The bytes a signature over this payload would cover (undefined when the payload is not canonicalizable).
export function inspectSigningBytes(payload: unknown): Uint8Array | undefined {
  const text = canonicalJson(payload);
  return text === undefined ? undefined : new TextEncoder().encode(`${INSPECT_AUTHORIZATION_FORMAT}\n${text}`);
}

export function inspectReferenceProbeAuthorization(input: AuthorizationInspectInput): AuthorizationInspection {
  const rules: string[] = [];
  const done = (summary?: AuthorizationInspectSummary): AuthorizationInspection => {
    const unique = Object.freeze([...new Set(rules)]);
    const ok = unique.length === 0 && summary !== undefined;
    return Object.freeze({
      status: ok ? 'READY_FOR_HUMAN_REVIEW' as const : 'REFUSED' as const, rules: unique, summary: ok ? summary : undefined, text: ok ? summaryText(summary!) : undefined,
      signing: 'NOT_PERFORMED' as const, executionPermission: 'NOT_GRANTED' as const, referenceTime: 'DECLARED_NOT_TRUSTED' as const,
    });
  };
  const p = input?.payload;
  if (!isPlainDataRecord(p)) { rules.push('payload_not_plain_record'); return done(); }
  const bytes = inspectSigningBytes(p);
  if (bytes === undefined) { rules.push('payload_not_canonical'); return done(); }
  // Operation / purpose / format / principal.
  if (p.format !== INSPECT_AUTHORIZATION_FORMAT) rules.push('format_not_reference_probe_v2');
  if (p.operation !== INSPECT_OPERATION) rules.push('operation_not_reference_probe');
  if (p.purpose !== INSPECT_PURPOSE) rules.push('purpose_invalid');
  const keyId = input.keyId;
  if (typeof keyId !== 'string' || !KEY_ID.test(keyId)) rules.push('key_id_invalid');
  const principal = rec(p.principal);
  if (Object.keys(principal).sort().join(',') !== 'keyId,role' || principal.keyId !== keyId || principal.role !== 'human_maintainer') rules.push('principal_key_mismatch');
  if (typeof p.decisionId !== 'string' || !DECISION_ID.test(p.decisionId)) rules.push('decision_id_invalid');
  if (typeof p.auditedCommitSha !== 'string' || !HEX40.test(p.auditedCommitSha)) rules.push('audited_commit_invalid');
  // Scope.
  const limits = rec(p.limits);
  if (limits.maxTrials !== 1 || limits.maxVms !== 1) rules.push('scope_not_one_trial_one_vm');
  const draft = rec(p.draft);
  if (draft.cell !== 'R1' || draft.scenarioId !== 'ctl-plain' || draft.trialNumber !== 1) rules.push('slot_not_r1_ctl_plain_trial_1');
  const execution = rec(p.execution);
  if (execution.executionTrialIndex !== 0) rules.push('trial_index_not_zero');
  if (typeof execution.probeRunId !== 'string' || !RUN_ID.test(execution.probeRunId)) rules.push('probe_run_id_invalid');
  if (typeof execution.executionVmName !== 'string' || !VM_NAME.test(execution.executionVmName)) rules.push('execution_vm_name_invalid');
  // Validity.
  const ia = p.issuedAtEpochMs;
  const nb = p.notBeforeEpochMs;
  const na = p.notAfterEpochMs;
  if (!posInt(ia) || !posInt(nb) || !posInt(na) || na <= nb || ia > nb) rules.push('validity_invalid');
  else {
    if (na - nb > INSPECT_MAX_VALIDITY_MS) rules.push('validity_too_long');
    const ref = input.referenceEpochMs;
    if (!posInt(ref)) rules.push('reference_time_invalid');
    else if (ref < nb) rules.push('not_yet_valid_at_reference_time');
    else if (ref >= na) rules.push('expired_at_reference_time');
  }
  // Nonce (digest only) and replay against the declared consumed digests.
  let nonceDigest: string | undefined;
  if (typeof p.nonce !== 'string' || !NONCE.test(p.nonce)) rules.push('nonce_invalid');
  else nonceDigest = sha(p.nonce);
  const consumed = input.consumedNonceDigests;
  if (consumed !== undefined) {
    if (!Array.isArray(consumed) || !consumed.every((d) => typeof d === 'string' && DIGEST.test(d))) rules.push('consumed_nonce_list_invalid');
    else if (nonceDigest !== undefined && consumed.includes(nonceDigest)) rules.push('nonce_replay_declared_consumed');
  }
  // Expected values of the operator.
  const ex = input.expected;
  if (ex !== undefined) {
    if (ex.auditedCommitSha !== undefined && ex.auditedCommitSha !== p.auditedCommitSha) rules.push('audited_commit_not_expected');
    if (ex.probeRunId !== undefined && ex.probeRunId !== execution.probeRunId) rules.push('probe_run_id_not_expected');
    if (ex.executionVmName !== undefined && ex.executionVmName !== execution.executionVmName) rules.push('execution_vm_name_not_expected');
  }
  if (rules.length > 0) return done();
  return done(Object.freeze({
    format: INSPECT_AUTHORIZATION_FORMAT, operation: INSPECT_OPERATION, purpose: INSPECT_PURPOSE, decisionId: p.decisionId as string, keyId: keyId as string,
    auditedCommitSha: p.auditedCommitSha as string, probeRunIdDigest: sha(execution.probeRunId as string), executionVmNameDigest: sha(execution.executionVmName as string),
    nonceDigest: nonceDigest as string, signingBytesDigest: sha(bytes), signingBytesLength: bytes.length,
    issuedAtEpochMs: ia as number, notBeforeEpochMs: nb as number, notAfterEpochMs: na as number, validityMs: (na as number) - (nb as number),
    limits: Object.freeze({ maxTrials: 1, maxVms: 1 }), slot: Object.freeze({ cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1, executionTrialIndex: 0 }),
  }));
}

function summaryText(s: AuthorizationInspectSummary): string {
  return [
    '# REFERENCE PROBE AUTHORIZATION v2: PRE-SIGNING SUMMARY (nothing is signed or granted by this summary)',
    `operation: ${s.operation}  purpose: ${s.purpose}  scope: 1 trial, 1 VM, R1 x ctl-plain x trial 1, index 0`,
    `decision: ${s.decisionId}  key: ${s.keyId}  audited commit: ${s.auditedCommitSha}`,
    `validity: notBefore ${s.notBeforeEpochMs} notAfter ${s.notAfterEpochMs} (${s.validityMs} ms) issuedAt ${s.issuedAtEpochMs}`,
    `nonce digest: ${s.nonceDigest}`,
    `probe run id digest: ${s.probeRunIdDigest}  execution VM name digest: ${s.executionVmNameDigest}`,
    `signing bytes: ${s.signingBytesLength} bytes, ${s.signingBytesDigest}`,
    '',
  ].join('\n');
}
