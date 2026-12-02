// Stage 2B WP3 (HD-0001, runtime_validation_workload_authoring): the contract of the synthetic runtime-validation
// workload v1 (packages/runner-controller/runtime-validation-workload/workload-v1.mjs). Pure: no file, clock or process API.
// The workload is run only inside the unit of the one Stage 2B VM by the guest Runner Agent (WP4); nothing in src runs
// it, and this module never imports it. It defines:
//   identity   id, version, repository path, SHA-256 of the exact bytes (bound by the signed workloadDigest)
//   input      none: no argument, no environment variable, no stdin
//   output     exactly one JSON line on stdout (byte-exact for PASS), nothing on stderr; exit 0 / 1 / 2
//   budget     the workload's own needs, which fit STAGE_2B_APPROVED_LIMITS (wall 5000 ms + 1000 ms grace, 512 MiB,
//              64 MiB disk, 128 pids, 64 KiB stdout / stderr, 100 % CPU)
//   outcome    classifyWorkloadOutcome: SUCCESS / FAILURE / ERROR / TIMEOUT / INVALID from the observed facts (WP4, WP7)
import { createHash } from 'node:crypto';
import { STAGE_2B_APPROVED_LIMITS } from './runtime-validation-authorization.ts';

const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

export const RUNTIME_VALIDATION_WORKLOAD = Object.freeze({
  id: 'phantom-repro/runtime-validation-workload/v1',
  version: 1,
  path: 'packages/runner-controller/runtime-validation-workload/workload-v1.mjs',
  sha256: 'fe7702172dec028a6a449f591eabf85dfb5fd7fd86fe4c104465484fc34f705d',
  digest: 'sha256:fe7702172dec028a6a449f591eabf85dfb5fd7fd86fe4c104465484fc34f705d',
  size: 4145,
  interpreter: 'pinned guest Node.js runtime (STAGE_2B_RUNTIME_IDENTITY), started by the guest Runner Agent',
  argv: Object.freeze([] as string[]),
  env: Object.freeze({} as Record<string, string>),
  stdin: 'none' as const,
  // Node.js built-in modules only (imported with the node: prefix), no package.
  builtinModules: Object.freeze(['crypto', 'fs', 'os'] as const),
});

export const RUNTIME_VALIDATION_WORKLOAD_PHASES = Object.freeze({
  compute: Object.freeze({ rounds: 100000, seed: 'phantom-repro/runtime-validation-workload/v1', sha256: '1343f7254eb29a187d2aa0721c0a21959b3f55b8e77f1d79bfeb65f734e5fea2' }),
  memory: Object.freeze({ bytes: 64 * 1024 * 1024, patternSeed: 'phantom-repro/runtime-validation-workload/v1/memory', sha256: '32536dd2c8afe50a94da27539b8d81f550798933c04e2022f4264bcc85c587c8' }),
  disk: Object.freeze({ bytes: 8 * 1024 * 1024, path: '/tmp/phantom-rv-workload-v1.bin', sha256: 'ff52dbbea5d2d232eb62161ff199421bb3568b0da4c12a96700664dcea699d50' }),
  network: Object.freeze({ interfaces: Object.freeze(['lo'] as const), packetsSent: 0 }),
});

const RESULT_FORMAT = 'phantom-repro/runtime-validation-workload-result/v1';
// The byte-exact PASS line (505 bytes including the newline).
export const RUNTIME_VALIDATION_WORKLOAD_EXPECTED = Object.freeze({
  exitCode: 0,
  stdout: `${JSON.stringify({
    format: RESULT_FORMAT, workload: RUNTIME_VALIDATION_WORKLOAD.id, status: 'PASS',
    phases: {
      compute: { rounds: RUNTIME_VALIDATION_WORKLOAD_PHASES.compute.rounds, sha256: RUNTIME_VALIDATION_WORKLOAD_PHASES.compute.sha256 },
      memory: { bytes: RUNTIME_VALIDATION_WORKLOAD_PHASES.memory.bytes, sha256: RUNTIME_VALIDATION_WORKLOAD_PHASES.memory.sha256 },
      disk: { bytes: RUNTIME_VALIDATION_WORKLOAD_PHASES.disk.bytes, sha256: RUNTIME_VALIDATION_WORKLOAD_PHASES.disk.sha256 },
      network: { interfaces: ['lo'] },
    },
    failures: [],
  })}\n`,
  stdoutSha256: 'ee30a6b90617c9e67c8cf0539e3af03fa64c344b4fac5435edd691ac326c447d',
  stderr: '',
});

// The workload's own needs (upper bounds by design; the effect is shown only by a run, WP7).
export const RUNTIME_VALIDATION_WORKLOAD_BUDGET = Object.freeze({
  wallMs: STAGE_2B_APPROVED_LIMITS.trialWallMs,
  graceMs: STAGE_2B_APPROVED_LIMITS.graceMs,
  memoryMiB: 64 + 192, // the 64 MiB buffer plus a generous Node.js runtime allowance
  diskMiB: 8,
  maxThreads: 32, // Node.js main thread, libuv pool and V8 workers; no child process is started
  stdoutBytes: 505,
  stderrBytes: 0,
});

