// HD-0025 (REAL_OSS_OFFLINE_CASE_CODE_ONLY): the deterministic template for the case shape dependency-pure-function/v1.
// The feed-sequence template (deterministic-generator.ts) is unchanged and is not used for this shape.
//
// The phantom calls the default export of the target dependency once with the one scenario input string and reports
// the string result as the one contract observable. It is built from the PureFunctionGenerationSpec alone (it never
// sees reference text). Output is a pure function of the spec: no clock, randomness, environment or file system.
// Every embedded value is written with JSON.stringify; files use LF and end with a newline.
//
// Invocation (H-11, unchanged): node <entry> <scenario.json>. Exit codes: 64 usage, 65 scenario rejected (not exactly one
// item {"input": <well-formed string of at most 4096 code units>}), 66 result not a string. On 65 / 66 nothing is
// printed on stdout, so a missing observation can never be read as a result.
import { prettyCanonicalJson } from './canonical-json.ts';
import type { GeneratedFile, GeneratedSourceSet } from './generator.ts';
import { CASE_SHAPE_PURE_FUNCTION, PURE_FUNCTION_LIMITS, type PureFunctionGenerationSpec } from './input.ts';

export const PURE_FUNCTION_GENERATOR_ID = 'phantom-pure-function-template';
export const PURE_FUNCTION_GENERATOR_VERSION = '1.0.0';
export const PURE_FUNCTION_EXIT_CODES = Object.freeze({ usage: 64, scenarioRejected: 65, resultNotString: 66 });

const q = (value: string) => JSON.stringify(value);

function phantomSource(spec: PureFunctionGenerationSpec): string {
  const exit = PURE_FUNCTION_EXIT_CODES;
  const observable = spec.observables[0]!;
  const lines: string[] = [
    '// GENERATED PHANTOM CANDIDATE. Not REAL_OS verified, not measured.',
    `// Generator ${PURE_FUNCTION_GENERATOR_ID} ${PURE_FUNCTION_GENERATOR_VERSION}, rule pure-function-entry/v1, case shape ${spec.caseShape}.`,
    `// Contract ${spec.contract.contractId} ${spec.contract.contractVersion}; target dependency ${spec.dependency.name} ${spec.dependency.version}.`,
    '// Built from the generation spec only. The generator never ran this file; it is data until a Runner is authorized.',
    '// Invocation: node <this file> <scenario.json>. Output: one stdout-json/v1 document on stdout; diagnostics on stderr.',
    "import { readFileSync } from 'node:fs';",
    "import { fileURLToPath } from 'node:url';",
    `import subjectFunction from ${q(spec.dependency.name)};`,
    '',
    'const SCENARIO_BYTE_LIMIT = 65536;',
    `const INPUT_LENGTH_LIMIT = ${PURE_FUNCTION_LIMITS.maxInputLength};`,
    '',
    '// The one accepted scenario: a single object whose only key is the input string.',
    'function inputOf(items) {',
    '  if (!Array.isArray(items) || items.length !== 1) return undefined;',
    '  const only = items[0];',
    "  if (only === null || typeof only !== 'object' || Array.isArray(only)) return undefined;",
    '  const keys = Object.keys(only);',
    `  if (keys.length !== 1 || keys[0] !== ${q(PURE_FUNCTION_LIMITS.inputKey)}) return undefined;`,
    `  const text = only[${q(PURE_FUNCTION_LIMITS.inputKey)}];`,
    "  if (typeof text !== 'string' || text.length > INPUT_LENGTH_LIMIT || !text.isWellFormed()) return undefined;",
    '  return text;',
    '}',
    '',
    '// One call of the dependency; undefined when the dependency does not return a string.',
    'export function observeCall(text) {',
    '  const returned = subjectFunction(text);',
    "  if (typeof returned !== 'string') return undefined;",
    '  const observed = {};',
    `  observed[${q(observable.observableId)}] = returned;`,
    '  return observed;',
    '}',
    '',
    'function main(argv) {',
    '  if (argv.length !== 3) {',
    "    process.stderr.write('usage: <entry> <scenario.json>\\n');",
    `    process.exitCode = ${exit.usage};`,
    '    return;',
    '  }',
    '  let text;',
    '  try {',
    '    const bytes = readFileSync(argv[2]);',
    "    text = bytes.length > SCENARIO_BYTE_LIMIT ? undefined : inputOf(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));",
    '  } catch {',
    '    text = undefined;',
    '  }',
    '  if (text === undefined) {',
    "    process.stderr.write('scenario input rejected\\n');",
    `    process.exitCode = ${exit.scenarioRejected};`,
    '    return;',
    '  }',
    '  const observed = observeCall(text);',
    '  if (observed === undefined) {',
    "    process.stderr.write('dependency result is not a string\\n');",
    `    process.exitCode = ${exit.resultNotString};`,
    '    return;',
    '  }',
    "  process.stdout.write(JSON.stringify(observed) + '\\n');",
    '}',
    '',
    'if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv);',
    '',
  ];
  return lines.join('\n');
}

function packageJson(spec: PureFunctionGenerationSpec): string {
  return prettyCanonicalJson({
    name: spec.candidate.packageName,
    version: '0.0.0',
    private: true,
    type: 'module',
    description: 'GENERATED PHANTOM CANDIDATE (not REAL_OS verified, not measured). Data until a Runner is authorized.',
    dependencies: { [spec.dependency.name]: spec.dependency.version },
  });
}

export function generatePureFunction(spec: PureFunctionGenerationSpec): GeneratedSourceSet {
  if (spec.caseShape !== CASE_SHAPE_PURE_FUNCTION || spec.observables.length !== 1) throw new Error('unsupported_case_shape_reached_generator');
  const observableRefs = spec.observables.map((b) => `observable:${b.observableId}`);
  const files: GeneratedFile[] = [
    {
      path: 'package.json',
      text: packageJson(spec),
      origin: 'generated',
      trace: { ruleId: 'pure-function-package/v1', specItems: ['candidate.packageName', 'dependency.name', 'dependency.version'], contractRefs: [`dependency:${spec.dependency.name}`] },
    },
    {
      path: spec.candidate.entrypoint,
      text: phantomSource(spec),
      origin: 'generated',
      trace: {
        ruleId: 'pure-function-entry/v1',
        specItems: ['interaction.importForm', 'interaction.inputKey', 'observables', 'dependency.name'],
        contractRefs: [...spec.contract.scenarioIds.map((id) => `scenario:${id}`), ...observableRefs, `dependency:${spec.dependency.name}`],
      },
    },
  ];
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  return Object.freeze({
    files: Object.freeze(files.map((f) => Object.freeze(f))),
    entrypoint: spec.candidate.entrypoint,
    transformationRecord: Object.freeze([
      `Generated by ${PURE_FUNCTION_GENERATOR_ID} ${PURE_FUNCTION_GENERATOR_VERSION} (deterministic templates, no model) from generation spec of request ${spec.requestId}.`,
      'package.json and the entry module come from fixed templates filled with spec values. Scenario inputs are not part of the Candidate: the Runner supplies them (H-11).',
      'No reference source text was passed to the generator.',
    ]),
    remainingConstraints: Object.freeze([
      'Not executed. Runtime independence and behavioural equivalence are NOT_PROVEN until an authorized Runner executes it in isolation and the Verifier evaluates measured records.',
      `The target dependency ${spec.dependency.name} ${spec.dependency.version} is not vendored; a Runner must place the pinned artifact (TargetArtifactManifest digest) read-only.`,
    ]),
  });
}
