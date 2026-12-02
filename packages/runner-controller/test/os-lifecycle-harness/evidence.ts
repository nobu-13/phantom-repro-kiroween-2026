// B2 limited OS process lifecycle harness: evidence schema (TEST ONLY).
// Harness evidence is NOT product Measured Evidence: evidenceClass is 'HARNESS_LIFECYCLE', productMeasuredEvidence is
// the literal false, and nothing here touches src/measured-evidence.ts. Evidence objects are issued only by
// issueScenarioEvidence / issueRunSummary (WeakSet): a hand-made or JSON round-tripped object is FORGED / not issued.
// The verdict is derived from observations, never declared by the caller. In this scope the environment kind is always
// SYNTHETIC: a request for REAL_OS evidence is REFUSED, so REAL_OS_VERIFIED is never produced (it exists only in the
// vocabulary for the next Human Gate). Output text is never stored (only its length); environment values never appear.
import { createHash } from 'node:crypto';
import os from 'node:os';
import { canonicalJson, type SupervisedRun, type SupervisorState } from '../../src/index.ts';
import type { FixedCommand } from './allowlist.ts';
import { FIXED_EXECUTABLES } from './allowlist.ts';
import type { StartObservation, TapEntry } from './observer.ts';
import type { HarnessScenario } from './scenarios.ts';

export const HARNESS_EVIDENCE_FORMAT = 'phantom-os-lifecycle-harness-evidence/v1';
export const HARNESS_EVIDENCE_STATES = Object.freeze(['SYNTHETICALLY_VERIFIED', 'REAL_OS_VERIFIED', 'NOT_RUN', 'NOT_PROVEN', 'REFUSED', 'FAILED'] as const);
export type HarnessEvidenceState = (typeof HARNESS_EVIDENCE_STATES)[number];
export type EnvironmentKind = 'SYNTHETIC_FAKE_PRIMITIVE_VIRTUAL_CLOCK' | 'REAL_OS';

export interface HarnessEnvironment {
  readonly kind: EnvironmentKind;
  readonly platform: string;
  readonly osRelease: string;
  readonly nodeVersion: string;
  readonly ownershipJournal: 'DURABLE_TEST_ROOT' | 'NONE';
}

export function syntheticEnvironment(journal: HarnessEnvironment['ownershipJournal']): HarnessEnvironment {
  return Object.freeze({ kind: 'SYNTHETIC_FAKE_PRIMITIVE_VIRTUAL_CLOCK', platform: process.platform, osRelease: os.release(), nodeVersion: process.version, ownershipJournal: journal });
}

export interface ScenarioEvidence {
  readonly format: typeof HARNESS_EVIDENCE_FORMAT;
  readonly evidenceClass: 'HARNESS_LIFECYCLE';
  readonly productMeasuredEvidence: false;
  readonly scenarioId: string;
  readonly ros: readonly string[];
  readonly environment: HarnessEnvironment;
  readonly repositoryCommitSha: string;
  readonly command: { readonly executable: string; readonly file: string; readonly args: readonly string[] } | null;
  readonly processIdentity: { readonly diagnosticOnly: true; readonly pids: readonly number[] };
  readonly journal: { readonly digest: string; readonly entries: number; readonly events: readonly (readonly string[])[] };
  readonly traces: readonly (readonly SupervisorState[])[];
  readonly lifecycle: readonly { readonly start: string; readonly refusal?: string; readonly startAtMs: number; readonly exitAtMs: number | null; readonly exit: string | null; readonly releases: readonly string[] }[];
  readonly signalAttempts: readonly { readonly signal: string; readonly result: string; readonly forwarded: boolean; readonly afterExit: boolean }[];
  readonly groupProbes: readonly { readonly result: string; readonly afterExit: boolean }[];
  readonly cleanup: { readonly ok: boolean; readonly handleStates: readonly string[] };
  readonly elapsedMs: readonly number[];
  readonly outputBytes: readonly number[];
  readonly recoveryRequired: boolean;
  readonly verdict: HarnessEvidenceState;
  readonly failures: readonly string[];
  readonly limitations: readonly string[];
}

const ISSUED = new WeakSet<object>();
const deepFreeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
};

export const journalDigest = (entries: readonly TapEntry[]): string => `sha256:${createHash('sha256').update(canonicalJson(entries.map((e) => ({ ...e }))) as string, 'utf8').digest('hex')}`;

