// Stage 2B WP5 (HD-0001): sanitized evidence summary of RUNTIME_VALIDATION_1VM. Pure: builds, serializes, reads and
// validates a closed summary. It has no file I/O (no durable writer exists in this scope; EVIDENCE_WRITER_AVAILABLE
// stays false), runs nothing and publishes nothing.
//
// Four layers, never merged:
//   private raw execution evidence  the issued execution record (raw Agent response, VM names, observed configuration,
//                                   private paths). Never copied into the summary; referenced only by digests.
//   independently verified facts    what the Controller recomputes: the acceptance (WP7) and the re-parsed response
//   sanitized summary               this closed, versioned, canonical document: allowlisted fields only
//   acceptance decision             reported inside the summary as data; the summary confers no authority
// Allowlisting: every field is closed (exact key sets), every string is an enum, a digest or a pattern-checked code.
// There is no free-text field. A deny scan of the serialized text runs in addition (defence in depth), never instead.
// Fail closed: an invalid, unknown, oversized, contradictory or provenance-less summary reads as NOT_VERIFIED.
import { createHash } from 'node:crypto';
import { canonicalJson, canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import { evaluateRuntimeValidationAcceptance, isProductionExecutionRecord, type RuntimeValidationAcceptance, type RuntimeValidationExecutionRecord } from './runtime-validation-acceptance.ts';
import { STAGE_2B_RUNTIME_IDENTITY, runtimeValidationGrantBindings } from './runtime-validation-authorization.ts';
import { RV_GUEST_TRIAL_LIMITS, assessRuntimeValidationTrial, parseRuntimeValidationAgentResponse } from './runtime-validation-guest.ts';
import { POST_EXECUTION_ITEMS } from './runtime-validation-readiness.ts';

export const SANITIZED_SUMMARY_FORMAT = 'phantom-repro/stage2b-runtime-validation-sanitized-summary/v1' as const;
const BODY_FORMAT = 'phantom-repro/stage2b-runtime-validation-sanitized-summary-body/v1' as const;
const RUN_REF_DOMAIN = 'phantom-repro/stage2b-run-ref/v1' as const;
export const SANITIZED_SUMMARY_MAX_BYTES = 16384;
const MAX_RULE_CODES = 64;

export type EvidenceClass = 'SYNTHETIC_TEST' | 'PRODUCTION_RUNTIME_VALIDATION';
const EXECUTION_CLAIM = Object.freeze({
  SYNTHETIC_TEST: 'NO_REAL_EXECUTION_SYNTHETIC_RECORD',
  PRODUCTION_RUNTIME_VALIDATION: 'PRODUCTION_ENTRY_RECORD_NOT_INDEPENDENTLY_PROVEN',
} as const);
const VERIFIER_PATH = Object.freeze({ SYNTHETIC_TEST: 'TEST_VERIFIER', PRODUCTION_RUNTIME_VALIDATION: 'PRODUCTION_VERIFIER' } as const);
// Constant: a summary never authorizes, approves, accepts for production or shares anything.
const AUTHORITY = Object.freeze({ executionAuthorization: 'NONE', approval: 'NONE', productionAcceptance: 'NONE', sharing: 'NOT_APPROVED' } as const);
const COMMON_LIMITATIONS = [
  'CLEANUP_FACTS_REPORTED_BY_EXECUTION_RECORD', // HG-WP7-2: collected by the future production entry, not independent
  'FRESHNESS_NOT_ESTABLISHED', // HG-WP7-4: no clock is read; replay of an old summary is not detected
  'GUEST_MEASUREMENTS_NOT_INDEPENDENT', // WP4-P2: measured values are guest reports, parsed and bounded by the Controller
  'NOT_MEASURED_VERIFICATION_EVIDENCE', // Policy: measured_evidence_* and measured_pass stay Denied
  'RUN_REF_IS_GUESSABLE_PSEUDONYM',
  'SHARING_NOT_APPROVED',
  'SUMMARY_CONFERS_NO_AUTHORITY',
  'SUMMARY_NOT_SIGNED_DIGEST_PIN_REQUIRED',
] as const;
export const REQUIRED_LIMITATIONS: Readonly<Record<EvidenceClass, readonly string[]>> = Object.freeze({
  SYNTHETIC_TEST: Object.freeze([...COMMON_LIMITATIONS, 'SYNTHETIC_TEST_DATA_NO_REAL_EXECUTION'].sort()),
  PRODUCTION_RUNTIME_VALIDATION: Object.freeze([...COMMON_LIMITATIONS, 'PRODUCTION_GUEST_AUTHORITY_ABSENT'].sort()),
});
const PROVENANCE = Object.freeze({
  artifacts: 'SIGNED_AUTHORIZATION_AND_CONTROLLER_BINDING',
  workload: 'CONTROLLER_RECOMPUTED',
  resourceUsage: 'GUEST_REPORTED_CONTROLLER_PARSED',
  configuredLimits: 'APPROVED_CONFIGURATION_NOT_MEASURED',
  cleanup: 'EXECUTION_RECORD_REPORTED',
  evidence: 'CONTROLLER_PARSED',
  acceptance: 'CONTROLLER_RECOMPUTED',
} as const);
const ITEM_STATUSES = ['VERIFIED', 'NOT_VERIFIED', 'NOT_RUN'] as const;
const WORKLOAD_OUTCOMES = ['SUCCESS', 'FAILURE', 'ERROR', 'TIMEOUT', 'INVALID', 'CANCELLED', 'NOT_RUN'] as const;
const MEASURES = ['cpuUsageUsec', 'egressPackets', 'memoryPeakBytes', 'oomKills', 'pidsMaxEvents', 'pidsPeak'] as const;
const LIMIT_KEYS = ['cpuPercent', 'diskMiB', 'memoryMiB', 'pids', 'trialWallMs'] as const;

const SHA256 = /^sha256:[0-9a-f]{64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const EIM = /^eim-v2:sha256:[0-9a-f]{64}$/;
const RULE_CODE = /^[a-z0-9][a-zA-Z0-9_.:-]{0,95}$/;
// Closed vocabulary of rule codes: exactly the codes the WP7 acceptance and the WP4 / WP4-P1 response parser can
// produce. A code outside it (a new rule, or text smuggled into a forged summary) is refused, never passed through.
const GUEST_PARSE_RULES = ['response_cleanup_invalid', 'response_controls_invalid', 'response_events_invalid', 'response_exit_invalid', 'response_format_unsupported', 'response_framing_invalid',
  'response_measured_invalid', 'response_not_for_request', 'response_not_json', 'response_not_started_has_output', 'response_schema_invalid', 'response_stream_invalid'];
const CONTROL_REPORT_RULES = ['configured_controls_not_approved_plan', 'control_entry_count_invalid', 'control_entry_duplicated', 'control_entry_expected_not_plan', 'control_entry_malformed',
  'control_entry_missing', 'control_entry_order_invalid', 'control_entry_unexpected', 'control_report_schema_invalid', 'control_status_contradicts_observation', 'control_verified_contradicts_observation'];
const NETWORK_CONTROLS = ['netns.links', 'netns.lo', 'netns.routes', 'nft.ruleset', 'nft.egress.packets'];
const RULE_CODE_VOCABULARY: ReadonlySet<string> = new Set([
  'execution_record_absent', 'execution_record_not_production', 'authorization_not_issued', 'authorization_not_claimed_for_execution', 'admission_not_issued', 'admission_not_production',
  'run_id_mismatch', 'trial_not_of_run', 'integrity_not_signed_value', 'integrity_stale_or_changed', 'integrity_not_rechecked', 'runtime_identity_mismatch', 'workload_digest_not_reviewed',
  'agent_request_not_reviewed', 'vm_config_digest_mismatch', 'vm_identity_mismatch', 'production_guest_authority_absent', 'guest_not_authorized', 'trial_not_started',
  'resource_controls_not_verified_before_run', 'resource_controls_not_verified_after_run', 'measured_memory_over_limit', 'measured_pids_over_limit', 'measured_oom_kill',
  'measured_pids_limit_hit', 'measured_cpu_usage_zero', 'measured_egress_absent', 'measured_egress_nonzero', 'vm_not_exactly_one_created', 'vm_observed_config_not_isolated',
  'vm_delete_not_confirmed', 'residual_vm', 'residual_unit', 'residual_process', 'unit_not_removed', 'ledger_not_closed_cleaned', 'registry_run_not_closed', 'evidence_truncated',
  'control_evidence_incomplete', 'measured_evidence_absent', 'runtime_not_verified', 'workload_not_verified',
  ...['memoryPeakBytes', 'pidsPeak', 'cpuUsageUsec', 'oomKills', 'pidsMaxEvents'].map((k) => `measured_${k}_absent`),
  ...NETWORK_CONTROLS.map((n) => `network_control_${n}_not_verified`),
  ...['failure', 'error', 'timeout', 'invalid', 'cancelled', 'not_run'].map((x) => `workload_outcome_${x}`),
  ...POST_EXECUTION_ITEMS.map(([i]) => `item_not_verified:${i}`),
  ...GUEST_PARSE_RULES.map((x) => `guest_response_${x}`),
  ...CONTROL_REPORT_RULES.flatMap((x) => [`guest_response_before_run_${x}`, `guest_response_after_run_${x}`]),
]);
const isRuleCode = (x: unknown): x is string => typeof x === 'string' && RULE_CODE.test(x) && RULE_CODE_VOCABULARY.has(x);

// --- deny scan (defence in depth; the closed schema is the primary control) ---
const FORBIDDEN_TEXT: readonly RegExp[] = [
  /\/Users\//, /\/home\//, /\/private\//, /\/tmp\//, /\/var\//, /\/Volumes\//, /\/root\//, /~\//, /\\/, /@/, /\.local\b/i, /\.lan\b/i, /\.internal\b/i,
  /PRIVATE[ _]KEY/, /-----BEGIN/, /\bAKIA[0-9A-Z]{12,}/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bxox[abprs]-/, /password|passwd|secret|credential|bearer|signatureBase64|nonce/i,
];
function longOpaqueRun(text: string): boolean {
  for (const m of text.matchAll(/[A-Za-z0-9+/=]{40,}/g)) if (!/^[0-9a-f]+$/.test(m[0])) return true;
  return false;
}
export function scanSanitizedText(text: string, needles: readonly string[] = []): string[] {
  const rules: string[] = [];
  if (FORBIDDEN_TEXT.some((re) => re.test(text))) rules.push('summary_forbidden_text');
  if (longOpaqueRun(text)) rules.push('summary_opaque_payload');
  // Private values known to the builder: only those that cannot be confused with a published hex digest.
  for (const n of needles) if (n.length >= 4 && /[^0-9a-f]/.test(n) && text.includes(n)) { rules.push('summary_private_value_leak'); break; }
  return rules;
}

// --- build (from an issued execution record only) ---
export type SanitizedBuild =
  | { readonly ok: true; readonly text: string; readonly digest: string; readonly evidenceClass: EvidenceClass; readonly acceptance: RuntimeValidationAcceptance }
  | { readonly ok: false; readonly rules: readonly string[] };
const fail = (...rules: string[]): SanitizedBuild => Object.freeze({ ok: false as const, rules: Object.freeze(rules) });
const isNat = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const sha256Text = (t: string) => `sha256:${createHash('sha256').update(t, 'utf8').digest('hex')}`;
const strList = (v: unknown): v is readonly string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

function privateNeedles(r: RuntimeValidationExecutionRecord): string[] {
  const out: string[] = [r.runId, r.trialId, r.vm?.name, r.vm?.ledgerName, r.vm?.listedName].filter((x): x is string => typeof x === 'string');
  const b = runtimeValidationGrantBindings(r.grant);
  if (b !== undefined) out.push(b.expected.privateDataRoot);
  for (const holder of [r.grant, r.admission]) {
    if (typeof holder !== 'object' || holder === null) continue;
    for (const k of ['nonce', 'privateDataRoot', 'limaHome', 'decisionId', 'keyId']) {
      const v = (holder as Record<string, unknown>)[k];
      if (typeof v === 'string') out.push(v);
    }
  }
  if (typeof r.agentResponseText === 'string') {
    const parsed = parseRuntimeValidationAgentResponse(r.agentResponseText, { trialId: r.trialId, requestDigest: r.agentRequestDigest });
    if (parsed.ok) for (const s of [parsed.response.stdout, parsed.response.stderr]) {
      if (s.bytes.length >= 8) { out.push(Buffer.from(s.bytes).toString('base64')); out.push(new TextDecoder().decode(s.bytes).trim()); }
    }
  }
  return out.filter((x) => x.length > 0);
}

// Shared by the production builder and the test path (src/testing/ only passes allowTest; as in WP7, a TEST record
// always gives a SYNTHETIC_TEST summary and never a production one).
export function buildSanitizedSummaryCore(record: unknown, options: { readonly allowTest?: boolean; readonly repositoryRoot?: string }): SanitizedBuild {
  const acceptance = evaluateRuntimeValidationAcceptance(record, options);
  if (acceptance.origin === 'NONE') return fail(...acceptance.rules);
  const r = record as RuntimeValidationExecutionRecord;
  const evidenceClass: EvidenceClass = isProductionExecutionRecord(record) ? 'PRODUCTION_RUNTIME_VALIDATION' : 'SYNTHETIC_TEST';
  if ((evidenceClass === 'PRODUCTION_RUNTIME_VALIDATION') !== (acceptance.origin === 'PRODUCTION')) return fail('evidence_class_contradicts_origin');
  if (typeof r.runId !== 'string' || typeof r.agentResponseText !== 'string') return fail('record_value_invalid');
  const rules = [...acceptance.rules];
  if (rules.length > MAX_RULE_CODES) return fail('rule_codes_too_many');
  if (!rules.every(isRuleCode)) return fail('rule_code_not_allowlisted');
  const runRef = canonicalSha256Digest({ domain: RUN_REF_DOMAIN, runId: r.runId });
  const { grant: _g, admission: _a, guest: _q, origin: _o, ...data } = r;
  const recordDataSha256 = canonicalSha256Digest(data);
  if (runRef === undefined || recordDataSha256 === undefined) return fail('private_record_not_canonical');
  // Facts exist only when every binding held and a started trial was re-parsed: some item left NOT_RUN.
  const factsAvailable = acceptance.items.some((i) => i.status !== 'NOT_RUN');
  let artifacts: Record<string, unknown> = { status: 'ABSENT' };
  let facts: Record<string, unknown> = { status: 'ABSENT' };
  if (factsAvailable) {
    const b = runtimeValidationGrantBindings(r.grant);
    const vmConfigDigest = (r.admission as { vmConfigDigest?: unknown }).vmConfigDigest;
    const parsed = parseRuntimeValidationAgentResponse(r.agentResponseText, { trialId: r.trialId, requestDigest: r.agentRequestDigest });
    if (b === undefined || !parsed.ok) return fail('facts_without_binding');
    artifacts = {
      status: 'BOUND', provenance: PROVENANCE.artifacts, auditedCommitSha: b.expected.auditedCommitSha, integrityManifestDigest: b.expected.integrityManifestDigest,
      guestAgentDigest: b.expected.guestAgentDigest, workloadDigest: b.expected.workloadDigest, guestImageSha256: b.expected.guestImageSha256, vmConfigDigest, agentRequestDigest: r.agentRequestDigest,
      runtime: { ...STAGE_2B_RUNTIME_IDENTITY },
    };
    const resp = parsed.response;
    const assessment = assessRuntimeValidationTrial(r.guest, parsed);
    const c = r.cleanup;
    if (!isNat(r.vm?.createdCount) || !strList(c?.residualVms) || !strList(c?.residualUnits) || !isNat(c?.residualProcesses)) return fail('record_value_invalid');
    const resourceUsage: Record<string, unknown> = { provenance: PROVENANCE.resourceUsage };
    for (const k of MEASURES) resourceUsage[k] = resp.measured[k] === null ? { status: 'NOT_MEASURED' } : { status: 'MEASURED', value: resp.measured[k] };
    const limits: Record<string, unknown> = { provenance: PROVENANCE.configuredLimits };
    for (const k of LIMIT_KEYS) limits[k] = RV_GUEST_TRIAL_LIMITS[k];
    facts = {
      status: 'PRESENT',
      workload: { provenance: PROVENANCE.workload, outcome: assessment.workloadOutcome },
      resourceUsage,
      configuredLimits: limits,
      cleanup: {
        provenance: PROVENANCE.cleanup, vmCreatedCount: r.vm.createdCount, vmDeleteConfirmed: r.vm.deleteConfirmed === true, residualVmCount: c.residualVms.length,
        residualUnitCount: c.residualUnits.length, residualProcessCount: c.residualProcesses, unitRemoved: resp.unitRemoved === true,
        ledgerClosedCleaned: c.ledgerClosedCleaned === true, registryRunClosed: c.registryRunClosed === true,
      },
      evidence: {
        provenance: PROVENANCE.evidence, stdoutTruncated: resp.stdout.truncated, stderrTruncated: resp.stderr.truncated, outputLimitHit: resp.events.outputLimitHit,
        stdoutObservedBytes: resp.stdout.observedBytes, stderrObservedBytes: resp.stderr.observedBytes,
      },
    };
  }
  const body = {
    format: BODY_FORMAT,
    operation: 'RUNTIME_VALIDATION_1VM',
    evidenceClass,
    executionClaim: EXECUTION_CLAIM[evidenceClass],
    measuredVerificationEvidence: false,
    authority: { ...AUTHORITY },
    runRef,
    artifacts,
    facts,
    acceptance: {
      provenance: PROVENANCE.acceptance, verifierPath: VERIFIER_PATH[evidenceClass], decision: acceptance.decision,
      items: acceptance.items.map((i) => ({ item: i.item, status: i.status })), ruleCodes: rules,
    },
    privateEvidenceRefs: { agentResponseSha256: sha256Text(r.agentResponseText), recordDataSha256 },
    limitations: [...REQUIRED_LIMITATIONS[evidenceClass]],
  };
  const bodyDigest = canonicalSha256Digest(body);
  if (bodyDigest === undefined) return fail('summary_not_canonical');
  const canonical = canonicalJson({ format: SANITIZED_SUMMARY_FORMAT, body, bodyDigest });
  if (canonical === undefined) return fail('summary_not_canonical');
  const text = `${canonical}\n`;
  // The built text must pass the same reader (schema, consistency, size) and the deny scan with the private values.
  const read = readSanitizedRuntimeValidationSummary(text);
  if (!read.ok) return fail(...read.rules);
  const leak = scanSanitizedText(text, privateNeedles(r));
  if (leak.length > 0) return fail(...leak);
  return Object.freeze({ ok: true as const, text, digest: read.digest, evidenceClass, acceptance });
}

// The production builder: production execution records only (none can be issued in this scope; WP6).
export function buildSanitizedRuntimeValidationSummary(record: unknown, options: { readonly repositoryRoot?: string } = {}): SanitizedBuild {
  return buildSanitizedSummaryCore(record, { allowTest: false, ...(options.repositoryRoot === undefined ? {} : { repositoryRoot: options.repositoryRoot }) });
}

// Verifiable reference to the private evidence: the holder of the issued record rebuilds the summary and compares the
// exact bytes. A relabelled, edited or re-digested summary does not match its record.
export type SummaryRecordCheck = { readonly ok: true; readonly digest: string } | { readonly ok: false; readonly status: 'NOT_VERIFIED'; readonly rules: readonly string[] };
export function verifySanitizedSummaryAgainstRecordCore(text: unknown, record: unknown, options: { readonly allowTest?: boolean; readonly repositoryRoot?: string }): SummaryRecordCheck {
  const read = readSanitizedRuntimeValidationSummary(text);
  if (!read.ok) return read;
  const rebuilt = buildSanitizedSummaryCore(record, options);
  if (!rebuilt.ok) return Object.freeze({ ok: false as const, status: 'NOT_VERIFIED' as const, rules: Object.freeze(['summary_record_not_rebuildable', ...rebuilt.rules]) });
  if (rebuilt.text !== text) return Object.freeze({ ok: false as const, status: 'NOT_VERIFIED' as const, rules: Object.freeze(['summary_does_not_match_record']) });
  return Object.freeze({ ok: true as const, digest: read.digest });
}
export function verifySanitizedSummaryAgainstRecord(text: unknown, record: unknown, options: { readonly repositoryRoot?: string } = {}): SummaryRecordCheck {
  return verifySanitizedSummaryAgainstRecordCore(text, record, { allowTest: false, ...(options.repositoryRoot === undefined ? {} : { repositoryRoot: options.repositoryRoot }) });
}

// --- read and validate (untrusted text) ---
export type SanitizedRead =
  | { readonly ok: true; readonly digest: string; readonly digestPinned: boolean; readonly authority: 'NONE'; readonly body: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly status: 'NOT_VERIFIED'; readonly rules: readonly string[] };
const readFail = (rules: string[]): SanitizedRead => Object.freeze({ ok: false as const, status: 'NOT_VERIFIED' as const, rules: Object.freeze([...new Set(rules)]) });
const keysAre = (v: unknown, keys: readonly string[]): v is Record<string, unknown> => isPlainDataRecord(v) && Object.keys(v).sort().join(',') === [...keys].sort().join(',');
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const oneOf = (v: unknown, xs: readonly string[]) => typeof v === 'string' && xs.includes(v);

function schemaRules(body: unknown): string[] {
  const rules: string[] = [];
  const bad = (rule: string) => { rules.push(rule); return rules; };
  if (!keysAre(body, ['format', 'operation', 'evidenceClass', 'executionClaim', 'measuredVerificationEvidence', 'authority', 'runRef', 'artifacts', 'facts', 'acceptance', 'privateEvidenceRefs', 'limitations'])) return bad('summary_unknown_or_missing_field');
  if (body.format !== BODY_FORMAT || body.operation !== 'RUNTIME_VALIDATION_1VM') return bad('summary_format_invalid');
  if (!oneOf(body.evidenceClass, ['SYNTHETIC_TEST', 'PRODUCTION_RUNTIME_VALIDATION'])) return bad('summary_evidence_class_invalid');
  const cls = body.evidenceClass as EvidenceClass;
  if (body.executionClaim !== EXECUTION_CLAIM[cls]) rules.push('summary_execution_claim_contradicts_class');
  if (body.measuredVerificationEvidence !== false) rules.push('summary_claims_measured_evidence');
  if (canonicalJson(body.authority) !== canonicalJson(AUTHORITY)) rules.push('summary_claims_authority');
  if (typeof body.runRef !== 'string' || !SHA256.test(body.runRef)) rules.push('summary_run_ref_invalid');
  if (!strList(body.limitations) || canonicalJson(body.limitations) !== canonicalJson([...REQUIRED_LIMITATIONS[cls]])) rules.push('summary_limitations_not_exact');
  const refs = body.privateEvidenceRefs;
  if (!keysAre(refs, ['agentResponseSha256', 'recordDataSha256']) || !SHA256.test(String(refs.agentResponseSha256)) || !SHA256.test(String(refs.recordDataSha256))) rules.push('summary_private_refs_invalid');
  // Artifacts.
  const art = body.artifacts;
  let bound = false;
  if (keysAre(art, ['status'])) { if (art.status !== 'ABSENT') rules.push('summary_artifacts_invalid'); }
  else if (keysAre(art, ['status', 'provenance', 'auditedCommitSha', 'integrityManifestDigest', 'guestAgentDigest', 'workloadDigest', 'guestImageSha256', 'vmConfigDigest', 'agentRequestDigest', 'runtime'])) {
    bound = true;
    if (art.status !== 'BOUND') rules.push('summary_artifacts_invalid');
    if (art.provenance !== PROVENANCE.artifacts) rules.push('summary_provenance_missing_or_contradictory:artifacts');
    if (!COMMIT.test(String(art.auditedCommitSha)) || !EIM.test(String(art.integrityManifestDigest)) || !HEX64.test(String(art.guestImageSha256))) rules.push('summary_digest_invalid');
    for (const k of ['guestAgentDigest', 'workloadDigest', 'vmConfigDigest', 'agentRequestDigest']) if (!SHA256.test(String(art[k]))) rules.push('summary_digest_invalid');
    if (canonicalJson(art.runtime) !== canonicalJson({ ...STAGE_2B_RUNTIME_IDENTITY })) rules.push('summary_runtime_identity_invalid');
  } else rules.push('summary_artifacts_invalid');
  // Facts.
  const facts = body.facts;
  let present = false;
  if (keysAre(facts, ['status'])) { if (facts.status !== 'ABSENT') rules.push('summary_facts_invalid'); }
  else if (keysAre(facts, ['status', 'workload', 'resourceUsage', 'configuredLimits', 'cleanup', 'evidence'])) {
    present = true;
    if (facts.status !== 'PRESENT') rules.push('summary_facts_invalid');
    const w = facts.workload;
    if (!keysAre(w, ['provenance', 'outcome']) || w.provenance !== PROVENANCE.workload) rules.push('summary_provenance_missing_or_contradictory:workload');
    else if (!oneOf(w.outcome, WORKLOAD_OUTCOMES)) rules.push('summary_workload_outcome_invalid');
    const u = facts.resourceUsage;
    if (!keysAre(u, ['provenance', ...MEASURES]) || u.provenance !== PROVENANCE.resourceUsage) rules.push('summary_provenance_missing_or_contradictory:resourceUsage');
    else for (const k of MEASURES) {
      const m = u[k];
      if (!(keysAre(m, ['status']) && m.status === 'NOT_MEASURED') && !(keysAre(m, ['status', 'value']) && m.status === 'MEASURED' && isNat(m.value))) rules.push('summary_measurement_invalid');
    }
    const l = facts.configuredLimits;
    if (!keysAre(l, ['provenance', ...LIMIT_KEYS]) || l.provenance !== PROVENANCE.configuredLimits) rules.push('summary_provenance_missing_or_contradictory:configuredLimits');
    else if (LIMIT_KEYS.some((k) => l[k] !== RV_GUEST_TRIAL_LIMITS[k])) rules.push('summary_configured_limits_not_approved');
    const c = facts.cleanup;
    const cNat = ['vmCreatedCount', 'residualVmCount', 'residualUnitCount', 'residualProcessCount'];
    const cBool = ['vmDeleteConfirmed', 'unitRemoved', 'ledgerClosedCleaned', 'registryRunClosed'];
    if (!keysAre(c, ['provenance', ...cNat, ...cBool]) || c.provenance !== PROVENANCE.cleanup) rules.push('summary_provenance_missing_or_contradictory:cleanup');
    else if (!cNat.every((k) => isNat(c[k])) || !cBool.every((k) => isBool(c[k]))) rules.push('summary_cleanup_invalid');
    const e = facts.evidence;
    if (!keysAre(e, ['provenance', 'stdoutTruncated', 'stderrTruncated', 'outputLimitHit', 'stdoutObservedBytes', 'stderrObservedBytes']) || e.provenance !== PROVENANCE.evidence) rules.push('summary_provenance_missing_or_contradictory:evidence');
    else if (![e.stdoutTruncated, e.stderrTruncated, e.outputLimitHit].every(isBool) || !isNat(e.stdoutObservedBytes) || !isNat(e.stderrObservedBytes)) rules.push('summary_evidence_invalid');
  } else rules.push('summary_facts_invalid');
  if (bound !== present) rules.push('summary_artifacts_and_facts_contradict');
  // Acceptance.
  const a = body.acceptance;
  if (!keysAre(a, ['provenance', 'verifierPath', 'decision', 'items', 'ruleCodes']) || a.provenance !== PROVENANCE.acceptance) return bad('summary_provenance_missing_or_contradictory:acceptance');
  if (a.verifierPath !== VERIFIER_PATH[cls]) rules.push('summary_verifier_path_contradicts_class');
  if (!oneOf(a.decision, ['ACCEPTED', 'NOT_ACCEPTED'])) rules.push('summary_decision_invalid');
  const items = a.items;
  if (!Array.isArray(items) || items.length !== POST_EXECUTION_ITEMS.length
    || !items.every((x, i) => keysAre(x, ['item', 'status']) && x.item === POST_EXECUTION_ITEMS[i]![0] && oneOf(x.status, ITEM_STATUSES))) return bad('summary_items_invalid');
  const codes = a.ruleCodes;
  if (!strList(codes) || codes.length > MAX_RULE_CODES || new Set(codes).size !== codes.length || !codes.every(isRuleCode)) rules.push('summary_rule_codes_invalid');
  if (rules.length > 0) return rules;
  return consistencyRules(cls, facts as Record<string, any>, a as Record<string, any>, present);
}

// Semantic consistency: a status can never be stronger than the facts it rests on. NOT_RUN and NOT_VERIFIED stay.
function consistencyRules(cls: EvidenceClass, facts: Record<string, any>, a: Record<string, any>, present: boolean): string[] {
  const rules: string[] = [];
  const st = new Map<string, string>(a.items.map((x: { item: string; status: string }) => [x.item, x.status]));
  const all = [...st.values()];
  const allVerified = all.every((s) => s === 'VERIFIED');
  if ((a.decision === 'ACCEPTED') !== (allVerified && a.ruleCodes.length === 0)) rules.push('summary_decision_contradicts_items');
  if (!present) {
    if (all.some((s) => s !== 'NOT_RUN')) rules.push('summary_status_without_facts');
    return rules;
  }
  if (all.some((s) => s === 'NOT_RUN')) rules.push('summary_not_run_with_facts');
  if (cls === 'PRODUCTION_RUNTIME_VALIDATION' && !a.ruleCodes.includes('production_guest_authority_absent')) rules.push('summary_production_guest_authority_claimed');
  const u = facts.resourceUsage;
  const val = (k: string): number | undefined => (u[k].status === 'MEASURED' ? u[k].value : undefined);
  const lim = facts.configuredLimits;
  if (st.get('resource_enforcement_effective') === 'VERIFIED') {
    const mem = val('memoryPeakBytes'); const pids = val('pidsPeak'); const cpu = val('cpuUsageUsec'); const oom = val('oomKills'); const ev = val('pidsMaxEvents');
    if (mem === undefined || pids === undefined || cpu === undefined || oom === undefined || ev === undefined || mem > lim.memoryMiB * 1024 * 1024 || pids > lim.pids || oom !== 0 || ev !== 0 || cpu === 0)
      rules.push('summary_resource_verified_without_measurement');
  }
  if (st.get('network_denial_effective') === 'VERIFIED' && val('egressPackets') !== 0) rules.push('summary_network_verified_without_measurement');
  const c = facts.cleanup;
  if (st.get('vm_lifecycle_and_cleanup') === 'VERIFIED' && !(c.vmCreatedCount === 1 && c.vmDeleteConfirmed && c.residualVmCount === 0 && c.residualUnitCount === 0
    && c.residualProcessCount === 0 && c.unitRemoved && c.ledgerClosedCleaned && c.registryRunClosed)) rules.push('summary_cleanup_verified_without_facts');
  const e = facts.evidence;
  if (st.get('evidence_complete') === 'VERIFIED' && (e.stdoutTruncated || e.stderrTruncated || e.outputLimitHit)) rules.push('summary_evidence_verified_while_truncated');
  if (st.get('runtime_acceptance') === 'VERIFIED' && (facts.workload.outcome !== 'SUCCESS' || [...st].some(([item, s]) => item !== 'runtime_acceptance' && s !== 'VERIFIED'))) rules.push('summary_acceptance_verified_without_facts');
  return rules;
}

// Reads untrusted text. ok only for an exact canonical, closed, consistent summary within the size limit. expectedDigest
// (the digest a Human recorded) detects deliberate tampering; without it the body digest detects only accidental change.
export function readSanitizedRuntimeValidationSummary(text: unknown, options: { readonly expectedDigest?: string } = {}): SanitizedRead {
  if (typeof text !== 'string') return readFail(['summary_not_text']);
  if (Buffer.byteLength(text, 'utf8') > SANITIZED_SUMMARY_MAX_BYTES) return readFail(['summary_oversized']);
  const scan = scanSanitizedText(text);
  if (scan.length > 0) return readFail(scan);
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return readFail(['summary_not_json']); }
  const canonical = canonicalJson(doc);
  if (canonical === undefined || text !== `${canonical}\n`) return readFail(['summary_not_canonical']);
  if (!keysAre(doc, ['format', 'body', 'bodyDigest']) || doc.format !== SANITIZED_SUMMARY_FORMAT) return readFail(['summary_envelope_invalid']);
  if (doc.bodyDigest !== canonicalSha256Digest(doc.body)) return readFail(['summary_body_digest_mismatch']);
  const digest = sha256Text(text);
  if (options.expectedDigest !== undefined && options.expectedDigest !== digest) return readFail(['summary_digest_not_pinned_value']);
  const rules = schemaRules(doc.body);
  if (rules.length > 0) return readFail(rules);
  return Object.freeze({ ok: true as const, digest, digestPinned: options.expectedDigest !== undefined, authority: 'NONE' as const, body: deepFreeze(doc.body as Record<string, unknown>) });
}
function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null) { for (const x of Object.values(v)) deepFreeze(x); Object.freeze(v); }
  return v;
}

