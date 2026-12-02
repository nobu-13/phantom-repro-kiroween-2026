// Candidate admission: a closed data decision (ADMITTED / REJECTED) over five separately reported properties.
//
//   artifactIntegrity          files = manifest = Task A Candidate = identity digests          (Stage 1 can establish)
//   generationReproducibility  regenerating from the same validated input is byte-identical    (Stage 1 can establish)
//   structuralIndependence     static: origins, imports, dependency inventory, literals,       (Stage 1 can establish)
//                              no reference copy at file / literal-token / normalized-token level
//   runtimeIndependence        NOT_PROVEN: needs an authorized isolated Runner execution
//   behavioralEquivalence      NOT_PROVEN: needs measured RunRecords evaluated by the Verifier
//
// ADMITTED means only that the first three hold. It is never a permission to execute: executionPermission is always
// NOT_GRANTED (candidate_admission_as_execution_permission is denied). The admission record is not evidence of any
// run and is not shareable.
import { prettyCanonicalJson } from './canonical-json.ts';
import { assembleCandidateArtifact, verifyArtifactIntegrity, type CandidateArtifact } from './artifact.ts';
import { failure, GeneratorError, type Failure } from './errors.ts';
import type { CandidateGenerator } from './generator.ts';
import type { PreparedGeneration } from './input.ts';
import { assessSimilarity, type SimilarityReport } from './similarity.ts';
import { analyseCandidateFiles } from './static-analysis.ts';

export type PropertyStatus = 'ESTABLISHED' | 'FAILED' | 'NOT_ASSESSED' | 'NOT_PROVEN';

export interface PropertyResult {
  readonly status: PropertyStatus;
  readonly basis: string;
}

export interface AdmissionRecord {
  readonly admissionFormat: 'phantom-repro/candidate-admission/v1';
  readonly synthetic: true;
  readonly candidateId: string;
  readonly manifestDigest: string;
  readonly candidateDigest: string;
  readonly decision: 'ADMITTED' | 'REJECTED';
  readonly executionPermission: 'NOT_GRANTED';
  readonly properties: {
    readonly artifactIntegrity: PropertyResult;
    readonly generationReproducibility: PropertyResult;
    readonly structuralIndependence: PropertyResult;
    readonly runtimeIndependence: PropertyResult;
    readonly behavioralEquivalence: PropertyResult;
  };
  readonly failures: readonly Failure[];
  readonly staticEvidence: {
    readonly imports: readonly { readonly file: string; readonly line: number; readonly specifier: string; readonly kind: string }[];
    readonly packages: readonly string[];
    readonly builtins: readonly string[];
    readonly similarity: SimilarityReport | null;
  };
  readonly limitations: readonly string[];
  readonly nextHumanGate: 'RUNNER_INTEGRATION_AUTHORIZATION';
}

const RUNTIME_NOT_PROVEN = 'Requires an authorized execution in an isolated Runner that materializes only manifest files and pinned dependencies. Not performed in Stage 1.';
const BEHAVIOUR_NOT_PROVEN = 'Requires measured R0/R1/P0/P1 RunRecords evaluated by the Task A Verifier. No execution and no measurement exist in Stage 1.';

export interface AdmissionInput {
  readonly prepared: PreparedGeneration;
  readonly artifact: CandidateArtifact;
  readonly recorded?: { readonly manifestDigest: string; readonly candidateDigest: string };
  readonly generator: CandidateGenerator;
  readonly generatorCodeDigest: string;
}

