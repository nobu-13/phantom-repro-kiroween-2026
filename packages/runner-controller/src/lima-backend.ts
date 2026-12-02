// Lima / VZ trial VM backend (B2-P1c) implementing the Controller's TrialVmBackend.
// Authorization TASK_B_B2_REAL_READINESS_CODE_ONLY: the code exists, but nothing here can start a program. Commands go
// through an injected LimaTransport. A transport's self-declared `kind` is never trusted: the backend accepts only a
// transport whose authority transport-authority.ts recorded (a registered test double, the real transport over a
// registered fake process adapter, or a gated real transport; the last cannot exist while
// LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED and REAL_EXECUTION_ENABLED are false).
// Guest work (runtime check by execution, execution unit, target) belongs to B2-P2 and goes through an injected
// GuestAgent; no guest agent is implemented either.
//
// Safety rules (B1 / B2 Entry constraints are not weakened):
//   - FRESH_VM_PER_TRIAL, parallelism 1: a VM is created only when the ledger's last durable record is this
//     resource's RESOURCE_INTENT and nothing else is outstanding, the derived name is unused, and no other trial VM
//     exists in the dedicated LIMA_HOME. A resource id is never created twice by one backend.
//   - deletion is attempted only after a durable DELETE_REQUESTED; DELETED only when the delete command exited 0 and a
//     successful listing no longer shows the VM, or, for an intent-only / failed creation, a successful listing shows
//     it absent before any delete (B1 INTENT_ABSENT_CONFIRMED). A failed / malformed listing, a missing LIMA_HOME, a non-zero exit or a VM
//     still listed is UNCONFIRMED. Unknown transport results fail closed.
//   - after start, the instance configuration must pass the 12 B1 checks (no mounts, no port forwards, plain mode,
//     no agent / X11 forwarding, no proxy env, no containerd, no host resolver) plus no extra network / disk.
//   - the outer-VM host loopback block is NOT available on Lima 2.2.1 (required limitation); it is not claimed.
// HD-0029 WP-C C2 (transfer supervision, code only): besides the synchronous GuestAgent (unchanged), the asynchronous
// backend accepts an issued stepped guest (stepped-guest-agent.ts) whose operations yield every guest transfer command;
// they are driven through the same transport as the Lima commands, which must have exactly the guest's Transfer Scope
// attached. The synchronous backend refuses a stepped guest; an object that only looks stepped is refused by both and
// never falls back to the synchronous guest path.
import { replayLedgerText } from './ledger.ts';
import type { LedgerStore } from './ledger-store.ts';
import { READ_ONLY_HOST_CHECKS, type HostChecks } from './lima-host-checks.ts';
import {
  LIMA_REQUIRED_LIMITATIONS,
  LIMA_VERSION_LINE,
  VM_NAME_PATTERN,
  buildLimaCommand,
  checkInstanceConfig,
  checkTransportResult,
  instanceConfigDigest,
  isSafeAbsolutePath,
  parseInstanceList,
  renderInstanceConfig,
  REQUIRED_ISOLATION_LINES,
  vmNameFor,
  type CheckedResult,
  type InstanceList,
  type LimaCommand,
  type LimaCommandContext,
  type LimaOperation,
} from './lima-command.ts';
import type { AsyncTrialVmBackend, MonotonicClock, TargetProbe, TrialSlot, TrialVmBackend } from './controller-core.ts';
import { REAL_EXECUTION_ENABLED } from './execution-gate.ts';
import { AsyncRealLimaTransport, PROCESS_OWNERSHIP_UNCONFIRMED_REASONS } from './async-process-transport.ts';
import { RealLimaTransport } from './process-transport.ts';
import { configWriterAuthorityOf, type ConfigWriterAuthority } from './config-writer-authority.ts';
import type { TransportAuthority } from './transport-authority.ts';
import { transportAuthorityOf } from './transport-authority-view.ts';
import type { TrialSegment } from './vm-overhead.ts';
import type { TransferCommand } from './candidate-lima-transfer.ts';
import { isIssuedSteppedGuest, looksLikeSteppedGuest, steppedGuestScope, type SteppedGuestAgent } from './stepped-guest-agent.ts';

export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;

export interface LimaTransport {
  readonly kind: 'fake' | 'real';
  run(command: LimaCommand): unknown;
}
// The commands a backend yields: Lima operations, and (asynchronous backend with an issued stepped guest only) the
// guest transfer commands of its Transfer Scope.
export type BackendCommand = LimaCommand | TransferCommand;

export interface ConfigWriter {
  write(file: string, text: string): 'WRITTEN' | 'FAILED';
  // B2 process ownership closure: true while a published file's ownership is unresolved (orphan, replacement, failed
  // cleanup, replaced directory). A run whose writer requires recovery is never closed. Absent = nothing to recover.
  recoveryRequired?(): boolean;
  // Stage 2B r7 audit P1: the digest (`sha256:<hex>`) of the file this writer published at `file`, re-read through its
  // own identity checks; undefined when it did not publish it or the file changed. Required for a bound configuration.
  publishedDigest?(file: string): string | undefined;
}