const SHA = /^[0-9a-f]{40}$/;
const commandOf = (c: FixedCommand | null) => (c === null ? null : { executable: c.executable, file: FIXED_EXECUTABLES[c.executable].file, args: [...c.args] });
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export interface ScenarioObservation {
  readonly scenario: HarnessScenario;
  readonly environment: HarnessEnvironment;
  readonly repositoryCommitSha: string;
  readonly runs: readonly SupervisedRun[];
  readonly starts: readonly StartObservation[];
  // Journal entries of this scenario's records (in append order).
  readonly journal: readonly TapEntry[];
  // Problems found by the harness (emergency stop conditions, cleanup assessment, refused signals that were forwarded...).
  readonly problems: readonly string[];
  readonly recoveryRequired: boolean;
  readonly limitations?: readonly string[];
}

// Derives the verdict from the observation. Expected-vs-observed only; nothing is taken from the caller as a verdict.
export function issueScenarioEvidence(o: ScenarioObservation): ScenarioEvidence {
  const s = o.scenario;
  const failures: string[] = [...o.problems];
  const byRecord = new Map<number, string[]>();
  for (const e of o.journal) byRecord.set(e.recordId, [...(byRecord.get(e.recordId) ?? []), e.event]);
  const started = o.runs.filter((r) => !r.trace.includes('START_REFUSED_UNRESOLVED_OWNERSHIP'));
  const refused = o.runs.filter((r) => r.trace.includes('START_REFUSED_UNRESOLVED_OWNERSHIP'));
  // Traces.
  for (const r of started) if (!sameList(r.trace, s.expectedTrace)) failures.push('trace_mismatch');
  if (s.driver === 'CONCURRENT_BOUND') {
    if (started.length !== (s.parallel ?? 0) - 1 || refused.length !== 1) failures.push('concurrency_bound_not_observed');
    for (const r of refused) if (!sameList(r.trace, s.expectedRefusedTrace ?? [])) failures.push('trace_mismatch');
  } else if (started.length !== 1 || refused.length !== 0) failures.push('run_count_mismatch');
  // Journal: one record per started run, each exactly the expected events.
  if (byRecord.size !== started.length) failures.push('journal_mismatch');
  for (const events of byRecord.values()) if (!sameList(events, s.expectedJournal)) failures.push('journal_mismatch');
  // Signals: delivered (forwarded and SENT) in the expected order per start; none after the exit.
  const forwarded = o.starts.filter((x) => x.outcome === 'STARTED');
  for (const st of forwarded) {
    const sent = st.signals.filter((x) => x.forwarded && x.result === 'SENT').map((x) => x.signal);
    if (!sameList(sent, s.expectedSignals)) failures.push('signal_mismatch');
    if (st.signals.some((x) => x.forwarded && x.afterExit)) failures.push('signal_after_exit_delivered');
    if (st.exit === undefined) failures.push('reap_unconfirmed');
    if (!st.probes.some((p) => p.afterExit && p.result === 'GONE')) failures.push('group_not_gone');
    if (!st.releases.some((r) => r.result === 'RELEASED')) failures.push('release_failed');
  }
  if (s.driver === 'SIGNAL_AFTER_EXIT' && !forwarded.some((st) => st.signals.some((x) => x.result === 'REFUSED_AFTER_EXIT' && !x.forwarded))) failures.push('post_exit_refusal_not_observed');
  if (s.driver === 'PROBE_WHILE_RUNNING' && !forwarded.some((st) => st.probes.some((p) => !p.afterExit && p.result === 'PRESENT_OR_REUSED'))) failures.push('live_probe_not_observed');
  const elapsed = started.map((r) => r.outcome.elapsedMs);
  if (s.elapsedBoundsMs !== undefined && elapsed.some((ms) => ms < s.elapsedBoundsMs![0] || ms > s.elapsedBoundsMs![1])) failures.push('elapsed_out_of_bounds');
  if (o.recoveryRequired) failures.push('recovery_required');
  const unique = [...new Set(failures)];
  let verdict: HarnessEvidenceState;
  const limitations = [...(o.limitations ?? []), ...s.realOs.notProvenHere.map((x) => `not proven here: ${x}`)];
  if (o.environment.kind !== 'SYNTHETIC_FAKE_PRIMITIVE_VIRTUAL_CLOCK') {
    verdict = 'REFUSED';
    unique.unshift('real_os_evidence_not_authorized');
  } else verdict = unique.length === 0 ? 'SYNTHETICALLY_VERIFIED' : 'FAILED';
  if (o.environment.kind === 'SYNTHETIC_FAKE_PRIMITIVE_VIRTUAL_CLOCK') limitations.push('synthetic: fake primitive and virtual clock; the real-OS status of every ROS item stays NOT_RUN');
  const ev: ScenarioEvidence = deepFreeze({
    format: HARNESS_EVIDENCE_FORMAT,
    evidenceClass: 'HARNESS_LIFECYCLE',
    productMeasuredEvidence: false,
    scenarioId: s.id,
    ros: [...s.ros],
    environment: { ...o.environment },
    repositoryCommitSha: SHA.test(o.repositoryCommitSha) ? o.repositoryCommitSha : 'UNKNOWN',
    command: commandOf(s.command),
    processIdentity: { diagnosticOnly: true, pids: o.starts.flatMap((x) => (typeof x.pid === 'number' ? [x.pid] : [])) },
    journal: { digest: journalDigest(o.journal), entries: o.journal.length, events: [...byRecord.values()] },
    traces: o.runs.map((r) => [...r.trace]),
    lifecycle: o.starts.map((x) => ({ start: x.outcome, ...(x.refusal !== undefined ? { refusal: x.refusal } : {}), startAtMs: x.requestedAtMs, exitAtMs: x.exitObservedAtMs ?? null, exit: x.exit === undefined ? null : 'code' in x.exit ? `code:${x.exit.code}` : `signal:${x.exit.signal}`, releases: x.releases.map((r) => r.result) })),
    signalAttempts: o.starts.flatMap((x) => x.signals.map((g) => ({ signal: g.signal, result: g.result, forwarded: g.forwarded, afterExit: g.afterExit }))),
    groupProbes: o.starts.flatMap((x) => x.probes.map((p) => ({ result: p.result, afterExit: p.afterExit }))),
    cleanup: { ok: !unique.some((f) => ['release_failed', 'recovery_required', 'reap_unconfirmed', 'group_not_gone'].includes(f)), handleStates: o.runs.map((r) => r.handleState) },
    elapsedMs: elapsed,
    outputBytes: started.map((r) => Buffer.byteLength(r.outcome.stdout, 'utf8') + Buffer.byteLength(r.outcome.stderr, 'utf8')),
    recoveryRequired: o.recoveryRequired,
    verdict,
    failures: unique,
    limitations,
  });
  ISSUED.add(ev);
  return ev;
}

