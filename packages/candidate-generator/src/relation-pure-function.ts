// HD-0025 (REAL_OSS_OFFLINE_CASE_CODE_ONLY): relation extraction for the case shape dependency-pure-function/v1. The
// feed-sequence extractor (relation.ts) is unchanged and is not used for this shape.
//
// The reference application (an authored harness) is read as text: tokenized, never executed, imported or evaluated.
// Only this exact shape is accepted; anything else is refused with a reason code, never guessed:
//   driver module   exactly two statements:
//                     import F from '<dependency>';                (one default import, no alias / namespace / named)
//                     export function D(P) { return { K: F(P[0].input) }; }
//   run entry       exactly this file, token for token (HD-0025 T5-B3.1; names S, X, B, R are free identifiers):
//                     import { readFileSync } from 'node:fs';
//                     import { D } from './<driver>';
//                     const [, , S, ...X] = process.argv;
//                     if (S === undefined || X.length > 0) { process.exitCode = 64; } else {
//                       const B = JSON.parse(readFileSync(S, 'utf8'));
//                       const R = D(B);
//                       process.stdout.write(JSON.stringify({ '<observable>': R.K }) + '\n');
//                     }
//                   so the scenario comes only from argv[2], the driver is called once, the one contract observable is
//                   printed once, and no other statement, import, file read, environment access or call exists
//   dependency      the resolved entry of both ChangeSet sides has exactly one `export default function`
// The relation holds names and line ranges only. No reference source text leaves this module.
import path from 'node:path';
import { canonicalDigest, sha256Hex } from './canonical-json.ts';
import { GeneratorError, type FailureCode } from './errors.ts';
import { CASE_SHAPE_PURE_FUNCTION, PURE_FUNCTION_LIMITS, type PureFunctionBinding } from './input.ts';
import { KEYWORDS, tokenize, type Token } from './lexer.ts';
import type { RelationDependencySide, RelationFile, RelationRead } from './relation.ts';
import { EXPORT_NAME, decodeUtf8 } from './schema.ts';
import type { StaticPolicy } from './static-policy.ts';

export const PURE_FUNCTION_RELATION_FORMAT = 'phantom-repro/relation/dependency-pure-function/v1' as const;
const CODE_EXTENSIONS = new Set(['.js', '.mjs']);

export interface PureFunctionRelationInput {
  readonly appFiles: readonly RelationFile[];
  readonly runEntry: string;
  readonly dependencyName: string;
  readonly dependencySides: readonly [RelationDependencySide, RelationDependencySide];
  readonly observableIds: readonly string[];
  readonly policy: StaticPolicy;
}

export interface ExtractedPureFunctionRelation {
  readonly format: typeof PURE_FUNCTION_RELATION_FORMAT;
  readonly caseShape: typeof CASE_SHAPE_PURE_FUNCTION;
  readonly dependency: string;
  readonly driverModule: string;
  readonly driverExport: string;
  readonly interaction: { readonly importForm: 'default'; readonly inputKey: typeof PURE_FUNCTION_LIMITS.inputKey };
  readonly resultField: string;
  readonly observables: readonly PureFunctionBinding[];
  readonly reads: readonly RelationRead[];
}

class ShapeMismatch extends Error {}

const isId = (t: Token | undefined, value?: string): boolean => t !== undefined && t.kind === 'id' && (value === undefined || t.value === value);
const isPunct = (t: Token | undefined, value: string): boolean => t !== undefined && t.kind === 'punct' && t.value === value;
const isName = (t: Token | undefined): t is Token => t !== undefined && t.kind === 'id' && !KEYWORDS.has(t.value) && EXPORT_NAME.test(t.value);

