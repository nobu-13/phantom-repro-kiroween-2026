// H-13 (Stage 2A, code only): the strace engagement observer for node-external-file-access-trace/v1.
// Input: the bounded raw trace that the guest Agent captured with
//   strace -f -q -y -e trace=open,openat,openat2,creat,execve,execveat -e signal=none -o <unit trace file>
// (the Agent's facts: available / started / exitClean, the trace bytes, their true size), the cell's bundle (the target
// dependency and its TargetArtifactManifest files under /phantom/node_modules/<name>/) and whether the target itself
// completed normally. Output: one closed result with closed reason tokens and counts. No path, no trace text and no
// target output ever leaves this module, so the observation can be placed in a shareable artifact.
//
// Results (design.md §6.2, the same rules as the human-run B2 Entry comparison, tools/b2-entry/lib/engagement.mjs):
//   NOT_RUN           the observer was not available in the guest
//   EXTRACTOR_FAILED  observer start failure or unclean exit, a truncated / oversized / malformed / incomplete trace, an
//                     unresolved call, a non-normalized or diverging path under a guest root, a file in the dependency
//                     root that is not in the manifest, or a target that did not complete normally
//   ENGAGED_TRUE      a complete trace with a successful open / exec of a manifest file of the target dependency
//   ENGAGED_FALSE     a complete trace of a normally completed target without such an access
// EXTRACTOR_FAILED is an explicitly incomplete diagnostic: it is never a successful engagement observation, never a
// successful REAL_OS verification and never a measured reproduction (H-13 approval). In Stage 2A every observation is
// synthetic: the RunRecord engagement stays extractor_failed / absent whatever this module returns
// (candidate-run-record.ts); engagementRecordForStage2A below states that rule as code.
//
// Trust: the trace file is written by strace as root into the unit directory, which the unprivileged target cannot
// write; target stdout / stderr are never an input here. Lineage is the strace -f tree (every traced task descends
// from the traced launcher).
import type { RuntimeBundle } from './candidate-runtime-bundle.ts';
import { RUNNER_ENGAGEMENT_METHOD_ID } from './method-consistency.ts';

export const ENGAGEMENT_OBSERVATION_FORMAT = 'phantom-repro/engagement-observation/v1' as const;
export const ENGAGEMENT_RESULTS = Object.freeze(['ENGAGED_TRUE', 'ENGAGED_FALSE', 'EXTRACTOR_FAILED', 'NOT_RUN'] as const);
export type EngagementResult = (typeof ENGAGEMENT_RESULTS)[number];
export const STRACE_ARGUMENTS = Object.freeze(['-f', '-q', '-y', '-e', 'trace=open,openat,openat2,creat,execve,execveat', '-e', 'signal=none']);
export const MAX_TRACE_BYTES = 1024 * 1024;
export const MAX_TRACE_LINES = 50_000;
export const MAX_TRACE_LINE_BYTES = 8192;

export const ENGAGEMENT_REASONS = Object.freeze([
  'NONE', 'OBSERVER_NOT_AVAILABLE', 'OBSERVER_NOT_STARTED', 'OBSERVER_EXIT_NOT_CLEAN', 'TRACE_TRUNCATED', 'TRACE_TOO_LARGE', 'TRACE_TOO_MANY_LINES',
  'TRACE_LINE_TOO_LONG', 'TRACE_NOT_UTF8', 'EMPTY_TRACE', 'LINE_WITHOUT_PID', 'MALFORMED_CALL', 'RESUMED_WITHOUT_UNFINISHED', 'UNRESOLVED_UNFINISHED',
  'TRACE_INCOMPLETE', 'PATH_NOT_NORMALIZED', 'PATH_DIVERGENCE', 'UNLISTED_FILE_IN_DEPENDENCY_ROOT', 'TARGET_NOT_COMPLETED', 'BUNDLE_DEPENDENCY_INVALID',
] as const);
export type EngagementReason = (typeof ENGAGEMENT_REASONS)[number];

