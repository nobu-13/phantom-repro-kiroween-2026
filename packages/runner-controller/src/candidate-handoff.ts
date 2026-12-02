// Stage 2A (G-08, G-15): handing a Stage 1 Candidate artifact to the Runner.
//   - Integrity (eim-v3): the Runner computes the Candidate Integrity Manifest from the repository. The generator code
//     digest comes from that manifest, never from the caller or the artifact; the generation request bytes and every
//     reference file must have the SHA-256 the manifest records (a substituted request or reference copy is refused).
//     An expected eim-v3 digest (later: from the signed CANDIDATE_RUN authorization) is enforced when given; an eim-v2
//     digest is version confusion.
//   - The Runner does not trust a stored admission record: it re-runs admission, which regenerates the Candidate in
//     memory and requires byte-identical digests. The admission record digest is returned for the authorization binding.
//   - Dependencies of both ChangeSet sides are built locally from the fixture (H-09); the contract and ChangeSet pins
//     must be their TargetArtifactManifest digests (H-12).
//   - The reference application (H-12) and the scenario files (H-11) are prepared for the reference-side bundle and the
//     trials; exclusion lists keep the reference out of phantom bundles and the Candidate out of reference bundles.
// The result never carries execution permission. Nothing is executed, imported or evaluated: the Candidate and the
// reference are read as bytes through the Candidate Generator public API.
import { createHash } from 'node:crypto';
import * as generator from '../../candidate-generator/src/index.ts';
import { computeCandidateIntegrityManifest, generationFileSha256, parseCandidateIntegrityDigest } from './candidate-integrity.ts';
import { buildDependencyTree, type DependencySourceFile, type TargetArtifactManifest } from './candidate-dependency-tree.ts';
import { buildScenarioFile, type ScenarioFile } from './candidate-invocation.ts';
import { referenceAppSnapshotDigest } from './candidate-runtime-bundle.ts';

const GENERATOR_FIXTURES = 'packages/candidate-generator/fixtures';

export interface HandoffInput {
  readonly repositoryRoot: string;
  readonly artifactDir: string;
  readonly referenceRoot: string;
  readonly requestBytes: Uint8Array;
  readonly expectedManifestDigest?: string;
  readonly expectedIntegrityManifestDigest?: string;
}

export interface HandedOffDependency {
  readonly side: 'before' | 'after';
  readonly name: string;
  readonly version: string;
  readonly manifest: TargetArtifactManifest;
  readonly targetArtifactDigest: string;
  readonly files: readonly DependencySourceFile[];
}

export interface HandedOffCandidate {
  readonly decision: 'ADMITTED';
  readonly executionPermission: 'NOT_GRANTED';
  readonly integrityManifestDigest: string;
  readonly generatorCodeDigest: string;
  readonly generationRequestDigest: string;
  readonly admissionRecordDigest: string;
  readonly manifestDigest: string;
  readonly candidateDigest: string;
  readonly candidateEntry: string;
  readonly referenceId: string;
  readonly referenceSnapshotDigest: string;
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly manifestFiles: readonly { readonly path: string; readonly sha256: string; readonly bytes: number }[];
  readonly dependencyNames: readonly string[];
  readonly dependencies: readonly HandedOffDependency[];
  readonly referenceApp: {
    readonly snapshotDigest: string;
    readonly entry: string;
    readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
    readonly dependencyNames: readonly string[];
  };
  readonly referenceExclusions: readonly string[];
  readonly candidateExclusions: readonly string[];
  readonly scenarioFiles: readonly ScenarioFile[];
  readonly reproContract: unknown;
  readonly changeSet: unknown;
}

export type HandoffResult = { readonly ok: true; readonly value: HandedOffCandidate } | { readonly ok: false; readonly rules: readonly string[] };

