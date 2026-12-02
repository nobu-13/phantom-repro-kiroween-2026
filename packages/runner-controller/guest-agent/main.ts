// Guest Runner Agent: the execution path inside a fresh trial VM (run as root by the pinned Node.js runtime through the
// `agent` launcher). Stage 2A: SOURCE ONLY. AGENT_EXECUTION_ENABLED is false, so every operation answers
// `agent_execution_not_enabled` before reading anything. Nothing in packages/runner-controller/src imports or ships this
// file, and no test executes it. Enabling it is a Stage 2B change with its own Policy migration and Human review.
//
// Operations (one per `shell` call, enumerated, each with the staged request file as its only argument):
//   verify-runtime  the Agent runs on the pinned runtime binary, version, platform and arch
//   install-bundle  staged files -> /phantom/app, /phantom/node_modules, /phantom/in/scenario.json after SHA-256 / size
//                   checks, normalized modes, then a full read-back with no extra entries
//   prepare-unit    cgroup v2 (memory, swap 0, pids), a network namespace with only loopback plus a counting drop route,
//                   size-limited tmpfs for /tmp and HOME; every setting is read back
//   run-trial       once per request: the fixed invocation under strace (when available), the unit cgroup, the netns and
//                   new mount / pid / ipc / uts namespaces, as an unprivileged user with the closed environment; wall
//                   limit -> TERM to the process group -> grace -> cgroup.kill; bounded stdout / stderr / trace
//   cleanup-unit    kill and remove the unit, remove the netns and the tmpfs, then print the trial response
// Facts only: the Agent never classifies a verdict, never writes a RunRecord and never fills in a value it did not see.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import {
  AGENT_OPERATIONS, GUEST_ROOTS, MAX_TRACE_BYTES, RUNTIME_IDENTITY, SAFE_ARG, cpuMaxValue, isUnder, operationResponse, parseRequest, sha256Hex,
  STAGED_REQUEST_PATH, stageDir, stagedFilePath, stagedScenarioPath, trialResponse, unitName, validateStageListing, type StageEntry, type AgentOperation, type AgentRequest, type CapturedStream, type TrialFacts,
  RV_INVOCATION, RV_NFT_RULESET, RV_ROOT, RV_WORKLOAD, nftRulesetIsPhantomEgressDrop, parseRvRequest, rvControlPlan, rvTrialResponse, validateRvStageListing, verifyRvControls,
  type RvMeasured, type RvRequest, type TrialLimits,
  parseReferenceProbeRequest, referenceProbeAgentRequest, referenceProbeTrialResponse, type ReferenceProbeRequest,
} from './protocol.ts';

export const AGENT_EXECUTION_ENABLED = false;
// Stage 2B WP4 (HD-0001): when the Agent is enabled, it serves RUNTIME_VALIDATION_1VM requests only. A Candidate /
// reference request is refused by name (candidate_or_reference_request_refused) and never reaches the Candidate path
// below, which stays in the source unchanged and unreachable. Accepting Candidate requests is denied by the Policy.
export const CANDIDATE_REQUESTS_ACCEPTED = false;
// HD-0030 WP-C C3: per-operation acceptance. AGENT_EXECUTION_ENABLED alone opens no operation: a RUNTIME_VALIDATION_1VM
// request also needs RV_REQUESTS_ACCEPTED, a REFERENCE_PROBE_1TRIAL request REFERENCE_PROBE_REQUESTS_ACCEPTED and a
// Candidate request CANDIDATE_REQUESTS_ACCEPTED. Each is false; changing one is its own Policy migration and Human
// Decision. A refused request is answered before its path is entered, and the RV and Candidate bodies are unchanged.
export const RV_REQUESTS_ACCEPTED = false;
export const REFERENCE_PROBE_REQUESTS_ACCEPTED = false;

const AGENT_DIR = '/opt/phantom/agent';
const TOOLS = Object.freeze({ ip: '/usr/sbin/ip', nft: '/usr/sbin/nft', unshare: '/usr/bin/unshare', mount: '/usr/bin/mount', umount: '/usr/bin/umount', strace: '/usr/bin/strace' });
const TOOL_ENV = Object.freeze({ PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LANG: 'C' });
const CGROUP_PARENT = '/sys/fs/cgroup/phantom';
const CGROUP2_SUPER_MAGIC = 0x63677270;
const TMPFS_MAGIC = 0x01021994;
const NFT_RULESET = 'table inet phantom {\n  counter egress {}\n  chain out {\n    type filter hook output priority 0; policy accept;\n    oifname "lo" accept\n    counter name "egress" drop\n  }\n}\n';

interface State {
  requestDigest: string;
  runtimeVerified: boolean; bundleVerified: boolean; scenarioVerified: boolean; networkDenyVerified: boolean; unitPrepared: boolean;
  traceAvailable: boolean; ran: boolean;
  result?: { started: boolean; exit: TrialFacts['exit']; stdout: string; stdoutObserved: number; stderr: string; stderrObserved: number;
    events: TrialFacts['events']; traceStarted: boolean; traceExitClean: boolean };
}

const write = (s: string) => { process.stdout.write(s); };
const diag = (token: string) => { process.stderr.write(`agent:${token}\n`); };

function noLinkPath(p: string): boolean {
  let cur = '';
  for (const part of p.split('/').slice(1)) {
    cur += `/${part}`;
    try { if (fs.lstatSync(cur).isSymbolicLink()) return false; } catch { return false; }
  }
  return true;
}

function readRegular(p: string, max: number): Buffer | undefined {
  if (!noLinkPath(p)) return undefined;
  try {
    const st = fs.lstatSync(p);
    if (!st.isFile() || st.size > max) return undefined;
    const b = fs.readFileSync(p);
    return b.length === st.size ? b : undefined;
  } catch { return undefined; }
}

function tool(file: string, args: readonly string[], input?: string): { ok: boolean; stdout: string } {
  const r = spawnSync(file, [...args], { env: { ...TOOL_ENV }, shell: false, timeout: 10_000, maxBuffer: 1024 * 1024, input, encoding: 'utf8' });
  return { ok: r.error === undefined && r.status === 0, stdout: typeof r.stdout === 'string' ? r.stdout : '' };
}

