// HD-0023 T2 Phantom Engine: relation extraction for the case shape dependency-feed-sequence/v1.
//
// The reference application is read as text (tokenized, never executed, imported or evaluated). The engine extracts how
// the application drives the target dependency and how the result reaches the contract observables:
//   driver module   the one module that imports the target dependency (one named import: the factory)
//   driver          export function F(P) {
//                     const V = factory();
//                     try { for (const I of P) { V.feed(I); } return { ... }; }
//                     catch (E) { return { ... }; }
//                   }
//   result fields   threw flag (false in try, true in catch), total read (V.total() in both), status label (two strings)
//   run entry       const B = JSON.parse(readFileSync(<argv>)); const R = F(B); { '<observable>': R.<field>, ... } printed
//                   as one stdout JSON document
//   dependency      both ChangeSet sides export the factory and define the feed and total methods
// Only this exact shape is accepted. Anything else (other statements in the driver, aliases, several dependency
// imports, run-time module loading, other result expressions) is refused with a reason code; it is never guessed.
// The relation holds names, labels and line ranges only. No reference source text leaves this module.
import path from 'node:path';
import { canonicalDigest, sha256Hex } from './canonical-json.ts';
import { GeneratorError, type FailureCode } from './errors.ts';
import { CASE_SHAPE_FEED_SEQUENCE, type ObservableBinding } from './input.ts';
import { KEYWORDS, tokenize, type Token } from './lexer.ts';
import { EXPORT_NAME, decodeUtf8 } from './schema.ts';
import type { StaticPolicy } from './static-policy.ts';

export const RELATION_FORMAT = 'phantom-repro/relation/dependency-feed-sequence/v1' as const;
const LABEL = /^[A-Za-z0-9_-]{1,32}$/;
const CODE_EXTENSIONS = new Set(['.js', '.mjs']);

export interface RelationFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface RelationDependencySide {
  readonly side: 'before' | 'after';
  readonly entry: string;
  readonly files: readonly RelationFile[];
}

export interface RelationInput {
  readonly appFiles: readonly RelationFile[];
  readonly runEntry: string;
  readonly dependencyName: string;
  readonly dependencySides: readonly [RelationDependencySide, RelationDependencySide];
  // Contract observables in contract order (id only; the binding is checked against the contract by the engine).
  readonly observableIds: readonly string[];
  readonly policy: StaticPolicy;
}

export interface RelationRead {
  readonly path: string; // case package path: application/<p> or dependencies/<side>/<p>
  readonly sha256: string;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly purpose: string;
  readonly item: string;
}

export interface ResultField {
  readonly field: string;
  readonly probe: ObservableBinding['probe'];
  readonly labels?: { readonly completed: string; readonly threw: string };
}

export interface ExtractedRelation {
  readonly format: typeof RELATION_FORMAT;
  readonly caseShape: typeof CASE_SHAPE_FEED_SEQUENCE;
  readonly dependency: string;
  readonly driverModule: string;
  readonly driverExport: string;
  readonly interaction: { readonly factoryExport: string; readonly feedMethod: string; readonly totalMethod: string };
  readonly resultFields: readonly ResultField[];
  // Contract order: observable -> probe (and labels), the binding the template generator consumes.
  readonly observables: readonly ObservableBinding[];
  readonly reads: readonly RelationRead[];
}

// A mismatch inside one shape parser; turned into the given reason code by the caller.
class ShapeMismatch extends Error {}

const isId = (t: Token | undefined, value?: string): boolean => t !== undefined && t.kind === 'id' && (value === undefined || t.value === value);
const isPunct = (t: Token | undefined, value: string): boolean => t !== undefined && t.kind === 'punct' && t.value === value;
const isName = (t: Token | undefined): t is Token => t !== undefined && t.kind === 'id' && !KEYWORDS.has(t.value) && EXPORT_NAME.test(t.value);

