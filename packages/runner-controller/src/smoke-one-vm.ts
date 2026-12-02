// First real-machine check: a 1-VM lifecycle smoke (B2 real execution readiness; plan and code only, NOT executed).
// Not the 94-VM Full Run. The smoke drives the normal Controller with the Lima backend, a one-VM cap and a guest agent
// that does nothing: there is no Guest Agent and no Node.js execution yet (B2-P2), so the runtime check in the guest
// reports NOT_VERIFIED, the trial ends UNIT_PREPARE_FAILED before any target, and the run then deletes and confirms the
// VM. What it can show: limactl compatibility, VM create / start, the Lima configuration and the 12 host checks, the
// write-ahead ledger, deletion and absence confirmation, and the environment / path safety of the commands. Guest
// execution, Node.js in the guest, the execution unit and targets are out of scope (NOT_RUN).
import type { RunReport, TargetProbe, TrialSlot, TrialVmBackend } from './controller.ts';
import { replayLedgerText } from './ledger.ts';
import type { LedgerStore } from './ledger-store.ts';
import { AsyncLimaBackend, LimaBackend, type GuestAgent } from './lima-backend.ts';
import { AsyncRealLimaTransport } from './async-process-transport.ts';
import type { AsyncTrialVmBackend } from './controller-core.ts';
import { isEligibleMeasuredAssessment } from './measured-evidence.ts';
import { vmNameFor } from './lima-command.ts';
import { RealLimaTransport } from './process-transport.ts';
import type { TransportAuthority } from './transport-authority.ts';
import { transportAuthorityOf } from './transport-authority-view.ts';

export const SMOKE_ACCEPTANCE = Object.freeze([
  { id: 'SMOKE-01', item: 'limactl --version is exactly 2.2.1 through the real transport (argv only, fixed environment)' },
  { id: 'SMOKE-02', item: 'one VM is created and started from the rendered B1 configuration' },
  { id: 'SMOKE-03', item: 'the listed instance passes the 12 B1 configuration checks (no mounts / forwards / networks)' },
  { id: 'SMOKE-04', item: 'write-ahead ledger: RESOURCE_INTENT before create, DELETE_REQUESTED before delete, replay verifies' },
  { id: 'SMOKE-05', item: 'the VM is deleted (delete exit 0) and a successful listing confirms its absence; run ends cleaned' },
  { id: 'SMOKE-06', item: 'exactly one VM was ever created (FRESH_VM_PER_TRIAL, parallelism 1, 1-VM cap)' },
  { id: 'SMOKE-07', item: 'every command was accepted by the transport (no COMMAND_REJECTED / contract violation)' },
  { id: 'SMOKE-08', item: 'crash / recovery prerequisites: ledger replayable, recovery decision NONE afterwards' },
  { id: 'SMOKE-09', item: 'guest agent and Node.js execution in the guest (not implemented: always NOT_RUN)' },
] as const);
export type SmokeAcceptanceId = (typeof SMOKE_ACCEPTANCE)[number]['id'];
export type SmokeStatus = 'PASS' | 'FAIL' | 'NOT_RUN' | 'NOT_VERIFIED';

// The plan as it stands in this scope: nothing has been executed.
export function smokePlanStatus(): Readonly<Record<SmokeAcceptanceId, SmokeStatus>> {
  return Object.freeze(Object.fromEntries(SMOKE_ACCEPTANCE.map((a) => [a.id, 'NOT_RUN' as const])) as Record<SmokeAcceptanceId, SmokeStatus>);
}

// The guest side that does not exist yet: it verifies nothing and prepares nothing.
export const NO_GUEST_AGENT: GuestAgent = Object.freeze({
  verifyRuntime: (): 'NOT_VERIFIED' => 'NOT_VERIFIED',
  prepareUnit: (_vm: string, _t: TrialSlot, _p: () => TargetProbe) => 'UNIT_PREPARE_FAILED',
  runTarget: (_vm: string, _t: TrialSlot, _p: () => TargetProbe) => undefined,
});