// Stage 2B r7 audit P1: the one instance configuration a backend may hand to VM creation. Created only by
// bindInstanceConfig from the image path and configuration directory (never from caller-supplied text or digest): the
// configuration is rendered here, its isolation lines are checked, and its digest is recorded. A bound backend re-renders
// at preflight and at every VM creation, requires an authorized writer, and reads the published file back through that
// writer before the create command; any difference refuses before the VM exists.
export interface InstanceConfigBinding { readonly digest: string; readonly configDir: string; readonly imagePath: string }
const BOUND_CONFIGS = new WeakSet<object>();
export function bindInstanceConfig(imagePath: string, configDir: string): InstanceConfigBinding | undefined {
  const text = renderInstanceConfig(imagePath);
  if (text === undefined || !isSafeAbsolutePath(configDir)) return undefined;
  const lines = text.split('\n');
  if (!REQUIRED_ISOLATION_LINES.every((l) => lines.includes(l))) return undefined;
  const b: InstanceConfigBinding = Object.freeze({ digest: instanceConfigDigest(text), configDir, imagePath });
  BOUND_CONFIGS.add(b);
  return b;
}
export function isIssuedInstanceConfigBinding(v: unknown): v is InstanceConfigBinding {
  return typeof v === 'object' && v !== null && BOUND_CONFIGS.has(v);
}
// The rules for using `binding` with these options and this writer (empty = consistent). Used at preflight, at VM
// creation and by the runtime-validation admission check.
export function instanceConfigBindingRules(binding: unknown, options: { readonly imagePath: string; readonly configDir: string }, writerAuthority: ConfigWriterAuthority | undefined): readonly string[] {
  if (!isIssuedInstanceConfigBinding(binding)) return Object.freeze(['config_binding_not_issued']);
  const rules: string[] = [];
  if (binding.imagePath !== options.imagePath || binding.configDir !== options.configDir) rules.push('config_path_not_bound');
  const text = renderInstanceConfig(options.imagePath);
  if (text === undefined || instanceConfigDigest(text) !== binding.digest) rules.push('config_changed_since_binding');
  if (writerAuthority === undefined) rules.push('config_writer_not_authorized');
  return Object.freeze(rules);
}

export interface GuestAgent {
  verifyRuntime(vmName: string): 'RUNTIME_VERIFIED' | 'NOT_VERIFIED';
  prepareUnit(vmName: string, trial: TrialSlot, probe: () => TargetProbe): unknown;
  runTarget(vmName: string, trial: TrialSlot, probe: () => TargetProbe): unknown;
}

export interface LimaBackendOptions {
  readonly transport: LimaTransport;
  readonly context: LimaCommandContext;
  readonly repositoryRoot: string;
  readonly configDir: string;
  readonly imagePath: string;
  readonly configWriter: ConfigWriter;
  // HD-0029 C2: an issued SteppedGuestAgent is accepted by the asynchronous backend only (checkGuest).
  readonly guest: GuestAgent | SteppedGuestAgent;
  // Read only: the backend replays it to enforce write-ahead order independently of the Controller.
  readonly ledger: LedgerStore;
  readonly clock: MonotonicClock;
  readonly hostChecks?: HostChecks;
  // Stage 2B r7 audit P1: when present, VM creation uses exactly this verified configuration (see bindInstanceConfig).
  readonly configBinding?: InstanceConfigBinding;
}

export class LimaBackendRefused extends Error {
  readonly rule: string;
  constructor(rule: string) {
    super(`lima_backend_refused:${rule}`);
    this.rule = rule;
  }
}

export type PreflightMode = 'RUN' | 'RECOVERY';
export type LimaPreflight = { readonly status: 'PASS'; readonly mode: PreflightMode } | { readonly status: 'BLOCKED'; readonly rules: readonly string[] };
// realTransport is true only for a transport whose recorded authority is REAL_GATED (built from an AUTHORIZED execution
// decision). A transport's class or `kind` is never evidence: the real transport classes over a registered fake process
// adapter (REAL_WITH_TEST_ADAPTER) and in-memory doubles (TEST_DOUBLE) are not real.
export interface LimaPreflightProvenance {
  readonly realTransport: boolean; readonly transportAuthority: TransportAuthority | undefined; readonly readOnlyHostChecks: boolean; readonly limactlPath: string; readonly limaHome: string; readonly imagePath: string;
  readonly configDir: string; readonly configBinding: InstanceConfigBinding | undefined; readonly configWriterAuthority: ConfigWriterAuthority | undefined;
}

type VmState = 'CREATED' | 'CREATE_FAILED' | 'PREPARED' | 'DELETED' | 'UNCONFIRMED';
// `created` is set only when this backend saw `create` exit 0. An UNCONFIRMED deletion never turns an intent-only /
// failed creation into a created VM, and never turns a created VM into an intent-only one.
interface VmRecord {
  readonly vmName: string;
  readonly state: VmState;
  readonly created: boolean;
}

