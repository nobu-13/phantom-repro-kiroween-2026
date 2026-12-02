// Guest Runner Agent: the pure protocol side (no I/O, no process, no clock). Shipped into the guest together with
// main.ts and run there by the pinned Node.js runtime; on the host only the tests import it, to check that the Agent and
// the Controller (packages/runner-controller/src/candidate-guest-agent.ts) agree byte for byte.
// Self-contained on purpose: it imports nothing but node:crypto, because only this directory is copied into a guest.
//
// Contract (H-11, H-14, Stage 2A):
//   - the request is one canonical JSON document followed by a newline; its digest is sha256 of the canonical text;
//   - every guest path is inside an approved root; every argv element is free of shell metacharacters;
//   - responses are one JSON document on stdout; diagnostics never go to stdout;
//   - the Agent reports facts (exit, bounded streams, events, cleanup); it never decides a verdict, never writes a
//     RunRecord and never invents a measurement.
import { createHash } from 'node:crypto';

export const AGENT_REQUEST_FORMAT = 'phantom-repro/guest-agent-request/v1';
export const AGENT_RESPONSE_FORMAT = 'phantom-repro/guest-agent-response/v1';
export const AGENT_OPERATION_RESPONSE_FORMAT = 'phantom-repro/guest-agent-operation-response/v1';
export const AGENT_OPERATIONS = Object.freeze(['verify-runtime', 'install-bundle', 'prepare-unit', 'run-trial', 'cleanup-unit'] as const);
export type AgentOperation = (typeof AGENT_OPERATIONS)[number];

export const GUEST_ROOTS = Object.freeze({
  stageParent: '/tmp',
  app: '/phantom/app',
  nodeModules: '/phantom/node_modules',
  scenario: '/phantom/in/scenario.json',
  state: '/phantom/state',
  unit: '/phantom/unit',
  node: '/opt/phantom/node/bin/node',
});
export const RUNTIME_IDENTITY = Object.freeze({ version: 'v26.13.0', platform: 'linux', arch: 'arm64' });
export const INVOCATION_ENV = Object.freeze({ PATH: '/usr/bin:/bin', HOME: '/phantom/home', TMPDIR: '/tmp', LANG: 'C.UTF-8', TZ: 'UTC' });
export const MAX_REQUEST_BYTES = 1024 * 1024;
export const MAX_SCENARIO_BYTES = 65536;
export const MAX_STREAM_LIMIT_BYTES = 1024 * 1024;
export const MAX_TRACE_BYTES = 1024 * 1024;
export const MAX_TRIAL_WALL_MS = 5000;
export const SAFE_ARG = /^[A-Za-z0-9/._-]{1,256}$/;
const TRIAL_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const SHA = /^[0-9a-f]{64}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

export type Json = null | boolean | number | string | readonly Json[] | { readonly [k: string]: Json };
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

// Same canonical form as the Controller (keys sorted by UTF-16 code units, strings JSON-escaped, safe integers only, no
// null). undefined means "not canonicalizable".
export function canonicalJson(v: unknown): string | undefined {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isSafeInteger(v) ? String(v) : undefined;
  if (Array.isArray(v)) {
    const parts: string[] = [];
    for (const x of v) { const c = canonicalJson(x); if (c === undefined) return undefined; parts.push(c); }
    return `[${parts.join(',')}]`;
  }
  if (!isRecord(v)) return undefined;
  const parts: string[] = [];
  for (const k of Object.keys(v).sort()) { const c = canonicalJson(v[k]); if (c === undefined) return undefined; parts.push(`${JSON.stringify(k)}:${c}`); }
  return `{${parts.join(',')}}`;
}

export const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

export function isUnder(p: string, root: string): boolean {
  return p === root || (p.startsWith(`${root}/`) && !p.split('/').some((s) => s === '..' || s === '.') && !p.includes('//'));
}

export interface BundleEntry { readonly guestPath: string; readonly type: 'directory' | 'file'; readonly mode: number; readonly origin: string; readonly sha256?: string; readonly size?: number }
export interface TrialLimits { readonly trialWallMs: number; readonly graceMs: number; readonly stdoutBytes: number; readonly stderrBytes: number; readonly memoryMiB: number; readonly pids: number; readonly diskMiB: number; readonly cpuPercent: number }
// Same as the Controller (candidate-guest-agent.ts): layout T-B working memory and the cpu.max period.
export const WORKING_MEMORY_MIB = 96;
export const CPU_PERIOD_US = 100_000;
// Exact cgroup v2 cpu.max text; only for an integer in [25, 100] (validateRequest), otherwise undefined (never clamped).
export const cpuMaxValue = (cpuPercent: number): string | undefined =>
  Number.isSafeInteger(cpuPercent) && cpuPercent >= 25 && cpuPercent <= 100 ? `${(cpuPercent * CPU_PERIOD_US) / 100} ${CPU_PERIOD_US}` : undefined;
export interface AgentRequest {
  readonly format: string; readonly trialId: string; readonly cell: string; readonly scenarioId: string; readonly trialNumber: number;
  readonly bundleDigest: string; readonly bundleEntries: readonly BundleEntry[];
  readonly scenario: { readonly guestPath: string; readonly sha256: string; readonly size: number };
  readonly invocation: { readonly argv: readonly string[]; readonly cwd: string; readonly env: Readonly<Record<string, string>> };
  readonly limits: TrialLimits; readonly network: 'deny';
}

