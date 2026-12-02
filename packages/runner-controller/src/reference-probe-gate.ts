// HD-0031 WP-C C5 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): the Reference Probe Gate and the only issuer of
// a Reference Probe run permit.
//   gate     with the run registry locked and no run active: the issued one-trial Admission for exactly this Execution
//            Binding (recomputed from its inputs), a fresh issued Integrity Observation of the real bytes (HEAD, eim-v2, the
//            guest Agent files, the runtime archive bytes), a nonce ledger view built from the registry itself (consumed
//            nonces, registered run ids, the durable clock high-water mark) and Authorization v2 (verifyReferenceProbe-
//            AuthorizationV2Core). PRODUCTION accepts only an issued SIGNATURE_AND_BINDING_VALID result, which needs the
//            runtime archive bytes to match the production pin, and only while REFERENCE_PROBE_OPERATION_ENABLED (false):
//            the production gate never decides in this scope (TRUSTED_REFERENCE_PROBE_KEYS is empty as well).
//            TEST (a synthetic test context issued through src/testing/ only) accepts in addition exactly one remaining
//            rule, runtime_archive_pin_mismatch, when the observed archive bytes hash to the context's declared synthetic
//            pin; its decision says SYNTHETIC_TEST_PIN and can only become a TEST permit.
//   replay   Authorization Digest = sha256(domain separator + canonical payload). The payload schema requires the nonce
//            (validateReferenceProbeAuthorizationV2Payload), so one Authorization Digest always names one nonce, and the
//            registry consumes the nonce durably (beginRun, never reused): a consumed Authorization is refused through its
//            nonce. The registry's consumed run ids are the consumed probe run ids.
//   permit   issueReferenceProbeRunPermit, right after the durable consumption (registry.beginRun with the nonce and a
//            clock reading): the decision is used once; the registry must show exactly this run active with exactly this
//            nonce; Authorization v2 is re-verified with a fresh observation and a fresh clock against a ledger view without
//            this run's own consumption, and must give the same Authorization Digest and the same observed bytes; then the
//            permit is recorded (reference-probe-permit.ts), bound to the run objects and the digests.
// Nothing here starts a process, writes a file or reaches a transport.
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { REFERENCE_PROBE_OPERATION_ENABLED } from './reference-probe-authorization.ts';
import { isAdmittedReferenceProbe, type ReferenceProbeAdmission } from './reference-probe-admission.ts';
import {
  TRUSTED_REFERENCE_PROBE_KEYS,
  isIssuedReferenceProbeAuthorizationV2,
  referenceProbeAuthorizationV2SigningBytes,
  verifyReferenceProbeAuthorizationV2Core,
  type ReferenceProbeAuthorizationV2Verification,
  type ReferenceProbeTrustAnchorV2,
} from './reference-probe-authorization-v2.ts';
import { bindReferenceProbeExecution, type BoundReferenceProbeExecution, type ReferenceProbeExecutionBindingInput } from './reference-probe-execution-binding.ts';
import { observeReferenceProbeIntegrity, type ReferenceProbeIntegrityObservation } from './reference-probe-integrity-observation.ts';
import { recordReferenceProbePermit, type ReferenceProbeExecutionIdentityFacts, type ReferenceProbePermitOrigin } from './reference-probe-permit.ts';
import type { PrivateRunRegistry, RunHandle } from './run-registry.ts';

export interface ReferenceProbeGateCapabilities {
  readonly anchors: readonly ReferenceProbeTrustAnchorV2[];
  readonly syntheticRuntimeArchiveSha256: string | undefined;
}
const PRODUCTION_GATE: ReferenceProbeGateCapabilities = Object.freeze({ anchors: TRUSTED_REFERENCE_PROBE_KEYS, syntheticRuntimeArchiveSha256: undefined });
const TEST_GATES = new WeakSet<object>();

