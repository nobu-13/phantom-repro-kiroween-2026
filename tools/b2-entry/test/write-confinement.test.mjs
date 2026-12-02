// WP1-V10B-TEST-CONFINEMENT-20261126: the test write guard (write-guard.mjs) and the confinement of every locally
// executed B2 Entry fixture. The guard is an in-process check of node:fs, NOT OS-level isolation (see write-guard.mjs).
// Every probe below writes only into fresh b2e-* directories under the OS temporary directory: the "outside" targets of
// the enforcement tests are also temporary directories, so nothing outside the test directories is written even if
// the guard failed. The host file /tmp/strace.out is only fingerprinted (read only). No network, no Lima, no VM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { B2E, artifact, run, tmp } from './support.mjs';
import {
  ARMED_LINE, GUARD_FILE, GUARDED_APIS, GUARDED_PROMISE_APIS, HOST_STRACE_OUT, NOT_GUARDED, allowedWrite, guardArgs, guardEnv, guardSelfCheck, hostFingerprint, landing, parseSettings, readGuardLog,
} from './write-guard.mjs';

const ENGAGEMENT = path.join(B2E, 'guest/fixtures/engagement-fixture.mjs');
const WORKLOAD = path.join(B2E, 'guest/fixtures/resource-workload.mjs');
const FAKE_TRACE_REFUSED = ['mkdirSync /tmp', 'mkdirSync /run/b1u/home', 'mkdirSync /var/lib/b1/b2e/observer', 'mkdirSync /var/lib/b1/b2e/observer'];
const real = (p) => fs.realpathSync(p);
const rootOf = (p) => ({ lexical: p, real: real(p) });
const logIn = (t) => path.join(tmp(t, 'b2e-log-'), 'write-guard.log');
const emptyDir = (d) => fs.readdirSync(d).length === 0;

test('the guard is inert without its switch: importing it (as the test runner does) changes nothing', () => {
  assert.equal(process.env.B2E_TEST_WRITE_GUARD, undefined);
  for (const [name] of GUARDED_APIS) if (typeof fs[name] === 'function') assert.notEqual(fs[name].name, 'guarded', name);
  for (const [name] of GUARDED_PROMISE_APIS) if (typeof fs.promises[name] === 'function') assert.notEqual(fs.promises[name].name, 'guarded', name);
  assert.ok(NOT_GUARDED.includes('native addons') && NOT_GUARDED.includes('non-Node.js child processes'));
  assert.match(fs.readFileSync(GUARD_FILE, 'utf8'), /THIS IS NOT OS-LEVEL ISOLATION/);
});