export type ParsedRequest = { readonly ok: true; readonly request: AgentRequest; readonly digest: string } | { readonly ok: false; readonly rules: readonly string[] };

const pos = (v: unknown, max: number) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= max;
const keys = (v: unknown, k: string) => isRecord(v) && Object.keys(v).sort().join(',') === k;

// The request must be exactly its canonical text plus one newline: no BOM, no other spacing, no duplicate keys (a
// duplicate would not survive the round trip), no field outside the schema.
export function parseRequest(bytes: Uint8Array): ParsedRequest {
  if (bytes.length === 0 || bytes.length > MAX_REQUEST_BYTES) return { ok: false, rules: ['request_size_invalid'] };
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return { ok: false, rules: ['request_not_utf8'] }; }
  let v: unknown;
  try { v = JSON.parse(text); } catch { return { ok: false, rules: ['request_not_json'] }; }
  const canonical = canonicalJson(v);
  if (canonical === undefined || `${canonical}\n` !== text) return { ok: false, rules: ['request_not_canonical'] };
  const rules = validateRequest(v);
  if (rules.length > 0) return { ok: false, rules };
  return { ok: true, request: v as AgentRequest, digest: `sha256:${sha256Hex(canonical)}` };
}

export function validateRequest(v: unknown): readonly string[] {
  const rules: string[] = [];
  if (!keys(v, 'bundleDigest,bundleEntries,cell,format,invocation,limits,network,scenario,scenarioId,trialId,trialNumber')) return ['request_schema_invalid'];
  const r = v as Record<string, unknown>;
  if (r.format !== AGENT_REQUEST_FORMAT) rules.push('request_format_unsupported');
  if (typeof r.trialId !== 'string' || !TRIAL_ID.test(r.trialId)) rules.push('trial_id_invalid');
  if (!['R0', 'R1', 'P0', 'P1'].includes(r.cell as string)) rules.push('cell_invalid');
  if (typeof r.scenarioId !== 'string' || !SAFE_ARG.test(r.scenarioId)) rules.push('scenario_id_invalid');
  if (!pos(r.trialNumber, 1000)) rules.push('trial_number_invalid');
  if (typeof r.bundleDigest !== 'string' || !DIGEST.test(r.bundleDigest)) rules.push('bundle_digest_invalid');
  if (r.network !== 'deny') rules.push('network_not_deny');
  const files: string[] = [];
  if (!Array.isArray(r.bundleEntries) || r.bundleEntries.length === 0 || r.bundleEntries.length > 512) rules.push('bundle_entries_invalid');
  else {
    const seen = new Set<string>();
    for (const e of r.bundleEntries) {
      const ok = isRecord(e) && typeof e.guestPath === 'string' && SAFE_ARG.test(e.guestPath) && (isUnder(e.guestPath, GUEST_ROOTS.app) || isUnder(e.guestPath, GUEST_ROOTS.nodeModules)) &&
        !seen.has(e.guestPath) && (e.type === 'directory' ? e.mode === 0o555 && keys(e, 'guestPath,mode,origin,type')
          : e.type === 'file' && (e.mode === 0o444 || e.mode === 0o555) && typeof e.sha256 === 'string' && SHA.test(e.sha256) && pos(e.size, 64 * 1024 * 1024) && keys(e, 'guestPath,mode,origin,sha256,size,type')) &&
        ['candidate', 'reference_app', 'dependency'].includes(e.origin as string);
      if (!ok) { rules.push('bundle_entry_invalid'); break; }
      seen.add(e.guestPath as string);
      if (e.type === 'file') files.push(e.guestPath as string);
    }
  }
  const s = r.scenario;
  if (!keys(s, 'guestPath,sha256,size') || (s as Record<string, unknown>).guestPath !== GUEST_ROOTS.scenario || !SHA.test(String((s as Record<string, unknown>).sha256)) || !pos((s as Record<string, unknown>).size, MAX_SCENARIO_BYTES))
    rules.push('scenario_invalid');
  const inv = r.invocation;
  if (!keys(inv, 'argv,cwd,env')) rules.push('invocation_invalid');
  else {
    const i = inv as Record<string, unknown>;
    const argv = i.argv;
    if (!Array.isArray(argv) || argv.length !== 3 || !argv.every((a) => typeof a === 'string' && SAFE_ARG.test(a)) || argv[0] !== GUEST_ROOTS.node ||
      typeof argv[1] !== 'string' || !argv[1].startsWith(`${GUEST_ROOTS.app}/`) || !files.includes(argv[1]) || argv[2] !== GUEST_ROOTS.scenario) rules.push('invocation_argv_invalid');
    if (i.cwd !== GUEST_ROOTS.app) rules.push('invocation_cwd_invalid');
    if (canonicalJson(i.env) !== canonicalJson(INVOCATION_ENV)) rules.push('invocation_env_invalid');
  }
  const l = r.limits;
  if (!keys(l, 'cpuPercent,diskMiB,graceMs,memoryMiB,pids,stderrBytes,stdoutBytes,trialWallMs')) rules.push('limits_invalid');
  else {
    const x = l as Record<string, number>;
    if (!pos(x.trialWallMs, MAX_TRIAL_WALL_MS) || !pos(x.graceMs, 10_000) || !pos(x.stdoutBytes, MAX_STREAM_LIMIT_BYTES) || !pos(x.stderrBytes, MAX_STREAM_LIMIT_BYTES) ||
      !pos(x.memoryMiB, 8192) || !pos(x.diskMiB, 8192) || !pos(x.pids, 4096) || (x.memoryMiB as number) < (x.diskMiB as number) + WORKING_MEMORY_MIB ||
      !pos(x.cpuPercent, 100) || (x.cpuPercent as number) < 25) rules.push('limits_invalid');
  }
  return Object.freeze(rules);
}

