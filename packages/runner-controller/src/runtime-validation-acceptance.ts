// Stage 2B WP7 (HD-0001): post-execution acceptance of RUNTIME_VALIDATION_1VM, verification only. Nothing here runs,
// creates or deletes anything; it judges an execution record.
//
// Separation (each is its own object, checked here, never merged):
//   execution authorization  the issued grant (runtimeValidationGrantBindings: signed bindings, verifying anchor, clock)
//   admission                the issued admission (isAdmittedRuntimeValidation: run id, verified VM config digest)
//   execution record         an issued record: PRODUCTION records only by the future reviewed production entry (WP6;
//                            there is NO production issuer in this scope), TEST records only for src/testing/
//   guest observations       the raw Agent response text, re-parsed and re-assessed here (WP4 / WP4-P1); the Agent's
//                            statuses and rules are never used as results
//   final acceptance         POST_EXECUTION_ITEMS, each VERIFIED / NOT_VERIFIED / NOT_RUN, decided here
// Fail closed: a missing, forged, contradictory, stale, fabricated or incomplete record is NOT_ACCEPTED; without an
// executed trial every item stays NOT_RUN. Configured limits are never read as measured values: every measured value
// comes from the guest's measured section and must be present.
import { computeExecutionIntegrityManifest } from './code-integrity.ts';
import { checkInstanceConfig, VM_NAME_PATTERN } from './lima-command.ts';
import { STAGE_2B_RUNTIME_IDENTITY, runtimeValidationGrantBindings, runtimeValidationGrantState } from './runtime-validation-authorization.ts';
import { isAdmittedRuntimeValidation, isProductionAdmission } from './runtime-validation-entry.ts';
import {
  RV_GUEST_TRIAL_LIMITS, assessRuntimeValidationTrial, buildRuntimeValidationAgentRequest, parseRuntimeValidationAgentResponse, type RuntimeValidationTrialAssessment,
} from './runtime-validation-guest.ts';
import { POST_EXECUTION_ITEMS, type PostExecutionItem } from './runtime-validation-readiness.ts';
import { RUNTIME_VALIDATION_WORKLOAD } from './runtime-validation-workload.ts';

export interface RuntimeValidationExecutionRecordInput {
  readonly runId: string;
  readonly grant: unknown;
  readonly admission: unknown;
  readonly guest: unknown;
  readonly trialId: string;
  readonly agentRequestDigest: string;
  readonly agentResponseText: string;
  readonly integrity: { readonly auditedCommitSha: string; readonly integrityManifestDigest: string };
  readonly runtime: Readonly<Record<string, string>>;
  readonly vm: {
    readonly name: string; readonly ledgerName: string; readonly listedName: string; readonly created: boolean; readonly createdCount: number;
    readonly observedConfig: unknown; readonly publishedConfigDigest: string; readonly deleteConfirmed: boolean;
  };
  readonly cleanup: {
    readonly residualVms: readonly string[]; readonly residualUnits: readonly string[]; readonly residualProcesses: number;
    readonly ledgerClosedCleaned: boolean; readonly registryRunClosed: boolean;
  };
}
export interface RuntimeValidationExecutionRecord extends RuntimeValidationExecutionRecordInput { readonly origin: 'PRODUCTION' | 'TEST' }

// Production records: no issuer exists in this scope (WP6 adds one, under its own review). TEST records: only
// issueTestExecutionRecordForTests (src/testing/ re-exports it; no production module names it).
const PRODUCTION_RECORDS = new WeakSet<object>();
const TEST_RECORDS = new WeakSet<object>();

