// HD-0034 WP-D2 (WP_D_UNIFIED_READINESS_CODE_ONLY): the Execution Harness core of the first Reference Probe trial
// (R1 x ctl-plain x trial 1, one Authorization, one run, one nonce, one permit, one VM, no automatic retry):
//   Human Authorization (offline, outside) -> Automated Preflight -> Authorized Single-Trial Execution (the existing
//   orchestrator entry, called at most once) -> Automated Evidence Collection -> Automated Evidence Audit -> Human Final
//   Review (PENDING; never completed here)
// The harness takes data only (the orchestrator request with the envelope bytes, the evidence root) and its ports. It
// never issues, signs or changes an Authorization: the signature, the scope and the nonce are verified by the gate
// inside the orchestrator, against the durable run registry (the nonce is consumed there in one registry line; the
// harness keeps no set of its own). PRODUCTION (executeReferenceProbeHarness) is always REFUSED in this scope at
// PRODUCTION_PRECONDITION, before any port is asked anything else and before any registry, ledger, staging or file:
// every production switch is false, no trust anchor exists, no fact port, no watchdog binding and no execution grant.
//
// Automated Preflight, fixed order; the first refusal stops it and nothing after it runs (no execution, no collection
// read, no registry):
//   HARNESS_PORTS            PRODUCTION (the module-private constant, by identity) or TEST (issued through the TEST
//                            support module only); anything else, including a copy of the production ports, is refused
//   PRODUCTION_PRECONDITION  PRODUCTION only: the orchestrator's production precondition (fail-closed: only an empty
//                            rule list passes) and the harness's own execution grant (false)
//   POLICY                   the live policy fact (its SHA-256) from the policy port
//   AUTHORIZATION_SCOPE      the envelope parses; one trial, one VM, trial index 0, R1 x ctl-plain x trial 1, the
//                            request's probe run id; the request's Lima context is the bound transfer context
//   ROOTS                    the five roots (registry, staging, evidence, VM config, LIMA_HOME) from the fact port
//   RUNTIME_ARCHIVE          the offline pin check of the archive bytes
//   TRUST_ANCHOR             TEST: every TEST anchor is a valid candidate; PRODUCTION: none exists (precondition)
//   WATCHDOG                 a heartbeat timeout and a margin are configured (the external Watchdog OS binding is HA-5)
// Evidence is always SYNTHETIC_PIPELINE for TEST; nothing here is measured or production evidence.
//
// HD-0036-A WP-0 (Evidence Boundary Closure): the collection after the execution is a separate result from the
// execution itself (evidenceStatus, never an execution result):
//   NOT_COLLECTED     the preflight refused; nothing was executed or collected
//   COMPLETE          every collection step answered and the manifest was built and audited
//   COLLECTION_ERROR  at least one collection step failed; each failure is one fixed code (POST_EXECUTION_ERROR_CODES,
//                     no message). Every artifact is still tried in turn. A failure of the environment or timing facts,
//                     of the manifest build or a rejected manifest leaves no manifest; the result then carries the
//                     closed degraded record (DEGRADED_EVIDENCE_SCHEMA): the execution facts, the codes, the artifact
//                     digests collected so far, the process state UNKNOWN and the recovery OPERATOR_REQUIRED.
// harnessEvidenceVerdict is the only reading of a harness result's evidence: PASS only for COMPLETE with an audit PASS;
// COLLECTION_ERROR, a missing audit and a refused preflight are NOT_PROVEN. A collection failure never hides the
// execution result or the execution error, and an unknown execution is never assumed to have succeeded.
import { createHash } from 'node:crypto';
import {
  executeReferenceProbe,
  referenceProbeProductionPreconditionRules,
  type ReferenceProbeRunReport,
  type ReferenceProbeRunRequest,
} from './reference-probe-orchestrator.ts';
import { productionPreconditionHolds, type ProductionConfigFactPort, type ReadinessOrigin } from './reference-probe-production-config.ts';
import { evaluateReferenceProbePreflight } from './reference-probe-production-preflight.ts';
import {
  EVIDENCE_CANCELLATIONS,
  EVIDENCE_STAGES,
  buildReferenceProbeEvidenceManifest,
  canonicalEvidenceJson,
  readAuthorizationFacts,
  type EvidenceArtifactInput,
  type EvidenceManifestInput,
  type ReferenceProbeEvidenceManifest,
} from './reference-probe-evidence-manifest.ts';
import { auditReferenceProbeEvidence, declaredLimaExecutablePath, replayRegistryChain, type EvidenceAuditReport } from './reference-probe-evidence-audit.ts';
import { replayLedgerText } from './ledger.ts';

// No policy grants a Reference Probe execution in this scope (executionPermission NOT_GRANTED).
export const REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED = false as const;

