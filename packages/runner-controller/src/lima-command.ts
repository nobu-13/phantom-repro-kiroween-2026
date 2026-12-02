// Lima command construction and result parsing (B2-P1c). Pure: no process is started here.
// Approved backend: Lima 2.2.1 + VZ (B1 Final Human Gate, APPROVED_WITH_LIMITATIONS), FRESH_VM_PER_TRIAL, parallelism 1.
// Required limitation kept: outer_host_loopback_block_not_available_on_lima_2_2_1 (networkOpts.hostLoopback exists only
// in Lima v2.3+). The untrusted-target boundary is the execution unit's network namespace (B2-P2), not the outer VM.
//
// Every command is an argv array for a closed operation set (no shell, no string concatenation of untrusted values):
//   version: limactl --version
//   list:    limactl list --json
//   create:  limactl create --tty=false --name <vm> <config.yaml>
//   start:   limactl start --tty=false <vm>
//   delete:  limactl delete --force <vm>
// The environment is built from scratch (never inherited): LIMA_HOME, HOME, a fixed PATH and LANG=C only. No
// SSH_AUTH_SOCK, proxy, cloud credential or other variable reaches limactl.
import { createHash } from 'node:crypto';
import { isPlainDataRecord } from './canonical-digest.ts';

export const LIMA_VERSION = '2.2.1' as const;
export const LIMA_VERSION_LINE = `limactl version ${LIMA_VERSION}` as const;
export const LIMA_REQUIRED_LIMITATIONS = Object.freeze(['outer_host_loopback_block_not_available_on_lima_2_2_1'] as const);
export const FIXED_PATH = '/usr/bin:/bin:/usr/sbin:/sbin' as const;
// macOS UNIX_PATH_MAX; Lima's longest socket path is <LIMA_HOME>/<vm>/ssh.sock.<16 digits> (B1 socket preflight).
export const UNIX_PATH_MAX = 104;
export const LIMA_LONGEST_SOCKET_LEAF = 'ssh.sock.1234567890123456';
export const MAX_COMMAND_OUTPUT_BYTES = 4 * 1024 * 1024;

export const LIMA_OPERATIONS = Object.freeze(['version', 'list', 'create', 'start', 'delete'] as const);
export type LimaOperation = (typeof LIMA_OPERATIONS)[number];

export interface LimaCommand {
  readonly op: LimaOperation;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

export type TransportResult =
  | { readonly status: 'EXITED'; readonly exitCode: number; readonly stdout: string; readonly stderr: string }
  | { readonly status: 'TIMED_OUT' }
  | { readonly status: 'FAILED_TO_RUN' }
  // B2 async boundary hardening: the command was interrupted by the run cancellation (never a success).
  | { readonly status: 'CANCELLED' };

// --- names and paths ---------------------------------------------------------------------------------------
// VM names are derived, never taken from input: prc-<16 hex of SHA-256(resourceId)>. The same resource id always
// gives the same name, so recovery after a crash needs only the ledger.
export const VM_NAME_PATTERN = /^prc-[0-9a-f]{16}$/;
export function vmNameFor(resourceId: string): string {
  return `prc-${createHash('sha256').update(`phantom-repro/trial-vm/v1:${resourceId}`, 'utf8').digest('hex').slice(0, 16)}`;
}

// A conservative absolute path: [A-Za-z0-9._/-] only, no empty / "." / ".." segment, no trailing slash, no leading
// "-" in any segment (a segment can never be read as an option).
const SAFE_PATH = /^(?:\/[A-Za-z0-9._][A-Za-z0-9._-]*)+$/;
export function isSafeAbsolutePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 512 || !SAFE_PATH.test(value)) return false;
  return !value.split('/').slice(1).some((s) => s === '.' || s === '..');
}

export interface LimaCommandContext {
  readonly limactlPath: string;
  readonly limaHome: string;
  readonly homeDir: string;
  readonly timeoutsMs: Readonly<Record<LimaOperation, number>>;
}

export type CommandBuild = { readonly ok: true; readonly command: LimaCommand } | { readonly ok: false; readonly rule: string };

export function socketPathFits(limaHome: string, vmName: string): boolean {
  return Buffer.byteLength(`${limaHome}/${vmName}/${LIMA_LONGEST_SOCKET_LEAF}`, 'utf8') < UNIX_PATH_MAX;
}