const statePath = (trialId: string) => `${GUEST_ROOTS.state}/${trialId}.json`;
function loadState(trialId: string, digest: string): State {
  const b = readRegular(statePath(trialId), 8 * 1024 * 1024);
  if (b === undefined) return { requestDigest: digest, runtimeVerified: false, bundleVerified: false, scenarioVerified: false, networkDenyVerified: false, unitPrepared: false, traceAvailable: false, ran: false };
  const s = JSON.parse(b.toString('utf8')) as State;
  // A state written for another request is never reused (a stale or substituted request).
  if (s.requestDigest !== digest) throw new Error('state_request_mismatch');
  return s;
}
function saveState(trialId: string, s: State): void {
  fs.mkdirSync(GUEST_ROOTS.state, { recursive: true, mode: 0o700 });
  const tmp = `${statePath(trialId)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600, flag: 'w' });
  fs.renameSync(tmp, statePath(trialId));
}

// lstat facts of the staging directory (never following links) for validateStageListing. The copying user is the
// user sudo was called by (SUDO_UID), which is the Lima user of `limactl shell` and `limactl copy`.
function stageRules(r: AgentRequest): readonly string[] {
  const uid = Number(process.env.SUDO_UID);
  const fact = (p: string): StageEntry => {
    const st = fs.lstatSync(p);
    return { path: p, kind: st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'directory' : st.isFile() ? 'file' : 'other', uid: st.uid, mode: st.mode & 0o7777 };
  };
  try {
    const entries: StageEntry[] = [];
    const visit = (p: string) => {
      const e = fact(p);
      entries.push(e);
      if (e.kind === 'directory' && entries.length <= 1024) for (const n of fs.readdirSync(p)) visit(`${p}/${n}`);
    };
    visit(stageDir(r.trialId));
    return validateStageListing(r.trialId, r.bundleEntries.filter((e) => e.type === 'file').length, uid, fact(GUEST_ROOTS.stageParent), entries);
  } catch { return ['stage_unreadable']; }
}

function verifyRuntime(): boolean {
  if (process.version !== RUNTIME_IDENTITY.version || process.platform !== RUNTIME_IDENTITY.platform || process.arch !== RUNTIME_IDENTITY.arch) return false;
  try { return noLinkPath(GUEST_ROOTS.node) && fs.lstatSync(GUEST_ROOTS.node).isFile() && fs.realpathSync(process.execPath) === GUEST_ROOTS.node; } catch { return false; }
}

function walk(root: string, out: string[]): boolean {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return false; }
  for (const e of entries) {
    const p = `${root}/${e.name}`;
    out.push(p);
    if (e.isSymbolicLink()) return false;
    if (e.isDirectory() && !walk(p, out)) return false;
    if (!e.isDirectory() && !e.isFile()) return false;
  }
  return true;
}

function installBundle(r: AgentRequest): { bundle: boolean; scenario: boolean; rules: string[] } {
  const rules: string[] = [];
  for (const root of [GUEST_ROOTS.app, GUEST_ROOTS.nodeModules, '/phantom/in']) if (fs.existsSync(root)) rules.push('target_root_not_fresh');
  if (rules.length > 0) return { bundle: false, scenario: false, rules };
  const files = r.bundleEntries.filter((e) => e.type === 'file');
  const staged = files.map((e, i) => ({ e, bytes: readRegular(stagedFilePath(r.trialId, i), e.size ?? 0) }));
  for (const s of staged) if (s.bytes === undefined || sha256Hex(s.bytes) !== s.e.sha256 || s.bytes.length !== s.e.size) rules.push('staged_file_mismatch');
  const scenario = readRegular(stagedScenarioPath(r.trialId), r.scenario.size);
  const scenarioOk = scenario !== undefined && sha256Hex(scenario) === r.scenario.sha256 && scenario.length === r.scenario.size;
  if (!scenarioOk) rules.push('staged_scenario_mismatch');
  if (rules.length > 0) return { bundle: false, scenario: false, rules };
  for (const e of r.bundleEntries) if (e.type === 'directory') fs.mkdirSync(e.guestPath, { recursive: true, mode: 0o755 });
  for (const s of staged) { fs.mkdirSync(s.e.guestPath.slice(0, s.e.guestPath.lastIndexOf('/')), { recursive: true, mode: 0o755 }); fs.writeFileSync(s.e.guestPath, s.bytes!, { flag: 'wx', mode: 0o600 }); }
  fs.mkdirSync('/phantom/in', { mode: 0o755 });
  fs.writeFileSync(GUEST_ROOTS.scenario, scenario!, { flag: 'wx', mode: 0o600 });
  fs.mkdirSync('/phantom/home', { recursive: true, mode: 0o755 });
  for (const s of staged) fs.chmodSync(s.e.guestPath, s.e.mode);
  fs.chmodSync(GUEST_ROOTS.scenario, 0o444);
  // Directories last, deepest first, so that files could still be created above.
  for (const e of [...r.bundleEntries].filter((x) => x.type === 'directory').sort((a, b) => b.guestPath.length - a.guestPath.length)) fs.chmodSync(e.guestPath, 0o555);
  fs.chmodSync('/phantom/in', 0o555);
  // Read-back: exactly the bundle, nothing else, same content, type and mode.
  const want = new Map(r.bundleEntries.map((e) => [e.guestPath, e] as const));
  const seen: string[] = [];
  if (!walk(GUEST_ROOTS.app, seen) || !walk(GUEST_ROOTS.nodeModules, seen)) rules.push('readback_walk_failed');
  for (const root of [GUEST_ROOTS.app, GUEST_ROOTS.nodeModules]) if (want.has(root)) seen.push(root);
  for (const p of seen) {
    const e = want.get(p);
    const st = fs.lstatSync(p);
    if (e === undefined) { rules.push('readback_unexpected_entry'); continue; }
    if ((st.mode & 0o7777) !== e.mode || (e.type === 'file') !== st.isFile()) rules.push('readback_mode_or_type');
    if (e.type === 'file' && sha256Hex(fs.readFileSync(p)) !== e.sha256) rules.push('readback_content');
  }
  if (seen.length !== want.size) rules.push('readback_entry_count');
  const sc = readRegular(GUEST_ROOTS.scenario, r.scenario.size);
  const scenarioBack = sc !== undefined && sha256Hex(sc) === r.scenario.sha256 && (fs.lstatSync(GUEST_ROOTS.scenario).mode & 0o7777) === 0o444;
  return { bundle: rules.length === 0, scenario: scenarioBack, rules };
}

// Shared by the Candidate unit and the RUNTIME_VALIDATION_1VM unit (Stage 2B WP4): every control is applied, then
// read back; a control that cannot be applied or read back fails the unit (no run).
function applyCgroup(cg: string, r: { readonly limits: TrialLimits }): string[] {
  const rules: string[] = [];
  try {
    if (fs.statfsSync('/sys/fs/cgroup').type !== CGROUP2_SUPER_MAGIC) rules.push('cgroup_v2_not_mounted');
    const controllers = fs.readFileSync('/sys/fs/cgroup/cgroup.controllers', 'utf8').split(/\s+/);
    for (const c of ['cpu', 'memory', 'pids']) if (!controllers.includes(c)) rules.push(`cgroup_controller_missing_${c}`);
    fs.mkdirSync(CGROUP_PARENT, { recursive: true });
    fs.writeFileSync('/sys/fs/cgroup/cgroup.subtree_control', '+cpu +memory +pids');
    fs.writeFileSync(`${CGROUP_PARENT}/cgroup.subtree_control`, '+cpu +memory +pids');
    fs.mkdirSync(cg);
    const cpuMax = cpuMaxValue(r.limits.cpuPercent);
    if (cpuMax === undefined) throw new Error('cpu_limit_invalid');
    const want: [string, string][] = [
      ['memory.max', String(r.limits.memoryMiB * 1024 * 1024)], ['memory.swap.max', '0'], ['memory.oom.group', '1'],
      ['pids.max', String(r.limits.pids)], ['cpu.max', cpuMax],
    ];
    for (const [f, v] of want) fs.writeFileSync(`${cg}/${f}`, v);
    for (const [f, v] of want) if (fs.readFileSync(`${cg}/${f}`, 'utf8').trim() !== v) rules.push(`cgroup_readback_mismatch_${f.replace('.', '_')}`);
    const enabled = fs.readFileSync(`${CGROUP_PARENT}/cgroup.subtree_control`, 'utf8').split(/\s+/);
    for (const c of ['cpu', 'memory', 'pids']) if (!enabled.includes(c)) rules.push(`cgroup_controller_not_delegated_${c}`);
  } catch { rules.push('cgroup_setup_failed'); }
  return rules;
}

function applyTmpfs(unitDir: string, r: { readonly limits: TrialLimits }): string[] {
  const rules: string[] = [];
  // One size-limited tmpfs for all writable state (resource-invariant.ts layout T-B: memory.max >= disk + working
  // memory); /tmp and HOME are bind mounts of its two subdirectories (unit-init.sh).
  try {
    fs.mkdirSync(`${unitDir}/w`, { recursive: true, mode: 0o700 });
    if (!tool(TOOLS.mount, ['-t', 'tmpfs', '-o', `size=${r.limits.diskMiB}m,mode=0755,nosuid,nodev`, 'tmpfs', `${unitDir}/w`]).ok) rules.push('tmpfs_mount_failed');
    else {
      // Read the tmpfs back: type and total size must be exactly the limit.
      const st = fs.statfsSync(`${unitDir}/w`);
      if (st.type !== TMPFS_MAGIC || st.blocks * st.bsize !== r.limits.diskMiB * 1024 * 1024) rules.push('tmpfs_readback_mismatch');
      for (const d of ['tmp', 'home']) fs.mkdirSync(`${unitDir}/w/${d}`, { mode: d === 'tmp' ? 0o1777 : 0o700 });
    }
    fs.chmodSync(`${unitDir}/w/tmp`, 0o1777);
    fs.chownSync(`${unitDir}/w/home`, 65534, 65534);
  } catch { rules.push('unit_dir_failed'); }
  return rules;
}

function prepareUnit(r: AgentRequest): { network: boolean; prepared: boolean; trace: boolean; rules: string[] } {
  const rules: string[] = [];
  for (const t of [TOOLS.ip, TOOLS.nft, TOOLS.unshare, TOOLS.mount, TOOLS.umount]) { try { fs.accessSync(t, fs.constants.X_OK); } catch { rules.push('tool_missing'); } }
  let trace = false;
  try { fs.accessSync(TOOLS.strace, fs.constants.X_OK); trace = true; } catch { trace = false; }
  const unit = unitName(r.trialId);
  const cg = `${CGROUP_PARENT}/${unit}`;
  rules.push(...applyCgroup(cg, r));
  let network = false;
  if (tool(TOOLS.ip, ['netns', 'add', unit]).ok && tool(TOOLS.ip, ['-n', unit, 'link', 'set', 'lo', 'up']).ok &&
    tool(TOOLS.ip, ['-n', unit, 'link', 'add', 'd0', 'type', 'dummy']).ok && tool(TOOLS.ip, ['-n', unit, 'addr', 'add', '10.255.0.2/24', 'dev', 'd0']).ok &&
    tool(TOOLS.ip, ['-n', unit, 'link', 'set', 'd0', 'up']).ok && tool(TOOLS.ip, ['-n', unit, 'route', 'add', 'default', 'dev', 'd0']).ok &&
    tool(TOOLS.ip, ['netns', 'exec', unit, TOOLS.nft, '-f', '-'], NFT_RULESET).ok) {
    const c = egressCount(unit);
    const links = tool(TOOLS.ip, ['-n', unit, '-o', 'link', 'show']).stdout.split('\n').filter((l) => l.trim() !== '').length;
    network = c === 0 && links === 2;
  }
  if (!network) rules.push('network_deny_not_verified');
  rules.push(...applyTmpfs(`${GUEST_ROOTS.unit}/${unit}`, r));
  return { network, prepared: rules.length === 0, trace, rules };
}

function egressCount(unit: string): number | undefined {
  const r = tool(TOOLS.ip, ['netns', 'exec', unit, TOOLS.nft, '-j', 'list', 'counter', 'inet', 'phantom', 'egress']);
  if (!r.ok) return undefined;
  try {
    const v = JSON.parse(r.stdout) as { nftables?: { counter?: { packets?: unknown } }[] };
    const c = v.nftables?.find((x) => x.counter !== undefined)?.counter?.packets;
    return typeof c === 'number' && Number.isSafeInteger(c) && c >= 0 ? c : undefined;
  } catch { return undefined; }
}

function readCounter(file: string, key: string): number | undefined {
  try {
    const line = fs.readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith(`${key} `));
    const n = line === undefined ? NaN : Number(line.slice(key.length + 1));
    return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  } catch { return undefined; }
}

class Bounded {
  readonly chunks: Buffer[] = [];
  kept = 0;
  observed = 0;
  readonly limit: number;
  constructor(limit: number) { this.limit = limit; }
  push(b: Buffer): void {
    this.observed += b.length;
    const room = this.limit - this.kept;
    if (room > 0) { const part = b.subarray(0, room); this.chunks.push(part); this.kept += part.length; }
  }
  value(): CapturedStream { return { kept: new Uint8Array(Buffer.concat(this.chunks)), observedBytes: this.observed }; }
}

function runTrial(r: Pick<AgentRequest, 'trialId' | 'limits'> & { readonly invocation: { readonly argv: readonly string[] } }, s: { traceAvailable: boolean; result?: State['result'] }): Promise<void> {
  const unit = unitName(r.trialId);
  const cg = `${CGROUP_PARENT}/${unit}`;
  const unitDir = `${GUEST_ROOTS.unit}/${unit}`;
  const traceFile = `${unitDir}/trace.txt`;
  const inner = [`${AGENT_DIR}/join-cgroup.sh`, cg, TOOLS.ip, 'netns', 'exec', unit, TOOLS.unshare, '--mount', '--pid', '--ipc', '--uts', '--fork', '--mount-proc',
    '--propagation', 'private', '--', `${AGENT_DIR}/unit-init.sh`, unitDir, ...r.invocation.argv];
  for (const a of inner) if (!SAFE_ARG.test(a)) return Promise.reject(new Error('argv_unsafe'));
  const argv = s.traceAvailable
    ? [TOOLS.strace, '-f', '-q', '-y', '-e', 'trace=open,openat,openat2,creat,execve,execveat', '-e', 'signal=none', '-o', traceFile, '--', ...inner]
    : inner;
  const out = new Bounded(r.limits.stdoutBytes);
  const err = new Bounded(r.limits.stderrBytes);
  const events = { cancelled: false, diskFull: false, egressAttempts: 0, oomKilled: false, outputLimitHit: false, pidsLimitHit: false, timedOut: false };
  return new Promise((resolve) => {
    const child = spawn(argv[0]!, argv.slice(1), { env: { ...TOOL_ENV }, shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let started = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      if (child.pid !== undefined) { try { process.kill(-child.pid, 'SIGTERM'); } catch { diag('term_failed'); } }
      grace = setTimeout(() => {
        try { fs.writeFileSync(`${cg}/cgroup.kill`, '1'); } catch { diag('cgroup_kill_failed'); }
        if (child.pid !== undefined) { try { process.kill(-child.pid, 'SIGKILL'); } catch { diag('kill_failed'); } }
      }, r.limits.graceMs);
    };
    const wall = setTimeout(() => { events.timedOut = true; stop(); }, r.limits.trialWallMs);
    const onCancel = () => { events.cancelled = true; stop(); };
    process.once('SIGTERM', onCancel);
    child.once('spawn', () => { started = true; });
    // More output than the limit stops the target (EC-03: RESOURCE_LIMIT(output)); the kept prefix is still reported.
    const overflow = () => { if (!events.outputLimitHit) { events.outputLimitHit = true; stop(); } };
    child.stdout.on('data', (b: Buffer) => { out.push(b); if (out.observed > out.limit) overflow(); });
    child.stderr.on('data', (b: Buffer) => { err.push(b); if (err.observed > err.limit) overflow(); });
    child.once('error', () => { diag('spawn_failed'); });
    child.once('close', (code, signal) => {
      clearTimeout(wall);
      if (grace !== undefined) clearTimeout(grace);
      process.removeListener('SIGTERM', onCancel);
      const exit: TrialFacts['exit'] = typeof code === 'number' ? { kind: 'exited', code } : typeof signal === 'string' ? { kind: 'signaled', signal } : { kind: 'not_observed' };
      events.oomKilled = (readCounter(`${cg}/memory.events`, 'oom_kill') ?? 0) > 0;
      events.pidsLimitHit = (readCounter(`${cg}/pids.events`, 'max') ?? 0) > 0;
      try { const st = fs.statfsSync(`${unitDir}/w`); events.diskFull = st.bavail === 0; } catch { diag('statfs_failed'); }
      events.egressAttempts = egressCount(unit) ?? 1; // unreadable counter: never report "no egress"
      const o = out.value();
      const e = err.value();
      s.result = { started, exit, stdout: Buffer.from(o.kept).toString('base64'), stdoutObserved: o.observedBytes, stderr: Buffer.from(e.kept).toString('base64'), stderrObserved: e.observedBytes,
        events, traceStarted: s.traceAvailable && fs.existsSync(traceFile), traceExitClean: s.traceAvailable && exit.kind !== 'not_observed' };
      resolve();
    });
  });
}

function cleanupUnit(r: Pick<AgentRequest, 'trialId'>): boolean {
  const unit = unitName(r.trialId);
  const cg = `${CGROUP_PARENT}/${unit}`;
  const unitDir = `${GUEST_ROOTS.unit}/${unit}`;
  let ok = true;
  if (fs.existsSync(cg)) {
    try { fs.writeFileSync(`${cg}/cgroup.kill`, '1'); } catch { ok = false; }
    let empty = false;
    for (let i = 0; i < 200 && !empty; i += 1) {
      empty = /populated 0/.test(fs.readFileSync(`${cg}/cgroup.events`, 'utf8'));
      if (!empty) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
    if (!empty) ok = false;
    try { fs.rmdirSync(cg); } catch { ok = false; }
  }
  if (tool(TOOLS.ip, ['netns', 'list']).stdout.split('\n').some((l) => l.split(' ')[0] === unit) && !tool(TOOLS.ip, ['netns', 'del', unit]).ok) ok = false;
  if (fs.existsSync(`${unitDir}/w`) && tool(TOOLS.mount, []).stdout.includes(` ${unitDir}/w `) && !tool(TOOLS.umount, [`${unitDir}/w`]).ok) ok = false;
  try { fs.rmSync(unitDir, { recursive: true, force: true }); } catch { ok = false; }
  return ok && !fs.existsSync(cg) && !fs.existsSync(unitDir);
}

function traceStream(r: AgentRequest): CapturedStream {
  const file = `${GUEST_ROOTS.unit}/${unitName(r.trialId)}/trace.txt`;
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile()) return { kept: new Uint8Array(), observedBytes: 0 };
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(Math.min(st.size, MAX_TRACE_BYTES));
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    return { kept: new Uint8Array(buf.subarray(0, n)), observedBytes: st.size };
  } catch { return { kept: new Uint8Array(), observedBytes: 0 }; }
}

export async function main(argv: readonly string[]): Promise<number> {
  const op = argv[2] as AgentOperation;
  const requestPath = argv[3];
  if (argv.length !== 4 || !(AGENT_OPERATIONS as readonly string[]).includes(op) || typeof requestPath !== 'string' || !SAFE_ARG.test(requestPath) ||
    !STAGED_REQUEST_PATH.test(requestPath)) { diag('usage'); return 64; }
  if (!AGENT_EXECUTION_ENABLED) { write(operationResponse(op, 'not-read', 'not-read', false, ['agent_execution_not_enabled'])); return 3; }
  if (typeof process.getuid !== 'function' || process.getuid() !== 0) { diag('not_root'); return 77; }
  const bytes = readRegular(requestPath, 1024 * 1024);
  // Stage 2B WP4: a RUNTIME_VALIDATION_1VM request goes to its own closed path; anything else is refused while Candidate
  // requests are not accepted (always, in Stage 2B).
  const rv = bytes === undefined ? undefined : parseRvRequest(new Uint8Array(bytes));
  // HD-0030: an RV request is served only while RV requests are accepted (never on AGENT_EXECUTION_ENABLED alone).
  if (rv !== undefined && rv.ok && !RV_REQUESTS_ACCEPTED) { write(operationResponse(op, 'invalid', 'invalid', false, ['rv_requests_not_accepted'])); return 65; }
  if (rv !== undefined && rv.ok) return rvMain(op, requestPath, rv.request, rv.digest);
  // HD-0030: the one fixed Reference Probe request has its own closed path, refused while probe requests are not accepted.
  const probe = bytes === undefined ? undefined : parseReferenceProbeRequest(new Uint8Array(bytes));
  if (probe !== undefined && probe.ok && !REFERENCE_PROBE_REQUESTS_ACCEPTED) { write(operationResponse(op, 'invalid', 'invalid', false, ['reference_probe_requests_not_accepted'])); return 65; }
  if (probe !== undefined && probe.ok) return probeMain(op, requestPath, probe.request, probe.digest);
  if (!CANDIDATE_REQUESTS_ACCEPTED) {
    const why = rv === undefined ? ['request_unreadable'] : rv.rules.includes('candidate_or_reference_request_refused') ? ['candidate_or_reference_request_refused'] : rv.rules;
    write(operationResponse(op, 'invalid', 'invalid', false, why));
    return 65;
  }
  const parsed = bytes === undefined ? undefined : parseRequest(new Uint8Array(bytes));
  if (parsed === undefined || !parsed.ok) { write(operationResponse(op, 'invalid', 'invalid', false, parsed === undefined ? ['request_unreadable'] : parsed.rules)); return 65; }
  const r = parsed.request;
  if (requestPath !== `${stageDir(r.trialId)}/agent-request.json`) { write(operationResponse(op, r.trialId, parsed.digest, false, ['request_path_not_for_trial'])); return 65; }
  const s = loadState(r.trialId, parsed.digest);
  const reply = (ok: boolean, rules: readonly string[]) => { saveState(r.trialId, s); write(operationResponse(op, r.trialId, parsed.digest, ok, rules)); return ok ? 0 : 1; };
  switch (op) {
    case 'verify-runtime': {
      // The staging layout is checked before anything staged is trusted (protocol.ts validateStageListing).
      const stage = stageRules(r);
      if (stage.length > 0) return reply(false, stage);
      s.runtimeVerified = verifyRuntime();
      return reply(s.runtimeVerified, s.runtimeVerified ? [] : ['runtime_not_pinned']);
    }
    case 'install-bundle': {
      if (!s.runtimeVerified) return reply(false, ['order_runtime_not_verified']);
      if (s.bundleVerified) return reply(false, ['bundle_already_installed']);
      const i = installBundle(r);
      s.bundleVerified = i.bundle; s.scenarioVerified = i.scenario;
      return reply(i.bundle && i.scenario, i.rules);
    }
    case 'prepare-unit': {
      if (!s.bundleVerified || !s.scenarioVerified) return reply(false, ['order_bundle_not_verified']);
      if (s.unitPrepared) return reply(false, ['unit_already_prepared']);
      const p = prepareUnit(r);
      s.networkDenyVerified = p.network; s.unitPrepared = p.prepared; s.traceAvailable = p.trace;
      return reply(p.prepared && p.network, p.rules);
    }
    case 'run-trial':
      // Run at most once per request digest (a replayed request never runs the target again).
      if (s.ran) return reply(false, ['trial_already_run']);
      if (!s.unitPrepared || !s.networkDenyVerified || !s.runtimeVerified) return reply(false, ['order_unit_not_prepared']);
      s.ran = true;
      saveState(r.trialId, s);
      await runTrial(r, s);
      return reply(true, []);
    case 'cleanup-unit': {
      const trace = traceStream(r);
      const removed = cleanupUnit(r);
      const res = s.result;
      const facts: TrialFacts = {
        bundleVerified: s.bundleVerified, runtimeVerified: s.runtimeVerified, scenarioVerified: s.scenarioVerified, networkDenyVerified: s.networkDenyVerified,
        started: res?.started === true,
        exit: res?.exit ?? { kind: 'not_observed' },
        stdout: { kept: new Uint8Array(Buffer.from(res?.stdout ?? '', 'base64')), observedBytes: res?.stdoutObserved ?? 0 },
        stderr: { kept: new Uint8Array(Buffer.from(res?.stderr ?? '', 'base64')), observedBytes: res?.stderrObserved ?? 0 },
        events: res?.events ?? { cancelled: false, diskFull: false, egressAttempts: 0, oomKilled: false, outputLimitHit: false, pidsLimitHit: false, timedOut: false },
        engagement: { method: 'strace', available: s.traceAvailable, started: res?.traceStarted === true, exitClean: res?.traceExitClean === true, trace },
        unitRemoved: removed,
      };
      saveState(r.trialId, s);
      write(trialResponse(r, parsed.digest, facts));
      return removed ? 0 : 1;
    }
  }
}

// --- Stage 2B WP4: the RUNTIME_VALIDATION_1VM path (the reviewed workload only) -----------------------------------
// Same order and once-only rules as the Candidate path, with its own state file. The unit gets the same cgroup and
// tmpfs controls (applyCgroup / applyTmpfs) and a network namespace whose only link is the loopback (no route, so no
// packet can leave it), plus the counting egress drop table. Every control is read back (readRvControls) after
// preparation, again right before the start (a changed control refuses the run) and again after the run; the
// response carries the configured plan, both read-backs and the measured usage separately. The Agent decides no verdict.
interface RvState {
  requestDigest: string; runtimeVerified: boolean; workloadVerified: boolean; unitPrepared: boolean; ran: boolean;
  controlsBeforeRun?: Record<string, string>; traceAvailable: false; result?: State['result'];
}
const rvStatePath = (trialId: string) => `${GUEST_ROOTS.state}/${trialId}.rv.json`;
function loadRvState(trialId: string, digest: string): RvState {
  const b = readRegular(rvStatePath(trialId), 8 * 1024 * 1024);
  if (b === undefined) return { requestDigest: digest, runtimeVerified: false, workloadVerified: false, unitPrepared: false, ran: false, traceAvailable: false };
  const st = JSON.parse(b.toString('utf8')) as RvState;
  if (st.requestDigest !== digest) throw new Error('state_request_mismatch');
  return st;
}
function saveRvState(trialId: string, st: RvState): void {
  fs.mkdirSync(GUEST_ROOTS.state, { recursive: true, mode: 0o700 });
  const tmp = `${rvStatePath(trialId)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(st), { mode: 0o600, flag: 'w' });
  fs.renameSync(tmp, rvStatePath(trialId));
}

