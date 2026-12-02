// HD-0030 WP-C C3+C4 test support (non-executing). Builds the issued Reference Probe Plan of the reviewed real case,
// its v1 Integrity Binding over the repository's real eim-v2 and guest Agent bytes, the Execution Binding of an
// independent probe run id, a memory staging writer, Ed25519 test keys and authorization envelopes, and a fake guest
// answering the 19 transfer commands through the real asynchronous transport with a registered FAKE process adapter on a
// virtual clock. Nothing starts a program, no file is written outside memory, no network is used. The runtime archive
// bytes are synthetic (the pinned archive is not in the repository).
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as agent from '../../guest-agent/protocol.ts';
import { intakeCasePackage, type CaseIntake } from '../../src/case-intake.ts';
import { readGuestAgentTree } from '../../src/code-integrity.ts';
import { HostClockAdapter, type HostClockReading } from '../../src/host-clock.ts';
import { SupervisedAsyncProcessAdapter } from '../../src/index.ts';
import type { ProcessRunSpec } from '../../src/process-transport.ts';
import { bindReferenceProbe } from '../../src/reference-probe-binding.ts';
import {
  bindReferenceProbeExecution,
  type ReferenceProbeExecutionBindingInput,
  type ReferenceProbeExecutionBindingResult,
} from '../../src/reference-probe-execution-binding.ts';
import { observeReferenceProbeIntegrity, type ReferenceProbeIntegrityObservation } from '../../src/reference-probe-integrity-observation.ts';
import { planReferenceProbe, type ReferenceProbePlanResult } from '../../src/reference-probe-plan.ts';
import { REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT, expectedReferenceProbeAuthorizationV2, referenceProbeAuthorizationV2EnvelopeBytes, referenceProbeAuthorizationV2SigningBytes } from '../../src/reference-probe-authorization-v2.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../../src/testing/async-transports-for-tests.ts';
import type { OwnershipJournalEntry } from '../../src/async-process-supervisor.ts';
import { LIMITS } from '../fixtures/case-intake/candy-case.ts';
import { realStripInput } from '../fixtures/case-intake/real-oss-case.ts';
import { FakeAsyncPrimitive, VirtualWorld, type FakeProcBehaviour } from './async-fakes.ts';
import { syntheticRuntimeProfile } from './fixtures.ts';
import { CONTEXT } from './lima-fakes.ts';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
export const DRAFT_RUN_ID = 'real-strip-final-newline';
export const PROBE_RUN_ID = 'rp-ctl-plain-0001';
export const STAGING_ROOT = '/Users/op/.prc-private/staging';
export const TIMEOUTS = Object.freeze({ 'copy-in': 60_000, agent: 36_000 });
export const TRANSFER = Object.freeze({ lima: CONTEXT, stagingRoot: STAGING_ROOT, timeoutsMs: TIMEOUTS });
export const DRAFT_LIMITS = Object.freeze({ ...LIMITS, maxTrials: 48, maxVms: 48, runBudgetMs: 288000 });
export const PROBE_LIMITS = Object.freeze({ ...LIMITS, maxTrials: 1, maxVms: 1, runBudgetMs: 6000 });
export const SCOPE_INPUT = Object.freeze({ lima: CONTEXT, stagingRoot: STAGING_ROOT, timeoutsMs: TIMEOUTS, probeRunId: PROBE_RUN_ID, limits: Object.freeze({ trialWallMs: LIMITS.trialWallMs, graceMs: LIMITS.graceMs }) });
export const SYNTHETIC_RUNTIME_ARCHIVE = new TextEncoder().encode('synthetic runtime archive bytes (not the pinned Node.js archive)\n');
export const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

export function realIntake(): CaseIntake {
  const r = intakeCasePackage(realStripInput() as never);
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.errors));
  return (r as { intake: CaseIntake }).intake;
}
export const INTAKE = realIntake();