const UNIT_RESULTS = ['UNIT_READY', 'STOPPED_RUN_DEADLINE', 'STOPPED_CANCELLED', 'UNIT_PREPARE_FAILED'] as const;

// --- One backend logic, two drivers (B2 async boundary hardening) -----------------------------------------
// The backend rules are written once, as generators that yield every transport command and receive the transport's
// raw answer (or an exception, thrown back into the generator). LimaBackend drives them with a synchronous transport
// and AsyncLimaBackend with an asynchronous one, so both apply exactly the same checks in the same order.
// `cancellable` marks the commands that a run cancellation may interrupt (version / list / create / start). Deletion
// and the listings that confirm a deletion are never cancellable: cleanup always runs to its own end.
interface TransportStep {
  readonly command: BackendCommand;
  readonly cancellable: boolean;
}
type TSteps<R> = Generator<TransportStep, R, unknown>;
type LogicOptions = Omit<LimaBackendOptions, 'transport'>;

// Stage 2B WP6-1a (HDR-30 V-P): the backend's transport decision as a pure function of the authority VALUE. It attaches
// no authority to anything; the tests use it to show that REAL_GATED is still refused while the B2 flags are false,
// without forging a REAL_GATED object (no function can create one any more).
export function backendTransportRule(authority: TransportAuthority | undefined): 'transport_not_authorized' | 'real_transport_not_authorized' | undefined {
  if (authority === undefined) return 'transport_not_authorized';
  if (authority === 'REAL_GATED' && !(LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED && REAL_EXECUTION_ENABLED)) return 'real_transport_not_authorized';
  return undefined;
}

function checkTransportAuthority(transport: unknown, driver: 'SYNC' | 'ASYNC'): void {
  // HD-0032 C6: a probe transport (REAL_GATED_PROBE) is decided by its own rule only, on the asynchronous backend only;
  // never by backendTransportRule (the Smoke / REAL_GATED rule and its flags), which stays as it is for every other
  // transport. The provenance is unchanged: a probe transport never reads as a real (Smoke) transport.
  if (AsyncRealLimaTransport.isReferenceProbeTransport(transport)) {
    const probe = driver === 'ASYNC' ? AsyncRealLimaTransport.probeBackendRule(transport) : 'probe_transport_requires_async_backend';
    if (probe !== undefined) throw new LimaBackendRefused(probe);
    return;
  }
  const rule = backendTransportRule(transportAuthorityOf(transport));
  if (rule !== undefined) throw new LimaBackendRefused(rule);
}

// HD-0029 C2: the guest decision of a backend. 'LEGACY' is the unchanged synchronous GuestAgent path; 'STEPPED' only for
// an issued stepped guest on the asynchronous backend whose transport has exactly the guest's scope attached.
function checkGuest(guest: unknown, driver: 'SYNC' | 'ASYNC', transport: unknown): 'LEGACY' | 'STEPPED' {
  if (isIssuedSteppedGuest(guest)) {
    if (driver === 'SYNC') throw new LimaBackendRefused('stepped_guest_requires_async_backend');
    const scope = steppedGuestScope(guest);
    if (!(transport instanceof AsyncRealLimaTransport) || !transport.transferScopeIs(scope)) throw new LimaBackendRefused('stepped_guest_scope_mismatch');
    return 'STEPPED';
  }
  if (looksLikeSteppedGuest(guest)) throw new LimaBackendRefused('stepped_guest_not_issued');
  return 'LEGACY';
}

class LimaBackendLogic {
  readonly #o: LogicOptions;
  readonly #checks: HostChecks;
  #preflight: LimaPreflight | undefined;
  readonly #vms = new Map<string, VmRecord>();
  readonly #times = new Map<string, Partial<Record<'t0' | 't1' | 't2' | 't3' | 't4' | 't5' | 't6', number>>>();
  readonly diagnostics: string[] = [];
  readonly #unconfirmedProcesses: () => number;
  readonly #stepped: SteppedGuestAgent | undefined;

  constructor(options: LogicOptions, unconfirmedProcesses: () => number, guestMode: 'LEGACY' | 'STEPPED' = 'LEGACY') {
    this.#o = options;
    this.#unconfirmedProcesses = unconfirmedProcesses;
    this.#checks = options.hostChecks ?? READ_ONLY_HOST_CHECKS;
    this.#stepped = guestMode === 'STEPPED' && isIssuedSteppedGuest(options.guest) ? options.guest : undefined;
  }

  get steppedGuest(): boolean {
    return this.#stepped !== undefined;
  }