export type HarnessPreflightStep = 'HARNESS_PORTS' | 'PRODUCTION_PRECONDITION' | 'POLICY' | 'AUTHORIZATION_SCOPE' | 'ROOTS' | 'RUNTIME_ARCHIVE' | 'TRUST_ANCHOR' | 'WATCHDOG';
export interface HarnessEnvironmentFacts {
  readonly headSha: string;
  readonly hostOs: 'darwin' | 'linux' | 'unknown';
  readonly hostArch: 'arm64' | 'x64' | 'unknown';
  readonly nodeVersionDigest: string | null;
  readonly limaVersionDigest: string | null;
  readonly hostClockSource: 'VIRTUAL_TEST_CLOCK' | 'HOST_CLOCK' | 'ABSENT';
  readonly clockUncertaintyMs: number | null;
}
export interface HarnessTimingFacts {
  readonly startedMonotonicMs: number | null;
  readonly endedMonotonicMs: number | null;
  readonly softAtMs: number | null;
  readonly hardAtMs: number | null;
}
export type HarnessArtifactRole = 'registry' | 'ledger' | 'journal';
export interface ReferenceProbeHarnessPorts {
  // The single execution entry. PRODUCTION: executeReferenceProbe. TEST: the TEST orchestrator wiring.
  readonly execute: (request: ReferenceProbeRunRequest) => Promise<ReferenceProbeRunReport>;
  readonly precondition: () => readonly string[];
  readonly configFacts: ProductionConfigFactPort | undefined;
  readonly policy: () => { readonly policySha256: string } | undefined;
  // TEST only: the declared SHA-256 of the synthetic runtime archive of the TEST context (the TEST gate's
  // SYNTHETIC_TEST_PIN). Ignored for PRODUCTION, which always runs the offline pin check against NODE_RUNTIME_PIN (no
  // production override of the pin exists).
  readonly syntheticArchiveSha256: string | undefined;
  readonly shasumsText: () => string | undefined;
  readonly anchors: () => readonly unknown[];
  // A declared reference time for the anchor validity (not a trusted clock).
  readonly referenceEpochMs: () => number | undefined;
  readonly watchdog: { readonly heartbeatTimeoutMs: number; readonly marginMs: number } | undefined;
  readonly environment: () => HarnessEnvironmentFacts | undefined;
  // Read-only collection of a run artifact after the execution (bytes, or the reason it could not be read).
  readonly artifact: (role: HarnessArtifactRole, probeRunId: string) => EvidenceArtifactInput;
  // How many commands were accepted after the fence was sealed (null: not observable).
  readonly commandsAfterSeal: () => number | null;
  readonly timing: () => HarnessTimingFacts | undefined;
}
export interface ReferenceProbeHarnessRequest {
  readonly run: ReferenceProbeRunRequest;
  readonly evidenceRoot: string;
  // What the operator expects (for the automated audit; an independent auditor re-runs the audit with its own values).
  readonly expected: { readonly headSha?: string; readonly goldenDigest?: string; readonly humanGateDigest?: string };
  // The golden values and Human Gate digests as observed (facts for the manifest).
  readonly observed: { readonly goldenDigest: string | null; readonly humanGateDigest: string | null };
}
export interface HarnessPreflightRecord {
  readonly step: HarnessPreflightStep;
  readonly status: 'PASS' | 'REFUSED' | 'NOT_APPLICABLE';
  readonly rules: readonly string[];
}
export interface ReferenceProbeHarnessResult {
  readonly origin: ReadinessOrigin | undefined;
  // EXECUTION_ERROR (HD-0035): execute() threw. It is never retried; the run state is unknown.
  readonly stage: 'PREFLIGHT_REFUSED' | 'EXECUTED' | 'EXECUTION_ERROR';
  // HD-0035: whether execute() threw, and whether the collection or the audit failed afterwards (a second failure never
  // replaces the first). No error message is kept.
  readonly executionError: 'NONE' | 'EXECUTE_THREW';
  readonly postExecutionError: 'NONE' | 'COLLECTION_OR_AUDIT_THREW';
  readonly preflight: readonly HarnessPreflightRecord[];
  readonly executeCalls: 0 | 1;
  readonly report: ReferenceProbeRunReport | undefined;
  readonly manifest: ReferenceProbeEvidenceManifest | undefined;
  readonly manifestRules: readonly string[];
  readonly audit: EvidenceAuditReport | undefined;
  // HD-0036-A WP-0: the collection result, separate from the execution result.
  readonly evidenceStatus: HarnessEvidenceStatus;
  readonly postExecutionErrorCodes: readonly PostExecutionErrorCode[];
  readonly degradedEvidence: DegradedEvidenceRecord | undefined;
  readonly humanFinalReview: 'PENDING';
  readonly executionPermission: 'NOT_GRANTED';
}

