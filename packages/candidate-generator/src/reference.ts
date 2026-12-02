// The synthetic reference fixture: strict parse of reference.json, exact file inventory, per-file SHA-256, package
// artifact digests and the reference snapshot digest. The reference is static data. It is never executed, imported or
// evaluated (reference_fixture_execution is denied); the generator reads it as text.
import { canonicalDigest, sha256Hex } from './canonical-json.ts';
import { GeneratorError } from './errors.ts';
import type { TreeFile } from './fixture-io.ts';
import { DIGEST, EXPORT_NAME, ID, PACKAGE_NAME, PINNED_VERSION, Reader, SHA256_HEX, decodeUtf8, isRecord, parseJsonObject, pointer } from './schema.ts';

export const REFERENCE_FILE = 'reference.json';
export const REFERENCE_FORMAT = 'phantom-repro/synthetic-reference/v1';

export interface ReferenceFileEntry {
  readonly path: string; // relative to the package or consumer directory
  readonly sha256: string;
}

export interface ReferencePackage {
  readonly name: string;
  readonly version: string;
  readonly role: 'target_before' | 'target_after';
  readonly directory: string;
  readonly entry: string;
  readonly exports: readonly string[];
  readonly files: readonly ReferenceFileEntry[];
  // Stage 1 listing digest of the package files (phantom-repro/synthetic-package/v1). Source identity only.
  readonly fixturePackageDigest: string;
  // H-12: the TargetArtifactManifest digest (design.md §8.2), the identity the contract and ChangeSet pin.
  readonly artifactDigest: string;
}

export interface ReferenceConsumer {
  readonly name: string;
  readonly version: string;
  readonly directory: string;
  readonly entry: string;
  // H-12: the reference application's entry point. Invocation contract (H-11): node <runEntry> <scenario.json>,
  // observations on stdout as one stdout-json/v1 document. Static data: never executed here.
  readonly runEntry: string;
  readonly exports: readonly string[];
  readonly dependencies: readonly { readonly name: string; readonly version: string }[];
  readonly files: readonly ReferenceFileEntry[];
}

export interface ReferenceScenario {
  readonly scenarioId: string;
  readonly description: string;
  readonly inputDigest: string;
  readonly itemCount: number;
}

export interface ExpectedObservation {
  readonly scenarioId: string;
  readonly dependencyVersion: string;
  readonly values: Readonly<Record<string, boolean | number | string>>;
}

export interface ReferenceDefinition {
  readonly referenceId: string;
  readonly inputRef: string;
  readonly packages: readonly ReferencePackage[];
  readonly consumer: ReferenceConsumer;
  readonly scenarios: readonly ReferenceScenario[];
  readonly expectedObservations: readonly ExpectedObservation[];
}

export interface LoadedReference {
  readonly definition: ReferenceDefinition;
  readonly snapshotDigest: string;
  readonly files: readonly TreeFile[]; // every file of the reference directory, sorted by path
  readonly sourceFiles: readonly TreeFile[]; // package and consumer source files (not reference.json)
}

// Digest of one package: its name, version and file listing (paths relative to the package directory).
export function packageArtifactDigest(name: string, version: string, files: readonly ReferenceFileEntry[]): string {
  const listing = [...files].map((f) => ({ path: f.path, sha256: f.sha256 })).sort((a, b) => (a.path < b.path ? -1 : 1));
  return canonicalDigest({ format: 'phantom-repro/synthetic-package/v1', name, version, files: listing });
}

// Digest of the whole reference directory (every file including reference.json).
export const TARGET_ARTIFACT_MANIFEST_FORMAT = 'phantom-repro/target-artifact-manifest/v1';

