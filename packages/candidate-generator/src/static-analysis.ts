// Static validation of Candidate files (text only; nothing is executed, imported or evaluated).
//   - imports: only the allowed node: built-ins, the declared dependency packages (package root only) and relative
//     files of the Candidate itself;
//   - dependency inventory: package.json dependencies, the manifest inventory and the imported packages are the
//     same set;
//   - constructs: no dynamic module loading, no forbidden global, no process member outside the allow list;
//   - literals: no absolute or escaping path, no protected location and no reference to the reference fixture.
// This fixes what the text names. It does not prove what code would do at run time (runtime independence stays
// NOT_PROVEN until an authorized Runner executes the Candidate in isolation).
import { builtinModules } from 'node:module';
import path from 'node:path';
import { failure, type Failure } from './errors.ts';
import { isSafeRelativePath } from './fixture-io.ts';
import { tokenize, type Token } from './lexer.ts';
import { GeneratorError } from './errors.ts';
import { PACKAGE_NAME, PINNED_VERSION, decodeUtf8, isRecord } from './schema.ts';
import { isSensitivePath, type StaticPolicy } from './static-policy.ts';

export interface AnalysedFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface ImportEdge {
  readonly file: string;
  readonly line: number;
  readonly specifier: string;
  readonly kind: 'builtin' | 'package' | 'relative';
}

export interface StaticAnalysis {
  readonly imports: readonly ImportEdge[];
  readonly packages: readonly string[]; // imported packages, sorted
  readonly builtins: readonly string[]; // imported built-ins, sorted
  readonly failures: readonly Failure[];
}

const BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
const extOf = (p: string) => path.posix.extname(p);

function classify(specifier: string): 'builtin' | 'package' | 'relative' | 'forbidden' {
  if (specifier.startsWith('./') || specifier.startsWith('../')) return 'relative';
  if (specifier.startsWith('node:')) return 'builtin';
  if (BUILTINS.has(specifier)) return 'forbidden'; // a built-in without the node: prefix
  if (specifier.startsWith('/') || specifier.includes('\\') || specifier.includes(':')) return 'forbidden'; // path or URL
  return 'package';
}

function packageRootName(specifier: string): { name: string; subpath: boolean } {
  const parts = specifier.split('/');
  const scoped = specifier.startsWith('@');
  const name = scoped ? parts.slice(0, 2).join('/') : (parts[0] ?? '');
  return { name, subpath: parts.length > (scoped ? 2 : 1) };
}

// Resolves a relative literal against the directory of `from`. Returns undefined when it leaves the Candidate root.
export function resolveInside(from: string, relative: string): string | undefined {
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(from), relative));
  if (joined.startsWith('../') || joined === '..' || path.posix.isAbsolute(joined)) return undefined;
  return joined;
}