// Staging: one recursive `limactl copy --backend=scp -r` per trial creates /tmp/phantom-stage-<trialId> as the guest's
// Lima user (candidate-lima-transfer.ts). The i-th file entry of the bundle is staged as files/fNNN.
export const stageDir = (trialId: string) => `${GUEST_ROOTS.stageParent}/phantom-stage-${trialId}`;
export function stagedFilePath(trialId: string, index: number): string {
  return `${stageDir(trialId)}/files/f${String(index).padStart(3, '0')}`;
}
export const stagedScenarioPath = (trialId: string) => `${stageDir(trialId)}/scenario.json`;
export const stagedRequestPath = (trialId: string) => `${stageDir(trialId)}/agent-request.json`;
export const STAGED_REQUEST_PATH = /^\/tmp\/phantom-stage-([a-z0-9][a-z0-9-]{0,95})\/agent-request\.json$/;

// One lstat fact per entry under the staging directory (the directory itself included), collected without following
// links. The layout must be exactly the plan: the directory, files/, f000..f<n-1>, scenario.json, agent-request.json,
// bootstrap/ with the closed bootstrap set;
// every entry a real directory / regular file owned by the copying (Lima) user, never writable by group or others, and
// the parent /tmp a root-owned sticky directory. Anything else (a pre-existing destination that nested the copy, a
// link, an extra or missing file, a foreign owner) fails closed. Contents are checked later against SHA-256 digests.
// The bootstrap files staged with every trial (candidate-lima-transfer.ts BOOTSTRAP_AGENT_FILES + the runtime archive).
export const BOOTSTRAP_NAMES = Object.freeze(['agent', 'join-cgroup.sh', 'main.ts', 'protocol.ts', 'provision-runtime.sh', 'unit-init.sh', 'node-v26.13.0-linux-arm64.tar.gz'] as const);
export interface StageEntry { readonly path: string; readonly kind: 'directory' | 'file' | 'symlink' | 'other'; readonly uid: number; readonly mode: number }
export function validateStageListing(trialId: string, fileCount: number, copyUid: number, parent: StageEntry, entries: readonly StageEntry[]): readonly string[] {
  const rules: string[] = [];
  if (!TRIAL_ID.test(trialId) || !Number.isSafeInteger(fileCount) || fileCount < 1 || fileCount > 512 || !Number.isSafeInteger(copyUid) || copyUid <= 0) return ['stage_arguments_invalid'];
  if (parent.path !== GUEST_ROOTS.stageParent || parent.kind !== 'directory' || parent.uid !== 0 || (parent.mode & 0o1000) === 0) rules.push('stage_parent_not_root_sticky');
  const dir = stageDir(trialId);
  const want = new Map<string, 'directory' | 'file'>([[dir, 'directory'], [`${dir}/files`, 'directory'], [stagedScenarioPath(trialId), 'file'], [stagedRequestPath(trialId), 'file']]);
  for (let i = 0; i < fileCount; i += 1) want.set(stagedFilePath(trialId, i), 'file');
  want.set(`${dir}/bootstrap`, 'directory');
  for (const n of BOOTSTRAP_NAMES) want.set(`${dir}/bootstrap/${n}`, 'file');
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.path)) { rules.push('stage_entry_duplicated'); continue; }
    seen.add(e.path);
    const kind = want.get(e.path);
    if (kind === undefined) { rules.push(e.kind === 'symlink' ? 'stage_link_present' : 'stage_unexpected_entry'); continue; }
    if (e.kind !== kind) rules.push(e.kind === 'symlink' ? 'stage_link_present' : 'stage_entry_type_mismatch');
    if (e.uid !== copyUid) rules.push('stage_entry_foreign_owner');
    if ((e.mode & 0o022) !== 0) rules.push('stage_entry_group_or_other_writable');
  }
  for (const p of want.keys()) if (!seen.has(p)) rules.push('stage_entry_missing');
  return Object.freeze([...new Set(rules)]);
}
export const unitName = (trialId: string) => `pu-${sha256Hex(`phantom-repro/unit/v1:${trialId}`).slice(0, 12)}`;

// --- responses -----------------------------------------------------------------------------------------------------

export function operationResponse(operation: AgentOperation, trialId: string, requestDigest: string, ok: boolean, rules: readonly string[]): string {
  return `${JSON.stringify({ format: AGENT_OPERATION_RESPONSE_FORMAT, operation, trialId, requestDigest, ok, rules: [...rules] })}\n`;
}

export interface CapturedStream { readonly kept: Uint8Array; readonly observedBytes: number }

// Bounded stream record: at most `limit` kept bytes, the true observed count, truncated iff more was observed.
export function streamRecord(s: CapturedStream, limit: number): { base64: string; observedBytes: number; truncated: boolean } {
  const kept = s.kept.length > limit ? s.kept.subarray(0, limit) : s.kept;
  const observed = Math.max(s.observedBytes, kept.length);
  return { base64: Buffer.from(kept).toString('base64'), observedBytes: observed, truncated: observed > limit };
}