// Wraps a backend so that at most one VM can ever be created in the run.
export class OneVmCap implements TrialVmBackend {
  readonly #inner: TrialVmBackend;
  #created = 0;
  constructor(inner: TrialVmBackend) {
    this.#inner = inner;
  }
  createTrialVm(resourceId: string, trial: TrialSlot): 'CREATED' | 'FAILED' {
    if (this.#created >= 1) return 'FAILED';
    this.#created += 1;
    return this.#inner.createTrialVm(resourceId, trial);
  }
  prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#inner.prepareTrialUnit(resourceId, trial, probe);
  }
  runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#inner.runTarget(resourceId, trial, probe);
  }
  deleteTrialVm(resourceId: string) {
    return this.#inner.deleteTrialVm(resourceId);
  }
}

// Asynchronous one-VM cap (same rule as OneVmCap).
export class AsyncOneVmCap implements AsyncTrialVmBackend {
  readonly #inner: AsyncTrialVmBackend;
  #created = 0;
  constructor(inner: AsyncTrialVmBackend) {
    this.#inner = inner;
  }
  async createTrialVm(resourceId: string, trial: TrialSlot): Promise<'CREATED' | 'FAILED'> {
    if (this.#created >= 1) return 'FAILED';
    this.#created += 1;
    return this.#inner.createTrialVm(resourceId, trial);
  }
  prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#inner.prepareTrialUnit(resourceId, trial, probe);
  }
  runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#inner.runTarget(resourceId, trial, probe);
  }
  deleteTrialVm(resourceId: string) {
    return this.#inner.deleteTrialVm(resourceId);
  }
}

// --- Evidence (B2 pre-smoke hardening) ------------------------------------------------------------------
// The evidence class is derived, never declared by the caller. observeSmokeRun reads the facts itself (transport
// classifications, backend preflight and diagnostics, the ledger) and derives the class from the transport authority
// recorded by transport-authority.ts:
//   REAL_GATED                          -> measured (cannot exist in this scope)
//   TEST_DOUBLE / REAL_WITH_TEST_ADAPTER -> 'synthetic'
//   anything else                       -> 'unverified' (every item NOT_VERIFIED)
// Only observations issued by observeSmokeRun are evaluated; a copied, edited or hand-made observation is NOT_VERIFIED.
// A synthetic PASS is not real-machine evidence: smokePlanStatus (the real smoke) stays NOT_RUN.
export type SmokeEvidenceClass = 'synthetic' | 'measured' | 'unverified';

export interface SmokeObservation {
  readonly evidenceClass: SmokeEvidenceClass;
  readonly report: RunReport;
  readonly ledgerText: string;
  readonly preflightPassed: boolean;
  readonly backendDiagnostics: readonly string[];
  readonly transportReasons: readonly string[];
  readonly createdVmNames: readonly string[];
}

export interface SmokeEvaluation {
  readonly evidenceClass: SmokeEvidenceClass;
  readonly results: Readonly<Record<SmokeAcceptanceId, SmokeStatus>>;
}

const ISSUED_OBSERVATIONS = new WeakSet<object>();

// B2 async boundary hardening: REAL_GATED alone is not enough. Measured requires an issued ELIGIBLE assessment
// (measured-evidence.ts: authorization, identity, runtime, production capabilities, approved adapter, lifecycle
// records, command results, durable ledger, VM lifecycle, cleanup, binding). Without it a gated transport is unverified.
// Stage 2B WP6-1a (HDR-30 V-P): the decision as a pure function of the authority VALUE (no object is marked), so the
// REAL_GATED branch stays testable now that no REAL_GATED object can be forged.
export function smokeEvidenceClassFor(authority: TransportAuthority | undefined, measured: unknown): SmokeEvidenceClass {
  if (authority === 'REAL_GATED') return isEligibleMeasuredAssessment(measured) ? 'measured' : 'unverified';
  if (authority === 'TEST_DOUBLE' || authority === 'REAL_WITH_TEST_ADAPTER') return 'synthetic';
  return 'unverified';
}

function evidenceClassOf(transport: unknown, measured: unknown): SmokeEvidenceClass {
  return smokeEvidenceClassFor(transportAuthorityOf(transport), measured);
}