class Cursor {
  i: number;
  readonly tokens: readonly Token[];
  constructor(tokens: readonly Token[], start = 0) {
    this.tokens = tokens;
    this.i = start;
  }
  take(value: string, kind: 'id' | 'punct' | 'num' = value === '0' ? 'num' : /^[A-Za-z_$]/.test(value) ? 'id' : 'punct'): void {
    const t = this.tokens[this.i];
    if (t === undefined || t.kind !== kind || t.value !== value) throw new ShapeMismatch();
    this.i += 1;
  }
  maybe(value: string): boolean {
    const t = this.tokens[this.i];
    if (t === undefined || t.kind === 'str' || t.value !== value) return false;
    this.i += 1;
    return true;
  }
  name(): string {
    const t = this.tokens[this.i];
    if (!isName(t)) throw new ShapeMismatch();
    this.i += 1;
    return t.value;
  }
  str(): string {
    const t = this.tokens[this.i];
    if (t === undefined || t.kind !== 'str') throw new ShapeMismatch();
    this.i += 1;
    return t.value;
  }
  get done(): boolean {
    return this.i >= this.tokens.length;
  }
}

interface Tokenized {
  readonly path: string;
  readonly casePath: string;
  readonly sha256: string;
  readonly tokens: readonly Token[];
}

function tokenizeFile(file: RelationFile, casePath: string, at: string): Tokenized {
  let tokens: Token[];
  try {
    tokens = tokenize(decodeUtf8(file.bytes, 'relation_source_unreadable', at), at);
  } catch (error) {
    if (error instanceof GeneratorError) throw new GeneratorError('relation_source_unreadable', at);
    throw error;
  }
  return { path: file.path, casePath, sha256: sha256Hex(file.bytes), tokens };
}

// Run-time module loading anywhere (the import keyword or require followed by "(") is refused.
function refuseDynamicLoad(tokens: readonly Token[], at: string): void {
  tokens.forEach((t, i) => {
    if (isPunct(tokens[i - 1], '.') || isPunct(tokens[i - 1], '?.')) return;
    if ((isId(t, 'import') || isId(t, 'require')) && isPunct(tokens[i + 1], '(')) throw new GeneratorError('relation_dynamic_load_unsupported', at);
  });
}

// Every static import statement's specifier (to find the importers of the dependency).
function specifiersOf(tokens: readonly Token[]): { index: number; specifier: string }[] {
  const out: { index: number; specifier: string }[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isId(tokens[i], 'import') || isPunct(tokens[i - 1], '.') || isPunct(tokens[i + 1], '.')) continue;
    for (let k = i + 1; k < tokens.length && k < i + 64; k += 1) {
      if (tokens[k]?.kind === 'str') { out.push({ index: i, specifier: tokens[k]!.value }); break; }
      if (isPunct(tokens[k], ';')) break;
    }
  }
  return out;
}

function seqAt(tokens: readonly Token[], i: number, pattern: readonly string[]): string[] | undefined {
  const captures: string[] = [];
  for (let k = 0; k < pattern.length; k += 1) {
    const p = pattern[k]!;
    const t = tokens[i + k];
    if (p === '@name') { if (!isName(t)) return undefined; captures.push(t.value); }
    else if (p === '@str') { if (t?.kind !== 'str') return undefined; captures.push(t.value); }
    else if (t === undefined || t.kind === 'str' || t.value !== p) return undefined;
  }
  return captures;
}
function findSeq(tokens: readonly Token[], pattern: readonly string[]): { index: number; captures: string[] }[] {
  const out: { index: number; captures: string[] }[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const c = seqAt(tokens, i, pattern);
    if (c !== undefined) out.push({ index: i, captures: c });
  }
  return out;
}

interface Driver {
  readonly importName: string;
  readonly exportName: string;
  readonly field: string;
  readonly importLine: number;
  readonly lineStart: number;
  readonly lineEnd: number;
}

// The whole driver module, token for token.
function parseDriver(tokens: readonly Token[], dep: string): Driver {
  const c = new Cursor(tokens);
  const importLine = tokens[0]?.line ?? 1;
  c.take('import');
  const importName = c.name();
  c.take('from');
  if (c.str() !== dep) throw new ShapeMismatch();
  c.maybe(';');
  const lineStart = tokens[c.i]?.line ?? 1;
  c.take('export'); c.take('function');
  const exportName = c.name();
  c.take('('); const param = c.name(); c.take(')');
  c.take('{'); c.take('return'); c.take('{');
  const field = c.name();
  c.take(':');
  c.take(importName); c.take('('); c.take(param); c.take('['); c.take('0'); c.take(']'); c.take('.'); c.take(PURE_FUNCTION_LIMITS.inputKey); c.take(')');
  c.maybe(',');
  c.take('}'); c.maybe(';'); c.take('}');
  if (!c.done) throw new ShapeMismatch();
  if (new Set([importName, exportName, param]).size !== 3) throw new ShapeMismatch();
  return { importName, exportName, field, importLine, lineStart, lineEnd: tokens[tokens.length - 1]!.line };
}

