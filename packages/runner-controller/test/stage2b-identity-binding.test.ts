// Stage 2B r7 Final Security Closure (non-executing). P0: the live Policy is identified by its full bytes (bound by the
// Human-signed eim-v2 digest) and by its reviewed content digest (Allowed / Denied / Exceptions and every other field);
// valid approval metadata never hides a content change. P1: the instance configuration verified by the preflight is
// exactly the one handed to VM creation (bound digest, authorized writer, read-back before the create command).
// No VM, Lima or guest: the Lima backend runs over the in-memory fake transport. Writes only into fresh OS temporary
// directories (a test-root run registry).
import assert from 'node:assert/strict';
import { createHash, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical-digest.ts';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { configWriterAuthorityOf } from '../src/config-writer-authority.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HostClockAdapter } from '../src/host-clock.ts';
import { LimaBackend, bindInstanceConfig, isIssuedInstanceConfigBinding, limaBackendProvenance, limaBackendUsesConfigWriter, vmNameFor, type InstanceConfigBinding, type RunReport } from '../src/index.ts';
import { instanceConfigDigest, renderInstanceConfig } from '../src/lima-command.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import { admitRuntimeValidationCore, checkVmCreationBinding } from '../src/runtime-validation-entry.ts';
import {
  STAGE_2B_APPROVED_POLICY_CONTENT_SHA256, checkPolicyIdentityBytes, evaluateReadiness, issuePreflightEvidenceForTests, verifyNetworkIsolationConfig, verifyPolicyIdentity,
} from '../src/runtime-validation-readiness.ts';
import { startRunForTests } from '../src/testing/controller-for-tests.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { registerTestConfigWriter } from '../src/testing/transports-for-tests.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, testKey } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest, FakeLimaTransport, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const STAGE2 = path.resolve(here, '../../../docs/design/core/stage2');
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

// --- P0 Policy identity ------------------------------------------------------------------------------------------------

// The latest Stage 2B proposal artifact. Its approval fields are set here explicitly, so the test holds both before
// the Human approval (placeholders in the artifact) and after it (the artifact finalized with the recorded values).
function latestProposal(): Record<string, any> {
  const names = fs.readdirSync(STAGE2).filter((n) => /^proposed-prep-policy\.stage2b\.r\d+\.json$/.test(n));
  names.sort((a, b) => Number(/r(\d+)/.exec(a)![1]) - Number(/r(\d+)/.exec(b)![1]));
  return JSON.parse(fs.readFileSync(path.join(STAGE2, names.at(-1)!), 'utf8'));
}
const asBytes = (p: unknown) => Buffer.from(`${JSON.stringify(p, null, 2)}\n`, 'utf8');
const withBasis = (fields: Record<string, string>) => { const p = latestProposal(); p.implementationAuthorizationBasis = { ...p.implementationAuthorizationBasis, ...fields }; return asBytes(p).toString('utf8'); };
const PROPOSAL = withBasis({ authorizedBy: ['PENDING', 'HUMAN', 'APPROVAL', 'BY'].join('_'), date: ['PENDING', 'HUMAN', 'APPROVAL', 'DATE'].join('_'), approvalRecord: ['PENDING', 'HUMAN', 'APPROVAL', 'RECORD'].join('_') });
const APPROVED = withBasis({ authorizedBy: 'human', date: '2099-01-01', approvalRecord: 'HD-SIMULATED-FINALIZE-TEST' });
const mutated = (fn: (p: Record<string, any>) => void) => { const p = JSON.parse(APPROVED); fn(p); return asBytes(p); };
// An attacker who controls the file can also make the bound digest match: the content check must still refuse.
const selfBound = (b: Buffer) => checkPolicyIdentityBytes(b, sha(b));

