// B2 limited OS process lifecycle harness: fixed command allowlist (TEST ONLY, pure checks; nothing is executed here).
// Target of a future limited run: a disposable GitHub-hosted Ubuntu runner. Exactly two executables, by absolute path:
//   TRUE  = /usr/bin/true   (exits 0 at once)
//   SLEEP = /usr/bin/sleep  (exits 0 after its fixed argument; terminated by SIGTERM)
// The arguments are fixed per scenario (scenarios.ts); a request must match one approved command exactly. There is no
// shell (ProcessRunSpec.shell is the literal false and the binding passes argv directly), no user-provided command, no
// user script, and the environment is exactly HARNESS_ENVIRONMENT.
// Executable identity is checked before every start (assessExecutableIdentity): the path must be canonical (no symbolic
// link, realpath equal to the path), a regular file owned by root, not writable by group / others, executable, without
// setuid / setgid. Residual race (NOT_PROVEN): the binding starts the program by path, so a replacement between the check
// and the start is not excluded; on a root-owned /usr/bin of a disposable runner that requires root rights.
import path from 'node:path';
import type { ProcessRunSpec } from '../../src/index.ts';

export const FIXED_EXECUTABLES = Object.freeze({
  TRUE: Object.freeze({ id: 'TRUE' as const, file: '/usr/bin/true' }),
  SLEEP: Object.freeze({ id: 'SLEEP' as const, file: '/usr/bin/sleep' }),
});
export type FixedExecutableId = keyof typeof FIXED_EXECUTABLES;

// The complete environment of every child (nothing inherited from the harness process).
export const HARNESS_ENVIRONMENT: Readonly<Record<string, string>> = Object.freeze({ LC_ALL: 'C' });

export interface FixedCommand {
  readonly executable: FixedExecutableId;
  readonly args: readonly string[];
}

export const COMMAND_REJECTION_RULES = Object.freeze([
  'request_shape_invalid',
  'relative_path',
  'path_traversal',
  'shell_metacharacter',
  'shell_requested',
  'network_command',
  'forbidden_tool',
  'user_script',
  'executable_not_allowlisted',
  'arguments_not_fixed',
  'working_directory_not_approved',
  'environment_injection',
  'environment_not_approved',
] as const);
export type CommandRejectionRule = (typeof COMMAND_REJECTION_RULES)[number];