interface Entry {
  readonly driverSpecifier: string;
  readonly observableKey: string;
  readonly field: string;
  readonly callLine: number;
}

// The whole run entry, token for token (comments are not tokens). Any other statement, import, call or expression is
// a mismatch. The free names must be distinct identifiers that are not keywords, the driver export or readFileSync.
function parseEntry(tokens: readonly Token[], driverExport: string): Entry {
  const c = new Cursor(tokens);
  c.take('import'); c.take('{'); c.take('readFileSync'); c.take('}'); c.take('from');
  if (c.str() !== 'node:fs') throw new ShapeMismatch();
  c.take(';');
  c.take('import'); c.take('{'); c.take(driverExport); c.take('}'); c.take('from');
  const driverSpecifier = c.str();
  c.take(';');
  c.take('const'); c.take('['); c.take(','); c.take(',');
  const scenarioFile = c.name();
  c.take(','); c.take('...');
  const extra = c.name();
  c.take(']'); c.take('='); c.take('process'); c.take('.'); c.take('argv'); c.take(';');
  c.take('if'); c.take('('); c.take(scenarioFile); c.take('==='); c.take('undefined'); c.take('||'); c.take(extra); c.take('.'); c.take('length'); c.take('>'); c.take('0', 'num'); c.take(')');
  c.take('{'); c.take('process'); c.take('.'); c.take('exitCode'); c.take('='); c.take('64', 'num'); c.take(';'); c.take('}');
  c.take('else'); c.take('{');
  c.take('const');
  const bag = c.name();
  c.take('='); c.take('JSON'); c.take('.'); c.take('parse'); c.take('('); c.take('readFileSync'); c.take('('); c.take(scenarioFile); c.take(',');
  if (c.str() !== 'utf8') throw new ShapeMismatch();
  c.take(')'); c.take(')'); c.take(';');
  const callLine = tokens[c.i]?.line ?? 1;
  c.take('const');
  const result = c.name();
  c.take('='); c.take(driverExport); c.take('('); c.take(bag); c.take(')'); c.take(';');
  c.take('process'); c.take('.'); c.take('stdout'); c.take('.'); c.take('write'); c.take('('); c.take('JSON'); c.take('.'); c.take('stringify'); c.take('(');
  c.take('{');
  const observableKey = c.str();
  c.take(':'); c.take(result); c.take('.');
  const field = c.name();
  c.take('}'); c.take(')'); c.take('+');
  if (c.str() !== '\n') throw new ShapeMismatch();
  c.take(')'); c.take(';');
  c.take('}');
  if (!c.done) throw new ShapeMismatch();
  const names = [scenarioFile, extra, bag, result];
  if (new Set([...names, driverExport, 'readFileSync']).size !== names.length + 2) throw new ShapeMismatch();
  return { driverSpecifier, observableKey, field, callLine };
}

function shape<T>(code: FailureCode, at: string, fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof ShapeMismatch) throw new GeneratorError(code, at);
    throw error;
  }
}

