// HD-0025 T5-B3 test support: Case Package v3 (authored harness + public dependency sides with classified attachments).
//   - buildV3Case(...) assembles a v3 Case Package from given dependency bytes and a harness;
//   - syntheticV3Input() is the public-format test case (公開形式を模したテスト): a made-up dependency "trim-final-cr",
//     URLs under .invalid, made-up commit ids. A pass on it shows the code path only, not a verification against a
//     real public repository;
//   - the real strip-final-newline case is built from the copied bytes in real-oss/strip-final-newline (see its README).
// The harness is authored for these tests (authoredBy "agent": written by Kiro under the human's HD-0025 instruction).
// For the real strip-final-newline case it was reviewed and accepted by the human under HD-0026-a, limited to that case
// and its four fixed scenarios (REAL_HARNESS_NOTICE); the synthetic case keeps HARNESS_NOTICE. A review is not an
// execution permission. The harness is never presented as code of the public repository. Nothing here is executed,
// imported or evaluated; every helper returns fresh copies.
import { computeArtifactDigest } from '@phantom-repro/verifier-core';
import { CASE_PART_PREFIXES, REAL_OSS_CASE_PACKAGE_FORMAT, type CaseFileInput } from '../../../src/case-intake.ts';
import { PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE, buildDependencyTree, publicPackageContentDigest } from '../../../src/candidate-dependency-tree.ts';
import { scenarioInputDigestOf } from '../../../src/candidate-invocation.ts';
import { candyInput, sha256Hex, utf8, type CaseInput, type Json } from './candy-case.ts';

export const SYNTHETIC_V3_LABEL = '公開形式を模したテスト' as const;
export const PURE_FUNCTION_SHAPE = 'dependency-pure-function/v1' as const;
export const OBSERVABLE_ID = 'obs-output' as const;

export interface SideSource {
  readonly version: string;
  readonly url: string;
  readonly commit: string;
  readonly files: Readonly<Record<string, Uint8Array>>; // runtime: package.json and .js / .mjs
  readonly attachments: Readonly<Record<string, Uint8Array>>; // licence, readme, .d.ts
  readonly license: { readonly spdx: string; readonly file: string };
}

export interface ScenarioSpec {
  readonly scenarioId: string;
  readonly input: string;
  readonly control: boolean;
}

// The four scenarios of the T5-B3 instruction (the R0 / R1 values are predictions from static reading, never measured).
export const STRIP_SCENARIOS: readonly ScenarioSpec[] = Object.freeze([
  { scenarioId: 'bug-cr', input: 'abc\r', control: false },
  { scenarioId: 'ctl-lf', input: 'abc\n', control: true },
  { scenarioId: 'ctl-crlf', input: 'abc\r\n', control: true },
  { scenarioId: 'ctl-plain', input: 'abc', control: true },
]);

export const HARNESS_NOTICE = 'Authored harness for PHANTOM REPRO tests (written by Kiro under the human HD-0025 instruction, pending human review). Not code of the public repository of the dependency and not covered by its licence.';
// HD-0026-a: the human review of the real-case harness (author unchanged: agent).
export const REAL_HARNESS_NOTICE = 'Authored harness for PHANTOM REPRO tests (written by Kiro under the human HD-0025 instruction). Reviewed and accepted by the human under HD-0026-a for the strip-final-newline 3.0.0 -> 4.0.0 case and its four fixed scenarios only; not an execution permission. Not code of the public repository of the dependency and not covered by its licence.';

// HD-0026 WP-A: the contract revision of the real case (the synthetic case keeps the base contract).
export interface ContractRevision {
  readonly entry: 'bug_reproduction' | 'change_comparison';
  readonly contractVersion: string;
  readonly addedLimitations: readonly string[];
}
export const REAL_CONTRACT_REVISION: ContractRevision = Object.freeze({
  entry: 'change_comparison',
  contractVersion: '1.1.0',
  addedLimitations: Object.freeze([
    'The difference between the two versions is a change of behaviour between versions (a major release). It is not established that either version is a bug; the scenario id bug-cr is kept as an identifier only.',
  ]),
});