test('P0 the content digest is the reviewed proposal without its basis; the approved bytes verify only against their own SHA-256', () => {
  const { implementationAuthorizationBasis: _b, ...content } = JSON.parse(PROPOSAL);
  assert.equal(sha(canonicalJson(content)!), STAGE_2B_APPROVED_POLICY_CONTENT_SHA256);
  const ok = checkPolicyIdentityBytes(Buffer.from(APPROVED), sha(APPROVED));
  assert.equal(ok.status, 'VERIFIED', ok.basis);
  assert.ok(ok.basis.includes(sha(APPROVED)));
  for (const bound of [undefined, sha(`${APPROVED} `), sha(PROPOSAL), 'x'])
    assert.equal(checkPolicyIdentityBytes(Buffer.from(APPROVED), bound).basis, 'live policy bytes are not the ones the signed authorization binds');
  assert.equal(checkPolicyIdentityBytes(undefined, sha(APPROVED)).basis, 'live policy unreadable');
  // The proposal itself (placeholders) never verifies, whatever is bound.
  assert.equal(checkPolicyIdentityBytes(Buffer.from(PROPOSAL), sha(PROPOSAL)).basis, 'approval placeholder present');
});

test('P0 mutation: any change to Allowed, Denied, Exceptions or another field is refused although the approval metadata stays valid', () => {
  const CONTENT = 'policy content is not the approved Stage 2B content';
  const cases: [string, (p: Record<string, any>) => void][] = [
    ['allowed added', (p) => p.implementationAllowed.push('candidate_run_operation_enablement')],
    ['allowed removed', (p) => p.implementationAllowed.pop()],
    ['allowed reordered', (p) => p.implementationAllowed.reverse()],
    ['denied removed', (p) => p.implementationDenied.splice(p.implementationDenied.indexOf('network_access'), 1)],
    ['denied added', (p) => p.implementationDenied.push('extra_denied')],
    ['denied reordered', (p) => { const d = p.implementationDenied; [d[0], d[1]] = [d[1], d[0]]; }],
    ['exception added', (p) => p.implementationDeniedExceptions.push({ ...p.implementationDeniedExceptions[0], denied: 'network_access' })],
    ['exception removed', (p) => p.implementationDeniedExceptions.pop()],
    ['exception scope text', (p) => { p.implementationDeniedExceptions[0].exceptionScope += ' Also by Kiro.'; }],
    ['exception path widened', (p) => p.implementationDeniedExceptions[0].paths.push('**')],
    ['exception allowed widened', (p) => p.implementationDeniedExceptions[0].exceptionAllowed.push('kiro_development_evidence')],
    ['baseline changed', (p) => { p.baselineSha256 = { ...p.baselineSha256, x: '0'.repeat(64) }; }],
    ['node major changed', (p) => { p.minimumNodeMajor = 1; }],
    ['mcp allowed', (p) => { p.newWorkspaceMcpServersAllowed = true; }],
    ['top-level key added', (p) => { p.extra = true; }],
    ['authorized flag', (p) => { p.productImplementationAuthorized = 'yes'; }],
  ];
  for (const [name, fn] of cases) assert.equal(selfBound(mutated(fn)).basis, CONTENT, name);
  // Phase or scope changes are named as such.
  assert.match(selfBound(mutated((p) => { p.phase = 'core-candidate-execution-one-vm'; })).basis, /^live phase is /);
  assert.match(selfBound(mutated((p) => { p.implementationAuthorizationScope = 'X'; })).basis, /^live phase is /);
  // Basis: exactly the four approval fields, a commit, a human, a date and an HD record; no placeholder.
  assert.equal(selfBound(mutated((p) => { p.implementationAuthorizationBasis.extra = 'x'; })).basis, 'basis is not exactly the Stage 2B approval record');
  assert.equal(selfBound(mutated((p) => { delete p.implementationAuthorizationBasis.stage2bAuditClosureCommit; })).basis, 'basis is not exactly the Stage 2B approval record');
  assert.equal(selfBound(mutated((p) => { p.implementationAuthorizationBasis.stage2bAuditClosureCommit = 'HEAD'; })).basis, 'basis is not exactly the Stage 2B approval record');
  assert.equal(selfBound(mutated((p) => { p.implementationAuthorizationBasis.authorizedBy = 'kiro'; })).basis, 'no recorded human approval');
  assert.equal(selfBound(mutated((p) => { p.implementationAuthorizationBasis.approvalRecord = 'approved'; })).basis, 'no recorded human approval');
  assert.equal(selfBound(mutated((p) => { p.implementationAuthorizationBasis.date = ['PENDING', 'HUMAN', 'APPROVAL', 'DATE'].join('_'); })).basis, 'approval placeholder present');
  // Formatting alone (same content, same basis) changes the full SHA-256 but not the content: it verifies only when the
  // signed digest binds exactly those bytes.
  const reformatted = Buffer.from(JSON.stringify(JSON.parse(APPROVED)));
  assert.equal(checkPolicyIdentityBytes(reformatted, sha(APPROVED)).status, 'NOT_VERIFIED');
  assert.equal(selfBound(reformatted).status, 'VERIFIED');
});

