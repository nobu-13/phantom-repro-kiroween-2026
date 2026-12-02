// Stage 2A WP2 (code only): the Candidate run executor on the guest side of the B2 Lima backend.
// CandidateGuestAgent has the shape of the backend's GuestAgent (verifyRuntime / prepareUnit / runTarget; lima-backend.ts),
// so the existing B2 Controller, Ledger, Admission and LimaBackend drive it unchanged: the Controller decides the trial
// order, the write-ahead ledger records every VM, the backend creates / starts / checks / deletes the VM. The executor
// only moves one planned trial through the fixed H-14 transfer operations (copy-in, then the enumerated Agent operations)
// and keeps the Agent's answers. It does not import the backend (the static rule of candidate-integration.test.ts); the
// structural match is checked by the tests that plug it into LimaBackend.
//
// Per trial, strictly in this order (any other order is refused, nothing is retried):
//   IDLE -verifyRuntime-> STAGED -> RUNTIME_VERIFIED -prepareUnit-> BUNDLE_INSTALLED -> UNIT_READY -runTarget-> RAN -> COLLECTED
//   any failure -> FAILED (after a started run-trial, cleanup-unit is still sent once)
// Rules:
//   - authorization fails closed: the production factory is always refused (CANDIDATE_OPERATIONS_ENABLED is false and the
//     production verifier has no trust anchor); the handoff's ADMITTED decision is never permission to execute;
//   - identities are checked again before anything is staged: eim-v3 integrity, plan digest, bundle digests, bundle side
//     and Candidate / reference snapshot binding, the request digest and its bundle and scenario, and the bytes of every
//     staged file against its bundle entry (a substituted Candidate or reference file is refused);
//   - each planned trial is bound to exactly one VM name and one Controller slot; a second request for the same trial, a
//     request for an unknown VM or a slot that does not match the plan is refused (duplicate / replay);
//   - the Agent's output is untrusted: operation responses and the trial response go through the strict parsers of
//     candidate-guest-agent.ts; the engagement observer (candidate-engagement.ts) reads only the Agent's trace facts;
//   - nothing here decides a verdict or writes a RunRecord.
// No transfer transport implementation exists in this package; tests inject fakes.
import { createHash } from 'node:crypto';
import { CELLS, type Cell } from '@phantom-repro/verifier-core';
import { canonicalJson, canonicalSha256Digest } from './canonical-digest.ts';
import { observeEngagement, type EngagementObservation } from './candidate-engagement.ts';
import { MAX_AGENT_RESPONSE_BYTES, parseAgentOperationResponse, parseAgentResponse, type AgentTrialResult } from './candidate-guest-agent.ts';
import type { HandedOffCandidate } from './candidate-handoff.ts';
import { parseCandidateIntegrityDigest } from './candidate-integrity.ts';
import { BOOTSTRAP_AGENT_FILES, BOOTSTRAP_RUNTIME_ARCHIVE, GUEST_AGENT_DIR, buildAgentCommand, buildBootstrapDigestCommand, buildBootstrapInstallCommand, buildCopyInCommand,
  buildProvisionRuntimeCommand, parseSha256sumLine, type AgentOperation, type TransferCommand, type TransferContext } from './candidate-lima-transfer.ts';
import { guestAgentDigestOf } from './code-integrity.ts';
import { NODE_RUNTIME_PIN } from './runtime-pin.ts';
import { CANDIDATE_OPERATIONS_ENABLED, verifyCandidateAuthorization } from './candidate-run-authorization.ts';
import type { CandidateRunPlan, PlannedTrial } from './candidate-run-orchestrator.ts';
import type { RuntimeBundle } from './candidate-runtime-bundle.ts';

export interface TransferTransport {
  run(command: TransferCommand): unknown;
}
export interface StagingWriter {
  // Writes one staged file under the host staging root (exclusive create). Anything but 'WRITTEN' is a failure.
  write(rel: string, bytes: Uint8Array): unknown;
}

