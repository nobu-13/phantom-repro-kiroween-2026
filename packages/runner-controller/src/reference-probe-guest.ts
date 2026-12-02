// HD-0030 WP-C C3 (REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY): the host side of the Reference Probe
// guest execution path. A stepped guest implementation (the generator shape of stepped-guest-agent.ts, matched
// structurally so that this module imports neither the C2 scope nor the stepped guest module): its three operations yield
// exactly the 19 transfer commands of the issued Execution Binding (reference-probe-execution-binding.ts), in their order,
// each at most once, and read only the transport results. The C2 Transfer Scope compares every command with its own copy.
//   verifyRuntime  stage (injected StagingWriter, exclusive create): files/fNNN of the R1 bundle, scenario.json,
//                  agent-request.json (the fixed probe request), bootstrap/ with the six Agent files and the runtime
//                  archive; every byte is checked against the binding first. Then copy-in; per Agent file the root-owned
//                  install and its SHA-256 read back and compared here with the bytes; the runtime provision
//                  (exactly "provision:ok\n"); verify-runtime.
//   prepareUnit    install-bundle, then prepare-unit. A failed, timed-out or cancelled prepare-unit is followed by
//                  cleanup-unit, once, from here (the backend does not call runTarget after a failed preparation).
//   runTarget      a stop before the run sends only cleanup-unit; otherwise run-trial, then cleanup-unit once whatever
//                  run-trial answered. The trial response is parsed strictly (reference-probe-request.ts).
//   unconfirmed    a result that is not a confirmed exit, timeout or cancellation (FAILED_TO_RUN: refused by the scope, or
//                  ownership unconfirmed) ends the guest: nothing else is sent, not even cleanup-unit.
// The guest refuses any other VM or a Controller slot other than trial index 0 without a transfer. It reports facts only:
// no verdict, no RunRecord, no measured evidence; executionPermission stays NOT_GRANTED. There is no production issuer and
// no production staging writer: an implementation becomes a guest only through the existing TEST issuer
// (src/testing/stepped-guest-for-tests.ts) together with a TEST Transfer Scope.
import { createHash } from 'node:crypto';
import type { AgentTrialResult } from './candidate-guest-agent.ts';
import { BOOTSTRAP_AGENT_FILES, BOOTSTRAP_RUNTIME_ARCHIVE, GUEST_AGENT_DIR, parseSha256sumLine, type TransferCommand } from './candidate-lima-transfer.ts';
import { guestAgentDigestOf } from './code-integrity.ts';
import { isIssuedReferenceProbeExecution, type BoundReferenceProbeExecution } from './reference-probe-execution-binding.ts';
import { parseReferenceProbeOperationResponse, parseReferenceProbeTrialResponse } from './reference-probe-request.ts';

export interface ReferenceProbeStagingWriter {
  // Writes one staged file under the host staging root (exclusive create). Anything but 'WRITTEN' is a failure.
  write(rel: string, bytes: Uint8Array): unknown;
}
export interface ReferenceProbeGuestMaterial {
  // guestPath -> bytes of every file entry of the R1 bundle.
  readonly contents: ReadonlyMap<string, Uint8Array>;
  readonly scenarioBytes: Uint8Array;
  readonly guestAgentFiles: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  readonly runtimeArchive: Uint8Array;
}

// Local structural copies of the Controller / stepped guest types (this module imports no Controller or C2 code).
export interface ProbeTrialSlot { readonly trialIndex: number; readonly scenarioId: string; readonly cell: string; readonly trialNumber: number }
export type ProbeStop = () => 'CONTINUE' | 'STOP_RUN_DEADLINE' | 'STOP_CANCELLED';
export interface ProbeGuestStep { readonly command: TransferCommand; readonly cancellable: boolean }
export type ProbeSteps<R> = Generator<ProbeGuestStep, R, unknown>;
export type ProbeUnitResult = 'UNIT_READY' | 'STOPPED_RUN_DEADLINE' | 'STOPPED_CANCELLED' | 'UNIT_PREPARE_FAILED';
export interface ProbeTargetFacts { readonly targetPreExecRecorded: boolean; readonly stoppedBy: 'NONE' | 'TRIAL_WALL' | 'RUN_DEADLINE' | 'CANCELLED' }
export interface ReferenceProbeGuestImplementation {
  verifyRuntime(vmName: string): ProbeSteps<'RUNTIME_VERIFIED' | 'NOT_VERIFIED'>;
  prepareUnit(vmName: string, trial: ProbeTrialSlot, probe: ProbeStop): ProbeSteps<ProbeUnitResult>;
  runTarget(vmName: string, trial: ProbeTrialSlot, probe: ProbeStop): ProbeSteps<ProbeTargetFacts | undefined>;
}