// --- HD-0036-A WP-0: collection result (closed) ------------------------------------------------------------------
export const HARNESS_EVIDENCE_STATUSES = Object.freeze(['NOT_COLLECTED', 'COMPLETE', 'COLLECTION_ERROR'] as const);
export type HarnessEvidenceStatus = (typeof HARNESS_EVIDENCE_STATUSES)[number];
export const POST_EXECUTION_ERROR_CODES = Object.freeze([
  'ARTIFACT_PORT_THREW', 'ARTIFACT_PORT_INVALID', 'ENVIRONMENT_FACT_THREW', 'TIMING_FACT_THREW', 'COMMANDS_AFTER_SEAL_THREW', 'MANIFEST_BUILD_THREW', 'MANIFEST_REJECTED',
  'AUDIT_THREW', 'COLLECTION_THREW',
] as const);
export type PostExecutionErrorCode = (typeof POST_EXECUTION_ERROR_CODES)[number];
export const DEGRADED_EVIDENCE_SCHEMA = 'phantom-repro/reference-probe-degraded-evidence/v1' as const;
export const DEGRADED_ARTIFACT_STATUSES = Object.freeze(['COLLECTED', 'MISSING', 'UNREADABLE', 'LOCKED', 'NOT_APPLICABLE', 'NOT_REACHED'] as const);
export interface DegradedEvidenceRecord {
  readonly schema: typeof DEGRADED_EVIDENCE_SCHEMA;
  readonly evidenceStatus: 'COLLECTION_ERROR';
  readonly execution: {
    readonly stage: 'EXECUTED' | 'EXECUTION_ERROR';
    readonly executeCalls: 1;
    readonly executionError: 'NONE' | 'EXECUTE_THREW';
    readonly reportResult: 'NONE' | 'REFUSED' | 'RUN_FINISHED' | 'TIMED_OUT' | 'UNRECOGNIZED';
  };
  readonly codes: readonly PostExecutionErrorCode[];
  readonly artifacts: readonly { readonly role: (typeof DEGRADED_ROLES)[number]; readonly status: (typeof DEGRADED_ARTIFACT_STATUSES)[number]; readonly sha256: string | null; readonly bytes: number | null }[];
  readonly processState: 'UNKNOWN';
  readonly recovery: 'OPERATOR_REQUIRED';
  readonly auditVerdict: 'NOT_PROVEN';
  readonly evidenceClass: 'SYNTHETIC_PIPELINE' | 'PRODUCTION_CANDIDATE';
  readonly productMeasuredEvidence: false;
  readonly humanFinalReview: 'PENDING';
  readonly executionPermission: 'NOT_GRANTED';
}
const DEGRADED_ROLES = Object.freeze(['authorization', 'preflight', 'orchestrator-report', 'registry', 'ledger', 'journal'] as const);
const DEGRADED_KEYS = 'artifacts,auditVerdict,codes,evidenceClass,evidenceStatus,execution,executionPermission,humanFinalReview,processState,productMeasuredEvidence,recovery,schema';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const keysOf = (v: unknown, keys: string) => isRecord(v) && Object.keys(v).sort().join(',') === keys;
// The closed schema of a degraded record (empty = valid).
export function degradedEvidenceSchemaRules(v: unknown): readonly string[] {
  if (!keysOf(v, DEGRADED_KEYS)) return Object.freeze(['degraded_fields_not_closed']);
  const d = v as Record<string, unknown>;
  const out: string[] = [];
  const need = (c: boolean, r: string) => { if (!c) out.push(r); };
  need(d.schema === DEGRADED_EVIDENCE_SCHEMA, 'degraded_schema_unknown');
  need(d.evidenceStatus === 'COLLECTION_ERROR', 'degraded_status_not_collection_error');
  const e = d.execution;
  need(keysOf(e, 'executeCalls,executionError,reportResult,stage') && (e as Record<string, unknown>).executeCalls === 1 &&
    ['EXECUTED', 'EXECUTION_ERROR'].includes((e as Record<string, unknown>).stage as string) && ['NONE', 'EXECUTE_THREW'].includes((e as Record<string, unknown>).executionError as string) &&
    ['NONE', 'REFUSED', 'RUN_FINISHED', 'TIMED_OUT', 'UNRECOGNIZED'].includes((e as Record<string, unknown>).reportResult as string) &&
    (((e as Record<string, unknown>).stage === 'EXECUTION_ERROR') === ((e as Record<string, unknown>).executionError === 'EXECUTE_THREW')) &&
    ((e as Record<string, unknown>).executionError !== 'EXECUTE_THREW' || (e as Record<string, unknown>).reportResult === 'NONE'), 'degraded_execution_invalid');
  need(Array.isArray(d.codes) && d.codes.length > 0 && d.codes.every((c) => (POST_EXECUTION_ERROR_CODES as readonly unknown[]).includes(c)) && new Set(d.codes).size === d.codes.length, 'degraded_codes_invalid');
  need(Array.isArray(d.artifacts) && d.artifacts.length === DEGRADED_ROLES.length && d.artifacts.every((a, i) => {
    const r = a as Record<string, unknown>;
    if (!keysOf(a, 'bytes,role,sha256,status') || r.role !== DEGRADED_ROLES[i] || !(DEGRADED_ARTIFACT_STATUSES as readonly unknown[]).includes(r.status)) return false;
    return r.status === 'COLLECTED' ? typeof r.sha256 === 'string' && HEX64.test(r.sha256) && Number.isSafeInteger(r.bytes) && (r.bytes as number) >= 0 : r.sha256 === null && r.bytes === null;
  }), 'degraded_artifacts_invalid');
  need(d.processState === 'UNKNOWN' && d.recovery === 'OPERATOR_REQUIRED' && d.auditVerdict === 'NOT_PROVEN', 'degraded_claim_not_fail_closed');
  need(d.evidenceClass === 'SYNTHETIC_PIPELINE' || d.evidenceClass === 'PRODUCTION_CANDIDATE', 'degraded_evidence_class_invalid');
  need(d.productMeasuredEvidence === false && d.humanFinalReview === 'PENDING' && d.executionPermission === 'NOT_GRANTED', 'degraded_constants_invalid');
  return Object.freeze(out);
}
// The only reading of a harness result's evidence. Never PASS without a complete collection and an audit PASS, and
// only for a result this module issued (a copy or a hand-built object is NOT_PROVEN).
const ISSUED_RESULTS = new WeakSet<object>();
export function harnessEvidenceVerdict(result: unknown): 'PASS' | 'FAIL' | 'NOT_PROVEN' {
  if (!isRecord(result) || !ISSUED_RESULTS.has(result)) return 'NOT_PROVEN';
  const audit = result.audit as EvidenceAuditReport | undefined;
  const codes = result.postExecutionErrorCodes;
  if (result.evidenceStatus !== 'COMPLETE' || !Array.isArray(codes) || codes.length > 0 || result.manifest === undefined || audit === undefined || result.degradedEvidence !== undefined)
    return audit?.verdict === 'FAIL' ? 'FAIL' : 'NOT_PROVEN';
  return audit.verdict === 'PASS' || audit.verdict === 'FAIL' ? audit.verdict : 'NOT_PROVEN';
}

