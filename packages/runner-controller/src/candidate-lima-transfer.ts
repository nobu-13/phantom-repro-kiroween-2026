// H-14 (Human Decision: option (a)): the allowlisted Lima `copy` and `shell` operations of a Candidate run, built as
// fixed argv arrays. Construction only: nothing here runs a command, and the transfer operations are not registered with
// any transport (LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED stays false; candidate runs are refused in
// candidate-run-orchestrator.ts).
//   copy-in   <cli> copy --backend=scp -r <stagingRoot>/<trialId> <vm>:/tmp/phantom-stage-<trialId>
//             host -> guest only, one recursive copy per trial into a directory that must not exist yet
//   agent     <cli> shell --workdir / <vm> sudo -n /opt/phantom/agent/agent <operation> /tmp/phantom-stage-<trialId>/agent-request.json
// Lima v2.2.1 (copy command, pkg/copytool/scp.go, rsync.go; public source): the copy runs as the guest's Lima
// user over ssh; neither scp nor rsync -a creates missing parent directories; `auto` picks rsync when both sides have it.
// The backend is therefore fixed to scp, the parent is /tmp (exists, root-owned, sticky in a fresh VM) and the trial
// directory is created by `scp -r` itself. A pre-existing destination would nest the copy one level deeper; the Agent
// accepts only the exact layout (guest-agent/protocol.ts validateStageListing), so any other layout fails closed.
// The real behavior on the pinned image is NOT_PROVEN until Stage 2B runs it.
// The Lima CLI path, LIMA_HOME, HOME and the fixed environment come from buildLimaCommand (lima-command.ts), so the CLI
// path and the environment are validated by exactly the same rules as the B2 operations.
// The guest side of `shell` hands its arguments to a remote shell. Therefore every argument is restricted to a
// character set with no shell meaning, and only enumerated Agent operations exist. There is no free-form command.
import { buildLimaCommand, isSafeAbsolutePath, socketPathFits, VM_NAME_PATTERN, type LimaCommandContext } from './lima-command.ts';

export const GUEST_STAGE_PARENT = '/tmp' as const;
export const GUEST_STAGE_PREFIX = 'phantom-stage-' as const;
export const guestStageDir = (trialId: string) => `${GUEST_STAGE_PARENT}/${GUEST_STAGE_PREFIX}${trialId}`;
const TRIAL_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
export const GUEST_AGENT_PATH = '/opt/phantom/agent/agent' as const;
export const AGENT_OPERATIONS = Object.freeze(['verify-runtime', 'install-bundle', 'prepare-unit', 'run-trial', 'cleanup-unit'] as const);
export type AgentOperation = (typeof AGENT_OPERATIONS)[number];
export const TRANSFER_OPERATIONS = Object.freeze(['copy-in', 'agent'] as const);
export type TransferOperation = (typeof TRANSFER_OPERATIONS)[number];

const REL_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_REL_DEPTH = 4;

export interface TransferContext {
  readonly lima: LimaCommandContext;
  readonly stagingRoot: string;
  readonly timeoutsMs: Readonly<Record<TransferOperation, number>>;
}

export interface TransferCommand {
  readonly op: TransferOperation;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

export type TransferBuild = { readonly ok: true; readonly command: TransferCommand } | { readonly ok: false; readonly rule: string };

const fail = (rule: string): TransferBuild => Object.freeze({ ok: false as const, rule });

export function isSafeRelative(rel: unknown): rel is string {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > 256) return false;
  const parts = rel.split('/');
  return parts.length <= MAX_REL_DEPTH && parts.every((p) => REL_SEGMENT.test(p) && p !== '.' && p !== '..');
}

function base(ctx: TransferContext, op: TransferOperation, vmName: unknown): { readonly cli: string; readonly env: Readonly<Record<string, string>>; readonly timeoutMs: number } | string {
  const version = buildLimaCommand(ctx.lima, 'version');
  if (!version.ok) return version.rule;
  if (!isSafeAbsolutePath(ctx.stagingRoot)) return 'staging_root_unsafe';
  if (typeof vmName !== 'string' || !VM_NAME_PATTERN.test(vmName)) return 'vm_name_invalid';
  if (!socketPathFits(ctx.lima.limaHome, vmName)) return 'socket_path_too_long';
  const timeoutMs = ctx.timeoutsMs[op];
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) return 'timeout_invalid';
  return { cli: version.command.argv[0]!, env: version.command.env, timeoutMs };
}