export function buildLimaCommand(context: LimaCommandContext, op: LimaOperation, args: { readonly vmName?: string; readonly configPath?: string } = {}): CommandBuild {
  const fail = (rule: string): CommandBuild => Object.freeze({ ok: false as const, rule });
  if (!(LIMA_OPERATIONS as readonly string[]).includes(op)) return fail('unknown_operation');
  if (!isSafeAbsolutePath(context.limactlPath) || !context.limactlPath.endsWith('/limactl')) return fail('limactl_path_unsafe');
  if (!isSafeAbsolutePath(context.limaHome)) return fail('lima_home_unsafe');
  if (!isSafeAbsolutePath(context.homeDir)) return fail('home_dir_unsafe');
  const timeoutMs = context.timeoutsMs[op];
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) return fail('timeout_invalid');
  const needsVm = op === 'create' || op === 'start' || op === 'delete';
  const keys = Object.keys(args).sort().join(',');
  const expectedKeys = op === 'create' ? 'configPath,vmName' : needsVm ? 'vmName' : '';
  if (keys !== expectedKeys) return fail('arguments_not_closed');
  if (needsVm) {
    if (typeof args.vmName !== 'string' || !VM_NAME_PATTERN.test(args.vmName)) return fail('vm_name_invalid');
    if (!socketPathFits(context.limaHome, args.vmName)) return fail('socket_path_too_long');
  }
  if (op === 'create' && (!isSafeAbsolutePath(args.configPath) || !args.configPath.endsWith('.yaml'))) return fail('config_path_unsafe');
  const l = context.limactlPath;
  const argv =
    op === 'version'
      ? [l, '--version']
      : op === 'list'
        ? [l, 'list', '--json']
        : op === 'create'
          ? [l, 'create', '--tty=false', '--name', args.vmName as string, args.configPath as string]
          : op === 'start'
            ? [l, 'start', '--tty=false', args.vmName as string]
            : [l, 'delete', '--force', args.vmName as string];
  const env = Object.freeze({ LIMA_HOME: context.limaHome, HOME: context.homeDir, PATH: FIXED_PATH, LANG: 'C' });
  return Object.freeze({ ok: true as const, command: Object.freeze({ op, argv: Object.freeze(argv), env, timeoutMs }) });
}

// --- transport results ---------------------------------------------------------------------------------------
export type CheckedResult = { readonly ok: true; readonly exitCode: number; readonly stdout: string } | { readonly ok: false; readonly rule: string };

// Fail-closed reading of whatever the transport returned. Only EXITED with an integer code and bounded string output
// is usable; TIMED_OUT, FAILED_TO_RUN, unknown statuses, extra fields and oversized output are failures.
export function checkTransportResult(result: unknown): CheckedResult {
  if (!isPlainDataRecord(result)) return { ok: false, rule: 'transport_result_malformed' };
  if (result.status === 'TIMED_OUT' || result.status === 'FAILED_TO_RUN' || result.status === 'CANCELLED')
    return Object.keys(result).length === 1 ? { ok: false, rule: `transport_${String(result.status).toLowerCase()}` } : { ok: false, rule: 'transport_result_malformed' };
  if (result.status !== 'EXITED' || Object.keys(result).sort().join(',') !== 'exitCode,status,stderr,stdout') return { ok: false, rule: 'transport_result_malformed' };
  const { exitCode, stdout, stderr } = result;
  if (typeof exitCode !== 'number' || !Number.isSafeInteger(exitCode) || exitCode < 0 || exitCode > 255) return { ok: false, rule: 'exit_code_invalid' };
  if (typeof stdout !== 'string' || typeof stderr !== 'string') return { ok: false, rule: 'output_not_text' };
  if (Buffer.byteLength(stdout, 'utf8') > MAX_COMMAND_OUTPUT_BYTES || Buffer.byteLength(stderr, 'utf8') > MAX_COMMAND_OUTPUT_BYTES) return { ok: false, rule: 'output_too_large' };
  return { ok: true, exitCode, stdout };
}

// --- `limactl list --json` ----------------------------------------------------------------------------------------
export interface ListedInstance {
  readonly name: string;
  readonly config: unknown;
}
export type InstanceList = { readonly ok: true; readonly instances: readonly ListedInstance[] } | { readonly ok: false; readonly rule: string };

// One JSON object per non-empty line, each with a string "name". Anything else is VERIFY_ERROR (never "absent").
export function parseInstanceList(stdout: string): InstanceList {
  const instances: ListedInstance[] = [];
  const names = new Set<string>();
  for (const line of stdout.split('\n')) {
    if (line.trim() === '') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { ok: false, rule: 'list_line_not_json' };
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { ok: false, rule: 'list_entry_malformed' };
    const name = (parsed as Record<string, unknown>).name;
    if (typeof name !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(name)) return { ok: false, rule: 'list_entry_name_invalid' };
    if (names.has(name)) return { ok: false, rule: 'list_entry_duplicated' };
    names.add(name);
    instances.push(Object.freeze({ name, config: (parsed as Record<string, unknown>).config }));
  }
  return { ok: true, instances: Object.freeze(instances) };
}

