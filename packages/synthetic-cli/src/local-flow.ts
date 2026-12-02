// WP-M1-L1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY): the local synthetic four-cell flow of the bundled
// candy-counter case. It connects existing functions only:
//
//   case flow (plan)             case-flow.ts runCaseFlow: Case Intake -> Phantom Engine P0 / P1 -> bound Four-Cell Plan
//   local adapter                runner-controller local-synthetic-execution.ts: pinned digests, cell layouts, one request
//                                per trial, one answer per request from the given port, claim-level RunRecords
//   Verifier                     verify.ts verifyInput over the assembled VerificationInput (Task A, unchanged)
//   Evidence Bundle              bundle.ts writeBundle with origin local_synthetic_execution (explicit call only)
//
// Nothing here starts anything. The port is the caller's; in this scope only the adapter's in-memory FAKE port exists,
// so the real execution is NOT_RUN. No hand-written fixture observation is read: the fixture file (cases.ts) is not
// imported, and every RunRecord comes from the adapter. The VerificationInput has no approval record (no human approved
// a contract for a local run) and claim-level records only, so the Verifier's verdict is UNVERIFIED; any other verdict is
// refused here (fail-closed). The local comparison is returned separately and is never a verdict.
//
// WP-M1-L2 Stage 1: the flow awaits the asynchronous port. The summary's port and real execution are the adapter's result
// (FAKE / LOCAL_PROCESS_FAKE_DEPS, NOT_RUN in this scope), not fixed values. The Evidence Bundle notices state that only
// the in-memory FAKE port ran, so a bundle is written only for a FAKE, NOT_RUN result.
//
// WP-M1-L2 Stage 2B prep: this module no longer names the real port. runLocalFlowWithIssuedPort asks a given issuer for the
// port first and loads the sources only once a port was issued; the one issuer of the real port is the human entry
// local-real-run.ts (tests pass a fake-dependency issuer).
// WP-M1-L2 Stage 2A (history): runLocalRealFlow asked the local process port for the real port first (issueLocalRealPort: refused while
// LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED or LOCAL_RUN_ROOT_REAL_START_AUTHORIZED is false, before anything is read,
// placed or started) and then runs the same flow over it. writeLocalSyntheticBundle also writes a local process bundle
// (LOCAL_PROCESS_FAKE_DEPS or REAL_LOCAL) with the localExecution block, but only for a result the adapter itself
// returned (localResultPortOf), COMPLETED, with every trial started by that port and one claim-level record per trial; a
// STOPPED, refused or partial run, a copy or a relabelled result never becomes a bundle.
import {
  LOCAL_SYNTHETIC_CASES, LOCAL_SYNTHETIC_EXECUTION_LABEL, compareLocalObservations, localResultPortOf, prepareLocalSyntheticExecution, runLocalSyntheticFourCell, type LocalComparison, type LocalExecutionPort, type LocalFourCellResult,
} from '../../runner-controller/src/local-synthetic-execution.ts';
import { TRUSTED_VERIFIER_IDENTITY, activeVerifierPolicyDigest } from '../../verifier-core/src/index.ts';
import { seal, type AssembledInput } from './assemble.ts';
import { BundleError, LOCAL_EXECUTION_FIXED, writeBundle, type WrittenBundle } from './bundle.ts';
import { bundledRuntimeProfile, readCaseFlowSources, runCaseFlow, type CaseFlowSources, type FlowError } from './case-flow.ts';
import type { JsonObject } from './cases.ts';
import { LOCAL_SYNTHETIC_ORIGIN } from './labels.ts';
import { verifyInput, type VerificationOutcome } from './verify.ts';

export const LOCAL_FLOW_FORMAT = 'phantom-repro/cli-local-synthetic-flow/v1' as const;

// WP-M1-L2 Stage 1: the cases the CLI local-run command accepts (the adapter's allowlist). Stage 2A: the permission is
// asked from the real port itself (runLocalRealFlow), not from a copy of the constant.
export const LOCAL_RUN_CASE_IDS: readonly string[] = Object.freeze(Object.keys(LOCAL_SYNTHETIC_CASES));


export interface LocalFlowSummary {
  readonly format: typeof LOCAL_FLOW_FORMAT;
  readonly caseId: string;
  readonly label: typeof LOCAL_SYNTHETIC_EXECUTION_LABEL;
  readonly realExecution: LocalFourCellResult['realExecution'];
  readonly port: LocalFourCellResult['port'];
  readonly planDigest: string;
  readonly trials: { readonly total: number; readonly observed: number; readonly observationFailed: number; readonly startUnknown: number; readonly notRun: number };
  // The Task A Verifier's verdict over the claim-level records (always UNVERIFIED here), with its axis reasons.
  readonly verifier: { readonly overallVerdict: 'UNVERIFIED'; readonly axes: readonly { readonly axis: string; readonly verdict: string; readonly reasonCode?: string; readonly stage?: string }[] };
  readonly comparison: LocalComparison;
}
export type LocalFlowResult =
  | { readonly ok: true; readonly summary: LocalFlowSummary; readonly local: LocalFourCellResult; readonly input: AssembledInput; readonly outcome: VerificationOutcome }
  // local: the adapter's result when the run itself did not complete (shown, never verified or bundled).
  | { readonly ok: false; readonly stage: string; readonly errors: readonly FlowError[]; readonly local?: LocalFourCellResult };