function compareUtf8(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

// TargetArtifactManifest of a synthetic fixture package (design.md §8.2, Human Decisions H-09 / H-12). Entries are
// sorted by UTF-8 byte order; regular files carry SHA-256, size and executable (false: fixture files are never
// executable); parent directories are listed without content. The source identity names the fixture (no registry).
// The Runner computes the same manifest independently (runner-controller candidate-dependency-tree.ts); a test checks
// that both give the same digest.
export function targetArtifactManifest(referenceId: string, name: string, version: string, fixturePackageDigest: string,
  files: readonly { readonly path: string; readonly bytes: Uint8Array }[]): unknown {
  return manifestOf(name, version, { kind: 'synthetic_fixture', referenceId, fixturePackageDigest }, files);
}

function manifestOf(name: string, version: string, sourcePackageIntegrity: Readonly<Record<string, string>>,
  files: readonly { readonly path: string; readonly bytes: Uint8Array }[]): unknown {
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'));
  }
  const entries = [
    ...[...dirs].map((p) => ({ path: p, type: 'directory' })),
    ...files.map((f) => ({ path: f.path, type: 'file', sha256: sha256Hex(f.bytes), size: f.bytes.length, executable: false })),
  ].sort((a, b) => compareUtf8(a.path, b.path));
  return {
    formatVersion: TARGET_ARTIFACT_MANIFEST_FORMAT,
    packageName: name,
    packageVersion: version,
    sourcePackageIntegrity: { ...sourcePackageIntegrity },
    entries,
  };
}

// HD-0024 (OFFLINE_PUBLIC_CASE_CODE_ONLY): the offline public source identity of one dependency side, recomputed here
// independently of the Runner (runner-controller candidate-dependency-tree.ts); a cross-package test checks both agree.
// The repository and commit are what the caller declares; nothing is fetched or compared with a repository, so the
// only provenance state is DECLARED_NOT_VERIFIED_OFFLINE. Fixture files are never executable.
export const PUBLIC_PACKAGE_CONTENT_FORMAT = 'phantom-repro/public-package-content/v1';
export const PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE = 'DECLARED_NOT_VERIFIED_OFFLINE';

export function publicPackageContentDigest(name: string, version: string, files: readonly { readonly path: string; readonly bytes: Uint8Array }[]): string {
  const listing = files.map((f) => ({ path: f.path, sha256: sha256Hex(f.bytes), size: f.bytes.length, executable: false })).sort((a, b) => compareUtf8(a.path, b.path));
  return canonicalDigest({ format: PUBLIC_PACKAGE_CONTENT_FORMAT, name, version, files: listing });
}

export function publicTargetArtifactManifest(referenceId: string, name: string, version: string,
  provenance: { readonly repositoryUrl: string; readonly commit: string }, files: readonly { readonly path: string; readonly bytes: Uint8Array }[]): unknown {
  return manifestOf(name, version, {
    kind: 'public_repository', referenceId, repositoryUrl: provenance.repositoryUrl, commit: provenance.commit,
    packageContentDigest: publicPackageContentDigest(name, version, files), assurance: PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE,
  }, files);
}

export function referenceSnapshotDigest(referenceId: string, files: readonly TreeFile[]): string {
  const listing = files.map((f) => ({ path: f.path, sha256: sha256Hex(f.bytes) })).sort((a, b) => (a.path < b.path ? -1 : 1));
  return canonicalDigest({ format: 'phantom-repro/reference-snapshot/v1', referenceId, files: listing });
}

export function scenarioInputDigest(items: unknown): string {
  return canonicalDigest({ format: 'phantom-repro/scenario-input/v1', items });
}

const SEGMENT_PATH = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}(\/[A-Za-z0-9][A-Za-z0-9._@-]{0,127}){0,7}$/;

function fileEntries(r: Reader, value: unknown, at: string): ReferenceFileEntry[] {
  const list = r.array(value, at, 1, 32).map((item, i) => {
    const rec = r.record(item, pointer(at, i), ['path', 'sha256']);
    const p = r.string(rec.path, pointer(pointer(at, i), 'path'), SEGMENT_PATH);
    if (p.split('/').some((s) => s === '.' || s === '..')) r.fail(pointer(pointer(at, i), 'path'));
    return Object.freeze({ path: p, sha256: r.string(rec.sha256, pointer(pointer(at, i), 'sha256'), SHA256_HEX) });
  });
  if (new Set(list.map((f) => f.path)).size !== list.length) r.fail(at);
  return list;
}