const SHELL_METACHARACTERS = /[;&|$`<>(){}[\]*?!~'"\\\s#=%^]/;
const NETWORK_COMMANDS = new Set(['curl', 'wget', 'nc', 'ncat', 'netcat', 'ssh', 'scp', 'sftp', 'rsync', 'ping', 'telnet', 'ftp', 'dig', 'nslookup', 'host', 'socat']);
const FORBIDDEN_TOOLS = new Set(['limactl', 'lima', 'aws', 'git', 'gh', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'env', 'sudo', 'su', 'node', 'npm', 'npx', 'python', 'python3', 'perl', 'ruby', 'kill', 'pkill', 'killall', 'xargs', 'nohup', 'setsid']);
const SCRIPT_SUFFIX = /\.(sh|bash|zsh|js|mjs|cjs|ts|py|pl|rb|command)$/i;
// Environment variables that change how a program is loaded or run.
const INJECTION_KEYS = /^(LD_|DYLD_|NODE_|BASH_ENV$|ENV$|IFS$|PATH$|SHELL$|PS4$|PYTHON|PERL|RUBY|GCONV_PATH$|MALLOC_|HOME$|TMPDIR$)/;

export interface CommandRequest {
  readonly file: unknown;
  readonly args: unknown;
  readonly env: unknown;
  readonly cwd: unknown;
  readonly shell?: unknown;
}

export type CommandCheck = { readonly ok: true } | { readonly ok: false; readonly rules: readonly CommandRejectionRule[] };

const sameArgs = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// Pure: checks a request against one approved fixed command and the approved working directory.
export function checkCommandRequest(request: CommandRequest, approved: FixedCommand, approvedCwd: string): CommandCheck {
  const rules = new Set<CommandRejectionRule>();
  const r = request as Partial<Record<keyof CommandRequest, unknown>> | null;
  if (r === null || typeof r !== 'object' || typeof r.file !== 'string' || !Array.isArray(r.args) || !r.args.every((a) => typeof a === 'string') || typeof r.env !== 'object' || r.env === null || Array.isArray(r.env))
    return { ok: false, rules: ['request_shape_invalid'] };
  const file = r.file;
  const args = r.args as string[];
  const env = r.env as Record<string, unknown>;
  if (r.shell !== undefined && r.shell !== false) rules.add('shell_requested');
  if (!file.startsWith('/')) rules.add('relative_path');
  if (file.split('/').some((s) => s === '..' || s === '.') || file.includes('//') || path.posix.normalize(file) !== file) rules.add('path_traversal');
  if (SHELL_METACHARACTERS.test(file) || file.includes('\0') || args.some((a) => SHELL_METACHARACTERS.test(a) || a.includes('\0') || a.length === 0)) rules.add('shell_metacharacter');
  const base = path.posix.basename(file);
  if (NETWORK_COMMANDS.has(base)) rules.add('network_command');
  if (FORBIDDEN_TOOLS.has(base)) rules.add('forbidden_tool');
  if (SCRIPT_SUFFIX.test(base) || args.some((a) => SCRIPT_SUFFIX.test(a) || a.startsWith('/'))) rules.add('user_script');
  const fixed = FIXED_EXECUTABLES[approved.executable];
  if (fixed === undefined || file !== fixed.file) rules.add('executable_not_allowlisted');
  if (!sameArgs(args, approved.args)) rules.add('arguments_not_fixed');
  if (r.cwd !== approvedCwd) rules.add('working_directory_not_approved');
  const keys = Object.keys(env);
  if (keys.some((k) => INJECTION_KEYS.test(k))) rules.add('environment_injection');
  const expected = Object.keys(HARNESS_ENVIRONMENT);
  if (keys.length !== expected.length || !expected.every((k) => env[k] === HARNESS_ENVIRONMENT[k])) rules.add('environment_not_approved');
  return rules.size === 0 ? { ok: true } : { ok: false, rules: Object.freeze(COMMAND_REJECTION_RULES.filter((x) => rules.has(x))) };
}

// The supervisor's spec for an approved command (the only way the harness builds a spec).
export function specForCommand(command: FixedCommand, limits: Pick<ProcessRunSpec, 'timeoutMs' | 'graceMs' | 'killReapBoundMs' | 'maxStdoutBytes' | 'maxStderrBytes'>): ProcessRunSpec {
  return Object.freeze({
    file: FIXED_EXECUTABLES[command.executable].file,
    args: Object.freeze([...command.args]),
    env: HARNESS_ENVIRONMENT,
    shell: false as const,
    stdin: 'ignore' as const,
    timeoutMs: limits.timeoutMs,
    graceMs: limits.graceMs,
    killReapBoundMs: limits.killReapBoundMs,
    maxStdoutBytes: limits.maxStdoutBytes,
    maxStderrBytes: limits.maxStderrBytes,
  });
}

// What an identity check reads (injected; the synthetic tests use fakes, a future run would use lstat / realpath).
export interface ExecutableProbe {
  realpath(file: string): string;
  lstat(file: string): { readonly isFile: boolean; readonly isSymbolicLink: boolean; readonly uid: number; readonly mode: number; readonly dev: number; readonly ino: number };
}

export const EXECUTABLE_IDENTITY_RULES = Object.freeze([
  'executable_not_allowlisted',
  'identity_unverifiable',
  'symbolic_link',
  'resolves_elsewhere',
  'not_regular_file',
  'not_root_owned',
  'writable_by_group_or_others',
  'not_executable',
  'setuid_or_setgid',
] as const);
export type ExecutableIdentityRule = (typeof EXECUTABLE_IDENTITY_RULES)[number];

export type ExecutableIdentity =
  | { readonly ok: true; readonly file: string; readonly dev: number; readonly ino: number }
  | { readonly ok: false; readonly file: string; readonly rules: readonly ExecutableIdentityRule[] };

export function assessExecutableIdentity(id: FixedExecutableId, probe: ExecutableProbe): ExecutableIdentity {
  const fixed = FIXED_EXECUTABLES[id];
  if (fixed === undefined) return { ok: false, file: String(id), rules: ['executable_not_allowlisted'] };
  const rules = new Set<ExecutableIdentityRule>();
  let st: ReturnType<ExecutableProbe['lstat']>;
  let real: string;
  try {
    st = probe.lstat(fixed.file);
    real = probe.realpath(fixed.file);
  } catch {
    return { ok: false, file: fixed.file, rules: ['identity_unverifiable'] };
  }
  if (st.isSymbolicLink) rules.add('symbolic_link');
  if (real !== fixed.file) rules.add('resolves_elsewhere');
  if (!st.isFile) rules.add('not_regular_file');
  if (st.uid !== 0) rules.add('not_root_owned');
  if ((st.mode & 0o022) !== 0) rules.add('writable_by_group_or_others');
  if ((st.mode & 0o111) === 0) rules.add('not_executable');
  if ((st.mode & 0o6000) !== 0) rules.add('setuid_or_setgid');
  if (rules.size > 0) return { ok: false, file: fixed.file, rules: Object.freeze(EXECUTABLE_IDENTITY_RULES.filter((x) => rules.has(x))) };
  return Object.freeze({ ok: true as const, file: fixed.file, dev: st.dev, ino: st.ino });
}