function rvStageRules(r: RvRequest): readonly string[] {
  const uid = Number(process.env.SUDO_UID);
  const fact = (p: string): StageEntry => {
    const st = fs.lstatSync(p);
    return { path: p, kind: st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'directory' : st.isFile() ? 'file' : 'other', uid: st.uid, mode: st.mode & 0o7777 };
  };
  try {
    const entries: StageEntry[] = [];
    const visit = (p: string) => {
      const e = fact(p);
      entries.push(e);
      if (e.kind === 'directory' && entries.length <= 1024) for (const n of fs.readdirSync(p)) visit(`${p}/${n}`);
    };
    visit(stageDir(r.trialId));
    return validateRvStageListing(r.trialId, uid, fact(GUEST_ROOTS.stageParent), entries);
  } catch { return ['stage_unreadable']; }
}

// The staged workload -> RV_WORKLOAD.guestPath (0444 in a 0555 directory), only when its SHA-256 and size are the
// reviewed ones; then a read-back of the directory (exactly one entry), the mode and the content.
function installRvWorkload(r: RvRequest): string[] {
  const rules: string[] = [];
  if (fs.existsSync(RV_ROOT)) return ['target_root_not_fresh'];
  const staged = readRegular(stagedFilePath(r.trialId, 0), RV_WORKLOAD.size);
  if (staged === undefined || staged.length !== RV_WORKLOAD.size || sha256Hex(staged) !== RV_WORKLOAD.sha256) return ['staged_workload_mismatch'];
  try {
    fs.mkdirSync(RV_ROOT, { recursive: true, mode: 0o755 });
    fs.writeFileSync(RV_WORKLOAD.guestPath, staged, { flag: 'wx', mode: 0o600 });
    fs.chmodSync(RV_WORKLOAD.guestPath, 0o444);
    fs.chmodSync(RV_ROOT, 0o555);
    fs.mkdirSync('/phantom/home', { recursive: true, mode: 0o755 });
  } catch { return ['workload_install_failed']; }
  const back = readRegular(RV_WORKLOAD.guestPath, RV_WORKLOAD.size);
  if (back === undefined || sha256Hex(back) !== RV_WORKLOAD.sha256) rules.push('workload_readback_content');
  try {
    if (fs.readdirSync(RV_ROOT).join(',') !== RV_WORKLOAD.guestPath.slice(RV_ROOT.length + 1)) rules.push('workload_readback_unexpected_entry');
    if ((fs.lstatSync(RV_WORKLOAD.guestPath).mode & 0o7777) !== 0o444 || (fs.lstatSync(RV_ROOT).mode & 0o7777) !== 0o555) rules.push('workload_readback_mode');
  } catch { rules.push('workload_readback_failed'); }
  return rules;
}

