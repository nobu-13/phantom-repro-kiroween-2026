// Stage 2B preparation (WP4, H-03): the RUNTIME_VALIDATION_1VM authorization, end to end and fail closed.
//   key       an externally managed Ed25519 key; its public key must be listed in TRUSTED_OPERATION_KEYS with exactly
//             the operations it may authorize. The list is EMPTY (a separate, reviewed change adds a key). A key without
//             RUNTIME_VALIDATION_1VM in its scope, or any key scoped to CANDIDATE_RUN, is refused.
//   clock     a reading issued by the host-clock adapter (host-clock.ts; HP-03-a: the macOS host clock, locally
//             trusted under a documented host / operator assumption, NOT an independent attestation). Its uncertainty is
//             at most 1000 ms; the whole interval must lie inside the validity window (at most 2 hours from the signed
//             issuance time) and must not be earlier than the issuance time (a backward clock). Stage 2B WP1a: the OS
//             source is bound in host-clock-source.ts (HOST_CLOCK_SOURCE_BOUND / TRUSTED_CLOCK_AVAILABLE true); the core
//             still accepts any issued reading (tests), and readiness requires a production reading.
//   binding   eim-v2 integrity, the guest Agent digest, the workload digest, the runtime identity (the pinned Node.js
//             archive, Lima 2.2.1, vz, the approved image), the private data root, and EXACTLY the Stage 2B limits
//             approved under H-02 (no silent increase, no other value).
//   once      a single-use nonce: refused when the durable consumption record already has it; on success the nonce is
//             consumed in the durable record (the private run registry, RUN_REGISTERED {runId, nonce}, fsync'd) BEFORE
//             anything else may happen. A consumption that fails or is not confirmed refuses.
// The result never grants execution: the live Execution Gate does not know this operation and stays REFUSED.
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { verifyCandidateAuthorizationCore, type CandidateAuthorizationRule, type CandidateOperation } from './candidate-run-authorization.ts';
import type { TrustAnchor } from './human-authorization.ts';
import { HOST_CLOCK_SOURCE, HOST_CLOCK_SOURCE_BOUND, HOST_CLOCK_TOLERANCE_MS, isIssuedHostClockReading, type HostClockReading } from './host-clock.ts';
import type { ClockState } from './run-registry.ts';
import { NODE_RUNTIME_PIN } from './runtime-pin.ts';

export const RUNTIME_VALIDATION_OPERATION = 'RUNTIME_VALIDATION_1VM' as const;
export const RUNTIME_VALIDATION_MAX_VALIDITY_MS = 2 * 60 * 60 * 1000;
export const TRUSTED_CLOCK_MAX_UNCERTAINTY_MS = HOST_CLOCK_TOLERANCE_MS;
export const OPERATION_KEY_MAX_VALIDITY_MS = 7 * 24 * 60 * 60 * 1000;

export interface OperationScopedTrustAnchor extends TrustAnchor {
  readonly operations: readonly CandidateOperation[];
}
// Empty until a separately authorized change adds the human's public key (never a private key).
export const TRUSTED_OPERATION_KEYS: readonly OperationScopedTrustAnchor[] = Object.freeze([]);
// Stage 2B WP1a (HD-0001, trusted_wall_clock_enablement / host_clock_adapter_binding): the macOS host clock is bound
// under HP-03-a (local host / operator trust assumption, never an attestation). B2 Smoke's TRUSTED_WALL_CLOCK_AVAILABLE
// (human-authorization.ts) is a different capability and stays false.
export const TRUSTED_CLOCK_AVAILABLE = true as const;

// H-02 (approved for Stage 2B only): exactly these values. A payload with any other value is refused.
export const STAGE_2B_APPROVED_LIMITS = Object.freeze({
  trialWallMs: 5000, graceMs: 1000, memoryMiB: 512, diskMiB: 64, pids: 128, stdoutBytes: 65536, stderrBytes: 65536, cpuPercent: 100,
  maxVms: 1, maxTrials: 1, runBudgetMs: 900000,
});
// The per-trial limits of a Stage 2B request must equal the approved values exactly (no lower or higher value is
// accepted silently; a different value needs a new Human Decision).
export function checkStage2bTrialLimits(limits: unknown): readonly string[] {
  const { maxVms: _v, maxTrials: _t, runBudgetMs: _b, ...trial } = STAGE_2B_APPROVED_LIMITS;
  return canonicalJson(limits) === canonicalJson(trial) ? Object.freeze([]) : Object.freeze(['limits_not_stage2b_approved']);
}
export const STAGE_2B_RUNTIME_IDENTITY = Object.freeze({ nodeVersion: NODE_RUNTIME_PIN.version, nodeArchiveSha256: NODE_RUNTIME_PIN.sha256, limaVersion: '2.2.1', vmType: 'vz', trialModel: 'FRESH_VM_PER_TRIAL' });


