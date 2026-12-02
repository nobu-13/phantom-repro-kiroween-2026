// HD-0034 WP-D4 (WP_D_UNIFIED_READINESS_CODE_ONLY): Automated Evidence Audit of one Reference Probe Evidence Manifest
// (reference-probe-evidence-manifest.ts) and the artifact bytes handed to the auditor. Pure: nothing is read, written,
// started, released or published. Three verdicts only, per rule and overall:
//   FAIL        the evidence contradicts itself or the claim: a required artifact is definitely absent (MISSING or
//               declared NOT_APPLICABLE), a digest differs, the authorization scope differs, a nonce is replayed or
//               bound to another run, a ledger / journal / registry does not replay, a cleaned claim with an
//               unresolved ownership, a stopped-process claim after a timeout, a command after the fence seal,
//               SYNTHETIC evidence submitted as MEASURED, a private value in the review summary
//   NOT_PROVEN  the evidence is consistent but something cannot be confirmed from it: an artifact unreadable or locked,
//               bytes not handed over, an unresolved ownership (Human Gate), a timeout (the process state is unknown),
//               an operator recovery still pending, a collection failure, an unobserved fence, a missing expected
//               value, and every PRODUCTION_CANDIDATE (no trusted production provenance exists in this scope)
//   PASS        only when no rule is FAIL or NOT_PROVEN. For SYNTHETIC_PIPELINE it means "the synthetic pipeline
//               evidence is complete and consistent", never a measured or a production result.
// The Human Final Review is never completed here (humanFinalReview PENDING); nothing is promoted to Measured.
//
// Rules A1-A15 (WP-D Unified Readiness design, section 11):
//   A1 artifacts present   A2 digests   A3 authorization scope   A4 nonce   A5 run / trial identity   A6 ledger
//   A7 journal   A8 process ownership   A9 timeout   A10 Execution Fence   A11 recovery   A12 collection failures
//   A13 golden values and Human Gate   A14 evidence class   A15 review summary
// HD-0035 / HD-0035-A1:
//   EXECUTION_ERROR  the execution entry threw: the registration, the processes, the VM and the fence are unknown. Every
//                    run artifact is checked when it was collected; a missing one is NOT_PROVEN (registration unknown),
//                    one declared NOT_APPLICABLE is FAIL. The result is never PASS (A9 and A11 are always NOT_PROVEN).
//   VM identity (A5) the authorized executionVmName is compared with the VM names derived from the ledger's resource ids
//                    (vmNameFor, lima-command.ts) and with the VM names in the journal's Lima commands. A different
//                    name is FAIL; missing evidence of a run that reached a VM is NOT_PROVEN. The number of VMs alone
//                    never proves the identity.
// HD-0036-A WP-0 (Evidence Boundary Closure):
//   closed command forms  every journal command is read against the seven existing command forms (version, list,
//                    create, start, delete, copy, shell). An operation outside them (for example a stop, which the
//                    command construction does not define) or a known operation in another form is never skipped: it
//                    is NOT_PROVEN in A5 (the VM it names cannot be read) and in A10 (the command set is not the closed
//                    one). A known form naming another VM stays FAIL.
//   (HD-0036-A3) A10 reads every journal command against the closed grammar of the existing builders (lima-command.ts
//                    buildLimaCommand, candidate-lima-transfer.ts copy / shell builders; the journal records the program
//                    and its arguments joined by single spaces): the fixed arguments of each operation, the authorized
//                    VM, the create configuration <dir>/<vm>.yaml, the copy source <root>/<stagingTrialId> and destination
//                    <vm>:/tmp/phantom-stage-<stagingTrialId>, and the 19 guest words of the shell commands (install,
//                    sha256sum, provision-runtime, the five Agent operations). A command outside it is NOT_PROVEN.
//                    The executable: the whole path, one path for the whole journal (mixed = FAIL), compared with the
//                    expected path the caller supplies (expected.limaExecutablePath; a different path = FAIL, none =
//                    NOT_PROVEN). A matching path proves no provenance: a REQUEST_DECLARED expectation comes from the run
//                    request itself, and no TRUSTED_INDEPENDENT identity exists in this scope, so A10 is NOT_PROVEN for
//                    every journal with commands (executableProvenance NOT_PROVEN). A process with the same user's
//                    rights can rewrite the whole journal consistently; the audit does not prevent that.
//   (HD-0036-B1) minimum command set  the journal must hold the commands the existing builders certainly ran for the
//                    stage the run reached (journalCommandExpectation): a preflight that passed ran --version and
//                    list --json; a RESOURCE_CREATED in the ledger means create ran; a DELETE_VERIFIED of a created VM
//                    means delete and list ran; a PREFLIGHT refusal for the Lima version or a leftover VM means that
//                    command ran. A certain command missing is FAIL (executed_without_journal_commands when the journal
//                    holds none); an execution whose commands are uncertain with an empty journal is NOT_PROVEN; a
//                    refusal before any command (a harness preflight, a stage before the backend, a host check) keeps
//                    its empty journal (no FAIL). No fixed command count is required.
//   (HD-0036-B1) executable identity   expected.limaExecutableIdentity, an assessment of
//                    reference-probe-executable-identity.ts: its FAIL rules are A10 FAIL, its other rules NOT_PROVEN; a
//                    value it did not issue is NOT_PROVEN. The start target identity stays NOT_PROVEN, so A10 still never
//                    passes a journal with commands.
//   no pass on failure    an exception inside the audit (a malformed input that passes the schema check, a throwing
//                    accessor) never escapes and never passes: every rule is NOT_PROVEN with the fixed reason
//                    audit_internal_error and the scope AUDIT_ERROR.
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { replayLedgerText, type LedgerRecord } from './ledger.ts';
import { buildLimaCommand, isSafeAbsolutePath, vmNameFor } from './lima-command.ts';
import { replayOwnershipJournal } from './ownership-journal.ts';
import {
  EVIDENCE_ARTIFACT_ROLES,
  commandRecordsFromJournal,
  evidenceManifestDigest,
  evidenceManifestSchemaRules,
  canonicalEvidenceJson,
  readAuthorizationFacts,
  referenceProbeEvidenceSummary,
  type EvidenceArtifactRole,
  type ReferenceProbeEvidenceManifest,
} from './reference-probe-evidence-manifest.ts';
import { executableIdentityAuditRules } from './reference-probe-executable-identity.ts';