// TEST ONLY (src/testing/reference-probe-orchestrator-for-tests.ts; checked statically).
export function issueTestReferenceProbeGateCapabilities(c: ReferenceProbeGateCapabilities): ReferenceProbeGateCapabilities {
  const caps = Object.freeze({ anchors: Object.freeze([...c.anchors]), syntheticRuntimeArchiveSha256: c.syntheticRuntimeArchiveSha256 });
  if (typeof caps.syntheticRuntimeArchiveSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(caps.syntheticRuntimeArchiveSha256)) throw new Error('synthetic_pin_required');
  TEST_GATES.add(caps);
  return caps;
}
export function productionReferenceProbeGateCapabilities(): ReferenceProbeGateCapabilities {
  return PRODUCTION_GATE;
}
// HD-0032 C6: the production gate's own refusals, decided without any input, registry, file or clock: the orchestrator
// checks them before it touches anything (empty only while the operation is enabled and a trust anchor exists).
export function referenceProbeProductionGateRules(): readonly string[] {
  return Object.freeze([...(REFERENCE_PROBE_OPERATION_ENABLED ? [] : ['operation_not_enabled']), ...(PRODUCTION_GATE.anchors.length === 0 ? ['trust_anchor_absent'] : [])]);
}
function originOf(caps: unknown): ReferenceProbePermitOrigin | undefined {
  if (caps === PRODUCTION_GATE) return 'PRODUCTION';
  return typeof caps === 'object' && caps !== null && TEST_GATES.has(caps) ? 'TEST' : undefined;
}

export interface ReferenceProbeGateInput {
  readonly envelopeBytes: Uint8Array;
  readonly executionInput: ReferenceProbeExecutionBindingInput;
  readonly admission: ReferenceProbeAdmission;
  readonly repositoryRoot: string;
  readonly runtimeArchive: Uint8Array | undefined;
  // An issued host clock reading (host-clock.ts).
  readonly clock: unknown;
  readonly registry: PrivateRunRegistry;
}

export interface ReferenceProbeGateDecision {
  readonly status: 'AUTHORIZED';
  readonly origin: ReferenceProbePermitOrigin;
  readonly runtimeArchive: 'PIN_MATCHED_FROM_OBSERVED_BYTES' | 'SYNTHETIC_TEST_PIN';
  readonly decisionId: string;
  readonly nonce: string;
  readonly authorizationDigest: string;
  readonly executionBindingDigest: string;
  readonly transferPlanDigest: string;
  readonly requestDigest: string;
  readonly probeAdmissionDigest: string;
  readonly executionIdentity: ReferenceProbeExecutionIdentityFacts;
  readonly draftRunId: string;
  readonly notAfterEpochMs: number;
  readonly observed: { readonly headSha: string; readonly integrityManifestDigest: string; readonly guestAgentDigest: string; readonly runtimeArchiveSha256: string };
  readonly executionPermission: 'NOT_GRANTED';
}
export type ReferenceProbeGateResult = ReferenceProbeGateDecision | { readonly status: 'REFUSED'; readonly rules: readonly string[] };

interface DecisionRecord {
  readonly caps: ReferenceProbeGateCapabilities;
  used: boolean;
}
const DECISIONS = new WeakMap<object, DecisionRecord>();
const refuse = (rules: readonly string[]): ReferenceProbeGateResult => Object.freeze({ status: 'REFUSED' as const, rules: Object.freeze([...new Set(rules)]) });

export function isIssuedReferenceProbeGateDecision(v: unknown): v is ReferenceProbeGateDecision {
  return typeof v === 'object' && v !== null && DECISIONS.has(v);
}

function payloadOf(envelopeBytes: Uint8Array): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(envelopeBytes)) as unknown;
    return isPlainDataRecord(v) && isPlainDataRecord(v.payload) ? v.payload : undefined;
  } catch {
    return undefined;
  }
}

interface Checked {
  readonly execution: BoundReferenceProbeExecution;
  readonly observation: ReferenceProbeIntegrityObservation;
  readonly verification: ReferenceProbeAuthorizationV2Verification;
  readonly runtimeArchive: ReferenceProbeGateDecision['runtimeArchive'];
  readonly payload: Record<string, unknown>;
  readonly authorizationDigest: string;
}