// Local structural copies of the Controller types (controller-core.ts), so that this module imports no Controller code.
export interface ExecutorTrialSlot { readonly trialIndex: number; readonly scenarioId: string; readonly cell: string; readonly trialNumber: number }
export type ExecutorProbe = () => 'CONTINUE' | 'STOP_RUN_DEADLINE' | 'STOP_CANCELLED';
export type UnitResult = 'UNIT_READY' | 'STOPPED_RUN_DEADLINE' | 'STOPPED_CANCELLED' | 'UNIT_PREPARE_FAILED';
export interface TargetFacts { readonly targetPreExecRecorded: boolean | null; readonly stoppedBy: 'NONE' | 'TRIAL_WALL' | 'RUN_DEADLINE' | 'CANCELLED' | null }

export interface CandidateExecutorInput {
  readonly plan: CandidateRunPlan;
  readonly planDigest: string;
  readonly handoff: HandedOffCandidate;
  readonly bundles: Readonly<Record<Cell, { readonly bundle: RuntimeBundle; readonly bundleDigest: string }>>;
  // guestPath -> bytes of every file entry of the cell's bundle.
  readonly contents: Readonly<Record<Cell, ReadonlyMap<string, Uint8Array>>>;
  readonly transfer: TransferContext;
  // The guest bootstrap: the Agent files (exactly the closed set) with the digest the human authorized, and the bytes of
  // the human-supplied runtime archive (checked against the pin). Neither is in the approved image.
  readonly bootstrap: {
    readonly agentFiles: readonly { readonly name: string; readonly bytes: Uint8Array }[];
    readonly guestAgentDigest: string;
    readonly runtimeArchive: Uint8Array;
  };
}

// The trial wall plus grace must fit in the Agent transport timeout with this margin (the Agent's own cleanup, the
// strace exit, the ssh session); a timeout that could cut a run short is refused.
export const AGENT_TIMEOUT_MARGIN_MS = 30_000;

export type TrialState = 'IDLE' | 'STAGED' | 'RUNTIME_VERIFIED' | 'BUNDLE_INSTALLED' | 'UNIT_READY' | 'RAN' | 'COLLECTED' | 'FAILED';

export interface TrialOutcome {
  readonly trialId: string;
  readonly state: TrialState;
  readonly rules: readonly string[];
  // The Agent's trial response, exactly as received (only when it parsed).
  readonly responseBytes?: Uint8Array;
  readonly result?: AgentTrialResult;
  readonly engagement?: EngagementObservation;
  readonly cleanupConfirmed: boolean;
}

interface TrialEntry {
  readonly trial: PlannedTrial;
  readonly index: number;
  state: TrialState;
  rules: string[];
  responseBytes?: Uint8Array;
  result?: AgentTrialResult;
  engagement?: EngagementObservation;
  cleanupSent: boolean;
  cleanupConfirmed: boolean;
}

const enc = new TextEncoder();

