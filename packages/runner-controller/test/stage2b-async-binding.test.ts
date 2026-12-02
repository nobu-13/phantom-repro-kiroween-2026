// Stage 2B WP0 (non-executing): readiness and the VM configuration binding on the production-shaped AsyncLimaBackend,
// through the one view shared with the synchronous backend (limaBackendProvenance). No VM, Lima, process or network:
// the async backend runs over the in-memory fake transport (TEST_DOUBLE) or the real transport class over a fake process
// adapter (REAL_WITH_TEST_ADAPTER). Neither is ever the real host. No file is written (memory ledger).
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SupervisedAsyncProcessAdapter } from '../src/async-process-supervisor.ts';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { configWriterAuthorityOf } from '../src/config-writer-authority.ts';
import {
  AsyncLimaBackend, LimaBackend, bindInstanceConfig, instanceConfigDigest, limaBackendDriver, limaBackendLastPreflight, limaBackendProvenance, recheckLimaBackendCli,
  type InstanceConfigBinding, type RunReport,
} from '../src/index.ts';
import { HostClockAdapter } from '../src/host-clock.ts';
import { renderInstanceConfig } from '../src/lima-command.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import { admitRuntimeValidationCore, checkVmCreationBinding, executeRuntimeValidation } from '../src/runtime-validation-entry.ts';
import { collectPreflightEvidence, evaluateReadiness, verifyGuestImage, verifyLimaBinary, verifyNetworkIsolationConfig, verifyVmLimit } from '../src/runtime-validation-readiness.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { startRunAsyncForTests } from '../src/testing/controller-for-tests.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { registerTestConfigWriter } from '../src/testing/transports-for-tests.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { AsyncFakeLimaTransport, FakeAsyncPrimitive, VirtualWorld } from './support/async-fakes.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { HOUR, NOW, testKey } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest, FakeLimaTransport, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const IMAGE = '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img';
const CONFIG_DIR = '/Users/op/.prc-private/configs';
const runtime = verifiedSyntheticRuntime();

class BoundTestWriter extends FakeConfigWriter {
  tamper: ((text: string) => string) | undefined;
  publishedDigest(file: string): string | undefined {
    const text = this.written.get(file);
    return text === undefined ? undefined : instanceConfigDigest(this.tamper === undefined ? text : this.tamper(text));
  }
}