export interface ObserverFacts {
  readonly available: boolean;
  readonly started: boolean;
  readonly exitClean: boolean;
  readonly trace: { readonly bytes: Uint8Array; readonly observedBytes: number; readonly truncated: boolean };
}

export interface EngagementCounts {
  readonly lines: number;
  readonly calls: number;
  readonly tasks: number;
  readonly fileCalls: number;
  readonly successfulBoundAccesses: number;
  readonly successfulUnboundAccesses: number;
  readonly failedOrUnfinishedCalls: number;
}

export interface EngagementObservation {
  readonly format: typeof ENGAGEMENT_OBSERVATION_FORMAT;
  readonly methodId: typeof RUNNER_ENGAGEMENT_METHOD_ID;
  readonly observer: 'strace';
  readonly result: EngagementResult;
  readonly reason: EngagementReason;
  // 1-based line of a parse failure (0 when none); never the line itself.
  readonly failureLine: number;
  readonly counts: EngagementCounts;
}

const ZERO: EngagementCounts = Object.freeze({ lines: 0, calls: 0, tasks: 0, fileCalls: 0, successfulBoundAccesses: 0, successfulUnboundAccesses: 0, failedOrUnfinishedCalls: 0 });
const observation = (result: EngagementResult, reason: EngagementReason, counts: EngagementCounts = ZERO, failureLine = 0): EngagementObservation =>
  Object.freeze({ format: ENGAGEMENT_OBSERVATION_FORMAT, methodId: RUNNER_ENGAGEMENT_METHOD_ID, observer: 'strace' as const, result, reason, failureLine, counts: Object.freeze({ ...counts }) });
const failed = (reason: EngagementReason, counts: EngagementCounts = ZERO, line = 0) => observation('EXTRACTOR_FAILED', reason, counts, line);

// --- strace text -------------------------------------------------------------------------------------------------

const FILE_CALLS = new Set(['open', 'openat', 'openat2', 'creat', 'execve', 'execveat']);
const GUEST_ROOTS = ['/phantom/', '/opt/phantom/'];

export function unescapeStrace(s: string): string {
  return s.replace(/\\(x[0-9a-fA-F]{2}|[0-7]{1,3}|.)/g, (_m, e: string) => {
    if (e[0] === 'x') return String.fromCharCode(parseInt(e.slice(1), 16));
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8));
    return ({ n: '\n', t: '\t', r: '\r', v: '\v', f: '\f' } as Record<string, string>)[e] ?? e;
  });
}

function firstStringArg(args: string): string | undefined {
  const m = args.match(/"((?:[^"\\]|\\.)*)"/);
  return m === null ? undefined : unescapeStrace(m[1] as string);
}

// "name(args) = result", split at the LAST ")<spaces>= " (strace pads return values into a column). The result must be
// a closed shape: a number with an optional -y decoration, "-1 E... (...)", or "?" (the call did not return).
const RESULT_SHAPE = /^(-?\d+(<.*>)?|-1 E[A-Z0-9]+( \(.*\))?|\?( <unavailable>)?)$/;
interface Call { readonly pid: string; readonly name: string; readonly args: string; readonly result: string }
function splitCall(pid: string, text: string): Call | undefined {
  const m = text.match(/^([a-z_0-9]+)\(/);
  if (m === null) return undefined;
  let at = -1;
  let len = 0;
  for (const x of text.matchAll(/\)[ \t]+= /g)) { at = x.index; len = x[0].length; }
  if (at < 0) return undefined;
  const result = text.slice(at + len).trim();
  if (!RESULT_SHAPE.test(result)) return undefined;
  return { pid, name: m[1] as string, args: text.slice(m[0].length, at), result };
}

type Outcome = 'SUCCESS' | 'ERROR' | 'UNFINISHED';
function callOutcome(result: string): Outcome {
  if (result.startsWith('?')) return 'UNFINISHED';
  if (result.startsWith('-1 E')) return 'ERROR';
  return /^\d+(<.*>)?$/.test(result) ? 'SUCCESS' : 'ERROR';
}

