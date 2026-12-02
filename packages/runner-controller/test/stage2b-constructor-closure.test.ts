// Stage 2B WP6-1d-A (HD-0002, N-P1-11): runtime construction authority of PrivateVmConfigWriter. Non-executing: every
// direct construction uses fictional paths that do not exist and calls no method; no file is opened, created or
// written by this test (the legitimate open and the production-directory refusal stay covered by the existing writing
// tests vm-config-writer.test.ts and stage2b-config-writer.test.ts). Nothing touches a VM, Lima, the network or a guest.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as writerModule from '../src/vm-config-writer.ts';
import { PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED, PrivateVmConfigWriter, VmConfigWriterRefused } from '../src/vm-config-writer.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, PrivateLedgerStore } from '../src/private-ledger-store.ts';
import { DurableOwnershipJournal } from '../src/ownership-journal.ts';
import { assessMeasuredEvidence } from '../src/measured-evidence.ts';
import { issueHs01IntentCapability } from '../src/os-process-binding.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(path.resolve(here, '../src/vm-config-writer.ts'), 'utf8');
const FICTIONAL_DIR = '/nonexistent/phantom-fictional-private-root/configs';
const FICTIONAL_REPO = '/nonexistent/phantom-fictional-repository';
const IDENTITY = Object.freeze({ dev: '1', ino: '1', birth: '0' });
const REFUSED = /private_vm_config_writer_constructed_outside_open/;

type Ctor = new (...args: unknown[]) => object;
const WriterCtor = PrivateVmConfigWriter as unknown as Ctor;

// Every route to the constructor without the module-private token (DT1-DT4).
function directConstructions(): { readonly name: string; readonly run: () => unknown }[] {
  const tokens: unknown[] = [undefined, null, Symbol('private-vm-config-writer'), Symbol.for('private-vm-config-writer'), Symbol(), 'CONSTRUCT', {}, 0];
  const out: { name: string; run: () => unknown }[] = [];
  for (const token of tokens) {
    for (const rv of [true, false])
      out.push({ name: `token ${String(token)}, runtimeValidationConfigs ${rv}`, run: () => new WriterCtor(token, FICTIONAL_DIR, FICTIONAL_REPO, IDENTITY, undefined, undefined, rv) });
  }
  out.push({ name: 'pre-WP6-1d-A argument order (no token)', run: () => new WriterCtor(FICTIONAL_DIR, FICTIONAL_REPO, IDENTITY, undefined, undefined, true) });
  out.push({ name: 'no arguments', run: () => new WriterCtor() });
  out.push({ name: 'Reflect.construct', run: () => Reflect.construct(WriterCtor, [Symbol(), FICTIONAL_DIR, FICTIONAL_REPO, IDENTITY, undefined, undefined, true]) });
  out.push({ name: 'Reflect.construct with another new.target', run: () => Reflect.construct(WriterCtor, [Symbol(), FICTIONAL_DIR, FICTIONAL_REPO, IDENTITY, undefined, undefined, true], class {}) });
  out.push({
    name: 'subclass super',
    run: () => new (class extends WriterCtor { constructor() { super(Symbol('private-vm-config-writer'), FICTIONAL_DIR, FICTIONAL_REPO, IDENTITY, undefined, undefined, true); } })(),
  });
  return out;
}

test('DT1-DT4 a direct construction of PrivateVmConfigWriter without the module-private token throws on every route; nothing is returned or created', () => {
  const attempts = directConstructions();
  assert.equal(attempts.length, 21);
  for (const a of attempts) {
    let made: unknown;
    assert.throws(() => { made = a.run(); }, REFUSED, a.name);
    assert.equal(made, undefined, a.name);
  }
  assert.equal(existsSync('/nonexistent'), false, 'no refused construction created anything');
});