export function okPlan(runId = DRAFT_RUN_ID): Extract<ReferenceProbePlanResult, { ok: true }> {
  const r = planReferenceProbe({ runId, intake: INTAKE, runtimeProfile: syntheticRuntimeProfile(), draftLimits: DRAFT_LIMITS, probeLimits: PROBE_LIMITS,
    selection: [{ cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1 }] });
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.rules));
  return r as Extract<ReferenceProbePlanResult, { ok: true }>;
}

// The repository's real bytes, read once (read only).
const TREE = readGuestAgentTree(REPO);
assert.ok(TREE.ok, 'guest Agent tree readable');
export const GUEST_AGENT_FILES = (TREE as { files: readonly { name: string; bytes: Uint8Array }[] }).files;
// null: no archive bytes are supplied (NOT_OBSERVED).
export function observation(archive: Uint8Array | null = SYNTHETIC_RUNTIME_ARCHIVE): ReferenceProbeIntegrityObservation {
  const o = observeReferenceProbeIntegrity(REPO, archive ?? undefined);
  assert.ok(o.ok, o.ok ? '' : o.rule);
  return (o as { observation: ReferenceProbeIntegrityObservation }).observation;
}
export const OBSERVATION = observation();

export const R1 = INTAKE.references.R1;
export const SCENARIO_BYTES = INTAKE.scenarios.find((s) => s.scenarioId === 'ctl-plain')!.bytes;
// guestPath -> bytes of the R1 bundle's files, looked up by SHA-256 among the reference application and the 4.0.0 side.
export function bundleContents(): Map<string, Uint8Array> {
  const pool = new Map<string, Uint8Array>();
  for (const f of [...INTAKE.referenceApp.files, ...INTAKE.dependencies.after.files]) pool.set(sha256Hex(f.bytes), f.bytes);
  const out = new Map<string, Uint8Array>();
  for (const e of R1.bundle.entries) if (e.type === 'file') out.set(e.guestPath, pool.get(e.sha256!)!);
  return out;
}

export interface Fixture {
  readonly plan: ReturnType<typeof okPlan>;
  readonly probe: { readonly binding: unknown; readonly bindingDigest: string };
  readonly input: ReferenceProbeExecutionBindingInput;
  readonly execution: Extract<ReferenceProbeExecutionBindingResult, { ok: true }>;
}
export function executionInput(over: Partial<ReferenceProbeExecutionBindingInput> = {}, plan = okPlan()): ReferenceProbeExecutionBindingInput {
  const b = bindReferenceProbe({ plan: plan.plan, planDigest: plan.planDigest, integrityManifestDigest: OBSERVATION.integrityManifestDigest, guestAgentDigest: OBSERVATION.guestAgent.guestAgentDigest });
  assert.ok(b.ok, b.ok ? '' : JSON.stringify(b.rules));
  const bound = b as Extract<typeof b, { ok: true }>;
  return {
    plan: plan.plan, planDigest: plan.planDigest, probeBinding: bound.binding, probeBindingDigest: bound.bindingDigest, integrityManifestDigest: OBSERVATION.integrityManifestDigest,
    probeRunId: PROBE_RUN_ID, transfer: TRANSFER, bundle: R1.bundle, scenarioBytes: SCENARIO_BYTES, guestAgentFiles: GUEST_AGENT_FILES, ...over,
  };
}
export function fixture(over: Partial<ReferenceProbeExecutionBindingInput> = {}): Fixture {
  const plan = okPlan();
  const input = executionInput(over, plan);
  const execution = bindReferenceProbeExecution(input);
  assert.ok(execution.ok, execution.ok ? '' : JSON.stringify(execution.rules));
  return { plan, probe: { binding: input.probeBinding, bindingDigest: input.probeBindingDigest }, input, execution: execution as Extract<ReferenceProbeExecutionBindingResult, { ok: true }> };
}

export function material(over: Partial<{ contents: Map<string, Uint8Array>; scenarioBytes: Uint8Array; guestAgentFiles: readonly { name: string; bytes: Uint8Array }[]; runtimeArchive: Uint8Array }> = {}) {
  return { contents: bundleContents(), scenarioBytes: SCENARIO_BYTES, guestAgentFiles: GUEST_AGENT_FILES, runtimeArchive: SYNTHETIC_RUNTIME_ARCHIVE, ...over };
}

