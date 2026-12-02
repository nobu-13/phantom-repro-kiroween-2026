// End-to-end Stage 1 pipeline. Every step returns an Outcome: input problems become Failures with a code, a location
// and a hint; only programming errors throw.
//
//   loadStaticPolicyFromFixtures   pinned policy bytes from fixtures/config
//   loadReferenceFromDirectory     reference tree (fixtures or a test temporary copy), inventory and digests
//   prepare                        request contract, Task A validation, cross-checks, spec + reference reads
//   generate                       generator.generate(spec) -> assembleCandidateArtifact (in memory)
//   writeArtifact / readArtifact   test temporary directory only
//   admit                          five properties, ADMITTED / REJECTED, executionPermission NOT_GRANTED
//
// Nothing here executes, imports or evaluates a Candidate or the reference, starts a process or opens the network.
import { admitCandidate, type AdmissionRecord } from './admission.ts';
import { artifactTree, assembleCandidateArtifact, parseArtifactTree, type CandidateArtifact } from './artifact.ts';
import { failure, failed, guard, type Outcome } from './errors.ts';
import { readFixtureFile, readInputTree, writeTree } from './fixture-io.ts';
import type { CandidateGenerator } from './generator.ts';
import { prepareGeneration, type PreparedGeneration } from './input.ts';
import { loadReference, type LoadedReference } from './reference.ts';
import { STATIC_POLICY_FILE, loadStaticPolicy, type StaticPolicy } from './static-policy.ts';

export function loadStaticPolicyFromFixtures(): Outcome<StaticPolicy> {
  return guard(() => loadStaticPolicy(readFixtureFile(STATIC_POLICY_FILE)));
}

export function loadReferenceFromDirectory(root: string, policy: StaticPolicy): Outcome<LoadedReference> {
  return guard(() => loadReference(readInputTree(root, policy)));
}

export function prepare(requestBytes: Uint8Array, reference: LoadedReference, policy: StaticPolicy): Outcome<PreparedGeneration> {
  return guard(() => prepareGeneration(requestBytes, reference, policy));
}

export function generate(prepared: PreparedGeneration, generator: CandidateGenerator, generatorCodeDigest: string): Outcome<CandidateArtifact> {
  const id = generator.identity;
  const req = prepared.request.generator;
  if (req.generatorId !== id.generatorId || req.generatorVersion !== id.generatorVersion) return failed([failure('unsupported_generator', '/generator')]);
  if (!id.caseShapes.includes(req.caseShape)) return failed([failure('unsupported_case_shape', '/generator/caseShape')]);
  if (id.kind !== 'deterministic_template') return failed([failure('unsupported_generator_kind', '/generator')]);
  return guard(() => assembleCandidateArtifact(prepared, generator.generate(prepared.spec), id, generatorCodeDigest));
}

export function writeArtifact(artifact: CandidateArtifact, outDir: string): Outcome<void> {
  return guard(() => writeTree(outDir, artifactTree(artifact)));
}

export interface LoadedArtifact {
  readonly artifact: CandidateArtifact;
  readonly recorded: { readonly manifestDigest: string; readonly candidateDigest: string };
}

export function readArtifact(dir: string, policy: StaticPolicy): Outcome<LoadedArtifact> {
  return guard(() => parseArtifactTree(readInputTree(dir, policy, { ...policy.inputTrees, maxFiles: policy.candidateFiles.maxFiles + 3 })));
}

export function admit(prepared: PreparedGeneration, loaded: LoadedArtifact | CandidateArtifact, generator: CandidateGenerator, generatorCodeDigest: string): AdmissionRecord {
  const artifact = 'artifact' in loaded ? loaded.artifact : loaded;
  const recorded = 'recorded' in loaded ? loaded.recorded : undefined;
  return admitCandidate({ prepared, artifact, ...(recorded === undefined ? {} : { recorded }), generator, generatorCodeDigest });
}