// The harness: package.json, a driver module (the dependency-pure-function/v1 shape) and a run entry. Plain text.
export function harnessFiles(caseId: string, depName: string, beforeVersion: string): Record<string, Uint8Array> {
  const pkg = { name: `${caseId}-harness`, version: '1.0.0', type: 'module', private: true,
    description: 'AUTHORED HARNESS for PHANTOM REPRO tests. Not part of the dependency repository. Never executed in this repository.', dependencies: { [depName]: beforeVersion } };
  return {
    'package.json': utf8(`${JSON.stringify(pkg, null, 2)}\n`),
    'call-target.js': utf8([
      '// AUTHORED HARNESS (PHANTOM REPRO, HD-0025). Calls the target dependency once with the scenario input.',
      `import targetFunction from ${JSON.stringify(depName)};`,
      '',
      'export function callTarget(items) {',
      '  return { output: targetFunction(items[0].input) };',
      '}',
      '',
    ].join('\n')),
    'run-harness.js': utf8([
      '// AUTHORED HARNESS (PHANTOM REPRO, HD-0025). Invocation: node run-harness.js <scenario.json>.',
      '// Data in this repository: never executed, imported or evaluated here.',
      "import { readFileSync } from 'node:fs';",
      "import { callTarget } from './call-target.js';",
      '',
      'const [, , scenarioFile, ...extra] = process.argv;',
      'if (scenarioFile === undefined || extra.length > 0) {',
      '  process.exitCode = 64;',
      '} else {',
      "  const items = JSON.parse(readFileSync(scenarioFile, 'utf8'));",
      '  const result = callTarget(items);',
      `  process.stdout.write(JSON.stringify({ '${OBSERVABLE_ID}': result.output }) + '\\n');`,
      '}',
      '',
    ].join('\n')),
  };
}

export function seal(artifact: Json): Json {
  const { digest: _old, ...rest } = artifact;
  const r = computeArtifactDigest(rest);
  if (!r.ok) throw new Error('fixture_not_digestible');
  return { ...rest, digest: r.value };
}

const listing = (files: Readonly<Record<string, Uint8Array>>) => Object.entries(files).map(([path, b]) => ({ path, sha256: sha256Hex(b), size: b.length }));
const allFiles = (s: SideSource) => Object.entries({ ...s.files, ...s.attachments }).map(([path, bytes]) => ({ path, bytes, executable: false }));

export interface V3CaseSpec {
  readonly caseId: string;
  readonly referenceId: string;
  readonly depName: string;
  readonly before: SideSource;
  readonly after: SideSource;
  readonly harness: Readonly<Record<string, Uint8Array>>;
  readonly scenarios: readonly ScenarioSpec[];
  readonly harnessNotice?: string;
  readonly contractRevision?: ContractRevision;
}

// Pins the ChangeSet sides and the contract to the public TargetArtifactManifest digests of the side bytes (the
// Runner rules), and recomputes each side's content digest from its listed bytes.
export function resealV3(c: CaseInput): void {
  const m = c.manifest;
  const target = (side: 'before' | 'after') => {
    const d = m.dependencies[side];
    const prefix = side === 'before' ? CASE_PART_PREFIXES.before : CASE_PART_PREFIXES.after;
    const files = [...d.files, ...d.attachments].map((f: Json) => ({ path: f.path as string, bytes: c.files.find((x) => x.path === `${prefix}${f.path}`)!.bytes, executable: false }));
    d.packageContentDigest = publicPackageContentDigest(d.name, d.version, files);
    const tree = buildDependencyTree({
      packageName: d.name, packageVersion: d.version,
      source: { kind: 'public_repository', referenceId: m.application.referenceId, repositoryUrl: d.provenance.repository.url, commit: d.provenance.repository.commit, packageContentDigest: d.packageContentDigest, assurance: PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE },
      files,
    });
    if (!tree.ok) throw new Error(`v3_fixture_tree_invalid ${tree.rules.join(',')}`);
    return tree.targetArtifactDigest;
  };
  const before = target('before');
  const after = target('after');
  m.changeSet = seal({ ...m.changeSet, beforeArtifactDigest: before, afterArtifactDigest: after });
  const k = m.reproContract;
  k.targetDependencies[0].artifactDigest = before;
  m.reproContract = seal(k);
}