export class MemoryStagingWriter {
  readonly files = new Map<string, Uint8Array>();
  failAt: string | undefined;
  write(rel: string, bytes: Uint8Array): 'WRITTEN' | 'EXISTS' | 'FAILED' {
    if (this.failAt !== undefined && rel.endsWith(this.failAt)) return 'FAILED';
    if (this.files.has(rel)) return 'EXISTS';
    this.files.set(rel, new Uint8Array(bytes));
    return 'WRITTEN';
  }
}

// --- the fake guest: answers each transfer command as the guest Agent would, from the guest protocol itself ---------

export interface GuestAnswerOptions {
  // Replaces the behaviour of one command (by its step name, e.g. 'agent:prepare-unit', 'digest:main.ts').
  readonly override?: (name: string, spec: ProcessRunSpec, normal: FakeProcBehaviour) => FakeProcBehaviour | undefined;
  readonly facts?: Partial<agent.TrialFacts>;
}
export const TRIAL_FACTS: agent.TrialFacts = Object.freeze({
  bundleVerified: true, runtimeVerified: true, scenarioVerified: true, networkDenyVerified: true, started: true,
  exit: { kind: 'exited' as const, code: 0 },
  stdout: { kept: new TextEncoder().encode('{"output":"abc"}\n'), observedBytes: 17 }, stderr: { kept: new Uint8Array(), observedBytes: 0 },
  events: { cancelled: false, diskFull: false, egressAttempts: 0, oomKilled: false, outputLimitHit: false, pidsLimitHit: false, timedOut: false },
  engagement: { method: 'strace' as const, available: false, started: false, exitClean: false, trace: { kept: new Uint8Array(), observedBytes: 0 } },
  unitRemoved: true,
});

// The step name of a received spec, from the execution's own steps (exact argv match), or undefined.
export function stepNameOf(execution: Fixture['execution'], spec: ProcessRunSpec): string | undefined {
  const argv = [spec.file, ...spec.args].join('\u0000');
  return execution.transferSteps.find((s) => s.command.argv.join('\u0000') === argv)?.name;
}

export function guestAnswers(execution: Fixture['execution'], options: GuestAnswerOptions = {}) {
  const parsed = agent.parseReferenceProbeRequest(execution.request.bytes);
  assert.ok(parsed.ok, parsed.ok ? '' : JSON.stringify(parsed.rules));
  const req = (parsed as { request: agent.ReferenceProbeRequest }).request;
  const digest = (parsed as { digest: string }).digest;
  const bytesOf = new Map(GUEST_AGENT_FILES.map((f) => [f.name, f.bytes] as const));
  return (spec: ProcessRunSpec): FakeProcBehaviour | undefined => {
    const name = stepNameOf(execution, spec);
    if (name === undefined) return { exitAfterMs: 5, exit: { code: 97 }, stdout: '' };
    let normal: FakeProcBehaviour;
    if (name === 'copy-in' || name.startsWith('install:')) normal = { exitAfterMs: 5, exit: { code: 0 }, stdout: '' };
    else if (name.startsWith('digest:')) {
      const f = name.slice('digest:'.length);
      normal = { exitAfterMs: 5, exit: { code: 0 }, stdout: `${sha256Hex(bytesOf.get(f)!)}  /opt/phantom/agent/${f}\n` };
    } else if (name === 'provision-runtime') normal = { exitAfterMs: 5, exit: { code: 0 }, stdout: 'provision:ok\n' };
    else if (name === 'agent:cleanup-unit') normal = { exitAfterMs: 5, exit: { code: 0 }, stdout: agent.referenceProbeTrialResponse(req, digest, { ...TRIAL_FACTS, ...options.facts }) };
    else {
      const op = name.slice('agent:'.length) as agent.AgentOperation;
      normal = { exitAfterMs: 5, exit: { code: 0 }, stdout: agent.operationResponse(op, req.trialId, digest, true, []) };
    }
    return options.override?.(name, spec, normal) ?? normal;
  };
}

