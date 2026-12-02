// TEST-ONLY wiring of one Reference Probe run (HD-0031 WP-C C5 + C6). Not exported from the package entry point; no
// production module imports src/testing/ (checked statically). It issues a TEST gate context (test trust anchors and a
// declared synthetic runtime pin), TEST orchestrator capabilities over a registered FAKE process adapter, and a TEST
// Controller entry that consumes only a TEST permit. A run through it is synthetic: its gate decision says
// SYNTHETIC_TEST_PIN, its permit is TEST, its transport is REAL_WITH_TEST_ADAPTER, and nothing of it is production
// evidence or a production result.
import { runProbeControllerAsync, type AsyncRunEnvironment, type MonotonicClock, type RunInput, type RunReport } from '../controller-core.ts';
import type { AsyncProcessAdapter, ExecutionTimer } from '../async-process-supervisor.ts';
import { AsyncRealLimaTransport } from '../async-process-transport.ts';
import type { AsyncCancellation, ConfigWriter } from '../lima-backend.ts';
import type { HostChecks } from '../lima-host-checks.ts';
import type { LimaCommandContext } from '../lima-command.ts';
import { REFERENCE_PROBE_TRIAL_SLOT, isAdmittedReferenceProbe } from '../reference-probe-admission.ts';
import { issueTestReferenceProbeGateCapabilities, type ReferenceProbeGateCapabilities } from '../reference-probe-gate.ts';
import {
  issueTestReferenceProbeOrchestratorCapabilities,
  runReferenceProbeCore,
  type ReferenceProbeRunReport,
  type ReferenceProbeRunRequest,
} from '../reference-probe-orchestrator.ts';
import { createReferenceProbeGuestWithSyntheticRuntimeArchive } from '../reference-probe-guest.ts';
import { consumeReferenceProbeRunPermit, referenceProbePermitFacts } from '../reference-probe-permit.ts';
import { issueSteppedGuestForTests } from './stepped-guest-for-tests.ts';
import { issueTransferScopeForTests } from './transfer-scope-for-tests.ts';
import type { PrivateRunRegistry } from '../run-registry.ts';
import { issuedVerificationMatchesPinForTests } from '../runtime-pin.ts';
import { recordTestProcessAdapter } from '../transport-authority.ts';

export interface ReferenceProbeTestContext {
  readonly anchors: ReferenceProbeGateCapabilities['anchors'];
  readonly syntheticRuntimeArchiveSha256: string;
  readonly syntheticRuntimePin: unknown;
  readonly openRegistry: (o: { readonly root: string; readonly repositoryRoot: string }) => PrivateRunRegistry;
  readonly readClock: () => unknown;
  readonly monotonicClock: MonotonicClock;
  readonly cancellation: AsyncCancellation;
  // HD-0032: the run watchdog's timer (the VirtualWorld of the test).
  readonly timer: ExecutionTimer;
  readonly adapter: AsyncProcessAdapter;
  readonly configWriter: ConfigWriter;
  readonly hostChecks: HostChecks;
  readonly checkpoint?: (point: string) => void;
}

// The TEST Controller entry: a TEST permit for exactly these objects, the issued admission it names, the one slot.
function startProbeRunForTests(syntheticPin: unknown) {
  return (input: RunInput, env: AsyncRunEnvironment & { readonly permit: object; readonly admission: object }): Promise<RunReport> => {
    const facts = referenceProbePermitFacts(env.permit);
    const admission = env.admission;
    if (facts === undefined || facts.origin !== 'TEST' || !isAdmittedReferenceProbe(admission) || admission.probeAdmissionDigest !== facts.probeAdmissionDigest)
      return Promise.resolve(Object.freeze({ result: 'RUN_START_REFUSED' as const, rule: 'probe_run_permit_required' }));
    const rule = consumeReferenceProbeRunPermit(env.permit, 'TEST', { runId: input.runId, store: env.store, backend: env.backend, clock: env.clock, cancellation: env.cancellation });
    if (rule !== undefined) return Promise.resolve(Object.freeze({ result: 'RUN_START_REFUSED' as const, rule }));
    return runProbeControllerAsync(input, { store: env.store, priorLedgers: env.priorLedgers, backend: env.backend, clock: env.clock, cancellation: env.cancellation },
      (verification, profile) => issuedVerificationMatchesPinForTests(verification, profile, syntheticPin), { admission: admission.result, slots: [REFERENCE_PROBE_TRIAL_SLOT] });
  };
}

export function referenceProbeCapabilitiesForTests(c: ReferenceProbeTestContext) {
  recordTestProcessAdapter(c.adapter);
  return issueTestReferenceProbeOrchestratorCapabilities({
    gate: issueTestReferenceProbeGateCapabilities({ anchors: c.anchors, syntheticRuntimeArchiveSha256: c.syntheticRuntimeArchiveSha256 }),
    openRegistry: c.openRegistry,
    readClock: c.readClock,
    monotonicClock: c.monotonicClock,
    cancellation: c.cancellation,
    timer: c.timer,
    transport: (_permit: object, context: LimaCommandContext) => AsyncRealLimaTransport.withTestAdapter(c.adapter, context),
    issueScope: (input, _permit) => { const r = issueTransferScopeForTests(input); return r.ok ? r : Object.freeze({ ok: false as const, rule: r.rules[0] ?? 'scope_not_issued' }); },
    createGuest: (execution, material, staging) => createReferenceProbeGuestWithSyntheticRuntimeArchive(execution, material, staging),
    issueGuest: (scope, impl, _permit) => issueSteppedGuestForTests(scope, impl),
    configWriter: c.configWriter,
    hostChecks: c.hostChecks,
    startRun: startProbeRunForTests(c.syntheticRuntimePin),
    checkpoint: c.checkpoint ?? (() => undefined),
  });
}

export function runReferenceProbeForTests(request: ReferenceProbeRunRequest, c: ReferenceProbeTestContext): Promise<ReferenceProbeRunReport> {
  return runReferenceProbeCore(request, referenceProbeCapabilitiesForTests(c));
}
