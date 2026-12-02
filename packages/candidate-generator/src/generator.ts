// The generator interface. A generator turns a GenerationSpec into a GeneratedSourceSet and does nothing else: it
// does not read files, write files, validate, compute the manifest or decide admission. Those contracts
// (artifact.ts, static-analysis.ts, similarity.ts, admission.ts) take a GeneratedSourceSet and do not depend on how it
// was produced, so a later model-assisted generator can produce the same type without changing them.
//
// Stage 1 provides only the deterministic template generator (deterministic-generator.ts). It has no model, network,
// process or Runner access. A model-assisted generator would need its own authorization (generator_model_or_api_connectivity
// is denied) and, being non-deterministic, cannot pass the Stage 1 reproducibility requirement of admission.
import type { GenerationSpec } from './input.ts';

export type FileOrigin = 'generated' | 'contract_fixture';

export interface FileTrace {
  readonly ruleId: string; // generator rule that produced the file
  readonly specItems: readonly string[]; // GenerationSpec fields the rule used
  readonly contractRefs: readonly string[]; // contract items the file serves (scenario:<id>, observable:<id>, dependency:<name>)
}

export interface GeneratedFile {
  readonly path: string;
  readonly text: string; // UTF-8 text, LF line endings
  readonly origin: FileOrigin;
  readonly trace: FileTrace;
}

export interface GeneratedSourceSet {
  readonly files: readonly GeneratedFile[];
  readonly entrypoint: string;
  readonly transformationRecord: readonly string[];
  readonly remainingConstraints: readonly string[];
}

export type GeneratorKind = 'deterministic_template' | 'model_assisted';

export interface GeneratorIdentity {
  readonly generatorId: string;
  readonly generatorVersion: string;
  readonly kind: GeneratorKind;
  readonly caseShapes: readonly string[];
}

export interface CandidateGenerator {
  readonly identity: GeneratorIdentity;
  generate(spec: GenerationSpec): GeneratedSourceSet;
}