const TEST_PORTS = new WeakSet<object>();
// TEST ONLY (src/testing/reference-probe-readiness-for-tests.ts; checked statically).
export function issueTestReferenceProbeHarnessPorts(p: ReferenceProbeHarnessPorts): ReferenceProbeHarnessPorts {
  const ports = Object.freeze({ ...p });
  TEST_PORTS.add(ports);
  return ports;
}
const PRODUCTION_HARNESS_PORTS: ReferenceProbeHarnessPorts = Object.freeze({
  execute: (request: ReferenceProbeRunRequest) => executeReferenceProbe(request),
  precondition: () => referenceProbeProductionPreconditionRules(),
  configFacts: undefined,
  policy: () => undefined,
  syntheticArchiveSha256: undefined,
  shasumsText: () => undefined,
  anchors: () => [],
  referenceEpochMs: () => undefined,
  watchdog: undefined,
  environment: () => undefined,
  artifact: (role: HarnessArtifactRole) => Object.freeze({ role, failure: 'UNREADABLE' as const }),
  commandsAfterSeal: () => null,
  timing: () => undefined,
});
function originOf(ports: unknown): ReadinessOrigin | undefined {
  if (ports === PRODUCTION_HARNESS_PORTS) return 'PRODUCTION';
  return typeof ports === 'object' && ports !== null && TEST_PORTS.has(ports) ? 'TEST' : undefined;
}

const RULE = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;
const safeRules = (rules: readonly unknown[]) => [...new Set(rules.map((r) => (typeof r === 'string' && RULE.test(r) ? r : 'rule_redacted')))].slice(0, 64);
const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const AFTER_REGISTRATION = new Set(['PERMIT', 'STAGING', 'TRANSPORT', 'SCOPE', 'GUEST', 'BACKEND', 'PREFLIGHT', 'CONTEXT_CHANGED', 'EXECUTION_FENCE']);
const BEFORE_REGISTRY = new Set(['CAPABILITIES', 'PRODUCTION_PRECONDITION', 'EXECUTION_BINDING', 'ADMISSION', 'REGISTRY']);
// The private artifact bytes of a record: its canonical evidence JSON (absent fields dropped, as JSON does).
const encode = (v: unknown) => new TextEncoder().encode(`${canonicalEvidenceJson(JSON.parse(JSON.stringify(v ?? null))) ?? '"not_canonicalizable"'}\n`);
const ask = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };

function outcomeOf(report: ReferenceProbeRunReport | undefined, ledgerState: string | null, commandsAfterSeal: number | null, executionError: boolean): EvidenceManifestInput['outcome'] {
  // HD-0035: execute() threw. Nothing is inferred: whether the run was registered, whether a process or a VM still exists
  // and whether the fence was sealed are unknown; the operator must recover. Only a fixed rule code is recorded.
  if (executionError)
    return { result: 'EXECUTION_ERROR', stage: 'NONE', rules: ['execution_error'], staging: 'UNCONFIRMED', closed: 'NOT_CLOSED', finalState: null,
      fence: { state: 'NONE', reason: 'OTHER', commandsAfterSeal: null }, cancellation: [], recovery: 'OPERATOR_REQUIRED', processState: 'UNKNOWN' };
  if (report === undefined)
    return { result: 'NOT_EXECUTED', stage: 'NONE', rules: [], staging: 'NONE', closed: 'NONE', finalState: null, fence: { state: 'NONE', reason: 'NONE', commandsAfterSeal: null }, cancellation: [], recovery: 'NONE', processState: 'NOT_STARTED' };
  if (report.result === 'REFUSED') {
    const stage = (EVIDENCE_STAGES as readonly string[]).includes(report.stage) ? report.stage as EvidenceManifestInput['outcome']['stage'] : 'NONE';
    const rules = safeRules(report.rules);
    if (!AFTER_REGISTRATION.has(report.stage))
      return { result: 'REFUSED', stage, rules, staging: 'NONE', closed: 'NONE', finalState: null, fence: { state: 'NONE', reason: 'NONE', commandsAfterSeal: null }, cancellation: [], recovery: 'NONE', processState: 'NOT_STARTED' };
    const notClosed = report.rules.some((r) => r.startsWith('run_not_closed:'));
    const ownership = report.rules.includes('run_not_closed:process_ownership_unconfirmed');
    return {
      result: 'REFUSED', stage, rules, staging: report.rules.includes('staging_retained') ? 'RETAINED' : 'REMOVED', closed: notClosed ? 'NOT_CLOSED' : 'CLOSED', finalState: notClosed ? null : ledgerState,
      fence: { state: 'SEALED', reason: ownership ? 'PROCESS_OWNERSHIP_UNCONFIRMED' : 'ABANDONED', commandsAfterSeal }, cancellation: [], recovery: notClosed ? 'OPERATOR_REQUIRED' : 'NONE',
      processState: ownership ? 'UNKNOWN' : 'REPORTED_ENDED',
    };
  }
  if (report.result === 'TIMED_OUT')
    return { result: 'TIMED_OUT', stage: report.stage, rules: [], staging: 'RETAINED', closed: 'NOT_CLOSED', finalState: null, fence: { state: 'SEALED', reason: 'HARD_DEADLINE', commandsAfterSeal },
      cancellation: ['soft_deadline', 'hard_deadline'], recovery: 'OPERATOR_REQUIRED', processState: 'UNKNOWN' };
  const closed = 'finalState' in report.closed;
  const reason = report.fence === undefined ? 'RUN_FINISHED' as const : report.fence === 'process_ownership_unconfirmed' ? 'PROCESS_OWNERSHIP_UNCONFIRMED' as const : report.fence === 'hard_deadline' ? 'HARD_DEADLINE' as const : 'OTHER' as const;
  return {
    result: 'RUN_FINISHED', stage: 'CONTROLLER', rules: safeRules('notClosed' in report.closed ? [report.closed.notClosed] : []), staging: report.staging, closed: closed ? 'CLOSED' : 'NOT_CLOSED',
    finalState: closed ? (report.closed as { finalState: string }).finalState : null, fence: { state: 'SEALED', reason, commandsAfterSeal },
    cancellation: report.cancellation.filter((c): c is (typeof EVIDENCE_CANCELLATIONS)[number] => (EVIDENCE_CANCELLATIONS as readonly string[]).includes(c)),
    recovery: report.recovery, processState: report.recovery === 'NONE' ? 'REPORTED_ENDED' : 'UNKNOWN',
  };
}