// --- Markdown view (rendered only from a summary that reads ok; every value is an enum, a number or a digest) ---
export function renderSanitizedRuntimeValidationMarkdown(text: unknown, options: { readonly expectedDigest?: string } = {}): { readonly ok: true; readonly markdown: string } | { readonly ok: false; readonly rules: readonly string[] } {
  const read = readSanitizedRuntimeValidationSummary(text, options);
  if (!read.ok) return { ok: false, rules: read.rules };
  const b = read.body as Record<string, any>;
  const synthetic = b.evidenceClass === 'SYNTHETIC_TEST';
  const lines = [
    '# Stage 2B RUNTIME_VALIDATION_1VM sanitized summary',
    '',
    synthetic ? '> **SYNTHETIC TEST EVIDENCE.** Built from a test-issued record. No VM, guest or workload was run.' : '> **PRODUCTION ENTRY RECORD.** Reported by the production entry; not independently proven.',
    '> Not measured verification evidence. Confers no execution authorization, approval or production acceptance. Sharing is not approved.',
    '',
    `- evidence class: \`${b.evidenceClass}\``,
    `- execution claim: \`${b.executionClaim}\``,
    `- run reference (pseudonym): \`${b.runRef}\``,
    `- summary digest: \`${read.digest}\`${read.digestPinned ? ' (matches the pinned value)' : ' (not pinned)'}`,
    `- acceptance (${b.acceptance.verifierPath}): \`${b.acceptance.decision}\``,
    '',
    '| item | status |',
    '|---|---|',
    ...b.acceptance.items.map((i: { item: string; status: string }) => `| ${i.item} | ${i.status} |`),
    '',
  ];
  if (b.acceptance.ruleCodes.length > 0) lines.push('Rule codes:', '', ...b.acceptance.ruleCodes.map((x: string) => `- \`${x}\``), '');
  if (b.facts.status === 'PRESENT') {
    const u = b.facts.resourceUsage;
    lines.push(`Workload outcome (${b.facts.workload.provenance}): \`${b.facts.workload.outcome}\``, '', `Resource usage (${u.provenance}):`, '');
    for (const k of MEASURES) lines.push(`- ${k}: ${u[k].status === 'MEASURED' ? u[k].value : 'NOT_MEASURED'}`);
    const c = b.facts.cleanup;
    lines.push('', `Cleanup (${c.provenance}): created ${c.vmCreatedCount}, delete confirmed ${c.vmDeleteConfirmed}, residual VM / unit / process ${c.residualVmCount} / ${c.residualUnitCount} / ${c.residualProcessCount}`, '');
  } else lines.push('Facts: `ABSENT` (no executed trial bound to the authorization).', '');
  lines.push('Limitations:', '', ...b.limitations.map((x: string) => `- \`${x}\``), '');
  return { ok: true, markdown: lines.join('\n') };
}