test('DT5 the token cannot be read or derived: not exported, not on the class, its prototype or any export; checked first in the constructor', () => {
  for (const [name, v] of [['PrivateVmConfigWriter', PrivateVmConfigWriter], ['PrivateVmConfigWriter.prototype', PrivateVmConfigWriter.prototype]] as const) {
    assert.deepEqual(Object.getOwnPropertySymbols(v), [], `${name} carries a symbol`);
    // Data values only: reading accessors on the prototype would touch the private fields.
    for (const key of Reflect.ownKeys(v)) assert.notEqual(typeof Object.getOwnPropertyDescriptor(v, key)?.value, 'symbol', `${name}.${String(key)}`);
  }
  for (const [key, value] of Object.entries(writerModule)) assert.notEqual(typeof value, 'symbol', `export ${key}`);
  assert.ok(!('CONSTRUCT' in writerModule));
  // One module-private Symbol(), never Symbol.for, never exported.
  assert.equal((SOURCE.match(/const CONSTRUCT = Symbol\('/g) ?? []).length, 1);
  assert.ok(SOURCE.includes("const CONSTRUCT = Symbol('private-vm-config-writer');"));
  assert.ok(!SOURCE.includes('Symbol.for(') && !/export\s+(const|\{[^}]*)\s*CONSTRUCT/.test(SOURCE));
  // The check is the first statement of the constructor body.
  const ctor = SOURCE.slice(SOURCE.indexOf('  private constructor(construct: symbol,'));
  assert.ok(ctor.length > 0);
  const body = ctor.slice(ctor.indexOf('{') + 1, ctor.indexOf('\n  }\n'));
  assert.equal(body.trim().split('\n')[0], "if (construct !== CONSTRUCT) throw new Error('private_vm_config_writer_constructed_outside_open');");
  // Exactly one construction site: PrivateVmConfigWriter.open, after its unchanged directory check and identity read,
  // and before its reconcile (order unchanged).
  assert.equal((SOURCE.match(/new PrivateVmConfigWriter\(/g) ?? []).length, 1);
  assert.equal((SOURCE.match(/new PrivateVmConfigWriter\(CONSTRUCT, /g) ?? []).length, 1);
  // The token is used exactly three times: its declaration, the constructor check and the one construction in open.
  // Any other use (Reflect.construct, a second factory, an exposure) is a second route to the constructor.
  assert.equal((SOURCE.match(/\bCONSTRUCT\b/g) ?? []).length, 3);
  assert.ok(!/Reflect\.construct|Object\.create\(PrivateVmConfigWriter/.test(SOURCE));
  // The module's exported functions are fixed (a new export would have to be reviewed here).
  assert.deepEqual(Object.entries(writerModule).filter(([, v]) => typeof v === 'function').map(([k]) => k).sort(),
    ['PrivateVmConfigWriter', 'VmConfigWriterRefused']);
  const open = SOURCE.slice(SOURCE.indexOf('  static open(options: VmConfigWriterOptions): PrivateVmConfigWriter {'));
  const check = open.indexOf('checkDirectory(options.configDir, options.repositoryRoot, rv);');
  const identity = open.indexOf('const identity = identityOf(options.configDir);');
  const construct = open.indexOf('const w = new PrivateVmConfigWriter(CONSTRUCT, options.configDir, options.repositoryRoot, identity, options.fault, options.observeBirth, rv);');
  const reconcile = open.indexOf('w.reconcile();');
  assert.ok(check > 0 && identity > check && construct > identity && reconcile > construct, 'checkDirectory -> identityOf -> construct -> reconcile');
});

test('DT9 / DT10 (read-only part) the factory still runs its unchanged checks before construction; the production gate stays closed', () => {
  assert.equal(PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED, false);
  assert.ok(SOURCE.includes('export const PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false as const;'));
  assert.ok(SOURCE.includes("if (!testDir && !PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED) throw new VmConfigWriterRefused('production_config_write_not_authorized');"));
  // A missing (fictional) directory is refused by checkDirectory, before the constructor is reached, in both modes.
  for (const rv of [undefined, true] as const) {
    assert.throws(() => PrivateVmConfigWriter.open({ configDir: FICTIONAL_DIR, repositoryRoot: FICTIONAL_REPO, ...(rv === undefined ? {} : { runtimeValidationConfigs: rv }) }),
      (e: unknown) => e instanceof VmConfigWriterRefused && e.rule === 'config_dir_missing');
    assert.throws(() => PrivateVmConfigWriter.open({ configDir: 'relative/configs', repositoryRoot: FICTIONAL_REPO, ...(rv === undefined ? {} : { runtimeValidationConfigs: rv }) }),
      (e: unknown) => e instanceof VmConfigWriterRefused && e.rule === 'config_dir_not_normalized_absolute');
  }
  assert.equal(existsSync('/nonexistent'), false);
});

// --- Stage 2B WP6-1d-B (HD-0003): PrivateRunRegistry, PrivateLedgerStore, DurableOwnershipJournal -------------------
// Non-writing like the WP6-1d-A part above: fictional paths, a descriptor number nobody owns, no method that touches the
// file system on a refused construction. The writing parts (legitimate open, lock, descriptor ownership, root refusal)
// are in stage2b-constructor-closure-io.test.ts.
const srcText = (f: string) => readFileSync(path.resolve(here, '../src', f), 'utf8');
const FICTIONAL_ROOT = '/nonexistent/phantom-fictional-private-root';
const FAKE_STAT = Object.freeze({ dev: 1n, ino: 1n });
const FAKE_REPLAY = Object.freeze({ ok: true, bytes: 0, count: 0, last: '', unresolved: [] });

interface ClassUnderTest {
  readonly name: string;
  readonly file: string;
  readonly ctor: Ctor;
  readonly refused: RegExp;
  readonly openCall: string;
  readonly args: readonly unknown[]; // the arguments after the construction token
  readonly oldOrderArgs: readonly unknown[]; // the pre-WP6-1d-B argument order (no token)
}
const B_CLASSES: readonly ClassUnderTest[] = [
  { name: 'PrivateRunRegistry', file: 'run-registry.ts', ctor: PrivateRunRegistry as unknown as Ctor, refused: /private_run_registry_constructed_outside_open/,
    openCall: 'const reg = new PrivateRunRegistry(CONSTRUCT, options.root, options.repositoryRoot, token);',
    args: [FICTIONAL_ROOT, FICTIONAL_REPO, 'caller-chosen-lock-token'], oldOrderArgs: [FICTIONAL_ROOT, FICTIONAL_REPO, 'caller-chosen-lock-token'] },
  { name: 'PrivateLedgerStore', file: 'private-ledger-store.ts', ctor: PrivateLedgerStore as unknown as Ctor, refused: /private_ledger_store_constructed_outside_open/,
    openCall: 'const store = new PrivateLedgerStore(CONSTRUCT, dir, maxBytes, token);',
    args: [`${FICTIONAL_ROOT}/runs/r1`, 1024, 'caller-chosen-lock-token'], oldOrderArgs: [`${FICTIONAL_ROOT}/runs/r1`, 1024, 'caller-chosen-lock-token'] },
  { name: 'DurableOwnershipJournal', file: 'ownership-journal.ts', ctor: DurableOwnershipJournal as unknown as Ctor, refused: /durable_ownership_journal_constructed_outside_open/,
    openCall: 'return new DurableOwnershipJournal(CONSTRUCT, file, options.runId, fd, st, replay, options.fault);',
    args: [`${FICTIONAL_ROOT}/runs/r1/process-ownership.jsonl`, 'r1', -1, FAKE_STAT, FAKE_REPLAY, undefined], oldOrderArgs: [`${FICTIONAL_ROOT}/runs/r1/process-ownership.jsonl`, 'r1', -1, FAKE_STAT, FAKE_REPLAY, undefined] },
];

function directConstructionsOf(c: ClassUnderTest): { readonly name: string; readonly run: () => unknown }[] {
  const tokens: unknown[] = [undefined, null, Symbol(c.name), Symbol.for(c.name), Symbol(), 'CONSTRUCT', {}, 0, 'caller-chosen-lock-token'];
  const out: { name: string; run: () => unknown }[] = tokens.map((token) => ({ name: `${c.name}: token ${String(token)}`, run: () => new c.ctor(token, ...c.args) }));
  out.push({ name: `${c.name}: pre-WP6-1d-B argument order`, run: () => new c.ctor(...c.oldOrderArgs) });
  out.push({ name: `${c.name}: no arguments`, run: () => new c.ctor() });
  out.push({ name: `${c.name}: Reflect.construct`, run: () => Reflect.construct(c.ctor, [Symbol(), ...c.args]) });
  out.push({ name: `${c.name}: Reflect.construct with another new.target`, run: () => Reflect.construct(c.ctor, [Symbol(), ...c.args], class {}) });
  out.push({ name: `${c.name}: subclass super`, run: () => new (class extends c.ctor { constructor() { super(Symbol(c.name), ...c.args); } })() });
  return out;
}

test('WP6-1d-B DT1-DT4 direct construction of the registry, the ledger store and the journal without the token throws on every route', () => {
  let total = 0;
  for (const c of B_CLASSES) {
    for (const a of directConstructionsOf(c)) {
      let made: unknown;
      assert.throws(() => { made = a.run(); }, c.refused, a.name);
      assert.equal(made, undefined, a.name);
      total += 1;
    }
  }
  assert.equal(total, 42);
  assert.equal(existsSync('/nonexistent'), false, 'no refused construction created anything');
});

test('WP6-1d-B DT5 each token is module-private, used exactly three times, checked first; one construction site in the unchanged open', () => {
  for (const c of B_CLASSES) {
    const text = srcText(c.file);
    for (const v of [c.ctor, (c.ctor as unknown as { prototype: object }).prototype]) {
      assert.deepEqual(Object.getOwnPropertySymbols(v), [], c.name);
      for (const key of Reflect.ownKeys(v)) assert.notEqual(typeof Object.getOwnPropertyDescriptor(v, key)?.value, 'symbol', `${c.name}.${String(key)}`);
    }
    assert.equal((text.match(/const CONSTRUCT = Symbol\('/g) ?? []).length, 1, c.name);
    assert.equal((text.match(/\bCONSTRUCT\b/g) ?? []).length, 3, `${c.name}: declaration, check, one construction`);
    assert.ok(!text.includes('Symbol.for(') && !/export\s+(const|\{[^}]*)\s*CONSTRUCT/.test(text) && !/Reflect\.construct/.test(text), c.name);
    assert.equal((text.match(new RegExp(`new ${c.name}\\(`, 'g')) ?? []).length, 1, `${c.name}: one construction site`);
    assert.ok(text.includes(c.openCall), `${c.name}: the open construction`);
    const ctor = text.slice(text.indexOf('  private constructor(construct: symbol,'));
    assert.ok(ctor.length > 0, c.name);
    // The body starts after the parameter list (a parameter type may itself contain braces).
    const body = ctor.slice(ctor.indexOf(') {\n') + 4, ctor.indexOf('\n  }\n'));
    assert.match(body.trim().split('\n')[0]!, new RegExp(`^if \\(construct !== CONSTRUCT\\) throw new Error\\('${c.refused.source}'\\);$`), c.name);
  }
  // The construction token is separate from the lock token: the lock token stays the open's own random token.
  const reg = srcText('run-registry.ts');
  assert.ok(reg.includes('    const token = randomUUID();') && reg.includes('    this.#token = lockToken;'));
  const store = srcText('private-ledger-store.ts');
  assert.ok(store.includes('    const token = randomUUID();') && store.includes('    this.#token = lockToken;'));
  // The journal stores the descriptor only after the check (the check is the first statement, above).
  const journal = srcText('ownership-journal.ts');
  const jctor = journal.slice(journal.indexOf('  private constructor(construct: symbol,'));
  assert.ok(jctor.indexOf("throw new Error('durable_ownership_journal_constructed_outside_open')") < jctor.indexOf('this.#fd = fd;'));
});

test('WP6-1d-B DT6-DT8 prototype look-alikes stay refused by the unchanged instanceof decisions (fail closed)', () => {
  // DT6: a registry look-alike is never held; the unchanged readiness / execution-gate checks call these methods.
  const regLike = Object.create(PrivateRunRegistry.prototype) as PrivateRunRegistry;
  assert.ok(regLike instanceof PrivateRunRegistry);
  assert.equal(regLike.isHeld(), false);
  assert.throws(() => regLike.audit(), TypeError);
  // DT7: a ledger-store look-alike is not durable private evidence.
  const storeLike = Object.create(PrivateLedgerStore.prototype) as PrivateLedgerStore;
  assert.equal(storeLike.isHeld(), false);
  const m = assessMeasuredEvidence({ store: storeLike } as never);
  assert.ok(m.status === 'NOT_VERIFIED' && m.missing.includes('durable_private_ledger'));
  // DT8: a journal look-alike gets no HS-01 intent capability.
  const journalLike = Object.create(DurableOwnershipJournal.prototype) as DurableOwnershipJournal;
  assert.deepEqual(issueHs01IntentCapability(journalLike), { ok: false, rule: 'journal_not_issued_durable_journal' });
  // HD-0003: the seven instanceof decisions are unchanged (DM12 is not run; static check only, see the report).
  const sites: readonly [string, string][] = [
    ['runtime-validation-readiness.ts', 'if (!(registry instanceof PrivateRunRegistry) || !registry.isHeld())'],
    ['execution-gate.ts', 'if (registry instanceof PrivateRunRegistry) {'],
    ['controller.ts', "if (!(env.store instanceof PrivateLedgerStore) || !env.priorLedgers.every((l) => l instanceof PrivateLedgerStore)) return Promise.resolve(refuseRun('ledger_store_not_private'));"],
    ['controller.ts', "if (!(env.store instanceof PrivateLedgerStore)) return Promise.resolve(refuseRecovery('ledger_store_not_private'));"],
    ['controller.ts', "if (!(env.store instanceof PrivateLedgerStore)) return refuseRecovery('ledger_store_not_private');"],
    ['measured-evidence.ts', 'const store = f.store instanceof PrivateLedgerStore ? f.store : undefined;'],
    ['os-process-binding.ts', 'if (!(j instanceof DurableOwnershipJournal)) return false;'],
  ];
  for (const [file, line] of sites) assert.ok(srcText(file).includes(line), `${file}: ${line}`);
  assert.equal(PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, false);
});