// Checks every identity of the run once, before any trial exists. Returns the closed list of refusals.
export function checkExecutorInput(input: CandidateExecutorInput, runtimeArchiveSha256: string = NODE_RUNTIME_PIN.sha256): readonly string[] {
  const rules: string[] = [];
  const bs = input.bootstrap;
  if (bs === undefined || guestAgentDigestOf(bs.agentFiles) === undefined || guestAgentDigestOf(bs.agentFiles) !== bs.guestAgentDigest) rules.push('guest_agent_digest_mismatch');
  if (bs === undefined || !(bs.runtimeArchive instanceof Uint8Array) || !sameSha256(bs.runtimeArchive, runtimeArchiveSha256)) rules.push('runtime_archive_not_pinned');
  const agentTimeout = input.transfer?.timeoutsMs?.agent;
  const longest = Math.max(0, ...input.plan.trials.map((t) => t.agentRequest.limits.trialWallMs + t.agentRequest.limits.graceMs));
  if (!Number.isSafeInteger(agentTimeout) || (agentTimeout as number) < longest + AGENT_TIMEOUT_MARGIN_MS) rules.push('agent_timeout_below_trial_bound');
  const h = input.handoff;
  const v3 = parseCandidateIntegrityDigest(h.integrityManifestDigest);
  if (!v3.ok) rules.push(`integrity_${v3.rule}`);
  if (h.decision !== 'ADMITTED' || h.executionPermission !== 'NOT_GRANTED') rules.push('handoff_state_unexpected');
  const p = input.plan;
  const planDigest = canonicalSha256Digest({ format: p.format, runId: p.runId, trials: p.trials.map((t) => ({ trialId: t.trialId, vmName: t.vmName, cell: t.cell, scenarioId: t.scenarioId,
    trialNumber: t.trialNumber, bundleDigest: t.bundleDigest, scenarioSha256: t.scenarioSha256, agentRequestDigest: t.agentRequestDigest })) });
  if (planDigest === undefined || planDigest !== input.planDigest) rules.push('plan_digest_mismatch');
  for (const cell of CELLS) {
    const b = input.bundles[cell];
    if (b === undefined || b.bundle.cell !== cell || canonicalSha256Digest(b.bundle) !== b.bundleDigest) { rules.push(`bundle_invalid:${cell}`); continue; }
    const phantom = cell === 'P0' || cell === 'P1';
    if (phantom !== (b.bundle.side === 'phantom')) rules.push(`bundle_side_mismatch:${cell}`);
    if (b.bundle.side === 'phantom' && (b.bundle.candidateDigest !== h.candidateDigest || b.bundle.candidateManifestDigest !== h.manifestDigest)) rules.push(`candidate_substitution:${cell}`);
    if (b.bundle.side === 'reference' && b.bundle.referenceAppSnapshotDigest !== h.referenceApp.snapshotDigest) rules.push(`reference_substitution:${cell}`);
    const dep = h.dependencies.find((d) => d.side === (cell === 'R1' || cell === 'P1' ? 'after' : 'before'));
    if (dep === undefined || b.bundle.dependency.targetArtifactDigest !== dep.targetArtifactDigest || b.bundle.dependency.version !== dep.version) rules.push(`dependency_substitution:${cell}`);
    const contents = input.contents[cell];
    const files = b.bundle.entries.filter((e) => e.type === 'file');
    if (contents === undefined || contents.size !== files.length) rules.push(`contents_set_mismatch:${cell}`);
    else for (const e of files) {
      const bytes = contents.get(e.guestPath);
      if (bytes === undefined || bytes.length !== e.size || !sameSha256(bytes, e.sha256)) { rules.push(`contents_substitution:${cell}`); break; }
    }
  }
  const seenVm = new Set<string>();
  const seenTrial = new Set<string>();
  for (const t of p.trials) {
    if (seenVm.has(t.vmName) || seenTrial.has(t.trialId)) rules.push('plan_trial_duplicate');
    seenVm.add(t.vmName);
    seenTrial.add(t.trialId);
    const b = input.bundles[t.cell];
    if (b === undefined || t.bundleDigest !== b.bundleDigest || t.agentRequest.bundleDigest !== b.bundleDigest) rules.push(`trial_bundle_mismatch:${t.trialId}`);
    if (canonicalSha256Digest(t.agentRequest) !== t.agentRequestDigest) rules.push(`trial_request_digest_mismatch:${t.trialId}`);
    if (t.agentRequest.trialId !== t.trialId || t.agentRequest.cell !== t.cell || t.agentRequest.scenarioId !== t.scenarioId || t.agentRequest.trialNumber !== t.trialNumber) rules.push(`trial_request_binding_mismatch:${t.trialId}`);
    if (t.agentRequest.scenario.sha256 !== t.scenarioSha256 || !sameSha256(t.scenarioBytes, t.scenarioSha256) || t.scenarioBytes.length !== t.agentRequest.scenario.size) rules.push(`trial_scenario_mismatch:${t.trialId}`);
    if (requestBytesDigest(t.agentRequestBytes) !== t.agentRequestDigest) rules.push(`trial_request_bytes_mismatch:${t.trialId}`);
  }
  return Object.freeze([...new Set(rules)]);
}