function prepareRvUnit(r: RvRequest): string[] {
  const rules: string[] = [];
  for (const t of [TOOLS.ip, TOOLS.nft, TOOLS.unshare, TOOLS.mount, TOOLS.umount]) { try { fs.accessSync(t, fs.constants.X_OK); } catch { rules.push('tool_missing'); } }
  const unit = unitName(r.trialId);
  rules.push(...applyCgroup(`${CGROUP_PARENT}/${unit}`, r));
  // Loopback only: no dummy link and no route (unlike the Candidate unit), then the counting egress drop table.
  if (!(tool(TOOLS.ip, ['netns', 'add', unit]).ok && tool(TOOLS.ip, ['-n', unit, 'link', 'set', 'lo', 'up']).ok && tool(TOOLS.ip, ['netns', 'exec', unit, TOOLS.nft, '-f', '-'], RV_NFT_RULESET).ok))
    rules.push('netns_setup_failed');
  rules.push(...applyTmpfs(`${GUEST_ROOTS.unit}/${unit}`, r));
  return rules;
}

// Read-back of every planned control. A value that cannot be read is omitted (verifyRvControls: UNVERIFIABLE).
function readRvControls(r: RvRequest): Record<string, string> {
  const unit = unitName(r.trialId);
  const cg = `${CGROUP_PARENT}/${unit}`;
  const o: Record<string, string> = {};
  const file = (name: string, f: string) => { try { o[name] = fs.readFileSync(f, 'utf8').trim(); } catch { diag(`readback_${name}`); } };
  file('cgroup.cpu.max', `${cg}/cpu.max`);
  file('cgroup.memory.max', `${cg}/memory.max`);
  file('cgroup.memory.swap.max', `${cg}/memory.swap.max`);
  file('cgroup.memory.oom.group', `${cg}/memory.oom.group`);
  file('cgroup.pids.max', `${cg}/pids.max`);
  try {
    const enabled = fs.readFileSync(`${CGROUP_PARENT}/cgroup.subtree_control`, 'utf8').split(/\s+/);
    o['cgroup.controllers'] = ['cpu', 'memory', 'pids'].filter((c) => enabled.includes(c)).join(' ');
  } catch { diag('readback_controllers'); }
  try {
    const st = fs.statfsSync(`${GUEST_ROOTS.unit}/${unit}/w`);
    o['tmpfs.type'] = st.type.toString(16).padStart(8, '0');
    o['tmpfs.bytes'] = String(st.blocks * st.bsize);
  } catch { diag('readback_tmpfs'); }
  const links = tool(TOOLS.ip, ['-n', unit, '-o', 'link', 'show']);
  if (links.ok) {
    const lines = links.stdout.split('\n').filter((l) => l.trim() !== '');
    o['netns.links'] = lines.map((l) => (l.split(':')[1] ?? '').trim()).sort().join(',');
    const lo = lines.find((l) => (l.split(':')[1] ?? '').trim() === 'lo');
    o['netns.lo'] = lo !== undefined && /<[^>]*\bUP\b[^>]*>/.test(lo) ? 'UP' : 'DOWN';
  }
  const v4 = tool(TOOLS.ip, ['-n', unit, '-4', 'route', 'show', 'table', 'all']);
  const v6 = tool(TOOLS.ip, ['-n', unit, '-6', 'route', 'show', 'table', 'all']);
  // Only routes through a link other than the loopback count (the kernel adds loopback routes itself).
  if (v4.ok && v6.ok) o['netns.routes'] = [...v4.stdout.split('\n'), ...v6.stdout.split('\n')].filter((l) => l.trim() !== '' && !/\bdev lo\b/.test(l)).join('\n');
  const ruleset = tool(TOOLS.ip, ['netns', 'exec', unit, TOOLS.nft, '-j', 'list', 'ruleset']);
  if (ruleset.ok) { try { o['nft.ruleset'] = nftRulesetIsPhantomEgressDrop(JSON.parse(ruleset.stdout)) ? 'phantom-egress-drop' : 'other'; } catch { o['nft.ruleset'] = 'other'; } }
  const egress = egressCount(unit);
  if (egress !== undefined) o['nft.egress.packets'] = String(egress);
  // The run loop's own limits (runTrial) come from the validated request.
  o['run.wallMs'] = String(r.limits.trialWallMs);
  o['run.graceMs'] = String(r.limits.graceMs);
  o['run.stdoutBytes'] = String(r.limits.stdoutBytes);
  o['run.stderrBytes'] = String(r.limits.stderrBytes);
  return o;
}