export function observeSmokeRun(source: { readonly transport: unknown; readonly backend: unknown; readonly store: LedgerStore; readonly report: RunReport; readonly measured?: unknown }): SmokeObservation {
  const backend = source.backend instanceof LimaBackend || source.backend instanceof AsyncLimaBackend ? source.backend : undefined;
  // A backend that is not the Lima backend gives no trustworthy facts.
  const evidenceClass = backend === undefined ? 'unverified' : evidenceClassOf(source.transport, source.measured);
  const ledgerText = source.store.read();
  const replay = replayLedgerText(ledgerText);
  const created = replay.ok ? replay.view.records.filter((r) => r.kind === 'RESOURCE_CREATED').map((r) => vmNameFor(String(r.data.resourceId))) : [];
  const preflight = backend?.lastPreflight;
  const observation: SmokeObservation = Object.freeze({
    evidenceClass,
    report: source.report,
    ledgerText,
    preflightPassed: preflight?.status === 'PASS' && preflight.mode === 'RUN',
    backendDiagnostics: Object.freeze([...(backend?.diagnostics ?? [])]),
    transportReasons: Object.freeze(
      source.transport instanceof RealLimaTransport || source.transport instanceof AsyncRealLimaTransport ? source.transport.classifications.map((c) => c.reason) : [],
    ),
    createdVmNames: Object.freeze(created),
  });
  ISSUED_OBSERVATIONS.add(observation);
  return observation;
}

const notVerified = (): SmokeEvaluation =>
  Object.freeze({
    evidenceClass: 'unverified' as const,
    results: Object.freeze(Object.fromEntries(SMOKE_ACCEPTANCE.map((a) => [a.id, a.id === 'SMOKE-09' ? ('NOT_RUN' as const) : ('NOT_VERIFIED' as const)])) as Record<SmokeAcceptanceId, SmokeStatus>),
  });

// Evaluates an issued observation. Missing facts are FAIL, never PASS; SMOKE-09 is always NOT_RUN; an observation that
// was not issued by observeSmokeRun, or whose evidence class is unverified, is NOT_VERIFIED.
export function evaluateSmoke(input: unknown): SmokeEvaluation {
  if (typeof input !== 'object' || input === null || !ISSUED_OBSERVATIONS.has(input)) return notVerified();
  const f = input as SmokeObservation;
  if (f.evidenceClass === 'unverified') return notVerified();
  const replay = replayLedgerText(f.ledgerText);
  const ok = (b: boolean): SmokeStatus => (b ? 'PASS' : 'FAIL');
  const records = replay.ok ? replay.view.records : [];
  const idx = (kind: string) => records.findIndex((r) => r.kind === kind);
  const ended = f.report.result === 'RUN_ENDED' ? f.report : undefined;
  const results: Record<SmokeAcceptanceId, SmokeStatus> = {
    'SMOKE-01': ok(f.preflightPassed),
    'SMOKE-02': ok(idx('RESOURCE_CREATED') >= 0 && !f.backendDiagnostics.some((d) => d.startsWith('start_'))),
    // The configuration passed when the unit failed only at the (absent) guest runtime check.
    'SMOKE-03': ok(f.backendDiagnostics.includes('guest_runtime_not_verified') && !f.backendDiagnostics.some((d) => d.startsWith('config_'))),
    'SMOKE-04': ok(replay.ok && idx('RESOURCE_INTENT') >= 0 && idx('RESOURCE_INTENT') < idx('RESOURCE_CREATED') && idx('DELETE_REQUESTED') >= 0 && idx('DELETE_REQUESTED') < idx('DELETE_VERIFIED')),
    'SMOKE-05': ok(ended !== undefined && ended.finalState === 'cleaned' && idx('DELETE_VERIFIED') >= 0),
    'SMOKE-06': ok(f.createdVmNames.length === 1 && replay.ok && replay.view.resources.length === 1),
    'SMOKE-07': ok(f.transportReasons.length > 0 && f.transportReasons.every((r) => r === 'EXITED_ZERO' || r === 'EXITED_NONZERO')),
    'SMOKE-08': ok(replay.ok && replay.tailPartialBytes === 0 && replay.view.state === 'cleaned' && replay.view.outstanding.length === 0 && ended?.ledgerDigest === replay.view.lastDigest),
    'SMOKE-09': 'NOT_RUN',
  };
  return Object.freeze({ evidenceClass: f.evidenceClass, results: Object.freeze(results) });
}
