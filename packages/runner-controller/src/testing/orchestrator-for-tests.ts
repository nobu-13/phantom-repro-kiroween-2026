// TEST-ONLY orchestrator capabilities (B2 pre-smoke hardening). Not exported from the package entry point; no
// production module imports src/testing/. Drives executeOneVmSmokeCore with:
//   - throw-away Ed25519 test anchors and a synthetic "trusted" clock (verifyHumanAuthorizationCore: TEST_ANCHOR
//     results only, never accepted by the production gate; not proof that any human authorized anything);
//   - the gate core with execution enabled, accepting only TEST_ANCHOR verifications and a synthetic runtime pin;
//   - the real transport logic over a registered FAKE process adapter (nothing is started);
//   - the test Controller entry (synthetic pin).
// Everything it produces is synthetic: the binding is 'synthetic' and the smoke evaluation's evidence class is
// 'synthetic'.
import { snapshotExecutionContext, type SnapshotResult } from '../code-integrity.ts';
import { evaluateExecutionGateCore } from '../execution-gate.ts';
import { executeOneVmSmokeCore, type OrchestratorCapabilities, type SmokeExecutionReport, type SmokeRequest } from '../execution-orchestrator.ts';
import { isTestVerifiedAuthorization, verifyHumanAuthorizationCore, type TrustAnchor } from '../human-authorization.ts';
import type { GuestAgent } from '../lima-backend.ts';
import { PrivateRunRegistry } from '../run-registry.ts';
import { issuedVerificationMatchesPinForTests } from '../runtime-pin.ts';
import { NO_GUEST_AGENT } from '../smoke-one-vm.ts';
import { startRunForTests } from './controller-for-tests.ts';
import { realTransportWithFakeAdapterForTests } from './transports-for-tests.ts';

export interface TestOrchestratorOptions {
  readonly trustAnchors: readonly TrustAnchor[];
  readonly trustedNowEpochMs: number | undefined;
  readonly revokedDecisionIds?: readonly string[];
  readonly revokedKeyIds?: readonly string[];
  readonly syntheticPin: unknown;
  readonly guest?: GuestAgent;
  // Replaces the context snapshot (to simulate a change between checks). Default: the real read-only snapshot.
  readonly snapshot?: (repositoryRoot: string) => SnapshotResult;
}

export function testOrchestratorCapabilities(o: TestOrchestratorOptions): OrchestratorCapabilities {
  return {
    snapshot: o.snapshot ?? snapshotExecutionContext,
    verifyAuthorization: (envelope, expected, consumedNonces) =>
      verifyHumanAuthorizationCore(envelope, {
        trustAnchors: o.trustAnchors,
        trustedNowEpochMs: o.trustedNowEpochMs,
        revokedDecisionIds: o.revokedDecisionIds ?? [],
        revokedKeyIds: o.revokedKeyIds ?? [],
        consumedNonces,
        expected,
      }),
    openRegistry: (options) => PrivateRunRegistry.open(options),
    gate: (input) =>
      evaluateExecutionGateCore(input, {
        executionEnabled: true,
        authorizationAccepted: isTestVerifiedAuthorization,
        runtimeGate: (verification, profile) => issuedVerificationMatchesPinForTests(verification, profile, o.syntheticPin),
      }),
    createTransport: (adapter, context) => realTransportWithFakeAdapterForTests(adapter, context),
    startRun: (input, env) => startRunForTests(input, { ...env, syntheticPin: o.syntheticPin }),
    guest: o.guest ?? NO_GUEST_AGENT,
  };
}

export function executeOneVmSmokeForTests(request: SmokeRequest, options: TestOrchestratorOptions): SmokeExecutionReport {
  return executeOneVmSmokeCore(request, testOrchestratorCapabilities(options));
}