export type ParsedTrace =
  | { readonly parsed: true; readonly complete: boolean; readonly calls: readonly Call[]; readonly tasks: number; readonly lines: number }
  | { readonly parsed: false; readonly reason: EngagementReason; readonly line: number };

export function parseStraceText(text: string): ParsedTrace {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length > MAX_TRACE_LINES) return { parsed: false, reason: 'TRACE_TOO_MANY_LINES', line: 0 };
  const pending = new Map<string, { head: string; i: number }>();
  const exits = new Set<string>();
  const seen = new Set<string>();
  const calls: Call[] = [];
  let rootPid: string | undefined;
  for (const [i, line] of lines.entries()) {
    if (line.length > MAX_TRACE_LINE_BYTES) return { parsed: false, reason: 'TRACE_LINE_TOO_LONG', line: i + 1 };
    const m = line.match(/^(\d{1,10}) +(.*)$/);
    if (m === null) return { parsed: false, reason: 'LINE_WITHOUT_PID', line: i + 1 };
    const pid = m[1] as string;
    const body = m[2] as string;
    rootPid ??= pid;
    seen.add(pid);
    if (/^\+\+\+ (exited with \d+|killed by SIG[A-Z0-9]+( \(core dumped\))?) \+\+\+$/.test(body)) {
      if (exits.has(pid)) return { parsed: false, reason: 'MALFORMED_CALL', line: i + 1 };
      exits.add(pid);
      continue;
    }
    let text = body;
    const unf = body.match(/^(.*) <unfinished \.\.\.>$/);
    if (unf !== null) {
      // A task has at most one call in flight: a second unfinished record leaves the first unresolved.
      if (pending.has(pid)) return { parsed: false, reason: 'UNRESOLVED_UNFINISHED', line: pending.get(pid)!.i + 1 };
      pending.set(pid, { head: unf[1] as string, i });
      continue;
    }
    const res = body.match(/^<\.\.\. ([a-z_0-9]+) resumed>(.*)$/);
    if (res !== null) {
      const head = pending.get(pid)?.head;
      if (head === undefined || !head.startsWith(`${res[1] as string}(`)) return { parsed: false, reason: 'RESUMED_WITHOUT_UNFINISHED', line: i + 1 };
      pending.delete(pid);
      text = head + (res[2] as string);
    }
    const c = splitCall(pid, text);
    if (c === undefined) return { parsed: false, reason: 'MALFORMED_CALL', line: i + 1 };
    calls.push(c);
  }
  if (rootPid === undefined) return { parsed: false, reason: 'EMPTY_TRACE', line: 0 };
  if (pending.size > 0) return { parsed: false, reason: 'UNRESOLVED_UNFINISHED', line: Math.min(...[...pending.values()].map((p) => p.i)) + 1 };
  // Complete only when EVERY traced task has an exit record (the root's alone is not enough).
  return { parsed: true, complete: [...seen].every((p) => exits.has(p)), calls: Object.freeze(calls), tasks: seen.size, lines: lines.length };
}

// A path under a guest root must be absolute and normalized: no "." / ".." segment, no empty segment, no NUL.
function normalizedGuestPath(p: string): boolean {
  if (!GUEST_ROOTS.some((r) => p.startsWith(r))) return true;
  return !p.includes('\0') && p.split('/').slice(1).every((s) => s !== '' && s !== '.' && s !== '..');
}

// The target dependency's manifest files as guest paths: origin "dependency", under /phantom/node_modules/<name>/.
export function dependencyFileSet(bundle: RuntimeBundle): { readonly root: string; readonly files: ReadonlySet<string> } | undefined {
  const name = bundle.dependency.name;
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,213}$/.test(name)) return undefined;
  const root = `/phantom/node_modules/${name}/`;
  const files = bundle.entries.filter((e) => e.type === 'file' && e.origin === 'dependency');
  if (files.length === 0 || files.some((e) => !e.guestPath.startsWith(root) || !normalizedGuestPath(e.guestPath))) return undefined;
  return { root, files: new Set(files.map((e) => e.guestPath)) };
}