export const WORKLOAD_FAILURE_TOKENS = Object.freeze(['compute_digest_mismatch', 'memory_digest_mismatch', 'disk_digest_mismatch', 'network_interfaces_not_loopback_only'] as const);

// The budget fits the approved Stage 2B limits (no limit is raised for the workload).
export function checkWorkloadBudget(limits: { readonly [K in keyof typeof STAGE_2B_APPROVED_LIMITS]: number } = STAGE_2B_APPROVED_LIMITS): readonly string[] {
  const b = RUNTIME_VALIDATION_WORKLOAD_BUDGET;
  const rules: string[] = [];
  if (b.wallMs > limits.trialWallMs || b.graceMs > limits.graceMs) rules.push('workload_wall_over_limit');
  if (b.memoryMiB > limits.memoryMiB) rules.push('workload_memory_over_limit');
  if (b.diskMiB > limits.diskMiB) rules.push('workload_disk_over_limit');
  if (b.maxThreads > limits.pids) rules.push('workload_threads_over_limit');
  if (b.stdoutBytes > limits.stdoutBytes || b.stderrBytes > limits.stderrBytes) rules.push('workload_output_over_limit');
  if (RUNTIME_VALIDATION_WORKLOAD_EXPECTED.stdout.length !== b.stdoutBytes) rules.push('workload_expected_stdout_size_changed');
  return Object.freeze(rules);
}

// The exact reviewed bytes, nothing else (a changed byte, an added line or another file is refused).
export function checkRuntimeValidationWorkloadBytes(bytes: unknown): readonly string[] {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return Object.freeze(['workload_bytes_absent']);
  return sha256Hex(bytes) === RUNTIME_VALIDATION_WORKLOAD.sha256 ? Object.freeze([]) : Object.freeze(['workload_digest_mismatch']);
}

export interface WorkloadRunFacts {
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
}
export type WorkloadOutcome = 'SUCCESS' | 'FAILURE' | 'ERROR' | 'TIMEOUT' | 'INVALID';

// Facts only in, a verdict on the workload's own contract out. SUCCESS needs the byte-exact PASS line, exit 0, no
// signal, no timeout, nothing on stderr, nothing truncated. Anything unexpected is INVALID, never SUCCESS.
export function classifyWorkloadOutcome(facts: unknown): { readonly outcome: WorkloadOutcome; readonly rules: readonly string[] } {
  const out = (outcome: WorkloadOutcome, rules: string[]) => Object.freeze({ outcome, rules: Object.freeze(rules) });
  if (typeof facts !== 'object' || facts === null) return out('INVALID', ['facts_invalid']);
  const f = facts as Partial<WorkloadRunFacts>;
  const exitOk = f.exitCode === null || (typeof f.exitCode === 'number' && Number.isInteger(f.exitCode));
  if (!exitOk || (f.signal !== null && typeof f.signal !== 'string') || typeof f.timedOut !== 'boolean' || typeof f.stdout !== 'string' || typeof f.stderr !== 'string' ||
    typeof f.stdoutTruncated !== 'boolean' || typeof f.stderrTruncated !== 'boolean') return out('INVALID', ['facts_invalid']);
  if (f.timedOut) return out('TIMEOUT', ['wall_limit_reached']);
  if (f.stdoutTruncated || f.stderrTruncated) return out('INVALID', ['output_truncated']);
  if (f.signal !== null) return out('ERROR', [`terminated_by_signal:${/^SIG[A-Z0-9]{1,10}$/.test(f.signal) ? f.signal : 'unknown'}`]);
  if (f.stderr !== '') return out('INVALID', ['stderr_not_empty']);
  if (f.exitCode === 0) return f.stdout === RUNTIME_VALIDATION_WORKLOAD_EXPECTED.stdout ? out('SUCCESS', []) : out('INVALID', ['stdout_not_expected']);
  let parsed: unknown;
  try { parsed = f.stdout.endsWith('\n') && f.stdout.indexOf('\n') === f.stdout.length - 1 ? JSON.parse(f.stdout) : undefined; } catch { parsed = undefined; }
  const p = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>;
  const ours = p.format === RESULT_FORMAT && p.workload === RUNTIME_VALIDATION_WORKLOAD.id && Array.isArray(p.failures);
  if (f.exitCode === 1 && ours && p.status === 'FAIL') {
    const failures = (p.failures as unknown[]).filter((x): x is string => typeof x === 'string');
    if (failures.length === 0 || failures.length !== (p.failures as unknown[]).length || !failures.every((x) => (WORKLOAD_FAILURE_TOKENS as readonly string[]).includes(x))) return out('INVALID', ['failures_not_contract_tokens']);
    return out('FAILURE', [...new Set(failures)]);
  }
  if (f.exitCode === 2 && ours && p.status === 'ERROR') return out('ERROR', ['workload_error']);
  return out('INVALID', ['exit_or_output_not_contract']);
}