  // Stage 2B readiness (P0-1): what the preflight checked, read only. A backend built with injected host checks is
  // never evidence for the real host.
  get preflightProvenance(): Omit<LimaPreflightProvenance, 'realTransport' | 'transportAuthority'> {
    return Object.freeze({ readOnlyHostChecks: this.#checks === READ_ONLY_HOST_CHECKS, limactlPath: this.#o.context.limactlPath, limaHome: this.#o.context.limaHome, imagePath: this.#o.imagePath,
      configDir: this.#o.configDir, configBinding: this.#o.configBinding, configWriterAuthority: configWriterAuthorityOf(this.#o.configWriter) });
  }

  // Stage 2B WP6-1b (W-B'): identity comparison only; the writer itself is never handed out.
  usesConfigWriter(writer: unknown): boolean {
    return typeof writer === 'object' && writer !== null && writer === this.#o.configWriter;
  }

  // The result of the last preflight of this backend (read only; used by the smoke observation).
  get lastPreflight(): LimaPreflight | undefined {
    return this.#preflight;
  }

  #note(rule: string): void {
    this.diagnostics.push(rule);
  }

  *#run(op: LimaOperation, args: { vmName?: string; configPath?: string }, cancellable: boolean): TSteps<CheckedResult> {
    const built = buildLimaCommand(this.#o.context, op, args);
    if (!built.ok) return { ok: false as const, rule: `command_${built.rule}` };
    let raw: unknown;
    try {
      raw = yield { command: built.command, cancellable };
    } catch {
      return { ok: false as const, rule: 'transport_threw' };
    }
    return checkTransportResult(raw);
  }

  *#list(cancellable: boolean): TSteps<CheckedResult | InstanceList> {
    const r = yield* this.#run('list', {}, cancellable);
    if (!r.ok) return r;
    if (r.exitCode !== 0) return { ok: false as const, rule: 'list_exit_nonzero' };
    return parseInstanceList(r.stdout);
  }

