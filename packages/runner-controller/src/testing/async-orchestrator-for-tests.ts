// TEST-ONLY capabilities for the asynchronous orchestrator (B2 async boundary hardening). Not exported from the package
// entry point; no production module imports src/testing/. Synthetic only:
//   - throw-away Ed25519 test anchors and a synthetic "trusted" clock (TEST_ANCHOR results only);
//   - the gate core with execution enabled, accepting only TEST_ANCHOR verifications and a synthetic runtime pin;
//   - execution capabilities issued as TEST: the async real transport over a registered FAKE adapter, injected host
//     checks / config writer / clock. A TEST set never yields measured evidence.
import { snapshotExecutionContext, readLivePolicy, type SnapshotResult } from '../code-integrity.ts';
import { evaluateExecutionGateCore } from '../execution-gate.ts';
import { executeOneVmSmokeAsyncCore, type AsyncOrchestratorCapabilities, type AsyncSmokeReport, type AsyncSmokeRequest } from '../async-execution-orchestrator.ts';
import type { AsyncProcessAdapter } from '../async-process-supervisor.ts';
import type { MonotonicClock } from '../controller-core.ts';
import { isTestVerifiedAuthorization, verifyHumanAuthorizationCore, type TrustAnchor } from '../human-authorization.ts';
import type { HostChecks } from '../lima-host-checks.ts';
import type { AsyncLimaTransport, ConfigWriter, GuestAgent } from '../lima-backend.ts';
import type { LimaCommandContext } from '../lima-command.ts';
import { PrivateRunRegistry } from '../run-registry.ts';
import { issuedVerificationMatchesPinForTests } from '../runtime-pin.ts';
import { NO_GUEST_AGENT } from '../smoke-one-vm.ts';
import { issueTestExecutionCapabilities, markTestOrchestratorCapabilities, type CapabilityResult } from '../trusted-capabilities.ts';
import { startRunAsyncForTests } from './controller-for-tests.ts';
import { asyncRealTransportWithFakeAdapterForTests } from './async-transports-for-tests.ts';

export interface TestAsyncOrchestratorOptions {
  readonly trustAnchors: readonly TrustAnchor[];
  readonly trustedNowEpochMs: number | undefined;
  readonly syntheticPin: unknown;
  readonly adapter: AsyncProcessAdapter;
  readonly hostChecks: HostChecks;
  readonly configWriter: ConfigWriter;
  readonly clock: MonotonicClock;
  readonly guest?: GuestAgent;
  // Replaces parts of the wiring for adversarial tests.
  readonly snapshot?: (repositoryRoot: string) => SnapshotResult;
  readonly livePolicy?: (repositoryRoot: string) => unknown;
  readonly transport?: (context: LimaCommandContext) => AsyncLimaTransport;
  readonly executionCapabilities?: AsyncOrchestratorCapabilities['executionCapabilities'];
}

export function testAsyncOrchestratorCapabilities(o: TestAsyncOrchestratorOptions): AsyncOrchestratorCapabilities {
  const runtimeGate = (v: unknown, p: unknown) => issuedVerificationMatchesPinForTests(v, p, o.syntheticPin);
  const exec = (_decision: unknown, context: LimaCommandContext): CapabilityResult => ({
    ok: true,
    capabilities: issueTestExecutionCapabilities({
      transport: o.transport?.(context) ?? asyncRealTransportWithFakeAdapterForTests(o.adapter, context),
      hostChecks: o.hostChecks,
      configWriter: o.configWriter,
      clock: o.clock,
    }),
  });
  return markTestOrchestratorCapabilities<AsyncOrchestratorCapabilities>({
    snapshot: o.snapshot ?? snapshotExecutionContext,
    livePolicy: o.livePolicy ?? readLivePolicy,
    verifyAuthorization: (envelope, expected, consumedNonces) =>
      verifyHumanAuthorizationCore(envelope, { trustAnchors: o.trustAnchors, trustedNowEpochMs: o.trustedNowEpochMs, revokedDecisionIds: [], revokedKeyIds: [], consumedNonces, expected }),
    openRegistry: (options) => PrivateRunRegistry.open(options),
    gate: (input) => evaluateExecutionGateCore(input, { executionEnabled: true, authorizationAccepted: isTestVerifiedAuthorization, runtimeGate }),
    runtimeApproved: runtimeGate,
    executionCapabilities: o.executionCapabilities ?? exec,
    startRun: (input, env) => startRunAsyncForTests(input, { ...env, syntheticPin: o.syntheticPin }),
    guest: o.guest ?? NO_GUEST_AGENT,
  });
}

export function executeOneVmSmokeAsyncForTests(request: AsyncSmokeRequest, options: TestAsyncOrchestratorOptions): Promise<AsyncSmokeReport> {
  return executeOneVmSmokeAsyncCore(request, testAsyncOrchestratorCapabilities(options));
}