export function extractPureFunctionRelation(input: PureFunctionRelationInput): ExtractedPureFunctionRelation {
  const dep = input.dependencyName;
  // 1. Every application code file is tokenized; no run-time loading; exactly one module imports the dependency.
  const code = input.appFiles
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => CODE_EXTENSIONS.has(path.posix.extname(f.path)))
    .map(({ f, i }) => tokenizeFile(f, `application/${f.path}`, `/referenceApp/files/${i}`));
  const at = (t: Tokenized) => `/referenceApp/files/${input.appFiles.findIndex((f) => f.path === t.path)}`;
  for (const file of code) refuseDynamicLoad(file.tokens, at(file));
  const importers = code.filter((file) => specifiersOf(file.tokens).some((s) => s.specifier === dep || s.specifier.startsWith(`${dep}/`)));
  if (importers.length !== 1) throw new GeneratorError('relation_import_unsupported', '/referenceApp');
  const driverFile = importers[0]!;
  if (driverFile.path === input.runEntry) throw new GeneratorError('relation_entry_unsupported', '/referenceApp/entry');
  // 2. The driver module: exactly the supported two statements.
  const driver = shape('relation_shape_unsupported', at(driverFile), () => parseDriver(driverFile.tokens, dep));
  if (input.policy.forbiddenIdentifiers.has(driver.importName) || driver.importName === 'process') throw new GeneratorError('relation_import_unsupported', at(driverFile));
  if (input.observableIds.length !== 1) throw new GeneratorError('relation_observable_unmapped', '/reproContract/observables');

  // 3. The run entry: the whole file must be the supported entry (parseEntry), its driver import must name the driver
  // module, and its one output must map the one contract observable to the driver's result field.
  const entryFile = code.find((f) => f.path === input.runEntry);
  if (entryFile === undefined) throw new GeneratorError('relation_entry_unsupported', '/referenceApp/entry');
  const entryAt = at(entryFile);
  const entry = shape('relation_entry_unsupported', entryAt, () => parseEntry(entryFile.tokens, driver.exportName));
  if (!entry.driverSpecifier.startsWith('./') || path.posix.normalize(path.posix.join(path.posix.dirname(entryFile.path), entry.driverSpecifier)) !== driverFile.path)
    throw new GeneratorError('relation_entry_unsupported', entryAt);
  const observableId = input.observableIds[0]!;
  if (entry.observableKey !== observableId || entry.field !== driver.field) throw new GeneratorError('relation_observable_unmapped', entryAt);

  // 4. Both dependency sides: the resolved entry has exactly one default-exported function.
  const reads: RelationRead[] = [
    { path: driverFile.casePath, sha256: driverFile.sha256, lineStart: driver.importLine, lineEnd: driver.importLine, purpose: 'the driver module imports the default export of the target dependency', item: 'interaction.importForm' },
    { path: driverFile.casePath, sha256: driverFile.sha256, lineStart: driver.lineStart, lineEnd: driver.lineEnd, purpose: 'the driver calls the default export once with the scenario input string', item: 'relation.driver' },
    { path: entryFile.casePath, sha256: entryFile.sha256, lineStart: entry.callLine, lineEnd: entry.callLine, purpose: 'the run entry calls the driver with the scenario items', item: 'relation.entry' },
  ];
  for (const side of input.dependencySides) {
    const code: FailureCode = side.side === 'before' ? 'relation_not_in_dependency' : 'change_breaks_relation';
    const sideAt = `/dependencies/${side.side}`;
    const file = side.files.find((f) => f.path === side.entry);
    if (file === undefined) throw new GeneratorError(code, sideAt);
    const t = tokenizeFile(file, `dependencies/${side.side}/${file.path}`, sideAt);
    const defaults = findSeq(t.tokens, ['export', 'default']);
    const fn = findSeq(t.tokens, ['export', 'default', 'function']);
    if (defaults.length !== 1 || fn.length !== 1) throw new GeneratorError(code, sideAt);
    reads.push({ path: t.casePath, sha256: t.sha256, lineStart: t.tokens[fn[0]!.index]!.line, lineEnd: t.tokens[fn[0]!.index]!.line,
      purpose: `the ${side.side} side default-exports one function`, item: 'interaction' });
  }
  return Object.freeze({
    format: PURE_FUNCTION_RELATION_FORMAT,
    caseShape: CASE_SHAPE_PURE_FUNCTION,
    dependency: dep,
    driverModule: driverFile.path,
    driverExport: driver.exportName,
    interaction: Object.freeze({ importForm: 'default' as const, inputKey: PURE_FUNCTION_LIMITS.inputKey }),
    resultField: driver.field,
    observables: Object.freeze([Object.freeze({ observableId, probe: 'return_string' as const })]),
    reads: Object.freeze(reads.map((r) => Object.freeze(r))),
  });
}

export function pureFunctionRelationDigest(relation: ExtractedPureFunctionRelation): string {
  return canonicalDigest(relation);
}