export type ReferenceProbeGuestState = 'IDLE' | 'STAGED' | 'RUNTIME_VERIFIED' | 'BUNDLE_INSTALLED' | 'UNIT_READY' | 'RAN' | 'COLLECTED' | 'FAILED' | 'FAULTED';
export type ProbeTransferResult = 'EXITED_0' | 'EXITED_NONZERO' | 'TIMED_OUT' | 'CANCELLED' | 'UNCONFIRMED';
export interface ReferenceProbeGuestOutcome {
  readonly state: ReferenceProbeGuestState;
  readonly rules: readonly string[];
  readonly diagnostics: readonly string[];
  readonly transfers: readonly { readonly index: number; readonly name: string; readonly result: ProbeTransferResult }[];
  readonly staged: readonly string[];
  readonly prepareSent: boolean;
  readonly cleanupSent: boolean;
  readonly cleanupConfirmed: boolean;
  readonly slot: ProbeTrialSlot | undefined;
  readonly trialResult: AgentTrialResult | undefined;
  // PIN_MATCHED_FROM_BYTES: the archive bytes equal the runtime pin. SYNTHETIC_TEST_PIN: a test with synthetic archive
  // bytes (never a production result, never evidence of the pinned runtime).
  readonly runtimeArchiveEvidence: 'PIN_MATCHED_FROM_BYTES' | 'SYNTHETIC_TEST_PIN';
  readonly executionPermission: 'NOT_GRANTED';
  readonly verdict: 'NONE';
  readonly measuredEvidence: 'NONE';
}

export type CreateReferenceProbeGuestResult =
  | { readonly ok: true; readonly implementation: ReferenceProbeGuestImplementation; readonly outcome: () => ReferenceProbeGuestOutcome }
  | { readonly ok: false; readonly rules: readonly string[] };

const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const stagedFile = (trialId: string, i: number) => `${trialId}/files/f${String(i).padStart(3, '0')}`;
const RUN_TRIAL = 17;
const CLEANUP = 18;
const enc = new TextEncoder();

function checkMaterial(execution: BoundReferenceProbeExecution, m: ReferenceProbeGuestMaterial, runtimeSha256: string): string[] {
  const rules: string[] = [];
  const r = execution.record;
  if (typeof m !== 'object' || m === null || !(m.contents instanceof Map) || !(m.scenarioBytes instanceof Uint8Array) || !(m.runtimeArchive instanceof Uint8Array) || !Array.isArray(m.guestAgentFiles))
    return ['material_invalid'];
  const files = execution.request.request.bundle.entries.filter((e) => e.type === 'file');
  if (m.contents.size !== files.length) rules.push('bundle_contents_set_mismatch');
  for (const e of files) {
    const b = m.contents.get(e.guestPath);
    if (b === undefined || b.length !== e.size || sha256Hex(b) !== e.sha256) { rules.push('bundle_contents_substituted'); break; }
  }
  if (sha256Hex(m.scenarioBytes) !== r.scenario.sha256 || m.scenarioBytes.length !== r.scenario.size) rules.push('scenario_bytes_substituted');
  const names = m.guestAgentFiles.map((f) => f?.name);
  if (names.join(',') !== BOOTSTRAP_AGENT_FILES.join(',') || !m.guestAgentFiles.every((f) => f.bytes instanceof Uint8Array) || guestAgentDigestOf(m.guestAgentFiles) !== r.guestAgent.guestAgentDigest)
    rules.push('guest_agent_bytes_mismatch');
  else for (const [i, f] of m.guestAgentFiles.entries()) if (sha256Hex(f.bytes) !== r.guestAgent.files[i]?.sha256) rules.push('guest_agent_bytes_mismatch');
  if (sha256Hex(m.runtimeArchive) !== runtimeSha256) rules.push('runtime_archive_not_pinned');
  return [...new Set(rules)];
}