// A scenario that was not run (emergency stop, refused preconditions).
export function issueNotRunEvidence(scenario: HarnessScenario, environment: HarnessEnvironment, sha: string, reason: string, state: 'NOT_RUN' | 'REFUSED' = 'NOT_RUN'): ScenarioEvidence {
  const ev: ScenarioEvidence = deepFreeze({
    format: HARNESS_EVIDENCE_FORMAT,
    evidenceClass: 'HARNESS_LIFECYCLE',
    productMeasuredEvidence: false,
    scenarioId: scenario.id,
    ros: [...scenario.ros],
    environment: { ...environment },
    repositoryCommitSha: SHA.test(sha) ? sha : 'UNKNOWN',
    command: commandOf(scenario.command),
    processIdentity: { diagnosticOnly: true, pids: [] },
    journal: { digest: journalDigest([]), entries: 0, events: [] },
    traces: [],
    lifecycle: [],
    signalAttempts: [],
    groupProbes: [],
    cleanup: { ok: true, handleStates: [] },
    elapsedMs: [],
    outputBytes: [],
    recoveryRequired: false,
    verdict: state,
    failures: [reason],
    limitations: ['not run'],
  });
  ISSUED.add(ev);
  return ev;
}

export type RunVerdict = 'SYNTHETICALLY_VERIFIED' | 'FAILED' | 'RECOVERY_REQUIRED' | 'REFUSED';

export interface RunSummary {
  readonly format: typeof HARNESS_EVIDENCE_FORMAT;
  readonly evidenceClass: 'HARNESS_LIFECYCLE_RUN';
  readonly productMeasuredEvidence: false;
  readonly runVerdict: RunVerdict;
  // True only for SYNTHETICALLY_VERIFIED: every scenario verified, no emergency stop, nothing unresolved or uncorroborated.
  readonly harnessSuccess: boolean;
  readonly environment: HarnessEnvironment;
  readonly repositoryCommitSha: string;
  readonly preconditionFailures: readonly string[];
  readonly emergencyStop: readonly string[];
  readonly cleanup: { readonly unresolvedInMemory: number; readonly journalReplay: string; readonly unresolvedInJournal: number; readonly uncorroborated: readonly number[]; readonly foreignSessionRecords: number; readonly unreapedChildren: number; readonly rules: readonly string[] };
  readonly recoveryRequired: boolean;
  readonly operatorProcedure: readonly string[];
  readonly scenarios: readonly ScenarioEvidence[];
}

