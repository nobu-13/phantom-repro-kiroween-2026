// HD-0036-B1 (WP_D_PRODUCTION_BINDING_B1_CODE_ONLY): the VerifiedOwnershipView of the Watchdog driver, derived from the
// run's registry, ledger and ownership journal texts instead of an ownership the caller states (HD-0036-A2 section 4).
// Pure: it replays the three texts it is given (run-registry/v1, run-ledger/v1, ownership-journal/v1); it reads,
// writes and releases nothing.
//
//   VERIFIED    the three chains replay, the registry registered exactly this run once with this nonce, the ledger is
//               this run's and names at most this VM, every journal command is one of the existing forms for this VM.
//               The view says what the journal resolved (ALL_RESOLVED_PER_JOURNAL / NONE_RECORDED / UNCONFIRMED).
//   REFUSED     another run, another VM or another nonce: the texts are not this run's evidence. Also a request that is
//               malformed, and PRODUCTION (no production replay of real files exists in this scope).
//   HUMAN_GATE  a record missing, a torn or broken chain, a run registered twice, an unknown command, a closed run with
//               an unresolved ownership: the ownership cannot be read; only the operator decides.
// A replay that succeeds proves consistency of the texts, not who wrote them: a process with the same user's rights can
// write a consistent registry, ledger and journal (authenticity NOT_PROVEN, consistentRewrite NOT_PROVEN). The view is
// issued (WeakSet) so the driver can refuse an ownership the caller made up; issuance is not trust.
//
// HD-0036-B1-A2 (P1, Watchdog target authorization): the view is evidence about the run's CHILD processes (the journal
// records the Lima commands the Controller started), never about the Runner the Watchdog watches. A child's journal
// record (pid 777 in the tests) does not prove the ownership of the Runner (pid 4321); the Runner's heartbeat session
// (32 hex, reference-probe-heartbeat.ts) is not the Controller session of the journal (16 hex) and no artifact records
// the relation. watchdogTargetBindingRules lists why a signal to the target is not authorized by the evidence: an
// unconfirmed or unrecorded ownership, a session or pid the view does not bind, a target that is one of the children,
// and always runner_identity_source_not_verified (no independent source of the Runner's identity exists in this scope,
// RUNNER_IDENTITY_SOURCE_AVAILABLE false). The list is never empty here: the driver therefore never requests a signal.
import { createHash } from 'node:crypto';
import { replayLedgerText } from './ledger.ts';
import { VM_NAME_PATTERN, vmNameFor } from './lima-command.ts';
import { replayOwnershipJournal } from './ownership-journal.ts';
import { classifyJournalCommand, replayRegistryChain } from './reference-probe-evidence-audit.ts';

export const RUNNER_IDENTITY_SOURCE_AVAILABLE = false as const;
export const VERIFIED_OWNERSHIP_VIEW_SCHEMA = 'phantom-repro/reference-probe-verified-ownership-view/v1' as const;
export interface VerifiedOwnershipView {
  readonly schema: typeof VERIFIED_OWNERSHIP_VIEW_SCHEMA;
  readonly origin: 'TEST';
  readonly runId: string;
  readonly vmName: string;
  readonly nonceDigest: string;
  readonly registrySha256: string;
  readonly ledgerSha256: string;
  readonly journalSha256: string;
  readonly records: readonly { readonly session: string; readonly recordId: number; readonly attempt: number; readonly pid: number | null; readonly resolved: boolean }[];
  readonly unresolved: number;
  readonly ownership: 'ALL_RESOLVED_PER_JOURNAL' | 'NONE_RECORDED' | 'UNCONFIRMED';
  // HD-0036-B1-A3: what ownership speaks about: the journal's child processes only. NONE_RECORDED is "no record in the
  // journal", ALL_RESOLVED_PER_JOURNAL "every recorded child resolved"; neither is the Runner's end, a reap, a gone
  // process group or the absence of a VM residue (runnerEnd NOT_PROVEN).
  readonly ownershipScope: 'JOURNAL_CHILD_PROCESSES';
  readonly runnerEnd: 'NOT_PROVEN';
  readonly replay: 'CHAINS_CONSISTENT';
  readonly authenticity: 'NOT_PROVEN';
  readonly consistentRewrite: 'NOT_PROVEN';
}
export type OwnershipViewResult =
  | { readonly status: 'VERIFIED'; readonly view: VerifiedOwnershipView }
  | { readonly status: 'REFUSED' | 'HUMAN_GATE'; readonly rules: readonly string[] };