  #now(): number | undefined {
    const v = this.#o.clock.now();
    return Number.isSafeInteger(v) && v >= 0 ? v : undefined;
  }

  #mark(resourceId: string, key: 't0' | 't1' | 't2' | 't3' | 't4' | 't5' | 't6'): void {
    const t = this.#now();
    const times = this.#times.get(resourceId) ?? {};
    if (t !== undefined) times[key] = t;
    this.#times.set(resourceId, times);
  }

  // Safety preflight before any VM is created (or, in RECOVERY mode, deleted).
  *preflight(mode: PreflightMode): TSteps<LimaPreflight> {
    const o = this.#o;
    const rules: string[] = [];
    if (LIMA_REQUIRED_LIMITATIONS.join() !== 'outer_host_loopback_block_not_available_on_lima_2_2_1') rules.push('required_limitation_changed');
    rules.push(...this.#checks.limactl(o.context.limactlPath));
    rules.push(...this.#checks.limaHome(o.context.limaHome, o.repositoryRoot));
    rules.push(...this.#checks.configDir(o.configDir, o.repositoryRoot));
    rules.push(...this.#checks.image(o.imagePath));
    if (!isSafeAbsolutePath(o.context.homeDir)) rules.push('home_dir_unsafe');
    if (renderInstanceConfig(o.imagePath) === undefined) rules.push('instance_config_not_renderable');
    if (Object.hasOwn(o, 'configBinding')) rules.push(...instanceConfigBindingRules(o.configBinding, o, configWriterAuthorityOf(o.configWriter)));
    if (rules.length === 0) {
      const version = yield* this.#run('version', {}, true);
      if (!version.ok) rules.push(`version_${version.rule}`);
      else if (version.exitCode !== 0 || version.stdout.trim() !== LIMA_VERSION_LINE) rules.push('lima_version_not_2_2_1');
      const list = (yield* this.#list(true)) as InstanceList | { ok: false; rule: string };
      if (!list.ok) rules.push(`list_${list.rule}`);
      else if (mode === 'RUN' && list.instances.some((i) => VM_NAME_PATTERN.test(i.name))) rules.push('leftover_trial_vm_present');
    }
    this.#preflight = rules.length === 0 ? Object.freeze({ status: 'PASS' as const, mode }) : Object.freeze({ status: 'BLOCKED' as const, rules: Object.freeze([...new Set(rules)]) });
    return this.#preflight;
  }

  // Write-ahead check on the ledger itself (independent of the Controller).
  #ledgerResource(resourceId: string) {
    const replay = replayLedgerText(this.#o.ledger.read());
    if (!replay.ok) return undefined;
    return { view: replay.view, resource: replay.view.resources.find((r) => r.resourceId === resourceId) };
  }

  *createTrialVm(resourceId: string): TSteps<'CREATED' | 'FAILED'> {
    const fail = (rule: string): 'FAILED' => {
      this.#note(rule);
      return 'FAILED';
    };
    if (this.#preflight?.status !== 'PASS' || this.#preflight.mode !== 'RUN') return fail('preflight_not_passed');
    if (this.#vms.has(resourceId)) return fail('resource_already_created_by_backend');
    const ledger = this.#ledgerResource(resourceId);
    const last = ledger?.view.records.at(-1);
    if (ledger === undefined || ledger.resource?.status !== 'INTENT_RECORDED' || last?.kind !== 'RESOURCE_INTENT' || last.data.resourceId !== resourceId)
      return fail('no_durable_intent');
    if (ledger.view.outstanding.length !== 1) return fail('another_resource_outstanding');
    const vmName = vmNameFor(resourceId);
    this.#vms.set(resourceId, { vmName, state: 'CREATE_FAILED', created: false });
    const list = (yield* this.#list(true)) as InstanceList | { ok: false; rule: string };
    if (!list.ok) return fail(`list_${list.rule}`);
    if (list.instances.some((i) => i.name === vmName)) return fail('vm_name_already_present');
    if (list.instances.some((i) => VM_NAME_PATTERN.test(i.name))) return fail('other_trial_vm_present');
    const config = renderInstanceConfig(this.#o.imagePath);
    const configPath = `${this.#o.configDir}/${vmName}.yaml`;
    if (config === undefined || !isSafeAbsolutePath(configPath)) return fail('config_not_renderable');
    const bound = Object.hasOwn(this.#o, 'configBinding');
    if (bound) {
      const rules = instanceConfigBindingRules(this.#o.configBinding, this.#o, configWriterAuthorityOf(this.#o.configWriter));
      if (rules.length > 0) return fail(rules[0]!);
      if (instanceConfigDigest(config) !== this.#o.configBinding!.digest) return fail('config_changed_since_binding');
    }
    if (this.#o.configWriter.write(configPath, config) !== 'WRITTEN') return fail('config_write_failed');
    // The create command reads the file at configPath: it must be exactly the bound configuration, as published.
    if (bound && this.#o.configWriter.publishedDigest?.(configPath) !== this.#o.configBinding!.digest) return fail('config_written_not_bound');
    this.#mark(resourceId, 't0');
    const created = yield* this.#run('create', { vmName, configPath }, true);
    if (!created.ok) return fail(`create_${created.rule}`);
    if (created.exitCode !== 0) return fail('create_exit_nonzero');
    this.#mark(resourceId, 't1');
    this.#vms.set(resourceId, { vmName, state: 'CREATED', created: true });
    return 'CREATED';
  }

  *prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe): TSteps<'UNIT_READY' | 'STOPPED_RUN_DEADLINE' | 'STOPPED_CANCELLED' | 'UNIT_PREPARE_FAILED'> {
    const failed = (rule: string) => {
      this.#note(rule);
      return 'UNIT_PREPARE_FAILED' as const;
    };
    const stop = (): 'STOPPED_RUN_DEADLINE' | 'STOPPED_CANCELLED' | undefined => {
      const p = probe();
      return p === 'STOP_RUN_DEADLINE' ? 'STOPPED_RUN_DEADLINE' : p === 'STOP_CANCELLED' ? 'STOPPED_CANCELLED' : p === 'CONTINUE' ? undefined : 'STOPPED_RUN_DEADLINE';
    };
    const vm = this.#vms.get(resourceId);
    if (vm?.state !== 'CREATED') return failed('vm_not_created_by_backend');
    const early = stop();
    if (early !== undefined) return early;
    const started = yield* this.#run('start', { vmName: vm.vmName }, true);
    // A start interrupted by the run cancellation is a cancellation, not a preparation failure (the VM is then deleted).
    if (!started.ok && started.rule === 'transport_cancelled') return 'STOPPED_CANCELLED';
    if (!started.ok) return failed(`start_${started.rule}`);
    if (started.exitCode !== 0) return failed('start_exit_nonzero');
    const list = (yield* this.#list(true)) as InstanceList | { ok: false; rule: string };
    if (!list.ok && list.rule === 'transport_cancelled') return 'STOPPED_CANCELLED';
    if (!list.ok) return failed(`list_${list.rule}`);
    const instance = list.instances.find((i) => i.name === vm.vmName);
    if (instance === undefined) return failed('started_vm_not_listed');
    const config = checkInstanceConfig(instance.config);
    if (!config.ok) return failed(`config_${config.failed.join('+')}`);
    this.#mark(resourceId, 't2');
    const afterBoot = stop();
    if (afterBoot !== undefined) return afterBoot;
    // Runtime identity by execution in the guest is B2-P2 work (NOT_RUN in B2-P1c); only an injected agent answers.
    const stepped = this.#stepped;
    if (stepped !== undefined) {
      // HD-0029 C2: the stepped guest yields its transfer commands; a throw inside it is a failed check / preparation.
      let runtime: unknown;
      try {
        runtime = yield* stepped.verifyRuntime(vm.vmName);
      } catch {
        runtime = 'NOT_VERIFIED';
      }
      if (runtime !== 'RUNTIME_VERIFIED') return failed('guest_runtime_not_verified');
    } else if ((this.#o.guest as GuestAgent).verifyRuntime(vm.vmName) !== 'RUNTIME_VERIFIED') return failed('guest_runtime_not_verified');
    this.#mark(resourceId, 't3');
    let unit: unknown;
    try {
      unit = stepped !== undefined ? yield* stepped.prepareUnit(vm.vmName, trial, probe) : (this.#o.guest as GuestAgent).prepareUnit(vm.vmName, trial, probe);
    } catch {
      return failed('guest_prepare_threw');
    }
    if (!(UNIT_RESULTS as readonly unknown[]).includes(unit)) return failed('guest_prepare_result_unknown');
    if (unit === 'UNIT_READY') this.#vms.set(resourceId, { ...vm, state: 'PREPARED' });
    return unit as (typeof UNIT_RESULTS)[number];
  }

  runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    const vm = this.#vms.get(resourceId);
    // An unknown or unprepared VM yields contradictory facts on purpose; the Controller fails closed on them.
    if (vm?.state !== 'PREPARED') {
      this.#note('target_without_prepared_vm');
      return { targetPreExecRecorded: false, stoppedBy: 'TRIAL_WALL' as const };
    }
    let facts: unknown;
    try {
      facts = (this.#o.guest as GuestAgent).runTarget(vm.vmName, trial, probe);
    } catch {
      facts = undefined;
    }
    this.#mark(resourceId, 't4');
    return facts as { targetPreExecRecorded: boolean; stoppedBy: 'NONE' | 'TRIAL_WALL' | 'RUN_DEADLINE' | 'CANCELLED' };
  }

  // HD-0029 C2: the same rules as runTarget, for an issued stepped guest (asynchronous backend only).
  *runTargetStepped(resourceId: string, trial: TrialSlot, probe: () => TargetProbe): TSteps<{ targetPreExecRecorded: boolean; stoppedBy: 'NONE' | 'TRIAL_WALL' | 'RUN_DEADLINE' | 'CANCELLED' }> {
    const vm = this.#vms.get(resourceId);
    if (vm?.state !== 'PREPARED') {
      this.#note('target_without_prepared_vm');
      return { targetPreExecRecorded: false, stoppedBy: 'TRIAL_WALL' as const };
    }
    let facts: unknown;
    try {
      facts = this.#stepped === undefined ? undefined : yield* this.#stepped.runTarget(vm.vmName, trial, probe);
    } catch {
      facts = undefined;
    }
    this.#mark(resourceId, 't4');
    return facts as { targetPreExecRecorded: boolean; stoppedBy: 'NONE' | 'TRIAL_WALL' | 'RUN_DEADLINE' | 'CANCELLED' };
  }

  *deleteTrialVm(resourceId: string): TSteps<'DELETED' | 'UNCONFIRMED'> {
    const unconfirmed = (rule: string): 'UNCONFIRMED' => {
      this.#note(rule);
      const vm = this.#vms.get(resourceId);
      if (vm !== undefined) this.#vms.set(resourceId, { ...vm, state: 'UNCONFIRMED' });
      return 'UNCONFIRMED';
    };
    if (this.#preflight?.status !== 'PASS') return unconfirmed('preflight_not_passed');
    const ledger = this.#ledgerResource(resourceId);
    if (ledger?.resource?.status !== 'DELETE_REQUESTED') return unconfirmed('no_durable_delete_request');
    const vmName = vmNameFor(resourceId);
    const known = this.#vms.get(resourceId);
    if (known !== undefined && known.vmName !== vmName) return unconfirmed('vm_name_mismatch');
    if (!this.#checks.limaHomePresent(this.#o.context.limaHome)) return unconfirmed('lima_home_missing');
    this.#mark(resourceId, 't5');
    const before = (yield* this.#list(false)) as InstanceList | { ok: false; rule: string };
    if (!before.ok) return unconfirmed(`list_${before.rule}`);
    // B1 rule kept: a VM whose creation succeeded (ledger RESOURCE_CREATED or this backend saw create exit 0) is
    // DELETED only after `delete --force` exited 0 AND a later listing no longer shows it. Only an intent-only /
    // reported-failed creation may be closed by a successful listing that shows it absent (B1 INTENT_ABSENT_CONFIRMED).
    const created = ledger.view.records.some((r) => r.kind === 'RESOURCE_CREATED' && r.data.resourceId === resourceId) || known?.created === true;
    if (created || before.instances.some((i) => i.name === vmName)) {
      const deleted = yield* this.#run('delete', { vmName }, false);
      if (!deleted.ok) return unconfirmed(`delete_${deleted.rule}`);
      if (deleted.exitCode !== 0) return unconfirmed('delete_exit_nonzero');
      const after = (yield* this.#list(false)) as InstanceList | { ok: false; rule: string };
      if (!after.ok) return unconfirmed(`list_${after.rule}`);
      if (after.instances.some((i) => i.name === vmName)) return unconfirmed('vm_still_listed');
    }
    // B2 async boundary hardening: a command whose child was not seen reaped may still be running (for example a
    // create or start that ignored the signals). No deletion is confirmed while such a process may exist.
    if (this.#unconfirmedProcesses() > 0) return unconfirmed('unreaped_process_present');
    this.#mark(resourceId, 't6');
    this.#vms.set(resourceId, { vmName, state: 'DELETED', created: known?.created === true });
    return 'DELETED';
  }

  // VM overhead segments for one trial (b2-p0 §4.2), as recorded so far. Feed to computeTrialVmOverhead: a missing
  // segment or an unconfirmed deletion is VERIFY_ERROR there, never filled in.
  overheadRecord(resourceId: string): { segments: { segment: TrialSegment; startMs: number; endMs: number }[]; vmDeleteVerified: boolean } {
    const t = this.#times.get(resourceId) ?? {};
    const pairs: [TrialSegment, number | undefined, number | undefined][] = [
      ['VM_CREATE', t.t0, t.t1],
      ['VM_BOOT_READY', t.t1, t.t2],
      ['RUNTIME_VERIFIED', t.t2, t.t3],
      ['TRIAL', t.t3, t.t4],
      ['EVIDENCE_COLLECTED', t.t4, t.t5],
      ['VM_DELETE_VERIFIED', t.t5, t.t6],
    ];
    const segments = pairs
      .filter((p): p is [TrialSegment, number, number] => p[1] !== undefined && p[2] !== undefined)
      .map(([segment, startMs, endMs]) => ({ segment, startMs, endMs }));
    return { segments, vmDeleteVerified: this.#vms.get(resourceId)?.state === 'DELETED' };
  }
}

export interface AsyncLimaTransport {
  readonly kind: 'fake' | 'real';
  // `cancellation` is passed only for cancellable commands (never for deletion or its confirmation listings).
  run(command: BackendCommand, cancellation?: AsyncCancellation): Promise<unknown>;
}

// A cancellation that can be awaited (event-driven) and also read synchronously (Controller checkpoints, probes).
export interface AsyncCancellation {
  isRequested(): boolean;
  readonly requested: Promise<void>;
}

export interface AsyncLimaBackendOptions extends LogicOptions {
  readonly transport: AsyncLimaTransport;
  readonly cancellation?: AsyncCancellation;
}

// Stage 2B WP0: one read-only view of a constructed backend, shared by the synchronous and the asynchronous driver. Only
// objects constructed by LimaBackend or AsyncLimaBackend are registered; a look-alike object has no view. Readiness and
// the runtime-validation admission use these functions, never a class check of their own.
interface BackendView { readonly logic: LimaBackendLogic; readonly transport: unknown; readonly driver: 'SYNC' | 'ASYNC' }
const BACKEND_VIEWS = new WeakMap<object, BackendView>();
function viewOf(backend: unknown): BackendView | undefined {
  return typeof backend === 'object' && backend !== null ? BACKEND_VIEWS.get(backend) : undefined;
}
export function limaBackendProvenance(backend: unknown): LimaPreflightProvenance | undefined {
  const v = viewOf(backend);
  if (v === undefined) return undefined;
  const authority = transportAuthorityOf(v.transport);
  return Object.freeze({ ...v.logic.preflightProvenance, transportAuthority: authority, realTransport: authority === 'REAL_GATED' });
}
// Stage 2B WP6-1b (HDR-24 W-B'): true only when `writer` is the very writer object this backend was constructed with.
// Returns a boolean and nothing else: the writer is never exposed through the provenance or any other view.
export function limaBackendUsesConfigWriter(backend: unknown, writer: unknown): boolean {
  return viewOf(backend)?.logic.usesConfigWriter(writer) === true;
}
// Stage 2B WP6-4B1 (HD-0009 B6, C-BK): true only when `transport` is the very object this backend was constructed
// with. Identity only: no transport reference is returned or stored, and nothing about the backend changes.
export function limaBackendTransportIs(backend: unknown, transport: unknown): boolean {
  const v = viewOf(backend);
  return v !== undefined && typeof transport === 'object' && transport !== null && v.transport === transport;
}
export function limaBackendLastPreflight(backend: unknown): LimaPreflight | undefined {
  return viewOf(backend)?.logic.lastPreflight;
}
export function limaBackendDriver(backend: unknown): 'SYNC' | 'ASYNC' | undefined {
  return viewOf(backend)?.driver;
}
// Re-runs the read-only CLI check on the path the backend uses (nothing is executed).
export function recheckLimaBackendCli(backend: unknown): readonly string[] {
  const v = viewOf(backend);
  return v === undefined ? Object.freeze(['no_lima_backend']) : READ_ONLY_HOST_CHECKS.limactl(v.logic.preflightProvenance.limactlPath);
}

// Synchronous Lima backend (B2-P1c contract, unchanged behaviour).
export class LimaBackend implements TrialVmBackend {
  readonly #logic: LimaBackendLogic;
  readonly #transport: LimaTransport;
  constructor(options: LimaBackendOptions) {
    checkTransportAuthority(options.transport, 'SYNC');
    checkGuest(options.guest, 'SYNC', options.transport);
    this.#transport = options.transport;
    const t = options.transport;
    this.#logic = new LimaBackendLogic(options, () => (t instanceof RealLimaTransport ? t.classifications.filter((c) => PROCESS_OWNERSHIP_UNCONFIRMED_REASONS.includes(c.reason)).length : 0));
    BACKEND_VIEWS.set(this, Object.freeze({ logic: this.#logic, transport: options.transport, driver: 'SYNC' as const }));
  }
  #drive<R>(steps: TSteps<R>): R {
    let next = steps.next();
    while (next.done !== true) {
      let raw: unknown;
      try {
        // The synchronous backend never has a stepped guest (refused at construction), so it yields Lima commands only.
        raw = this.#transport.run(next.value.command as LimaCommand);
      } catch (error) {
        next = steps.throw(error);
        continue;
      }
      next = steps.next(raw);
    }
    return next.value;
  }
  get diagnostics(): string[] {
    return this.#logic.diagnostics;
  }
  get lastPreflight(): LimaPreflight | undefined {
    return this.#logic.lastPreflight;
  }
  preflight(mode: PreflightMode = 'RUN'): LimaPreflight {
    return this.#drive(this.#logic.preflight(mode));
  }
  get preflightProvenance(): LimaPreflightProvenance {
    return limaBackendProvenance(this)!;
  }
  recheckLimaCli(): readonly string[] {
    return recheckLimaBackendCli(this);
  }
  createTrialVm(resourceId: string, _trial: TrialSlot): 'CREATED' | 'FAILED' {
    return this.#drive(this.#logic.createTrialVm(resourceId));
  }
  prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#drive(this.#logic.prepareTrialUnit(resourceId, trial, probe));
  }
  runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#logic.runTarget(resourceId, trial, probe);
  }
  deleteTrialVm(resourceId: string): 'DELETED' | 'UNCONFIRMED' {
    return this.#drive(this.#logic.deleteTrialVm(resourceId));
  }
  overheadRecord(resourceId: string) {
    return this.#logic.overheadRecord(resourceId);
  }
}

// Asynchronous Lima backend over the same logic. Cancellable commands receive the run cancellation; deletion never
// does. The guest agent stays synchronous (B2-P2 work).
export class AsyncLimaBackend implements AsyncTrialVmBackend {
  readonly #logic: LimaBackendLogic;
  readonly #transport: AsyncLimaTransport;
  readonly #cancellation: AsyncCancellation | undefined;
  constructor(options: AsyncLimaBackendOptions) {
    checkTransportAuthority(options.transport, 'ASYNC');
    const guestMode = checkGuest(options.guest, 'ASYNC', options.transport);
    this.#transport = options.transport;
    this.#cancellation = options.cancellation;
    const t = options.transport;
    this.#logic = new LimaBackendLogic(options, () => (t instanceof AsyncRealLimaTransport ? t.unconfirmedProcesses : 0), guestMode);
    BACKEND_VIEWS.set(this, Object.freeze({ logic: this.#logic, transport: options.transport, driver: 'ASYNC' as const }));
  }
  async #drive<R>(steps: TSteps<R>): Promise<R> {
    let next = steps.next();
    while (next.done !== true) {
      let raw: unknown;
      try {
        raw = await (next.value.cancellable && this.#cancellation !== undefined ? this.#transport.run(next.value.command, this.#cancellation) : this.#transport.run(next.value.command));
      } catch (error) {
        next = steps.throw(error);
        continue;
      }
      next = steps.next(raw);
    }
    return next.value;
  }
  get diagnostics(): string[] {
    return this.#logic.diagnostics;
  }
  get lastPreflight(): LimaPreflight | undefined {
    return this.#logic.lastPreflight;
  }
  preflight(mode: PreflightMode = 'RUN'): Promise<LimaPreflight> {
    return this.#drive(this.#logic.preflight(mode));
  }
  get preflightProvenance(): LimaPreflightProvenance {
    return limaBackendProvenance(this)!;
  }
  recheckLimaCli(): readonly string[] {
    return recheckLimaBackendCli(this);
  }
  createTrialVm(resourceId: string, _trial: TrialSlot): Promise<'CREATED' | 'FAILED'> {
    return this.#drive(this.#logic.createTrialVm(resourceId));
  }
  prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#drive(this.#logic.prepareTrialUnit(resourceId, trial, probe));
  }
  async runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    if (this.#logic.steppedGuest) return this.#drive(this.#logic.runTargetStepped(resourceId, trial, probe));
    return this.#logic.runTarget(resourceId, trial, probe);
  }
  deleteTrialVm(resourceId: string): Promise<'DELETED' | 'UNCONFIRMED'> {
    return this.#drive(this.#logic.deleteTrialVm(resourceId));
  }
  overheadRecord(resourceId: string) {
    return this.#logic.overheadRecord(resourceId);
  }
}