// Plain data is copied and frozen at issuance (a holder cannot change it afterwards); the grant, admission and guest
// are kept by reference (their issued identity is what is checked).
function freezeData<T>(v: T): T {
  if (Array.isArray(v)) return Object.freeze(v.map((x) => freezeData(x))) as T;
  if (typeof v === 'object' && v !== null) return Object.freeze(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, freezeData(x)]))) as T;
  return v;
}
function issue(origin: 'PRODUCTION' | 'TEST', input: RuntimeValidationExecutionRecordInput, set: WeakSet<object>): RuntimeValidationExecutionRecord {
  const { grant, admission, guest, ...data } = input;
  const record = Object.freeze({ ...freezeData(data), grant, admission, guest, origin });
  set.add(record);
  return record;
}
export function issueTestExecutionRecordForTests(input: RuntimeValidationExecutionRecordInput): RuntimeValidationExecutionRecord {
  return issue('TEST', input, TEST_RECORDS);
}
export function isProductionExecutionRecord(v: unknown): v is RuntimeValidationExecutionRecord {
  return typeof v === 'object' && v !== null && PRODUCTION_RECORDS.has(v);
}
function isTestExecutionRecord(v: unknown): v is RuntimeValidationExecutionRecord {
  return typeof v === 'object' && v !== null && TEST_RECORDS.has(v);
}

export type PostItemStatus = 'VERIFIED' | 'NOT_VERIFIED' | 'NOT_RUN';
export interface RuntimeValidationAcceptance {
  readonly decision: 'ACCEPTED' | 'NOT_ACCEPTED';
  readonly origin: 'PRODUCTION' | 'TEST' | 'NONE';
  // True only for a PRODUCTION record that was ACCEPTED (impossible in this scope: no production record exists).
  readonly productionAcceptance: boolean;
  readonly items: readonly { readonly item: PostExecutionItem; readonly method: string; readonly status: PostItemStatus; readonly basis: string }[];
  readonly rules: readonly string[];
}

const ITEMS = POST_EXECUTION_ITEMS;
function result(origin: RuntimeValidationAcceptance['origin'], statuses: Partial<Record<PostExecutionItem, { status: PostItemStatus; basis: string }>>, rules: readonly string[]): RuntimeValidationAcceptance {
  const items = ITEMS.map(([item, method]) => Object.freeze({ item, method, status: statuses[item]?.status ?? ('NOT_RUN' as const), basis: statuses[item]?.basis ?? 'no executed trial' }));
  const accepted = rules.length === 0 && items.every((i) => i.status === 'VERIFIED');
  return Object.freeze({ decision: accepted ? ('ACCEPTED' as const) : ('NOT_ACCEPTED' as const), origin, productionAcceptance: accepted && origin === 'PRODUCTION', items: Object.freeze(items), rules: Object.freeze([...new Set(rules)]) });
}
const notRunAll = (origin: RuntimeValidationAcceptance['origin'], rules: string[]) => result(origin, {}, rules);

const isNat = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isStrList = (v: unknown): v is readonly string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

// The bindings every observation must share. Any failure: nothing is accepted.
function bindingRules(r: RuntimeValidationExecutionRecord, repositoryRoot: string | undefined, production: boolean): string[] {
  const rules: string[] = [];
  const b = runtimeValidationGrantBindings(r.grant);
  if (b === undefined) return ['authorization_not_issued'];
  if (runtimeValidationGrantState(r.grant) !== 'CLAIMED') rules.push('authorization_not_claimed_for_execution');
  const g = r.grant as { runId?: unknown; nonce?: unknown };
  if (!isAdmittedRuntimeValidation(r.admission)) return [...rules, 'admission_not_issued'];
  if (production && !isProductionAdmission(r.admission)) rules.push('admission_not_production');
  const a = r.admission as { runId: string; nonce: string; vmConfigDigest: string };
  if (typeof r.runId !== 'string' || r.runId !== g.runId || r.runId !== a.runId || a.nonce !== g.nonce) rules.push('run_id_mismatch');
  if (r.trialId !== `${r.runId}-trial-0`) rules.push('trial_not_of_run');
  // Audited commit and integrity manifest: as signed, and (when the repository is given) still the live code.
  if (r.integrity?.auditedCommitSha !== b.expected.auditedCommitSha || r.integrity?.integrityManifestDigest !== b.expected.integrityManifestDigest) rules.push('integrity_not_signed_value');
  if (repositoryRoot !== undefined) {
    const m = computeExecutionIntegrityManifest(repositoryRoot);
    if (!m.ok || m.digest !== b.expected.integrityManifestDigest) rules.push('integrity_stale_or_changed');
  } else if (production) rules.push('integrity_not_rechecked');
  // Runtime identity, workload and guest Agent digests.
  const runtime = { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: b.expected.guestImageSha256 };
  if (JSON.stringify(Object.entries(r.runtime ?? {}).sort()) !== JSON.stringify(Object.entries(runtime).sort())) rules.push('runtime_identity_mismatch');
  if (b.expected.workloadDigest !== RUNTIME_VALIDATION_WORKLOAD.digest) rules.push('workload_digest_not_reviewed');
  // The Agent request for this trial is rebuilt here (reviewed workload, approved limits): its digest must match.
  const req = buildRuntimeValidationAgentRequest(r.trialId);
  if (!req.ok || req.digest !== r.agentRequestDigest) rules.push('agent_request_not_reviewed');
  // VM configuration digest and VM identity.
  if (typeof a.vmConfigDigest !== 'string' || r.vm?.publishedConfigDigest !== a.vmConfigDigest) rules.push('vm_config_digest_mismatch');
  if (typeof r.vm?.name !== 'string' || !VM_NAME_PATTERN.test(r.vm.name) || r.vm.ledgerName !== r.vm.name || r.vm.listedName !== r.vm.name) rules.push('vm_identity_mismatch');
  return rules;
}