export interface ObserveInput {
  readonly observer: ObserverFacts;
  readonly bundle: RuntimeBundle;
  // The target ran to a normal end (execution completed, exit 0, no termination cause). Without it neither ENGAGED_TRUE
  // nor ENGAGED_FALSE is possible: a target that did not complete cannot show (non-)engagement.
  readonly targetCompleted: boolean;
}

export function observeEngagement(input: ObserveInput): EngagementObservation {
  const o = input.observer;
  if (o.available !== true) return observation('NOT_RUN', 'OBSERVER_NOT_AVAILABLE');
  if (o.started !== true) return failed('OBSERVER_NOT_STARTED');
  const t = o.trace;
  if (t.truncated !== false || t.observedBytes !== t.bytes.length) return failed('TRACE_TRUNCATED');
  if (t.bytes.length > MAX_TRACE_BYTES) return failed('TRACE_TOO_LARGE');
  const dep = dependencyFileSet(input.bundle);
  if (dep === undefined) return failed('BUNDLE_DEPENDENCY_INVALID');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(t.bytes); } catch { return failed('TRACE_NOT_UTF8'); }
  const p = parseStraceText(text);
  if (!p.parsed) return failed(p.reason, ZERO, p.line);
  let fileCalls = 0;
  let bound = 0;
  let unbound = 0;
  let notSuccess = 0;
  let pathFailure: EngagementReason | undefined;
  for (const c of p.calls) {
    if (!FILE_CALLS.has(c.name)) continue;
    fileCalls += 1;
    const outcome = callOutcome(c.result);
    const success = outcome === 'SUCCESS' && (c.name.startsWith('exec') ? c.result === '0' : true);
    if (!success) { notSuccess += 1; continue; }
    const arg = firstStringArg(c.args);
    const decorated = c.result.match(/^\d+<(.*)>$/);
    const resolved = decorated !== null ? unescapeStrace(decorated[1] as string) : arg !== undefined && arg.startsWith('/') ? arg : undefined;
    if (resolved === undefined) { unbound += 1; continue; }
    if (!normalizedGuestPath(resolved) || (arg !== undefined && arg.startsWith('/') && !normalizedGuestPath(arg))) { pathFailure ??= 'PATH_NOT_NORMALIZED'; continue; }
    // Symlink or bind escape: the name asked for is in the dependency root but the kernel resolved another file.
    if (arg !== undefined && arg.startsWith(dep.root) && decorated !== null && resolved !== arg) { pathFailure ??= 'PATH_DIVERGENCE'; continue; }
    if (dep.files.has(resolved)) bound += 1;
    else if (resolved.startsWith(dep.root)) pathFailure ??= 'UNLISTED_FILE_IN_DEPENDENCY_ROOT';
    else unbound += 1;
  }
  const counts: EngagementCounts = { lines: p.lines, calls: p.calls.length, tasks: p.tasks, fileCalls, successfulBoundAccesses: bound, successfulUnboundAccesses: unbound, failedOrUnfinishedCalls: notSuccess };
  if (!p.complete) return failed('TRACE_INCOMPLETE', counts);
  if (o.exitClean !== true) return failed('OBSERVER_EXIT_NOT_CLEAN', counts);
  if (pathFailure !== undefined) return failed(pathFailure, counts);
  if (input.targetCompleted !== true) return failed('TARGET_NOT_COMPLETED', counts);
  return observation(bound > 0 ? 'ENGAGED_TRUE' : 'ENGAGED_FALSE', 'NONE', counts);
}

// The RunRecord engagement entry in Stage 2A. Every observation is synthetic (no Runner ran it), so no result, not even
// ENGAGED_TRUE / ENGAGED_FALSE, becomes a value: the entry is extractor_failed with provenance absent. A measured
// engagement value needs a Runner-recorded observation under a later, separately approved Policy (Stage 3).
export function engagementRecordForStage2A(engagementId: string, _observation: EngagementObservation | undefined) {
  return Object.freeze({ engagementId, extractionStatus: 'extractor_failed' as const, provenanceAssurance: 'absent' as const });
}
