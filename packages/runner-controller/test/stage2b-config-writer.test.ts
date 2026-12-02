// Stage 2B WP2 (non-executing): the production VM configuration writer for RUNTIME_VALIDATION_1VM. Every directory is a
// fresh test-owned private root in the OS temporary directory (hardening fixtures); the root check is injected for the
// TEST_DOUBLE writer and real for the production factory (which therefore refuses every test root). The Lima backend
// runs over the in-memory fake transport: no VM is created, Lima is not invoked, nothing touches the network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { configWriterAuthorityOf, recordFactoryConfigWriter, recordTestConfigWriter } from '../src/config-writer-authority.ts';
import { AsyncLimaBackend, bindInstanceConfig, instanceConfigDigest, limaBackendProvenance, type RunReport } from '../src/index.ts';
import { renderInstanceConfig } from '../src/lima-command.ts';
import { RuntimeValidationConfigWriter, isApprovedRuntimeValidationConfigWriter, openRuntimeValidationConfigWriter, openRuntimeValidationConfigWriterCore, runtimeValidationConfigRules } from '../src/runtime-validation-config-writer.ts';
import { verifyNetworkIsolationConfig } from '../src/runtime-validation-readiness.ts';
import { openTestRuntimeValidationConfigWriter } from '../src/testing/config-writer-for-tests.ts';
import { startRunAsyncForTests } from '../src/testing/controller-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { PrivateVmConfigWriter } from '../src/vm-config-writer.ts';
import { AsyncFakeLimaTransport } from './support/async-fakes.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { fakeRepo, privateRoot, tempDir } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeGuest, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const IMAGE = '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img';
const LIMA_HOME = '/private/tmp/prv2b';
const ROOT_OK = () => [] as string[];
const VM_FILE = 'prc-0123456789abcdef.yaml';
const runtime = verifiedSyntheticRuntime();

function setup(t: TestContext) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const configs = path.join(root, 'configs');
  fs.mkdirSync(configs, { mode: 0o700 });
  const binding = bindInstanceConfig(IMAGE, configs)!;
  const input = { privateDataRoot: root, limaHome: LIMA_HOME, repositoryRoot: repo, binding };
  return { repo, root, configs, binding, input, text: renderInstanceConfig(IMAGE)! };
}
const opened = (r: ReturnType<typeof openRuntimeValidationConfigWriterCore>) => {
  if (!r.ok) assert.fail(JSON.stringify(r.rules));
  return r.writer;
};

test('WP2 successful publication into <private root>/configs: exact bound text, owner-only file, read back, TEST_DOUBLE authority only', (t) => {
  const s = setup(t);
  const w = opened(openTestRuntimeValidationConfigWriter(s.input, ROOT_OK));
  t.after(() => w.close());
  assert.equal(configWriterAuthorityOf(w), 'TEST_DOUBLE');
  const file = path.join(s.configs, VM_FILE);
  assert.equal(w.write(file, s.text), 'WRITTEN');
  assert.equal(fs.readFileSync(file, 'utf8'), s.text);
  assert.equal(fs.lstatSync(file).mode & 0o777, 0o600);
  assert.equal(w.publishedDigest(file), s.binding.digest);
  assert.equal(instanceConfigDigest(fs.readFileSync(file, 'utf8')), s.binding.digest);
  assert.deepEqual(runtimeValidationConfigRules(s.binding, fs.readFileSync(file, 'utf8')), []);
  for (const line of ['plain: true', 'networks: []', 'portForwards: []', 'mounts: []', 'propagateProxyEnv: false']) assert.ok(s.text.split('\n').includes(line), line);
  assert.equal(w.recoveryRequired(), false);
  // Only the published file and no temporary or intent leftovers (the owned record is hidden and owner-only).
  assert.deepEqual(fs.readdirSync(s.configs).sort(), [`.${VM_FILE}.owned`, VM_FILE]);
});