const fail = (stage: string, codes: readonly string[], local?: LocalFourCellResult): LocalFlowResult =>
  Object.freeze({ ok: false as const, stage, errors: Object.freeze(codes.map((code) => Object.freeze({ code, at: '' }))), ...(local === undefined ? {} : { local }) });

export async function runLocalSyntheticFlow(sources: CaseFlowSources, port: unknown, reread?: () => CaseFlowSources['generatorSources']): Promise<LocalFlowResult> {
  const flow = runCaseFlow(sources, 'plan', reread);
  if (!flow.ok) return flow;
  if (flow.plan === undefined || flow.pair === undefined || flow.summary.plan === undefined) return fail('plan', ['plan_missing']);
  const runtimeProfile = bundledRuntimeProfile(sources);
  const prepared = prepareLocalSyntheticExecution({
    origin: 'TEST', intake: flow.intake, plan: flow.plan, planDigest: flow.summary.plan.planDigest, candidates: { P0: flow.pair.P0, P1: flow.pair.P1 }, runtimeProfile,
  });
  if (!prepared.ok) return fail('local_prepare', prepared.rules);
  const local = await runLocalSyntheticFourCell(prepared.prepared, port);
  const assembled = localVerificationInput(flow, runtimeProfile, local);
  if (!assembled.ok) return assembled;
  const { input } = assembled;
  let outcome: VerificationOutcome;
  try {
    outcome = verifyInput(input);
  } catch (error) {
    return fail('verifier', [error instanceof Error ? error.message : 'verifier_error']);
  }
  // The Verifier's verdict is reported as it is; claim-level local records can only be UNVERIFIED.
  if (outcome.overallVerdict !== 'UNVERIFIED') return fail('verifier', ['verifier_verdict_not_unverified']);
  const count = (s: string) => local.trials.filter((t) => t.status === s).length;
  const summary: LocalFlowSummary = Object.freeze({
    format: LOCAL_FLOW_FORMAT, caseId: flow.intake.caseId, label: LOCAL_SYNTHETIC_EXECUTION_LABEL, realExecution: local.realExecution, port: local.port,
    planDigest: flow.summary.plan.planDigest,
    trials: Object.freeze({ total: local.trials.length, observed: count('OBSERVED'), observationFailed: count('OBSERVATION_FAILED'), startUnknown: count('START_UNKNOWN'), notRun: count('NOT_RUN') }),
    verifier: Object.freeze({ overallVerdict: 'UNVERIFIED' as const, axes: outcome.axes.map((a) => Object.freeze({ axis: a.axis, verdict: a.verdict, ...(a.reasonCode === undefined ? {} : { reasonCode: a.reasonCode }), ...(a.stage === undefined ? {} : { stage: a.stage }) })) }),
    comparison: compareLocalObservations(local),
  });
  return Object.freeze({ ok: true as const, summary, local, input, outcome });
}

// The VerificationInput of a local result: only a completed local result with claim-level records of the local producer
// is accepted (anything else is refused before verification).
export function localVerificationInput(flow: Extract<ReturnType<typeof runCaseFlow>, { ok: true }>, runtimeProfile: unknown, local: LocalFourCellResult):
  { readonly ok: true; readonly input: AssembledInput } | Extract<LocalFlowResult, { ok: false }> {
  if (local.status !== 'COMPLETED') return fail('local_execution', local.rules, local) as Extract<LocalFlowResult, { ok: false }>;
  if (local.runRecords.length === 0) return fail('local_execution', ['no_run_record_not_run'], local) as Extract<LocalFlowResult, { ok: false }>;
  if (flow.pair === undefined) return fail('plan', ['plan_missing']) as Extract<LocalFlowResult, { ok: false }>;
  // Claim level only: a record that is not the adapter's synthetic claim is refused before verification.
  if (!local.runRecords.every((r) => r.evidenceClass === 'synthetic' && r.provenanceAssurance === 'claim' && r.producerId === 'synthetic-local-execution'))
    return fail('local_execution', ['run_record_not_local_claim']) as Extract<LocalFlowResult, { ok: false }>;
  const intake = flow.intake;
  const projectRequest = seal({
    artifactType: 'ProjectRequest', schemaVersion: '1', requestId: `request-${intake.caseId}-local-synthetic`, entry: 'bug_reproduction', usage: 'local_only',
    allowedInputRefs: [`input-${intake.caseId}`], runtimeProfileId: (runtimeProfile as { profileId: string }).profileId, inputSnapshotDigest: intake.referenceApp.snapshotDigest,
  });
  const input: AssembledInput = Object.freeze({
    projectRequest,
    contract: structuredClone(intake.reproContract) as unknown as JsonObject,
    changeSet: structuredClone(intake.changeSet) as unknown as JsonObject,
    runtimeProfile: structuredClone(runtimeProfile) as JsonObject,
    candidate: structuredClone(flow.pair.P0.candidate) as unknown as JsonObject,
    referenceSnapshotDigest: intake.referenceApp.snapshotDigest,
    runRecords: local.runRecords.map((r) => structuredClone(r) as JsonObject),
    // No approval record: nobody approved a contract for a local run (the Verifier reports it, S3).
    approvals: [],
    verifierContext: Object.freeze({ verifierId: TRUSTED_VERIFIER_IDENTITY.verifierId, verifierVersion: TRUSTED_VERIFIER_IDENTITY.verifierVersion, policyDigest: activeVerifierPolicyDigest() }),
  });
  return Object.freeze({ ok: true as const, input });
}

