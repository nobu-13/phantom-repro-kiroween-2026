// Synthetic fixtures for B2-P1b / P1d tests. Fake backends, fake clocks and synthetic archives only: no VM, no
// Lima, no network, no Node.js execution. Every archive here is built in memory and is not the real Node.js asset.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  NODE_RUNTIME_PIN,
  replayLedgerText,
  verifyNodeRuntimeAsset,
  type CancellationSignal,
  type LedgerStore,
  type MonotonicClock,
  type TargetProbe,
  type TrialSlot,
  type TrialVmBackend,
} from '../../src/index.ts';
import { syntheticRuntimeProfile } from './fixtures.ts';

export class FakeCrash extends Error {
  constructor(at: string) {
    super(`fake_crash:${at}`);
  }
}

// --- synthetic tar.gz -----------------------------------------------------------------------------------
export function tarHeader(name: string, size: number, type = '0', opts: { prefix?: string; badChecksum?: boolean } = {}): Buffer {
  const h = Buffer.alloc(512, 0);
  h.write(name, 0, 100, 'utf8');
  h.write('0000644\0', 100, 'ascii');
  h.write('0000000\0', 108, 'ascii');
  h.write('0000000\0', 116, 'ascii');
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  h.write('00000000000\0', 136, 'ascii');
  h.write('        ', 148, 'ascii');
  h.write(type, 156, 'ascii');
  h.write('ustar\0', 257, 'ascii');
  h.write('00', 263, 'ascii');
  if (opts.prefix !== undefined) h.write(opts.prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  if (opts.badChecksum === true) sum += 1;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return h;
}

export interface TarItem {
  readonly name: string;
  readonly data?: Buffer;
  readonly type?: string;
  readonly prefix?: string;
  readonly badChecksum?: boolean;
}

export function tarBytes(items: readonly TarItem[]): Buffer {
  const parts: Buffer[] = [];
  for (const item of items) {
    const data = item.data ?? Buffer.alloc(0);
    parts.push(tarHeader(item.name, data.length, item.type ?? '0', { ...(item.prefix === undefined ? {} : { prefix: item.prefix }), ...(item.badChecksum === undefined ? {} : { badChecksum: item.badChecksum }) }));
    parts.push(data, Buffer.alloc((512 - (data.length % 512)) % 512, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return Buffer.concat(parts);
}

// A synthetic ELF64 little-endian header with the given e_machine (183 = AArch64, 62 = x86-64).
export function elfHeader(machine = 183, opts: { cls?: number; data?: number; length?: number } = {}): Buffer {
  const b = Buffer.alloc(opts.length ?? 128, 0);
  b.set([0x7f, 0x45, 0x4c, 0x46], 0);
  b[4] = opts.cls ?? 2;
  b[5] = opts.data ?? 1;
  b[6] = 1;
  if (b.length >= 20) b.writeUInt16LE(machine, 18);
  return b;
}

const ROOT = NODE_RUNTIME_PIN.archiveRoot;
export function standardTarItems(binary: Buffer = elfHeader()): TarItem[] {
  return [
    { name: `${ROOT}/`, type: '5' },
    { name: `${ROOT}/bin/`, type: '5' },
    { name: `${ROOT}/bin/node`, data: binary },
    { name: `${ROOT}/LICENSE`, data: Buffer.from('synthetic license text\n') },
  ];
}

export const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// A synthetic pin: the approved pin's names, with the SHA-256 of a synthetic archive.
export function syntheticPin(archive: Uint8Array): Record<string, unknown> {
  return { ...structuredClone({ ...NODE_RUNTIME_PIN, source: { ...NODE_RUNTIME_PIN.source } }), sha256: sha256Hex(archive) };
}

export function shasumsFor(archive: Uint8Array, name = NODE_RUNTIME_PIN.archive): string {
  return [
    `${'1'.repeat(64)}  node-v26.13.0-darwin-arm64.tar.gz`,
    `${sha256Hex(archive)}  ${name}`,
    `${'2'.repeat(64)}  node-v26.13.0-linux-x64.tar.xz`,
    '',
  ].join('\n');
}

export function syntheticRuntimeAsset(items: TarItem[] = standardTarItems()) {
  const archive = gzipSync(tarBytes(items));
  const pin = syntheticPin(archive);
  return { archive, pin, shasums: shasumsFor(archive) };
}

export function verifiedSyntheticRuntime(runtimeProfile = syntheticRuntimeProfile()) {
  const asset = syntheticRuntimeAsset();
  const verification = verifyNodeRuntimeAsset({ pin: asset.pin, shasumsText: asset.shasums, archiveBytes: asset.archive, runtimeProfile });
  return { ...asset, runtimeProfile, verification };
}

// --- fake clock / cancellation -------------------------------------------------------------------------------
export class FakeClock implements MonotonicClock {
  value: number;
  readonly step: number;
  readonly script: number[];
  readings = 0;
  constructor(start = 1_000_000, step = 1000, script: number[] = []) {
    this.value = start;
    this.step = step;
    this.script = [...script];
  }
  now(): number {
    this.readings += 1;
    const scripted = this.script.shift();
    if (scripted !== undefined) {
      this.value = scripted;
      return scripted;
    }
    const v = this.value;
    this.value += this.step;
    return v;
  }
}

export class FakeCancellation implements CancellationSignal {
  checks = 0;
  readonly afterChecks: number;
  constructor(afterChecks = Number.POSITIVE_INFINITY) {
    this.afterChecks = afterChecks;
  }
  isRequested(): boolean {
    this.checks += 1;
    return this.checks > this.afterChecks;
  }
}

// --- fake backend --------------------------------------------------------------------------------------------
export type FakeCall = { readonly op: 'create' | 'prepare' | 'run' | 'delete'; readonly resourceId: string };

export interface FakeScript {
  create?: (slot: TrialSlot) => 'CREATED' | 'FAILED';
  prepare?: (slot: TrialSlot, probe: () => TargetProbe) => 'UNIT_READY' | 'STOPPED_RUN_DEADLINE' | 'STOPPED_CANCELLED';
  run?: (slot: TrialSlot, probe: () => TargetProbe) => unknown;
  delete?: (resourceId: string, attempt: number) => 'DELETED' | 'UNCONFIRMED';
  // Throws FakeCrash when the n-th call (1-based, over all ops) is reached, before acting.
  crashAtCall?: number;
}

export class FakeBackend implements TrialVmBackend {
  readonly calls: FakeCall[] = [];
  readonly live = new Set<string>();
  readonly deleted = new Set<string>();
  readonly deleteAttempts = new Map<string, number>();
  readonly violations: string[] = [];
  readonly script: FakeScript;
  // Optional ledger observer: checks the write-ahead rule at the moment of each backend call.
  readonly store: LedgerStore | undefined;
  constructor(script: FakeScript = {}, store?: LedgerStore) {
    this.script = script;
    this.store = store;
  }
  #call(op: FakeCall['op'], resourceId: string): void {
    this.calls.push({ op, resourceId });
    if (this.script.crashAtCall === this.calls.length) throw new FakeCrash(`${op}:${resourceId}`);
    if (this.store !== undefined) {
      const replay = replayLedgerText(this.store.read());
      if (!replay.ok) this.violations.push(`ledger_untrusted_at_${op}`);
      else {
        const r = replay.view.resources.find((x) => x.resourceId === resourceId);
        const last = replay.view.records.at(-1);
        if (op === 'create' && (r?.status !== 'INTENT_RECORDED' || last?.kind !== 'RESOURCE_INTENT')) this.violations.push(`create_without_durable_intent:${resourceId}`);
        if (op === 'delete' && r?.status !== 'DELETE_REQUESTED') this.violations.push(`delete_without_durable_request:${resourceId}`);
        if (op === 'create' && replay.view.resources.filter((x) => x.status !== 'DELETE_VERIFIED').length !== 1) this.violations.push('parallel_vm');
      }
    }
  }
  createTrialVm(resourceId: string, trial: TrialSlot): 'CREATED' | 'FAILED' {
    this.#call('create', resourceId);
    if (this.live.size > 0) this.violations.push('second_live_vm');
    if (this.deleted.has(resourceId) || this.deleteAttempts.has(resourceId)) this.violations.push(`vm_reused:${resourceId}`);
    const result = this.script.create?.(trial) ?? 'CREATED';
    // A failed creation may still leave a partial VM behind; the fake keeps it "live" so deletion is still required.
    this.live.add(resourceId);
    return result;
  }
  prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    this.#call('prepare', resourceId);
    return this.script.prepare?.(trial, probe) ?? 'UNIT_READY';
  }
  runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    this.#call('run', resourceId);
    if (!this.live.has(resourceId)) this.violations.push(`run_without_vm:${resourceId}`);
    const r = this.script.run !== undefined ? this.script.run(trial, probe) : { targetPreExecRecorded: true, stoppedBy: 'NONE' };
    return r as { targetPreExecRecorded: boolean; stoppedBy: 'NONE' | 'TRIAL_WALL' | 'RUN_DEADLINE' | 'CANCELLED' };
  }
  deleteTrialVm(resourceId: string): 'DELETED' | 'UNCONFIRMED' {
    this.#call('delete', resourceId);
    if (this.deleted.has(resourceId)) this.violations.push(`double_cleanup:${resourceId}`);
    const attempt = (this.deleteAttempts.get(resourceId) ?? 0) + 1;
    this.deleteAttempts.set(resourceId, attempt);
    const result = this.script.delete?.(resourceId, attempt) ?? 'DELETED';
    if (result === 'DELETED') {
      this.live.delete(resourceId);
      this.deleted.add(resourceId);
    }
    return result;
  }
  ops(op: FakeCall['op']): number {
    return this.calls.filter((c) => c.op === op).length;
  }
}