export async function runReferenceProbeHarnessCore(request: ReferenceProbeHarnessRequest, ports: ReferenceProbeHarnessPorts): Promise<ReferenceProbeHarnessResult> {
  const preflight: HarnessPreflightRecord[] = [];
  const origin = originOf(ports);
  const done = (stage: ReferenceProbeHarnessResult['stage'], extra: Partial<ReferenceProbeHarnessResult> = {}): ReferenceProbeHarnessResult => issued({
    origin, stage, preflight: Object.freeze(preflight.map((p) => Object.freeze({ ...p, rules: Object.freeze([...p.rules]) }))), executeCalls: 0 as const, report: undefined, manifest: undefined,
    manifestRules: Object.freeze([]), audit: undefined, executionError: 'NONE' as const, postExecutionError: 'NONE' as const, evidenceStatus: 'NOT_COLLECTED' as const,
    postExecutionErrorCodes: Object.freeze([]), degradedEvidence: undefined, humanFinalReview: 'PENDING' as const,
    executionPermission: 'NOT_GRANTED' as const, ...extra,
  } as ReferenceProbeHarnessResult);
  const step = (s: HarnessPreflightStep, rules: readonly string[], na = false): boolean => {
    preflight.push({ step: s, status: na ? 'NOT_APPLICABLE' : rules.length === 0 ? 'PASS' : 'REFUSED', rules: safeRules(rules) });
    return rules.length === 0;
  };
  // HARNESS_PORTS: no port of an unknown object is ever called.
  if (!step('HARNESS_PORTS', origin === undefined ? ['harness_ports_not_issued'] : [])) return done('PREFLIGHT_REFUSED');
  const p = ports;
  // PRODUCTION_PRECONDITION before anything else.
  if (origin === 'PRODUCTION') {
    const rules = ask(p.precondition);
    const all = [...(productionPreconditionHolds(rules) ? [] : Array.isArray(rules) && rules.length > 0 ? rules : ['production_precondition_unreadable']),
      ...(REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED ? [] : ['harness_execution_not_granted'])];
    if (!step('PRODUCTION_PRECONDITION', all)) return done('PREFLIGHT_REFUSED');
  } else step('PRODUCTION_PRECONDITION', [], true);
  // POLICY, AUTHORIZATION_SCOPE, ROOTS, RUNTIME_ARCHIVE, TRUST_ANCHOR, WATCHDOG: HD-0036-B1, the one shared Preflight
  // (reference-probe-production-preflight.ts), the same function the orchestrator's production path calls. The ports
  // are its facts port; it asks them in the same order and stops at the first refusal.
  const shared = evaluateReferenceProbePreflight(origin, request?.run, request?.evidenceRoot, p);
  for (const r of shared.records) step(r.step, r.rules);
  if (!shared.ok) return done('PREFLIGHT_REFUSED');
  const run = request.run;
  const policy = { policySha256: shared.policySha256 };
  const auth = shared.authorization;
  const { archiveSha256, archivePinMode } = shared;

  // Authorized single-trial execution: exactly one call, no retry, whatever the result. HD-0035: an exception is
  // recorded as EXECUTION_ERROR (its message is dropped) and the collection still runs.
  let report: ReferenceProbeRunReport | undefined;
  let threw = false;
  try {
    report = await p.execute(run);
  } catch {
    threw = true;
    report = undefined;
  }
  const executionError = threw ? 'EXECUTE_THREW' as const : 'NONE' as const;
  const stage = threw ? 'EXECUTION_ERROR' as const : 'EXECUTED' as const;
  const codes: PostExecutionErrorCode[] = [];
  const collected = new Map<string, EvidenceArtifactInput | 'NOT_REACHED'>();
  const finish = (extra: Partial<ReferenceProbeHarnessResult>): ReferenceProbeHarnessResult => {
    const unique = [...new Set(codes)];
    const threwAny = unique.some((c) => c.endsWith('_THREW'));
    const degraded = unique.length > 0 && extra.manifest === undefined
      ? degradedRecord(origin!, stage, executionError, report, unique, collected) : undefined;
    return done(stage, {
      executeCalls: 1, executionError, report, ...extra, postExecutionError: threwAny ? 'COLLECTION_OR_AUDIT_THREW' : 'NONE',
      evidenceStatus: unique.length === 0 ? 'COMPLETE' : 'COLLECTION_ERROR', postExecutionErrorCodes: Object.freeze(unique), degradedEvidence: degraded,
    });
  };
  try {
    return collectAndAudit(request, p, origin!, preflight, policy!.policySha256, auth!, archiveSha256, archivePinMode, report, threw, codes, collected, finish);
  } catch {
    // A failure of the collection or the audit never hides the execution result or error.
    codes.push('COLLECTION_THREW');
    return finish({});
  }
}

function issued(r: ReferenceProbeHarnessResult): ReferenceProbeHarnessResult {
  const f = Object.freeze(r);
  ISSUED_RESULTS.add(f);
  return f;
}
const reportResultOf = (report: ReferenceProbeRunReport | undefined): DegradedEvidenceRecord['execution']['reportResult'] => {
  const r = ask(() => report?.result);
  return report === undefined ? 'NONE' : r === 'REFUSED' || r === 'RUN_FINISHED' || r === 'TIMED_OUT' ? r : 'UNRECOGNIZED';
};
function degradedRecord(origin: ReadinessOrigin, stage: 'EXECUTED' | 'EXECUTION_ERROR', executionError: 'NONE' | 'EXECUTE_THREW', report: ReferenceProbeRunReport | undefined,
  codes: readonly PostExecutionErrorCode[], collected: ReadonlyMap<string, EvidenceArtifactInput | 'NOT_REACHED'>): DegradedEvidenceRecord {
  const artifacts = DEGRADED_ROLES.map((role) => {
    const a = collected.get(role);
    if (a === undefined || a === 'NOT_REACHED') return Object.freeze({ role, status: 'NOT_REACHED' as const, sha256: null, bytes: null });
    if (a.bytes instanceof Uint8Array && a.failure === undefined) return Object.freeze({ role, status: 'COLLECTED' as const, sha256: createHash('sha256').update(a.bytes).digest('hex'), bytes: a.bytes.length });
    const status = a.failure === 'MISSING' || a.failure === 'UNREADABLE' || a.failure === 'LOCKED' || a.failure === 'NOT_APPLICABLE' ? a.failure : 'UNREADABLE' as const;
    return Object.freeze({ role, status, sha256: null, bytes: null });
  });
  return Object.freeze({
    schema: DEGRADED_EVIDENCE_SCHEMA,
    evidenceStatus: 'COLLECTION_ERROR' as const,
    execution: Object.freeze({ stage, executeCalls: 1 as const, executionError, reportResult: executionError === 'EXECUTE_THREW' ? 'NONE' as const : reportResultOf(report) }),
    codes: Object.freeze([...codes]),
    artifacts: Object.freeze(artifacts),
    processState: 'UNKNOWN' as const,
    recovery: 'OPERATOR_REQUIRED' as const,
    auditVerdict: 'NOT_PROVEN' as const,
    evidenceClass: origin === 'TEST' ? 'SYNTHETIC_PIPELINE' as const : 'PRODUCTION_CANDIDATE' as const,
    productMeasuredEvidence: false as const,
    humanFinalReview: 'PENDING' as const,
    executionPermission: 'NOT_GRANTED' as const,
  });
}