// Host -> guest copy of one trial's staging directory. Only the trial id is variable: the host source is
// <stagingRoot>/<trialId>, the guest destination /tmp/phantom-stage-<trialId>; neither can leave its root.
export function buildCopyInCommand(ctx: TransferContext, args: { readonly vmName: string; readonly trialId: string }): TransferBuild {
  if (Object.keys(args).sort().join(',') !== 'trialId,vmName') return fail('arguments_not_closed');
  const b = base(ctx, 'copy-in', args.vmName);
  if (typeof b === 'string') return fail(b);
  if (typeof args.trialId !== 'string' || !TRIAL_ID.test(args.trialId)) return fail('trial_id_invalid');
  const hostDir = `${ctx.stagingRoot}/${args.trialId}`;
  if (!isSafeAbsolutePath(hostDir)) return fail('staged_path_outside_root');
  return Object.freeze({ ok: true as const, command: Object.freeze({ op: 'copy-in' as const,
    argv: Object.freeze([b.cli, 'copy', '--backend=scp', '-r', hostDir, `${args.vmName}:${guestStageDir(args.trialId)}`]), env: b.env, timeoutMs: b.timeoutMs }) });
}

// One enumerated Agent operation with its request file (a staged JSON document, never an inline value).
// The Lima `shell` command (Lima v2.2.1 shell command source): the words after the instance name are each quoted with
// shellescape.Quote, LEADING words containing "=" are treated as environment assignments, the joined text is quoted
// again and run as `cd / || exit 1 ; exec "$SHELL" -l -c <text>` over ssh. So the guest login shell parses the text.
// Every word built here is shell-inert (argvIsShellInert), the first guest word is `sudo` (no "="), and sudo resets the
// environment; the profile scripts of the login shell still run before sudo (NOT_PROVEN effect on the pinned image).
export function buildAgentCommand(ctx: TransferContext, args: { readonly vmName: string; readonly operation: AgentOperation; readonly trialId: string }): TransferBuild {
  if (Object.keys(args).sort().join(',') !== 'operation,trialId,vmName') return fail('arguments_not_closed');
  const b = base(ctx, 'agent', args.vmName);
  if (typeof b === 'string') return fail(b);
  if (!(AGENT_OPERATIONS as readonly string[]).includes(args.operation)) return fail('agent_operation_unknown');
  if (typeof args.trialId !== 'string' || !TRIAL_ID.test(args.trialId)) return fail('agent_request_path_unsafe');
  return Object.freeze({
    ok: true as const,
    command: Object.freeze({
      op: 'agent' as const,
      argv: Object.freeze([b.cli, 'shell', '--workdir', '/', args.vmName, 'sudo', '-n', GUEST_AGENT_PATH, args.operation, `${guestStageDir(args.trialId)}/agent-request.json`]),
      env: b.env,
      timeoutMs: b.timeoutMs,
    }),
  });
}

// Defence in depth for any argv built here: every element after the CLI path must be free of shell metacharacters.
const SAFE_ELEMENT = /^[A-Za-z0-9/._:=-]{1,512}$/;
export function argvIsShellInert(argv: readonly string[]): boolean {
  return argv.length >= 2 && argv.slice(1).every((a) => SAFE_ELEMENT.test(a));
}

// --- guest bootstrap (Stage 2B preparation; built, never run) ---------------------------------------------------------
// The Agent and the pinned runtime are not in the approved image. They arrive with the trial's staging copy under
// bootstrap/ (owned by the Lima user, so not trusted as such). Each bootstrap file is first installed as a root-owned,
// read-only copy with coreutils `install`, then its SHA-256 is read back with `sha256sum` and compared on the host with
// the digest the human authorized (guestAgentDigest / the runtime pin). Only a root-owned copy whose digest matched is
// ever run. Paths and names are a closed set; nothing variable reaches the guest shell except the trial id.
export const GUEST_AGENT_DIR = '/opt/phantom/agent' as const;
export const GUEST_INSTALL_BINARY = '/usr/bin/install' as const;
export const GUEST_SHA256SUM_BINARY = '/usr/bin/sha256sum' as const;
export const BOOTSTRAP_AGENT_FILES = Object.freeze(['agent', 'join-cgroup.sh', 'main.ts', 'protocol.ts', 'provision-runtime.sh', 'unit-init.sh'] as const);
export type BootstrapAgentFile = (typeof BOOTSTRAP_AGENT_FILES)[number];
export const BOOTSTRAP_RUNTIME_ARCHIVE = 'node-v26.13.0-linux-arm64.tar.gz' as const;
const EXECUTABLE_BOOTSTRAP = new Set<string>(['agent', 'join-cgroup.sh', 'provision-runtime.sh', 'unit-init.sh']);

