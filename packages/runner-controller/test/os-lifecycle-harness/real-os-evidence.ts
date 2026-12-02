// B2 limited OS process lifecycle harness: REAL_OS_VERIFIED eligibility contract (TEST ONLY).
// Authorization TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY: the contract is implemented and tested; issuing
// REAL_OS_VERIFIED is NOT. issueRealOsVerifiedEvidence() always returns REFUSED, whatever the candidate.
//
// A candidate is plain data produced by a future real HS-01 run. assessRealOsEvidenceEligibility() checks every
// mandatory condition (1-13) itself, from the data, and re-derives what it can instead of trusting the candidate:
//   - the journal is REPLAYED from its text (src/ownership-journal.ts) and its digest recomputed; a "replay: OK" field is
//     not trusted;
//   - the RESOLVED record must match the observations (exit, reap, GONE, release) and the fixed command;
//   - the CI conclusion is never a condition: a successful GitHub Actions run alone proves nothing;
//   - a synthetic evidence object (evidence.ts) can never be promoted: it is refused as such.
// Integrity: candidate.integrity.digest is the SHA-256 of the canonical candidate without it. Like the journal's SHA-256
// chain, it detects accidental or partial edits, NOT a consistent rewrite: it is not an authentication (no key, no
// signature; TRUSTED_HUMAN_AUTHORIZATION_KEYS stays empty).
//
// B2 HS-01 real OS safety closure: data integrity is not authenticity. assessRealOsEvidenceEligibility checks the
// candidate's data (self-declared). assessRealOsEvidenceAuthenticity additionally requires the LIVE binding-issued trace
// (createHs01ProcessPrimitive) and joins it with the replayed journal (event-chain.ts): the candidate's events and
// observation fields must equal what the binding observed, the chain must be COMPLETE, the child cwd must be the
// approved root, the A04 group-formation claim must be supported, and the binding must use REAL operations (impossible
// in this scope: REAL_OPERATIONS is not exported). Issuance uses both and still always returns REFUSED.
import { createHash } from 'node:crypto';
import { canonicalJson } from '../../src/index.ts';
import { replayOwnershipJournal } from '../../src/ownership-journal.ts';
import { assembleHs01EventChain, type LifecycleChain } from './event-chain.ts';
import { validateHarnessEvidence } from './evidence.ts';
import { HS01_EXECUTION_CONTRACT, HS01_POLICY_ITEMS_REQUIRED } from './real-entry.ts';
import { scenarioById } from './scenarios.ts';

export const REAL_OS_EVIDENCE_FORMAT = 'phantom-os-lifecycle-real-os-evidence/v1';

export interface RealOsEvidenceCandidate {
  readonly format: typeof REAL_OS_EVIDENCE_FORMAT;
  readonly environmentKind: 'REAL_OS';
  readonly authorization: { readonly humanDecision: string; readonly decisionId: string; readonly scope: string; readonly reviewedCommitSha: string; readonly authorizedBy: string };
  readonly execution: {
    readonly commitSha: string;
    readonly ci: { readonly runId: string; readonly runAttempt: number; readonly workflow: string; readonly event: string; readonly conclusion?: string };
    readonly runner: { readonly os: string; readonly kernel: string; readonly image: string };
    readonly nodeVersion: string;
  };
  readonly scenarioId: string;
  readonly command: { readonly file: string; readonly args: readonly string[]; readonly env: Readonly<Record<string, string>>; readonly shell: boolean };
  // How the start was made. A future binding-issued provenance token is required in addition (not designed yet).
  readonly binding: { readonly kind: string };
  readonly journal: { readonly runId: string; readonly session: string; readonly digest: string; readonly text: string };
  readonly observations: {
    readonly startIntentRecordId: number;
    readonly start: string;
    // A04 as three facts: (a) configured, (b) observed live (true) or declared NOT_PROVEN (false + the limitation
    // A04_GROUP_FORMATION_NOT_PROVEN), (c) `group` GONE after the exit.
    readonly groupConfigured: boolean;
    readonly newProcessGroup: boolean;
    readonly exit: { readonly code?: number; readonly signal?: string } | null;
    readonly closeObserved: boolean;
    readonly reap: string;
    readonly group: string;
    readonly release: string;
    readonly signalsSent: readonly string[];
  };
  readonly cleanup: { readonly rules: readonly string[]; readonly unresolvedInMemory: number; readonly unreapedChildren: number; readonly uncorroborated: readonly number[] };
  readonly recoveryRequired: boolean;
  readonly emergencyStop: readonly string[];
  readonly scenarioVerdict: string;
  readonly limitations: readonly string[];
  readonly integrity: { readonly digest: string };
}

