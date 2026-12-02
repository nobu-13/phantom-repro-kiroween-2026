// The only file system access of the generator.
//   Reads:  a tree under packages/candidate-generator/fixtures, or under the OS temporary directory (tests place a
//           copy of a fixture there to exercise rejections). Symbolic links, special files, unsafe or sensitive names
//           and oversize trees are refused. Nothing outside the root is opened.
//   Writes: only into an existing, empty, non-symlink directory inside the OS temporary directory, with exclusive
//           creation (an existing file is never overwritten).
// Nothing read or written here is executed, imported or evaluated.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GeneratorError } from './errors.ts';
import { isSensitivePath, type StaticPolicy } from './static-policy.ts';

// The fixtures directory next to this module. HD-0023 T4: computed without throwing, so that importing this module from
// a bundle without a file module URL (a CommonJS bundle) does not fail at initialisation. Then the root is '' (not
// absolute), which acceptInputRoot refuses: reading fixtures fails closed instead of the import failing.
function moduleFixturesRoot(): string {
  try {
    const url: unknown = import.meta.url;
    if (typeof url !== 'string' || !url.startsWith('file:')) return '';
    return path.resolve(path.dirname(fileURLToPath(url)), '../fixtures');
  } catch {
    return '';
  }
}

export const FIXTURES_ROOT = moduleFixturesRoot();

export interface TreeFile {
  readonly path: string; // POSIX relative path inside the tree
  readonly bytes: Uint8Array;
}

export interface InputTreeLimits {
  readonly maxFiles: number;
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
  readonly maxDepth: number;
}

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$/;

export function isSafeRelativePath(relative: string): boolean {
  if (relative.length === 0 || relative.length > 512 || relative.startsWith('/') || relative.includes('\\')) return false;
  return relative.split('/').every((segment) => SAFE_SEGMENT.test(segment) && segment !== '.' && segment !== '..');
}

function realDirectory(dir: string): string | undefined {
  try {
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return undefined;
    return fs.realpathSync(dir);
  } catch {
    return undefined;
  }
}

function inside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function tempRoot(): string {
  return fs.realpathSync(os.tmpdir());
}

// An input root is accepted only if it is (or lies inside) the fixtures directory, or lies inside the OS temporary
// directory. Returned as a real path.
export function acceptInputRoot(root: string): string {
  if (!path.isAbsolute(root)) throw new GeneratorError('input_root_refused', 'root');
  // The root itself must be a directory, not a symlink. Containment is decided on the real path, so a symlinked parent
  // (for example macOS /var -> /private/var) cannot move the root outside the accepted locations.
  const real = realDirectory(root);
  if (real === undefined) throw new GeneratorError('input_root_refused', 'root');
  const fixtures = realDirectory(FIXTURES_ROOT);
  const accepted = (fixtures !== undefined && (real === fixtures || inside(real, fixtures))) || inside(real, tempRoot());
  if (!accepted) throw new GeneratorError('input_root_refused', 'root');
  return real;
}

// Reads every regular file of a tree. Order is sorted by path so the result is deterministic.
export function readInputTree(root: string, policy: StaticPolicy, limits: InputTreeLimits = policy.inputTrees): TreeFile[] {
  const base = acceptInputRoot(root);
  const files: TreeFile[] = [];
  let total = 0;
  const walk = (dir: string, relative: string, depth: number): void => {
    if (depth > limits.maxDepth) throw new GeneratorError('tree_too_large', relative || '.');
    for (const name of fs.readdirSync(dir).sort()) {
      const rel = relative === '' ? name : `${relative}/${name}`;
      // The sensitive-name check runs first: its failure tells the caller what to remove. The location is reported
      // only for names that are otherwise safe to print.
      if (isSensitivePath(policy, rel)) throw new GeneratorError('sensitive_path_in_input', isSafeRelativePath(rel) ? rel : 'entry');
      if (!isSafeRelativePath(rel)) throw new GeneratorError('unsafe_path', 'entry');
      const abs = path.join(dir, name);
      const stat = fs.lstatSync(abs);
      if (stat.isSymbolicLink()) throw new GeneratorError('symlink_rejected', rel);
      if (stat.isDirectory()) {
        walk(abs, rel, depth + 1);
        continue;
      }
      if (!stat.isFile()) throw new GeneratorError('unsupported_entry_type', rel);
      if (stat.size > limits.maxFileBytes) throw new GeneratorError('file_too_large', rel);
      total += stat.size;
      if (files.length + 1 > limits.maxFiles || total > limits.maxTotalBytes) throw new GeneratorError('tree_too_large', rel);
      const bytes = fs.readFileSync(abs);
      if (bytes.length !== stat.size) throw new GeneratorError('materialization_failed', rel); // changed while reading
      files.push(Object.freeze({ path: rel, bytes: new Uint8Array(bytes) }));
    }
  };
  walk(base, '', 0);
  return files;
}

// Reads one fixture file by a relative path under the fixtures directory (used for the pinned static policy).
export function readFixtureFile(relative: string): Uint8Array {
  if (!isSafeRelativePath(relative)) throw new GeneratorError('unsafe_path', relative);
  const base = acceptInputRoot(FIXTURES_ROOT);
  let current = base;
  for (const segment of relative.split('/')) {
    current = path.join(current, segment);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (stat === undefined) throw new GeneratorError('input_root_refused', relative);
    if (stat.isSymbolicLink()) throw new GeneratorError('symlink_rejected', relative);
  }
  return new Uint8Array(fs.readFileSync(current));
}

// Accepts an output directory: absolute, existing, empty, not a symlink, strictly inside the OS temporary directory.
export function acceptOutputDirectory(dir: string): string {
  if (!path.isAbsolute(dir)) throw new GeneratorError('output_location_refused', 'out');
  const real = realDirectory(dir);
  if (real === undefined || !inside(real, tempRoot())) throw new GeneratorError('output_location_refused', 'out');
  if (fs.readdirSync(real).length !== 0) throw new GeneratorError('output_location_refused', 'out');
  return real;
}

// Writes files with exclusive creation. Paths must be safe relative paths; parent directories are created inside the
// accepted directory only.
export function writeTree(dir: string, files: readonly TreeFile[]): void {
  const base = acceptOutputDirectory(dir);
  for (const file of files) {
    if (!isSafeRelativePath(file.path)) throw new GeneratorError('unsafe_path', 'output');
    const target = path.join(base, ...file.path.split('/'));
    if (!inside(target, base)) throw new GeneratorError('unsafe_path', 'output');
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
      // The parent must still resolve inside the base (no symlink was swapped in).
      const parent = fs.realpathSync(path.dirname(target));
      if (parent !== base && !inside(parent, base)) throw new GeneratorError('output_location_refused', 'output');
      fs.writeFileSync(target, file.bytes, { flag: 'wx', mode: 0o644 });
    } catch (error) {
      if (error instanceof GeneratorError) throw error;
      throw new GeneratorError('materialization_failed', file.path);
    }
  }
}