// Measured usage, separate from the configured limits; null when not observable (never a filled-in value).
function rvMeasured(r: RvRequest): RvMeasured {
  const cg = `${CGROUP_PARENT}/${unitName(r.trialId)}`;
  const single = (f: string): number | null => {
    try { const n = Number(fs.readFileSync(f, 'utf8').trim()); return Number.isSafeInteger(n) && n >= 0 ? n : null; } catch { return null; }
  };
  return {
    memoryPeakBytes: single(`${cg}/memory.peak`), pidsPeak: single(`${cg}/pids.peak`), cpuUsageUsec: readCounter(`${cg}/cpu.stat`, 'usage_usec') ?? null,
    egressPackets: egressCount(unitName(r.trialId)) ?? null, oomKills: readCounter(`${cg}/memory.events`, 'oom_kill') ?? null, pidsMaxEvents: readCounter(`${cg}/pids.events`, 'max') ?? null,
  };
}

async function rvMain(op: AgentOperation, requestPath: string, r: RvRequest, digest: string): Promise<number> {
  if (requestPath !== `${stageDir(r.trialId)}/agent-request.json`) { write(operationResponse(op, r.trialId, digest, false, ['request_path_not_for_trial'])); return 65; }
  const st = loadRvState(r.trialId, digest);
  const reply = (ok: boolean, rules: readonly string[]) => { saveRvState(r.trialId, st); write(operationResponse(op, r.trialId, digest, ok, rules)); return ok ? 0 : 1; };
  const plan = rvControlPlan(r.limits);
  switch (op) {
    case 'verify-runtime': {
      const stage = rvStageRules(r);
      if (stage.length > 0) return reply(false, stage);
      st.runtimeVerified = verifyRuntime();
      return reply(st.runtimeVerified, st.runtimeVerified ? [] : ['runtime_not_pinned']);
    }
    case 'install-bundle': {
      if (!st.runtimeVerified) return reply(false, ['order_runtime_not_verified']);
      if (st.workloadVerified) return reply(false, ['workload_already_installed']);
      const rules = installRvWorkload(r);
      st.workloadVerified = rules.length === 0;
      return reply(st.workloadVerified, rules);
    }
    case 'prepare-unit': {
      if (!st.workloadVerified) return reply(false, ['order_workload_not_verified']);
      if (st.unitPrepared) return reply(false, ['unit_already_prepared']);
      const rules = prepareRvUnit(r);
      const back = readRvControls(r);
      const v = verifyRvControls(plan, back);
      st.controlsBeforeRun = back;
      st.unitPrepared = rules.length === 0 && v.verified;
      return reply(st.unitPrepared, [...rules, ...v.rules]);
    }
    case 'run-trial': {
      if (st.ran) return reply(false, ['trial_already_run']);
      if (!st.runtimeVerified || !st.workloadVerified || !st.unitPrepared) return reply(false, ['order_unit_not_prepared']);
      // The controls are read back again right before the start: a changed or unreadable control refuses the run.
      const now = readRvControls(r);
      const v = verifyRvControls(plan, now);
      st.controlsBeforeRun = now;
      if (!v.verified) return reply(false, ['controls_changed_before_run', ...v.rules]);
      st.ran = true;
      saveRvState(r.trialId, st);
      await runTrial({ trialId: r.trialId, limits: r.limits, invocation: { argv: RV_INVOCATION.argv } }, st);
      return reply(true, []);
    }
    case 'cleanup-unit': {
      const after = readRvControls(r);
      const measured = rvMeasured(r);
      const removed = cleanupUnit(r);
      const res = st.result;
      saveRvState(r.trialId, st);
      write(rvTrialResponse(r, digest, {
        runtimeVerified: st.runtimeVerified, workloadVerified: st.workloadVerified,
        controlsBeforeRun: st.controlsBeforeRun ?? {}, controlsAfterRun: after,
        started: res?.started === true,
        exit: res?.exit ?? { kind: 'not_observed' },
        stdout: { kept: new Uint8Array(Buffer.from(res?.stdout ?? '', 'base64')), observedBytes: res?.stdoutObserved ?? 0 },
        stderr: { kept: new Uint8Array(Buffer.from(res?.stderr ?? '', 'base64')), observedBytes: res?.stderrObserved ?? 0 },
        events: { timedOut: res?.events.timedOut === true, cancelled: res?.events.cancelled === true, outputLimitHit: res?.events.outputLimitHit === true },
        measured,
        unitRemoved: removed,
      }));
      return removed ? 0 : 1;
    }
  }
}