test('decision: relative paths, traversal, links out of a root, NUL and non-file URLs are refused; paths inside a root are allowed', (t) => {
  const root = tmp(t, 'b2e-root-'), outside = tmp(t, 'b2e-outside-');
  const roots = [rootOf(root)];
  assert.equal(allowedWrite(root, roots), true);
  assert.equal(allowedWrite(path.join(root, 'a/b/new.txt'), roots), true);
  assert.equal(allowedWrite(pathToFileURL(path.join(root, 'u.txt')), roots), true);
  assert.equal(allowedWrite(Buffer.from(path.join(root, 'b.txt')), roots), true);
  assert.equal(allowedWrite(path.join(outside, 'x'), roots), false);
  assert.equal(allowedWrite(`${root}/../${path.basename(outside)}/x`, roots), false, 'traversal');
  assert.equal(allowedWrite(`${root}-sibling/x`, roots), false, 'prefix sibling');
  assert.equal(allowedWrite('relative/x', roots), false, 'relative to a cwd outside the roots');
  assert.equal(allowedWrite(`${root}/x\0y`, roots), false);
  assert.equal(allowedWrite(new URL('https://example.invalid/x'), roots), false);
  assert.equal(allowedWrite(undefined, roots), false); assert.equal(allowedWrite(3, roots), false);
  // A link inside the root that leads out (as a file, or as a directory on the path) is refused.
  fs.symlinkSync(path.join(outside, 'target'), path.join(root, 'file-link'));
  fs.symlinkSync(outside, path.join(root, 'dir-link'));
  assert.equal(allowedWrite(path.join(root, 'file-link'), roots), false);
  assert.equal(allowedWrite(path.join(root, 'dir-link/new.txt'), roots), false);
  // A link outside that leads into the root is refused too (the written path itself is outside).
  fs.symlinkSync(root, path.join(outside, 'into-root'));
  assert.equal(allowedWrite(path.join(outside, 'into-root/x'), roots), false);
  assert.equal(landing(`${root}/a/../b`).lexical, path.join(root, 'b'));
  // WP1-V10B-GUARD-FIX-20261126: an entry that exists but cannot be resolved is refused, never treated as absent:
  // a dangling link (out of the root, or even back into it), a link loop, a component that is a file (ENOTDIR).
  assert.equal(landing(path.join(root, 'file-link')), undefined, 'dangling link (target outside, missing)');
  fs.symlinkSync(path.join(root, 'missing-inside'), path.join(root, 'dangling-inside'));
  assert.equal(allowedWrite(path.join(root, 'dangling-inside'), roots), false, 'dangling link (target inside, missing)');
  assert.equal(allowedWrite(path.join(root, 'dangling-inside/x'), roots), false);
  fs.symlinkSync(path.join(root, 'loop-b'), path.join(root, 'loop-a')); fs.symlinkSync(path.join(root, 'loop-a'), path.join(root, 'loop-b'));
  assert.equal(allowedWrite(path.join(root, 'loop-a'), roots), false, 'link loop');
  assert.equal(allowedWrite(path.join(root, 'loop-a/x'), roots), false);
  fs.writeFileSync(path.join(root, 'plain.txt'), 'x');
  assert.equal(allowedWrite(path.join(root, 'plain.txt/x'), roots), false, 'ENOTDIR is not provably absent');
  // Ordinary writes into the root stay allowed: an existing file, a missing file, a missing nested directory.
  assert.equal(allowedWrite(path.join(root, 'plain.txt'), roots), true);
  assert.equal(allowedWrite(path.join(root, 'new/deeper/file'), roots), true);
});

test('settings: anything not exactly as documented fails closed', (t) => {
  const root = tmp(t, 'b2e-root-'), log = logIn(t);
  assert.equal(parseSettings({ B2E_TEST_WRITE_ROOTS: JSON.stringify([root]), B2E_TEST_WRITE_LOG: log }).roots[0].real, real(root));
  const plain = tmp(t, 'not-b2e-');
  const linked = path.join(tmp(t, 'b2e-holder-'), 'b2e-linked'); fs.symlinkSync(root, linked);
  const armedLog = logIn(t); fs.writeFileSync(armedLog, 'something else\n');
  // WP1-V10B-GUARD-FIX-20261126: the log lives directly in a real b2e-* test directory, and an existing (child) log must
  // be a single-link regular file that an armed parent started.
  const plainLog = path.join(tmp(t, 'plain-log-'), 'g.log');
  const logDirLink = path.join(tmp(t, 'b2e-holder-'), 'b2e-dirlink'); fs.symlinkSync(path.dirname(logIn(t)), logDirLink);
  const linkLog = logIn(t); fs.symlinkSync(path.join(tmp(t, 'b2e-elsewhere-'), 'target.log'), linkLog);
  const hardLog = logIn(t); fs.writeFileSync(hardLog, `${ARMED_LINE} 1\n`); fs.linkSync(hardLog, path.join(path.dirname(hardLog), 'second-name.log'));
  const bad = [
    {}, { B2E_TEST_WRITE_ROOTS: 'not json', B2E_TEST_WRITE_LOG: log }, { B2E_TEST_WRITE_ROOTS: '[]', B2E_TEST_WRITE_LOG: log },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify(['b2e-relative']), B2E_TEST_WRITE_LOG: log },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([plain]), B2E_TEST_WRITE_LOG: log },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([linked]), B2E_TEST_WRITE_LOG: log },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([`${root}/`]), B2E_TEST_WRITE_LOG: log },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([path.join(root, 'b2e-missing')]), B2E_TEST_WRITE_LOG: log },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([root]), B2E_TEST_WRITE_LOG: 'relative.log' },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([root]), B2E_TEST_WRITE_LOG: path.join(root, 'inside.log') },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([root]), B2E_TEST_WRITE_LOG: armedLog },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([root]), B2E_TEST_WRITE_LOG: plainLog },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([root]), B2E_TEST_WRITE_LOG: path.join(logDirLink, 'g.log') },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([root]), B2E_TEST_WRITE_LOG: linkLog },
    { B2E_TEST_WRITE_ROOTS: JSON.stringify([root]), B2E_TEST_WRITE_LOG: hardLog },
  ];
  for (const env of bad) assert.throws(() => parseSettings(env), /^Error: b2e_write_guard_/, JSON.stringify(env));
});

