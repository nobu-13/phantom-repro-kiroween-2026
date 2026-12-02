// Stage 1 Candidate Generator public surface (CORE_GENERATOR_CODE_ONLY). Deterministic, code only: no model, network,
// process, Runner, Lima or VM. Generated Candidates and the reference fixture are data and are never executed,
// imported or evaluated. Admission is a data decision, never permission to execute.
export { FAILURE_HINTS, GeneratorError, type Failure, type FailureCode, type Outcome } from './errors.ts';
export { canonicalDigest, canonicalJson, prettyCanonicalJson, sha256Hex, sourceTreeDigest } from './canonical-json.ts';
export { STATIC_POLICY_FILE, STATIC_POLICY_SHA256, loadStaticPolicy, type StaticPolicy } from './static-policy.ts';
export { FIXTURES_ROOT, acceptInputRoot, acceptOutputDirectory, readInputTree, writeTree, type TreeFile } from './fixture-io.ts';
export { REFERENCE_FILE, TARGET_ARTIFACT_MANIFEST_FORMAT, loadReference, packageArtifactDigest, referenceSnapshotDigest, scenarioInputDigest, targetArtifactManifest, type LoadedReference } from './reference.ts';
export {
  CASE_SHAPE_FEED_SEQUENCE,
  PROBES,
  REQUEST_FORMAT,
  SUPPORTED_ENGAGEMENT_METHODS,
  SUPPORTED_EXTRACTORS,
  parseGenerationRequest,
  prepareGeneration,
  type GenerationRequest,
  type GenerationSpec,
  type PreparedGeneration,
  type ReferenceRead,
} from './input.ts';
export type { CandidateGenerator, FileOrigin, FileTrace, GeneratedFile, GeneratedSourceSet, GeneratorIdentity, GeneratorKind } from './generator.ts';
export { DETERMINISTIC_GENERATOR_ID, DETERMINISTIC_GENERATOR_VERSION, createDeterministicGenerator } from './deterministic-generator.ts';
export { tokenize, literalStream, structuralStream, type Token } from './lexer.ts';
export { analyseCandidateFiles, type StaticAnalysis } from './static-analysis.ts';
export { assessSimilarity, longestCommonRun, type SimilarityReport } from './similarity.ts';
export {
  ARTIFACT_LIMITATIONS,
  CANDIDATE_FILE,
  FILES_DIR,
  IDENTITY_FILE,
  MANIFEST_FILE,
  artifactTree,
  assembleCandidateArtifact,
  manifestDigestOf,
  parseArtifactTree,
  verifyArtifactIntegrity,
  type CandidateArtifact,
  type CandidateManifest,
} from './artifact.ts';
export { admitCandidate, type AdmissionRecord, type PropertyStatus } from './admission.ts';
export { admit, generate, loadReferenceFromDirectory, loadStaticPolicyFromFixtures, prepare, readArtifact, writeArtifact, type LoadedArtifact } from './pipeline.ts';
// HD-0023 T2: the Phantom Engine (Case Intake -> relation -> P0 -> P1 = P0 + ChangeSet). Deterministic, no model.
export { RELATION_FORMAT, extractRelation, relationDigest, type ExtractedRelation, type RelationRead, type ResultField } from './relation.ts';
export {
  ENGINE_LIMITS,
  ENGINE_PROFILE,
  PHANTOM_ENGINE_ID,
  PHANTOM_ENGINE_VERSION,
  PHANTOM_ENTRYPOINT,
  PHANTOM_MANIFEST_FORMAT,
  PHANTOM_PAIR_FORMAT,
  applyChangeSetToP0,
  generatePhantomPair,
  referenceAppSnapshot,
  verifyPhantomCandidate,
  verifyPhantomPair,
  type EngineDependency,
  type EngineFile,
  type PhantomCandidate,
  type PhantomEngineCase,
  type PhantomEngineInput,
  type PhantomManifest,
  type PhantomPair,
} from './phantom-engine.ts';
export { isPinnedStaticPolicy } from './static-policy.ts';
// HD-0025: Case Package v3 (authored harness) and the dependency-pure-function/v1 shape. Deterministic, no model.
export { PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE, PUBLIC_PACKAGE_CONTENT_FORMAT, publicPackageContentDigest, publicTargetArtifactManifest } from './reference.ts';
export { CASE_SHAPE_PURE_FUNCTION, PURE_FUNCTION_LIMITS, PURE_FUNCTION_PROBES, checkPureFunctionBinding, type PureFunctionBinding, type PureFunctionGenerationSpec } from './input.ts';
export { PURE_FUNCTION_RELATION_FORMAT, extractPureFunctionRelation, pureFunctionRelationDigest, type ExtractedPureFunctionRelation, type PureFunctionRelationInput } from './relation-pure-function.ts';
export { PURE_FUNCTION_EXIT_CODES, PURE_FUNCTION_GENERATOR_ID, PURE_FUNCTION_GENERATOR_VERSION, generatePureFunction } from './pure-function-generator.ts';
export { generatePurePhantomPair } from './phantom-engine.ts';