class Cursor {
  i: number;
  readonly tokens: readonly Token[];
  constructor(tokens: readonly Token[], start: number) {
    this.tokens = tokens;
    this.i = start;
  }
  peek(k = 0): Token | undefined {
    return this.tokens[this.i + k];
  }
  // A keyword / identifier or a punctuator with exactly this text (never a string literal).
  take(value: string): Token {
    const t = this.tokens[this.i];
    if (t === undefined || t.kind === 'str' || t.value !== value) throw new ShapeMismatch();
    this.i += 1;
    return t;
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
  line(): number {
    return (this.tokens[Math.min(this.i, this.tokens.length - 1)] ?? { line: 1 }).line;
  }
}

type Value = { readonly kind: 'bool'; readonly value: boolean } | { readonly kind: 'str'; readonly value: string } | { readonly kind: 'total'; readonly method: string };

// `{ key: value, ... }` with values true / false / 'string' / V.T(). Keys are identifiers or strings, unique.
function objectLiteral(c: Cursor, subject: string): Map<string, Value> {
  const out = new Map<string, Value>();
  c.take('{');
  while (!c.maybe('}')) {
    const k = c.peek();
    if (k === undefined || !(k.kind === 'str' || isName(k))) throw new ShapeMismatch();
    c.i += 1;
    if (out.has(k.value)) throw new ShapeMismatch();
    c.take(':');
    const v = c.peek();
    let value: Value;
    if (v !== undefined && (isId(v, 'true') || isId(v, 'false'))) { c.i += 1; value = { kind: 'bool', value: v.value === 'true' }; }
    else if (v?.kind === 'str') { c.i += 1; value = { kind: 'str', value: v.value }; }
    else { c.take(subject); c.take('.'); const method = c.name(); c.take('('); c.take(')'); value = { kind: 'total', method }; }
    out.set(k.value, value);
    if (!c.maybe(',')) { c.take('}'); break; }
  }
  return out;
}

interface Driver {
  readonly exportName: string;
  readonly feedMethod: string;
  readonly totalMethod: string;
  readonly fields: readonly ResultField[];
  readonly lineStart: number;
  readonly lineEnd: number;
}

// The exact driver shape, starting at `export function`.
function parseDriver(tokens: readonly Token[], start: number, factory: string): Driver {
  const c = new Cursor(tokens, start);
  const lineStart = c.line();
  c.take('export'); c.take('function');
  const exportName = c.name();
  c.take('('); const param = c.name(); c.take(')');
  c.take('{');
  if (!c.maybe('const')) c.take('let');
  const subject = c.name();
  c.take('='); c.take(factory); c.take('('); c.take(')'); c.take(';');
  c.take('try'); c.take('{');
  c.take('for'); c.take('(');
  if (!c.maybe('const')) c.take('let');
  const item = c.name();
  c.take('of'); c.take(param); c.take(')'); c.take('{');
  c.take(subject); c.take('.');
  const feedMethod = c.name();
  c.take('('); c.take(item); c.take(')'); c.take(';');
  c.take('}');
  c.take('return');
  const completed = objectLiteral(c, subject);
  c.take(';'); c.take('}');
  c.take('catch');
  if (c.maybe('(')) { c.name(); c.take(')'); }
  c.take('{'); c.take('return');
  const threw = objectLiteral(c, subject);
  c.take(';'); c.take('}');
  c.take('}');
  const lineEnd = tokens[c.i - 1]!.line;
  if (new Set([param, subject, item]).size !== 3) throw new ShapeMismatch();
  // Result fields: the same keys in both returns, each one of the three probes.
  const keys = [...completed.keys()];
  if (keys.length === 0 || keys.length !== threw.size || keys.some((k) => !threw.has(k))) throw new GeneratorError('relation_result_unsupported', '/relation/driver/result');
  const totals = new Set<string>();
  const fields: ResultField[] = keys.map((field) => {
    const a = completed.get(field)!;
    const b = threw.get(field)!;
    if (a.kind === 'bool' && b.kind === 'bool' && a.value === false && b.value === true) return { field, probe: 'feed_threw' as const };
    if (a.kind === 'total' && b.kind === 'total' && a.method === b.method) { totals.add(a.method); return { field, probe: 'total_after_feed' as const }; }
    if (a.kind === 'str' && b.kind === 'str' && a.value !== b.value && LABEL.test(a.value) && LABEL.test(b.value))
      return { field, probe: 'status_label' as const, labels: Object.freeze({ completed: a.value, threw: b.value }) };
    throw new GeneratorError('relation_result_unsupported', '/relation/driver/result');
  });
  if (totals.size !== 1) throw new GeneratorError('relation_result_unsupported', '/relation/driver/result');
  const totalMethod = [...totals][0]!;
  if (totalMethod === feedMethod || totalMethod === factory || feedMethod === factory) throw new ShapeMismatch();
  return { exportName, feedMethod, totalMethod, fields: Object.freeze(fields.map((f) => Object.freeze(f))), lineStart, lineEnd };
}

interface ImportStatement {
  readonly names: readonly string[];
  readonly specifier: string;
  readonly line: number;
  readonly form: 'named' | 'other';
}

// Static import statements of a module. A run-time module load (the import keyword followed by "(", or a require call)
// anywhere in the module is refused: the relation could not be tracked statically.
function importsOf(tokens: readonly Token[], at: string): ImportStatement[] {
  const out: ImportStatement[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    const prev = tokens[i - 1];
    if (isPunct(prev, '.') || isPunct(prev, '?.')) continue;
    if ((isId(t, 'import') || isId(t, 'require')) && isPunct(tokens[i + 1], '(')) throw new GeneratorError('relation_dynamic_load_unsupported', at);
    if (!isId(t, 'import')) continue;
    if (isPunct(tokens[i + 1], '.')) continue; // import.meta
    if (tokens[i + 1]?.kind === 'str') { out.push({ names: [], specifier: tokens[i + 1]!.value, line: t.line, form: 'other' }); continue; }
    let k = i + 1;
    if (isPunct(tokens[k], '{')) {
      const names: string[] = [];
      let aliased = false;
      k += 1;
      while (k < tokens.length && !isPunct(tokens[k], '}')) {
        if (isName(tokens[k])) names.push(tokens[k]!.value);
        else if (isId(tokens[k], 'as')) aliased = true;
        else if (!isPunct(tokens[k], ',')) aliased = true;
        k += 1;
      }
      if (isId(tokens[k + 1], 'from') && tokens[k + 2]?.kind === 'str')
        out.push({ names, specifier: tokens[k + 2]!.value, line: t.line, form: aliased ? 'other' : 'named' });
      else throw new GeneratorError('relation_import_unsupported', at);
      continue;
    }
    // Default, namespace or mixed imports.
    while (k < tokens.length && k < i + 64 && !isId(tokens[k], 'from')) k += 1;
    if (isId(tokens[k], 'from') && tokens[k + 1]?.kind === 'str') out.push({ names: [], specifier: tokens[k + 1]!.value, line: t.line, form: 'other' });
    else throw new GeneratorError('relation_import_unsupported', at);
  }
  return out;
}

const countId = (tokens: readonly Token[], name: string) => tokens.filter((t, i) => isId(t, name) && !isPunct(tokens[i - 1], '.')).length;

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
    const captures = seqAt(tokens, i, pattern);
    if (captures !== undefined) out.push({ index: i, captures });
  }
  return out;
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