// One full check. `exclude` removes this run's own durable consumption from the ledger view (the permit re-check).
function check(input: ReferenceProbeGateInput, caps: ReferenceProbeGateCapabilities, origin: ReferenceProbePermitOrigin, exclude: { readonly nonce: string; readonly runId: string } | undefined): Checked | readonly string[] {
  if (typeof input !== 'object' || input === null || !(input.envelopeBytes instanceof Uint8Array)) return ['gate_input_invalid'];
  const registry = input.registry;
  if (typeof registry?.isHeld !== 'function' || !registry.isHeld()) return ['registry_not_held'];
  const clockState = registry.clockState();
  if (!clockState.initialized) return ['registry_clock_not_initialized'];
  if (!isAdmittedReferenceProbe(input.admission)) return ['probe_not_admitted'];
  const execution = bindReferenceProbeExecution(input.executionInput);
  if (!execution.ok) return ['execution_binding_invalid', ...execution.rules];
  if (execution.executionBindingDigest !== input.admission.executionBindingDigest) return ['admission_not_for_execution'];
  const observed = observeReferenceProbeIntegrity(input.repositoryRoot, input.runtimeArchive);
  if (!observed.ok) return [`integrity_${observed.rule}`];
  const observation = observed.observation;
  const nonces = new Set(registry.consumedNonces());
  const runIds = new Set(registry.runs().map((r) => r.runId));
  if (exclude !== undefined) {
    if (!nonces.delete(exclude.nonce) || !runIds.delete(exclude.runId)) return ['own_consumption_not_found'];
  }
  const verification = verifyReferenceProbeAuthorizationV2Core(input.envelopeBytes, {
    anchors: caps.anchors,
    clock: input.clock,
    // One Authorization Digest names one nonce (see the header): the consumed nonces cover consumed authorizations.
    nonceLedger: { consumedNonces: nonces, consumedAuthorizationDigests: new Set<string>(), consumedProbeRunIds: runIds, clockHighWaterEpochMs: clockState.highWaterEpochMs },
    executionBinding: { record: execution.record, digest: execution.executionBindingDigest, input: input.executionInput },
    observation,
  });
  let runtimeArchive: ReferenceProbeGateDecision['runtimeArchive'];
  if (verification.status === 'SIGNATURE_AND_BINDING_VALID' && isIssuedReferenceProbeAuthorizationV2(verification)) runtimeArchive = 'PIN_MATCHED_FROM_OBSERVED_BYTES';
  else if (origin === 'TEST' && verification.status === 'REFUSED' && verification.rules.length === 1 && verification.rules[0] === 'runtime_archive_pin_mismatch' &&
    observation.runtimeArchive.status === 'OBSERVED' && caps.syntheticRuntimeArchiveSha256 !== undefined && observation.runtimeArchive.sha256 === caps.syntheticRuntimeArchiveSha256)
    runtimeArchive = 'SYNTHETIC_TEST_PIN';
  else return verification.status === 'REFUSED' ? [...verification.rules] : ['authorization_result_not_issued'];
  const payload = payloadOf(input.envelopeBytes);
  const signed = payload === undefined ? undefined : referenceProbeAuthorizationV2SigningBytes(payload);
  if (payload === undefined || signed === undefined) return ['envelope_unreadable'];
  return { execution, observation, verification, runtimeArchive, payload, authorizationDigest: `sha256:${createHash('sha256').update(signed).digest('hex')}` };
}

export function evaluateReferenceProbeGate(input: ReferenceProbeGateInput, caps: unknown): ReferenceProbeGateResult {
  const origin = originOf(caps);
  if (origin === undefined) return refuse(['gate_capabilities_not_issued']);
  const c = caps as ReferenceProbeGateCapabilities;
  if (origin === 'PRODUCTION' && !REFERENCE_PROBE_OPERATION_ENABLED) return refuse(['operation_not_enabled', ...(c.anchors.length === 0 ? ['trust_anchor_absent'] : [])]);
  if (typeof input?.registry?.activeRunId !== 'undefined') return refuse(['registry_run_already_active']);
  const r = check(input, c, origin, undefined);
  if (Array.isArray(r)) return refuse(r as readonly string[]);
  const x = r as Checked;
  const rec = x.execution.record;
  const o = x.observation;
  const decision: ReferenceProbeGateDecision = Object.freeze({
    status: 'AUTHORIZED' as const,
    origin,
    runtimeArchive: x.runtimeArchive,
    decisionId: x.payload.decisionId as string,
    nonce: x.payload.nonce as string,
    authorizationDigest: x.authorizationDigest,
    executionBindingDigest: x.execution.executionBindingDigest,
    transferPlanDigest: rec.transfer.transferPlanDigest,
    requestDigest: rec.request.requestDigest,
    probeAdmissionDigest: input.admission.probeAdmissionDigest,
    executionIdentity: Object.freeze({ ...rec.execution }),
    draftRunId: rec.draft.draftRunId,
    notAfterEpochMs: x.payload.notAfterEpochMs as number,
    observed: Object.freeze({
      headSha: o.headSha, integrityManifestDigest: o.integrityManifestDigest, guestAgentDigest: o.guestAgent.guestAgentDigest,
      runtimeArchiveSha256: o.runtimeArchive.status === 'OBSERVED' ? o.runtimeArchive.sha256 : '',
    }),
    executionPermission: 'NOT_GRANTED' as const,
  });
  DECISIONS.set(decision, { caps: c, used: false });
  return decision;
}