export const REAL_OS_ELIGIBILITY_RULES = Object.freeze([
  'candidate_not_plain_data',
  'synthetic_evidence_promotion_refused',
  // 1
  'execution_not_authorized',
  // 2
  'scenario_not_approved',
  // 3
  'commit_mismatch',
  'ci_identity_invalid',
  'runner_identity_missing',
  'command_not_fixed',
  // 4
  'real_binding_not_proven',
  // 5
  'journal_not_replayable',
  'journal_digest_mismatch',
  // 6
  'journal_resolution_not_observed',
  // 7
  'child_not_reaped',
  'exit_not_clean',
  'group_not_configured',
  'new_process_group_not_observed',
  // 8
  'group_not_gone',
  // 9
  'handle_not_released',
  'unexpected_signal',
  // 10
  'cleanup_audit_failed',
  // 11
  'emergency_stop_present',
  // 12
  'ownership_unresolved',
  // 13
  'evidence_integrity_failed',
] as const);
export type RealOsEligibilityRule = (typeof REAL_OS_ELIGIBILITY_RULES)[number];

const SHA = /^[0-9a-f]{40}$/;
const sha256 = (s: string) => `sha256:${createHash('sha256').update(s, 'utf8').digest('hex')}`;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const rec = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
const sameList = (a: unknown, b: readonly unknown[]) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

// The digest a candidate must carry: canonical JSON of the candidate without `integrity`.
export function realOsCandidateDigest(candidate: unknown): string | undefined {
  if (!isRecord(candidate)) return undefined;
  const { integrity: _ignored, ...rest } = candidate;
  let text: string | undefined;
  try {
    text = canonicalJson(JSON.parse(JSON.stringify(rest)));
  } catch {
    return undefined;
  }
  return typeof text === 'string' ? sha256(text) : undefined;
}

export interface EligibilityAssessment {
  readonly contract: 'SATISFIED' | 'NOT_SATISFIED';
  readonly failures: readonly RealOsEligibilityRule[];
}