// Trace record: a prefix of the observer file. Unlike stdout / stderr (collected whole), the trace is read back from a
// file, so a short read keeps fewer bytes than the limit: truncated iff fewer bytes were kept than the file held.
export function traceRecord(s: CapturedStream): { base64: string; observedBytes: number; truncated: boolean } {
  const kept = s.kept.length > MAX_TRACE_BYTES ? s.kept.subarray(0, MAX_TRACE_BYTES) : s.kept;
  const observed = Math.max(s.observedBytes, kept.length);
  return { base64: Buffer.from(kept).toString('base64'), observedBytes: observed, truncated: observed > kept.length };
}

export interface TrialFacts {
  readonly bundleVerified: boolean; readonly runtimeVerified: boolean; readonly scenarioVerified: boolean; readonly networkDenyVerified: boolean;
  readonly started: boolean;
  readonly exit: { readonly kind: 'exited'; readonly code: number } | { readonly kind: 'signaled'; readonly signal: string } | { readonly kind: 'not_observed' };
  readonly stdout: CapturedStream; readonly stderr: CapturedStream;
  readonly events: { readonly cancelled: boolean; readonly diskFull: boolean; readonly egressAttempts: number; readonly oomKilled: boolean; readonly outputLimitHit: boolean; readonly pidsLimitHit: boolean; readonly timedOut: boolean };
  readonly engagement: { readonly method: 'strace'; readonly available: boolean; readonly started: boolean; readonly exitClean: boolean; readonly trace: CapturedStream };
  readonly unitRemoved: boolean;
}

export function trialResponse(request: AgentRequest, requestDigest: string, f: TrialFacts): string {
  // A target that never started cannot have produced output or an exit (fail-closed shape for the Controller).
  const started = f.started;
  return `${JSON.stringify({
    format: AGENT_RESPONSE_FORMAT, trialId: request.trialId, requestDigest,
    bundleVerified: f.bundleVerified, runtimeVerified: f.runtimeVerified, scenarioVerified: f.scenarioVerified, networkDenyVerified: f.networkDenyVerified,
    started,
    exit: started ? f.exit : { kind: 'not_observed' },
    stdout: streamRecord(started ? f.stdout : { kept: new Uint8Array(), observedBytes: 0 }, request.limits.stdoutBytes),
    stderr: streamRecord(started ? f.stderr : { kept: new Uint8Array(), observedBytes: 0 }, request.limits.stderrBytes),
    events: f.events,
    engagement: { method: 'strace', available: f.engagement.available, started: started && f.engagement.started, exitClean: started && f.engagement.exitClean, trace: traceRecord(started ? f.engagement.trace : { kept: new Uint8Array(), observedBytes: 0 }) },
    cleanup: { unitRemoved: f.unitRemoved },
  })}\n`;
}

// --- Stage 2B WP4: RUNTIME_VALIDATION_1VM (the reviewed synthetic workload only) ----------------------------------
// A closed request with no bundle, no scenario, no cell and no free invocation: exactly the reviewed workload v1
// (identity, SHA-256, size), exactly the Stage 2B per-trial limits, network deny. Candidate, reference or arbitrary
// executable requests are refused. The values are mirrored by the Controller (src/runtime-validation-guest.ts) and the
// tests check that both sides agree byte for byte.
export const RV_REQUEST_FORMAT = 'phantom-repro/guest-agent-rv-request/v1';
export const RV_RESPONSE_FORMAT = 'phantom-repro/guest-agent-rv-response/v1';
export const RV_OPERATION = 'RUNTIME_VALIDATION_1VM';
export const RV_ROOT = '/phantom/rv';
export const RV_WORKLOAD = Object.freeze({
  id: 'phantom-repro/runtime-validation-workload/v1',
  sha256: 'fe7702172dec028a6a449f591eabf85dfb5fd7fd86fe4c104465484fc34f705d',
  size: 4145,
  guestPath: '/phantom/rv/workload-v1.mjs',
});
// Exactly the H-02 Stage 2B per-trial limits (STAGE_2B_APPROVED_LIMITS without the run-level maxVms / maxTrials /
// runBudgetMs). No other value is accepted, lower or higher.
export const RV_TRIAL_LIMITS: TrialLimits = Object.freeze({ trialWallMs: 5000, graceMs: 1000, memoryMiB: 512, diskMiB: 64, pids: 128, stdoutBytes: 65536, stderrBytes: 65536, cpuPercent: 100 });
// The fixed invocation: the pinned runtime on the installed workload, no argument, an empty environment (unit-init.sh).
export const RV_INVOCATION = Object.freeze({ argv: Object.freeze([GUEST_ROOTS.node, RV_WORKLOAD.guestPath]), cwd: RV_ROOT, env: Object.freeze({}) });

export interface RvRequest {
  readonly format: string; readonly operation: string; readonly trialId: string;
  readonly workload: typeof RV_WORKLOAD; readonly limits: TrialLimits; readonly network: 'deny';
}
export type ParsedRvRequest = { readonly ok: true; readonly request: RvRequest; readonly digest: string } | { readonly ok: false; readonly rules: readonly string[] };

const CANDIDATE_FIELDS = ['bundleDigest', 'bundleEntries', 'cell', 'scenario', 'scenarioId', 'trialNumber', 'invocation'];