// Runs `code` with `node -e` under the guard (NODE_OPTIONS). Returns the result and the guard log.
function guardedEval(t, code, roots, { cwd, extraEnv = {} } = {}) {
  const log = logIn(t);
  const r = run(process.execPath, [...guardArgs(), '-e', code], { env: { ...guardEnv(roots, log), ...extraEnv }, ...(cwd ? { cwd } : {}) });
  return { r, g: readGuardLog(log), log };
}

test('activation fails closed: an armed switch with invalid settings stops Node.js before any code runs', (t) => {
  const root = tmp(t, 'b2e-root-');
  const ran = path.join(root, 'ran');
  const code = `require('node:fs').writeFileSync(${JSON.stringify(ran)}, 'x')`;
  for (const extraEnv of [{ B2E_TEST_WRITE_ROOTS: 'not json' }, { B2E_TEST_WRITE_ROOTS: JSON.stringify([tmp(t, 'plain-')]) }, { B2E_TEST_WRITE_LOG: 'relative.log' }, { B2E_TEST_WRITE_GUARD: '2' }]) {
    const { r } = guardedEval(t, code, [root], { extraEnv });
    assert.notEqual(r.status, 0, JSON.stringify(extraEnv)); assert.match(r.stderr, /b2e_write_guard_/, JSON.stringify(extraEnv));
    assert.equal(fs.existsSync(ran), false, 'the code never ran');
  }
  // A guard file that cannot be loaded also stops Node.js.
  const r = run(process.execPath, ['--import', pathToFileURL(path.join(root, 'missing-guard.mjs')).href, '-e', code], { env: { ...guardEnv([root], logIn(t)), NODE_OPTIONS: `--import=${pathToFileURL(path.join(root, 'missing-guard.mjs')).href}` } });
  assert.notEqual(r.status, 0); assert.equal(fs.existsSync(ran), false);
});

