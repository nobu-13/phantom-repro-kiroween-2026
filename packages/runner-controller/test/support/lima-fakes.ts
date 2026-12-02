// Fakes for the B2-P1c Lima backend tests. The fake transport simulates `limactl` in memory: no program is started,
// no VM exists, no network is touched. Every command it receives is recorded and checked.
import {
  LIMA_VERSION_LINE,
  VM_NAME_PATTERN,
  type ConfigWriter,
  type GuestAgent,
  type HostChecks,
  type LimaCommand,
  type LimaCommandContext,
  type LimaTransport,
  type TargetProbe,
  type TrialSlot,
} from '../../src/index.ts';
import { registerTestTransport } from '../../src/testing/transports-for-tests.ts';

export const VALID_CONFIG = {
  vmType: 'vz',
  arch: 'aarch64',
  plain: true,
  mounts: [],
  portForwards: [],
  ssh: { forwardAgent: false, forwardX11: false, loadDotSSHPubKeys: false },
  propagateProxyEnv: false,
  containerd: { system: false, user: false },
  hostResolver: { enabled: false },
  networks: [],
};

export const CONTEXT: LimaCommandContext = Object.freeze({
  limactlPath: '/opt/phantom/tools/lima-2.2.1/bin/limactl',
  limaHome: '/Users/op/.prc-lima',
  homeDir: '/Users/op',
  timeoutsMs: Object.freeze({ version: 10_000, list: 10_000, create: 600_000, start: 600_000, delete: 300_000 }),
});

type Result = { status: 'EXITED'; exitCode: number; stdout: string; stderr: string } | { status: 'TIMED_OUT' } | { status: 'FAILED_TO_RUN' } | unknown;
const exited = (exitCode: number, stdout = '', stderr = ''): Result => ({ status: 'EXITED', exitCode, stdout, stderr });

export interface FakeLimaScript {
  version?: () => Result;
  // Return a Result to override the simulated behaviour of a command.
  override?: (cmd: LimaCommand, state: FakeLimaTransport) => Result | undefined;
  configFor?: (vm: string) => unknown;
}

export class FakeLimaTransport implements LimaTransport {
  readonly kind = 'fake' as const;
  readonly commands: LimaCommand[] = [];
  readonly instances = new Map<string, { config: unknown; running: boolean }>();
  readonly everCreated: string[] = [];
  readonly violations: string[] = [];
  maxConcurrent = 0;
  readonly script: FakeLimaScript;
  constructor(script: FakeLimaScript = {}) {
    this.script = script;
    // A test double is trusted only because it is registered here; its `kind` field is not.
    registerTestTransport(this);
  }
  ops(op: string): number {
    return this.commands.filter((c) => c.op === op).length;
  }
  run(cmd: LimaCommand): unknown {
    this.commands.push(cmd);
    // Every command: argv array, exact environment, no shell.
    if (!Array.isArray(cmd.argv) || cmd.argv.some((a) => typeof a !== 'string')) this.violations.push('argv_not_strings');
    if (Object.keys(cmd.env).sort().join(',') !== 'HOME,LANG,LIMA_HOME,PATH') this.violations.push('env_not_exact');
    if (cmd.argv[0] !== CONTEXT.limactlPath) this.violations.push('argv0_not_limactl');
    const o = this.script.override?.(cmd, this);
    if (o !== undefined) return o;
    const vm = cmd.argv.at(-1) as string;
    switch (cmd.op) {
      case 'version':
        return this.script.version?.() ?? exited(0, `${LIMA_VERSION_LINE}\n`);
      case 'list':
        return exited(0, [...this.instances].map(([name, i]) => JSON.stringify({ name, status: i.running ? 'Running' : 'Stopped', config: i.config })).join('\n') + (this.instances.size ? '\n' : ''));
      case 'create': {
        const name = cmd.argv[4] as string;
        if (!VM_NAME_PATTERN.test(name)) this.violations.push('create_bad_name');
        if (this.instances.has(name)) return exited(1, '', 'instance already exists');
        if (this.everCreated.includes(name)) this.violations.push(`vm_reused:${name}`);
        this.everCreated.push(name);
        this.instances.set(name, { config: this.script.configFor?.(name) ?? structuredClone(VALID_CONFIG), running: false });
        this.maxConcurrent = Math.max(this.maxConcurrent, this.instances.size);
        return exited(0);
      }
      case 'start': {
        const i = this.instances.get(vm);
        if (i === undefined) return exited(1, '', 'not found');
        i.running = true;
        return exited(0);
      }
      case 'delete':
        if (!this.instances.has(vm)) return exited(1, '', 'not found');
        this.instances.delete(vm);
        return exited(0);
    }
    return { status: 'FAILED_TO_RUN' };
  }
}

export const PASSING_HOST_CHECKS: HostChecks = Object.freeze({
  limactl: () => [],
  limaHome: () => [],
  configDir: () => [],
  image: () => [],
  limaHomePresent: () => true,
});

export class FakeConfigWriter implements ConfigWriter {
  readonly written = new Map<string, string>();
  fail = false;
  write(file: string, text: string): 'WRITTEN' | 'FAILED' {
    if (this.fail) return 'FAILED';
    this.written.set(file, text);
    return 'WRITTEN';
  }
}

export interface FakeGuestScript {
  verifyRuntime?: (vm: string) => 'RUNTIME_VERIFIED' | 'NOT_VERIFIED';
  prepareUnit?: (vm: string, trial: TrialSlot, probe: () => TargetProbe) => unknown;
  runTarget?: (vm: string, trial: TrialSlot, probe: () => TargetProbe) => unknown;
}

export class FakeGuest implements GuestAgent {
  readonly script: FakeGuestScript;
  readonly calls: string[] = [];
  constructor(script: FakeGuestScript = {}) {
    this.script = script;
  }
  verifyRuntime(vm: string) {
    this.calls.push(`verify:${vm}`);
    return this.script.verifyRuntime?.(vm) ?? 'RUNTIME_VERIFIED';
  }
  prepareUnit(vm: string, trial: TrialSlot, probe: () => TargetProbe) {
    this.calls.push(`prepare:${vm}`);
    return this.script.prepareUnit !== undefined ? this.script.prepareUnit(vm, trial, probe) : 'UNIT_READY';
  }
  runTarget(vm: string, trial: TrialSlot, probe: () => TargetProbe) {
    this.calls.push(`run:${vm}`);
    return this.script.runTarget !== undefined ? this.script.runTarget(vm, trial, probe) : { targetPreExecRecorded: true, stoppedBy: 'NONE' };
  }
}
