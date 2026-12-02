// EC-03 bounded synthetic workloads (run as the unprivileged target with the pinned Node.js). Every size is
// checked against CAPS before anything is allocated; an out-of-range argument exits 64 (B2E_WORKLOAD_REJECTED).
// CAPS mirror config/resource-plan.json workloadCaps (a test checks that they are equal).
// Printed counts are target self-reports (diagnostic only). Limit events are observed by the controller.
//   mem <MiB> | spawn <n> | cpu <iterations> | disk <MiB> <dir> | output <bytes> <stdout|stderr|both>
//   sleep <seconds> | term <delayMs> <outDir> | selfexit <code>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const CAPS = Object.freeze({ memoryMiB: 1024, processes: 512, cpuWorkIterations: 2000000, diskMiB: 512, outputBytes: 67108864, sleepSeconds: 60, handlerDelayMs: 10000 });
const [kind, a1, a2] = process.argv.slice(2);
const reject = () => { process.stdout.write('B2E_WORKLOAD_REJECTED\n'); process.exit(64); };
// Completion marker (RC-11): a workload that is expected to finish writes its deterministic result line to the
// unit's out directory. The controller compares its digest with an independently computed expectation
// (lib/workload-result.mjs); the marker alone is never a limit or timeout cause. B2E_OUT is for local tests only
// (the unit runs the target with env -i, so the guest always uses /run/b1u/out).
const OUT = process.env.B2E_OUT || '/run/b1u/out';
const complete = (line) => { process.stdout.write(line); fs.writeFileSync(path.join(OUT, 'result'), line); };
const int = (v, lo, hi) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < lo || n > hi) reject(); return n; };
const MIB = 1024 * 1024;

switch (kind) {
  case 'mem': {
    const n = int(a1, 1, CAPS.memoryMiB); const keep = [];
    for (let i = 0; i < n; i++) keep.push(Buffer.alloc(MIB, 1));
    complete(`B2E_MEM_ALLOCATED_MIB ${keep.length}\n`);
    break;
  }
  case 'spawn': {
    const n = int(a1, 1, CAPS.processes); let ok = 0, failed = 0, settled = 0; const kids = [];
    const finish = () => { if (++settled !== n) return; for (const k of kids) { try { k.kill('SIGKILL'); } catch {} } process.stdout.write(`B2E_SPAWN ok=${ok} failed=${failed}\n`); };
    for (let i = 0; i < n; i++) {
      let c;
      try { c = spawn('/bin/sleep', ['5'], { stdio: 'ignore' }); } catch { failed++; finish(); continue; }
      kids.push(c);
      c.once('spawn', () => { ok++; finish(); });
      c.once('error', () => { failed++; finish(); });
    }
    break;
  }
  case 'cpu': {
    const n = int(a1, 1, CAPS.cpuWorkIterations); let h = Buffer.from('b2e-cpu');
    for (let i = 0; i < n; i++) h = crypto.createHash('sha256').update(h).digest();
    complete(`B2E_CPU ${h.toString('hex')}\n`);
    break;
  }
  case 'disk': {
    const n = int(a1, 1, CAPS.diskMiB); const dir = a2 ?? '/tmp'; const chunk = Buffer.alloc(MIB, 2); let written = 0, code = 'OK';
    const fd = fs.openSync(path.join(dir, 'b2e-fill'), 'w');
    try { for (let i = 0; i < n; i++) { fs.writeSync(fd, chunk); written++; } } catch (e) { code = String(e.code ?? 'ERR'); }
    fs.closeSync(fd);
    process.stdout.write(`B2E_DISK written_mib=${written} code=${code}\n`);
    break;
  }
  case 'output': {
    const n = int(a1, 1, CAPS.outputBytes); const which = a2 ?? 'both';
    if (!['stdout', 'stderr', 'both'].includes(which)) reject();
    const block = Buffer.alloc(65536, 0x61); const fds = which === 'both' ? [1, 2] : [which === 'stdout' ? 1 : 2];
    for (const fd of fds) { let left = n; while (left > 0) { const k = Math.min(left, block.length); fs.writeSync(fd, block, 0, k); left -= k; } }
    break;
  }
  case 'sleep': {
    const s = int(a1, 0, CAPS.sleepSeconds);
    setTimeout(() => {}, s * 1000);
    break;
  }
  case 'term': {
    const d = int(a1, 0, CAPS.handlerDelayMs); const out = a2 ?? '/run/b1u/out';
    process.on('SIGTERM', () => setTimeout(() => { fs.writeFileSync(path.join(out, 'graceful'), 'B2E_GRACEFUL\n'); process.exit(0); }, d));
    setTimeout(() => {}, CAPS.sleepSeconds * 1000);
    process.stdout.write('B2E_TERM_HANDLER_READY\n');
    break;
  }
  case 'selfexit': {
    // Claims a limit / timeout without one: the controller must not classify it as RESOURCE_LIMIT or TIMEOUT.
    const code = int(a1, 0, 255);
    process.stdout.write('RESOURCE_LIMIT TIMEOUT oom_kill pids.max ENOSPC\n');
    process.stderr.write('Killed\n');
    process.exitCode = code;
    break;
  }
  default: reject();
}