// Shared by the production acceptance (entry) and the test path. allowTest: TEST records may be judged (their result
// is never productionAcceptance).
export function evaluateRuntimeValidationAcceptance(record: unknown, options: { readonly allowTest?: boolean; readonly repositoryRoot?: string } = {}): RuntimeValidationAcceptance {
  const production = isProductionExecutionRecord(record);
  if (!production && !isTestExecutionRecord(record)) return notRunAll('NONE', ['execution_record_absent']);
  if (!production && options.allowTest !== true) return notRunAll('NONE', ['execution_record_not_production']);
  const r = record as RuntimeValidationExecutionRecord;
  const origin = production ? 'PRODUCTION' : 'TEST';
  const binding = bindingRules(r, options.repositoryRoot, production);
  if (binding.length > 0) return notRunAll(origin, binding);
  // Guest observations: re-parsed and re-assessed from the raw text for exactly this request.
  const parsed = parseRuntimeValidationAgentResponse(r.agentResponseText, { trialId: r.trialId, requestDigest: r.agentRequestDigest });
  if (!parsed.ok) return notRunAll(origin, parsed.rules.map((x) => `guest_response_${x}`));
  const assessment: RuntimeValidationTrialAssessment = assessRuntimeValidationTrial(r.guest, parsed);
  const resp = parsed.response;
  const rules: string[] = [];
  if (production) rules.push('production_guest_authority_absent'); // no production guest authority exists (HG-WP4-2)
  else if (assessment.guestAuthority !== 'TEST_DOUBLE') rules.push('guest_not_authorized');
  // Execution occurrence: without a started trial, nothing is verified (NOT_RUN).
  if (!resp.started) return notRunAll(origin, [...rules, 'trial_not_started']);
  const s: Partial<Record<PostExecutionItem, { status: PostItemStatus; basis: string }>> = {};
  const set = (item: PostExecutionItem, failures: string[], ok: string) => {
    s[item] = failures.length === 0 ? { status: 'VERIFIED', basis: ok } : { status: 'NOT_VERIFIED', basis: failures.join(',') };
    rules.push(...failures);
  };
  // Resource enforcement: controls before and after (recomputed), and measured usage present and inside the limits.
  const m = resp.measured;
  const res: string[] = [];
  if (!assessment.controlsBeforeRun.verified) res.push('resource_controls_not_verified_before_run');
  if (!assessment.controlsAfterRun.verified) res.push('resource_controls_not_verified_after_run');
  for (const k of ['memoryPeakBytes', 'pidsPeak', 'cpuUsageUsec', 'oomKills', 'pidsMaxEvents'] as const) if (!isNat(m[k])) res.push(`measured_${k}_absent`);
  if (isNat(m.memoryPeakBytes) && m.memoryPeakBytes > RV_GUEST_TRIAL_LIMITS.memoryMiB * 1024 * 1024) res.push('measured_memory_over_limit');
  if (isNat(m.pidsPeak) && m.pidsPeak > RV_GUEST_TRIAL_LIMITS.pids) res.push('measured_pids_over_limit');
  if (isNat(m.oomKills) && m.oomKills !== 0) res.push('measured_oom_kill');
  if (isNat(m.pidsMaxEvents) && m.pidsMaxEvents !== 0) res.push('measured_pids_limit_hit');
  if (isNat(m.cpuUsageUsec) && m.cpuUsageUsec === 0) res.push('measured_cpu_usage_zero');
  set('resource_enforcement_effective', res, 'controls verified before and after; measured memory, pids and cpu inside the limits');
  // Network isolation: the namespace and egress controls after the run (already in the control set) and a measured
  // zero egress counter; the workload's own loopback-only check is part of its SUCCESS output.
  const net: string[] = [];
  const after = new Map(assessment.controlsAfterRun.controls.map((c) => [c.name, c.status]));
  for (const n of ['netns.links', 'netns.lo', 'netns.routes', 'nft.ruleset', 'nft.egress.packets'] as const) if (after.get(n) !== 'VERIFIED') net.push(`network_control_${n}_not_verified`);
  if (!isNat(m.egressPackets)) net.push('measured_egress_absent');
  else if (m.egressPackets !== 0) net.push('measured_egress_nonzero');
  set('network_denial_effective', net, 'loopback-only namespace, drop table and zero egress counter after the run');
  // VM lifecycle and cleanup: exactly one VM created, its configuration checked, deleted and confirmed; no residue.
  const vm: string[] = [];
  if (r.vm.created !== true || r.vm.createdCount !== 1) vm.push('vm_not_exactly_one_created');
  const cfg = checkInstanceConfig(r.vm.observedConfig);
  if (!cfg.ok) vm.push('vm_observed_config_not_isolated');
  if (r.vm.deleteConfirmed !== true) vm.push('vm_delete_not_confirmed');
  if (!isStrList(r.cleanup.residualVms) || r.cleanup.residualVms.length !== 0) vm.push('residual_vm');
  if (!isStrList(r.cleanup.residualUnits) || r.cleanup.residualUnits.length !== 0) vm.push('residual_unit');
  if (!isNat(r.cleanup.residualProcesses) || r.cleanup.residualProcesses !== 0) vm.push('residual_process');
  if (!resp.unitRemoved) vm.push('unit_not_removed');
  if (r.cleanup.ledgerClosedCleaned !== true) vm.push('ledger_not_closed_cleaned');
  if (r.cleanup.registryRunClosed !== true) vm.push('registry_run_not_closed');
  set('vm_lifecycle_and_cleanup', vm, 'one VM, isolated observed configuration, deletion confirmed, no residual VM / unit / process, ledger and registry closed');
  // Evidence completeness: nothing truncated, every section present, no guest-side rule taken as evidence.
  const ev: string[] = [];
  if (resp.stdout.truncated || resp.stderr.truncated || resp.events.outputLimitHit) ev.push('evidence_truncated');
  if (assessment.controlsBeforeRun.controls.length !== assessment.controlsAfterRun.controls.length || assessment.controlsBeforeRun.controls.length === 0) ev.push('control_evidence_incomplete');
  if (assessment.measured === null) ev.push('measured_evidence_absent');
  set('evidence_complete', ev, 'every mandatory observation present and untruncated');
  // Runtime acceptance: the workload outcome recomputed from the raw output (WP3 contract) and every item above.
  const acc: string[] = [];
  if (assessment.workloadOutcome !== 'SUCCESS') acc.push(`workload_outcome_${String(assessment.workloadOutcome).toLowerCase()}`);
  if (!resp.runtimeVerified) acc.push('runtime_not_verified');
  if (!resp.workloadVerified) acc.push('workload_not_verified');
  for (const [item] of ITEMS) if (item !== 'runtime_acceptance' && s[item]?.status !== 'VERIFIED') acc.push(`item_not_verified:${item}`);
  set('runtime_acceptance', acc, 'workload SUCCESS (recomputed) and every post-execution item verified');
  return result(origin, s, rules);
}