// Pure. `livePolicy` is the parsed prep-policy.json of the run (data).
export function assessRealOsEvidenceEligibility(candidate: unknown, livePolicy: unknown): EligibilityAssessment {
  const f = new Set<RealOsEligibilityRule>();
  // Synthetic evidence is never a candidate.
  const ev = rec(candidate);
  if (validateHarnessEvidence(candidate).ok || ev.evidenceClass === 'HARNESS_LIFECYCLE' || ev.evidenceClass === 'HARNESS_LIFECYCLE_RUN' || ev.environmentKind !== 'REAL_OS' || ev.format !== REAL_OS_EVIDENCE_FORMAT)
    f.add('synthetic_evidence_promotion_refused');
  let plain = true;
  try {
    plain = isRecord(candidate) && JSON.stringify(JSON.parse(JSON.stringify(candidate))) === JSON.stringify(candidate);
  } catch {
    plain = false;
  }
  if (!plain) f.add('candidate_not_plain_data');
  const c = HS01_EXECUTION_CONTRACT;
  const auth = rec(ev.authorization);
  const exe = rec(ev.execution);
  const ci = rec(exe.ci);
  const runner = rec(exe.runner);
  const policy = rec(livePolicy);
  const allowed = Array.isArray(policy.implementationAllowed) ? (policy.implementationAllowed as unknown[]) : [];
  const denied = Array.isArray(policy.implementationDenied) ? (policy.implementationDenied as unknown[]) : [];
  // 1 explicitly authorized: the authorization data AND the live policy are the HS-01 execution scope.
  if (auth.humanDecision !== c.humanDecision || auth.scope !== c.scope || auth.authorizedBy !== 'human' || typeof auth.decisionId !== 'string' || auth.decisionId === '' || policy.phase !== c.phase || policy.implementationAuthorizationScope !== c.scope || HS01_POLICY_ITEMS_REQUIRED.some((i) => !allowed.includes(i) || denied.includes(i)))
    f.add('execution_not_authorized');
  // 2
  if (ev.scenarioId !== c.scenarioId) f.add('scenario_not_approved');
  // 3 reviewed commit = executed commit
  if (typeof auth.reviewedCommitSha !== 'string' || !SHA.test(auth.reviewedCommitSha) || exe.commitSha !== auth.reviewedCommitSha) f.add('commit_mismatch');
  if (typeof ci.runId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(ci.runId) || typeof ci.runAttempt !== 'number' || !Number.isSafeInteger(ci.runAttempt) || ci.runAttempt < 1 || ci.workflow !== c.workflow || ci.event !== c.event) f.add('ci_identity_invalid');
  if (typeof runner.os !== 'string' || runner.os === '' || typeof runner.kernel !== 'string' || runner.kernel === '' || runner.image !== c.runner || typeof exe.nodeVersion !== 'string' || !/^v\d+\.\d+\.\d+$/.test(exe.nodeVersion)) f.add('runner_identity_missing');
  const cmd = rec(ev.command);
  const env = rec(cmd.env);
  if (cmd.file !== c.command.file || !sameList(cmd.args, c.command.args) || cmd.shell !== false || Object.keys(env).join(',') !== 'LC_ALL' || env.LC_ALL !== 'C') f.add('command_not_fixed');
  // 4 the real OS binding was used (data form; a binding-issued provenance token is still required in the future).
  if (rec(ev.binding).kind !== 'NODE_OS_PROCESS_BINDING') f.add('real_binding_not_proven');
  // 5 / 6 the journal is replayed here, never trusted from a field.
  const j = rec(ev.journal);
  const text = typeof j.text === 'string' ? j.text : undefined;
  const obs = rec(ev.observations);
  const expected = scenarioById(c.scenarioId)?.expectedJournal ?? [];
  if (text === undefined || j.digest !== sha256(text)) f.add('journal_digest_mismatch');
  const replay = text === undefined || typeof j.runId !== 'string' ? undefined : replayOwnershipJournal(text, j.runId);
  if (replay === undefined || !replay.ok) f.add('journal_not_replayable');
  else {
    const mine = replay.records.filter((r) => r.session === j.session);
    const r0 = mine[0];
    if (replay.records.length !== 1 || mine.length !== 1 || r0 === undefined || !r0.resolved || r0.recordId !== obs.startIntentRecordId || r0.command !== [c.command.file, ...c.command.args].join(' ') || !sameList(r0.events, expected))
      f.add('journal_resolution_not_observed');
    if (replay.unresolved.length > 0) f.add('ownership_unresolved');
  }
  // 7 / 8 / 9
  const exit = rec(obs.exit);
  if (obs.start !== 'STARTED' || obs.reap !== 'REAP_CONFIRMED' || obs.closeObserved !== true) f.add('child_not_reaped');
  if (exit.code !== 0 || 'signal' in exit) f.add('exit_not_clean');
  // A04 (final audit fix 3): (a) and (c) are required; (b) is either observed or explicitly declared NOT_PROVEN. A
  // NOT_PROVEN (b) does not fail the other HS-01 observations, and is never reported as group formation verified.
  const declaredLimits = Array.isArray(ev.limitations) ? (ev.limitations as unknown[]) : [];
  if (obs.groupConfigured !== true) f.add('group_not_configured');
  if (obs.newProcessGroup !== true && !(obs.newProcessGroup === false && declaredLimits.includes('A04_GROUP_FORMATION_NOT_PROVEN'))) f.add('new_process_group_not_observed');
  if (obs.group !== 'GONE') f.add('group_not_gone');
  if (obs.release !== 'RELEASED') f.add('handle_not_released');
  if (!Array.isArray(obs.signalsSent) || obs.signalsSent.length !== 0) f.add('unexpected_signal');
  // 10 / 11 / 12
  const cl = rec(ev.cleanup);
  if (!Array.isArray(cl.rules) || cl.rules.length !== 0 || ev.recoveryRequired !== false || ev.scenarioVerdict !== 'OBSERVED_AS_EXPECTED') f.add('cleanup_audit_failed');
  if (!Array.isArray(ev.emergencyStop) || ev.emergencyStop.length !== 0) f.add('emergency_stop_present');
  if (cl.unresolvedInMemory !== 0 || cl.unreapedChildren !== 0 || !Array.isArray(cl.uncorroborated) || cl.uncorroborated.length !== 0) f.add('ownership_unresolved');
  // 13
  const digest = realOsCandidateDigest(candidate);
  if (digest === undefined || rec(ev.integrity).digest !== digest) f.add('evidence_integrity_failed');
  const failures = Object.freeze(REAL_OS_ELIGIBILITY_RULES.filter((x) => f.has(x)));
  return Object.freeze({ contract: failures.length === 0 ? ('SATISFIED' as const) : ('NOT_SATISFIED' as const), failures });
}