test('WP2 the bound async backend publishes through the writer before the (fake) create command; no VM and no Lima', async (t) => {
  const s = setup(t);
  const w = opened(openTestRuntimeValidationConfigWriter(s.input, ROOT_OK));
  t.after(() => w.close());
  const transport = new AsyncFakeLimaTransport();
  const store = new MemoryLedgerStore();
  const backend = new AsyncLimaBackend({ transport, context: CONTEXT, repositoryRoot: s.repo, configDir: s.configs, imagePath: IMAGE, configWriter: w, guest: new FakeGuest(), ledger: store,
    clock: new FakeClock(0, 7), hostChecks: PASSING_HOST_CHECKS, configBinding: s.binding });
  assert.equal((await backend.preflight('RUN')).status, 'PASS');
  const r = (await startRunAsyncForTests(
    { runId: 'run-1', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
    { store, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
  )) as Extract<RunReport, { result: 'RUN_ENDED' }>;
  assert.equal(r.result, 'RUN_ENDED');
  const creates = transport.sim.commands.filter((c) => c.op === 'create');
  assert.ok(creates.length > 0);
  for (const c of creates) {
    const file = c.argv.at(-1) as string;
    assert.equal(path.dirname(file), s.configs);
    assert.equal(fs.readFileSync(file, 'utf8'), s.text);
    assert.equal(w.publishedDigest(file), s.binding.digest);
  }
  // A test writer is never production evidence.
  assert.equal(limaBackendProvenance(backend)!.configWriterAuthority, 'TEST_DOUBLE');
  // Stage 2B WP6-3 (HD-0005, Phase A): readiness never reads the backend or its writer; NOT_VERIFIED without the Lima
  // host context.
  assert.equal(verifyNetworkIsolationConfig(backend, w).status, 'NOT_VERIFIED');
  assert.equal(verifyNetworkIsolationConfig(backend, w).basis, 'no Lima backend');
  // Every command went to the in-memory fake (no process, no real Lima).
  assert.equal(transport.sim.commands.length, transport.sim.commands.filter((c) => ['version', 'list', 'create', 'start', 'delete'].includes(c.op)).length);
});

test('WP2 invalid and foreign paths: only <configs>/<prc-16 hex>.yaml of the bound root, never a caller-chosen path', (t) => {
  const s = setup(t);
  const w = opened(openTestRuntimeValidationConfigWriter(s.input, ROOT_OK));
  t.after(() => w.close());
  const other = tempDir(t, 'phantom-rc-foreign-');
  for (const file of [path.join(other, VM_FILE), `${s.configs}/../${VM_FILE}`, path.join(s.configs, 'sub', VM_FILE), path.join(s.configs, 'prc-XYZ.yaml'), path.join(s.configs, 'prc-0123456789abcdef.yml'),
    VM_FILE, `configs/${VM_FILE}`, path.join(s.root, VM_FILE), `${s.configs}//${VM_FILE}`])
    assert.equal(w.write(file, s.text), 'FAILED', file);
  assert.deepEqual(fs.readdirSync(other), []);
  assert.deepEqual(fs.readdirSync(s.configs), []);
  // Factory refusals: binding, root and directory.
  const refuse = (input: Record<string, unknown>, rule: string) => {
    const r = openRuntimeValidationConfigWriterCore({ ...s.input, ...input } as typeof s.input, ROOT_OK);
    assert.ok(!r.ok && r.rules.includes(rule), `${rule}: ${JSON.stringify(r)}`);
  };
  refuse({ binding: { ...s.binding } }, 'config_binding_not_issued');
  refuse({ binding: bindInstanceConfig(IMAGE, path.join(other, 'configs')) }, 'binding_config_dir_not_private_root_configs');
  refuse({ privateDataRoot: 'relative/root' }, 'private_root_or_lima_home_path_unsafe');
  const r = openRuntimeValidationConfigWriterCore(s.input, () => ['private_root_in_cloud_synchronized_folder']);
  assert.ok(!r.ok && r.rules[0] === 'private_root_in_cloud_synchronized_folder');
  const thrown = openRuntimeValidationConfigWriterCore(s.input, () => { throw new Error('io'); });
  assert.ok(!thrown.ok && thrown.rules[0] === 'private_root_check_failed');
  // Missing directory, wrong modes.
  const s2 = setup(t);
  fs.rmdirSync(s2.configs);
  refuse({ ...s2.input }, 'config_dir_missing');
  const s3 = setup(t);
  fs.chmodSync(s3.configs, 0o755);
  refuse({ ...s3.input }, 'config_dir_not_owner_only');
  const s4 = setup(t);
  fs.chmodSync(s4.root, 0o755);
  refuse({ ...s4.input }, 'private_root_not_owner_only_directory');
  fs.chmodSync(s4.root, 0o700);
});

test('WP2 symlinks and path replacement: a linked directory or file is never followed; a replaced directory refuses every write', (t) => {
  // configs is a symlink to a directory elsewhere.
  const s = setup(t);
  const elsewhere = tempDir(t, 'phantom-rc-elsewhere-');
  fs.rmdirSync(s.configs);
  fs.symlinkSync(elsewhere, s.configs);
  const linked = openRuntimeValidationConfigWriterCore(s.input, ROOT_OK);
  assert.ok(!linked.ok && linked.rules[0] === 'config_dir_not_plain_directory', JSON.stringify(linked));
  // A symlink planted at the target name after open: the write fails and the link target stays untouched.
  const s2 = setup(t);
  const w = opened(openTestRuntimeValidationConfigWriter(s2.input, ROOT_OK));
  t.after(() => w.close());
  const victim = path.join(tempDir(t, 'phantom-rc-victim-'), 'victim.txt');
  fs.writeFileSync(victim, 'untouched');
  fs.symlinkSync(victim, path.join(s2.configs, VM_FILE));
  assert.equal(w.write(path.join(s2.configs, VM_FILE), s2.text), 'FAILED');
  assert.equal(fs.readFileSync(victim, 'utf8'), 'untouched');
  // The directory is replaced after open (moved away, a new one created at the same path): every write refuses.
  const s3 = setup(t);
  const w3 = opened(openTestRuntimeValidationConfigWriter(s3.input, ROOT_OK));
  t.after(() => w3.close());
  fs.renameSync(s3.configs, `${s3.configs}.moved`);
  fs.mkdirSync(s3.configs, { mode: 0o700 });
  assert.equal(w3.write(path.join(s3.configs, VM_FILE), s3.text), 'FAILED');
  assert.deepEqual(fs.readdirSync(s3.configs), []);
  assert.equal(w3.recoveryRequired(), true);
});

test('WP2 no overwrite or replacement: an existing file (own or foreign) is never written over', (t) => {
  const s = setup(t);
  const w = opened(openTestRuntimeValidationConfigWriter(s.input, ROOT_OK));
  t.after(() => w.close());
  const file = path.join(s.configs, VM_FILE);
  assert.equal(w.write(file, s.text), 'WRITTEN');
  assert.equal(w.write(file, s.text), 'FAILED');
  // A foreign file planted at a new name: refused, unchanged.
  const foreign = path.join(s.configs, 'prc-fedcba9876543210.yaml');
  fs.writeFileSync(foreign, 'foreign', { mode: 0o600 });
  assert.equal(w.write(foreign, s.text), 'FAILED');
  assert.equal(fs.readFileSync(foreign, 'utf8'), 'foreign');
  // A directory with an unexplained entry is never opened for a new run.
  const again = openRuntimeValidationConfigWriterCore(s.input, ROOT_OK);
  assert.ok(!again.ok && again.rules[0] === 'config_dir_recovery_required', JSON.stringify(again));
});

test('WP2 configuration digest mismatch: anything but the exact bound rendering is refused before any file exists', (t) => {
  const s = setup(t);
  const w = opened(openTestRuntimeValidationConfigWriter(s.input, ROOT_OK));
  t.after(() => w.close());
  const file = path.join(s.configs, VM_FILE);
  const variants = [
    s.text.replace('networks: []', 'networks:\n  - lima: shared'),
    s.text.replace('portForwards: []', 'portForwards:\n  - guestPort: 22\n    hostPort: 2222'),
    s.text.replace('mounts: []', 'mounts:\n  - location: "~"\n    writable: true'),
    s.text.replace('plain: true', 'plain: false'),
    `${s.text}\n`,
    renderInstanceConfig('/Users/op/other/x.img')!,
    '',
  ];
  for (const v of variants) {
    assert.equal(w.write(file, v), 'FAILED');
    assert.ok(runtimeValidationConfigRules(s.binding, v).length > 0);
  }
  assert.ok(runtimeValidationConfigRules(s.binding, variants[0]).includes('config_forbidden_line'));
  assert.ok(runtimeValidationConfigRules(s.binding, variants[2]).includes('config_forbidden_line'));
  assert.deepEqual(fs.readdirSync(s.configs), []);
});

test('WP2 read-back mismatch: a published file changed afterwards (or during publication) is never reported as the bound configuration', (t) => {
  const s = setup(t);
  const w = opened(openTestRuntimeValidationConfigWriter(s.input, ROOT_OK));
  t.after(() => w.close());
  const file = path.join(s.configs, VM_FILE);
  assert.equal(w.write(file, s.text), 'WRITTEN');
  fs.writeFileSync(file, s.text.replace('networks: []', 'networks:\n  - lima: shared'));
  assert.equal(w.publishedDigest(file), undefined);
  // Changed during publication (before the writer's read-back): the write itself fails and the writer needs recovery.
  const s2 = setup(t);
  const tamper = opened(openTestRuntimeValidationConfigWriter(s2.input, ROOT_OK, {
    fault: (step, name) => { if (step === 'dir_fsync_final') fs.appendFileSync(path.join(s2.configs, name), 'mounts:\n  - location: "~"\n'); },
  }));
  t.after(() => tamper.close());
  assert.equal(tamper.write(path.join(s2.configs, VM_FILE), s2.text), 'FAILED');
  assert.equal(tamper.publishedDigest(path.join(s2.configs, VM_FILE)), undefined);
  assert.equal(tamper.recoveryRequired(), true);
});

test('WP2 failure after partial publication: the published file is kept, nothing reports it as bound, the run cannot reuse the directory silently', (t) => {
  const s = setup(t);
  const w = opened(openTestRuntimeValidationConfigWriter(s.input, ROOT_OK, { fault: (step) => { if (step === 'owned_write') throw new Error('crash'); } }));
  t.after(() => w.close());
  const file = path.join(s.configs, VM_FILE);
  assert.equal(w.write(file, s.text), 'FAILED');
  assert.ok(fs.existsSync(file), 'a published file is never deleted by the failing write');
  assert.equal(w.publishedDigest(file), undefined);
  assert.equal(w.recoveryRequired(), true);
  assert.equal(w.write(file, s.text), 'FAILED');
});

test('WP2 authority: TEST_DOUBLE and APPROVED are exclusive; the production factory refuses every test root; no other way to an APPROVED writer', (t) => {
  const s = setup(t);
  // The production factory runs the real private-root check: a root in the OS temporary directory is refused, so no
  // APPROVED writer can be built from a test root (and nothing is opened, reconciled or written).
  const prod = openRuntimeValidationConfigWriter(s.input);
  assert.ok(!prod.ok && prod.rules.includes('private_root_shared_or_temporary'), JSON.stringify(prod));
  assert.deepEqual(fs.readdirSync(s.configs), []);
  // The core writer has no authority at all; a backend refuses it (config_writer_not_authorized, tested in WP0 / P1).
  const core = opened(openRuntimeValidationConfigWriterCore(s.input, ROOT_OK));
  t.after(() => core.close());
  assert.equal(configWriterAuthorityOf(core), undefined);
  assert.equal(isApprovedRuntimeValidationConfigWriter(core), false);
  // Stage 2B WP6-1b (HDR-24 W-B'): a test writer can never become FACTORY or APPROVED, and the labels are exclusive.
  const testWriter = opened(openTestRuntimeValidationConfigWriter({ ...setup(t).input }, ROOT_OK));
  t.after(() => testWriter.close());
  assert.throws(() => recordFactoryConfigWriter(testWriter), /config_writer_is_test_double/);
  assert.equal(configWriterAuthorityOf(testWriter), 'TEST_DOUBLE');
  assert.equal(isApprovedRuntimeValidationConfigWriter(testWriter), false);
  // No copy, Proxy, prototype look-alike, plain object or core writer is APPROVED.
  for (const [name, w] of [
    ['plain object', {}],
    ['spread copy of a test writer', { ...testWriter }],
    ['Proxy of a test writer', new Proxy(testWriter, {})],
    ['Object.create(RuntimeValidationConfigWriter.prototype)', Object.create(RuntimeValidationConfigWriter.prototype) as object],
    ['Object.create(test writer)', Object.create(testWriter) as object],
    ['core writer', core],
  ] as const)
    assert.equal(isApprovedRuntimeValidationConfigWriter(w), false, name);
  // FACTORY alone is never APPROVED: an object labelled FACTORY by anyone but the factory's production open stays
  // unapproved, and it can no longer be labelled TEST_DOUBLE.
  const factoryLike = {};
  recordFactoryConfigWriter(factoryLike);
  assert.equal(configWriterAuthorityOf(factoryLike), 'FACTORY');
  assert.equal(isApprovedRuntimeValidationConfigWriter(factoryLike), false);
  assert.throws(() => recordTestConfigWriter(factoryLike), /config_writer_is_factory/);
  recordFactoryConfigWriter(core);
  assert.equal(isApprovedRuntimeValidationConfigWriter(core), false, 'a FACTORY label on a real factory-built writer is not approval');
  for (const v of [undefined, null, 'APPROVED', 0]) assert.equal(isApprovedRuntimeValidationConfigWriter(v), false, String(v));
  // The wrapper cannot be constructed outside the factory, and the generic writer refuses a non-test directory.
  assert.throws(() => new RuntimeValidationConfigWriter(Symbol('forged'), undefined as never, s.binding), /constructed_outside_factory/);
  assert.throws(() => PrivateVmConfigWriter.open({ configDir: s.configs, repositoryRoot: s.repo }), /production_config_write_not_authorized/);
  // The factory imports no transport, backend driver, gate or process module.
  const factory = fs.readFileSync(path.resolve(import.meta.dirname, '../src/runtime-validation-config-writer.ts'), 'utf8');
  assert.ok(!/process-transport|async-process|os-process-binding|execution-gate|smoke-one-vm|real-transport-entry/.test(factory));
});