function collectAndAudit(request: ReferenceProbeHarnessRequest, p: ReferenceProbeHarnessPorts, origin: ReadinessOrigin, preflight: readonly HarnessPreflightRecord[], policySha256: string,
  auth: NonNullable<ReturnType<typeof readAuthorizationFacts>>, archiveSha256: string | undefined, archivePinMode: 'APPROVED_PIN' | 'SYNTHETIC_TEST_PIN', report: ReferenceProbeRunReport | undefined,
  threw: boolean, codes: PostExecutionErrorCode[], collected: Map<string, EvidenceArtifactInput | 'NOT_REACHED'>,
  done: (extra: Partial<ReferenceProbeHarnessResult>) => ReferenceProbeHarnessResult): ReferenceProbeHarnessResult {
  const run = request.run;
  // One fixed code per failed step; the step's value is then absent (never guessed).
  const guard = <T>(code: PostExecutionErrorCode, f: () => T): T | undefined => { try { return f(); } catch { codes.push(code); return undefined; } };
  const probeRunId = typeof auth.probeRunId === 'string' ? auth.probeRunId : null;
  // Collection (read-only through the port): the registry once it was read, the ledger and journal once registered.
  // After an exception the registration is unknown: every run artifact is tried, and a missing one stays MISSING.
  // HD-0036-A WP-0: every artifact is tried in turn, whatever happened to the one before it.
  const registered = threw || (report !== undefined && (report.result === 'RUN_FINISHED' || report.result === 'TIMED_OUT' || (report.result === 'REFUSED' && AFTER_REGISTRATION.has(report.stage))));
  const registryRead = threw || (report !== undefined && (report.result !== 'REFUSED' || !BEFORE_REGISTRY.has(report.stage)));
  const collect = (role: HarnessArtifactRole, needed: boolean): EvidenceArtifactInput => {
    if (!needed) return { role, failure: 'NOT_APPLICABLE' };
    if (probeRunId === null) return { role, failure: 'UNREADABLE' };
    let a: unknown;
    try {
      a = p.artifact(role, probeRunId);
    } catch {
      codes.push('ARTIFACT_PORT_THREW');
      return { role, failure: 'UNREADABLE' };
    }
    if (!validArtifactAnswer(a, role)) { codes.push('ARTIFACT_PORT_INVALID'); return { role, failure: 'UNREADABLE' }; }
    return a.bytes instanceof Uint8Array ? { role, bytes: a.bytes } : { role, failure: a.failure! };
  };
  for (const role of DEGRADED_ROLES) collected.set(role, 'NOT_REACHED');
  const authorizationArtifact: EvidenceArtifactInput = { role: 'authorization', bytes: run.envelopeBytes };
  collected.set('authorization', authorizationArtifact);
  const preflightArtifact: EvidenceArtifactInput = { role: 'preflight', bytes: encode(preflight) };
  collected.set('preflight', preflightArtifact);
  // After an exception there is no orchestrator report: it is recorded as missing, never as not applicable.
  const reportArtifact: EvidenceArtifactInput = report === undefined ? { role: 'orchestrator-report', failure: 'MISSING' } : { role: 'orchestrator-report', bytes: encode(report) };
  collected.set('orchestrator-report', reportArtifact);
  const registry = collect('registry', registryRead);
  collected.set('registry', registry);
  const ledger = collect('ledger', registered);
  collected.set('ledger', ledger);
  const journal = collect('journal', registered);
  collected.set('journal', journal);
  const commandsAfterSeal = guard('COMMANDS_AFTER_SEAL_THREW', () => p.commandsAfterSeal());
  // The environment and timing facts: read field by field; a throwing fact leaves no manifest (degraded record).
  const env = guard('ENVIRONMENT_FACT_THREW', () => {
    const e = p.environment();
    return e === undefined ? undefined : { headSha: e.headSha, hostOs: e.hostOs, hostArch: e.hostArch, nodeVersionDigest: e.nodeVersionDigest, limaVersionDigest: e.limaVersionDigest,
      hostClockSource: e.hostClockSource, clockUncertaintyMs: e.clockUncertaintyMs };
  });
  const timing = guard('TIMING_FACT_THREW', () => {
    const t = p.timing();
    return t === undefined ? undefined : { startedMonotonicMs: t.startedMonotonicMs, endedMonotonicMs: t.endedMonotonicMs, softAtMs: t.softAtMs, hardAtMs: t.hardAtMs };
  });
  if (codes.includes('ENVIRONMENT_FACT_THREW') || codes.includes('TIMING_FACT_THREW')) return done({});
  let ledgerState: string | null = null;
  if (ledger.bytes instanceof Uint8Array) {
    const r = replayLedgerText(new TextDecoder().decode(ledger.bytes));
    ledgerState = r.ok ? r.view.state : null;
  }
  let registeredWallEpochMs: number | null = null;
  if (registry.bytes instanceof Uint8Array) {
    const r = replayRegistryChain(new TextDecoder().decode(registry.bytes));
    const line = r.ok ? r.lines.find((l) => l.kind === 'RUN_REGISTERED_AT' && l.data.runId === probeRunId) : undefined;
    registeredWallEpochMs = typeof line?.data.wallEpochMs === 'number' ? line.data.wallEpochMs : null;
  }
  const artifacts: readonly EvidenceArtifactInput[] = [authorizationArtifact, preflightArtifact, reportArtifact, registry, ledger, journal];
  const built = guard('MANIFEST_BUILD_THREW', () => buildReferenceProbeEvidenceManifest({
    evidenceClass: origin === 'TEST' ? 'SYNTHETIC_PIPELINE' : 'PRODUCTION_CANDIDATE',
    identity: {
      headSha: typeof env?.headSha === 'string' && HEX40.test(env.headSha) ? env.headSha : null,
      policySha256,
      eimV2Digest: typeof auth.integrityManifestDigest === 'string' ? auth.integrityManifestDigest : null,
      guestAgentDigest: typeof auth.guestAgentDigest === 'string' ? auth.guestAgentDigest : null,
      nodeRuntimeSha256: typeof auth.nodeArchiveSha256 === 'string' && HEX64.test(auth.nodeArchiveSha256) ? auth.nodeArchiveSha256 : null,
      archiveSha256: archiveSha256 ?? null,
      archivePinMode,
      probeRunId,
      stagingTrialId: typeof auth.stagingTrialId === 'string' ? auth.stagingTrialId : null,
      goldenDigest: request.observed?.goldenDigest ?? null,
      humanGateDigest: request.observed?.humanGateDigest ?? null,
    },
    environment: {
      hostOs: env?.hostOs ?? 'unknown', hostArch: env?.hostArch ?? 'unknown', nodeVersionDigest: env?.nodeVersionDigest ?? null, limaVersionDigest: env?.limaVersionDigest ?? null,
      hostClockSource: env?.hostClockSource ?? 'ABSENT', clockUncertaintyMs: env?.clockUncertaintyMs ?? null,
    },
    timing: { registeredWallEpochMs, startedMonotonicMs: timing?.startedMonotonicMs ?? null, endedMonotonicMs: timing?.endedMonotonicMs ?? null, softAtMs: timing?.softAtMs ?? null, hardAtMs: timing?.hardAtMs ?? null },
    outcome: outcomeOf(report, ledgerState, typeof commandsAfterSeal === 'number' ? commandsAfterSeal : null, threw),
    artifacts,
  }));
  if (built === undefined) return done({});
  if (!built.ok) { codes.push('MANIFEST_REJECTED'); return done({ manifestRules: built.rules }); }
  const handed: Record<string, Uint8Array> = {};
  for (const a of artifacts)
    if (a.bytes instanceof Uint8Array) handed[a.role] = a.bytes;
  const declaredExe = declaredLimaExecutablePath(run.limaContext);
  const audit = guard('AUDIT_THREW', () => auditReferenceProbeEvidence({
    manifest: built.manifest, artifacts: handed, submittedAs: built.manifest.evidenceClass,
    expected: { ...(request.expected?.headSha === undefined ? {} : { headSha: request.expected.headSha }), policySha256,
      // HD-0036-A3: the expected Lima executable is the request's own Lima context (REQUEST_DECLARED, not independent):
      // a different journal executable is FAIL, a matching one leaves the provenance NOT_PROVEN.
      ...(declaredExe === undefined ? {} : { limaExecutablePath: declaredExe, limaExecutableProvenance: 'REQUEST_DECLARED' as const }),
      ...(request.expected?.goldenDigest === undefined ? {} : { goldenDigest: request.expected.goldenDigest }),
      ...(request.expected?.humanGateDigest === undefined ? {} : { humanGateDigest: request.expected.humanGateDigest }) },
  }));
  return done({ manifest: built.manifest, audit });
}

// The answer of the artifact port: exactly its role and either bytes or one failure reason.
function validArtifactAnswer(a: unknown, role: HarnessArtifactRole): a is EvidenceArtifactInput {
  if (!isRecord(a) || a.role !== role) return false;
  const keys = Object.keys(a).sort().join(',');
  if (keys === 'bytes,role') return a.bytes instanceof Uint8Array;
  return keys === 'failure,role' && (a.failure === 'MISSING' || a.failure === 'UNREADABLE' || a.failure === 'LOCKED' || a.failure === 'NOT_APPLICABLE');
}

// Production entry. Always REFUSED in this scope, at PRODUCTION_PRECONDITION, before anything is executed or read.
export function executeReferenceProbeHarness(request: ReferenceProbeHarnessRequest): Promise<ReferenceProbeHarnessResult> {
  return runReferenceProbeHarnessCore(request, PRODUCTION_HARNESS_PORTS);
}
