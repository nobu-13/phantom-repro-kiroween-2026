// Deterministic template generator for the case shape "dependency-feed-sequence/v1": a consumer creates an object
// with a factory export of the target dependency, feeds the scenario items to one method and reads a total from
// another. The phantom reproduces that interaction from the GenerationSpec alone (it never sees reference text) and
// reports the contract observables for one scenario as one JSON line.
//
// Output is a pure function of the spec: no clock, randomness, environment or file system. Every embedded value is
// written with JSON.stringify (strings) or comes from a validated identifier; files use LF and end with a newline.
import { prettyCanonicalJson } from './canonical-json.ts';
import type { CandidateGenerator, GeneratedFile, GeneratedSourceSet } from './generator.ts';
import { CASE_SHAPE_FEED_SEQUENCE, type GenerationSpec } from './input.ts';

export const DETERMINISTIC_GENERATOR_ID = 'phantom-deterministic-template';
export const DETERMINISTIC_GENERATOR_VERSION = '1.1.0';

// Invocation contract (Human Decision H-11, option (a)). The Runner places one validated scenario file and starts the
// entry with exactly: node <entry> <scenario.json>. The Candidate prints one stdout-json/v1 document whose top-level
// keys are the contract observable ids, followed by a newline, and nothing else on stdout. Diagnostics go to stderr.
export const CANDIDATE_INVOCATION = Object.freeze({
  argvShape: Object.freeze(['<runtime>', '<entry>', '<scenario.json>'] as const),
  maxScenarioBytes: 65536,
  maxScenarioItems: 256,
  output: 'stdout-json/v1' as const,
  exitCodes: Object.freeze({ usage: 64, scenarioRejected: 65 }),
});

const q = (value: string) => JSON.stringify(value);

function probeExpression(spec: GenerationSpec, index: number): string {
  const binding = spec.observables[index]!;
  switch (binding.probe) {
    case 'feed_threw':
      return 'stopped';
    case 'total_after_feed':
      return `subject.${spec.interaction.totalMethod}()`;
    case 'status_label':
      return `stopped ? ${q(binding.labels!.threw)} : ${q(binding.labels!.completed)}`;
  }
}

function phantomSource(spec: GenerationSpec): string {
  const { factoryExport, feedMethod } = spec.interaction;
  const inv = CANDIDATE_INVOCATION;
  const lines: string[] = [
    '// GENERATED PHANTOM CANDIDATE (synthetic). Not REAL_OS verified.',
    `// Generator ${DETERMINISTIC_GENERATOR_ID} ${DETERMINISTIC_GENERATOR_VERSION}, rule feed-sequence-entry/v2, case shape ${spec.caseShape}.`,
    `// Contract ${spec.contract.contractId} ${spec.contract.contractVersion}; target dependency ${spec.dependency.name} ${spec.dependency.version}.`,
    '// Built from the generation spec only. The generator never ran this file; Stage 1 admission is not permission to run it.',
    '// Invocation: node <this file> <scenario.json>. Output: one stdout-json/v1 document on stdout; diagnostics on stderr.',
    "import { readFileSync } from 'node:fs';",
    "import { fileURLToPath } from 'node:url';",
    `import { ${factoryExport} } from ${q(spec.dependency.name)};`,
    '',
    `const MAX_SCENARIO_BYTES = ${inv.maxScenarioBytes};`,
    `const MAX_SCENARIO_ITEMS = ${inv.maxScenarioItems};`,
    '',
    '// Feeds the items in order and stops at the first item the dependency refuses.',
    'function feedInOrder(subject, items) {',
    '  let position = 0;',
    '  while (position < items.length) {',
    `    subject.${feedMethod}(items[position]);`,
    '    position += 1;',
    '  }',
    '}',
    '',
    'export function observeScenario(items) {',
    `  const subject = ${factoryExport}();`,
    '  let stopped = false;',
    '  try {',
    '    feedInOrder(subject, items);',
    '  } catch {',
    '    stopped = true;',
    '  }',
    '  const observed = {};',
    ...spec.observables.map((b, i) => `  observed[${q(b.observableId)}] = ${probeExpression(spec, i)};`),
    '  return observed;',
    '}',
    '',
    '// The scenario file must be UTF-8 JSON: an array of at most MAX_SCENARIO_ITEMS objects, at most MAX_SCENARIO_BYTES.',
    'function readScenario(file) {',
    '  const bytes = readFileSync(file);',
    '  if (bytes.length > MAX_SCENARIO_BYTES) return undefined;',
    "  const items = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));",
    '  if (!Array.isArray(items) || items.length > MAX_SCENARIO_ITEMS) return undefined;',
    '  for (const item of items) {',
    "    if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined;",
    '  }',
    '  return items;',
    '}',
    '',
    'function main(argv) {',
    '  if (argv.length !== 3) {',
    "    process.stderr.write('usage: <entry> <scenario.json>\\n');",
    `    process.exitCode = ${inv.exitCodes.usage};`,
    '    return;',
    '  }',
    '  let items;',
    '  try {',
    '    items = readScenario(argv[2]);',
    '  } catch {',
    '    items = undefined;',
    '  }',
    '  if (items === undefined) {',
    "    process.stderr.write('scenario input rejected\\n');",
    `    process.exitCode = ${inv.exitCodes.scenarioRejected};`,
    '    return;',
    '  }',
    "  process.stdout.write(JSON.stringify(observeScenario(items)) + '\\n');",
    '}',
    '',
    'if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv);',
    '',
  ];
  return lines.join('\n');
}