function parseDefinition(text: string): ReferenceDefinition {
  const r = new Reader('reference_invalid');
  const root = r.record(parseJsonObject(text, 'reference_invalid', REFERENCE_FILE), '',
    ['referenceFormat', 'synthetic', 'notice', 'referenceId', 'inputRef', 'provenance', 'packages', 'consumer', 'bugScenario']);
  r.literal(root.referenceFormat, '/referenceFormat', REFERENCE_FORMAT);
  r.literal(root.synthetic, '/synthetic', true);
  r.stringList(root.notice, '/notice', 1, 16);
  const prov = r.record(root.provenance, '/provenance',
    ['authoredBy', 'authorization', 'basisCommit', 'date', 'method', 'isRealPackage', 'isReproducedProductionDefect', 'executed']);
  r.string(prov.authoredBy, '/provenance/authoredBy');
  r.string(prov.authorization, '/provenance/authorization');
  r.string(prov.basisCommit, '/provenance/basisCommit', /^[0-9a-f]{40}$/);
  r.string(prov.date, '/provenance/date', /^\d{4}-\d{2}-\d{2}$/);
  r.string(prov.method, '/provenance/method');
  // The fixture must say what it is not. These three are fixed values, not options.
  r.literal(prov.isRealPackage, '/provenance/isRealPackage', false);
  r.literal(prov.isReproducedProductionDefect, '/provenance/isReproducedProductionDefect', false);
  r.literal(prov.executed, '/provenance/executed', false);
  const packages = r.array(root.packages, '/packages', 2, 2).map((item, i) => {
    const at = pointer('/packages', i);
    const p = r.record(item, at, ['name', 'version', 'role', 'directory', 'entry', 'exports', 'files', 'fixturePackageDigest', 'artifactDigest']);
    const role = p.role === 'target_before' || p.role === 'target_after' ? p.role : r.fail(pointer(at, 'role'));
    return Object.freeze({
      name: r.string(p.name, pointer(at, 'name'), PACKAGE_NAME),
      version: r.string(p.version, pointer(at, 'version'), PINNED_VERSION),
      role,
      directory: r.string(p.directory, pointer(at, 'directory'), SEGMENT_PATH),
      entry: r.string(p.entry, pointer(at, 'entry'), SEGMENT_PATH),
      exports: r.stringList(p.exports, pointer(at, 'exports'), 1, 16, EXPORT_NAME),
      files: fileEntries(r, p.files, pointer(at, 'files')),
      fixturePackageDigest: r.string(p.fixturePackageDigest, pointer(at, 'fixturePackageDigest'), DIGEST),
      artifactDigest: r.string(p.artifactDigest, pointer(at, 'artifactDigest'), DIGEST),
    });
  });
  if (packages[0]!.role !== 'target_before' || packages[1]!.role !== 'target_after' || packages[0]!.name !== packages[1]!.name ||
    packages[0]!.version === packages[1]!.version) r.fail('/packages');
  const c = r.record(root.consumer, '/consumer', ['name', 'version', 'directory', 'entry', 'runEntry', 'exports', 'dependencies', 'files']);
  const consumer = Object.freeze({
    name: r.string(c.name, '/consumer/name', PACKAGE_NAME),
    version: r.string(c.version, '/consumer/version', PINNED_VERSION),
    directory: r.string(c.directory, '/consumer/directory', SEGMENT_PATH),
    entry: r.string(c.entry, '/consumer/entry', SEGMENT_PATH),
    runEntry: r.string(c.runEntry, '/consumer/runEntry', SEGMENT_PATH),
    exports: r.stringList(c.exports, '/consumer/exports', 1, 16, EXPORT_NAME),
    dependencies: r.array(c.dependencies, '/consumer/dependencies', 1, 8).map((d, i) => {
      const rec = r.record(d, pointer('/consumer/dependencies', i), ['name', 'version']);
      return Object.freeze({ name: r.string(rec.name, pointer(pointer('/consumer/dependencies', i), 'name'), PACKAGE_NAME),
        version: r.string(rec.version, pointer(pointer('/consumer/dependencies', i), 'version'), PINNED_VERSION) });
    }),
    files: fileEntries(r, c.files, '/consumer/files'),
  });
  const bug = r.record(root.bugScenario, '/bugScenario', ['summary', 'targetDependency', 'introducedIn', 'fixedIn', 'scenarios', 'expectedObservations', 'expectedObservationsBasis']);
  r.stringList(bug.summary, '/bugScenario/summary', 1, 16);
  r.string(bug.expectedObservationsBasis, '/bugScenario/expectedObservationsBasis', undefined, 1024);
  if (bug.targetDependency !== packages[0]!.name || bug.introducedIn !== packages[0]!.version || bug.fixedIn !== packages[1]!.version) r.fail('/bugScenario');
  const scenarios = r.array(bug.scenarios, '/bugScenario/scenarios', 1, 16).map((s, i) => {
    const at = pointer('/bugScenario/scenarios', i);
    const rec = r.record(s, at, ['scenarioId', 'description', 'inputDigest', 'itemCount']);
    return Object.freeze({
      scenarioId: r.string(rec.scenarioId, pointer(at, 'scenarioId'), ID),
      description: r.string(rec.description, pointer(at, 'description'), undefined, 1024),
      inputDigest: r.string(rec.inputDigest, pointer(at, 'inputDigest'), DIGEST),
      itemCount: r.safeInteger(rec.itemCount, pointer(at, 'itemCount'), 0, 256),
    });
  });
  if (new Set(scenarios.map((s) => s.scenarioId)).size !== scenarios.length) r.fail('/bugScenario/scenarios');
  const expectedObservations = r.array(bug.expectedObservations, '/bugScenario/expectedObservations', 1, 64).map((e, i) => {
    const at = pointer('/bugScenario/expectedObservations', i);
    const rec = r.record(e, at, ['scenarioId', 'dependencyVersion', 'values']);
    const values = isRecord(rec.values) && Object.keys(rec.values).length > 0 ? rec.values : r.fail(pointer(at, 'values'));
    for (const [k, v] of Object.entries(values)) {
      if (!ID.test(k) || !(typeof v === 'boolean' || typeof v === 'string' || (typeof v === 'number' && Number.isSafeInteger(v)))) r.fail(pointer(pointer(at, 'values'), k));
    }
    const scenarioId = r.string(rec.scenarioId, pointer(at, 'scenarioId'), ID);
    const dependencyVersion = r.string(rec.dependencyVersion, pointer(at, 'dependencyVersion'), PINNED_VERSION);
    if (!scenarios.some((s) => s.scenarioId === scenarioId) || !packages.some((p) => p.version === dependencyVersion)) r.fail(at);
    return Object.freeze({ scenarioId, dependencyVersion, values: Object.freeze({ ...(values as Record<string, boolean | number | string>) }) });
  });
  return Object.freeze({
    referenceId: r.string(root.referenceId, '/referenceId', ID),
    inputRef: r.string(root.inputRef, '/inputRef', ID),
    packages: Object.freeze(packages),
    consumer,
    scenarios: Object.freeze(scenarios),
    expectedObservations: Object.freeze(expectedObservations),
  });
}

