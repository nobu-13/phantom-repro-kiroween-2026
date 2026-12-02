// Shared Stage 2A Candidate fixtures for the non-executing executor / Agent / engagement tests: a generated Candidate
// handed off from a fresh OS temporary directory (hardening-fixtures tempDir), its four cell bundles, a 24-trial plan and
// the synthetic RunRecord binding. Nothing is executed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CELLS, type Cell } from '@phantom-repro/verifier-core';
import * as gen from '../../../candidate-generator/src/index.ts';
import { handOffCandidate, type HandedOffCandidate } from '../../src/candidate-handoff.ts';
import { computeCandidateIntegrityManifest } from '../../src/candidate-integrity.ts';
import type { TransferContext } from '../../src/candidate-lima-transfer.ts';
import { planCandidateRun, type AuthorizedLimits, type CandidateRunPlan } from '../../src/candidate-run-orchestrator.ts';
import type { RunRecordBinding } from '../../src/candidate-run-record.ts';
import { buildPhantomBundle, buildReferenceBundle, type PhantomBundle, type ReferenceBundle } from '../../src/candidate-runtime-bundle.ts';
import { syntheticRuntimeProfile } from './fixtures.ts';
import { tempDir } from './hardening-fixtures.ts';
import { CONTEXT } from './lima-fakes.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = path.resolve(here, '../../../..');
export const referenceRoot = path.join(gen.FIXTURES_ROOT, 'reference/candy-counter-synthetic');
export const requestBytes = new Uint8Array(fs.readFileSync(path.join(gen.FIXTURES_ROOT, 'requests/candy-counter-phantom.request.json')));
const unwrap = <T>(o: gen.Outcome<T>): T => { if (!o.ok) assert.fail(JSON.stringify(o.failures)); return o.value; };
const policy = unwrap(gen.loadStaticPolicyFromFixtures());
const reference = unwrap(gen.loadReferenceFromDirectory(referenceRoot, policy));
const prepared = unwrap(gen.prepare(requestBytes, reference, policy));
const V3 = computeCandidateIntegrityManifest(repositoryRoot);
assert.ok(V3.ok, JSON.stringify(V3));
const CODE = V3.ok ? V3.manifest.generatorCodeDigest : '';

export const RUN_ID = 'candidate-run-synthetic';
export const LIMITS: AuthorizedLimits = { trialWallMs: 5000, graceMs: 1000, stdoutBytes: 65536, stderrBytes: 65536, memoryMiB: 512, pids: 128, diskMiB: 64, cpuPercent: 100, maxVms: 24, maxTrials: 24, runBudgetMs: 144000 };

export function handedOff(t: TestContext): HandedOffCandidate {
  const dir = tempDir(t, 'phantom-rc-candidate-');
  unwrap(gen.writeArtifact(unwrap(gen.generate(prepared, gen.createDeterministicGenerator(), CODE)), dir));
  const r = handOffCandidate({ repositoryRoot, artifactDir: dir, referenceRoot, requestBytes });
  if (!r.ok) assert.fail(JSON.stringify(r.rules));
  return r.value;
}

export type Bundles = Record<Cell, { bundle: PhantomBundle | ReferenceBundle; bundleDigest: string }>;
export function bundles(h: HandedOffCandidate): Bundles {
  const out = {} as Bundles;
  for (const cell of CELLS) {
    const d = h.dependencies.find((x) => x.side === (cell === 'R1' || cell === 'P1' ? 'after' : 'before'))!;
    const expected = { name: d.name, version: d.version, targetArtifactDigest: d.targetArtifactDigest };
    const r = cell === 'P0' || cell === 'P1'
      ? buildPhantomBundle({ cell, candidate: { manifestDigest: h.manifestDigest, candidateDigest: h.candidateDigest, files: h.files, manifestFiles: h.manifestFiles, dependencyNames: h.dependencyNames },
        dependency: { manifest: d.manifest, files: d.files }, expected, referenceExclusions: h.referenceExclusions })
      : buildReferenceBundle({ cell, referenceApp: h.referenceApp, dependency: { manifest: d.manifest, files: d.files }, expected, candidateExclusions: h.candidateExclusions }, h.referenceId);
    if (!r.ok) assert.fail(`${cell}: ${JSON.stringify(r.rules)}`);
    out[cell] = { bundle: r.bundle, bundleDigest: r.bundleDigest };
  }
  return out;
}

export function plan(t: TestContext, limits = LIMITS): { h: HandedOffCandidate; b: Bundles; p: CandidateRunPlan; planDigest: string } {
  const h = handedOff(t);
  const b = bundles(h);
  const r = planCandidateRun({ runId: RUN_ID, handoff: h, bundles: b, limits });
  if (!r.ok) assert.fail(JSON.stringify(r.rules));
  return { h, b, p: r.plan, planDigest: r.planDigest };
}

// The transfer context of the B2 backend test context (lima-fakes.ts CONTEXT), so that copy-in / agent commands and the
// backend's create / start / delete name the same CLI, LIMA_HOME and VM names.
export const TX: TransferContext = { lima: CONTEXT, stagingRoot: '/private/tmp/prc-501-stage', timeoutsMs: { 'copy-in': 60000, agent: 120000 } };

export function recordBinding(h: HandedOffCandidate, b: Bundles): RunRecordBinding {
  const cs = h.changeSet as Record<string, any>;
  const contract = h.reproContract as Record<string, any>;
  return {
    reproContract: contract,
    changeSet: { afterArtifactDigest: cs.afterArtifactDigest, beforeVersion: cs.beforeVersion, afterVersion: cs.afterVersion, targetDependency: cs.targetDependency },
    contractDigest: contract.digest, changeSetDigest: cs.digest, runtimeProfileDigest: String(syntheticRuntimeProfile().digest),
    producerId: 'synthetic-runner-integration-test', evidenceClass: 'synthetic',
    cellBindings: {
      R0: { bundleDigest: b.R0.bundleDigest, referenceSnapshotDigest: h.referenceApp.snapshotDigest }, R1: { bundleDigest: b.R1.bundleDigest, referenceSnapshotDigest: h.referenceApp.snapshotDigest },
      P0: { bundleDigest: b.P0.bundleDigest, candidateDigest: h.candidateDigest }, P1: { bundleDigest: b.P1.bundleDigest, candidateDigest: h.candidateDigest },
    },
  };
}