export interface ReferenceProbePermitRequest extends ReferenceProbeGateInput {
  readonly handle: RunHandle;
  readonly objects: { readonly runId: string; readonly store: object; readonly backend: object; readonly clock: object; readonly cancellation: object };
}

// The only issuer of a Reference Probe run permit (reference-probe-permit.ts recordReferenceProbePermit).
export function issueReferenceProbeRunPermit(decision: unknown, request: ReferenceProbePermitRequest): { readonly ok: true; readonly permit: object } | { readonly ok: false; readonly rules: readonly string[] } {
  const no = (rules: readonly string[]) => Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });
  const rec = typeof decision === 'object' && decision !== null ? DECISIONS.get(decision) : undefined;
  if (rec === undefined) return no(['gate_decision_not_issued']);
  if (rec.used) return no(['gate_decision_already_used']);
  rec.used = true;
  const d = decision as ReferenceProbeGateDecision;
  const origin = originOf(rec.caps);
  if (origin !== d.origin) return no(['gate_origin_mismatch']);
  if (origin === 'PRODUCTION' && !REFERENCE_PROBE_OPERATION_ENABLED) return no(['operation_not_enabled']);
  const id = d.executionIdentity;
  const reg = request.registry;
  // The durable consumption: exactly this run active, registered with exactly this nonce, not closed.
  if (typeof reg?.isHeld !== 'function' || !reg.isHeld()) return no(['registry_not_held']);
  if (reg.activeRunId !== id.probeRunId || request.handle?.runId !== id.probeRunId) return no(['run_not_registered_for_permit']);
  const run = reg.runs().find((r) => r.runId === id.probeRunId);
  if (run === undefined || run.nonce !== d.nonce || run.closed !== undefined || !reg.consumedNonces().has(d.nonce)) return no(['nonce_not_durably_consumed']);
  const o = request.objects;
  if (typeof o !== 'object' || o === null || o.runId !== id.probeRunId || o.store !== request.handle.store) return no(['permit_objects_mismatch']);
  if (id.probeRunId === d.draftRunId) return no(['probe_run_id_equals_draft_run_id']);
  // The re-verification right before the permit (fresh observation and clock; this run's own consumption excluded).
  const r = check(request, rec.caps, origin, { nonce: d.nonce, runId: id.probeRunId });
  if (Array.isArray(r)) return no(r as readonly string[]);
  const x = r as Checked;
  const ob = x.observation;
  if (x.authorizationDigest !== d.authorizationDigest || x.payload.nonce !== d.nonce || x.execution.executionBindingDigest !== d.executionBindingDigest ||
    x.execution.record.transfer.transferPlanDigest !== d.transferPlanDigest || canonicalJson(x.execution.record.execution) !== canonicalJson(id) ||
    request.admission.probeAdmissionDigest !== d.probeAdmissionDigest || x.runtimeArchive !== d.runtimeArchive) return no(['decision_changed_before_permit']);
  if (ob.headSha !== d.observed.headSha || ob.integrityManifestDigest !== d.observed.integrityManifestDigest || ob.guestAgent.guestAgentDigest !== d.observed.guestAgentDigest ||
    (ob.runtimeArchive.status === 'OBSERVED' ? ob.runtimeArchive.sha256 : '') !== d.observed.runtimeArchiveSha256) return no(['observed_bytes_changed_before_permit']);
  const permit = recordReferenceProbePermit(origin, {
    runId: o.runId, store: o.store, backend: o.backend, clock: o.clock, cancellation: o.cancellation,
    authorizationDigest: d.authorizationDigest, executionBindingDigest: d.executionBindingDigest, transferPlanDigest: d.transferPlanDigest,
    probeAdmissionDigest: d.probeAdmissionDigest, executionIdentity: id,
  });
  if (permit === undefined) return no(['permit_binding_invalid']);
  return Object.freeze({ ok: true as const, permit });
}
