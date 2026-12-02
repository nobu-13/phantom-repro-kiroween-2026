// Fake process adapter for the real Lima transport (B2 real execution readiness). It never starts a program: it
// simulates limactl in memory (through the fake Lima simulation) and reports process facts as an adapter would.
import type { ProcessAdapter, ProcessRunSpec } from '../../src/index.ts';
import { FakeLimaTransport, type FakeLimaScript } from './lima-fakes.ts';

const opOf = (args: readonly string[]) => (args[0] === '--version' ? 'version' : args[0]) as 'version' | 'list' | 'create' | 'start' | 'delete';

export class FakeProcessAdapter implements ProcessAdapter {
  readonly specs: ProcessRunSpec[] = [];
  readonly sim: FakeLimaTransport;
  // Return an outcome to replace the simulated one for this spec.
  override: ((spec: ProcessRunSpec, n: number) => unknown) | undefined;
  constructor(script: FakeLimaScript = {}) {
    this.sim = new FakeLimaTransport(script);
  }
  run(spec: ProcessRunSpec): unknown {
    this.specs.push(spec);
    const o = this.override?.(spec, this.specs.length);
    if (o !== undefined) return o;
    const r = this.sim.run({ op: opOf(spec.args), argv: [spec.file, ...spec.args], env: spec.env, timeoutMs: spec.timeoutMs }) as Record<string, unknown>;
    if (r.status === 'EXITED')
      return { started: true, exit: { code: r.exitCode }, timedOut: false, termSent: false, killSent: false, reaped: true, stdout: r.stdout, stderr: r.stderr, stdoutTruncated: false, stderrTruncated: false, elapsedMs: 5 };
    if (r.status === 'TIMED_OUT')
      return { started: true, exit: { signal: 'SIGTERM' }, timedOut: true, termSent: true, killSent: false, reaped: true, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, elapsedMs: spec.timeoutMs + 10 };
    return { started: false, exit: null, timedOut: false, termSent: false, killSent: false, reaped: false, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, elapsedMs: 0 };
  }
}

export const outcome = (over: Record<string, unknown> = {}) => ({
  started: true,
  exit: { code: 0 },
  timedOut: false,
  termSent: false,
  killSent: false,
  reaped: true,
  stdout: '',
  stderr: '',
  stdoutTruncated: false,
  stderrTruncated: false,
  elapsedMs: 5,
  ...over,
});
