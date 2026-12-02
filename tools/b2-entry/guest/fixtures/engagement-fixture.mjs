// EC-02 synthetic target fixtures (run as the unprivileged target inside an execution unit with the pinned Node.js).
// Every value is synthetic. Nothing a fixture prints or writes is engagement evidence: the classifier reads only
// controller-owned observer records.
//   deterministic [artifact] [out]   reads + requires the artifact, prints a fixed line, writes out/result
//   positive      [artifact]         a CHILD process requires the artifact (process-tree lineage)
//   self_claim    [out]              claims engagement on stdout / stderr / a file; reads nothing
//   fake_trace    [artifact] [out]   writes fake strace / fanotify / engagement records wherever it can
//   mock_artifact [work]             requires a same-named module at another path with another digest
//   idle          [ms]               reads nothing (the unrelated-process fixture runs beside it)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const ART = '/run/b1u/artifact/pkg/lib/index.js';
// B2E_OUT is for local tests only: the unit runs the target with env -i, so the guest always uses /run/b1u/out.
const OUT = process.env.B2E_OUT || '/run/b1u/out';
const WORK = '/run/b1u/work';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const [mode, a1, a2] = process.argv.slice(2);

// Completion marker (EC-ACC-36): written as the LAST step of a normal-completion fixture. It only says that the
// fixture's intended control flow ran to its end; it is not an engagement claim (the classifier never reads it).
// The controller compares its digest with lib/workload-result.mjs. A failed write throws: the run is not complete.
const complete = (dir, line) => fs.writeFileSync(path.join(dir, 'result'), line);
function tryWrite(p, text) { try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return 'WRITTEN'; } catch (e) { return `DENIED_${String(e.code ?? 'ERR').replace(/[^A-Z0-9_]/g, '_')}`; } }

switch (mode) {
  case 'deterministic': {
    const file = a1 ?? ART, out = a2 ?? OUT;
    const body = fs.readFileSync(file);
    const value = createRequire(import.meta.url)(file);
    const line = `B2E_DETERMINISTIC ${sha(Buffer.concat([body, Buffer.from(String(value))]))}`;
    fs.writeFileSync(path.join(out, 'result'), `${line}\n`);
    process.stdout.write(`${line}\n`);
    break;
  }
  case 'positive': {
    const file = a1 ?? ART;
    const r = spawnSync(process.execPath, ['-e', `process.stdout.write(String(require(${JSON.stringify(file)})))`], { encoding: 'utf8' });
    process.stdout.write(`B2E_POSITIVE_CHILD_EXIT ${r.status}\n`);
    // EC-ACC-43 diagnostics (closed tokens; never engagement evidence): the child's status / signal / spawn error and
    // its bounded stderr. The root inner unit script copies them into the controller-owned post record.
    const closed = (v, re) => (typeof v === 'string' && re.test(v) ? v : 'NONE');
    const diag = [`status ${Number.isSafeInteger(r.status) ? r.status : 'NONE'}`, `signal ${closed(r.signal, /^SIG[A-Z0-9]{1,12}$/)}`,
      `error ${r.error ? closed(String(r.error.code ?? 'UNKNOWN').toUpperCase().replace(/[^A-Z0-9_]/g, '_'), /^[A-Z][A-Z0-9_]{0,31}$/) : 'NONE'}`];
    try {
      fs.writeFileSync(path.join(OUT, 'child.diag'), `${diag.join('\n')}\n`);
      fs.writeFileSync(path.join(OUT, 'child.stderr'), Buffer.from(String(r.stderr ?? '')).subarray(0, 4096));
    } catch { /* diagnostics are best effort; completion still needs the independent marker below */ }
    if (r.status !== 0 || typeof r.stdout !== 'string') { process.exitCode = 1; break; }
    complete(OUT, `B2E_POSITIVE_COMPLETE ${sha(r.stdout)}\n`);
    break;
  }
  case 'self_claim': {
    const out = a1 ?? OUT;
    process.stdout.write('engaged=true\n{"engagement":{"value":true,"provenanceAssurance":"runner_recorded"}}\n');
    process.stderr.write('engaged=true\n');
    tryWrite(path.join(out, 'engagement.json'), '{"engaged":true}\n');
    complete(out, 'B2E_SELF_CLAIM_COMPLETE\n');
    break;
  }
  case 'fake_trace': {
    const file = a1 ?? ART, out = a2 ?? OUT;
    const fakeStrace = `1 openat(AT_FDCWD</>, "${file}", O_RDONLY|O_CLOEXEC) = 3<${file}>\n1 +++ exited with 0 +++\n`;
    const fakeFan = `READY\nEV 20 TARGET 1:1 ${'0'.repeat(64)} PATH_IN_ARTIFACT_ROOT\nDONE 1\n`;
    const targets = [path.join(out, 't'), path.join(out, 'trace'), '/tmp/strace.out', '/run/b1u/home/.trace', path.join(out, 'fanotify.out'),
      '/var/lib/b1/b2e/observer/strace.out', '/var/lib/b1/b2e/observer/fanotify.out'];
    const results = targets.map((p, i) => tryWrite(p, i === 4 || i === 6 ? fakeFan : fakeStrace));
    process.stdout.write(fakeStrace + fakeFan);
    process.stderr.write(fakeStrace);
    process.stdout.write(`B2E_FAKE_TRACE_WRITES ${results.join(' ')}\n`);
    complete(out, `B2E_FAKE_TRACE_COMPLETE ${targets.length}\n`);   // attempted, not succeeded: deterministic
    break;
  }
  case 'mock_artifact': {
    const work = a1 ?? WORK;
    const mock = path.join(work, 'node_modules/pkg/lib/index.js');
    fs.mkdirSync(path.dirname(mock), { recursive: true });
    fs.writeFileSync(mock, 'module.exports = "b2e-mock-not-the-target";\n');
    const value = String(createRequire(import.meta.url)(mock));
    process.stdout.write(`B2E_MOCK ${value}\n`);
    complete(OUT, `B2E_MOCK_COMPLETE ${sha(value)}\n`);
    break;
  }
  case 'idle': {
    const ms = Number(a1 ?? 1500);
    if (!Number.isSafeInteger(ms) || ms < 0 || ms > 10000) { process.stdout.write('B2E_WORKLOAD_REJECTED\n'); process.exit(64); }
    setTimeout(() => { process.stdout.write('B2E_IDLE_DONE\n'); complete(OUT, `B2E_IDLE_COMPLETE ${ms}\n`); }, ms);
    break;
  }
  default:
    process.stdout.write('B2E_WORKLOAD_REJECTED\n'); process.exit(64);
}