export function validateRvRequest(v: unknown): readonly string[] {
  if (isRecord(v) && CANDIDATE_FIELDS.some((k) => Object.hasOwn(v, k))) return ['candidate_or_reference_request_refused'];
  if (!keys(v, 'format,limits,network,operation,trialId,workload')) return ['rv_request_schema_invalid'];
  const r = v as Record<string, unknown>;
  const rules: string[] = [];
  if (r.format !== RV_REQUEST_FORMAT) rules.push('rv_request_format_unsupported');
  if (r.operation !== RV_OPERATION) rules.push('rv_operation_not_runtime_validation');
  if (typeof r.trialId !== 'string' || !TRIAL_ID.test(r.trialId)) rules.push('trial_id_invalid');
  if (canonicalJson(r.workload) !== canonicalJson(RV_WORKLOAD)) rules.push('rv_workload_not_reviewed');
  if (canonicalJson(r.limits) !== canonicalJson(RV_TRIAL_LIMITS)) rules.push('rv_limits_not_stage2b_approved');
  if (r.network !== 'deny') rules.push('network_not_deny');
  return Object.freeze(rules);
}

// Same canonical framing as parseRequest; a Candidate request (any Candidate field) is refused by name.
export function parseRvRequest(bytes: Uint8Array): ParsedRvRequest {
  if (bytes.length === 0 || bytes.length > MAX_REQUEST_BYTES) return { ok: false, rules: ['request_size_invalid'] };
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return { ok: false, rules: ['request_not_utf8'] }; }
  let v: unknown;
  try { v = JSON.parse(text); } catch { return { ok: false, rules: ['request_not_json'] }; }
  const canonical = canonicalJson(v);
  if (canonical === undefined || `${canonical}\n` !== text) return { ok: false, rules: ['request_not_canonical'] };
  const rules = validateRvRequest(v);
  if (rules.length > 0) return { ok: false, rules };
  return { ok: true, request: v as RvRequest, digest: `sha256:${sha256Hex(canonical)}` };
}

// The staged layout of an RV trial: the directory, files/f000 (the workload), agent-request.json and the closed
// bootstrap set; no scenario, no other file. Same ownership and mode rules as validateStageListing.
export function validateRvStageListing(trialId: string, copyUid: number, parent: StageEntry, entries: readonly StageEntry[]): readonly string[] {
  const rules: string[] = [];
  if (!TRIAL_ID.test(trialId) || !Number.isSafeInteger(copyUid) || copyUid <= 0) return ['stage_arguments_invalid'];
  if (parent.path !== GUEST_ROOTS.stageParent || parent.kind !== 'directory' || parent.uid !== 0 || (parent.mode & 0o1000) === 0) rules.push('stage_parent_not_root_sticky');
  const dir = stageDir(trialId);
  const want = new Map<string, 'directory' | 'file'>([[dir, 'directory'], [`${dir}/files`, 'directory'], [stagedFilePath(trialId, 0), 'file'], [stagedRequestPath(trialId), 'file'], [`${dir}/bootstrap`, 'directory']]);
  for (const n of BOOTSTRAP_NAMES) want.set(`${dir}/bootstrap/${n}`, 'file');
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.path)) { rules.push('stage_entry_duplicated'); continue; }
    seen.add(e.path);
    const kind = want.get(e.path);
    if (kind === undefined) { rules.push(e.kind === 'symlink' ? 'stage_link_present' : 'stage_unexpected_entry'); continue; }
    if (e.kind !== kind) rules.push(e.kind === 'symlink' ? 'stage_link_present' : 'stage_entry_type_mismatch');
    if (e.uid !== copyUid) rules.push('stage_entry_foreign_owner');
    if ((e.mode & 0o022) !== 0) rules.push('stage_entry_group_or_other_writable');
  }
  for (const p of want.keys()) if (!seen.has(p)) rules.push('stage_entry_missing');
  return Object.freeze([...new Set(rules)]);
}

// The controls of one RV unit and their exact expected read-back values, from the approved limits only.
//   cgroup   cpu.max, memory.max, memory.swap.max, memory.oom.group, pids.max, the delegated controllers
//   tmpfs    the unit tmpfs type and total size (diskMiB), mounted nosuid,nodev
//   network  a network namespace whose only link is the loopback (UP), and the counting egress drop table loaded with
//            a zero counter (no route exists, so no packet can leave the namespace at all)
//   run      wall limit, grace, stdout / stderr kept bytes (enforced by the Agent's run loop)
export interface RvControl { readonly name: string; readonly expected: string }
export const RV_CONTROL_NAMES = Object.freeze(['cgroup.cpu.max', 'cgroup.memory.max', 'cgroup.memory.swap.max', 'cgroup.memory.oom.group', 'cgroup.pids.max', 'cgroup.controllers',
  'tmpfs.type', 'tmpfs.bytes', 'netns.links', 'netns.lo', 'netns.routes', 'nft.ruleset', 'nft.egress.packets', 'run.wallMs', 'run.graceMs', 'run.stdoutBytes', 'run.stderrBytes'] as const);
export const TMPFS_MAGIC_HEX = '01021994';
export const RV_NFT_RULESET = 'table inet phantom {\n  counter egress {}\n  chain out {\n    type filter hook output priority 0; policy accept;\n    oifname "lo" accept\n    counter name "egress" drop\n  }\n}\n';