export const REAL_OS_AUTHENTICITY_RULES = Object.freeze([
  'binding_observation_not_verified',
  'binding_not_hs01',
  'binding_not_real_operations',
  'event_sequence_invalid',
  'event_trace_mismatch',
  'self_declared_observation_mismatch',
  'observed_exit_not_clean',
  'exit_observation_mismatch',
  'start_identity_mismatch',
  'intent_source_not_trusted',
  'a04_claim_unsupported',
  'cwd_not_approved_root',
] as const);
export type RealOsAuthenticityRule = (typeof REAL_OS_AUTHENTICITY_RULES)[number];

// The live observation of the run (in-process objects, never deserialised data).
export interface LiveBindingObservation {
  readonly trace: unknown;
  readonly approvedRoot: string;
}

// A04 as three independent results (final audit fix 3). NOT_PROVEN is never reported as formed / verified.
export interface A04Assessment {
  readonly groupConfigured: 'OBSERVED_CONSISTENT' | 'MISSING' | 'CONTRADICTED';
  readonly groupObservedLive: 'OBSERVED_CONSISTENT' | 'NOT_PROVEN' | 'CONTRADICTED';
  readonly groupGoneAfterExit: 'OBSERVED_CONSISTENT' | 'MISSING' | 'CONTRADICTED';
}

export interface AuthenticityAssessment {
  readonly data: EligibilityAssessment;
  readonly authenticity: 'CHAIN_VERIFIED' | 'NOT_VERIFIED';
  readonly failures: readonly RealOsAuthenticityRule[];
  readonly chain: LifecycleChain | null;
  readonly a04: A04Assessment | null;
}

// Final audit fix 1: the whole event is compared (identity, order, source AND the complete detail payload), as
// canonical JSON; an event that cannot be canonicalised never matches.
const UNMATCHABLE = { n: 0 };
const chainKey = (e: unknown): string => {
  try {
    const text = canonicalJson(JSON.parse(JSON.stringify(e)));
    if (typeof text === 'string') return text;
  } catch {
    // fall through
  }
  UNMATCHABLE.n += 1;
  return `unmatchable:${UNMATCHABLE.n}`;
};