// --- instance configuration --------------------------------------------------------------------------------------
// The same 12 structural checks as the approved B1 check (tools/b1/lib/lima-config-check.mjs, TB-ACC-32), in the same
// order. A missing value is VERIFY_ERROR, never YES. networkOpts.hostLoopback is not checked (absent in Lima 2.2.1).
const isEmpty = (v: unknown) => v === null || (Array.isArray(v) && v.length === 0);
const get = (o: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((acc, k) => (typeof acc === 'object' && acc !== null ? (acc as Record<string, unknown>)[k] : undefined), o);
export const LIMA_CONFIG_CHECKS: readonly (readonly [string, (c: Record<string, unknown>) => unknown, (v: unknown) => boolean])[] = Object.freeze([
  ['vm_type_vz', (c) => c.vmType, (v) => v === 'vz'],
  ['arch_aarch64', (c) => c.arch, (v) => v === 'aarch64'],
  ['plain', (c) => c.plain, (v) => v === true],
  ['no_mounts', (c) => (Object.hasOwn(c, 'mounts') ? c.mounts : null), isEmpty],
  ['no_port_forwards', (c) => (Object.hasOwn(c, 'portForwards') ? c.portForwards : null), isEmpty],
  ['no_forward_agent', (c) => get(c, 'ssh', 'forwardAgent'), (v) => v === false],
  ['no_forward_x11', (c) => get(c, 'ssh', 'forwardX11'), (v) => v === false],
  ['no_load_dot_ssh_pubkeys', (c) => get(c, 'ssh', 'loadDotSSHPubKeys'), (v) => v === false],
  ['no_propagate_proxy_env', (c) => c.propagateProxyEnv, (v) => v === false],
  ['no_containerd_system', (c) => get(c, 'containerd', 'system'), (v) => v === false],
  ['no_containerd_user', (c) => get(c, 'containerd', 'user'), (v) => v === false],
  ['no_host_resolver', (c) => get(c, 'hostResolver', 'enabled'), (v) => v === false],
]);

export type ConfigCheck = { readonly ok: true } | { readonly ok: false; readonly failed: readonly string[] };

export function checkInstanceConfig(config: unknown): ConfigCheck {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return { ok: false, failed: LIMA_CONFIG_CHECKS.map(([k]) => `cfg_${k}:VERIFY_ERROR`) };
  const c = config as Record<string, unknown>;
  const failed: string[] = [];
  for (const [key, read, ok] of LIMA_CONFIG_CHECKS) {
    const v = read(c);
    if (v === undefined) failed.push(`cfg_${key}:VERIFY_ERROR`);
    else if (!ok(v)) failed.push(`cfg_${key}:NO`);
  }
  // Defence in depth beyond B1: no extra network or additional disk may be attached.
  if (Object.hasOwn(c, 'networks') && !isEmpty(c.networks)) failed.push('cfg_no_networks:NO');
  if (Object.hasOwn(c, 'additionalDisks') && !isEmpty(c.additionalDisks)) failed.push('cfg_no_additional_disks:NO');
  return failed.length === 0 ? { ok: true } : { ok: false, failed: Object.freeze(failed) };
}

// The instance configuration (B1 template, design.md §5.4). The image is the locally verified, pinned image; Lima
// verifies its digest. No mount, no port forward, no agent / X11 forwarding, no proxy propagation, no containerd, no
// host resolver, no extra network.
// Stage 2B r7 audit P1: the isolation lines every runtime-validation instance configuration must contain, and the
// digest that binds one rendered configuration (sha256 over its UTF-8 bytes, the same digest the config writer records).
export const REQUIRED_ISOLATION_LINES = Object.freeze(['plain: true', 'networks: []', 'portForwards: []', 'mounts: []', 'propagateProxyEnv: false'] as const);
export function instanceConfigDigest(text: string): string {
  return `sha256:${createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')}`;
}
export const UBUNTU_IMAGE_SHA256 = '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7' as const;
export function renderInstanceConfig(imagePath: string): string | undefined {
  if (!isSafeAbsolutePath(imagePath) || !imagePath.endsWith('.img')) return undefined;
  return [
    '# PHANTOM REPRO trial VM (B2-P1c). Rendered by the Runner Controller; values are fixed, not user supplied.',
    '# OUTER_VM_HOST_LOOPBACK_BLOCK: NOT_AVAILABLE_ON_LIMA_2_2_1 (outer_host_loopback_block_not_available_on_lima_2_2_1).',
    'vmType: vz',
    'arch: aarch64',
    'plain: true',
    'cpus: 2',
    'memory: "2GiB"',
    'disk: "8GiB"',
    'images:',
    `  - location: "${imagePath}"`,
    '    arch: aarch64',
    `    digest: "sha256:${UBUNTU_IMAGE_SHA256}"`,
    'mounts: []',
    'containerd:',
    '  system: false',
    '  user: false',
    'portForwards: []',
    'ssh:',
    '  forwardAgent: false',
    '  forwardX11: false',
    '  loadDotSSHPubKeys: false',
    'propagateProxyEnv: false',
    'networks: []',
    'hostResolver:',
    '  enabled: false',
    '',
  ].join('\n');
}