// The durable single-use record with the clock high-water mark. PrivateRunRegistry (run-registry.ts) has this shape:
// beginRun with a reading appends ONE line (RUN_REGISTERED_AT) that consumes the nonce and advances the clock together.
export interface NonceConsumptionRecord {
  consumedNonces(): ReadonlySet<string>;
  clockState(): ClockState;
  beginRun(runId: string, nonce: string, clockRecord: HostClockReading): { readonly ok: true } | { readonly ok: false; readonly rules: readonly string[] };
}

export interface RuntimeValidationExpected {
  readonly integrityManifestDigest: string;
  readonly guestAgentDigest: string;
  readonly workloadDigest: string;
  readonly guestImageSha256: string;
  readonly privateDataRoot: string;
  readonly auditedCommitSha: string;
}

export const RUNTIME_VALIDATION_AUTHORIZATION_RULES = Object.freeze([
  'operation_keys_absent', 'key_not_scoped_to_operation', 'key_scope_includes_candidate_run', 'trusted_clock_absent', 'trusted_clock_reading_invalid',
  'trusted_clock_uncertainty_too_large', 'clock_before_issuance', 'validity_window_outside_clock_bounds', 'validity_too_long_for_runtime_validation', 'limits_not_stage2b_approved',
  'runtime_identity_not_pinned', 'expected_binding_invalid', 'clock_not_initialized', 'clock_rollback_detected', 'clock_record_not_advanced', 'key_validity_too_long', 'key_not_valid_over_clock_bounds', 'run_id_invalid', 'consumption_failed', 'consumption_not_confirmed',
] as const);
export type RuntimeValidationRule = (typeof RUNTIME_VALIDATION_AUTHORIZATION_RULES)[number] | CandidateAuthorizationRule;

export type RuntimeValidationAuthorization =
  | { readonly status: 'AUTHORIZED_AND_CONSUMED'; readonly operation: typeof RUNTIME_VALIDATION_OPERATION; readonly decisionId: string; readonly nonce: string; readonly runId: string;
      readonly executionPermission: 'NOT_GRANTED'; readonly liveGate: 'NOT_ENABLED' }
  | { readonly status: 'REFUSED'; readonly rules: readonly RuntimeValidationRule[]; readonly consumed: false };

const refused = (rules: Iterable<RuntimeValidationRule>): RuntimeValidationAuthorization =>
  Object.freeze({ status: 'REFUSED' as const, rules: Object.freeze([...new Set(rules)]), consumed: false as const });
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

// Only a reading issued by HostClockAdapter.read is a clock reading; a look-alike object is refused.
function checkClock(clock: unknown): { readonly epochMs: number; readonly uncertaintyMs: number } | RuntimeValidationRule {
  if (!isIssuedHostClockReading(clock) || clock.source !== HOST_CLOCK_SOURCE || !Number.isSafeInteger(clock.epochMs) || clock.epochMs <= 0 ||
    !Number.isSafeInteger(clock.uncertaintyMs) || clock.uncertaintyMs < 0) return 'trusted_clock_reading_invalid';
  if (clock.uncertaintyMs > TRUSTED_CLOCK_MAX_UNCERTAINTY_MS) return 'trusted_clock_uncertainty_too_large';
  return clock;
}

function expectedValid(e: RuntimeValidationExpected): boolean {
  return isPlainDataRecord(e) && typeof e.integrityManifestDigest === 'string' && /^eim-v2:sha256:[0-9a-f]{64}$/.test(e.integrityManifestDigest) &&
    DIGEST.test(e.guestAgentDigest) && DIGEST.test(e.workloadDigest) && HEX64.test(e.guestImageSha256) && HEX40.test(e.auditedCommitSha) &&
    typeof e.privateDataRoot === 'string' && e.privateDataRoot.startsWith('/');
}