// Validates a tree read by readInputTree. The tree must hold exactly reference.json and the listed files.
export function loadReference(tree: readonly TreeFile[]): LoadedReference {
  const byPath = new Map(tree.map((f) => [f.path, f] as const));
  const defFile = byPath.get(REFERENCE_FILE);
  if (defFile === undefined) throw new GeneratorError('reference_invalid', REFERENCE_FILE);
  const definition = parseDefinition(decodeUtf8(defFile.bytes, 'reference_invalid', REFERENCE_FILE));
  const listed = new Map<string, string>();
  const add = (directory: string, entries: readonly ReferenceFileEntry[]) => {
    for (const e of entries) {
      const full = `${directory}/${e.path}`;
      if (listed.has(full)) throw new GeneratorError('reference_invalid', full);
      listed.set(full, e.sha256);
    }
  };
  for (const p of definition.packages) {
    add(p.directory, p.files);
    if (!p.files.some((f) => f.path === p.entry)) throw new GeneratorError('reference_invalid', `${p.directory}/${p.entry}`);
    if (packageArtifactDigest(p.name, p.version, p.files) !== p.fixturePackageDigest) throw new GeneratorError('reference_digest_mismatch', `${p.directory}#fixturePackageDigest`);
  }
  add(definition.consumer.directory, definition.consumer.files);
  for (const e of [definition.consumer.entry, definition.consumer.runEntry, 'package.json'])
    if (!definition.consumer.files.some((f) => f.path === e)) throw new GeneratorError('reference_invalid', `${definition.consumer.directory}/${e}`);
  for (const dep of definition.consumer.dependencies)
    if (!definition.packages.some((p) => p.role === 'target_before' && p.name === dep.name && p.version === dep.version))
      throw new GeneratorError('reference_invalid', '/consumer/dependencies');
  const actual = [...byPath.keys()].filter((p) => p !== REFERENCE_FILE).sort();
  const expected = [...listed.keys()].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new GeneratorError('reference_inventory_mismatch', '.');
  for (const [p, sha] of listed) if (sha256Hex(byPath.get(p)!.bytes) !== sha) throw new GeneratorError('reference_digest_mismatch', p);
  // H-12: every package and the consumer carry a package.json that fixes the module format ("type": "module") and
  // repeats the declared name and version; the pin is the TargetArtifactManifest digest of the package files.
  const manifestOf = (directory: string, name: string, version: string) => {
    const file = byPath.get(`${directory}/package.json`);
    if (file === undefined) throw new GeneratorError('reference_invalid', `${directory}/package.json`);
    const pj = parseJsonObject(decodeUtf8(file.bytes, 'reference_invalid', directory), 'reference_invalid', `${directory}/package.json`);
    if (pj.type !== 'module' || pj.name !== name || pj.version !== version) throw new GeneratorError('reference_invalid', `${directory}/package.json`);
    return pj;
  };
  for (const p of definition.packages) {
    manifestOf(p.directory, p.name, p.version);
    const files = p.files.map((e) => ({ path: e.path, bytes: byPath.get(`${p.directory}/${e.path}`)!.bytes }));
    if (canonicalDigest(targetArtifactManifest(definition.referenceId, p.name, p.version, p.fixturePackageDigest, files)) !== p.artifactDigest)
      throw new GeneratorError('reference_digest_mismatch', `${p.directory}#artifactDigest`);
  }
  const consumerManifest = manifestOf(definition.consumer.directory, definition.consumer.name, definition.consumer.version);
  const deps = consumerManifest.dependencies;
  if (!isRecord(deps) || JSON.stringify(Object.keys(deps).sort()) !== JSON.stringify(definition.consumer.dependencies.map((d) => d.name).sort()) ||
    definition.consumer.dependencies.some((d) => deps[d.name] !== d.version)) throw new GeneratorError('reference_invalid', `${definition.consumer.directory}/package.json#dependencies`);
  const files = [...tree].sort((a, b) => (a.path < b.path ? -1 : 1));
  return Object.freeze({
    definition,
    snapshotDigest: referenceSnapshotDigest(definition.referenceId, files),
    files: Object.freeze(files),
    sourceFiles: Object.freeze(files.filter((f) => f.path !== REFERENCE_FILE)),
  });
}