function create(execution: unknown, material: ReferenceProbeGuestMaterial, staging: ReferenceProbeStagingWriter, runtimeSha256: string,
  evidence: ReferenceProbeGuestOutcome['runtimeArchiveEvidence']): CreateReferenceProbeGuestResult {
  if (!isIssuedReferenceProbeExecution(execution)) return Object.freeze({ ok: false as const, rules: Object.freeze(['execution_binding_not_issued']) });
  const x = execution;
  const pre = checkMaterial(x, material, runtimeSha256);
  if (typeof staging !== 'object' || staging === null || typeof staging.write !== 'function') pre.push('staging_writer_invalid');
  if (pre.length > 0) return Object.freeze({ ok: false as const, rules: Object.freeze(pre) });
  const vm = x.record.execution.executionVmName;
  const trialId = x.record.execution.stagingTrialId;
  const steps = x.transferSteps;
  const s = {
    state: 'IDLE' as ReferenceProbeGuestState, rules: [] as string[], diagnostics: [] as string[],
    transfers: [] as { index: number; name: string; result: ProbeTransferResult }[], staged: [] as string[],
    sent: new Set<number>(), prepareSent: false, cleanupSent: false, cleanupConfirmed: false, slot: undefined as ProbeTrialSlot | undefined,
    trialResult: undefined as AgentTrialResult | undefined,
  };
  const fail = (rule: string) => { s.rules.push(rule); if (s.state !== 'FAULTED') s.state = 'FAILED'; };
  const faulted = () => s.state === 'FAULTED';

  // Yields step i once; returns the confirmed exit (code and stdout) or the failure kind. An unconfirmed result faults.
  function* send(i: number): Generator<ProbeGuestStep, { exitCode: number; stdout: string } | ProbeTransferResult, unknown> {
    if (faulted() || s.sent.has(i)) return 'UNCONFIRMED';
    s.sent.add(i);
    const step = steps[i]!;
    const raw: unknown = yield Object.freeze({ command: step.command, cancellable: step.cancellable });
    const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    let result: ProbeTransferResult;
    let out: { exitCode: number; stdout: string } | undefined;
    if (r.status === 'EXITED' && typeof r.exitCode === 'number' && Number.isSafeInteger(r.exitCode) && typeof r.stdout === 'string') {
      result = r.exitCode === 0 ? 'EXITED_0' : 'EXITED_NONZERO';
      out = { exitCode: r.exitCode, stdout: r.stdout };
    } else if (r.status === 'TIMED_OUT') result = 'TIMED_OUT';
    else if (r.status === 'CANCELLED') result = 'CANCELLED';
    else result = 'UNCONFIRMED';
    s.transfers.push(Object.freeze({ index: i, name: step.name, result }));
    if (result === 'UNCONFIRMED') { s.state = 'FAULTED'; s.rules.push(`transfer_unconfirmed:${step.name}`); }
    return out ?? result;
  }
  function* operation(i: number, op: string): Generator<ProbeGuestStep, boolean, unknown> {
    const r = yield* send(i);
    if (typeof r === 'string') { fail(`agent_${op}_${r.toLowerCase()}`); return false; }
    const parsed = parseReferenceProbeOperationResponse(enc.encode(r.stdout), op, x.request);
    if (parsed.status === 'OK' && r.exitCode === 0) return true;
    fail(parsed.status === 'INVALID' ? `agent_${op}_response_invalid` : `agent_${op}_refused`);
    if (parsed.status !== 'OK') for (const rule of parsed.rules) s.rules.push(rule);
    return false;
  }
  // cleanup-unit: at most once, only after prepare-unit was sent, never after an unconfirmed result.
  function* cleanupOnce(): Generator<ProbeGuestStep, AgentTrialResult | undefined, unknown> {
    if (faulted() || !s.prepareSent || s.cleanupSent) return undefined;
    s.cleanupSent = true;
    const r = yield* send(CLEANUP);
    if (typeof r === 'string') { fail(`agent_cleanup-unit_${r.toLowerCase()}`); return undefined; }
    const parsed = parseReferenceProbeTrialResponse(enc.encode(r.stdout), x.request);
    if (!parsed.ok) { fail('trial_response_invalid'); for (const rule of parsed.rules) s.rules.push(rule); return undefined; }
    s.cleanupConfirmed = r.exitCode === 0 && !parsed.result.recoveryRequired;
    if (!s.cleanupConfirmed) s.diagnostics.push('guest_unit_cleanup_unconfirmed');
    s.trialResult = parsed.result;
    return parsed.result;
  }
  const slotOk = (trial: ProbeTrialSlot): boolean => {
    if (s.slot === undefined && typeof trial === 'object' && trial !== null) s.slot = Object.freeze({ trialIndex: trial.trialIndex, scenarioId: trial.scenarioId, cell: trial.cell, trialNumber: trial.trialNumber });
    if (typeof trial !== 'object' || trial === null || trial.trialIndex !== x.record.execution.executionTrialIndex) { fail('slot_not_probe_trial'); return false; }
    return true;
  };
  const stopOf = (probe: ProbeStop): 'CONTINUE' | 'STOP_RUN_DEADLINE' | 'STOP_CANCELLED' => {
    try { const p = probe(); return p === 'CONTINUE' || p === 'STOP_CANCELLED' ? p : 'STOP_RUN_DEADLINE'; } catch { return 'STOP_RUN_DEADLINE'; }
  };

  function stage(): boolean {
    const req = x.request.request;
    const files = req.bundle.entries.filter((e) => e.type === 'file');
    const plan: [string, Uint8Array][] = files.map((e, i) => [stagedFile(trialId, i), material.contents.get(e.guestPath)!]);
    plan.push([`${trialId}/scenario.json`, material.scenarioBytes], [`${trialId}/agent-request.json`, x.request.bytes]);
    for (const f of material.guestAgentFiles) plan.push([`${trialId}/bootstrap/${f.name}`, f.bytes]);
    plan.push([`${trialId}/bootstrap/${BOOTSTRAP_RUNTIME_ARCHIVE}`, material.runtimeArchive]);
    // The bytes are checked again at the moment of staging (a substitution after construction is refused).
    if (checkMaterial(x, material, runtimeSha256).length > 0 || !requestBytesMatch()) { fail('staged_content_substituted'); return false; }
    for (const [rel, bytes] of plan) {
      let w: unknown;
      try { w = staging.write(rel, bytes); } catch { w = 'FAILED'; }
      if (w !== 'WRITTEN') { fail('staging_write_failed'); return false; }
      s.staged.push(rel);
    }
    s.state = 'STAGED';
    return true;
  }
  // The request bytes are its canonical text plus one newline; their digest is that of the text.
  function requestBytesMatch(): boolean {
    const b = x.request.bytes;
    return b.length > 1 && b[b.length - 1] === 0x0a && `sha256:${sha256Hex(b.subarray(0, b.length - 1))}` === x.request.digest;
  }

  const implementation: ReferenceProbeGuestImplementation = {
    *verifyRuntime(vmName: string) {
      if (vmName !== vm) { s.diagnostics.push('vm_not_probe_vm'); return 'NOT_VERIFIED' as const; }
      if (s.state !== 'IDLE') { fail('trial_request_replayed'); return 'NOT_VERIFIED' as const; }
      if (!stage()) return 'NOT_VERIFIED' as const;
      const copy = yield* send(0);
      if (typeof copy === 'string' || copy.exitCode !== 0) { fail('copy_in_failed'); return 'NOT_VERIFIED' as const; }
      let i = 1;
      for (const f of material.guestAgentFiles) {
        const install = yield* send(i);
        if (typeof install === 'string' || install.exitCode !== 0) { fail('bootstrap_install_failed'); return 'NOT_VERIFIED' as const; }
        const digest = yield* send(i + 1);
        if (typeof digest === 'string' || digest.exitCode !== 0) { fail('bootstrap_digest_failed'); return 'NOT_VERIFIED' as const; }
        const got = parseSha256sumLine(digest.stdout, `${GUEST_AGENT_DIR}/${f.name}`);
        if (got === undefined || got !== sha256Hex(f.bytes)) { fail('bootstrap_digest_mismatch'); return 'NOT_VERIFIED' as const; }
        i += 2;
      }
      const provision = yield* send(13);
      if (typeof provision === 'string' || provision.exitCode !== 0 || provision.stdout !== 'provision:ok\n') { fail('runtime_provision_failed'); return 'NOT_VERIFIED' as const; }
      if (!(yield* operation(14, 'verify-runtime'))) return 'NOT_VERIFIED' as const;
      s.state = 'RUNTIME_VERIFIED';
      return 'RUNTIME_VERIFIED' as const;
    },
    *prepareUnit(vmName: string, trial: ProbeTrialSlot, probe: ProbeStop) {
      if (vmName !== vm) { s.diagnostics.push('vm_not_probe_vm'); return 'UNIT_PREPARE_FAILED' as const; }
      if (!slotOk(trial)) return 'UNIT_PREPARE_FAILED' as const;
      if (s.state !== 'RUNTIME_VERIFIED') { fail('order_runtime_not_verified'); return 'UNIT_PREPARE_FAILED' as const; }
      const stop = (): ProbeUnitResult | undefined => {
        const p = stopOf(probe);
        if (p === 'CONTINUE') return undefined;
        fail(p === 'STOP_CANCELLED' ? 'stopped_cancelled' : 'stopped_run_deadline');
        return p === 'STOP_CANCELLED' ? 'STOPPED_CANCELLED' : 'STOPPED_RUN_DEADLINE';
      };
      const s1 = stop();
      if (s1 !== undefined) return s1;
      if (!(yield* operation(15, 'install-bundle'))) return 'UNIT_PREPARE_FAILED' as const;
      s.state = 'BUNDLE_INSTALLED';
      const s2 = stop();
      if (s2 !== undefined) return s2;
      s.prepareSent = true;
      if (!(yield* operation(16, 'prepare-unit'))) {
        yield* cleanupOnce();
        return 'UNIT_PREPARE_FAILED' as const;
      }
      s.state = 'UNIT_READY';
      return 'UNIT_READY' as const;
    },
    *runTarget(vmName: string, trial: ProbeTrialSlot, probe: ProbeStop) {
      if (vmName !== vm) { s.diagnostics.push('vm_not_probe_vm'); return undefined; }
      if (!slotOk(trial)) return undefined;
      if (s.state !== 'UNIT_READY') { fail('order_unit_not_ready'); return undefined; }
      const p = stopOf(probe);
      if (p !== 'CONTINUE') {
        fail(p === 'STOP_CANCELLED' ? 'stopped_cancelled' : 'stopped_run_deadline');
        yield* cleanupOnce();
        return { targetPreExecRecorded: false, stoppedBy: p === 'STOP_CANCELLED' ? 'CANCELLED' as const : 'RUN_DEADLINE' as const };
      }
      s.state = 'RAN';
      const ran = yield* operation(RUN_TRIAL, 'run-trial');
      if (faulted()) return undefined;
      const result = yield* cleanupOnce();
      if (!ran || result === undefined) {
        if (!(['FAILED', 'FAULTED'] as ReferenceProbeGuestState[]).includes(s.state)) fail('trial_response_missing');
        return undefined;
      }
      s.state = 'COLLECTED';
      return {
        targetPreExecRecorded: result.executionStatus !== 'runtime_preflight_failed',
        stoppedBy: result.observedCauses.includes('CANCELLED') ? 'CANCELLED' as const : result.observedCauses.includes('TIMEOUT') ? 'TRIAL_WALL' as const : 'NONE' as const,
      };
    },
  };
  const outcome = (): ReferenceProbeGuestOutcome => Object.freeze({
    state: s.state, rules: Object.freeze([...s.rules]), diagnostics: Object.freeze([...s.diagnostics]), transfers: Object.freeze([...s.transfers]),
    staged: Object.freeze([...s.staged]), prepareSent: s.prepareSent, cleanupSent: s.cleanupSent, cleanupConfirmed: s.cleanupConfirmed, slot: s.slot,
    trialResult: s.trialResult, runtimeArchiveEvidence: evidence, executionPermission: 'NOT_GRANTED' as const, verdict: 'NONE' as const, measuredEvidence: 'NONE' as const,
  });
  return Object.freeze({ ok: true as const, implementation, outcome });
}