export type AuditVerdict = 'PASS' | 'FAIL' | 'NOT_PROVEN';
export const EVIDENCE_AUDIT_RULE_IDS = Object.freeze(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15'] as const);
export type EvidenceAuditRuleId = (typeof EVIDENCE_AUDIT_RULE_IDS)[number];
export interface EvidenceAuditRuleResult {
  readonly id: EvidenceAuditRuleId;
  readonly verdict: AuditVerdict;
  readonly reasons: readonly string[];
}
export interface EvidenceAuditInput {
  readonly manifest: unknown;
  // The artifact bytes handed to the auditor (role -> bytes). A collected artifact whose bytes are not handed over
  // cannot be checked (NOT_PROVEN).
  readonly artifacts: Readonly<Partial<Record<EvidenceArtifactRole, Uint8Array>>>;
  // Values the auditor knows independently of the manifest (absent = NOT_PROVEN for the rule that needs it).
  readonly expected: {
    readonly headSha?: string; readonly policySha256?: string; readonly goldenDigest?: string; readonly humanGateDigest?: string;
    // HD-0036-A3: the expected Lima executable path and where that expectation comes from. REQUEST_DECLARED = taken from
    // the run request (not independent). TRUSTED_INDEPENDENT is not issued by anything in this scope; any provenance
    // other than REQUEST_DECLARED is read as an unavailable trusted identity (never as trusted).
    readonly limaExecutablePath?: string; readonly limaExecutableProvenance?: 'REQUEST_DECLARED' | 'TRUSTED_INDEPENDENT';
    // HD-0036-B1: an executable identity assessment (reference-probe-executable-identity.ts). Never a pass by itself.
    readonly limaExecutableIdentity?: unknown;
  };
  // What the evidence is submitted as.
  readonly submittedAs: 'SYNTHETIC_PIPELINE' | 'PRODUCTION_CANDIDATE' | 'MEASURED';
  // A review summary to check against the allowlist (optional).
  readonly summary?: unknown;
}
export interface EvidenceAuditReport {
  readonly verdict: AuditVerdict;
  readonly rules: readonly EvidenceAuditRuleResult[];
  readonly scope: 'SYNTHETIC_PIPELINE_CONSISTENCY' | 'PRODUCTION_CANDIDATE' | 'INVALID_MANIFEST' | 'AUDIT_ERROR';
  readonly measured: false;
  readonly productionAuthenticity: 'NOT_PROVEN';
  readonly realOsProof: 'NOT_PROVEN';
  // HD-0036-A3: no independently trusted identity of the Lima executable exists in this scope.
  readonly executableProvenance: 'NOT_PROVEN';
  readonly humanFinalReview: 'PENDING';
  readonly executionPermission: 'NOT_GRANTED';
}

const REPLAY_RULES = new Set(['nonce_replayed', 'authorization_replayed', 'probe_run_id_reused']);
// Stages at or before which no registry was read (the orchestrator refuses before opening it).
const BEFORE_REGISTRY = new Set(['NONE', 'HARNESS_PORTS', 'POLICY', 'PRODUCTION_PRECONDITION', 'ROOTS', 'RUNTIME_ARCHIVE', 'TRUST_ANCHOR', 'WATCHDOG', 'AUTHORIZATION_SCOPE',
  'CAPABILITIES', 'EXECUTION_BINDING', 'ADMISSION', 'REGISTRY']);
// Stages of a refusal after the run registration (the nonce was consumed; the run has a ledger and a journal).
const AFTER_REGISTRATION = new Set(['PERMIT', 'STAGING', 'TRANSPORT', 'SCOPE', 'GUEST', 'BACKEND', 'PREFLIGHT', 'CONTEXT_CHANGED', 'EXECUTION_FENCE']);
const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const text = (b: Uint8Array | undefined) => (b === undefined ? undefined : new TextDecoder().decode(b));

interface RegistryLine { readonly kind: string; readonly data: Record<string, unknown> }
// A read-only replay of the registry chain (run-registry/v1): canonical lines, seq, prev and digest. A torn final line
// is reported, never applied.
export function replayRegistryChain(t: string): { readonly ok: true; readonly lines: readonly RegistryLine[]; readonly tailBytes: number } | { readonly ok: false; readonly rule: string } {
  const nl = t.lastIndexOf('\n');
  const complete = nl < 0 ? '' : t.slice(0, nl);
  const tailBytes = new TextEncoder().encode(t.slice(nl + 1)).length;
  const lines: RegistryLine[] = [];
  let last = 'GENESIS';
  for (const line of complete === '' ? [] : complete.split('\n')) {
    let r: unknown;
    try {
      r = JSON.parse(line);
    } catch {
      return { ok: false, rule: 'registry_line_not_json' };
    }
    if (!isPlainDataRecord(r) || canonicalJson(r) !== line || Object.keys(r).sort().join(',') !== 'data,digest,kind,prev,seq,v') return { ok: false, rule: 'registry_line_malformed' };
    if (r.v !== 'run-registry/v1' || r.seq !== lines.length || r.prev !== last || !isPlainDataRecord(r.data) || typeof r.kind !== 'string') return { ok: false, rule: 'registry_chain_broken' };
    const { digest, ...rest } = r;
    if (digest !== `sha256:${sha256Hex(canonicalJson(rest) as string)}`) return { ok: false, rule: 'registry_digest_mismatch' };
    lines.push({ kind: r.kind, data: r.data });
    last = digest as string;
  }
  return { ok: true, lines, tailBytes };
}

function sealAuditReport(rules: readonly EvidenceAuditRuleResult[], scope: EvidenceAuditReport['scope']): EvidenceAuditReport {
  const verdict: AuditVerdict = rules.some((r) => r.verdict === 'FAIL') ? 'FAIL' : rules.some((r) => r.verdict === 'NOT_PROVEN') ? 'NOT_PROVEN' : 'PASS';
  return Object.freeze({
    verdict, rules: Object.freeze([...rules]), scope, measured: false as const, productionAuthenticity: 'NOT_PROVEN' as const, realOsProof: 'NOT_PROVEN' as const,
    executableProvenance: 'NOT_PROVEN' as const,
    humanFinalReview: 'PENDING' as const, executionPermission: 'NOT_GRANTED' as const,
  });
}
export const AUDIT_INTERNAL_ERROR = 'audit_internal_error' as const;
// HD-0036-A WP-0: the audit never throws and never passes after an internal failure.
export function auditReferenceProbeEvidence(input: EvidenceAuditInput): EvidenceAuditReport {
  try {
    return auditEvidenceCore(input);
  } catch {
    return sealAuditReport(EVIDENCE_AUDIT_RULE_IDS.map((id) => Object.freeze({ id, verdict: 'NOT_PROVEN' as const, reasons: Object.freeze([AUDIT_INTERNAL_ERROR]) })), 'AUDIT_ERROR');
  }
}

function auditEvidenceCore(input: EvidenceAuditInput): EvidenceAuditReport {
  const results = new Map<EvidenceAuditRuleId, { verdict: AuditVerdict; reasons: string[] }>();
  const mark = (id: EvidenceAuditRuleId, verdict: AuditVerdict, reason?: string) => {
    const r = results.get(id) ?? { verdict: 'PASS' as AuditVerdict, reasons: [] };
    if (verdict === 'FAIL' || (verdict === 'NOT_PROVEN' && r.verdict === 'PASS')) r.verdict = verdict;
    if (reason !== undefined && !r.reasons.includes(reason)) r.reasons.push(reason);
    results.set(id, r);
  };
  const fail = (id: EvidenceAuditRuleId, reason: string) => mark(id, 'FAIL', reason);
  const unproven = (id: EvidenceAuditRuleId, reason: string) => mark(id, 'NOT_PROVEN', reason);
  const pass = (id: EvidenceAuditRuleId) => mark(id, 'PASS');
  const finish = (scope: EvidenceAuditReport['scope']): EvidenceAuditReport => {
    for (const id of EVIDENCE_AUDIT_RULE_IDS) if (!results.has(id)) pass(id);
    const rules = EVIDENCE_AUDIT_RULE_IDS.map((id) => {
      const r = results.get(id)!;
      return Object.freeze({ id, verdict: r.verdict, reasons: Object.freeze([...r.reasons]) });
    });
    return sealAuditReport(rules, scope);
  };

  // A2 (first): the closed schema and the manifest digest. An invalid manifest is FAIL and nothing else is evaluated.
  const schema = evidenceManifestSchemaRules(input?.manifest);
  if (schema.length > 0 || evidenceManifestDigest(input.manifest) !== (input.manifest as ReferenceProbeEvidenceManifest).integrity.manifestDigest) {
    fail('A2', schema.length > 0 ? 'manifest_schema_invalid' : 'manifest_digest_mismatch');
    for (const id of EVIDENCE_AUDIT_RULE_IDS) if (id !== 'A2') unproven(id, 'not_evaluated_manifest_invalid');
    return finish('INVALID_MANIFEST');
  }
  const m = input.manifest as ReferenceProbeEvidenceManifest;
  const o = m.outcome;
  const id = m.identity;
  const supplied = (isPlainDataRecord(input.artifacts) ? input.artifacts : {}) as Partial<Record<EvidenceArtifactRole, unknown>>;
  const recordOf = (role: EvidenceArtifactRole) => m.artifacts.find((a) => a.role === role)!;
  const bytesOf = (role: EvidenceArtifactRole): Uint8Array | undefined => {
    const b = supplied[role];
    const rec = recordOf(role);
    return b instanceof Uint8Array && rec.status === 'COLLECTED' && rec.sha256 === sha256Hex(b) && rec.bytes === b.length ? b : undefined;
  };
  const executed = o.result !== 'NOT_EXECUTED';
  const execError = o.result === 'EXECUTION_ERROR';
  const registered = o.result === 'RUN_FINISHED' || o.result === 'TIMED_OUT' || (o.result === 'REFUSED' && AFTER_REGISTRATION.has(o.stage));
  const registryRead = executed && !execError && !BEFORE_REGISTRY.has(o.stage);
  const required = new Set<EvidenceAuditRole>(['authorization', 'preflight']);
  if (executed && !execError) required.add('orchestrator-report');
  if (registryRead || registered) required.add('registry');
  if (registered) { required.add('ledger'); required.add('journal'); }
  // An execution error: every run artifact may exist. Not collected = NOT_PROVEN; declared NOT_APPLICABLE = FAIL.
  if (execError) {
    unproven('A9', 'execution_error_process_state_unknown');
    for (const role of ['orchestrator-report', 'registry', 'ledger', 'journal'] as const) {
      const rec = recordOf(role);
      if (rec.status === 'NOT_APPLICABLE') fail('A1', `execution_error_artifact_declared_not_applicable:${role}`);
      else if (rec.status !== 'COLLECTED') unproven('A1', `execution_error_artifact_unavailable:${role}`);
    }
  }

  // A1: required artifacts.
  for (const role of EVIDENCE_ARTIFACT_ROLES) {
    const rec = recordOf(role);
    if (!required.has(role)) continue;
    if (rec.status === 'MISSING') fail('A1', `required_artifact_missing:${role}`);
    else if (rec.status === 'NOT_APPLICABLE') fail('A1', `required_artifact_declared_not_applicable:${role}`);
    else if (rec.status === 'UNREADABLE' || rec.status === 'LOCKED') unproven('A1', `required_artifact_${rec.status.toLowerCase()}:${role}`);
    else if (supplied[role] === undefined) unproven('A1', `artifact_bytes_not_supplied:${role}`);
  }
  // A2: every handed-over artifact equals its record.
  for (const role of EVIDENCE_ARTIFACT_ROLES) {
    const b = supplied[role];
    if (b === undefined) continue;
    const rec = recordOf(role);
    if (!(b instanceof Uint8Array)) fail('A2', `artifact_not_bytes:${role}`);
    else if (rec.status !== 'COLLECTED') fail('A2', `artifact_supplied_but_not_recorded:${role}`);
    else if (rec.sha256 !== sha256Hex(b) || rec.bytes !== b.length) fail('A2', `artifact_digest_mismatch:${role}`);
  }
  // A12: collection failures (consistent with the artifact records, and never a pass).
  const recordedFailures = m.artifacts.filter((a) => a.status === 'MISSING' || a.status === 'UNREADABLE' || a.status === 'LOCKED').map((a) => a.role);
  if (canonicalEvidenceJson([...m.collection.failures]) !== canonicalEvidenceJson(recordedFailures)) fail('A12', 'collection_failures_inconsistent');
  for (const role of m.collection.failures) unproven('A12', `collection_failure:${role}`);

  // A3: the authorization scope (from the envelope bytes; the signature is the gate's, not re-checked here).
  const auth = readAuthorizationFacts(bytesOf('authorization'));
  if (auth === undefined) {
    if (recordOf('authorization').status === 'COLLECTED' && supplied.authorization === undefined) unproven('A3', 'authorization_bytes_not_supplied');
    else fail('A3', 'authorization_absent_or_unparseable');
  } else {
    const same = (a: unknown, b: unknown, reason: string) => { if (a !== b) fail('A3', reason); };
    same(auth.authorizationDigest, id.authorizationDigest, 'authorization_digest_mismatch');
    same(auth.nonceDigest, id.nonceDigest, 'nonce_digest_mismatch');
    same(auth.auditedCommitSha, id.headSha, 'audited_commit_not_head');
    same(auth.integrityManifestDigest, id.eimV2Digest, 'integrity_manifest_mismatch');
    same(auth.guestAgentDigest, id.guestAgentDigest, 'guest_agent_mismatch');
    same(auth.nodeArchiveSha256, id.nodeRuntimeSha256, 'runtime_archive_pin_mismatch');
    same(auth.probeRunId, id.probeRunId, 'probe_run_id_mismatch');
    same(auth.stagingTrialId, id.stagingTrialId, 'staging_trial_id_mismatch');
    same(auth.executionTrialIndex, 0, 'trial_index_not_zero');
    same(auth.maxTrials, 1, 'more_than_one_trial_authorized');
    same(auth.maxVms, 1, 'more_than_one_vm_authorized');
    same(auth.operation, 'REFERENCE_PROBE_1TRIAL', 'operation_not_reference_probe');
    if (auth.draftCell !== 'R1' || auth.draftScenarioId !== 'ctl-plain' || auth.draftTrialNumber !== 1) fail('A3', 'slot_not_r1_ctl_plain_trial_1');
    if (input.expected?.headSha === undefined) unproven('A3', 'expected_head_not_supplied');
    else same(input.expected.headSha, id.headSha, 'head_not_expected_head');
    if (input.expected?.policySha256 === undefined) unproven('A3', 'expected_policy_not_supplied');
    else same(input.expected.policySha256, id.policySha256, 'policy_not_expected_policy');
    if (m.evidenceClass === 'PRODUCTION_CANDIDATE') unproven('A3', 'production_signature_not_verifiable_without_trust_anchor');
    // The archive: the approved pin needs the observed bytes equal to it; a synthetic test pin is only for synthetic evidence.
    if (id.archivePinMode === 'SYNTHETIC_TEST_PIN' && m.evidenceClass !== 'SYNTHETIC_PIPELINE') fail('A3', 'synthetic_test_pin_outside_synthetic_evidence');
    else if (id.archivePinMode === 'APPROVED_PIN' && (id.archiveSha256 === null || id.archiveSha256 !== id.nodeRuntimeSha256)) fail('A3', 'archive_not_approved_pin');
    else if (id.archivePinMode === 'NOT_CHECKED' && o.result !== 'NOT_EXECUTED') unproven('A3', 'archive_not_checked');
  }

  // A4 / A5 / A6 / A11: the registry, the ledger and the journal.
  const replayRules = o.rules.filter((r) => REPLAY_RULES.has(r));
  if (replayRules.length > 0) fail('A4', `nonce_replay_attempt:${replayRules.join('+')}`);
  const regBytes = bytesOf('registry');
  let registrations: RegistryLine[] = [];
  let lines: readonly RegistryLine[] = [];
  if (regBytes !== undefined) {
    const reg = replayRegistryChain(text(regBytes)!);
    if (!reg.ok) { fail('A4', `registry_${reg.rule}`); fail('A6', `registry_${reg.rule}`); }
    else {
      lines = reg.lines;
      if (reg.tailBytes > 0) unproven('A4', 'registry_torn_tail');
      registrations = reg.lines.filter((l) => (l.kind === 'RUN_REGISTERED' || l.kind === 'RUN_REGISTERED_AT') && typeof l.data.nonce === 'string');
    }
  } else if (required.has('registry') && recordOf('registry').status === 'COLLECTED') unproven('A4', 'registry_bytes_not_supplied');
  else if (required.has('registry')) fail('A4', 'registry_absent');
  // After an execution error the registry itself says whether this run was registered.
  const registeredByRegistry = registrations.some((l) => l.data.runId === id.probeRunId);
  const effectiveRegistered = registered || (execError && registeredByRegistry);
  if (execError && regBytes === undefined) unproven('A4', 'execution_error_registration_unknown');
  if (regBytes !== undefined && id.nonceDigest !== null) {
    const byNonce = registrations.filter((l) => `sha256:${sha256Hex(l.data.nonce as string)}` === id.nonceDigest);
    const byRun = registrations.filter((l) => l.data.runId === id.probeRunId);
    if (effectiveRegistered) {
      if (byNonce.length === 0) fail('A4', 'nonce_not_consumed');
      else if (byNonce.length > 1) fail('A4', 'nonce_consumed_more_than_once');
      else if (byNonce[0]!.data.runId !== id.probeRunId) fail('A4', 'nonce_bound_to_other_run');
      if (byRun.length > 1) fail('A5', 'probe_run_id_registered_more_than_once');
      if (byRun.length === 0) fail('A5', 'probe_run_not_registered');
    } else if (byNonce.length > 0) fail('A4', 'nonce_previously_consumed');
  } else if (effectiveRegistered && id.nonceDigest === null) fail('A4', 'nonce_digest_absent');
  const runId = id.probeRunId;
  if (registered && runId === null) fail('A5', 'probe_run_id_absent');
  const closedLine = lines.find((l) => l.kind === 'RUN_CLOSED' && l.data.runId === runId);
  const recoveredLine = lines.find((l) => l.kind === 'RUN_RECOVERED' && l.data.runId === runId);
  // A6: the ledger.
  const ledgerBytes = bytesOf('ledger');
  let ledgerResourceIds: readonly string[] | undefined;
  let ledgerRecords: readonly LedgerRecord[] | undefined;
  if (effectiveRegistered || (execError && ledgerBytes !== undefined)) {
    if (ledgerBytes === undefined) (recordOf('ledger').status === 'COLLECTED' || recordOf('ledger').status === 'UNREADABLE' || recordOf('ledger').status === 'LOCKED' ? unproven : fail)('A6', 'ledger_not_available');
    else {
      const replay = replayLedgerText(text(ledgerBytes)!);
      if (!replay.ok) fail('A6', `ledger_${replay.rule}`);
      else {
        if (replay.tailPartialBytes > 0) fail('A6', 'ledger_torn_tail');
        if (replay.view.runId !== runId) fail('A5', 'ledger_run_id_mismatch');
        if (replay.view.trials.some((t) => t.trialIndex !== 0) || replay.view.trials.length > 1) fail('A5', 'ledger_more_than_the_probe_trial');
        if (replay.view.resources.length > 1) fail('A5', 'ledger_more_than_one_vm');
        ledgerResourceIds = replay.view.resources.map((r) => r.resourceId);
        ledgerRecords = replay.view.records;
        if (execError) {
          // The closed state after an execution error is unknown: the claim is NOT_CLOSED, the registry may say otherwise.
          if (closedLine !== undefined || recoveredLine !== undefined) unproven('A6', 'execution_error_close_state_unknown');
        } else if (o.closed === 'CLOSED') {
          if (closedLine === undefined && recoveredLine === undefined) fail('A6', 'closed_claim_without_registry_close');
          const line = closedLine ?? recoveredLine;
          if (line !== undefined && (line.data.ledgerDigest !== replay.view.lastDigest || line.data.finalState !== replay.view.state)) fail('A6', 'registry_close_not_ledger_state');
          if (o.finalState !== replay.view.state) fail('A6', 'final_state_not_ledger_state');
        } else if (closedLine !== undefined) fail('A6', 'registry_closed_but_claimed_open');
      }
    }
  }
  // A7 / A8 / A10: the journal, the ownership and the commands.
  const journalBytes = bytesOf('journal');
  let journalVmNames: { readonly names: readonly string[]; readonly unparseable: number } | undefined;
  if (effectiveRegistered || (execError && journalBytes !== undefined)) {
    if (journalBytes === undefined) {
      (recordOf('journal').status === 'MISSING' || recordOf('journal').status === 'NOT_APPLICABLE' ? fail : unproven)('A7', 'journal_not_available');
      unproven('A8', 'ownership_not_checkable');
    } else if (runId !== null) {
      const replay = replayOwnershipJournal(text(journalBytes)!, runId);
      if (!replay.ok) {
        if (replay.rule === 'ownership_journal_incomplete') unproven('A7', replay.rule);
        else fail('A7', replay.rule);
        unproven('A8', 'ownership_not_checkable');
      } else {
        journalVmNames = vmNamesOfCommands(replay.records.map((r) => r.command));
        if (execError) unproven('A8', 'execution_error_ownership_unknown');
        if (replay.unresolved.length > 0) {
          if (o.ownership !== 'UNCONFIRMED' || o.staging === 'REMOVED' || o.closed === 'CLOSED') fail('A8', 'cleaned_claim_with_unresolved_ownership');
          else unproven('A8', 'ownership_unresolved_human_gate');
        } else if (o.ownership === 'UNCONFIRMED' && replay.records.length > 0 && !execError) fail('A8', 'ownership_claim_not_journal');
        const derived = commandRecordsFromJournal(journalBytes, runId);
        if (!derived.ok || canonicalEvidenceJson(derived.commands) !== canonicalEvidenceJson(m.commands)) fail('A10', 'command_records_not_from_journal');
        // HD-0036-A WP-0 / HD-0036-A3: every command against the closed grammar; the executable and its provenance.
        const g = checkJournalCommands(replay.records.map((r) => r.command), {
          vmName: typeof auth?.executionVmName === 'string' ? auth.executionVmName : undefined, stagingTrialId: id.stagingTrialId,
          expectedPath: input.expected?.limaExecutablePath, provenance: input.expected?.limaExecutableProvenance,
        });
        for (const r of g.fail) fail('A10', r);
        for (const r of g.unproven) unproven('A10', r);
        // HD-0036-B1: the executable identity, when one is handed over (never a pass for a journal with commands).
        const commands = replay.records.map((r) => r.command);
        if (commands.length > 0 && input.expected !== undefined && Object.hasOwn(input.expected, 'limaExecutableIdentity')) {
          const x = executableIdentityAuditRules(input.expected.limaExecutableIdentity, [...new Set(commands.map((c) => (typeof c === 'string' ? c.split(' ')[0] as string : '')))]);
          for (const r of x.fail) fail('A10', r);
          for (const r of x.unproven) unproven('A10', r);
        }
        // HD-0036-B1 (P1-2): the commands the stage and the ledger say certainly ran must be in the journal.
        const e = journalCommandExpectation(o, ledgerRecords, execError);
        const forms = new Set(commands.map((c) => classifyJournalCommand(c).form));
        if (commands.length === 0 && e.required.length > 0) fail('A10', 'executed_without_journal_commands');
        for (const form of e.required) if (!forms.has(form)) fail('A10', `journal_required_command_missing:${form}`);
        if (commands.length === 0 && e.required.length === 0 && e.uncertain) unproven('A10', 'journal_empty_execution_uncertain');
      }
      if (o.result === 'TIMED_OUT') unproven('A7', 'journal_closed_at_hard_deadline_later_events_unrecorded');
    }
  } else {
    if (m.commands.length > 0) fail('A10', 'commands_without_registered_run');
  }
  // A9: the timeout never says that a process stopped.
  if (o.result === 'TIMED_OUT') {
    if (o.processState !== 'UNKNOWN') fail('A9', 'timed_out_with_process_stop_claim');
    if (o.staging === 'REMOVED' || o.closed === 'CLOSED' || o.recovery !== 'OPERATOR_REQUIRED') fail('A9', 'timed_out_with_cleanup_claim');
    unproven('A9', 'timed_out_process_state_unknown');
  } else if (o.cancellation.includes('hard_deadline')) fail('A9', 'hard_deadline_without_timed_out');
  // A10: the Execution Fence.
  if (execError) unproven('A10', 'execution_error_fence_state_unknown');
  else if (registered) {
    if (o.fence.state !== 'SEALED') fail('A10', 'fence_not_sealed_after_run');
    else if (o.fence.commandsAfterSeal === null) unproven('A10', 'commands_after_seal_not_observed');
    else if (o.fence.commandsAfterSeal > 0) fail('A10', 'command_after_fence_seal');
  }
  // A11: recovery.
  if (o.recovery === 'OPERATOR_REQUIRED') {
    if (o.closed === 'CLOSED' && recoveredLine === undefined) fail('A11', 'operator_required_but_closed_without_recovery_record');
    else unproven('A11', 'operator_recovery_pending');
  } else if (registered && o.closed !== 'CLOSED') fail('A11', 'recovery_none_but_run_open');
  // A5 (HD-0035): the VM identity, from evidence other than the VM count.
  const authorizedVm = auth?.executionVmName;
  const reachedVm = o.result === 'RUN_FINISHED' || o.result === 'TIMED_OUT' || execError || (ledgerResourceIds?.length ?? 0) > 0 || (journalVmNames?.names.length ?? 0) > 0 ||
    (journalVmNames?.unparseable ?? 0) > 0;
  if (auth !== undefined && (typeof authorizedVm !== 'string' || !VM_NAME.test(authorizedVm))) fail('A5', 'authorized_vm_name_invalid');
  else if (auth !== undefined && reachedVm) {
    const fromLedger = ledgerResourceIds?.map((r) => vmNameFor(r));
    if (fromLedger === undefined) unproven('A5', 'vm_identity_ledger_not_available');
    else if (fromLedger.some((v) => v !== authorizedVm)) fail('A5', 'ledger_vm_not_authorized_vm');
    else if (fromLedger.length === 0) unproven('A5', 'vm_identity_not_in_ledger');
    if (journalVmNames === undefined) unproven('A5', 'vm_identity_journal_not_available');
    else {
      if (journalVmNames.names.some((v) => v !== authorizedVm)) fail('A5', 'journal_vm_not_authorized_vm');
      else if (journalVmNames.names.length === 0) unproven('A5', 'vm_identity_not_in_journal');
      if (journalVmNames.unparseable > 0) unproven('A5', 'journal_vm_command_unparseable');
    }
  }
  // A13: golden values and the Human Gate.
  for (const [k, v] of [['goldenDigest', id.goldenDigest], ['humanGateDigest', id.humanGateDigest]] as const) {
    const exp = input.expected?.[k];
    if (v === null) unproven('A13', `${k}_not_recorded`);
    else if (exp === undefined) unproven('A13', `${k}_expected_not_supplied`);
    else if (exp !== v) fail('A13', `${k}_changed`);
  }
  // A14: the evidence class and the claim.
  if (input.submittedAs === 'MEASURED') fail('A14', m.evidenceClass === 'SYNTHETIC_PIPELINE' ? 'synthetic_submitted_as_measured' : 'measured_promotion_not_authorized');
  else if (input.submittedAs !== m.evidenceClass) fail('A14', 'submitted_class_not_manifest_class');
  if (m.evidenceClass === 'PRODUCTION_CANDIDATE') unproven('A14', 'production_provenance_not_trusted');
  // A15: the review summary is the allowlisted one and carries no private value.
  const summary = referenceProbeEvidenceSummary(m);
  if (summary === undefined) fail('A15', 'summary_not_buildable');
  else {
    const s = canonicalEvidenceJson(summary) ?? '';
    const privateValues = [auth?.nonce, id.probeRunId, id.stagingTrialId].filter((v): v is string => typeof v === 'string' && v.length > 0);
    // Private values of this run, any absolute host path, a probe VM name, key material markers.
    const { schema: _schema, ...body } = summary;
    const b = canonicalEvidenceJson(body) ?? '';
    if (privateValues.some((v) => b.includes(v)) || /"\/|\/(Users|private|var|tmp|home|Volumes|opt)\b|prc-[0-9a-f]{16}|PRIVATE|BEGIN/.test(b)) fail('A15', 'private_value_in_summary');
    if (input.summary !== undefined && canonicalEvidenceJson(input.summary) !== s) fail('A15', 'summary_not_allowlisted');
  }
  return finish(m.evidenceClass === 'PRODUCTION_CANDIDATE' ? 'PRODUCTION_CANDIDATE' : 'SYNTHETIC_PIPELINE_CONSISTENCY');
}
type EvidenceAuditRole = EvidenceArtifactRole;

const VM_NAME = /^prc-[0-9a-f]{16}$/;
// HD-0036-A WP-0: the seven existing command forms (lima-command.ts and candidate-lima-transfer.ts; the command is the
// program and its arguments joined by single spaces):
//   version: --version   list: list --json   create --tty=false --name <vm> <config>   start --tty=false <vm>
//   delete --force <vm>   copy --backend=scp -r <hostDir> <vm>:<guestDir>   shell --workdir / <vm> sudo -n <words>
// version and list name no VM. Any other operation is UNKNOWN_OPERATION (never skipped); a known operation in another
// form is MALFORMED; a VM-form command whose VM is not a probe VM name is MALFORMED as well.
export const JOURNAL_COMMAND_FORMS = Object.freeze(['version', 'list', 'create', 'start', 'delete', 'copy', 'shell'] as const);
export type JournalCommandForm = (typeof JOURNAL_COMMAND_FORMS)[number] | 'UNKNOWN_OPERATION' | 'MALFORMED';
export function classifyJournalCommand(command: unknown): { readonly form: JournalCommandForm; readonly vm: string | undefined } {
  const out = (form: JournalCommandForm, vm?: string) => Object.freeze({ form, vm });
  if (typeof command !== 'string' || command.length === 0) return out('MALFORMED');
  const t = command.split(' ');
  if (t.length < 2 || t.some((w) => w.length === 0)) return out('MALFORMED');
  const op = t[1];
  let vm: string | undefined;
  switch (op) {
    case '--version': return out(t.length === 2 ? 'version' : 'MALFORMED');
    case 'list': return out(t.length === 3 && t[2] === '--json' ? 'list' : 'MALFORMED');
    case 'create': vm = t[2] === '--tty=false' && t[3] === '--name' && t.length === 6 ? t[4] : undefined; break;
    case 'start': vm = t[2] === '--tty=false' && t.length === 4 ? t[3] : undefined; break;
    case 'delete': vm = t[2] === '--force' && t.length === 4 ? t[3] : undefined; break;
    case 'copy': {
      const target = t[5]?.split(':');
      vm = t[2] === '--backend=scp' && t[3] === '-r' && t.length === 6 && target?.length === 2 && target[1]!.length > 0 ? target[0] : undefined;
      break;
    }
    case 'shell': vm = t[2] === '--workdir' && t[3] === '/' && t[5] === 'sudo' && t[6] === '-n' && t.length >= 8 ? t[4] : undefined; break;
    default: return out('UNKNOWN_OPERATION');
  }
  return vm !== undefined && VM_NAME.test(vm) ? out(op as JournalCommandForm, vm) : out('MALFORMED');
}
// The VM names of the journal's Lima commands. A command that is not one of the seven forms, or whose form is broken,
// is counted as unparseable (HD-0036-A: an unknown operation is counted too, never skipped).
export function vmNamesOfCommands(commands: readonly string[]): { readonly names: readonly string[]; readonly unparseable: number } {
  const names: string[] = [];
  let unparseable = 0;
  for (const c of commands) {
    const k = classifyJournalCommand(c);
    if (k.form === 'UNKNOWN_OPERATION' || k.form === 'MALFORMED') unparseable += 1;
    else if (k.vm !== undefined) names.push(k.vm);
  }
  return Object.freeze({ names: Object.freeze([...new Set(names)]), unparseable });
}

// --- HD-0036-A3: closed journal command grammar and executable provenance ---------------------------------------------
// Equal to candidate-lima-transfer.ts GUEST_STAGE_PARENT / GUEST_STAGE_PREFIX / GUEST_AGENT_DIR / GUEST_AGENT_PATH /
// GUEST_INSTALL_BINARY / GUEST_SHA256SUM_BINARY / AGENT_OPERATIONS / BOOTSTRAP_AGENT_FILES / BOOTSTRAP_RUNTIME_ARCHIVE
// (pinned by a test; not imported, the audit's import list stays the reviewed one).
export const JOURNAL_GUEST_STAGE_PREFIX = '/tmp/phantom-stage-' as const;
export const JOURNAL_GUEST_AGENT_DIR = '/opt/phantom/agent' as const;
export const JOURNAL_AGENT_OPERATIONS = Object.freeze(['verify-runtime', 'install-bundle', 'prepare-unit', 'run-trial', 'cleanup-unit'] as const);
export const JOURNAL_BOOTSTRAP_FILES = Object.freeze(['agent', 'join-cgroup.sh', 'main.ts', 'protocol.ts', 'provision-runtime.sh', 'unit-init.sh'] as const);
export const JOURNAL_EXECUTABLE_BOOTSTRAP_FILES = Object.freeze(['agent', 'join-cgroup.sh', 'provision-runtime.sh', 'unit-init.sh'] as const);
export const JOURNAL_RUNTIME_ARCHIVE = 'node-v26.13.0-linux-arm64.tar.gz' as const;
const INSTALL = '/usr/bin/install';
// The executable path form: a safe absolute path (lima-command.ts isSafeAbsolutePath). The whole path is compared.
export function isLimaExecutablePathForm(p: unknown): p is string {
  return isSafeAbsolutePath(p);
}
// The executable path a Lima context declares, read through the existing builder (buildLimaCommand 'version', argv[0]),
// so the same validation applies (an invalid context declares nothing). Nothing is run. For the harness this is
// REQUEST_DECLARED: the context comes from the run request, it is not an independent identity.
export function declaredLimaExecutablePath(limaContext: unknown): string | undefined {
  try {
    const b = buildLimaCommand(limaContext as Parameters<typeof buildLimaCommand>[0], 'version');
    return b.ok ? b.command.argv[0] : undefined;
  } catch {
    return undefined;
  }
}
const SHA256SUM = '/usr/bin/sha256sum';
export interface JournalGrammarContext {
  readonly vmName: string | undefined;
  readonly stagingTrialId: string | null | undefined;
}
// One command against the closed grammar. rule undefined = the command is exactly one of the existing forms for this
// VM and trial. The form is reported even for a rule (NOT_PROVEN), so an unknown operation is never skipped.
export function checkJournalCommandGrammar(command: unknown, ctx: JournalGrammarContext): { readonly form: JournalCommandForm; readonly executable: string | undefined; readonly rule: string | undefined } {
  const out = (form: JournalCommandForm, executable: string | undefined, rule?: string) => Object.freeze({ form, executable, rule });
  if (typeof command !== 'string' || command.length === 0) return out('MALFORMED', undefined, 'journal_command_form_unknown');
  const t = command.split(' ');
  if (t.length < 2 || t.some((w) => w.length === 0)) return out('MALFORMED', undefined, 'journal_command_form_unknown');
  const exe = t[0] as string;
  const vm = ctx.vmName;
  const trial = ctx.stagingTrialId;
  if (typeof vm !== 'string' || !VM_NAME.test(vm) || typeof trial !== 'string' || !/^[a-z0-9][a-z0-9-]{0,127}$/.test(trial)) return out(classifyJournalCommand(command).form, exe, 'journal_command_context_unavailable');
  const stage = `${JOURNAL_GUEST_STAGE_PREFIX}${trial}`;
  const op = t[1];
  const same = (expected: readonly string[]) => t.length === expected.length + 1 && expected.every((w, i) => t[i + 1] === w);
  switch (op) {
    case '--version': return t.length === 2 ? out('version', exe) : out('MALFORMED', exe, 'journal_command_form_unknown');
    case 'list': return same(['list', '--json']) ? out('list', exe) : out('MALFORMED', exe, 'journal_command_form_unknown');
    case 'start': return same(['start', '--tty=false', vm]) ? out('start', exe) : out('MALFORMED', exe, 'journal_command_form_unknown');
    case 'delete': return same(['delete', '--force', vm]) ? out('delete', exe) : out('MALFORMED', exe, 'journal_command_form_unknown');
    case 'create': {
      if (t.length !== 6 || t[2] !== '--tty=false' || t[3] !== '--name' || t[4] !== vm) return out('MALFORMED', exe, 'journal_command_form_unknown');
      const config = t[5] as string;
      return isSafeAbsolutePath(config) && config.endsWith(`/${vm}.yaml`) && config !== `/${vm}.yaml` ? out('create', exe) : out('MALFORMED', exe, 'journal_create_config_path_invalid');
    }
    case 'copy': {
      if (t.length !== 6 || t[2] !== '--backend=scp' || t[3] !== '-r') return out('MALFORMED', exe, 'journal_command_form_unknown');
      const source = t[4] as string;
      if (!isSafeAbsolutePath(source) || !source.endsWith(`/${trial}`) || source === `/${trial}`) return out('MALFORMED', exe, 'journal_copy_source_invalid');
      return t[5] === `${vm}:${stage}` ? out('copy', exe) : out('MALFORMED', exe, 'journal_copy_destination_invalid');
    }
    case 'shell': {
      if (t.length < 8 || t[2] !== '--workdir' || t[3] !== '/' || t[4] !== vm || t[5] !== 'sudo' || t[6] !== '-n') return out('MALFORMED', exe, 'journal_command_form_unknown');
      const words = t.slice(7);
      const eq = (expected: readonly string[]) => words.length === expected.length && expected.every((w, i) => words[i] === w);
      const allowed = [
        ...JOURNAL_BOOTSTRAP_FILES.map((f) => [INSTALL, '-o', 'root', '-g', 'root', '-m', (JOURNAL_EXECUTABLE_BOOTSTRAP_FILES as readonly string[]).includes(f) ? '0555' : '0444', '-D', `${stage}/bootstrap/${f}`, `${JOURNAL_GUEST_AGENT_DIR}/${f}`]),
        ...JOURNAL_BOOTSTRAP_FILES.map((f) => [SHA256SUM, '--', `${JOURNAL_GUEST_AGENT_DIR}/${f}`]),
        [`${JOURNAL_GUEST_AGENT_DIR}/provision-runtime.sh`, `${stage}/bootstrap/${JOURNAL_RUNTIME_ARCHIVE}`],
        ...JOURNAL_AGENT_OPERATIONS.map((o) => [`${JOURNAL_GUEST_AGENT_DIR}/agent`, o, `${stage}/agent-request.json`]),
      ];
      return allowed.some(eq) ? out('shell', exe) : out('MALFORMED', exe, 'journal_shell_operation_not_allowed');
    }
    default: return out('UNKNOWN_OPERATION', exe, 'journal_command_operation_unknown');
  }
}
// All commands of one journal: the grammar of each, one executable path for all, and the expected path. Returns the
// FAIL and NOT_PROVEN reasons (never a PASS by itself: a journal with commands always leaves the executable
// provenance NOT_PROVEN in this scope).
export function checkJournalCommands(commands: readonly string[], ctx: JournalGrammarContext & { readonly expectedPath: unknown; readonly provenance: unknown }):
  { readonly fail: readonly string[]; readonly unproven: readonly string[] } {
  const fail = new Set<string>();
  const unproven = new Set<string>();
  const exes = new Set<string>();
  for (const c of commands) {
    const g = checkJournalCommandGrammar(c, ctx);
    if (g.rule !== undefined) unproven.add(g.rule);
    if (g.executable !== undefined) exes.add(g.executable);
    else if (typeof c === 'string' && c.length > 0) exes.add(c.split(' ')[0] as string);
  }
  if (commands.length > 0) {
    if (exes.size > 1) fail.add('journal_executable_mixed');
    for (const e of exes) if (!isLimaExecutablePathForm(e)) unproven.add('journal_executable_form_invalid');
    const expected = ctx.expectedPath;
    if (expected === undefined) unproven.add('lima_executable_expected_not_supplied');
    else if (!isLimaExecutablePathForm(expected)) unproven.add('lima_executable_expected_invalid');
    else {
      if ([...exes].some((e) => e !== expected)) fail.add('journal_executable_not_expected');
      // A matching path is not provenance: request-declared is not independent, and no trusted identity exists here.
      unproven.add(ctx.provenance === 'REQUEST_DECLARED' ? 'lima_executable_provenance_request_declared' : 'lima_executable_trusted_identity_not_available');
    }
  }
  return Object.freeze({ fail: Object.freeze([...fail]), unproven: Object.freeze([...unproven]) });
}

// --- HD-0036-B1: the minimum journal command set (P1-2) ---------------------------------------------------------------
// Derived from the stage the run reached and the existing command contract (lima-backend.ts: the preflight runs
// --version then list --json once every host check passed; createTrialVm runs list then create; the deletion of a VM
// whose creation succeeded runs list, delete --force and list; the journal records a command before it is started) and
// from the ledger the Controller wrote (RESOURCE_CREATED only after create exited 0; DELETE_VERIFIED of a created VM
// only after delete --force exited 0). Nothing here assumes a fixed number of commands.
//   required   forms that certainly ran (missing: FAIL)
//   uncertain  some command may have started but none is certain (an empty journal: NOT_PROVEN, not FAIL)
const CERTAIN_PREFLIGHT_RULES: Readonly<Record<string, readonly JournalCommandForm[]>> = Object.freeze({
  lima_version_not_2_2_1: Object.freeze(['version'] as const),
  leftover_trial_vm_present: Object.freeze(['list'] as const),
});
export function journalCommandExpectation(o: { readonly result: string; readonly stage: string; readonly rules: readonly string[] }, ledger: readonly LedgerRecord[] | undefined, execError: boolean):
  { readonly required: readonly JournalCommandForm[]; readonly uncertain: boolean } {
  const required = new Set<JournalCommandForm>();
  let uncertain = execError;
  const sealedAfterPreflight = o.rules.some((r) => r.startsWith('execution_fence_sealed:'));
  const preflightPassed = o.result === 'RUN_FINISHED' || (o.result === 'TIMED_OUT' && o.stage === 'CONTROLLER') || (o.result === 'REFUSED' && o.stage === 'CONTEXT_CHANGED') ||
    (o.result === 'REFUSED' && o.stage === 'EXECUTION_FENCE' && sealedAfterPreflight);
  if (preflightPassed) { required.add('version'); required.add('list'); }
  if (o.result === 'TIMED_OUT' && o.stage === 'PREFLIGHT') uncertain = true;
  if (o.result === 'REFUSED' && o.stage === 'EXECUTION_FENCE' && !sealedAfterPreflight) uncertain = true;
  if (o.result === 'REFUSED' && o.stage === 'PREFLIGHT')
    for (const r of o.rules) {
      for (const form of CERTAIN_PREFLIGHT_RULES[r] ?? []) required.add(form);
      if (r.startsWith('version_') || r.startsWith('list_')) uncertain = true;
    }
  const created = new Set<string>();
  for (const rec of ledger ?? []) {
    const id = (rec.data as Record<string, unknown> | undefined)?.resourceId;
    if (typeof id !== 'string') continue;
    if (rec.kind === 'RESOURCE_CREATED') { created.add(id); required.add('list'); required.add('create'); }
    if (rec.kind === 'DELETE_VERIFIED' && created.has(id)) { required.add('list'); required.add('delete'); }
  }
  return Object.freeze({ required: Object.freeze(JOURNAL_COMMAND_FORMS.filter((f) => required.has(f))), uncertain });
}
