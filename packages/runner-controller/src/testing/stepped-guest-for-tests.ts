// TEST-ONLY stepped guest issuance (HD-0029 WP-C C2). Not exported from the package entry point; no production module
// imports src/testing/. The scripted guest yields the scope's expected transfer commands in their order (or a scripted
// deviation of them) and reads only the transport results; it parses no Agent response and decides no verdict.
import type { TargetProbe, TrialSlot } from '../controller-core.ts';
import type { TransferCommand } from '../candidate-lima-transfer.ts';
import { issueTestSteppedGuest, type GuestSteps, type SteppedGuestImplementation } from '../stepped-guest-agent.ts';
import { transferScopeView } from '../transfer-scope.ts';

export function issueSteppedGuestForTests(scope: unknown, impl: SteppedGuestImplementation): ReturnType<typeof issueTestSteppedGuest> {
  return issueTestSteppedGuest(scope, impl);
}

export interface ScriptedGuestOptions {
  // Replaces the command of expected step `index` (a deviation the scope must refuse).
  readonly replace?: (index: number, command: TransferCommand) => TransferCommand;
  // Stops before run-trial (a probe stop): cleanup-unit is still sent.
  readonly skipRunTrial?: boolean;
  // Sends cleanup-unit a second time after the first.
  readonly resendCleanup?: boolean;
  // Sends cleanup-unit right after this step index (before prepare-unit, which the scope must refuse).
  readonly earlyCleanupAfter?: number;
}

const exitedZero = (raw: unknown) => typeof raw === 'object' && raw !== null && (raw as { status?: unknown }).status === 'EXITED' && (raw as { exitCode?: unknown }).exitCode === 0;

// A scripted stepped guest for one scope. `results` records every transport result it received, in order.
export function scriptedSteppedGuestForTests(scope: unknown, options: ScriptedGuestOptions = {}) {
  const view = transferScopeView(scope);
  if (view === undefined) throw new Error('scope_not_issued');
  const results: { readonly index: number; readonly raw: unknown }[] = [];
  const steps = view.expected;
  const vm = view.identity.executionVmName;
  function* send(index: number): GuestSteps<boolean> {
    const s = steps[index]!;
    const command = options.replace === undefined ? s.command : options.replace(index, s.command);
    const raw: unknown = yield { command, cancellable: s.cancellable };
    results.push(Object.freeze({ index, raw }));
    return exitedZero(raw);
  }
  function* cleanup(): GuestSteps<boolean> {
    const ok = yield* send(18);
    if (options.resendCleanup === true) yield* send(18);
    return ok;
  }
  const impl: SteppedGuestImplementation = {
    *verifyRuntime(vmName: string) {
      if (vmName !== vm) return 'NOT_VERIFIED';
      for (let i = 0; i <= 14; i += 1) {
        if (!(yield* send(i))) return 'NOT_VERIFIED';
        if (options.earlyCleanupAfter === i) yield* send(18);
      }
      return 'RUNTIME_VERIFIED';
    },
    *prepareUnit(vmName: string, _trial: TrialSlot, probe: () => TargetProbe) {
      if (vmName !== vm) return 'UNIT_PREPARE_FAILED';
      if (probe() !== 'CONTINUE') return 'STOPPED_RUN_DEADLINE';
      if (!(yield* send(15))) return 'UNIT_PREPARE_FAILED';
      if (!(yield* send(16))) return 'UNIT_PREPARE_FAILED';
      return 'UNIT_READY';
    },
    *runTarget(vmName: string, _trial: TrialSlot, _probe: () => TargetProbe) {
      if (vmName !== vm) return undefined;
      if (options.skipRunTrial === true) {
        yield* cleanup();
        return { targetPreExecRecorded: false, stoppedBy: 'RUN_DEADLINE' as const };
      }
      const ran = yield* send(17);
      const cleaned = yield* cleanup();
      return ran && cleaned ? { targetPreExecRecorded: true, stoppedBy: 'NONE' as const } : undefined;
    },
  };
  const issued = issueTestSteppedGuest(scope, impl);
  if (!issued.ok) throw new Error(issued.rule);
  return { guest: issued.guest, results };
}