const ABSOLUTE = [/^\//, /^[A-Za-z]:[\\/]/, /^\\\\/, /^file:/i, /^[a-z][a-z0-9+.-]*:\/\//i];

function checkLiteral(value: string, file: string, line: number, policy: StaticPolicy, fileSet: ReadonlySet<string>, out: Failure[], code: boolean): void {
  const at = `${file}:${line}`;
  if (policy.referenceLiteralFragments.some((f) => value.includes(f))) out.push(failure('reference_path_reference', at));
  if (policy.protectedLiteralFragments.some((f) => value.includes(f))) out.push(failure('protected_path_reference', at));
  if (ABSOLUTE.some((r) => r.test(value))) out.push(failure('absolute_or_escaping_path', at));
  // In code, a string naming a forbidden global is how computed access reaches it (obj["name"]). In JSON data it is just text.
  if (code && policy.forbiddenIdentifiers.has(value)) out.push(failure('forbidden_construct', at));
  if (value.startsWith('./') || value.startsWith('../')) {
    const resolved = resolveInside(file, value);
    if (resolved === undefined) out.push(failure('absolute_or_escaping_path', at));
    else if (!fileSet.has(resolved)) out.push(failure('unresolved_relative_import', at));
  }
}

function findFromSpecifier(tokens: readonly Token[], start: number): Token | undefined {
  for (let k = start; k < tokens.length && k < start + 256; k++) {
    const t = tokens[k]!;
    if (t.kind === 'punct' && t.value === ';') return undefined;
    if (t.kind === 'id' && t.value === 'from' && tokens[k + 1]?.kind === 'str') return tokens[k + 1];
  }
  return undefined;
}

function analyseCode(file: AnalysedFile, text: string, policy: StaticPolicy, fileSet: ReadonlySet<string>, imports: ImportEdge[], out: Failure[]): void {
  let tokens: Token[];
  try {
    tokens = tokenize(text, file.path);
  } catch (error) {
    if (error instanceof GeneratorError) { out.push(error.failure); return; }
    throw error;
  }
  const allowedProcess = new Set(policy.imports.allowedProcessMembers);
  const allowedMeta = new Set(policy.imports.allowedImportMetaMembers);
  const addImport = (spec: Token) => {
    const kind = classify(spec.value);
    const at = `${file.path}:${spec.line}`;
    if (policy.referenceLiteralFragments.some((f) => spec.value.includes(f))) { out.push(failure('reference_path_reference', at)); return; }
    if (kind === 'forbidden') { out.push(failure('forbidden_import', at)); return; }
    if (kind === 'builtin' && !policy.imports.allowedBuiltinModules.includes(spec.value)) { out.push(failure('forbidden_import', at)); return; }
    if (kind === 'relative') {
      const resolved = resolveInside(file.path, spec.value);
      if (resolved === undefined) { out.push(failure('absolute_or_escaping_path', at)); return; }
      if (!fileSet.has(resolved)) { out.push(failure('unresolved_relative_import', at)); return; }
    }
    imports.push(Object.freeze({ file: file.path, line: spec.line, specifier: spec.value, kind }));
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    const at = `${file.path}:${t.line}`;
    if (t.kind === 'str') {
      // Import specifiers are checked by addImport; every other literal by checkLiteral.
      const isSpecifier = (prev?.kind === 'id' && prev.value === 'from') || (prev?.kind === 'id' && prev.value === 'import');
      if (!isSpecifier) checkLiteral(t.value, file.path, t.line, policy, fileSet, out, true);
      continue;
    }
    if (t.kind !== 'id') continue;
    if (policy.forbiddenIdentifiers.has(t.value)) { out.push(failure('forbidden_construct', at)); continue; }
    const isProperty = prev?.kind === 'punct' && (prev.value === '.' || prev.value === '?.');
    if (t.value === 'process') {
      const member = tokens[i + 2];
      if (next?.value !== '.' || member?.kind !== 'id' || !allowedProcess.has(member.value)) out.push(failure('forbidden_construct', at));
      continue;
    }
    if (t.value === 'import' && !isProperty) {
      if (next?.kind === 'punct' && next.value === '(') { out.push(failure('forbidden_construct', at)); continue; }
      if (next?.kind === 'punct' && next.value === '.') {
        const meta = tokens[i + 2];
        const dot = tokens[i + 3];
        const member = tokens[i + 4];
        if (meta?.value !== 'meta' || dot?.value !== '.' || member?.kind !== 'id' || !allowedMeta.has(member.value)) out.push(failure('forbidden_construct', at));
        continue;
      }
      if (next?.kind === 'str') { addImport(next); continue; }
      const spec = findFromSpecifier(tokens, i + 1);
      if (spec === undefined) out.push(failure('unsupported_syntax', at));
      else addImport(spec);
      continue;
    }
    if (t.value === 'export' && !isProperty && next?.kind === 'punct' && (next.value === '*' || next.value === '{')) {
      const spec = findFromSpecifier(tokens, i + 1);
      if (spec !== undefined) addImport(spec);
    }
  }
}

function walkJsonStrings(value: unknown, visit: (s: string) => void, depth = 0): void {
  if (depth > 64) return;
  if (typeof value === 'string') visit(value);
  else if (Array.isArray(value)) for (const v of value) walkJsonStrings(v, visit, depth + 1);
  else if (isRecord(value)) for (const [k, v] of Object.entries(value)) { visit(k); walkJsonStrings(v, visit, depth + 1); }
}

function analysePackageJson(file: AnalysedFile, value: unknown, policy: StaticPolicy, declared: ReadonlyMap<string, string>, out: Failure[]): void {
  const at = file.path;
  if (file.path !== 'package.json' || !isRecord(value)) { out.push(failure('dependency_manifest_invalid', at)); return; }
  for (const key of Object.keys(value)) if (!policy.packageJson.allowedKeys.has(key)) out.push(failure('dependency_manifest_invalid', `${at}#/${key}`));
  if (value.type !== policy.packageJson.requiredType) out.push(failure('dependency_manifest_invalid', `${at}#/type`));
  if (value.private !== true) out.push(failure('dependency_manifest_invalid', `${at}#/private`));
  if (typeof value.name !== 'string' || !PACKAGE_NAME.test(value.name)) out.push(failure('dependency_manifest_invalid', `${at}#/name`));
  if (typeof value.version !== 'string' || !PINNED_VERSION.test(value.version)) out.push(failure('dependency_manifest_invalid', `${at}#/version`));
  const deps = value.dependencies;
  if (!isRecord(deps)) { out.push(failure('dependency_manifest_invalid', `${at}#/dependencies`)); return; }
  const names = Object.keys(deps).sort();
  const expected = [...declared.keys()].sort();
  if (JSON.stringify(names) !== JSON.stringify(expected)) out.push(failure('undeclared_dependency', `${at}#/dependencies`));
  for (const name of names) if (deps[name] !== declared.get(name)) out.push(failure('dependency_manifest_invalid', `${at}#/dependencies/${name}`));
}

// Analyses every Candidate file. `declared` is the pinned dependency inventory (name -> exact version).
export function analyseCandidateFiles(files: readonly AnalysedFile[], policy: StaticPolicy, declared: ReadonlyMap<string, string>): StaticAnalysis {
  const out: Failure[] = [];
  const imports: ImportEdge[] = [];
  const fileSet = new Set(files.map((f) => f.path));
  let total = 0;
  if (files.length === 0 || files.length > policy.candidateFiles.maxFiles) out.push(failure('tree_too_large', '.'));
  for (const file of files) {
    total += file.bytes.length;
    if (!isSafeRelativePath(file.path)) { out.push(failure('unsafe_path', 'file')); continue; }
    if (isSensitivePath(policy, file.path)) { out.push(failure('protected_path_reference', file.path)); continue; }
    if (!policy.candidateFiles.allowedExtensions.includes(extOf(file.path))) { out.push(failure('unsupported_file_type', file.path)); continue; }
    if (file.bytes.length > policy.candidateFiles.maxFileBytes) { out.push(failure('file_too_large', file.path)); continue; }
    let text: string;
    try {
      text = decodeUtf8(file.bytes, 'unsupported_syntax', file.path);
    } catch (error) {
      if (error instanceof GeneratorError) { out.push(error.failure); continue; }
      throw error;
    }
    if (extOf(file.path) === '.json') {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        out.push(failure('unsupported_syntax', file.path));
        continue;
      }
      walkJsonStrings(value, (s) => checkLiteral(s, file.path, 1, policy, fileSet, out, false));
      if (path.posix.basename(file.path) === 'package.json') analysePackageJson(file, value, policy, declared, out);
      continue;
    }
    analyseCode(file, text, policy, fileSet, imports, out);
  }
  if (total > policy.candidateFiles.maxTotalBytes) out.push(failure('tree_too_large', '.'));
  if (!fileSet.has('package.json') && declared.size > 0) out.push(failure('dependency_manifest_invalid', 'package.json'));
  const packages = new Set<string>();
  for (const edge of imports) {
    if (edge.kind !== 'package') continue;
    const { name, subpath } = packageRootName(edge.specifier);
    if (subpath || !declared.has(name)) out.push(failure('undeclared_dependency', `${edge.file}:${edge.line}`));
    else packages.add(name);
  }
  for (const name of declared.keys()) if (!packages.has(name)) out.push(failure('unused_declared_dependency', name));
  const builtins = [...new Set(imports.filter((e) => e.kind === 'builtin').map((e) => e.specifier))].sort();
  return Object.freeze({ imports: Object.freeze(imports), packages: Object.freeze([...packages].sort()), builtins: Object.freeze(builtins), failures: Object.freeze(out) });
}