// The staged request must be exactly the canonical text of the planned request plus one newline.
function requestBytesDigest(bytes: Uint8Array): string | undefined {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return undefined; }
  if (!text.endsWith('\n')) return undefined;
  let v: unknown;
  try { v = JSON.parse(text.slice(0, -1)); } catch { return undefined; }
  return canonicalJson(v) === text.slice(0, -1) ? canonicalSha256Digest(v) : undefined;
}

function sameSha256(bytes: Uint8Array, hex: unknown): boolean {
  return typeof hex === 'string' && createHash('sha256').update(bytes).digest('hex') === hex;
}

function transferResult(raw: unknown): { ok: true; exitCode: number; stdout: string } | { ok: false; rule: string } {
  if (typeof raw !== 'object' || raw === null) return { ok: false, rule: 'transfer_result_invalid' };
  const r = raw as Record<string, unknown>;
  if (r.status === 'TIMED_OUT') return { ok: false, rule: 'transfer_timed_out' };
  if (r.status === 'CANCELLED') return { ok: false, rule: 'transfer_cancelled' };
  if (r.status !== 'EXITED' || typeof r.exitCode !== 'number' || !Number.isSafeInteger(r.exitCode) || typeof r.stdout !== 'string' || typeof r.stderr !== 'string') return { ok: false, rule: 'transfer_result_invalid' };
  if (r.stdout.length > MAX_AGENT_RESPONSE_BYTES) return { ok: false, rule: 'transfer_stdout_too_large' };
  return { ok: true, exitCode: r.exitCode, stdout: r.stdout };
}

export class CandidateGuestAgent {
  readonly #input: CandidateExecutorInput;
  readonly #transport: TransferTransport;
  readonly #staging: StagingWriter;
  readonly #byVm = new Map<string, TrialEntry>();
  readonly diagnostics: string[] = [];

  // Not exported as a factory: only createCandidateGuestAgent (always refused in Stage 2A) and the test-only factory in
  // src/testing/ construct it, both after checkExecutorInput.
  constructor(input: CandidateExecutorInput, transport: TransferTransport, staging: StagingWriter) {
    this.#input = input;
    this.#transport = transport;
    this.#staging = staging;
    input.plan.trials.forEach((trial, index) => this.#byVm.set(trial.vmName, { trial, index, state: 'IDLE', rules: [], cleanupSent: false, cleanupConfirmed: false }));
  }

  #fail(e: TrialEntry, rule: string): void {
    e.rules.push(rule);
    e.state = 'FAILED';
    this.diagnostics.push(`${e.trial.trialId}:${rule}`);
  }

  #transfer(command: TransferCommand): ReturnType<typeof transferResult> {
    let raw: unknown;
    try { raw = this.#transport.run(command); } catch { return { ok: false, rule: 'transfer_threw' }; }
    return transferResult(raw);
  }

  #agent(e: TrialEntry, operation: AgentOperation): { ok: true; stdout: Uint8Array } | { ok: false; rule: string } {
    const c = buildAgentCommand(this.#input.transfer, { vmName: e.trial.vmName, operation, trialId: e.trial.trialId });
    if (!c.ok) return { ok: false, rule: `agent_command_${c.rule}` };
    const r = this.#transfer(c.command);
    if (!r.ok) return { ok: false, rule: `agent_${operation}_${r.rule}` };
    return { ok: true, stdout: enc.encode(r.stdout) };
  }

  #operation(e: TrialEntry, operation: Exclude<AgentOperation, 'cleanup-unit'>): boolean {
    const r = this.#agent(e, operation);
    if (!r.ok) { this.#fail(e, r.rule); return false; }
    const parsed = parseAgentOperationResponse(r.stdout, operation, e.trial.agentRequest, e.trial.agentRequestDigest);
    if (parsed.status === 'OK') return true;
    this.#fail(e, parsed.status === 'INVALID' ? `agent_${operation}_response_invalid` : `agent_${operation}_refused`);
    for (const x of parsed.rules) e.rules.push(x);
    return false;
  }

