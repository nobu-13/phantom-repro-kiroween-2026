// HD-0036-B2-P2 (P2A) TEST support: an in-memory Evidence Store port v3.1. No file is opened, written, synced or read:
// the "disk" is a Map, a handle a plain object, an identity a pair of numbers. Every answer is what the fake says; it is
// never a real-OS result. Behaviour names select one injected failure per operation.
import type { EvidenceStorePortV31 } from '../../src/reference-probe-evidence-store.ts';

export const V31_ROOT = '/Users/op/.prc-private/evidence/lifecycle/rp-ctl-plain-0001';
export const V31_UID = 501;
export const V31_ROOT_ID = Object.freeze({ dev: 16777230, ino: 4242 });
export type V31Behaviour = Partial<Record<'describe' | 'open' | 'entry' | 'create' | 'facts' | 'write' | 'syncFile' | 'closeFile' | 'syncDir' | 'readBack' | 'readClose' | 'reverify' | 'closeRoot', string>>;
export function fakeV31(b: V31Behaviour = {}, disk: Map<string, Uint8Array> = new Map()) {
  const calls: string[] = [];
  let nextIno = 9001;
  const root = Object.freeze({ fakeRoot: V31_ROOT });
  const files = new Map<object, { key: string; ino: number }>();
  const thrower = (op: string): never => { throw new Error(`${op} /Users/op secret`); };
  const port: EvidenceStorePortV31 = {
    describeRoot: (r) => {
      calls.push('describeRoot');
      if (b.describe === 'throw') thrower('describe');
      if (b.describe === 'no_identity') return { kind: 'DIRECTORY', realPath: r, ownerUid: V31_UID, mode: 0o40700, ancestorHasLink: false } as never;
      if (b.describe === 'symlink') return { kind: 'SYMLINK', realPath: r, ownerUid: V31_UID, mode: 0o40700, ancestorHasLink: false, ...V31_ROOT_ID };
      return { kind: 'DIRECTORY', realPath: r, ownerUid: V31_UID, mode: 0o40700, ancestorHasLink: false, ...V31_ROOT_ID };
    },
    effectiveUid: () => V31_UID,
    openRoot: () => {
      calls.push('openRoot');
      if (b.open === 'refused') return undefined;
      if (b.open === 'throw') thrower('open');
      if (b.open === 'bad') return { handle: root } as never;
      if (b.open === 'swapped') return { handle: root, root: { dev: V31_ROOT_ID.dev, ino: 777 } };
      return { handle: root, root: V31_ROOT_ID };
    },
    entryStatus: (_h, k) => { calls.push('entryStatus'); if (b.entry === 'throw') thrower('entry'); if (b.entry === 'weird') return 'MAYBE' as never; return b.entry === 'present' || disk.has(k) ? 'PRESENT' : 'ABSENT'; },
    createExclusive: (_h, k) => {
      calls.push('createExclusive');
      if (b.create === 'race_exists' || disk.has(k)) return { status: 'EXISTS' };
      if (b.create === 'throw') thrower('create');
      const file = Object.freeze({ fakeFile: k });
      const ino = nextIno++;
      files.set(file, { key: k, ino });
      disk.set(k, new Uint8Array());
      if (b.create === 'bad') return { status: 'CREATED', file } as never;
      const facts = { regular: true, nlink: 1, uid: V31_UID, mode: 0o100600 };
      if (b.facts === 'mode_644') facts.mode = 0o100644;
      if (b.facts === 'hardlink') facts.nlink = 2;
      return { status: 'CREATED', file, identity: { dev: V31_ROOT_ID.dev, ino }, facts };
    },
    write: (f, bytes) => {
      calls.push('write');
      const k = files.get(f)!.key;
      if (b.write === 'throw') thrower('write');
      if (b.write === 'disk_full') { disk.set(k, bytes.slice(0, 3)); return { status: 'DISK_FULL', bytesWritten: 3 }; }
      if (b.write === 'quota') { disk.set(k, bytes.slice(0, 2)); return { status: 'QUOTA_EXCEEDED', bytesWritten: 2 }; }
      if (b.write === 'short') { disk.set(k, bytes.slice(0, 5)); return { status: 'SHORT_WRITE', bytesWritten: 5 }; }
      if (b.write === 'partial') { disk.set(k, bytes.slice(0, bytes.length - 1)); return { status: 'WRITTEN', bytesWritten: bytes.length - 1 }; }
      if (b.write === 'bad') return { status: 'WRITTEN' } as never;
      disk.set(k, bytes.slice());
      return { status: 'WRITTEN', bytesWritten: bytes.length };
    },
    syncFile: () => { calls.push('syncFile'); if (b.syncFile === 'throw') thrower('sync'); return (b.syncFile ?? 'SYNCED') as 'SYNCED'; },
    closeFile: () => { calls.push('closeFile'); if (b.closeFile === 'throw') thrower('close'); return (b.closeFile ?? 'CLOSED') as 'CLOSED'; },
    syncDirectory: () => { calls.push('syncDirectory'); if (b.syncDir === 'throw') thrower('dirsync'); return (b.syncDir ?? 'SYNCED') as 'SYNCED'; },
    readBack: (_h, k) => {
      calls.push('readBack');
      if (b.readBack === 'throw') thrower('readback');
      if (b.readBack === 'open_failed') return { status: 'OPEN_FAILED' };
      if (b.readBack === 'read_failed') return { status: 'READ_FAILED', close: (b.readClose ?? 'CLOSED') as 'CLOSED' };
      if (b.readBack === 'legacy_undefined') return undefined as never;
      if (b.readBack === 'legacy_v3') return { bytes: disk.get(k) ?? new Uint8Array(), file: { dev: 1, ino: 1 }, entry: { dev: 1, ino: 1 }, close: 'CLOSED' } as never;
      const stored = disk.get(k) ?? new Uint8Array();
      const ino = [...files.values()].find((x) => x.key === k)?.ino ?? 1;
      const bytes = b.readBack === 'flipped' ? Uint8Array.from(stored, (x, i) => (i === 0 ? x ^ 1 : x)) : stored.slice();
      const id = { dev: V31_ROOT_ID.dev, ino };
      return { status: 'READ', bytes, file: b.readBack === 'other_file' ? { dev: id.dev, ino: 1 } : id, entry: b.readBack === 'other_entry' ? { dev: id.dev, ino: 2 } : id,
        close: (b.readClose ?? 'CLOSED') as 'CLOSED' };
    },
    reverifyRoot: () => {
      calls.push('reverifyRoot');
      if (b.reverify === 'throw') thrower('reverify');
      if (b.reverify === 'absent') return undefined;
      return { handle: V31_ROOT_ID, path: b.reverify === 'path_changed' ? { dev: V31_ROOT_ID.dev, ino: 3 } : V31_ROOT_ID };
    },
    closeRoot: () => { calls.push('closeRoot'); if (b.closeRoot === 'throw') thrower('closeRoot'); return (b.closeRoot ?? 'CLOSED') as 'CLOSED'; },
  };
  return { port, calls, disk };
}