function asyncBackend(opts: { binding?: unknown; writer?: FakeConfigWriter; register?: boolean; imagePath?: string; transport?: unknown; hostChecks?: typeof PASSING_HOST_CHECKS | undefined } = {}) {
  const store = new MemoryLedgerStore();
  const transport = (opts.transport ?? new AsyncFakeLimaTransport()) as AsyncFakeLimaTransport;
  const writer = opts.writer ?? new BoundTestWriter();
  if (opts.register !== false) registerTestConfigWriter(writer);
  const binding = Object.hasOwn(opts, 'binding') ? opts.binding : bindInstanceConfig(IMAGE, CONFIG_DIR);
  const backend = new AsyncLimaBackend({
    transport, context: CONTEXT, repositoryRoot: '/Users/op/src/phantom-repro', configDir: CONFIG_DIR, imagePath: opts.imagePath ?? IMAGE, configWriter: writer,
    guest: new FakeGuest(), ledger: store, clock: new FakeClock(0, 7), configBinding: binding as InstanceConfigBinding,
    ...(Object.hasOwn(opts, 'hostChecks') ? (opts.hostChecks === undefined ? {} : { hostChecks: opts.hostChecks }) : { hostChecks: PASSING_HOST_CHECKS }),
  });
  return { store, transport, writer, backend };
}
async function run(h: ReturnType<typeof asyncBackend>): Promise<Extract<RunReport, { result: 'RUN_ENDED' }>> {
  const r = await startRunAsyncForTests(
    { runId: 'run-1', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
    { store: h.store, priorLedgers: [], backend: h.backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
  );
  if (r.result !== 'RUN_ENDED') assert.fail(JSON.stringify(r));
  return r;
}

test('WP0 one shared view: the async backend has the same provenance and binding view as the sync backend; look-alikes have none', async () => {
  const h = asyncBackend();
  assert.equal(limaBackendDriver(h.backend), 'ASYNC');
  const p = limaBackendProvenance(h.backend)!;
  assert.deepEqual(h.backend.preflightProvenance, p);
  assert.ok(Object.isFrozen(p));
  assert.equal(p.transportAuthority, 'TEST_DOUBLE');
  assert.equal(p.realTransport, false);
  assert.equal(p.configBinding!.digest, instanceConfigDigest(renderInstanceConfig(IMAGE)!));
  assert.equal(p.configWriterAuthority, 'TEST_DOUBLE');
  assert.deepEqual(recheckLimaBackendCli({}), ['no_lima_backend']);
  for (const fake of [{}, { preflightProvenance: { ...p, realTransport: true, transportAuthority: 'REAL_GATED' }, lastPreflight: { status: 'PASS', mode: 'RUN' } }, Object.create(AsyncLimaBackend.prototype)]) {
    assert.equal(limaBackendProvenance(fake), undefined);
    assert.equal(limaBackendLastPreflight(fake), undefined);
    assert.equal(verifyLimaBinary(fake).basis, 'no Lima backend');
    assert.equal(verifyNetworkIsolationConfig(fake).basis, 'no Lima backend');
  }
});

test('WP0 valid synthetic async binding: VM creation writes exactly the bound configuration and reads it back before the create command', async () => {
  const h = asyncBackend();
  assert.deepEqual(await h.backend.preflight('RUN'), { status: 'PASS', mode: 'RUN' });
  assert.deepEqual(limaBackendLastPreflight(h.backend), { status: 'PASS', mode: 'RUN' });
  const r = await run(h);
  assert.equal(r.finalState, 'cleaned');
  const digest = limaBackendProvenance(h.backend)!.configBinding!.digest;
  const creates = h.transport.sim.commands.filter((c) => c.op === 'create');
  assert.ok(creates.length > 0);
  for (const c of creates) {
    const file = c.argv.at(-1) as string;
    assert.equal(file, `${CONFIG_DIR}/${c.argv[4]}.yaml`);
    assert.equal(instanceConfigDigest(h.writer.written.get(file)!), digest);
  }
  assert.deepEqual([...h.writer.written.keys()].sort(), creates.map((c) => c.argv.at(-1) as string).sort());
});

test('WP0 missing, modified or foreign binding, an unapproved writer or a configuration mismatch refuses before any async VM exists', async () => {
  const blocked: [Parameters<typeof asyncBackend>[0], string][] = [
    [{ register: false }, 'config_writer_not_authorized'],
    [{ binding: undefined }, 'config_binding_not_issued'],
    [{ binding: { ...bindInstanceConfig(IMAGE, CONFIG_DIR)! } }, 'config_binding_not_issued'],
    [{ binding: Object.freeze({ ...bindInstanceConfig(IMAGE, CONFIG_DIR)!, digest: `sha256:${'0'.repeat(64)}` }) }, 'config_binding_not_issued'],
    [{ binding: bindInstanceConfig('/Users/op/other/x.img', CONFIG_DIR) }, 'config_path_not_bound'],
    [{ binding: bindInstanceConfig(IMAGE, '/Users/op/other-configs') }, 'config_path_not_bound'],
  ];
  for (const [opts, rule] of blocked) {
    const h = asyncBackend(opts);
    const p = await h.backend.preflight('RUN');
    assert.ok(p.status === 'BLOCKED' && p.rules.includes(rule), `${rule}: ${JSON.stringify(p)}`);
    assert.equal((await run(h)).failureCause, 'VM_CREATE_FAILED');
    assert.equal(h.transport.sim.ops('create'), 0, rule);
  }
  // Configuration mismatch after the write: the published file is not the bound one (or cannot be shown).
  const tampered = new BoundTestWriter();
  tampered.tamper = (text) => text.replace('networks: []', 'networks:\n  - lima: shared');
  for (const writer of [tampered, new FakeConfigWriter()]) {
    const h = asyncBackend({ writer });
    assert.equal((await h.backend.preflight('RUN')).status, 'PASS');
    assert.equal((await run(h)).failureCause, 'VM_CREATE_FAILED');
    assert.equal(h.transport.sim.ops('create'), 0);
    assert.ok(h.backend.diagnostics.includes('config_written_not_bound'), h.backend.diagnostics.join());
  }
});

test('WP0 TEST_DOUBLE and test-adapter transports are never production readiness evidence (sync and async)', async () => {
  // The real async transport class over a registered fake process adapter: class says real, authority says test.
  const world = new VirtualWorld();
  const realClassOverTestAdapter = asyncRealTransportWithFakeAdapterForTests(new SupervisedAsyncProcessAdapter(new FakeAsyncPrimitive(world), world), CONTEXT);
  const candidates = [
    asyncBackend(),
    asyncBackend({ transport: realClassOverTestAdapter }),
    asyncBackend({ hostChecks: undefined }),
  ];
  for (const h of candidates) {
    const p = limaBackendProvenance(h.backend)!;
    assert.equal(p.realTransport, false, String(p.transportAuthority));
    assert.notEqual(p.transportAuthority, 'REAL_GATED');
    // Even with a passed RUN preflight the real-host items stay NOT_VERIFIED. Stage 2B WP6-3 (HD-0005, Phase A): the
    // verifiers never read a backend; without the Lima host context the basis is `no Lima backend`.
    if (h.transport instanceof AsyncFakeLimaTransport) assert.equal((await h.backend.preflight('RUN')).status, h === candidates[2] ? 'BLOCKED' : 'PASS');
    for (const check of [verifyLimaBinary(h.backend), verifyVmLimit(h.backend), verifyGuestImage(h.backend, undefined), verifyNetworkIsolationConfig(h.backend, candidates[0]!.writer)]) {
      assert.equal(check.status, 'NOT_VERIFIED', check.item);
      assert.equal(check.basis, 'no Lima backend', check.item);
    }
  }
  assert.equal(limaBackendProvenance(candidates[1]!.backend)!.transportAuthority, 'REAL_WITH_TEST_ADAPTER');
  // The same rule holds for the synchronous backend: the provenance comes from the transport authority, not the class.
  const sync = new LimaBackend({ transport: registerSyncFake(), context: CONTEXT, repositoryRoot: '/r', configDir: CONFIG_DIR, imagePath: IMAGE, configWriter: new FakeConfigWriter(),
    guest: new FakeGuest(), ledger: new MemoryLedgerStore(), clock: new FakeClock(0, 7) });
  assert.equal(limaBackendDriver(sync), 'SYNC');
  assert.equal(limaBackendProvenance(sync)!.realTransport, false);
  // A test writer is TEST_DOUBLE, never APPROVED.
  assert.equal(configWriterAuthorityOf(candidates[0]!.writer), 'TEST_DOUBLE');
  // Collected evidence for the async test backend: NO-GO, no configuration digest carried.
  const ev = collectPreflightEvidence({ repositoryRoot, grant: undefined, registry: undefined, backend: candidates[0]!.backend, limaHome: CONTEXT.limaHome, runtimeVerification: undefined, runtimeProfile: undefined });
  const r = evaluateReadiness(ev);
  assert.ok(r.decision === 'NO_GO' && ev.vmConfigDigest === '' && r.rules.includes('vm_config_digest_absent'));
});

test('WP0 admission-to-creation binding on the async backend; a production admission would also need the real transport; the entry stays REFUSED', async () => {
  const h = asyncBackend();
  const digest = limaBackendProvenance(h.backend)!.configBinding!.digest;
  const admitted = admitRuntimeValidationCore({ grant: await grantForTests(), evidence: testPreflightEvidence('rv-1', {}, digest), privateDataRoot: '/Users/op/PhantomReproPrivate', limaHome: '/private/tmp/prv2b', repositoryRoot }, () => []);
  assert.ok(admitted.ok);
  const a = admitted.ok ? admitted.admission : undefined;
  assert.deepEqual(checkVmCreationBinding(a, h.backend), []);
  assert.ok(checkVmCreationBinding(a, asyncBackend({ binding: bindInstanceConfig('/Users/op/other/x.img', CONFIG_DIR), imagePath: '/Users/op/other/x.img' }).backend).includes('vm_config_not_bound_to_admission'));
  assert.ok(checkVmCreationBinding(a, asyncBackend({ binding: undefined }).backend).includes('config_binding_not_issued'));
  assert.ok(checkVmCreationBinding(a, asyncBackend({ register: false }).backend).includes('config_writer_not_authorized'));
  assert.deepEqual(checkVmCreationBinding(a, { preflightProvenance: limaBackendProvenance(h.backend) }), ['backend_not_lima']);
  assert.deepEqual(checkVmCreationBinding({ ...a }, h.backend), ['admission_absent']);
  // The production-only rules exist in the shared check (a production admission cannot be built in this scope).
  const src = fs.readFileSync(path.resolve(here, '../src/runtime-validation-entry.ts'), 'utf8');
  assert.ok(src.includes("if (isProductionAdmission(admission) && !p.realTransport) rules.push('backend_not_real_transport');"));
  // Stage 2B WP6-1b (W-B'): APPROVED is the factory's identity check plus the backend's identity comparison.
  assert.ok(src.includes("if (isProductionAdmission(admission) && !(isApprovedRuntimeValidationConfigWriter(configWriter) && limaBackendUsesConfigWriter(backend, configWriter))) rules.push('config_writer_not_approved');"));
  assert.ok(!src.includes("'APPROVED'"), 'no APPROVED authority label is read any more');
  // The production entry refuses every input in this scope.
  assert.deepEqual(executeRuntimeValidation(a), { result: 'REFUSED', rules: ['admission_not_production', 'runtime_validation_entry_not_implemented'] });
  assert.deepEqual(executeRuntimeValidation(undefined).result, 'REFUSED');
});

test('WP0 no class check of its own: readiness and the admission check use only the shared backend view', () => {
  for (const f of ['../src/runtime-validation-readiness.ts', '../src/runtime-validation-entry.ts']) {
    const text = fs.readFileSync(path.resolve(here, f), 'utf8');
    assert.ok(!/instanceof\s+(Async)?LimaBackend\b/.test(text), f);
    assert.ok(!/\.preflightProvenance\b/.test(text), f);
    assert.ok(!/instanceof\s+(Async)?RealLimaTransport\b/.test(text), f);
  }
  // A REAL_GATED backend cannot be built in this scope, so the APPROVED-writer and real-transport rules are checked
  // statically. Stage 2B WP6-3 (HD-0005): readiness (Phase A) no longer reads a backend or a writer; the same two rules
  // are required for a production admission at VM creation (checkVmCreationBinding, Phase B), and Phase A never
  // treats a writer as APPROVED.
  const readiness = fs.readFileSync(path.resolve(here, '../src/runtime-validation-readiness.ts'), 'utf8');
  assert.ok(!readiness.includes("p.configWriterAuthority !== 'APPROVED'"));
  assert.ok(!/isApprovedRuntimeValidationConfigWriter|limaBackendUsesConfigWriter|realTransport/.test(readiness.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')));
  const entry = fs.readFileSync(path.resolve(here, '../src/runtime-validation-entry.ts'), 'utf8');
  const binding = entry.slice(entry.indexOf('export function checkVmCreationBinding('));
  const approved = binding.indexOf("if (isProductionAdmission(admission) && !(isApprovedRuntimeValidationConfigWriter(configWriter) && limaBackendUsesConfigWriter(backend, configWriter))) rules.push('config_writer_not_approved');");
  const real = binding.indexOf("if (isProductionAdmission(admission) && !p.realTransport) rules.push('backend_not_real_transport');");
  assert.ok(approved > 0 && real > approved && real < binding.indexOf('return Object.freeze([...new Set(rules)]);'));
  const backend = fs.readFileSync(path.resolve(here, '../src/lima-backend.ts'), 'utf8');
  assert.ok(backend.includes("realTransport: authority === 'REAL_GATED'"));
  assert.equal((backend.match(/BACKEND_VIEWS\.set\(this,/g) ?? []).length, 2);
});

// --- helpers --------------------------------------------------------------------------------------------------------------
// The synchronous fake transport registers itself as a TEST_DOUBLE.
function registerSyncFake() {
  return new FakeLimaTransport();
}

// A grant for the core admission. This file writes nothing: an in-memory consumption record of the registry's shape.
async function grantForTests() {
  const reading = (epochMs: number) => {
    const s = [{ wallEpochMs: epochMs, monotonicNs: 1_000_000_000n }, { wallEpochMs: epochMs + 2, monotonicNs: 1_002_000_000n }];
    const r = new HostClockAdapter({ sample: () => s.shift() }).read();
    if (!r.ok) assert.fail(r.rule);
    return r.reading;
  };
  const nonces = new Set<string>();
  const anchor = `sha256:${'a'.repeat(64)}`;
  let high = NOW - 300_000;
  const record = {
    consumedNonces: () => new Set(nonces),
    clockState: () => ({ initialized: true as const, anchor, highWaterEpochMs: high, headSeq: 1, headDigest: `sha256:${'b'.repeat(64)}` }),
    beginRun: (_runId: string, nonce: string, clock: { epochMs: number }) => { nonces.add(nonce); high = Math.max(high, clock.epochMs); return { ok: true as const }; },
  };
  const key = testKey('hd-stage2b-runtime-validation-1');
  const v2 = computeExecutionIntegrityManifest(repositoryRoot);
  const tree = readGuestAgentTree(repositoryRoot);
  if (!v2.ok || !tree.ok) assert.fail('integrity');
  const expected = { integrityManifestDigest: v2.digest, guestAgentDigest: tree.digest, workloadDigest: `sha256:${'9'.repeat(64)}`, guestImageSha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7',
    privateDataRoot: '/Users/op/PhantomReproPrivate', auditedCommitSha: 'a'.repeat(40) };
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: expected.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: expected.privateDataRoot, nonce: 'e'.repeat(32), notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  const g = authorizeRuntimeValidationCore(env, { anchors: [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor], clock: reading(NOW), record, runId: 'rv-1', expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED', JSON.stringify(g));
  return g;
}