export function buildV3Case(spec: V3CaseSpec): CaseInput {
  const candy = candyInput().manifest;
  const side = (s: SideSource) => ({
    name: spec.depName, version: s.version,
    provenance: { kind: 'public_repository', repository: { url: s.url, commit: s.commit } },
    license: { ...s.license },
    packageContentDigest: publicPackageContentDigest(spec.depName, s.version, allFiles(s)),
    files: listing(s.files),
    attachments: listing(s.attachments),
  });
  const revision = spec.contractRevision;
  const contract: Json = {
    ...structuredClone(candy.reproContract),
    contractId: `contract-${spec.caseId}`,
    contractVersion: revision?.contractVersion ?? '1.0.0',
    scenarios: spec.scenarios.map((s) => ({ scenarioId: s.scenarioId, trials: { R0: 3, R1: 3, P0: 3, P1: 3 } })),
    observables: [{
      observableId: OBSERVABLE_ID, observableType: 'categorical', required: true, isExceptionMessage: false,
      correspondence: { relation: 'EXACT' }, delta: { policy: 'EXACT_CHANGE' }, domain: { kind: 'string' }, extractorId: 'stdout-json/v1', disclosure: 'safe',
    }],
    controls: spec.scenarios.filter((s) => s.control).map((s) => ({ controlId: `control-${s.scenarioId}`, kind: 'neutral', scenarioId: s.scenarioId, evaluationPairs: ['BEFORE', 'AFTER'] })),
    engagementObservations: [{ engagementId: `engagement-${spec.depName}`, required: true, methodId: 'node-external-file-access-trace/v1' }],
    targetDependencies: [{ name: spec.depName, version: spec.before.version, artifactDigest: `sha256:${'0'.repeat(64)}` }],
    limitations: ['Contract of a PHANTOM REPRO offline case. Not measured. The scenario values are predictions from static reading of the dependency source.', ...(revision?.addedLimitations ?? [])],
    approvalRef: `approval-${spec.caseId}`,
  };
  if (revision !== undefined) contract.mode = { ...contract.mode, entry: revision.entry };
  const changeSet: Json = {
    ...structuredClone(candy.changeSet),
    changeSetId: `changeset-${spec.caseId}-${spec.after.version}`,
    targetDependency: { name: spec.depName },
    beforeVersion: spec.before.version, afterVersion: spec.after.version,
    applicationScope: [`node_modules/${spec.depName}`],
  };
  const manifest: Json = {
    format: REAL_OSS_CASE_PACKAGE_FORMAT,
    caseId: spec.caseId,
    profile: 'node-local-process/v1',
    caseShape: PURE_FUNCTION_SHAPE,
    application: {
      referenceId: spec.referenceId,
      provenance: { kind: 'authored_harness', authoredBy: 'agent', notice: spec.harnessNotice ?? HARNESS_NOTICE },
      license: { spdx: 'Apache-2.0' },
      runEntry: 'run-harness.js',
      files: listing(spec.harness),
    },
    dependencies: { before: side(spec.before), after: side(spec.after) },
    scenarios: spec.scenarios.map((s) => {
      const items = [{ input: s.input }];
      return { scenarioId: s.scenarioId, inputDigest: scenarioInputDigestOf(items), items };
    }),
    reproContract: contract,
    changeSet,
  };
  const files: CaseFileInput[] = [
    ...Object.entries(spec.harness).map(([p, b]) => ({ path: `${CASE_PART_PREFIXES.application}${p}`, bytes: new Uint8Array(b) })),
    ...Object.entries({ ...spec.before.files, ...spec.before.attachments }).map(([p, b]) => ({ path: `${CASE_PART_PREFIXES.before}${p}`, bytes: new Uint8Array(b) })),
    ...Object.entries({ ...spec.after.files, ...spec.after.attachments }).map(([p, b]) => ({ path: `${CASE_PART_PREFIXES.after}${p}`, bytes: new Uint8Array(b) })),
  ];
  const c: CaseInput = { manifest, files };
  resealV3(c);
  return c;
}