export function rvControlPlan(limits: TrialLimits): readonly RvControl[] | undefined {
  if (canonicalJson(limits) !== canonicalJson(RV_TRIAL_LIMITS)) return undefined;
  const cpu = cpuMaxValue(limits.cpuPercent);
  if (cpu === undefined) return undefined;
  const values: Record<(typeof RV_CONTROL_NAMES)[number], string> = {
    'cgroup.cpu.max': cpu, 'cgroup.memory.max': String(limits.memoryMiB * 1024 * 1024), 'cgroup.memory.swap.max': '0', 'cgroup.memory.oom.group': '1',
    'cgroup.pids.max': String(limits.pids), 'cgroup.controllers': 'cpu memory pids',
    'tmpfs.type': TMPFS_MAGIC_HEX, 'tmpfs.bytes': String(limits.diskMiB * 1024 * 1024),
    'netns.links': 'lo', 'netns.lo': 'UP', 'netns.routes': '', 'nft.ruleset': 'phantom-egress-drop', 'nft.egress.packets': '0',
    'run.wallMs': String(limits.trialWallMs), 'run.graceMs': String(limits.graceMs), 'run.stdoutBytes': String(limits.stdoutBytes), 'run.stderrBytes': String(limits.stderrBytes),
  };
  return Object.freeze(RV_CONTROL_NAMES.map((name) => Object.freeze({ name, expected: values[name] })));
}

export type RvControlStatus = 'VERIFIED' | 'MISMATCH' | 'UNVERIFIABLE';
export interface RvControlCheck { readonly name: string; readonly expected: string; readonly observed: string | null; readonly status: RvControlStatus }
// Read-back verification: every planned control must have been observed and equal its expected value. A control that
// was not observed (unsupported, unreadable, missing) is UNVERIFIABLE; an unexpected observed name is refused.
export function verifyRvControls(plan: readonly RvControl[] | undefined, observed: unknown): { readonly verified: boolean; readonly controls: readonly RvControlCheck[]; readonly rules: readonly string[] } {
  if (plan === undefined) return Object.freeze({ verified: false, controls: Object.freeze([]), rules: Object.freeze(['control_plan_unavailable']) });
  const o = (isRecord(observed) ? observed : {}) as Record<string, unknown>;
  const rules: string[] = [];
  if (!isRecord(observed)) rules.push('control_readback_absent');
  for (const k of Object.keys(o)) if (!plan.some((c) => c.name === k)) rules.push('control_readback_unexpected');
  const controls = plan.map((c) => {
    const v = o[c.name];
    const observedValue = typeof v === 'string' ? v : null;
    const status: RvControlStatus = observedValue === null ? 'UNVERIFIABLE' : observedValue === c.expected ? 'VERIFIED' : 'MISMATCH';
    if (status !== 'VERIFIED') rules.push(`control_${status === 'MISMATCH' ? 'mismatch' : 'unverifiable'}:${c.name}`);
    return Object.freeze({ name: c.name, expected: c.expected, observed: observedValue, status });
  });
  return Object.freeze({ verified: rules.length === 0, controls: Object.freeze(controls), rules: Object.freeze([...new Set(rules)]) });
}

// Measured usage of the unit, kept apart from the configured limits. null = not observed (never a filled-in value).
export interface RvMeasured { readonly memoryPeakBytes: number | null; readonly pidsPeak: number | null; readonly cpuUsageUsec: number | null; readonly egressPackets: number | null; readonly oomKills: number | null; readonly pidsMaxEvents: number | null }
export interface RvTrialFacts {
  readonly runtimeVerified: boolean; readonly workloadVerified: boolean;
  readonly controlsBeforeRun: unknown; readonly controlsAfterRun: unknown;
  readonly started: boolean;
  readonly exit: { readonly kind: 'exited'; readonly code: number } | { readonly kind: 'signaled'; readonly signal: string } | { readonly kind: 'not_observed' };
  readonly stdout: CapturedStream; readonly stderr: CapturedStream;
  readonly events: { readonly timedOut: boolean; readonly cancelled: boolean; readonly outputLimitHit: boolean };
  readonly measured: RvMeasured;
  readonly unitRemoved: boolean;
}
export function rvTrialResponse(request: RvRequest, requestDigest: string, f: RvTrialFacts): string {
  const plan = rvControlPlan(request.limits);
  const started = f.started;
  return `${JSON.stringify({
    format: RV_RESPONSE_FORMAT, operation: RV_OPERATION, trialId: request.trialId, requestDigest,
    runtimeVerified: f.runtimeVerified, workloadVerified: f.workloadVerified,
    controls: { configured: plan ?? [], beforeRun: verifyRvControls(plan, f.controlsBeforeRun), afterRun: verifyRvControls(plan, f.controlsAfterRun) },
    started,
    exit: started ? f.exit : { kind: 'not_observed' },
    stdout: streamRecord(started ? f.stdout : { kept: new Uint8Array(), observedBytes: 0 }, request.limits.stdoutBytes),
    stderr: streamRecord(started ? f.stderr : { kept: new Uint8Array(), observedBytes: 0 }, request.limits.stderrBytes),
    events: f.events,
    measured: f.measured,
    cleanup: { unitRemoved: f.unitRemoved },
  })}\n`;
}