const refuse = (rules: readonly string[]): HandoffResult => Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });
const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export function handOffCandidate(input: HandoffInput): HandoffResult {
  if (input.expectedIntegrityManifestDigest !== undefined) {
    const v = parseCandidateIntegrityDigest(input.expectedIntegrityManifestDigest);
    if (!v.ok) return refuse([v.rule]);
  }
  const integrity = computeCandidateIntegrityManifest(input.repositoryRoot);
  if (!integrity.ok) return refuse([`integrity:${integrity.rule}`]);
  if (input.expectedIntegrityManifestDigest !== undefined && input.expectedIntegrityManifestDigest !== integrity.digest) return refuse(['integrity_manifest_not_authorized']);
  const v3 = integrity.manifest;
  const code = v3.generatorCodeDigest;

  const policy = generator.loadStaticPolicyFromFixtures();
  if (!policy.ok) return refuse(policy.failures.map((f) => `generator:${f.code}`));
  const reference = generator.loadReferenceFromDirectory(input.referenceRoot, policy.value);
  if (!reference.ok) return refuse(reference.failures.map((f) => `reference:${f.code}`));
  const ref = reference.value;
  const def = ref.definition;
  // Inputs must be the audited fixture bytes.
  const rules: string[] = [];
  for (const f of ref.files)
    if (generationFileSha256(v3, `${GENERATOR_FIXTURES}/reference/${def.referenceId}/${f.path}`) !== sha256Hex(f.bytes)) rules.push(`reference_not_audited:${f.path}`);
  const requestSha = sha256Hex(input.requestBytes);
  if (!v3.generationFiles.some((f) => f.path.startsWith(`${GENERATOR_FIXTURES}/requests/`) && f.sha256 === requestSha)) rules.push('generation_request_not_audited');
  if (rules.length > 0) return refuse(rules);

  const prepared = generator.prepare(input.requestBytes, ref, policy.value);
  if (!prepared.ok) return refuse(prepared.failures.map((f) => `request:${f.code}`));
  const loaded = generator.readArtifact(input.artifactDir, policy.value);
  if (!loaded.ok) return refuse(loaded.failures.map((f) => `artifact:${f.code}`));
  const manifest = loaded.value.artifact.manifest;
  if (manifest.provenance.generator.codeDigest !== code) rules.push('generator_code_digest_mismatch');
  if (input.expectedManifestDigest !== undefined && input.expectedManifestDigest !== loaded.value.artifact.manifestDigest) rules.push('manifest_digest_not_authorized');
  const record = generator.admit(prepared.value, loaded.value, generator.createDeterministicGenerator(), code);
  if (record.decision !== 'ADMITTED') rules.push(...record.failures.map((f) => `admission:${f.code}`), 'candidate_not_admitted');
  if (record.executionPermission !== 'NOT_GRANTED') rules.push('admission_record_invalid');
  if (rules.length > 0) return refuse(rules);

  // Dependency trees of both ChangeSet sides, from the fixture packages only (H-09).
  const dependencies: HandedOffDependency[] = [];
  for (const pkg of def.packages) {
    const files: DependencySourceFile[] = pkg.files.map((f) => ({ path: f.path, bytes: ref.files.find((x) => x.path === `${pkg.directory}/${f.path}`)!.bytes, executable: false }));
    const tree = buildDependencyTree({
      packageName: pkg.name, packageVersion: pkg.version,
      source: { kind: 'synthetic_fixture', referenceId: def.referenceId, fixturePackageDigest: pkg.fixturePackageDigest },
      files,
    });
    if (!tree.ok) return refuse(tree.rules.map((r) => `dependency:${pkg.version}:${r}`));
    if (tree.targetArtifactDigest !== pkg.artifactDigest) return refuse([`dependency:${pkg.version}:generator_runner_manifest_disagree`]);
    dependencies.push(Object.freeze({ side: pkg.role === 'target_before' ? 'before' as const : 'after' as const, name: pkg.name, version: pkg.version,
      manifest: tree.manifest, targetArtifactDigest: tree.targetArtifactDigest, files: Object.freeze(files) }));
  }
  const before = dependencies.find((x) => x.side === 'before')!;
  const after = dependencies.find((x) => x.side === 'after')!;
  const req = prepared.value.request;
  const pins = req.reproContract.targetDependencies as readonly { artifactDigest?: unknown }[];
  if (pins[0]?.artifactDigest !== before.targetArtifactDigest) rules.push('contract_pin_not_target_artifact_digest');
  if (req.changeSet.beforeArtifactDigest !== before.targetArtifactDigest) rules.push('change_set_before_not_target_artifact_digest');
  if (req.changeSet.afterArtifactDigest !== after.targetArtifactDigest) rules.push('change_set_after_not_target_artifact_digest');
  // Reference application (H-12): the consumer directory, paths relative to it.
  const consumerDir = `${def.consumer.directory}/`;
  const appFiles = ref.files.filter((f) => f.path.startsWith(consumerDir)).map((f) => Object.freeze({ path: f.path.slice(consumerDir.length), bytes: f.bytes }));
  const appSnapshot = referenceAppSnapshotDigest(def.referenceId, appFiles);
  if (appSnapshot === undefined) rules.push('reference_app_snapshot_not_computable');
  // Scenario files (H-11), bound to the reference bug scenario digests.
  const scenarioFiles: ScenarioFile[] = [];
  for (const s of req.scenarioInputs) {
    const expected = def.scenarios.find((x) => x.scenarioId === s.scenarioId);
    const built = expected === undefined ? undefined : buildScenarioFile(s.scenarioId, s.items, expected.inputDigest);
    if (built === undefined || !built.ok) rules.push(`scenario:${s.scenarioId}`);
    else scenarioFiles.push(built.file);
  }
  if (rules.length > 0 || appSnapshot === undefined) return refuse(rules);
  const packageDirs = def.packages.map((p) => `${p.directory}/`);
  const definitionSha = ref.files.filter((f) => f.path === generator.REFERENCE_FILE).map((f) => sha256Hex(f.bytes));
  const referenceExclusions = ref.files.filter((f) => !packageDirs.some((d) => f.path.startsWith(d))).map((f) => sha256Hex(f.bytes));
  const art = loaded.value.artifact;
  const candidateExclusions = [...art.files.map((f) => sha256Hex(f.bytes)), ...definitionSha];
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      decision: 'ADMITTED' as const,
      executionPermission: 'NOT_GRANTED' as const,
      integrityManifestDigest: integrity.digest,
      generatorCodeDigest: code,
      generationRequestDigest: prepared.value.requestDigest,
      admissionRecordDigest: generator.canonicalDigest(record),
      manifestDigest: art.manifestDigest,
      candidateDigest: art.candidateDigest,
      candidateEntry: manifest.entrypoint,
      referenceId: def.referenceId,
      referenceSnapshotDigest: ref.snapshotDigest,
      files: art.files,
      manifestFiles: manifest.files.map((f) => Object.freeze({ path: f.path, sha256: f.sha256, bytes: f.bytes })),
      dependencyNames: manifest.dependencies.map((x) => x.name),
      dependencies: Object.freeze(dependencies),
      referenceApp: Object.freeze({ snapshotDigest: appSnapshot, entry: def.consumer.runEntry, files: Object.freeze(appFiles), dependencyNames: def.consumer.dependencies.map((d) => d.name) }),
      referenceExclusions: Object.freeze(referenceExclusions),
      candidateExclusions: Object.freeze(candidateExclusions),
      scenarioFiles: Object.freeze(scenarioFiles),
      reproContract: req.reproContract,
      changeSet: req.changeSet,
    }),
  });
}