export function assessRealOsEvidenceAuthenticity(candidate: unknown, livePolicy: unknown, live?: LiveBindingObservation): AuthenticityAssessment {
  const data = assessRealOsEvidenceEligibility(candidate, livePolicy);
  const f = new Set<RealOsAuthenticityRule>();
  const ev = rec(candidate);
  const j = rec(ev.journal);
  const ci = rec(rec(ev.execution).ci);
  let chain: LifecycleChain | null = null;
  let a04: A04Assessment | null = null;
  if (live === undefined || typeof live !== 'object') f.add('binding_observation_not_verified');
  else {
    chain = assembleHs01EventChain({ trace: live.trace, journalText: typeof j.text === 'string' ? j.text : '', journalRunId: typeof j.runId === 'string' ? j.runId : '', session: typeof j.session === 'string' ? j.session : '', run: { ciRunId: typeof ci.runId === 'string' ? ci.runId : '', attempt: typeof ci.runAttempt === 'number' ? ci.runAttempt : 0 } });
    if (chain.provenance === null) f.add('binding_observation_not_verified');
    else {
      if (chain.provenance.factory !== 'HS01') f.add('binding_not_hs01');
      if (chain.provenance.operations !== 'REAL') f.add('binding_not_real_operations');
    }
    if (chain.status !== 'COMPLETE') f.add('event_sequence_invalid');
    const declared = Array.isArray(ev.events) ? (ev.events as unknown[]) : [];
    if (declared.length !== chain.events.length || declared.some((e, i) => chainKey(e) !== chainKey(chain?.events[i]))) f.add('event_trace_mismatch');
    const has = (type: string) => chain?.events.some((e) => e.type === type) === true;
    const obs = rec(ev.observations);
    if (obs.closeObserved !== has('CLOSE_OBSERVED') || (obs.reap === 'REAP_CONFIRMED') !== has('REAP_CONFIRMED') || (obs.group === 'GONE') !== chain.claims.groupGoneAfterExit || (obs.release === 'RELEASED') !== has('HANDLE_RELEASED') || (obs.start === 'STARTED') !== has('START_CONFIRMED'))
      f.add('self_declared_observation_mismatch');
    const limitations = Array.isArray(ev.limitations) ? (ev.limitations as unknown[]) : [];
    if (chain.claims.groupObservedLive === 'NOT_PROVEN' ? obs.newProcessGroup !== false || !limitations.includes('A04_GROUP_FORMATION_NOT_PROVEN') : obs.newProcessGroup !== true) f.add('a04_claim_unsupported');
    if (chain.claims.cwd === null || chain.claims.cwd !== live.approvedRoot) f.add('cwd_not_approved_root');
    // Exit: the binding's observation decides; a signal exit is never a clean exit; the candidate must equal it.
    const exitEv = chain.events.find((e) => e.type === 'EXIT_OBSERVED');
    const observedExit = exitEv === undefined ? undefined : exitEv.detail;
    if (observedExit === undefined || Object.keys(observedExit).join(',') !== 'code' || observedExit.code !== 0) f.add('observed_exit_not_clean');
    if (observedExit === undefined || chainKey(obs.exit) !== chainKey(observedExit)) f.add('exit_observation_mismatch');
    // Start identity: the record and session the binding bound, not the candidate's own numbers.
    const bound = chain.events.find((e) => e.type === 'START_INTENT_BOUND');
    if (bound === undefined || obs.startIntentRecordId !== bound.detail.recordId || j.session !== bound.detail.session) f.add('start_identity_mismatch');
    // WP1: only a journal-backed intent capability is a trusted intent source (a caller function never is).
    if (chain.claims.intentSource !== 'JOURNAL_CAPABILITY') f.add('intent_source_not_trusted');
    // A04 (a) / (b) / (c), independently.
    const cl = chain.claims;
    const configured = obs.groupConfigured === true && cl.groupConfigured ? 'OBSERVED_CONSISTENT' : obs.groupConfigured === true ? 'CONTRADICTED' : 'MISSING';
    const liveGroup = cl.groupObservedLive === 'OBSERVED' ? (obs.newProcessGroup === true ? 'OBSERVED_CONSISTENT' : 'CONTRADICTED') : obs.newProcessGroup === true ? 'CONTRADICTED' : 'NOT_PROVEN';
    const gone = obs.group === 'GONE' && cl.groupGoneAfterExit ? 'OBSERVED_CONSISTENT' : obs.group === 'GONE' ? 'CONTRADICTED' : 'MISSING';
    a04 = Object.freeze({ groupConfigured: configured, groupObservedLive: liveGroup, groupGoneAfterExit: gone });
    if (configured !== 'OBSERVED_CONSISTENT' || gone !== 'OBSERVED_CONSISTENT') f.add('a04_claim_unsupported');
  }
  const failures = Object.freeze(REAL_OS_AUTHENTICITY_RULES.filter((x) => f.has(x)));
  return Object.freeze({ data, authenticity: failures.length === 0 && data.contract === 'SATISFIED' ? ('CHAIN_VERIFIED' as const) : ('NOT_VERIFIED' as const), failures, chain, a04 });
}

// Issuance is not authorized in this scope: always REFUSED. It never returns a REAL_OS_VERIFIED object. Without the
// live binding observation, self-declared candidate data can never get past binding_observation_not_verified.
export function issueRealOsVerifiedEvidence(candidate: unknown, livePolicy: unknown, live?: LiveBindingObservation): { readonly status: 'REFUSED'; readonly reasons: readonly string[]; readonly contract: EligibilityAssessment['contract']; readonly authenticity: AuthenticityAssessment['authenticity'] } {
  const a = assessRealOsEvidenceAuthenticity(candidate, livePolicy, live);
  return Object.freeze({ status: 'REFUSED' as const, reasons: Object.freeze(['real_os_verified_issuance_not_authorized_in_this_scope', ...a.data.failures, ...a.failures]), contract: a.data.contract, authenticity: a.authenticity });
}