function grantFor(t: TestContext, nonce: string, integrityManifestDigest?: string) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const reg = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => reg.close());
  const reading = (epochMs: number) => {
    const s = [{ wallEpochMs: epochMs, monotonicNs: 1_000_000_000n }, { wallEpochMs: epochMs + 2, monotonicNs: 1_002_000_000n }];
    const r = new HostClockAdapter({ sample: () => s.shift() }).read();
    if (!r.ok) assert.fail(r.rule);
    return r.reading;
  };
  const init = reg.initializeClock(reading(NOW - 300_000));
  if (!init.ok) assert.fail(init.rule);
  const key = testKey('hd-stage2b-runtime-validation-1');
  const v2 = computeExecutionIntegrityManifest(repositoryRoot);
  const tree = readGuestAgentTree(repositoryRoot);
  if (!v2.ok || !tree.ok) assert.fail('integrity');
  const expected = { integrityManifestDigest: integrityManifestDigest ?? v2.digest, guestAgentDigest: tree.digest, workloadDigest: `sha256:${'9'.repeat(64)}`,
    guestImageSha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7', privateDataRoot: '/Users/op/PhantomReproPrivate', auditedCommitSha: 'a'.repeat(40) };
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: expected.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: expected.privateDataRoot, nonce, notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: init.anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  const g = authorizeRuntimeValidationCore(env, { anchors: [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor], clock: reading(NOW), record: reg, runId: 'rv-1', expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED');
  return g;
}

test('P0 verifyPolicyIdentity binds the live bytes through the signed eim-v2 digest; another signed digest or no grant is refused', (t) => {
  const live = fs.readFileSync(path.join(repositoryRoot, 'prep-policy.json'));
  const m = computeExecutionIntegrityManifest(repositoryRoot);
  assert.ok(m.ok && m.manifest.entries.some((e) => e.path === 'prep-policy.json' && e.role === 'TRUST_BOUNDARY' && e.value === sha(live)));
  // Signed for this repository: the bytes are bound, then the content decides. Before the activation the live Policy is
  // Stage 2A; after it, the activated r8 Policy verifies with exactly the live SHA-256.
  const g = grantFor(t, '1'.repeat(32));
  const v = verifyPolicyIdentity(repositoryRoot, g);
  const livePolicy = JSON.parse(live.toString('utf8'));
  if (livePolicy.phase === 'core-runner-runtime-validation-one-vm') assert.ok(v.status === 'VERIFIED' && v.basis.endsWith(`sha256 ${sha(live)}`), v.basis);
  else assert.match(v.basis, /^live phase is /);
  // Signed for another integrity manifest (for example before a Policy change): refused before the content is read.
  const other = grantFor(t, '2'.repeat(32), `eim-v2:sha256:${'0'.repeat(64)}`);
  assert.equal(verifyPolicyIdentity(repositoryRoot, other).basis, 'the repository is not the integrity manifest the authorization signed');
  assert.equal(verifyPolicyIdentity(repositoryRoot, undefined).status, 'NOT_VERIFIED');
  assert.equal(verifyPolicyIdentity(repositoryRoot, { ...g }).status, 'NOT_VERIFIED');
});

// --- P1 VM configuration binding ---------------------------------------------------------------------------------------

const IMAGE = '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img';
const CONFIG_DIR = '/Users/op/.prc-private/configs';
const runtime = verifiedSyntheticRuntime();

// A test writer that reports what it published; `tamper` replaces the published bytes after the write.
class BoundTestWriter extends FakeConfigWriter {
  tamper: ((text: string) => string) | undefined;
  publishedDigest(file: string): string | undefined {
    const text = this.written.get(file);
    if (text === undefined) return undefined;
    return instanceConfigDigest(this.tamper === undefined ? text : this.tamper(text));
  }
}

function boundBackend(opts: { binding?: unknown; writer?: FakeConfigWriter; register?: boolean; imagePath?: string } = {}) {
  const store = new MemoryLedgerStore();
  const transport = new FakeLimaTransport();
  const writer = opts.writer ?? new BoundTestWriter();
  if (opts.register !== false) registerTestConfigWriter(writer);
  const binding = Object.hasOwn(opts, 'binding') ? opts.binding : bindInstanceConfig(IMAGE, CONFIG_DIR);
  const backend = new LimaBackend({
    transport, context: CONTEXT, repositoryRoot: '/Users/op/src/phantom-repro', configDir: CONFIG_DIR, imagePath: opts.imagePath ?? IMAGE, configWriter: writer,
    guest: new FakeGuest(), ledger: store, clock: new FakeClock(0, 7), hostChecks: PASSING_HOST_CHECKS, configBinding: binding as InstanceConfigBinding,
  });
  return { store, transport, writer, backend };
}
function run(h: ReturnType<typeof boundBackend>): Extract<RunReport, { result: 'RUN_ENDED' }> {
  const r = startRunForTests(
    { runId: 'run-1', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
    { store: h.store, priorLedgers: [], backend: h.backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
  );
  if (r.result !== 'RUN_ENDED') assert.fail(JSON.stringify(r));
  return r;
}

test('P1 a binding is issued only from the image path and directory; it records the digest of the rendered isolated configuration', () => {
  const b = bindInstanceConfig(IMAGE, CONFIG_DIR);
  assert.ok(b !== undefined && isIssuedInstanceConfigBinding(b) && Object.isFrozen(b));
  assert.equal(b.digest, instanceConfigDigest(renderInstanceConfig(IMAGE)!));
  assert.equal(bindInstanceConfig('relative.img', CONFIG_DIR), undefined);
  assert.equal(bindInstanceConfig(IMAGE, 'configs'), undefined);
  assert.ok(!isIssuedInstanceConfigBinding({ ...b }));
});

test('P1 VM creation uses exactly the bound configuration: the created VM reads the file whose published digest is the bound digest', () => {
  const h = boundBackend();
  assert.deepEqual(h.backend.preflight(), { status: 'PASS', mode: 'RUN' });
  const r = run(h);
  assert.equal(r.finalState, 'cleaned');
  const b = h.backend.preflightProvenance.configBinding!;
  const creates = h.transport.commands.filter((c) => c.op === 'create');
  assert.ok(creates.length > 0);
  for (const c of creates) {
    const file = c.argv.at(-1) as string;
    assert.equal(file, `${CONFIG_DIR}/${c.argv[4]}.yaml`);
    assert.equal(instanceConfigDigest(h.writer.written.get(file)!), b.digest);
  }
  // Every written file is a create argument (no other path is used).
  assert.deepEqual([...h.writer.written.keys()].sort(), creates.map((c) => c.argv.at(-1) as string).sort());
});

test('P1 a change between verification and creation, an unauthorized writer or another binding refuses before any VM exists', () => {
  const blocked: [Parameters<typeof boundBackend>[0], string][] = [
    [{ register: false }, 'config_writer_not_authorized'],
    [{ binding: { ...bindInstanceConfig(IMAGE, CONFIG_DIR)! } }, 'config_binding_not_issued'],
    [{ binding: undefined }, 'config_binding_not_issued'],
    [{ binding: bindInstanceConfig('/Users/op/other/x.img', CONFIG_DIR) }, 'config_path_not_bound'],
    [{ binding: bindInstanceConfig(IMAGE, '/Users/op/other-configs') }, 'config_path_not_bound'],
  ];
  for (const [opts, rule] of blocked) {
    const h = boundBackend(opts);
    const p = h.backend.preflight();
    assert.ok(p.status === 'BLOCKED' && p.rules.includes(rule), `${rule}: ${JSON.stringify(p)}`);
    assert.equal(run(h).failureCause, 'VM_CREATE_FAILED');
    assert.equal(h.transport.ops('create'), 0, rule);
  }
  // The published file changed after the write (or the writer cannot show it): refused before the create command.
  const tampered = new BoundTestWriter();
  tampered.tamper = (text) => text.replace('networks: []', 'networks:\n  - lima: shared');
  const plain = new FakeConfigWriter();
  for (const writer of [tampered, plain]) {
    const h = boundBackend({ writer });
    assert.equal(h.backend.preflight().status, 'PASS');
    assert.equal(run(h).failureCause, 'VM_CREATE_FAILED');
    assert.equal(h.transport.ops('create'), 0);
    assert.ok(h.backend.diagnostics.includes('config_written_not_bound'), h.backend.diagnostics.join());
  }
  // An unbound backend keeps the B2 behaviour (no binding is invented); the runtime-validation checks require one.
  const unbound = new LimaBackend({ transport: new FakeLimaTransport(), context: CONTEXT, repositoryRoot: '/Users/op/src/phantom-repro', configDir: CONFIG_DIR, imagePath: IMAGE,
    configWriter: new FakeConfigWriter(), guest: new FakeGuest(), ledger: new MemoryLedgerStore(), clock: new FakeClock(0, 7), hostChecks: PASSING_HOST_CHECKS });
  assert.equal(unbound.preflightProvenance.configBinding, undefined);
  // Stage 2B WP6-3 (HD-0005, Phase A): readiness never reads the backend; the binding is required at VM creation
  // (checkVmCreationBinding: config_binding_not_issued, below).
  assert.equal(verifyNetworkIsolationConfig(unbound).status, 'NOT_VERIFIED');
  assert.equal(verifyNetworkIsolationConfig(unbound).basis, 'no Lima backend');
  assert.ok(vmNameFor('run-1-trial-0').length > 0);
});

test('P1 the verified digest is carried by the admission and must equal the backend binding; only an APPROVED writer is production evidence', (t) => {
  const h = boundBackend();
  const b = h.backend.preflightProvenance.configBinding!;
  assert.equal(configWriterAuthorityOf(h.writer), 'TEST_DOUBLE');
  // The readiness verifier: a test writer is never production evidence (Stage 2B WP6-3, Phase A: the backend and the
  // writer are not read; NOT_VERIFIED without the Lima host context).
  assert.equal(verifyNetworkIsolationConfig(h.backend).status, 'NOT_VERIFIED');
  assert.equal(verifyNetworkIsolationConfig(h.backend).basis, 'no Lima backend');
  // Evidence without a configuration digest is NO-GO.
  const names = testPreflightEvidence('rv-1').items;
  assert.ok(evaluateReadiness(issuePreflightEvidenceForTests('rv-1', names), { allowTestOrigin: true }).rules.includes('vm_config_digest_absent'));
  // Admission with the bound digest: consistent. With another digest: refused before VM creation.
  const g1 = grantFor(t, '3'.repeat(32));
  const a1 = admitRuntimeValidationCore({ grant: g1, evidence: testPreflightEvidence('rv-1', {}, b.digest), privateDataRoot: '/Users/op/PhantomReproPrivate', limaHome: '/private/tmp/prv2b', repositoryRoot }, () => []);
  assert.ok(a1.ok && a1.admission.vmConfigDigest === b.digest);
  assert.deepEqual(checkVmCreationBinding(a1.ok ? a1.admission : undefined, h.backend), []);
  const g2 = grantFor(t, '4'.repeat(32));
  const a2 = admitRuntimeValidationCore({ grant: g2, evidence: testPreflightEvidence('rv-1'), privateDataRoot: '/Users/op/PhantomReproPrivate', limaHome: '/private/tmp/prv2b', repositoryRoot }, () => []);
  assert.ok(a2.ok);
  assert.deepEqual(checkVmCreationBinding(a2.ok ? a2.admission : undefined, h.backend), ['vm_config_not_bound_to_admission']);
  // Another backend (other image) or an unbound one, a non-backend, a forged admission.
  assert.ok(checkVmCreationBinding(a1.ok ? a1.admission : undefined, boundBackend({ binding: bindInstanceConfig('/Users/op/other/x.img', CONFIG_DIR), imagePath: '/Users/op/other/x.img' }).backend).includes('vm_config_not_bound_to_admission'));
  assert.ok(checkVmCreationBinding(a1.ok ? a1.admission : undefined, boundBackend({ binding: undefined }).backend).includes('config_binding_not_issued'));
  assert.deepEqual(checkVmCreationBinding(a1.ok ? a1.admission : undefined, {}), ['backend_not_lima']);
  assert.deepEqual(checkVmCreationBinding({ ...(a1.ok ? a1.admission : {}) }, h.backend), ['admission_absent']);
  // Stage 2B WP6-1b (W-B'): the backend answers only "is this the writer I use" (a boolean). The provenance carries no
  // writer reference, and a copy, a Proxy or another writer is not the backend's writer.
  assert.equal(limaBackendUsesConfigWriter(h.backend, h.writer), true);
  for (const [name, w] of [['copy', { ...h.writer }], ['Proxy', new Proxy(h.writer, {})], ['Object.create', Object.create(h.writer) as object], ['other writer', new FakeConfigWriter()], ['undefined', undefined]] as const)
    assert.equal(limaBackendUsesConfigWriter(h.backend, w), false, name);
  assert.equal(limaBackendUsesConfigWriter({}, h.writer), false, 'a non-backend');
  const prov = limaBackendProvenance(h.backend)!;
  assert.ok(!Object.keys(prov).includes('configWriter'));
  assert.ok(!Object.values(prov).includes(h.writer), 'the provenance exposes the writer');
  // Even the backend's own writer is not an approved production writer (TEST_DOUBLE): production evidence stays refused.
  assert.equal(verifyNetworkIsolationConfig(h.backend, h.writer).status, 'NOT_VERIFIED');
  assert.equal(verifyNetworkIsolationConfig(h.backend, h.writer).basis, 'no Lima backend');
});

test('P1 only the reviewed factory approves a production config writer; only src/testing/ registers test writers', () => {
  const SRC_DIR = path.resolve(here, '../src');
  const files = fs.readdirSync(SRC_DIR, { recursive: true }).map(String).filter((f) => f.endsWith('.ts'));
  for (const f of files) {
    const text = fs.readFileSync(path.join(SRC_DIR, f), 'utf8');
    // Stage 2B WP6-1b (HDR-24 W-B'): the one APPROVED record lives in the factory (one .add, nowhere else); the FACTORY
    // label is recorded only by config-writer-authority.ts and the factory; no APPROVED record remains anywhere else.
    if (/APPROVED_RUNTIME_VALIDATION_WRITERS\.add\(/.test(text)) assert.equal(f, 'runtime-validation-config-writer.ts');
    if (/recordFactoryConfigWriter\(/.test(text)) assert.ok(f === 'config-writer-authority.ts' || f === 'runtime-validation-config-writer.ts', f);
    assert.ok(!/recordApprovedConfigWriter|APPROVED_CONFIG_WRITERS/.test(text), `${f}: an APPROVED record outside the factory`);
    if (/recordTestConfigWriter\(/.test(text)) assert.ok(f === 'config-writer-authority.ts' || f.startsWith('testing/'), f);
  }
  const backend = fs.readFileSync(path.join(SRC_DIR, 'lima-backend.ts'), 'utf8');
  const create = backend.slice(backend.indexOf('  *createTrialVm('), backend.indexOf('  *prepareTrialUnit('));
  const write = create.indexOf('this.#o.configWriter.write(configPath, config)');
  const readBack = create.indexOf("this.#o.configWriter.publishedDigest?.(configPath) !== this.#o.configBinding!.digest");
  const cmd = create.indexOf("yield* this.#run('create'");
  assert.ok(create.indexOf('instanceConfigBindingRules(') < write && write < readBack && readBack < cmd, 'binding check -> write -> read-back -> create');
});