function shellCommand(ctx: TransferContext, vmName: string, words: readonly string[]): TransferBuild {
  const b = base(ctx, 'agent', vmName);
  if (typeof b === 'string') return fail(b);
  const argv = Object.freeze([b.cli, 'shell', '--workdir', '/', vmName, 'sudo', '-n', ...words]);
  if (!argvIsShellInert(argv)) return fail('argv_not_shell_inert');
  return Object.freeze({ ok: true as const, command: Object.freeze({ op: 'agent' as const, argv, env: b.env, timeoutMs: b.timeoutMs }) });
}

// sudo -n /usr/bin/install -o root -g root -m 0555|0444 -D <stage>/bootstrap/<name> /opt/phantom/agent/<name>
export function buildBootstrapInstallCommand(ctx: TransferContext, args: { readonly vmName: string; readonly trialId: string; readonly file: BootstrapAgentFile }): TransferBuild {
  if (Object.keys(args).sort().join(',') !== 'file,trialId,vmName') return fail('arguments_not_closed');
  if (typeof args.trialId !== 'string' || !TRIAL_ID.test(args.trialId)) return fail('trial_id_invalid');
  if (!(BOOTSTRAP_AGENT_FILES as readonly string[]).includes(args.file)) return fail('bootstrap_file_unknown');
  const mode = EXECUTABLE_BOOTSTRAP.has(args.file) ? '0555' : '0444';
  return shellCommand(ctx, args.vmName, [GUEST_INSTALL_BINARY, '-o', 'root', '-g', 'root', '-m', mode, '-D', `${guestStageDir(args.trialId)}/bootstrap/${args.file}`, `${GUEST_AGENT_DIR}/${args.file}`]);
}

// sudo -n /usr/bin/sha256sum -- /opt/phantom/agent/<name>
export function buildBootstrapDigestCommand(ctx: TransferContext, args: { readonly vmName: string; readonly file: BootstrapAgentFile }): TransferBuild {
  if (Object.keys(args).sort().join(',') !== 'file,vmName') return fail('arguments_not_closed');
  if (!(BOOTSTRAP_AGENT_FILES as readonly string[]).includes(args.file)) return fail('bootstrap_file_unknown');
  return shellCommand(ctx, args.vmName, [GUEST_SHA256SUM_BINARY, '--', `${GUEST_AGENT_DIR}/${args.file}`]);
}

// sudo -n /opt/phantom/agent/provision-runtime.sh <stage>/bootstrap/node-v26.13.0-linux-arm64.tar.gz
// (run only after provision-runtime.sh was installed root-owned and its digest matched).
export function buildProvisionRuntimeCommand(ctx: TransferContext, args: { readonly vmName: string; readonly trialId: string }): TransferBuild {
  if (Object.keys(args).sort().join(',') !== 'trialId,vmName') return fail('arguments_not_closed');
  if (typeof args.trialId !== 'string' || !TRIAL_ID.test(args.trialId)) return fail('trial_id_invalid');
  return shellCommand(ctx, args.vmName, [`${GUEST_AGENT_DIR}/provision-runtime.sh`, `${guestStageDir(args.trialId)}/bootstrap/${BOOTSTRAP_RUNTIME_ARCHIVE}`]);
}

// Exactly one line "<64 lowercase hex>  <path>\n" for exactly the expected path; anything else is not a digest.
export function parseSha256sumLine(stdout: unknown, expectedPath: string): string | undefined {
  if (typeof stdout !== 'string' || stdout.length > 512) return undefined;
  const m = stdout.match(/^([0-9a-f]{64}) {2}(\/[A-Za-z0-9/._-]+)\n$/);
  return m !== null && m[2] === expectedPath ? m[1] : undefined;
}