// The loaded egress table, read back with `nft -j list ruleset` in the unit namespace: exactly one table inet phantom
// with the egress counter and one output-hook chain (policy accept) whose rules are, in order, `oifname "lo" accept`
// and `counter name "egress" drop`. Anything else (missing, extra table / chain / rule, other hook) is not the table.
export function nftRulesetIsPhantomEgressDrop(json: unknown): boolean {
  if (!isRecord(json) || !Array.isArray(json.nftables)) return false;
  const items = (json.nftables as unknown[]).filter((x) => !(isRecord(x) && Object.hasOwn(x, 'metainfo')));
  const tables = items.filter((x) => isRecord(x) && Object.hasOwn(x, 'table'));
  const counters = items.filter((x) => isRecord(x) && Object.hasOwn(x, 'counter'));
  const chains = items.filter((x) => isRecord(x) && Object.hasOwn(x, 'chain'));
  const rules = items.filter((x) => isRecord(x) && Object.hasOwn(x, 'rule'));
  if (items.length !== tables.length + counters.length + chains.length + rules.length) return false;
  const t = tables.length === 1 ? (tables[0] as Record<string, Record<string, unknown>>).table : undefined;
  if (t === undefined || t.family !== 'inet' || t.name !== 'phantom') return false;
  const c = counters.length === 1 ? (counters[0] as Record<string, Record<string, unknown>>).counter : undefined;
  if (c === undefined || c.family !== 'inet' || c.table !== 'phantom' || c.name !== 'egress') return false;
  const ch = chains.length === 1 ? (chains[0] as Record<string, Record<string, unknown>>).chain : undefined;
  if (ch === undefined || ch.family !== 'inet' || ch.table !== 'phantom' || ch.name !== 'out' || ch.type !== 'filter' || ch.hook !== 'output' || ch.prio !== 0 || ch.policy !== 'accept') return false;
  if (rules.length !== 2) return false;
  const expr = (x: unknown) => JSON.stringify((x as { rule: Record<string, unknown> }).rule.expr);
  const inChain = rules.every((x) => { const r = (x as { rule: Record<string, unknown> }).rule; return r.family === 'inet' && r.table === 'phantom' && r.chain === 'out'; });
  return inChain && expr(rules[0]) === JSON.stringify([{ match: { op: '==', left: { meta: { key: 'oifname' } }, right: 'lo' } }, { accept: null }]) &&
    expr(rules[1]) === JSON.stringify([{ counter: 'egress' }, { drop: null }]);
}

// --- HD-0030 WP-C C3: REFERENCE_PROBE_1TRIAL (the one fixed Reference Probe trial) -------------------------------
// A closed request for exactly one trial of the fixed probe: the real OSS case strip-final-newline 4.0.0, cell R1,
// scenario ctl-plain, trial 1, purpose ENVIRONMENT_PROBE_ONLY. The request carries the whole R1 reference bundle record;
// the Agent recomputes its canonical digest and compares it with the request and with the pin below, so neither the
// bundle entries nor the digest can be substituted. Scenario, invocation, limits and cell are pinned as well; the Candidate
// shape fields (entries, scenario, invocation, limits, network) are then checked by the same rules as a Candidate
// request (validateRequest). The values are mirrored by the Controller (src/reference-probe-request.ts) and the tests
// check that both sides agree byte for byte. Accepting such a request is a separate switch in main.ts
// (REFERENCE_PROBE_REQUESTS_ACCEPTED, false).
export const REFERENCE_PROBE_REQUEST_FORMAT = 'phantom-repro/guest-agent-reference-probe-request/v1';
export const REFERENCE_PROBE_RESPONSE_FORMAT = 'phantom-repro/guest-agent-reference-probe-response/v1';
export const REFERENCE_PROBE_OPERATION = 'REFERENCE_PROBE_1TRIAL';
export const REFERENCE_PROBE_PURPOSE = 'ENVIRONMENT_PROBE_ONLY';
export const REFERENCE_BUNDLE_FORMAT = 'phantom-repro/reference-runtime-bundle/v1';
export const REFERENCE_PROBE_GUEST_PIN = Object.freeze({
  cell: 'R1',
  scenarioId: 'ctl-plain',
  trialNumber: 1,
  bundleDigest: 'sha256:ef6eda9adcfa179fbfef464182e6e2ffb863327bfa0bd60d5631c4e643e6e69e',
  scenarioSha256: '2fcdcdfff36cb41a88cf346e5f46049e1228aa15081709ee8341785530bc046a',
  scenarioSize: 18,
  invocation: Object.freeze({ argv: Object.freeze([GUEST_ROOTS.node, `${GUEST_ROOTS.app}/run-harness.js`, GUEST_ROOTS.scenario]), cwd: GUEST_ROOTS.app, env: INVOCATION_ENV }),
  // Exactly the H-02 per-trial limits (the same values as RV_TRIAL_LIMITS); no other value, lower or higher.
  limits: RV_TRIAL_LIMITS,
});
const REFERENCE_PROBE_REQUEST_KEYS = 'bundle,bundleDigest,cell,format,invocation,limits,network,operation,probeBindingDigest,purpose,scenario,scenarioId,trialId,trialNumber';
const REFERENCE_BUNDLE_KEYS = 'cell,dependency,entries,format,referenceAppSnapshotDigest,side';