function expectedProvenanceFailures(input: AdmissionInput): Failure[] {
  const { prepared, artifact, generator, generatorCodeDigest } = input;
  const p = artifact.manifest.provenance;
  const out: Failure[] = [];
  const check = (cond: boolean, at: string) => { if (!cond) out.push(failure('provenance_mismatch', at)); };
  check(p.generator.generatorId === generator.identity.generatorId && p.generator.generatorVersion === generator.identity.generatorVersion &&
    p.generator.kind === generator.identity.kind, '/provenance/generator');
  check(p.generator.codeDigest === generatorCodeDigest, '/provenance/generator/codeDigest');
  check(p.staticPolicySha256 === prepared.policy.sha256, '/provenance/staticPolicySha256');
  check(p.requestDigest === prepared.requestDigest && p.requestId === prepared.request.requestId, '/provenance/requestDigest');
  check(p.reproContractDigest === prepared.reproContractDigest, '/provenance/reproContractDigest');
  check(p.projectRequestDigest === prepared.projectRequestDigest, '/provenance/projectRequestDigest');
  check(p.changeSetDigest === prepared.changeSetDigest, '/provenance/changeSetDigest');
  check(p.referenceId === prepared.reference.definition.referenceId && p.referenceSnapshotDigest === prepared.reference.snapshotDigest, '/provenance/referenceSnapshotDigest');
  check(p.specDigest === prepared.specDigest, '/provenance/specDigest');
  check(prettyCanonicalJson(p.referenceReads) === prettyCanonicalJson(prepared.referenceReads), '/provenance/referenceReads');
  return out;
}

function contractFixtureFailures(input: AdmissionInput, expected: CandidateArtifact | null): Failure[] {
  const out: Failure[] = [];
  for (const entry of input.artifact.manifest.files) {
    if (entry.origin !== 'contract_fixture') continue;
    const want = expected?.manifest.files.find((f) => f.path === entry.path && f.origin === 'contract_fixture');
    if (want === undefined || want.sha256 !== entry.sha256) out.push(failure('contract_fixture_mismatch', entry.path));
  }
  return out;
}