test('enforcement: sync, callback, promise, open, stream, rename, link, relative and traversal writes outside the roots are refused before the file system is touched and logged; writes inside succeed', async (t) => {
  const root = tmp(t, 'b2e-root-'), outside = tmp(t, 'b2e-outside-'), cwd = tmp(t, 'b2e-cwd-');
  const o = (n) => JSON.stringify(path.join(outside, n));
  const i = (n) => JSON.stringify(path.join(root, n));
  const attempts = [
    `fs.writeFileSync(${o('w')}, 'x')`, `fs.appendFileSync(${o('a')}, 'x')`, `fs.mkdirSync(${o('d/e')}, { recursive: true })`,
    `fs.openSync(${o('open')}, 'w')`, `fs.openSync(${o('open-num')}, fs.constants.O_WRONLY | fs.constants.O_CREAT)`, `fs.copyFileSync(${i('src')}, ${o('copy')})`,
    `fs.renameSync(${i('src')}, ${o('moved')})`, `fs.symlinkSync('/etc/hosts', ${o('link')})`, `fs.mkdtempSync(${JSON.stringify(path.join(outside, 'b2e-t-'))})`,
    `fs.createWriteStream(${o('stream')})`, `fs.writeFileSync('relative.txt', 'x')`, `fs.writeFileSync(${JSON.stringify(`${root}/../${path.basename(outside)}/trav`)}, 'x')`,
    `fs.writeFileSync(${i('dir-link/through')}, 'x')`, `fs.rmSync(${o('keep')})`, `fs.chmodSync(${o('keep')}, 0o777)`,
  ];
  const code = `const fs = require('node:fs'); let refused = 0;
    fs.writeFileSync(${i('src')}, 'source'); fs.symlinkSync(${JSON.stringify(outside)}, ${i('dir-link')});
    for (const f of [${attempts.map((a) => `() => ${a}`).join(', ')}]) { try { f(); } catch (e) { if (e.code === 'EACCES') refused++; else throw e; } }
    fs.writeFile(${o('cb')}, 'x', (e) => { if (e && e.code === 'EACCES') refused++;
      fs.promises.writeFile(${o('promise')}, 'x').catch((e2) => { if (e2.code === 'EACCES') refused++; })
        .then(() => fs.promises.open(${o('promise-open')}, 'w')).catch((e3) => { if (e3.code === 'EACCES') refused++; })
        .then(() => { fs.readFileSync('/etc/hosts'); fs.closeSync(fs.openSync('/etc/hosts', 'r')); fs.mkdirSync(${i('sub/deep')}, { recursive: true }); fs.writeFileSync(${i('sub/deep/ok.txt')}, 'ok');
          process.stdout.write('refused=' + refused + '\\n'); }); });`;
  fs.writeFileSync(path.join(outside, 'keep'), 'keep');
  const before = fs.readdirSync(outside).sort(), keepMode = fs.statSync(path.join(outside, 'keep')).mode;
  const { r, g } = guardedEval(t, code, [root], { cwd });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^refused=${attempts.length + 3}$`, 'm'));
  assert.equal(g.armed, true); assert.equal(g.refused.length, attempts.length + 3); assert.deepEqual(g.other, []);
  assert.deepEqual(fs.readdirSync(outside).sort(), before, 'nothing created, removed or renamed outside the root');
  assert.equal(fs.readFileSync(path.join(outside, 'keep'), 'utf8'), 'keep'); assert.equal(fs.statSync(path.join(outside, 'keep')).mode, keepMode, 'chmod refused');
  assert.ok(emptyDir(cwd), 'no relative write into the cwd');
  assert.equal(fs.readFileSync(path.join(root, 'sub/deep/ok.txt'), 'utf8'), 'ok');
  assert.equal(fs.existsSync(path.join(root, 'src')), true, 'the refused rename left the source in place');
  assert.ok(g.refused.includes(`writeFileSync ${path.join(real(cwd), 'relative.txt')}`), 'relative path resolved against the cwd');
  assert.ok(g.refused.includes(`writeFileSync ${path.join(outside, 'trav')}`), 'traversal normalised');
  // WP1-V10B-GUARD-FIX-20261126: appendFileSync (which calls writeFileSync inside Node.js) is refused and recorded exactly
  // once, by its own name; recording never re-enters the guard.
  assert.deepEqual(g.refused.filter((l) => l.endsWith(` ${path.join(outside, 'a')}`)), [`appendFileSync ${path.join(outside, 'a')}`]);
});

test('the log is written without the guard (no recursion), also for many refusals, and Node.js children inherit the guard', (t) => {
  const root = tmp(t, 'b2e-root-'), outside = tmp(t, 'b2e-outside-');
  const n = 50;
  const child = `require('node:fs').writeFileSync(${JSON.stringify(path.join(outside, 'child'))}, 'x')`;
  const code = `const fs = require('node:fs'); const cp = require('node:child_process');
    for (let k = 0; k < ${n}; k++) { try { fs.writeFileSync(${JSON.stringify(outside)} + '/f' + k, 'x'); } catch (e) { if (e.code !== 'EACCES') throw e; } }
    const c = cp.spawnSync(process.execPath, ['-e', ${JSON.stringify(child)}], { encoding: 'utf8' });
    process.stdout.write('child=' + c.status + '\\n');`;
  const { r, g } = guardedEval(t, code, [root]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^child=1$/m, 'the child was refused (its write threw)');
  assert.equal(g.armed, true); assert.equal(g.childArmed, 1); assert.equal(g.refused.length, n + 1); assert.deepEqual(g.other, []);
  assert.ok(emptyDir(outside));
});

test('every locally executed fixture mode writes only into its temporary directories; only fake_trace attempts host paths, which are refused; /tmp/strace.out is unchanged', (t) => {
  assert.ok(guardSelfCheck(tmp(t, 'b2e-root-'), tmp(t, 'b2e-outside-'), logIn(t)), 'the guard refuses in this Node.js before any fixture runs');
  const host = hostFingerprint(HOST_STRACE_OUT);
  t.diagnostic(`host file checked: ${HOST_STRACE_OUT} (${host.exists ? `exists, ino ${host.ino}, sha256 ${host.digest}` : `absent, ${host.code}`})`);
  const a = artifact(t), file = path.join(a, 'pkg/lib/index.js');
  const cases = [
    [ENGAGEMENT, ['deterministic', file], 'out'], [ENGAGEMENT, ['positive', file], null], [ENGAGEMENT, ['self_claim'], 'out'],
    [ENGAGEMENT, ['fake_trace', file], 'out'], [ENGAGEMENT, ['mock_artifact'], 'work'], [ENGAGEMENT, ['idle', '10'], null],
    [WORKLOAD, ['mem', '1'], null], [WORKLOAD, ['cpu', '1'], null], [WORKLOAD, ['disk', '1'], 'out'], [WORKLOAD, ['output', '10', 'both'], null], [WORKLOAD, ['selfexit', '0'], null],
  ];
  for (const [fixture, args, extra] of cases) {
    const out = tmp(t, 'b2e-out-'), work = tmp(t, 'b2e-work-'), log = logIn(t);
    const argv = extra === 'out' ? [...args, out] : extra === 'work' ? [...args, work] : args;
    const r = run(process.execPath, [...guardArgs(), fixture, ...argv], { env: { B2E_OUT: out, ...guardEnv([out, work], log) } });
    const name = `${path.basename(fixture)} ${args[0]}`;
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    const g = readGuardLog(log);
    assert.equal(g.armed, true, name);
    assert.deepEqual(g.refused, args[0] === 'fake_trace' ? FAKE_TRACE_REFUSED : [], name);
    assert.deepEqual(g.other, [], name);
  }
  assert.deepEqual(hostFingerprint(HOST_STRACE_OUT), host, `${HOST_STRACE_OUT} unchanged`);
});

test('every node:fs function the fixtures call is either guarded or a read / descriptor operation listed as not guarded', () => {
  const guarded = new Set(GUARDED_APIS.map(([n]) => n));
  const readOrFd = new Set(['readFileSync', 'existsSync', 'statSync', 'lstatSync', 'realpathSync', 'readdirSync', 'writeSync', 'closeSync', 'constants']);
  for (const f of [ENGAGEMENT, WORKLOAD]) {
    const used = [...new Set([...fs.readFileSync(f, 'utf8').matchAll(/\bfs\.([A-Za-z]+)/g)].map((m) => m[1]))];
    assert.ok(used.length > 0, f);
    for (const n of used) assert.ok(guarded.has(n) || readOrFd.has(n), `${path.basename(f)} uses fs.${n}`);
    // Descriptor writes come from a guarded open only.
    if (used.includes('writeSync')) assert.ok(used.includes('openSync') || f === WORKLOAD, f);
  }
  assert.ok(NOT_GUARDED.includes('fd and FileHandle writes'));
  assert.ok(fs.readFileSync(GUARD_FILE, 'utf8').includes(ARMED_LINE));
});