// Writes the Evidence Bundle of a local flow result (explicit call only; the directory must not exist). Only a FAKE port
// result with the real execution NOT_RUN matches the bundle's notices; any other result is refused before anything is written.
export function writeLocalSyntheticBundle(directory: string, result: Extract<LocalFlowResult, { ok: true }>): WrittenBundle {
  const local = result.local;
  // Only a result the adapter returned, unchanged in kind.
  if (localResultPortOf(local) !== local.port || result.summary.port !== local.port || result.summary.realExecution !== local.realExecution) throw new BundleError('bundle_manifest_labels_invalid');
  if (local.port === 'FAKE' && local.realExecution === 'NOT_RUN')
    return writeBundle(directory, { caseId: result.summary.caseId, variant: null, origin: LOCAL_SYNTHETIC_ORIGIN }, result.input, result.outcome);
  const localExecution = localExecutionSummary(result);
  if (localExecution === undefined) throw new BundleError('bundle_manifest_labels_invalid');
  return writeBundle(directory, { caseId: result.summary.caseId, variant: null, origin: LOCAL_SYNTHETIC_ORIGIN, localExecution }, result.input, result.outcome);
}

// WP-M1-L2 Stage 2A: what a process port's trials must show to become a bundle.
const PROCESS_EXPECTED: Readonly<Record<string, { readonly executedBy: string; readonly realExecution: string }>> = Object.freeze({
  LOCAL_PROCESS_FAKE_DEPS: Object.freeze({ executedBy: 'FAKE_DEPS', realExecution: 'NOT_RUN' }),
  REAL_LOCAL: Object.freeze({ executedBy: 'LOCAL_PROCESS', realExecution: 'LOCAL_PROCESS_NOT_ISOLATED' }),
});
// The localExecution block of a COMPLETED process-port run whose every trial was started by the port (else undefined).
export function localExecutionSummary(result: Extract<LocalFlowResult, { ok: true }>): JsonObject | undefined {
  const local = result.local;
  const want = Object.hasOwn(PROCESS_EXPECTED, local.port) ? PROCESS_EXPECTED[local.port]! : undefined;
  if (want === undefined || local.status !== 'COMPLETED' || local.realExecution !== want.realExecution || local.trials.length === 0 || local.runRecords.length !== local.trials.length) return undefined;
  if (!local.trials.every((t, i) => t.executedBy === want.executedBy && t.outputCapture === 'UTF8_DECODED_TEXT' && (t.status === 'OBSERVED' || t.status === 'OBSERVATION_FAILED') && local.runRecords[i]?.runId === t.trialId)) return undefined;
  const trials = local.trials.map((t) => ({ trialId: t.trialId, cell: t.cell, scenarioId: t.scenarioId, trialNumber: t.trialNumber, status: t.status, executedBy: t.executedBy, outputCapture: t.outputCapture, reasons: [...t.reasons] }));
  const count = (s: string) => local.trials.filter((t) => t.status === s).length;
  return structuredClone({
    ...LOCAL_EXECUTION_FIXED, port: local.port, realExecution: local.realExecution,
    counts: { total: local.trials.length, observed: count('OBSERVED'), observationFailed: count('OBSERVATION_FAILED') }, trials, localComparison: result.summary.comparison,
  }) as unknown as JsonObject;
}

// A port issuer's answer (issueLocalRealPort and the tests' fake-dependency issuers have this shape).
export type LocalPortIssue = { readonly ok: true; readonly port: LocalExecutionPort } | { readonly ok: false; readonly rules: readonly string[] };
// The flow over an issued port. The issuer is asked first; a refusal reads no case package and no generator source (the
// loader is called only after a port was issued). Stage 2A-A1 property, kept.
export async function runLocalFlowWithIssuedPort(issue: () => LocalPortIssue, loadSources: () => CaseFlowSources): Promise<LocalFlowResult> {
  const issued = issue();
  if (!issued.ok) return fail('local_real_port', issued.rules);
  return runLocalSyntheticFlow(loadSources(), issued.port);
}
// The bundled case: the only case a local run reads (no path from the command line).
export const loadBundledCase = (): CaseFlowSources => readCaseFlowSources('candy-counter');
export type { LocalExecutionPort, LocalFourCellResult };