// --- the synthetic public-format case (公開形式を模したテスト) -----------------------------------------------------
const SYN_DEP = 'trim-final-cr';
const SYN_URL = 'https://git.example.invalid/phantom-fixtures/trim-final-cr';
const synPkg = (version: string, exportsValue: unknown) => utf8(`${JSON.stringify({ name: SYN_DEP, version, description: 'Synthetic test dependency (public format).', license: 'MIT', type: 'module', exports: exportsValue, scripts: { test: 'node test.js' }, devDependencies: { tester: '^1.0.0' } }, null, '\t')}\n`);
const SYN_LICENSE = utf8('MIT License\n\nCopyright (c) Synthetic Test Author\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software.\n');
export function syntheticSides(): { before: SideSource; after: SideSource } {
  return {
    before: {
      version: '1.0.0', url: SYN_URL, commit: 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00', license: { spdx: 'MIT', file: 'license' },
      files: {
        'package.json': synPkg('1.0.0', './index.js'),
        'index.js': utf8("export default function trimFinalCr(input) {\n\tif (input.endsWith('\\r')) {\n\t\treturn input.slice(0, -1);\n\t}\n\treturn input;\n}\n"),
      },
      attachments: { license: SYN_LICENSE, 'readme.md': utf8('# trim-final-cr\n\n> Synthetic test dependency. Don\'t use it.\n') },
    },
    after: {
      version: '2.0.0', url: SYN_URL, commit: 'c0ffee11c0ffee11c0ffee11c0ffee11c0ffee11', license: { spdx: 'MIT', file: 'license' },
      files: {
        'package.json': synPkg('2.0.0', { types: './index.d.ts', default: './index.js' }),
        'index.js': utf8("export default function trimFinalCr(input) {\n\treturn input;\n}\n"),
      },
      attachments: { license: SYN_LICENSE, 'readme.md': utf8('# trim-final-cr\n\n> Synthetic test dependency, version 2. Don\'t use it.\n'), 'index.d.ts': utf8('export default function trimFinalCr(input: string): string;\n') },
    },
  };
}

export function syntheticV3Input(): CaseInput {
  const sides = syntheticSides();
  return buildV3Case({
    caseId: 'trim-final-cr-public-format', referenceId: 'trim-final-cr-harness', depName: SYN_DEP,
    before: sides.before, after: sides.after, harness: harnessFiles('trim-final-cr', SYN_DEP, sides.before.version), scenarios: STRIP_SCENARIOS,
  });
}

// --- the real strip-final-newline case (HD-0025, T5-B4 evidence input) ---------------------------------------------
// Bytes copied without change from the T5-B2-audited input (9 files; SHA-256, Git blob id and the bytes of the fixed
// commits checked). They are public MIT-licensed source files held here as data: never executed, imported or evaluated.
// The provenance stays DECLARED_NOT_VERIFIED_OFFLINE; the local Git object match is recorded in evidence.json only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REAL_STRIP = Object.freeze({
  caseId: 'strip-final-newline-cr',
  referenceId: 'strip-final-newline-harness',
  depName: 'strip-final-newline',
  url: 'https://github.com/sindresorhus/strip-final-newline',
  before: { version: '3.0.0', commit: '5383387eec921ba4e201879dd03d278c2a43c2f1', files: ['package.json', 'index.js'], attachments: ['license', 'readme.md'] },
  after: { version: '4.0.0', commit: 'a20b4f27fdbc96d7418a723269905340e3605276', files: ['package.json', 'index.js'], attachments: ['index.d.ts', 'license', 'readme.md'] },
});
export const REAL_STRIP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'real-oss', 'strip-final-newline');

// Storage name of a copied file. A TypeScript declaration file is stored as "<name>.data" so that no tool treats the
// third-party text as a source module of this repository (typecheck, test import boundary); its bytes are unchanged.
export const storageName = (logical: string) => (logical.endsWith('.ts') ? `${logical}.data` : logical);
const readSide = (side: 'before' | 'after', names: readonly string[]) =>
  Object.fromEntries(names.map((n) => [n, new Uint8Array(fs.readFileSync(path.join(REAL_STRIP_DIR, side, storageName(n))))]));

export function realStripSides(): { before: SideSource; after: SideSource } {
  const side = (s: 'before' | 'after'): SideSource => ({
    version: REAL_STRIP[s].version, url: REAL_STRIP.url, commit: REAL_STRIP[s].commit, license: { spdx: 'MIT', file: 'license' },
    files: readSide(s, REAL_STRIP[s].files), attachments: readSide(s, REAL_STRIP[s].attachments),
  });
  return { before: side('before'), after: side('after') };
}

export function realStripHarness(): Record<string, Uint8Array> {
  return harnessFiles(REAL_STRIP.caseId, REAL_STRIP.depName, REAL_STRIP.before.version);
}

export function realStripInput(): CaseInput {
  const sides = realStripSides();
  return buildV3Case({
    caseId: REAL_STRIP.caseId, referenceId: REAL_STRIP.referenceId, depName: REAL_STRIP.depName, before: sides.before, after: sides.after, harness: realStripHarness(), scenarios: STRIP_SCENARIOS,
    harnessNotice: REAL_HARNESS_NOTICE, contractRevision: REAL_CONTRACT_REVISION,
  });
}