function packageJson(spec: GenerationSpec): string {
  return prettyCanonicalJson({
    name: spec.candidate.packageName,
    version: '0.0.0',
    private: true,
    type: 'module',
    description: 'GENERATED PHANTOM CANDIDATE (synthetic, not REAL_OS verified). Data until a Runner is authorized.',
    dependencies: { [spec.dependency.name]: spec.dependency.version },
  });
}

export function generateFeedSequence(spec: GenerationSpec): GeneratedSourceSet {
  if (spec.caseShape !== CASE_SHAPE_FEED_SEQUENCE) throw new Error('unsupported_case_shape_reached_generator');
  const observableRefs = spec.observables.map((b) => `observable:${b.observableId}`);
  const files: GeneratedFile[] = [
    {
      path: 'package.json',
      text: packageJson(spec),
      origin: 'generated',
      trace: { ruleId: 'feed-sequence-package/v1', specItems: ['candidate.packageName', 'dependency.name', 'dependency.version'], contractRefs: [`dependency:${spec.dependency.name}`] },
    },
    {
      path: spec.candidate.entrypoint,
      text: phantomSource(spec),
      origin: 'generated',
      trace: {
        ruleId: 'feed-sequence-entry/v2',
        specItems: ['interaction.factoryExport', 'interaction.feedMethod', 'interaction.totalMethod', 'observables', 'dependency.name'],
        contractRefs: [...spec.contract.scenarioIds.map((id) => `scenario:${id}`), ...observableRefs, `dependency:${spec.dependency.name}`],
      },
    },
  ];
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  return Object.freeze({
    files: Object.freeze(files.map((f) => Object.freeze(f))),
    entrypoint: spec.candidate.entrypoint,
    transformationRecord: Object.freeze([
      `Generated by ${DETERMINISTIC_GENERATOR_ID} ${DETERMINISTIC_GENERATOR_VERSION} (deterministic templates, no model) from generation spec of request ${spec.requestId}.`,
      'package.json and the entry module come from fixed templates filled with spec values. Scenario inputs are not part of the Candidate: the Runner supplies them (H-11).',
      'No reference source text was passed to the generator; reference reads recorded in the manifest confirmed spec names and line ranges only.',
    ]),
    remainingConstraints: Object.freeze([
      'Not executed. Runtime independence and behavioural equivalence are NOT_PROVEN until an authorized Runner executes it in isolation and the Verifier evaluates measured records.',
      `The target dependency ${spec.dependency.name} ${spec.dependency.version} is not vendored; a Runner must place the pinned artifact (TargetArtifactManifest digest) read-only.`,
      'Synthetic case: the reference and its dependency are invented fixtures, not a real package or a reproduced production defect.',
    ]),
  });
}

export function createDeterministicGenerator(): CandidateGenerator {
  return Object.freeze({
    identity: Object.freeze({ generatorId: DETERMINISTIC_GENERATOR_ID, generatorVersion: DETERMINISTIC_GENERATOR_VERSION, kind: 'deterministic_template' as const, caseShapes: Object.freeze([CASE_SHAPE_FEED_SEQUENCE]) }),
    generate: generateFeedSequence,
  });
}