  #entry(vmName: string, slot?: ExecutorTrialSlot): TrialEntry | undefined {
    const e = this.#byVm.get(vmName);
    if (e === undefined) { this.diagnostics.push('vm_not_in_plan'); return undefined; }
    if (slot !== undefined && (slot.trialIndex !== e.index || slot.cell !== e.trial.cell || slot.scenarioId !== e.trial.scenarioId || slot.trialNumber !== e.trial.trialNumber)) {
      this.#fail(e, 'slot_not_planned_trial');
      return undefined;
    }
    return e;
  }

  #stage(e: TrialEntry): boolean {
    const t = e.trial;
    const bundle = this.#input.bundles[t.cell].bundle;
    const contents = this.#input.contents[t.cell];
    const files = bundle.entries.filter((x) => x.type === 'file');
    const staged: [string, Uint8Array][] = files.map((x, i) => [t.stagedFiles[i]!, contents.get(x.guestPath)!]);
    staged.push([`${t.trialId}/scenario.json`, t.scenarioBytes], [`${t.trialId}/agent-request.json`, t.agentRequestBytes]);
    if (staged.length !== t.stagedFiles.length || staged.some(([rel], i) => rel !== t.stagedFiles[i])) { this.#fail(e, 'staging_plan_mismatch'); return false; }
    const bs = this.#input.bootstrap;
    for (const f of bs.agentFiles) staged.push([`${t.trialId}/bootstrap/${f.name}`, f.bytes]);
    staged.push([`${t.trialId}/bootstrap/${BOOTSTRAP_RUNTIME_ARCHIVE}`, bs.runtimeArchive]);
    // Identity check at the moment of staging: the bytes are still the bundle's.
    for (const [i, x] of files.entries()) if (!sameSha256(staged[i]![1], x.sha256) || staged[i]![1].length !== x.size) { this.#fail(e, 'staged_content_substituted'); return false; }
    for (const [rel, bytes] of staged) {
      let w: unknown;
      try { w = this.#staging.write(rel, bytes); } catch { w = 'FAILED'; }
      if (w !== 'WRITTEN') { this.#fail(e, 'staging_write_failed'); return false; }
    }
    // One recursive copy of <stagingRoot>/<trialId> to /tmp/phantom-stage-<trialId> (the Agent checks the exact layout).
    const c = buildCopyInCommand(this.#input.transfer, { vmName: t.vmName, trialId: t.trialId });
    if (!c.ok) { this.#fail(e, `copy_command_${c.rule}`); return false; }
    const r = this.#transfer(c.command);
    if (!r.ok) { this.#fail(e, `copy_in_${r.rule}`); return false; }
    if (r.exitCode !== 0) { this.#fail(e, 'copy_in_exit_nonzero'); return false; }
    e.state = 'STAGED';
    return this.#bootstrap(e);
  }

  // Install each Agent file root-owned, read its SHA-256 back and compare it on the host, then provision the runtime.
  // Nothing installed is run before its digest matched; any failure stops the trial.
  #bootstrap(e: TrialEntry): boolean {
    const t = e.trial;
    const bs = this.#input.bootstrap;
    for (const name of BOOTSTRAP_AGENT_FILES) {
      const bytes = bs.agentFiles.find((f) => f.name === name)?.bytes;
      if (bytes === undefined) { this.#fail(e, 'bootstrap_file_missing'); return false; }
      const install = buildBootstrapInstallCommand(this.#input.transfer, { vmName: t.vmName, trialId: t.trialId, file: name });
      const digest = buildBootstrapDigestCommand(this.#input.transfer, { vmName: t.vmName, file: name });
      if (!install.ok || !digest.ok) { this.#fail(e, 'bootstrap_command_invalid'); return false; }
      const i = this.#transfer(install.command);
      if (!i.ok || i.exitCode !== 0) { this.#fail(e, 'bootstrap_install_failed'); return false; }
      const d = this.#transfer(digest.command);
      if (!d.ok || d.exitCode !== 0) { this.#fail(e, 'bootstrap_digest_failed'); return false; }
      const got = parseSha256sumLine(d.stdout, `${GUEST_AGENT_DIR}/${name}`);
      if (got === undefined || !sameSha256(bytes, got)) { this.#fail(e, 'bootstrap_digest_mismatch'); return false; }
    }
    const p = buildProvisionRuntimeCommand(this.#input.transfer, { vmName: t.vmName, trialId: t.trialId });
    if (!p.ok) { this.#fail(e, 'provision_command_invalid'); return false; }
    const r = this.#transfer(p.command);
    if (!r.ok || r.exitCode !== 0 || r.stdout !== 'provision:ok\n') { this.#fail(e, 'runtime_provision_failed'); return false; }
    return true;
  }

  verifyRuntime(vmName: string): 'RUNTIME_VERIFIED' | 'NOT_VERIFIED' {
    const e = this.#entry(vmName);
    if (e === undefined) return 'NOT_VERIFIED';
    if (e.state !== 'IDLE') { this.#fail(e, 'trial_request_replayed'); return 'NOT_VERIFIED'; }
    if (!this.#stage(e)) return 'NOT_VERIFIED';
    if (!this.#operation(e, 'verify-runtime')) return 'NOT_VERIFIED';
    e.state = 'RUNTIME_VERIFIED';
    return 'RUNTIME_VERIFIED';
  }

  prepareUnit(vmName: string, slot: ExecutorTrialSlot, probe: ExecutorProbe): UnitResult {
    const e = this.#entry(vmName, slot);
    if (e === undefined) return 'UNIT_PREPARE_FAILED';
    if (e.state !== 'RUNTIME_VERIFIED') { this.#fail(e, 'order_runtime_not_verified'); return 'UNIT_PREPARE_FAILED'; }
    const stop = (): UnitResult | undefined => {
      const p = probe();
      if (p === 'CONTINUE') return undefined;
      e.state = 'FAILED';
      return p === 'STOP_CANCELLED' ? 'STOPPED_CANCELLED' : 'STOPPED_RUN_DEADLINE';
    };
    const s1 = stop();
    if (s1 !== undefined) return s1;
    if (!this.#operation(e, 'install-bundle')) return 'UNIT_PREPARE_FAILED';
    e.state = 'BUNDLE_INSTALLED';
    const s2 = stop();
    if (s2 !== undefined) return s2;
    if (!this.#operation(e, 'prepare-unit')) return 'UNIT_PREPARE_FAILED';
    e.state = 'UNIT_READY';
    return 'UNIT_READY';
  }

  runTarget(vmName: string, slot: ExecutorTrialSlot, probe: ExecutorProbe): TargetFacts {
    const invalid: TargetFacts = { targetPreExecRecorded: null, stoppedBy: null };
    const e = this.#entry(vmName, slot);
    if (e === undefined) return invalid;
    if (e.state !== 'UNIT_READY') { this.#fail(e, 'order_unit_not_ready'); return invalid; }
    const p = probe();
    if (p !== 'CONTINUE') {
      // Not started: the unit is still cleaned up inside the guest before the backend deletes the VM.
      e.state = 'FAILED';
      this.#cleanup(e);
      return { targetPreExecRecorded: false, stoppedBy: p === 'STOP_CANCELLED' ? 'CANCELLED' : 'RUN_DEADLINE' };
    }
    e.state = 'RAN';
    const ran = this.#operation(e, 'run-trial');
    // cleanup-unit is sent exactly once after run-trial was sent, whatever its answer was.
    const result = this.#cleanup(e);
    if (!ran || result === undefined) {
      if ((e.state as TrialState) !== 'FAILED') this.#fail(e, 'trial_response_missing');
      return invalid;
    }
    e.state = 'COLLECTED';
    const ev = result;
    return { targetPreExecRecorded: ev.started, stoppedBy: ev.cancelled ? 'CANCELLED' : ev.timedOut ? 'TRIAL_WALL' : 'NONE' };
  }

  #cleanup(e: TrialEntry): { started: boolean; cancelled: boolean; timedOut: boolean } | undefined {
    if (e.cleanupSent) { this.#fail(e, 'cleanup_replayed'); return undefined; }
    e.cleanupSent = true;
    const r = this.#agent(e, 'cleanup-unit');
    if (!r.ok) { this.#fail(e, r.rule); return undefined; }
    const parsed = parseAgentResponse(r.stdout, e.trial.agentRequest, e.trial.agentRequestDigest);
    if (!parsed.ok) { this.#fail(e, 'trial_response_invalid'); for (const x of parsed.rules) e.rules.push(x); return undefined; }
    e.cleanupConfirmed = !parsed.result.recoveryRequired;
    if (!e.cleanupConfirmed) this.diagnostics.push(`${e.trial.trialId}:guest_unit_cleanup_unconfirmed`);
    if (e.state === 'FAILED') return undefined;
    e.responseBytes = r.stdout;
    e.result = parsed.result;
    const out = parsed.result.output;
    const targetCompleted = parsed.result.executionStatus === 'completed' && out.exit.kind === 'exited' && out.exit.code === 0 && parsed.result.terminationCause === null;
    e.engagement = observeEngagement({ observer: parsed.result.engagement, bundle: this.#input.bundles[e.trial.cell].bundle, targetCompleted });
    const started = parsed.result.executionStatus !== 'runtime_preflight_failed';
    return { started, cancelled: parsed.result.observedCauses.includes('CANCELLED'), timedOut: parsed.result.observedCauses.includes('TIMEOUT') };
  }

  outcomes(): readonly TrialOutcome[] {
    return Object.freeze([...this.#byVm.values()].map((e) => Object.freeze({
      trialId: e.trial.trialId, state: e.state, rules: Object.freeze([...e.rules]), cleanupConfirmed: e.cleanupConfirmed,
      ...(e.responseBytes !== undefined ? { responseBytes: e.responseBytes } : {}), ...(e.result !== undefined ? { result: e.result } : {}),
      ...(e.engagement !== undefined ? { engagement: e.engagement } : {}),
    })));
  }
}

export type CreateExecutorResult = { readonly ok: true; readonly agent: CandidateGuestAgent } | { readonly ok: false; readonly rules: readonly string[] };

// The production factory. Stage 2A: always refused. It checks the run identities (so that a refusal names them too), but
// no authorization can pass: the production verifier has no trust anchor and no trusted clock, and the Candidate
// operations are not enabled. It never touches the transports.
export function createCandidateGuestAgent(input: CandidateExecutorInput, authorization: unknown, _transport: TransferTransport, _staging: StagingWriter): CreateExecutorResult {
  const rules: string[] = [...checkExecutorInput(input)];
  const v = verifyCandidateAuthorization(authorization, 'CANDIDATE_RUN');
  if (v.status === 'REFUSED') rules.push(...v.rules);
  else rules.push('unexpected_authorization_state');
  if (!CANDIDATE_OPERATIONS_ENABLED) rules.push('candidate_operations_not_enabled');
  return Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });
}

// guestPath -> bytes for the file entries of one cell's bundle, from the handed-off Candidate (pure; the executor checks
// every byte against the bundle again). Application files: the Candidate files (P0 / P1) or the reference application
// (R0 / R1) under /phantom/app; dependency files: the cell's dependency tree under /phantom/node_modules/<name>.
export function bundleContents(handoff: HandedOffCandidate, cell: Cell): ReadonlyMap<string, Uint8Array> {
  const phantom = cell === 'P0' || cell === 'P1';
  const dep = handoff.dependencies.find((d) => d.side === (cell === 'R1' || cell === 'P1' ? 'after' : 'before'));
  const out = new Map<string, Uint8Array>();
  for (const f of phantom ? handoff.files : handoff.referenceApp.files) out.set(`/phantom/app/${f.path}`, f.bytes);
  if (dep !== undefined) for (const f of dep.files) out.set(`/phantom/node_modules/${dep.name}/${f.path}`, f.bytes);
  return out;
}