export interface OwnershipViewInput {
  readonly origin: unknown;
  readonly registryText: unknown;
  readonly ledgerText: unknown;
  readonly journalText: unknown;
  readonly runId: unknown;
  readonly vmName: unknown;
  readonly nonceDigest: unknown;
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const NONCE_DIGEST = /^sha256:[0-9a-f]{64}$/;
const sha256Hex = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
const VIEWS = new WeakSet<object>();
export function isVerifiedOwnershipView(v: unknown): v is VerifiedOwnershipView {
  return typeof v === 'object' && v !== null && VIEWS.has(v);
}

export function deriveVerifiedOwnershipView(input: OwnershipViewInput): OwnershipViewResult {
  const refused = (rules: readonly string[]): OwnershipViewResult => Object.freeze({ status: 'REFUSED' as const, rules: Object.freeze([...new Set(rules)]) });
  const gate = (rules: readonly string[]): OwnershipViewResult => Object.freeze({ status: 'HUMAN_GATE' as const, rules: Object.freeze([...new Set(rules)]) });
  try {
    const i = (typeof input === 'object' && input !== null ? input : {}) as Partial<OwnershipViewInput>;
    if (i.origin === 'PRODUCTION') return refused(['production_ownership_view_not_bound']);
    if (i.origin !== 'TEST') return refused(['ownership_view_origin_unknown']);
    const { runId, vmName, nonceDigest } = i;
    if (typeof runId !== 'string' || !RUN_ID.test(runId) || typeof vmName !== 'string' || !VM_NAME_PATTERN.test(vmName) || typeof nonceDigest !== 'string' || !NONCE_DIGEST.test(nonceDigest))
      return refused(['ownership_view_request_invalid']);
    const missing = (['registryText', 'ledgerText', 'journalText'] as const).filter((k) => typeof i[k] !== 'string').map((k) => `${k.replace('Text', '')}_record_missing`);
    if (missing.length > 0) return gate(missing);
    const registryText = i.registryText as string;
    const ledgerText = i.ledgerText as string;
    const journalText = i.journalText as string;
    // The registry: this run registered exactly once, with this nonce.
    const reg = replayRegistryChain(registryText);
    if (!reg.ok) return gate([`registry_${reg.rule}`]);
    if (reg.tailBytes > 0) return gate(['registry_torn_tail']);
    const registrations = reg.lines.filter((l) => (l.kind === 'RUN_REGISTERED' || l.kind === 'RUN_REGISTERED_AT') && typeof l.data.nonce === 'string');
    const mine = registrations.filter((l) => l.data.runId === runId);
    if (mine.length === 0) return refused(['run_not_registered']);
    if (mine.length > 1) return gate(['run_registered_more_than_once']);
    if (`sha256:${sha256Hex(mine[0]!.data.nonce as string)}` !== nonceDigest) return refused(['nonce_not_this_run']);
    // The ledger: this run's, at most this VM.
    const ledger = replayLedgerText(ledgerText);
    if (!ledger.ok) return gate([`ledger_${ledger.rule}`]);
    if (ledger.tailPartialBytes > 0) return gate(['ledger_torn_tail']);
    if (ledger.view.runId !== runId) return refused(['ledger_other_run']);
    if (ledger.view.resources.some((r) => vmNameFor(r.resourceId) !== vmName)) return refused(['ledger_other_vm']);
    if (ledger.view.resources.length > 1) return gate(['ledger_more_than_one_vm']);
    // The journal: this run's, every command one of the existing forms for this VM.
    const journal = replayOwnershipJournal(journalText, runId);
    if (!journal.ok) return journal.rule === 'ownership_journal_run_mismatch' ? refused(['journal_other_run']) : gate([journal.rule]);
    for (const r of journal.records) {
      const k = classifyJournalCommand(r.command);
      if (k.form === 'UNKNOWN_OPERATION' || k.form === 'MALFORMED') return gate(['journal_command_unknown']);
      if (k.vm !== undefined && k.vm !== vmName) return refused(['journal_other_vm']);
    }
    const unresolved = journal.unresolved.length;
    const closed = reg.lines.some((l) => l.kind === 'RUN_CLOSED' && l.data.runId === runId);
    if (closed && unresolved > 0) return gate(['closed_run_with_unresolved_ownership']);
    const view: VerifiedOwnershipView = Object.freeze({
      schema: VERIFIED_OWNERSHIP_VIEW_SCHEMA, origin: 'TEST' as const, runId, vmName, nonceDigest,
      registrySha256: sha256Hex(registryText), ledgerSha256: sha256Hex(ledgerText), journalSha256: sha256Hex(journalText),
      records: Object.freeze(journal.records.map((r) => Object.freeze({ session: r.session, recordId: r.recordId, attempt: r.attempt, pid: r.pid ?? null, resolved: r.resolved }))),
      unresolved, ownership: journal.records.length === 0 ? 'NONE_RECORDED' as const : unresolved > 0 ? 'UNCONFIRMED' as const : 'ALL_RESOLVED_PER_JOURNAL' as const,
      ownershipScope: 'JOURNAL_CHILD_PROCESSES' as const, runnerEnd: 'NOT_PROVEN' as const,
      replay: 'CHAINS_CONSISTENT' as const, authenticity: 'NOT_PROVEN' as const, consistentRewrite: 'NOT_PROVEN' as const,
    });
    VIEWS.add(view);
    return Object.freeze({ status: 'VERIFIED' as const, view });
  } catch {
    return gate(['ownership_view_internal_error']);
  }
}

// HD-0036-B1-A2: the reasons the evidence does not authorize a signal to the Watchdog's target (never empty in this
// scope). The view's chain replay and its issuance prove neither the Runner's identity nor its tie to the run.
export function watchdogTargetBindingRules(view: unknown, target: { readonly runId: unknown; readonly vmName: unknown; readonly session: unknown; readonly pid: unknown }): readonly string[] {
  const rules: string[] = [];
  if (!isVerifiedOwnershipView(view)) return Object.freeze(['ownership_view_not_verified', 'runner_identity_source_not_verified']);
  if (view.runId !== target?.runId || view.vmName !== target?.vmName) rules.push('ownership_view_mismatch');
  if (view.ownership === 'UNCONFIRMED') rules.push('ownership_unconfirmed');
  if (view.ownership === 'NONE_RECORDED') rules.push('runner_ownership_not_recorded');
  // The journal sessions are the Controller's; the target's session must be one the evidence names (it never is today).
  if (!view.records.some((r) => r.session === target?.session)) rules.push('watchdog_session_not_bound_to_view');
  // A pid the journal names is a child process, not the Runner; a pid it does not name is not bound to the run at all.
  if (view.records.some((r) => r.pid !== null && r.pid === target?.pid)) rules.push('watchdog_target_is_journal_child');
  else rules.push('watchdog_target_not_bound_to_run');
  const available: boolean = RUNNER_IDENTITY_SOURCE_AVAILABLE;
  if (!available) rules.push('runner_identity_source_not_verified');
  return Object.freeze(rules);
}
