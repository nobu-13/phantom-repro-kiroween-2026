// B2 limited OS process lifecycle harness: execution safety gate (TEST ONLY).
// Authorization TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY: the harness is prepared and verified with fake
// primitives and a virtual clock only. The real-OS entry point below is a constant refusal:
//   - OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED is a literal false in reviewed code; nothing assigns it;
//   - the gate takes data only (the parsed policy, the production flags). Environment variables, command-line
//     arguments and configuration files are recorded as IGNORED inputs and never grant anything;
//   - there is no code path in the harness that binds a real operating-system primitive (no import of the OS binding,
//     no real timer): even a policy that names the proposed execution scope is refused (real_os_binding_not_wired);
//   - the decision type has a single value, 'REFUSED'.
// Enabling a real run needs a separate Human Decision, a new reviewed commit that changes this file and the policy
// checker, and the CI trigger described in b2-limited-os-authorization-proposal.md. Nothing here does that.
import { LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, REAL_EXECUTION_ENABLED, TRUSTED_HUMAN_AUTHORIZATION_KEYS, TRUSTED_WALL_CLOCK_AVAILABLE } from '../../src/index.ts';
import { PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED } from '../../src/vm-config-writer.ts';

export const OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED = false as const;
export const HARNESS_PREPARATION_SCOPE = 'TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY';
// The scope a future Human Decision would have to introduce (proposal only: the policy checker does not accept it).
export const PROPOSED_EXECUTION_SCOPE = 'TASK_B_B2_LIMITED_OS_PROCESS_LIFECYCLE_ONLY';
// Items a future execution scope would have to allow explicitly (and not deny). The process-start permission label of
// the policy is checked by the policy checker (tools/prep/check.mjs): test files may not name it (boundary.test.ts).
export const EXECUTION_ITEMS_REQUIRED = Object.freeze([
  'os_process_binding_execution',
  'actual_process_signal_delivery',
  'actual_os_process_lifecycle_testing',
  'os_lifecycle_harness_execution_enablement',
] as const);

export interface ProductionFlags {
  readonly realExecutionEnabled: boolean;
  readonly limaRealTransportAuthorized: boolean;
  readonly productionPrivateLedgerWriteAuthorized: boolean;
  readonly productionVmConfigWriteAuthorized: boolean;
  readonly trustedWallClockAvailable: boolean;
  readonly trustedHumanAuthorizationKeys: number;
}

export const LIVE_PRODUCTION_FLAGS: ProductionFlags = Object.freeze({
  realExecutionEnabled: REAL_EXECUTION_ENABLED,
  limaRealTransportAuthorized: LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED,
  productionPrivateLedgerWriteAuthorized: PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED,
  productionVmConfigWriteAuthorized: PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED,
  trustedWallClockAvailable: TRUSTED_WALL_CLOCK_AVAILABLE,
  trustedHumanAuthorizationKeys: TRUSTED_HUMAN_AUTHORIZATION_KEYS.length,
});

export const HARNESS_GATE_REASONS = Object.freeze([
  'harness_execution_not_authorized_in_code',
  'real_os_binding_not_wired',
  'policy_unreadable',
  'policy_scope_not_execution_scope',
  'policy_execution_item_not_allowed',
  'policy_execution_item_denied',
  'production_flag_enabled',
] as const);
export type HarnessGateReason = (typeof HARNESS_GATE_REASONS)[number];

export interface HarnessGateInput {
  // The parsed prep-policy.json (data only).
  readonly policy: unknown;
  readonly flags?: ProductionFlags;
  // Recorded as ignored. They are accepted as parameters only so that a caller can show they change nothing.
  readonly environment?: unknown;
  readonly argv?: unknown;
  readonly configuration?: unknown;
}

export interface HarnessGateDecision {
  readonly decision: 'REFUSED';
  readonly reasons: readonly HarnessGateReason[];
  readonly ignoredInputs: readonly ('environment' | 'argv' | 'configuration')[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): readonly string[] => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : []);

export function evaluateHarnessGate(input: HarnessGateInput): HarnessGateDecision {
  const reasons = new Set<HarnessGateReason>();
  // Unconditional in this scope.
  if (!OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED) reasons.add('harness_execution_not_authorized_in_code');
  reasons.add('real_os_binding_not_wired');
  const policy = isRecord(input?.policy) ? input.policy : undefined;
  if (policy === undefined) reasons.add('policy_unreadable');
  else {
    if (policy.implementationAuthorizationScope !== PROPOSED_EXECUTION_SCOPE) reasons.add('policy_scope_not_execution_scope');
    const allowed = strings(policy.implementationAllowed);
    const denied = strings(policy.implementationDenied);
    for (const item of EXECUTION_ITEMS_REQUIRED) {
      if (!allowed.includes(item)) reasons.add('policy_execution_item_not_allowed');
      if (denied.includes(item)) reasons.add('policy_execution_item_denied');
    }
  }
  const f = input?.flags ?? LIVE_PRODUCTION_FLAGS;
  if (
    f.realExecutionEnabled !== false ||
    f.limaRealTransportAuthorized !== false ||
    f.productionPrivateLedgerWriteAuthorized !== false ||
    f.productionVmConfigWriteAuthorized !== false ||
    f.trustedWallClockAvailable !== false ||
    f.trustedHumanAuthorizationKeys !== 0
  )
    reasons.add('production_flag_enabled');
  const ignoredInputs = (['environment', 'argv', 'configuration'] as const).filter((k) => input !== null && typeof input === 'object' && k in input);
  return Object.freeze({
    decision: 'REFUSED' as const,
    reasons: Object.freeze(HARNESS_GATE_REASONS.filter((r) => reasons.has(r))),
    ignoredInputs: Object.freeze(ignoredInputs),
  });
}

// The test-only real-OS entry point. Takes no primitive and no timer: it cannot start or signal anything. Always REFUSED.
export function runRealOsLifecycleHarness(input: HarnessGateInput): HarnessGateDecision {
  return evaluateHarnessGate(input);
}