// The guest implementation for the issued Execution Binding. The runtime archive bytes must equal the runtime pin.
export function createReferenceProbeGuest(execution: unknown, material: ReferenceProbeGuestMaterial, staging: ReferenceProbeStagingWriter): CreateReferenceProbeGuestResult {
  const pin = isIssuedReferenceProbeExecution(execution) ? execution.record.runtime.nodeArchiveSha256 : '';
  return create(execution, material, staging, pin, 'PIN_MATCHED_FROM_BYTES');
}

// TESTS ONLY (no src module calls it; checked statically): the same guest with synthetic runtime archive bytes, because the
// pinned archive is not in the repository. Its outcome says SYNTHETIC_TEST_PIN, never PIN_MATCHED_FROM_BYTES.
export function createReferenceProbeGuestWithSyntheticRuntimeArchive(execution: unknown, material: ReferenceProbeGuestMaterial, staging: ReferenceProbeStagingWriter): CreateReferenceProbeGuestResult {
  const archive = typeof material === 'object' && material !== null && material.runtimeArchive instanceof Uint8Array ? sha256Hex(material.runtimeArchive) : '';
  const pin = isIssuedReferenceProbeExecution(execution) ? execution.record.runtime.nodeArchiveSha256 : '';
  if (archive === pin) return Object.freeze({ ok: false as const, rules: Object.freeze(['synthetic_archive_equals_pin']) });
  return create(execution, material, staging, archive, 'SYNTHETIC_TEST_PIN');
}
