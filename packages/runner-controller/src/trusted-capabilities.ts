// Trusted execution capabilities (B2 async boundary hardening; code only).
// The production execution path no longer accepts implementations from its caller. The process adapter, host checks,
// VM configuration writer and monotonic clock are built here, internally, from the production decision. A caller of
// the production entry passes data only (paths, policies, the signed authorization, an optional cancellation that can
// only stop a run).
//
// Capability sets are issued objects (WeakSet): PRODUCTION only by productionExecutionCapabilities, TEST only by
// issueTestExecutionCapabilities (called by src/testing/ only; checked statically). The orchestrator refuses a set that
// was not issued, and a set whose origin differs from its own orchestrator capabilities, so a test capability can never
// be taken for a production one.
// Stage 2B WP6-1a: execution capability sets and orchestrator capability objects are recorded SEPARATELY.
//   EXECUTION_ORIGIN    execution capability sets only (capabilityOrigin reads only this). Nothing writes PRODUCTION
//                       into it in this scope (productionExecutionCapabilities always refuses).
//   TEST_ORCHESTRATORS  test orchestrator capability objects only (markTestOrchestratorCapabilities, src/testing/).
// The production orchestrator capabilities are not marked at all: the orchestrator recognises its own module-private
// frozen PRODUCTION_CAPABILITIES object by identity (async-execution-orchestrator.ts). No function can mark an
// arbitrary object as PRODUCTION, and an orchestrator object is never an execution capability set (and vice versa).
//
// In this scope productionExecutionCapabilities ALWAYS refuses: there is no operating-system process binding
// (os_process_binding_implementation is denied), no execution timer and no monotonic clock source (src may not use
// timers or process clocks), and no VM configuration writer for the private configuration directory.
//
// Threat model limit: these checks hold against wrong wiring and against callers that use the public API. They are not
// an isolation boundary. Code running in the same JavaScript process can patch built-ins, prototypes or this module
// (for example through a loader or by editing src before start; the v2 integrity manifest detects the latter).
// Private fields, WeakSets and unexported modules are not operating-system isolation.
import type { MonotonicClock } from './controller-core.ts';
import { isExecutionDecisionAuthorized } from './execution-gate.ts';
import type { HostChecks } from './lima-host-checks.ts';
import type { AsyncLimaTransport, ConfigWriter } from './lima-backend.ts';
import type { LimaCommandContext } from './lima-command.ts';

export interface ExecutionCapabilities {
  readonly transport: AsyncLimaTransport;
  readonly hostChecks: HostChecks;
  readonly configWriter: ConfigWriter;
  readonly clock: MonotonicClock;
}

export type CapabilityOrigin = 'PRODUCTION' | 'TEST';

export type CapabilityResult = { readonly ok: true; readonly capabilities: ExecutionCapabilities } | { readonly ok: false; readonly rules: readonly string[] };

const EXECUTION_ORIGIN = new WeakMap<object, CapabilityOrigin>();
const TEST_ORCHESTRATORS = new WeakSet<object>();

// The origin of an EXECUTION capability set (never of an orchestrator capability object).
export function capabilityOrigin(v: unknown): CapabilityOrigin | undefined {
  return typeof v === 'object' && v !== null ? EXECUTION_ORIGIN.get(v) : undefined;
}

// Production capabilities for one AUTHORIZED production decision. Always refused in this scope.
export function productionExecutionCapabilities(decision: unknown, _context: LimaCommandContext): CapabilityResult {
  const rules: string[] = [];
  if (!isExecutionDecisionAuthorized(decision)) rules.push('decision_not_authorized');
  rules.push('os_process_binding_not_implemented', 'execution_timer_not_implemented', 'monotonic_clock_not_implemented', 'config_writer_not_implemented');
  return Object.freeze({ ok: false as const, rules: Object.freeze(rules) });
}

// TEST ONLY (src/testing/): marks a capability set as test-issued. A test set never yields measured evidence.
export function issueTestExecutionCapabilities(c: ExecutionCapabilities): ExecutionCapabilities {
  const frozen = Object.freeze({ ...c });
  EXECUTION_ORIGIN.set(frozen, 'TEST');
  return frozen;
}

// TEST ONLY (src/testing/, checked by test/boundary.test.ts): marks a TEST orchestrator capability object. There is no
// PRODUCTION counterpart (the production wiring is recognised by identity in async-execution-orchestrator.ts).
export function markTestOrchestratorCapabilities<T extends object>(caps: T): T {
  const frozen = Object.freeze({ ...caps });
  TEST_ORCHESTRATORS.add(frozen);
  return frozen;
}

export function isTestOrchestratorCapabilities(v: unknown): boolean {
  return typeof v === 'object' && v !== null && TEST_ORCHESTRATORS.has(v);
}
