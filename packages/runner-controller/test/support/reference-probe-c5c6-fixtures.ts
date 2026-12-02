// HD-0031 WP-C C5 + C6 test support (non-executing). One synthetic Reference Probe run context: a fresh private
// registry root and a fresh staging root under the OS tmpdir (mkdtempSync(path.join(os.tmpdir(), ...)), removed after the
// test), test Ed25519 keys, issued host clock readings from a fake source, a FAKE process adapter on a virtual clock that
// answers the Lima operations through the existing fake and the 19 transfer commands from the guest protocol, and the
// fake configuration writer and host checks. Nothing starts a program, nothing is written outside the two tmp roots,
// no network is used. The runtime archive bytes are synthetic: a run here is SYNTHETIC_TEST_PIN, never a production run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { SupervisedAsyncProcessAdapter } from '../../src/index.ts';
import type { ProcessRunSpec } from '../../src/process-transport.ts';
import { referenceProbeAuthorizationV2EnvelopeBytes } from '../../src/reference-probe-authorization-v2.ts';
import { bindReferenceProbeExecution, type ReferenceProbeExecutionBindingResult } from '../../src/reference-probe-execution-binding.ts';
import { STAGING_ROOT_TEST_DIR_PREFIX } from '../../src/reference-probe-staging-writer.ts';
import { PRIVATE_ROOT_TEST_DIR_PREFIX } from '../../src/private-ledger-store.ts';
import { PrivateRunRegistry } from '../../src/run-registry.ts';
import type { ReferenceProbeRunRequest } from '../../src/reference-probe-orchestrator.ts';
import type { ReferenceProbeTestContext } from '../../src/testing/reference-probe-orchestrator-for-tests.ts';
import { FakeAsyncPrimitive, VirtualWorld, type FakeProcBehaviour } from './async-fakes.ts';
import { policyWith, syntheticRuntimeProfile } from './fixtures.ts';
import { CONTEXT, FakeConfigWriter, PASSING_HOST_CHECKS } from './lima-fakes.ts';
import { FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './p1bd-fixtures.ts';
import {
  GUEST_AGENT_FILES, INTAKE, OBSERVATION, PROBE_RUN_ID, REPO, SYNTHETIC_RUNTIME_ARCHIVE, T0, TIMEOUTS, anchorOf, bundleContents, clockAt, executionInput, guestAnswers, isTransfer, okPlan,
  payloadOf, envelopeOf, sha256Hex, testKey, SCENARIO_BYTES, type Fixture, type GuestAnswerOptions, type TestKey,
} from './reference-probe-c3c4-fixtures.ts';

export const RUNTIME = verifiedSyntheticRuntime(syntheticRuntimeProfile());
// The Runner Policy of the probe run: the synthetic policy with the probe's per-trial memory (H-02: 512 MiB).
export const PROBE_POLICY = policyWith((p) => { p.resources.memoryMaxMiB = 512; });

function freshDir(t: TestContext, prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  fs.chmodSync(dir, 0o700);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export interface ProbeRunHarness {
  readonly request: ReferenceProbeRunRequest;
  readonly context: ReferenceProbeTestContext;
  readonly world: VirtualWorld;
  readonly primitive: FakeAsyncPrimitive;
  readonly fixture: Fixture;
  readonly key: TestKey;
  readonly registryRoot: string;
  readonly stagingRoot: string;
  readonly registries: PrivateRunRegistry[];
  readonly checkpoints: string[];
  envelope(over?: Record<string, unknown>, probeRunId?: string): Uint8Array;
}

export interface HarnessOptions {
  readonly probeRunId?: string;
  readonly answers?: GuestAnswerOptions;
  readonly crashAt?: string;
  readonly registryRoot?: string;
  readonly stagingRoot?: string;
  readonly initializeClock?: boolean;
}

let clockStep = 0;
export function nextReading(): unknown {
  clockStep += 1;
  return clockAt(T0 + clockStep);
}

export function harness(t: TestContext, o: HarnessOptions = {}): ProbeRunHarness {
  const probeRunId = o.probeRunId ?? PROBE_RUN_ID;
  const registryRoot = o.registryRoot ?? freshDir(t, PRIVATE_ROOT_TEST_DIR_PREFIX);
  const stagingRoot = o.stagingRoot ?? freshDir(t, STAGING_ROOT_TEST_DIR_PREFIX);
  if (o.initializeClock !== false && o.registryRoot === undefined) {
    const r = PrivateRunRegistry.open({ root: registryRoot, repositoryRoot: REPO });
    assert.ok(r.initializeClock(clockAt(T0 - 5000)).ok);
    r.close();
  }
  const plan = okPlan();
  const input = executionInput({ probeRunId, transfer: { lima: CONTEXT, stagingRoot: path.join(stagingRoot, probeRunId), timeoutsMs: TIMEOUTS } }, plan);
  const execution = bindReferenceProbeExecution(input) as Extract<ReferenceProbeExecutionBindingResult, { ok: true }>;
  assert.ok(execution.ok);
  const fixture: Fixture = { plan, probe: { binding: input.probeBinding, bindingDigest: input.probeBindingDigest }, input, execution };
  const key = testKey();
  const world = new VirtualWorld();
  const primitive = new FakeAsyncPrimitive(world);
  const answers = guestAnswers(execution, o.answers);
  primitive.behaviour = (spec: ProcessRunSpec): FakeProcBehaviour | undefined => (isTransfer(spec) ? answers(spec) : undefined);
  const adapter = new SupervisedAsyncProcessAdapter(primitive, world);
  const registries: PrivateRunRegistry[] = [];
  const checkpoints: string[] = [];
  const context: ReferenceProbeTestContext = {
    anchors: [anchorOf(key)],
    syntheticRuntimeArchiveSha256: sha256Hex(SYNTHETIC_RUNTIME_ARCHIVE),
    syntheticRuntimePin: RUNTIME.pin,
    openRegistry: (x) => { const r = PrivateRunRegistry.open(x); registries.push(r); return r; },
    readClock: nextReading,
    monotonicClock: new FakeClock(0, 3),
    cancellation: new FakeCancellation() as never,
    timer: world,
    adapter,
    configWriter: new FakeConfigWriter(),
    hostChecks: PASSING_HOST_CHECKS,
    checkpoint: (p) => { checkpoints.push(p); if (p === o.crashAt) throw new Error(`simulated_crash:${p}`); },
  };
  const envelope = (over: Record<string, unknown> = {}) => referenceProbeAuthorizationV2EnvelopeBytes(envelopeOf(key, payloadOf(fixture, key, over)))!;
  const request: ReferenceProbeRunRequest = {
    envelopeBytes: envelope(),
    executionInput: input,
    runnerPolicy: PROBE_POLICY,
    runtimeProfile: RUNTIME.runtimeProfile,
    reproContract: INTAKE.reproContract,
    runtimeVerification: RUNTIME.verification,
    repositoryRoot: REPO,
    privateDataRoot: registryRoot,
    stagingRoot,
    runtimeArchive: SYNTHETIC_RUNTIME_ARCHIVE,
    material: { contents: bundleContents(), scenarioBytes: SCENARIO_BYTES, guestAgentFiles: GUEST_AGENT_FILES },
    limaContext: CONTEXT,
    configDir: '/Users/op/.prc-private/configs',
    imagePath: '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img',
  };
  return { request, context, world, primitive, fixture, key, registryRoot, stagingRoot, registries, checkpoints, envelope };
}

// The operator's removal of a staging residue (a run directory left by a crash) inside this harness's staging test root.
export function removeStagingResidueForTests(h: ProbeRunHarness, runId: string): void {
  const dir = path.join(h.stagingRoot, runId);
  assert.ok(h.stagingRoot.startsWith(path.join(fs.realpathSync(os.tmpdir()), STAGING_ROOT_TEST_DIR_PREFIX)) && path.dirname(dir) === h.stagingRoot, dir);
  fs.rmSync(dir, { recursive: true });
}

// Replaces this harness's staging run directory by a link to a fresh empty directory under the OS tmpdir (simulates a
// substituted staging path): the writer's cleanup then cannot confirm the removal and follows no link.
export function replaceStagingRunDirWithLinkForTests(t: TestContext, h: ProbeRunHarness, runId: string): string {
  const dir = path.join(h.stagingRoot, runId);
  assert.ok(path.dirname(dir) === h.stagingRoot && h.stagingRoot.startsWith(path.join(fs.realpathSync(os.tmpdir()), STAGING_ROOT_TEST_DIR_PREFIX)), dir);
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-staging-outside-')));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.rmSync(dir, { recursive: true });
  fs.symlinkSync(outside, dir);
  return outside;
}

export { OBSERVATION, PROBE_RUN_ID, REPO, T0 };