export function admitCandidate(input: AdmissionInput): AdmissionRecord {
  const { prepared, artifact } = input;
  const failures: Failure[] = [];
  // 1. Artifact integrity.
  const integrity = verifyArtifactIntegrity(artifact, input.recorded);
  failures.push(...integrity);
  const integrityOk = integrity.length === 0;
  // 2. Reproducibility: deterministic generators only; regenerate in memory and compare the manifest digest.
  let regenerated: CandidateArtifact | null = null;
  let reproducibility: PropertyResult;
  if (input.generator.identity.kind !== 'deterministic_template') {
    failures.push(failure('unsupported_generator_kind', '/provenance/generator/kind'));
    reproducibility = { status: 'NOT_ASSESSED', basis: 'Non-deterministic generator kinds cannot establish reproducibility in Stage 1.' };
  } else {
    try {
      regenerated = assembleCandidateArtifact(prepared, input.generator.generate(prepared.spec), input.generator.identity, input.generatorCodeDigest);
    } catch (error) {
      if (!(error instanceof GeneratorError)) throw error;
      failures.push(error.failure);
    }
    const same = regenerated !== null && regenerated.manifestDigest === artifact.manifestDigest && regenerated.candidateDigest === artifact.candidateDigest;
    if (!same) failures.push(failure('generation_not_reproducible', '/manifestDigest'));
    reproducibility = same
      ? { status: 'ESTABLISHED', basis: 'Regenerated in memory from the same validated input, generator identity and code digest: identical manifest and Candidate digests.' }
      : { status: 'FAILED', basis: 'Regeneration from the same validated input differs from the artifact.' };
  }
  // 3. Provenance binding and structural independence (static).
  failures.push(...expectedProvenanceFailures(input));
  const declared = new Map(artifact.manifest.dependencies.map((d) => [d.name, d.version] as const));
  const depsMatchSpec = artifact.manifest.dependencies.length === 1 && artifact.manifest.dependencies[0]!.name === prepared.spec.dependency.name &&
    artifact.manifest.dependencies[0]!.version === prepared.spec.dependency.version && artifact.manifest.dependencies[0]!.artifactDigest === prepared.spec.dependency.artifactDigest;
  if (!depsMatchSpec) failures.push(failure('undeclared_dependency', '/dependencies'));
  const analysis = analyseCandidateFiles(artifact.files, prepared.policy, declared);
  failures.push(...analysis.failures);
  const builtinsMatch = JSON.stringify(analysis.builtins.filter((b) => !artifact.manifest.builtinModules.includes(b))) === '[]';
  if (!builtinsMatch) failures.push(failure('forbidden_import', '/builtinModules'));
  const generatedPaths = new Set(artifact.manifest.files.filter((f) => f.origin === 'generated').map((f) => f.path));
  let similarity: SimilarityReport | null = null;
  try {
    similarity = assessSimilarity(artifact.files, generatedPaths, prepared.reference.files, prepared.policy);
    failures.push(...similarity.failures);
  } catch (error) {
    if (!(error instanceof GeneratorError)) throw error;
    failures.push(error.failure);
  }
  failures.push(...contractFixtureFailures(input, regenerated));
  const structuralCodes = new Set(['reference_file_copy', 'reference_token_copy', 'reference_structure_copy', 'contract_fixture_mismatch', 'origin_not_allowed',
    'forbidden_import', 'undeclared_dependency', 'unused_declared_dependency', 'unresolved_relative_import', 'forbidden_construct', 'absolute_or_escaping_path',
    'protected_path_reference', 'reference_path_reference', 'unsupported_syntax', 'unsupported_file_type', 'dependency_manifest_invalid', 'provenance_mismatch',
    'unsafe_path', 'file_too_large', 'tree_too_large', 'reference_invalid']);
  const structuralFailed = failures.some((f) => structuralCodes.has(f.code));
  const structural: PropertyResult = !integrityOk
    ? { status: 'NOT_ASSESSED', basis: 'Artifact integrity failed; the files are not the ones the manifest describes.' }
    : structuralFailed
      ? { status: 'FAILED', basis: 'At least one static independence check failed (see failures).' }
      : { status: 'ESTABLISHED', basis: 'Static only: every file is generated or a bound contract fixture; imports are the allowed built-ins, the pinned dependency and own files; no reference file, literal-token run or normalized-token run at or above the policy windows; no reference, protected or escaping path.' };
  const decision = integrityOk && reproducibility.status === 'ESTABLISHED' && structural.status === 'ESTABLISHED' && failures.length === 0 ? 'ADMITTED' : 'REJECTED';
  return Object.freeze({
    admissionFormat: 'phantom-repro/candidate-admission/v1',
    synthetic: true,
    candidateId: artifact.manifest.candidateId,
    manifestDigest: artifact.manifestDigest,
    candidateDigest: artifact.candidateDigest,
    decision,
    executionPermission: 'NOT_GRANTED',
    properties: Object.freeze({
      artifactIntegrity: integrityOk
        ? { status: 'ESTABLISHED' as const, basis: 'Every file matches its manifest SHA-256 and size; the Task A Candidate validates and lists the same files; identity digests match.' }
        : { status: 'FAILED' as const, basis: 'See failures.' },
      generationReproducibility: reproducibility,
      structuralIndependence: structural,
      runtimeIndependence: { status: 'NOT_PROVEN' as const, basis: RUNTIME_NOT_PROVEN },
      behavioralEquivalence: { status: 'NOT_PROVEN' as const, basis: BEHAVIOUR_NOT_PROVEN },
    }),
    failures: Object.freeze(failures),
    staticEvidence: Object.freeze({ imports: analysis.imports, packages: analysis.packages, builtins: analysis.builtins, similarity }),
    limitations: Object.freeze([
      'Admission is a data decision. executionPermission is NOT_GRANTED; running the Candidate needs a separate Human authorization of Runner integration.',
      'Synthetic Stage 1 record: not measured, not REAL_OS verified, not shareable.',
    ]),
    nextHumanGate: 'RUNNER_INTEGRATION_AUTHORIZATION',
  });
}