export function issueRunSummary(input: Omit<RunSummary, 'format' | 'evidenceClass' | 'productMeasuredEvidence' | 'runVerdict' | 'harnessSuccess'>): RunSummary {
  let runVerdict: RunVerdict;
  if (input.preconditionFailures.length > 0) runVerdict = 'REFUSED';
  else if (input.recoveryRequired) runVerdict = 'RECOVERY_REQUIRED';
  else if (input.emergencyStop.length > 0 || input.scenarios.some((s) => s.verdict !== 'SYNTHETICALLY_VERIFIED' || !ISSUED.has(s))) runVerdict = 'FAILED';
  else runVerdict = 'SYNTHETICALLY_VERIFIED';
  const summary: RunSummary = deepFreeze({ format: HARNESS_EVIDENCE_FORMAT, evidenceClass: 'HARNESS_LIFECYCLE_RUN', productMeasuredEvidence: false, runVerdict, harnessSuccess: runVerdict === 'SYNTHETICALLY_VERIFIED', ...input });
  ISSUED.add(summary);
  return summary;
}

export const EVIDENCE_VALIDATION_RULES = Object.freeze([
  'evidence_not_issued',
  'evidence_format_invalid',
  'evidence_class_invalid',
  'product_measured_evidence_claimed',
  'verdict_unknown',
  'real_os_verified_not_authorized',
  'success_with_recovery_required',
  'success_with_failures',
] as const);
export type EvidenceValidationRule = (typeof EVIDENCE_VALIDATION_RULES)[number];

// Validates a scenario evidence or a run summary. Only issued, internally consistent objects pass.
export function validateHarnessEvidence(e: unknown): { readonly ok: true } | { readonly ok: false; readonly rules: readonly EvidenceValidationRule[] } {
  const rules = new Set<EvidenceValidationRule>();
  const x = (typeof e === 'object' && e !== null ? e : {}) as Record<string, unknown>;
  if (typeof e !== 'object' || e === null || !ISSUED.has(e)) rules.add('evidence_not_issued');
  if (x.format !== HARNESS_EVIDENCE_FORMAT) rules.add('evidence_format_invalid');
  if (x.evidenceClass !== 'HARNESS_LIFECYCLE' && x.evidenceClass !== 'HARNESS_LIFECYCLE_RUN') rules.add('evidence_class_invalid');
  if (x.productMeasuredEvidence !== false) rules.add('product_measured_evidence_claimed');
  const verdict = x.evidenceClass === 'HARNESS_LIFECYCLE_RUN' ? x.runVerdict : x.verdict;
  if (x.evidenceClass !== 'HARNESS_LIFECYCLE_RUN' && !(HARNESS_EVIDENCE_STATES as readonly unknown[]).includes(verdict)) rules.add('verdict_unknown');
  if (verdict === 'REAL_OS_VERIFIED') rules.add('real_os_verified_not_authorized');
  if (verdict === 'SYNTHETICALLY_VERIFIED' && x.recoveryRequired !== false) rules.add('success_with_recovery_required');
  if (x.evidenceClass === 'HARNESS_LIFECYCLE' && verdict === 'SYNTHETICALLY_VERIFIED' && (!Array.isArray(x.failures) || x.failures.length > 0)) rules.add('success_with_failures');
  if (x.evidenceClass === 'HARNESS_LIFECYCLE_RUN' && x.harnessSuccess === true && verdict !== 'SYNTHETICALLY_VERIFIED') rules.add('success_with_failures');
  return rules.size === 0 ? { ok: true } : { ok: false, rules: Object.freeze(EVIDENCE_VALIDATION_RULES.filter((r) => rules.has(r))) };
}

// Canonical JSON for a future evidence file (bounded: no output text, no environment values).
// Fails closed: evidence that cannot be canonicalised (for example a null field) is never written as undefined.
export function serializeHarnessEvidence(e: ScenarioEvidence | RunSummary): string {
  const text = canonicalJson(JSON.parse(JSON.stringify(e)));
  if (typeof text !== 'string') throw new Error('harness_evidence_not_serializable');
  return text;
}