// --- HD-0030 WP-C C3: the REFERENCE_PROBE_1TRIAL path (the one fixed probe trial) ---------------------------------
// The same order and once-only rules as the Candidate path and the same install / prepare / run / cleanup steps, on the
// Candidate-shaped view of the validated probe request (the bundle entries, the scenario, the pinned invocation, the
// limits). Its own state file; its own trial response format. The Agent reports facts only and decides no verdict.
const probeStatePath = (trialId: string) => `${GUEST_ROOTS.state}/${trialId}.probe.json`;
function loadProbeState(trialId: string, digest: string): State {
  const b = readRegular(probeStatePath(trialId), 8 * 1024 * 1024);
  if (b === undefined) return { requestDigest: digest, runtimeVerified: false, bundleVerified: false, scenarioVerified: false, networkDenyVerified: false, unitPrepared: false, traceAvailable: false, ran: false };
  const s = JSON.parse(b.toString('utf8')) as State;
  if (s.requestDigest !== digest) throw new Error('state_request_mismatch');
  return s;
}
function saveProbeState(trialId: string, s: State): void {
  fs.mkdirSync(GUEST_ROOTS.state, { recursive: true, mode: 0o700 });
  const tmp = `${probeStatePath(trialId)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600, flag: 'w' });
  fs.renameSync(tmp, probeStatePath(trialId));
}

async function probeMain(op: AgentOperation, requestPath: string, p: ReferenceProbeRequest, digest: string): Promise<number> {
  const r = referenceProbeAgentRequest(p);
  if (requestPath !== `${stageDir(r.trialId)}/agent-request.json`) { write(operationResponse(op, r.trialId, digest, false, ['request_path_not_for_trial'])); return 65; }
  const s = loadProbeState(r.trialId, digest);
  const reply = (ok: boolean, rules: readonly string[]) => { saveProbeState(r.trialId, s); write(operationResponse(op, r.trialId, digest, ok, rules)); return ok ? 0 : 1; };
  switch (op) {
    case 'verify-runtime': {
      const stage = stageRules(r);
      if (stage.length > 0) return reply(false, stage);
      s.runtimeVerified = verifyRuntime();
      return reply(s.runtimeVerified, s.runtimeVerified ? [] : ['runtime_not_pinned']);
    }
    case 'install-bundle': {
      if (!s.runtimeVerified) return reply(false, ['order_runtime_not_verified']);
      if (s.bundleVerified) return reply(false, ['bundle_already_installed']);
      const i = installBundle(r);
      s.bundleVerified = i.bundle; s.scenarioVerified = i.scenario;
      return reply(i.bundle && i.scenario, i.rules);
    }
    case 'prepare-unit': {
      if (!s.bundleVerified || !s.scenarioVerified) return reply(false, ['order_bundle_not_verified']);
      if (s.unitPrepared) return reply(false, ['unit_already_prepared']);
      const u = prepareUnit(r);
      s.networkDenyVerified = u.network; s.unitPrepared = u.prepared; s.traceAvailable = u.trace;
      return reply(u.prepared && u.network, u.rules);
    }
    case 'run-trial':
      if (s.ran) return reply(false, ['trial_already_run']);
      if (!s.unitPrepared || !s.networkDenyVerified || !s.runtimeVerified) return reply(false, ['order_unit_not_prepared']);
      s.ran = true;
      saveProbeState(r.trialId, s);
      await runTrial(r, s);
      return reply(true, []);
    case 'cleanup-unit': {
      const trace = traceStream(r);
      const removed = cleanupUnit(r);
      const res = s.result;
      const facts: TrialFacts = {
        bundleVerified: s.bundleVerified, runtimeVerified: s.runtimeVerified, scenarioVerified: s.scenarioVerified, networkDenyVerified: s.networkDenyVerified,
        started: res?.started === true,
        exit: res?.exit ?? { kind: 'not_observed' },
        stdout: { kept: new Uint8Array(Buffer.from(res?.stdout ?? '', 'base64')), observedBytes: res?.stdoutObserved ?? 0 },
        stderr: { kept: new Uint8Array(Buffer.from(res?.stderr ?? '', 'base64')), observedBytes: res?.stderrObserved ?? 0 },
        events: res?.events ?? { cancelled: false, diskFull: false, egressAttempts: 0, oomKilled: false, outputLimitHit: false, pidsLimitHit: false, timedOut: false },
        engagement: { method: 'strace', available: s.traceAvailable, started: res?.traceStarted === true, exitClean: res?.traceExitClean === true, trace },
        unitRemoved: removed,
      };
      saveProbeState(r.trialId, s);
      write(referenceProbeTrialResponse(p, digest, facts));
      return removed ? 0 : 1;
    }
  }
}

if (process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === `${AGENT_DIR}/main.ts`)
  main(process.argv).then((code) => { process.exitCode = code; }, () => { diag('internal_error'); process.exitCode = 70; });