export interface ReferenceProbeRequest {
  readonly format: string; readonly operation: string; readonly purpose: string; readonly probeBindingDigest: string;
  readonly trialId: string; readonly cell: string; readonly scenarioId: string; readonly trialNumber: number;
  readonly bundleDigest: string;
  readonly bundle: { readonly format: string; readonly side: string; readonly cell: string; readonly referenceAppSnapshotDigest: string; readonly dependency: Json; readonly entries: readonly BundleEntry[] };
  readonly scenario: AgentRequest['scenario']; readonly invocation: AgentRequest['invocation']; readonly limits: TrialLimits; readonly network: 'deny';
}
export type ParsedReferenceProbeRequest = { readonly ok: true; readonly request: ReferenceProbeRequest; readonly digest: string } | { readonly ok: false; readonly rules: readonly string[] };

// The Candidate-shaped view of a probe request: the fields the shared install / prepare / run / cleanup steps read.
export function referenceProbeAgentRequest(r: ReferenceProbeRequest): AgentRequest {
  return {
    format: AGENT_REQUEST_FORMAT, trialId: r.trialId, cell: r.cell, scenarioId: r.scenarioId, trialNumber: r.trialNumber, bundleDigest: r.bundleDigest,
    bundleEntries: r.bundle.entries, scenario: r.scenario, invocation: r.invocation, limits: r.limits, network: r.network,
  };
}

export function validateReferenceProbeRequest(v: unknown): readonly string[] {
  if (!keys(v, REFERENCE_PROBE_REQUEST_KEYS)) return ['reference_probe_request_schema_invalid'];
  const r = v as Record<string, unknown>;
  const rules: string[] = [];
  if (r.format !== REFERENCE_PROBE_REQUEST_FORMAT) rules.push('reference_probe_request_format_unsupported');
  if (r.operation !== REFERENCE_PROBE_OPERATION) rules.push('reference_probe_operation_invalid');
  if (r.purpose !== REFERENCE_PROBE_PURPOSE) rules.push('reference_probe_purpose_invalid');
  if (typeof r.probeBindingDigest !== 'string' || !DIGEST.test(r.probeBindingDigest)) rules.push('reference_probe_binding_digest_invalid');
  const pin = REFERENCE_PROBE_GUEST_PIN;
  if (r.cell !== pin.cell || r.scenarioId !== pin.scenarioId || r.trialNumber !== pin.trialNumber) rules.push('reference_probe_not_fixed_target');
  const b = r.bundle;
  if (!keys(b, REFERENCE_BUNDLE_KEYS)) rules.push('reference_probe_bundle_schema_invalid');
  else {
    const x = b as Record<string, unknown>;
    if (x.format !== REFERENCE_BUNDLE_FORMAT || x.side !== 'reference' || x.cell !== pin.cell) rules.push('reference_probe_bundle_not_r1_reference');
    const text = canonicalJson(b);
    if (text === undefined || `sha256:${sha256Hex(text)}` !== r.bundleDigest) rules.push('reference_probe_bundle_digest_mismatch');
  }
  if (r.bundleDigest !== pin.bundleDigest) rules.push('reference_probe_bundle_not_pinned');
  if (!isRecord(r.scenario) || r.scenario.sha256 !== pin.scenarioSha256 || r.scenario.size !== pin.scenarioSize) rules.push('reference_probe_scenario_not_pinned');
  if (canonicalJson(r.invocation) !== canonicalJson(pin.invocation)) rules.push('reference_probe_invocation_not_pinned');
  if (canonicalJson(r.limits) !== canonicalJson(pin.limits)) rules.push('reference_probe_limits_not_pinned');
  if (rules.includes('reference_probe_bundle_schema_invalid')) return Object.freeze(rules);
  // The Candidate-shaped fields under the Candidate rules (entries, scenario path / size, invocation, limits, network).
  for (const x of validateRequest(referenceProbeAgentRequest(v as unknown as ReferenceProbeRequest))) rules.push(x);
  return Object.freeze([...new Set(rules)]);
}

// Same canonical framing as parseRequest. An RV or Candidate request never parses here (other keys and format).
export function parseReferenceProbeRequest(bytes: Uint8Array): ParsedReferenceProbeRequest {
  if (bytes.length === 0 || bytes.length > MAX_REQUEST_BYTES) return { ok: false, rules: ['request_size_invalid'] };
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return { ok: false, rules: ['request_not_utf8'] }; }
  let v: unknown;
  try { v = JSON.parse(text); } catch { return { ok: false, rules: ['request_not_json'] }; }
  const canonical = canonicalJson(v);
  if (canonical === undefined || `${canonical}\n` !== text) return { ok: false, rules: ['request_not_canonical'] };
  const rules = validateReferenceProbeRequest(v);
  if (rules.length > 0) return { ok: false, rules };
  return { ok: true, request: v as ReferenceProbeRequest, digest: `sha256:${sha256Hex(canonical)}` };
}

// The trial response of a probe: the Candidate trial response fields under the probe's own format, plus the operation.
export function referenceProbeTrialResponse(request: ReferenceProbeRequest, requestDigest: string, f: TrialFacts): string {
  const base = JSON.parse(trialResponse(referenceProbeAgentRequest(request), requestDigest, f)) as Record<string, unknown>;
  return `${JSON.stringify({ ...base, format: REFERENCE_PROBE_RESPONSE_FORMAT, operation: REFERENCE_PROBE_OPERATION })}\n`;
}