// The core: every check, then the durable consumption. Anchors, clock and record come from the caller (tests use their
// own keys, readings and a test-root registry). Nothing here reads a clock or a key by itself.
export function authorizeRuntimeValidationCore(envelope: unknown, ctx: {
  readonly anchors: readonly OperationScopedTrustAnchor[];
  readonly clock: unknown;
  readonly record: NonceConsumptionRecord;
  readonly runId: string;
  readonly expected: RuntimeValidationExpected;
}): RuntimeValidationAuthorization {
  const rules = new Set<RuntimeValidationRule>();
  if (typeof ctx.runId !== 'string' || !RUN_ID.test(ctx.runId)) rules.add('run_id_invalid');
  if (!expectedValid(ctx.expected)) rules.add('expected_binding_invalid');
  const clock = checkClock(ctx.clock);
  if (typeof clock === 'string') rules.add(clock);
  if (ctx.anchors.length === 0) rules.add('operation_keys_absent');
  if (rules.size > 0 || typeof clock === 'string') return refused(rules);
  const keyId = isPlainDataRecord(envelope) && typeof envelope.keyId === 'string' ? envelope.keyId : undefined;
  const anchor = ctx.anchors.find((a) => a.keyId === keyId);
  if (anchor !== undefined) {
    if (!anchor.operations.includes(RUNTIME_VALIDATION_OPERATION)) rules.add('key_not_scoped_to_operation');
    if (anchor.operations.includes('CANDIDATE_RUN')) rules.add('key_scope_includes_candidate_run');
    if (anchor.validUntilEpochMs - anchor.validFromEpochMs > OPERATION_KEY_MAX_VALIDITY_MS) rules.add('key_validity_too_long');
    if (clock.epochMs - clock.uncertaintyMs < anchor.validFromEpochMs || clock.epochMs + clock.uncertaintyMs >= anchor.validUntilEpochMs) rules.add('key_not_valid_over_clock_bounds');
  }
  // A host clock earlier than the signed issuance time went backwards (or was wrong): refused before anything else.
  const signed = isPlainDataRecord(envelope) && isPlainDataRecord(envelope.payload) ? envelope.payload.issuedAtEpochMs : undefined;
  if (typeof signed === 'number' && clock.epochMs + clock.uncertaintyMs < signed) rules.add('clock_before_issuance');
  let consumed: ReadonlySet<string>;
  let state: ClockState;
  try { consumed = ctx.record.consumedNonces(); state = ctx.record.clockState(); } catch { return refused([...rules, 'consumption_failed']); }
  // Durable rollback check against the high-water mark of earlier runs (cross-run), with the same 1000 ms tolerance.
  if (!state.initialized) return refused([...rules, 'clock_not_initialized']);
  if (clock.epochMs + HOST_CLOCK_TOLERANCE_MS < state.highWaterEpochMs) rules.add('clock_rollback_detected');
  const e = ctx.expected;
  const v = verifyCandidateAuthorizationCore(envelope, {
    operation: RUNTIME_VALIDATION_OPERATION, anchors: ctx.anchors, nowEpochMs: clock.epochMs, consumedNonces: consumed,
    expected: {
      integrityManifestDigest: e.integrityManifestDigest, guestAgentDigest: e.guestAgentDigest, workloadDigest: e.workloadDigest, privateDataRoot: e.privateDataRoot,
      auditedCommitSha: e.auditedCommitSha, registryAnchor: state.anchor, limits: STAGE_2B_APPROVED_LIMITS, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: e.guestImageSha256 },
    },
  });
  if (v.status === 'REFUSED') {
    for (const r of v.rules) rules.add(r);
    // Name the H-02 / H-08 bindings explicitly when the generic binding check refused them.
    const p = isPlainDataRecord(envelope) && isPlainDataRecord(envelope.payload) ? envelope.payload : undefined;
    if (p !== undefined && canonicalJson(p.limits) !== canonicalJson(STAGE_2B_APPROVED_LIMITS)) rules.add('limits_not_stage2b_approved');
    if (p !== undefined && canonicalJson(p.runtime) !== canonicalJson({ ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: e.guestImageSha256 })) rules.add('runtime_identity_not_pinned');
    return refused(rules);
  }
  const p = (envelope as { payload: Record<string, unknown> }).payload;
  const nb = p.notBeforeEpochMs as number;
  const na = p.notAfterEpochMs as number;
  const issuedAt = p.issuedAtEpochMs as number;
  if (na - issuedAt > RUNTIME_VALIDATION_MAX_VALIDITY_MS) rules.add('validity_too_long_for_runtime_validation');
  if (clock.epochMs - clock.uncertaintyMs < nb || clock.epochMs + clock.uncertaintyMs >= na) rules.add('validity_window_outside_clock_bounds');
  if (rules.size > 0) return refused(rules);
  // Durable single use: the nonce is consumed before the authorization is returned. A refused or throwing record, or a
  // record that does not show the nonce afterwards, refuses.
  let r: ReturnType<NonceConsumptionRecord['beginRun']>;
  try { r = ctx.record.beginRun(ctx.runId, v.nonce, ctx.clock as HostClockReading); } catch { return refused(['consumption_failed']); }
  if (!r.ok) return refused(['consumption_failed', ...(r.rules.includes('authorization_replayed') ? (['nonce_replayed'] as const) : []),
    ...(r.rules.includes('clock_rollback_detected') ? (['clock_rollback_detected'] as const) : [])]);
  let after: ReadonlySet<string>;
  let afterClock: ClockState;
  try { after = ctx.record.consumedNonces(); afterClock = ctx.record.clockState(); } catch { return refused(['consumption_not_confirmed']); }
  if (!after.has(v.nonce)) return refused(['consumption_not_confirmed']);
  if (!afterClock.initialized || afterClock.anchor !== state.anchor || afterClock.highWaterEpochMs < Math.max(state.highWaterEpochMs, clock.epochMs)) return refused(['clock_record_not_advanced']);
  const granted = Object.freeze({ status: 'AUTHORIZED_AND_CONSUMED' as const, operation: RUNTIME_VALIDATION_OPERATION, decisionId: v.decisionId, nonce: v.nonce, runId: ctx.runId,
    executionPermission: 'NOT_GRANTED' as const, liveGate: 'NOT_ENABLED' as const });
  ISSUED_GRANTS.add(granted);
  GRANT_BINDINGS.set(granted, Object.freeze({ expected: Object.freeze({ ...e }), anchor: anchor as OperationScopedTrustAnchor, clock: ctx.clock as HostClockReading }));
  return granted;
}