export const journal = () => ({ durable: true, entries: [] as OwnershipJournalEntry[], append(e: OwnershipJournalEntry) { this.entries.push(e); return true; } });
export const isTransfer = (spec: ProcessRunSpec) => spec.args[0] === 'copy' || spec.args[0] === 'shell';

export function world(transfer?: (spec: ProcessRunSpec) => FakeProcBehaviour | undefined) {
  const w = new VirtualWorld();
  const primitive = new FakeAsyncPrimitive(w);
  primitive.behaviour = (spec) => (isTransfer(spec) ? (transfer?.(spec) ?? { exitAfterMs: 5, exit: { code: 0 }, stdout: '' }) : undefined);
  const adapter = new SupervisedAsyncProcessAdapter(primitive, w);
  const transport = asyncRealTransportWithFakeAdapterForTests(adapter, CONTEXT);
  assert.equal(transport.attachOwnershipJournal(journal()), true);
  return { w, primitive, transport };
}

// --- authorization v2 test material --------------------------------------------------------------------------------

export interface TestKey { readonly keyId: string; readonly privateKey: KeyObject; readonly publicKeySpkiBase64: string }
export function testKey(keyId = 'human-maintainer-test-1'): TestKey {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { keyId, privateKey, publicKeySpkiBase64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
}
export const T0 = 1_800_000_000_000;
export function anchorOf(k: TestKey, over: Record<string, unknown> = {}) {
  return { keyId: k.keyId, publicKeySpkiBase64: k.publicKeySpkiBase64, validFromEpochMs: T0 - 60_000, validUntilEpochMs: T0 + 6 * 24 * 60 * 60 * 1000, operations: ['REFERENCE_PROBE_1TRIAL'], ...over };
}
export function payloadOf(f: Fixture, k: TestKey, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...expectedReferenceProbeAuthorizationV2(f.execution.record, f.execution.executionBindingDigest, OBSERVATION.headSha),
    format: REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT,
    decisionId: 'HD-0031',
    principal: { keyId: k.keyId, role: 'human_maintainer' },
    nonce: '0123456789abcdef0123456789abcdef',
    issuedAtEpochMs: T0 - 1000,
    notBeforeEpochMs: T0 - 1000,
    notAfterEpochMs: T0 + 60 * 60 * 1000,
    ...over,
  };
}
export function envelopeOf(k: TestKey, payload: Record<string, unknown>, over: Record<string, unknown> = {}): Record<string, unknown> {
  const signed = referenceProbeAuthorizationV2SigningBytes(payload);
  assert.ok(signed !== undefined);
  return { format: REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT, keyId: k.keyId, payload, signatureBase64: sign(null, signed!, k.privateKey).toString('base64'), ...over };
}
export function bytesOf(envelope: unknown): Uint8Array {
  const b = referenceProbeAuthorizationV2EnvelopeBytes(envelope);
  assert.ok(b !== undefined);
  return b!;
}
// An issued host clock reading at `epochMs` with an uncertainty of about `uncertaintyMs` (two samples of a fake source).
export function clockAt(epochMs: number, bracketMs = 0): HostClockReading {
  const s = [{ wallEpochMs: epochMs, monotonicNs: 10n ** 12n }, { wallEpochMs: epochMs + bracketMs, monotonicNs: 10n ** 12n + BigInt(bracketMs) * 1_000_000n }];
  const r = new HostClockAdapter({ sample: () => s.shift() }).read();
  assert.ok(r.ok);
  return (r as { reading: HostClockReading }).reading;
}
export const emptyLedger = (over: Record<string, unknown> = {}) => ({ consumedNonces: new Set<string>(), consumedAuthorizationDigests: new Set<string>(), consumedProbeRunIds: new Set<string>(), clockHighWaterEpochMs: T0 - 10_000, ...over });