function shape<T>(code: FailureCode, at: string, fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof ShapeMismatch) throw new GeneratorError(code, at);
    throw error;
  }
}

export function extractRelation(input: RelationInput): ExtractedRelation {
  const dep = input.dependencyName;
  // 1. Every application code file is tokenized; exactly one imports the target dependency, with one named import.
  const code = input.appFiles
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => CODE_EXTENSIONS.has(path.posix.extname(f.path)))
    .map(({ f, i }) => tokenizeFile(f, `application/${f.path}`, `/referenceApp/files/${i}`));
  const at = (t: Tokenized) => `/referenceApp/files/${input.appFiles.findIndex((f) => f.path === t.path)}`;
  const importers: { file: Tokenized; stmt: ImportStatement }[] = [];
  const importsByFile = new Map<string, ImportStatement[]>();
  for (const file of code) {
    const imports = importsOf(file.tokens, at(file));
    importsByFile.set(file.path, imports);
    for (const stmt of imports) if (stmt.specifier === dep || stmt.specifier.startsWith(`${dep}/`)) importers.push({ file, stmt });
  }
  if (importers.length !== 1) throw new GeneratorError('relation_import_unsupported', '/referenceApp');
  const { file: driverFile, stmt } = importers[0]!;
  if (stmt.form !== 'named' || stmt.specifier !== dep || stmt.names.length !== 1) throw new GeneratorError('relation_import_unsupported', at(driverFile));
  const factory = stmt.names[0]!;
  if (input.policy.forbiddenIdentifiers.has(factory) || factory === 'process') throw new GeneratorError('relation_import_unsupported', at(driverFile));
  if (driverFile.path === input.runEntry) throw new GeneratorError('relation_entry_unsupported', '/referenceApp/entry');

  // 2. The driver: the one exported function that uses the factory, in exactly the supported shape.
  const starts = findSeq(driverFile.tokens, ['export', 'function', '@name', '(']).map((s) => s.index);
  const users = starts.filter((s) => {
    const next = starts.find((x) => x > s) ?? driverFile.tokens.length;
    return driverFile.tokens.slice(s, next).some((t, k, arr) => isId(t, factory) && !isPunct(arr[k - 1], '.'));
  });
  if (users.length !== 1) throw new GeneratorError(users.length === 0 ? 'relation_driver_not_found' : 'relation_shape_unsupported', at(driverFile));
  const driver = shape('relation_shape_unsupported', at(driverFile), () => parseDriver(driverFile.tokens, users[0]!, factory));
  // The factory is used once in the import and once in the driver, nowhere else.
  if (countId(driverFile.tokens, factory) !== 2) throw new GeneratorError('relation_shape_unsupported', at(driverFile));
  if ([driver.feedMethod, driver.totalMethod].some((m) => input.policy.forbiddenIdentifiers.has(m) || m === 'process' || m === 'import'))
    throw new GeneratorError('relation_shape_unsupported', at(driverFile));

  // 3. The run entry: reads the scenario, calls the driver once and prints the observables as one stdout JSON document.
  const entryFile = code.find((f) => f.path === input.runEntry);
  if (entryFile === undefined) throw new GeneratorError('relation_entry_unsupported', '/referenceApp/entry');
  const entryAt = at(entryFile);
  const entryImports = importsByFile.get(entryFile.path) ?? [];
  const driverImports = entryImports.filter((s) => s.specifier.startsWith('./') && path.posix.normalize(path.posix.join(path.posix.dirname(entryFile.path), s.specifier)) === driverFile.path);
  if (driverImports.length !== 1 || driverImports[0]!.form !== 'named' || !driverImports[0]!.names.includes(driver.exportName))
    throw new GeneratorError('relation_entry_unsupported', entryAt);
  const scenario = findSeq(entryFile.tokens, ['const', '@name', '=', 'JSON', '.', 'parse', '(', 'readFileSync', '(']);
  const reads = entryImports.some((s) => s.specifier === 'node:fs' && s.form === 'named' && s.names.includes('readFileSync'));
  const argv = findSeq(entryFile.tokens, ['process', '.', 'argv']).length > 0;
  const output = findSeq(entryFile.tokens, ['process', '.', 'stdout', '.', 'write', '(', 'JSON', '.', 'stringify', '(']).length === 1;
  if (scenario.length !== 1 || !reads || !argv || !output) throw new GeneratorError('relation_entry_unsupported', entryAt);
  const bag = scenario[0]!.captures[0]!;
  const calls = findSeq(entryFile.tokens, ['const', '@name', '=', driver.exportName, '(', bag, ')']);
  if (calls.length !== 1 || countId(entryFile.tokens, driver.exportName) !== 2) throw new GeneratorError('relation_entry_unsupported', entryAt);
  const result = calls[0]!.captures[0]!;
  // Observable mapping: '<observable>': R.<field>, every contract observable exactly once.
  const pairs = findSeq(entryFile.tokens, ['@str', ':', result, '.', '@name']);
  const mapped = new Map<string, string>();
  for (const p of pairs) {
    const [observableId, field] = p.captures as [string, string];
    if (mapped.has(observableId)) throw new GeneratorError('relation_observable_unmapped', entryAt);
    mapped.set(observableId, field);
  }
  const resultUses = entryFile.tokens.filter((t, k, arr) => isId(t, result) && !isPunct(arr[k - 1], '.')).length;
  if (resultUses !== 1 + pairs.length) throw new GeneratorError('relation_entry_unsupported', entryAt);
  if (mapped.size !== input.observableIds.length || input.observableIds.some((id) => !mapped.has(id))) throw new GeneratorError('relation_observable_unmapped', entryAt);
  const observables: ObservableBinding[] = input.observableIds.map((observableId) => {
    const field = driver.fields.find((f) => f.field === mapped.get(observableId));
    if (field === undefined) throw new GeneratorError('relation_observable_unmapped', entryAt);
    return Object.freeze(field.labels === undefined ? { observableId, probe: field.probe } : { observableId, probe: field.probe, labels: field.labels });
  });

  // 4. Both dependency sides export the factory and define the feed and total methods.
  const relationReads: RelationRead[] = [
    { path: driverFile.casePath, sha256: driverFile.sha256, lineStart: stmt.line, lineEnd: stmt.line, purpose: 'the driver module imports the factory from the target dependency', item: 'interaction.factoryExport' },
    { path: driverFile.casePath, sha256: driverFile.sha256, lineStart: driver.lineStart, lineEnd: driver.lineEnd, purpose: 'the driver feeds every scenario item and returns the result fields', item: 'relation.driver' },
    { path: entryFile.casePath, sha256: entryFile.sha256, lineStart: calls[0]!.index < entryFile.tokens.length ? entryFile.tokens[calls[0]!.index]!.line : 1,
      lineEnd: entryFile.tokens[calls[0]!.index]!.line, purpose: 'the run entry calls the driver with the scenario items', item: 'relation.entry' },
  ];
  for (const side of input.dependencySides) {
    const code: FailureCode = side.side === 'before' ? 'relation_not_in_dependency' : 'change_breaks_relation';
    const sideAt = `/dependencies/${side.side}`;
    const file = side.files.find((f) => f.path === side.entry);
    if (file === undefined) throw new GeneratorError(code, sideAt);
    const t = tokenizeFile(file, `dependencies/${side.side}/${file.path}`, sideAt);
    const exported = findSeq(t.tokens, ['export', 'function', factory, '(']);
    const defines = (m: string) => t.tokens.findIndex((x, k) => isId(x, m) && !isPunct(t.tokens[k - 1], '.') && isPunct(t.tokens[k + 1], '('));
    const feed = defines(driver.feedMethod);
    const total = defines(driver.totalMethod);
    if (exported.length !== 1 || feed < 0 || total < 0) throw new GeneratorError(code, sideAt);
    relationReads.push({ path: t.casePath, sha256: t.sha256, lineStart: t.tokens[exported[0]!.index]!.line, lineEnd: Math.max(t.tokens[feed]!.line, t.tokens[total]!.line),
      purpose: `the ${side.side} side exports the factory and defines the feed and total methods`, item: 'interaction' });
  }
  return Object.freeze({
    format: RELATION_FORMAT,
    caseShape: CASE_SHAPE_FEED_SEQUENCE,
    dependency: dep,
    driverModule: driverFile.path,
    driverExport: driver.exportName,
    interaction: Object.freeze({ factoryExport: factory, feedMethod: driver.feedMethod, totalMethod: driver.totalMethod }),
    resultFields: driver.fields,
    observables: Object.freeze(observables),
    reads: Object.freeze(relationReads.map((r) => Object.freeze(r))),
  });
}

export function relationDigest(relation: ExtractedRelation): string {
  return canonicalDigest(relation);
}