// Ordering contract for the (future) RUNTIME_VALIDATION_1VM entry: a grant exists only AFTER the nonce and the clock
// record were committed durably and read back (above). The entry must claim it before its first VM operation; a grant
// can be claimed exactly once per process, a look-alike object never, so no authorization is reusable once execution
// began. A crash after the durable commit leaves the nonce consumed (never reusable) and the run registered but not
// closed, which the registry audit refuses until a recovery closed it.
const ISSUED_GRANTS = new WeakSet<object>();
const CLAIMED_GRANTS = new WeakSet<object>();
export function claimRuntimeValidationGrant(grant: unknown): { readonly ok: true; readonly runId: string; readonly nonce: string } | { readonly ok: false; readonly rule: 'grant_not_issued' | 'grant_already_claimed' } {
  if (typeof grant !== 'object' || grant === null || !ISSUED_GRANTS.has(grant)) return Object.freeze({ ok: false as const, rule: 'grant_not_issued' as const });
  if (CLAIMED_GRANTS.has(grant)) return Object.freeze({ ok: false as const, rule: 'grant_already_claimed' as const });
  CLAIMED_GRANTS.add(grant);
  const g = grant as { runId: string; nonce: string };
  return Object.freeze({ ok: true as const, runId: g.runId, nonce: g.nonce });
}

// P0-1 (r6 audit): what a grant was verified against, recorded at issuance (the expected bindings the signed payload
// matched, the trust anchor object that verified the signature and the clock reading used). Readiness verifiers read
// these instead of caller-supplied digests or paths. A look-alike grant has no bindings.
export interface RuntimeValidationGrantBindings {
  readonly expected: RuntimeValidationExpected;
  readonly anchor: OperationScopedTrustAnchor;
  readonly clock: HostClockReading;
}
const GRANT_BINDINGS = new WeakMap<object, RuntimeValidationGrantBindings>();
export function runtimeValidationGrantBindings(grant: unknown): RuntimeValidationGrantBindings | undefined {
  return typeof grant === 'object' && grant !== null && ISSUED_GRANTS.has(grant) ? GRANT_BINDINGS.get(grant) : undefined;
}
export function runtimeValidationGrantState(grant: unknown): 'NOT_ISSUED' | 'CLAIMABLE' | 'CLAIMED' {
  if (typeof grant !== 'object' || grant === null || !ISSUED_GRANTS.has(grant)) return 'NOT_ISSUED';
  return CLAIMED_GRANTS.has(grant) ? 'CLAIMED' : 'CLAIMABLE';
}

// The production entry: always REFUSED while no operation key exists and the operation is not enabled (WP6). It never
// touches the record and never reads a clock.
export function authorizeRuntimeValidation(envelope: unknown): RuntimeValidationAuthorization {
  const rules: RuntimeValidationRule[] = [];
  if (!isPlainDataRecord(envelope)) rules.push('envelope_schema_invalid');
  if (TRUSTED_OPERATION_KEYS.length === 0) rules.push('operation_keys_absent');
  if (!TRUSTED_CLOCK_AVAILABLE || !HOST_CLOCK_SOURCE_BOUND) rules.push('trusted_clock_absent');
  rules.push('operation_not_enabled');
  return refused(rules);
}
