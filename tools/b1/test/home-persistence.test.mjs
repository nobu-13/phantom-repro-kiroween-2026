// B1 persistent runtime home ($HOME/.prb1-lima), portable ownership checks, and fail-closed recovery when a
// recorded runtime home has disappeared (External Review of ba33552). No network, no VM, no real limactl.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const B1 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN = fs.readFileSync(path.join(B1, 'run-b1-probes.sh'), 'utf8');
const bash = (script, { cwd, env = {}, PATH = process.env.PATH } = {}) =>
  spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH, ...env }, timeout: 30000, cwd });
const hostLib = `set -u; source '${path.join(B1, 'lib/common.sh')}'; source '${path.join(B1, 'lib/host.sh')}';`;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const UID = String(process.getuid());
const SOCK = 'ssh.sock.1234567890123456';
function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-hp-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
function shortTmp(t) { const d = fs.mkdtempSync('/tmp/b1h-'); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
const ownedDir = (p) => { fs.mkdirSync(p, { recursive: true }); fs.chmodSync(p, 0o700); return p; };

// Fake `uname` and `stat` for one OS dialect. The fakes read the real uid/mode with Node, so the result reflects
// the actual directory. GNU `stat -f` behaves as on Linux: filesystem information on stdout, then a non-zero exit.
const nodeStat = `node -e 'const s=require("fs").statSync(process.argv[2]);process.stdout.write((process.argv[1]==="%u"?String(s.uid):(s.mode&0o7777).toString(8))+"\\n")'`;
function dialect(t, os_) {
  const d = tmp(t);
  fs.writeFileSync(path.join(d, 'uname'), `#!/bin/sh\necho ${os_}\n`, { mode: 0o755 });
  const gnu = `#!/bin/sh
echo "$*" >> '${d}/stat-calls'
case "$1" in
  -f) printf '  File: "%s"\\n    ID: 0        Namelen: 255     Type: ext2/ext3\\n' "$3"; exit 1 ;;
  -c) [ "$2" = '%a' ] && f='%o' || f="$2"; ${nodeStat} "$f" "$3" ;;
  *) exit 2 ;;
esac
`;
  const bsd = `#!/bin/sh
echo "$*" >> '${d}/stat-calls'
case "$1" in
  -f) [ "$2" = '%Lp' ] && f='%o' || f="$2"; ${nodeStat} "$f" "$3" ;;
  *) echo "stat: illegal option -- $1" >&2; exit 1 ;;
esac
`;
  fs.writeFileSync(path.join(d, 'stat'), os_ === 'Linux' ? gnu : bsd, { mode: 0o755 });
  return { PATH: `${d}:${process.env.PATH}`, calls: () => (fs.existsSync(path.join(d, 'stat-calls')) ? fs.readFileSync(path.join(d, 'stat-calls'), 'utf8') : '') };
}

// ---- CI portability ---------------------------------------------------------------------------------------
test('stat portability: on Linux (GNU stat) an owned 0700 directory is PASS and only stat -c is used', (t) => {
  const home = ownedDir(path.join(tmp(t), 'home'));
  const env = dialect(t, 'Linux');
  // The defect: a fallback chain concatenates GNU `stat -f` output with the fallback value.
  const chain = bash(`stat -f %u ${q(home)} 2>/dev/null || stat -c %u ${q(home)} 2>/dev/null`, { PATH: env.PATH });
  assert.ok(chain.stdout.split('\n').filter(Boolean).length > 1, 'the old chain mixes filesystem output into the uid');
  const before = env.calls();
  const r = bash(`${hostLib} echo "uid=[$(b1_stat_uid ${q(home)})]"; echo "mode=[$(b1_stat_mode ${q(home)})]"; b1_lima_home_check ${q(home)}`, { PATH: env.PATH });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `uid=[${UID}]\nmode=[700]\nPASS\n`);
  assert.equal(/^-f/m.test(env.calls().slice(before.length)), false, 'GNU stat -f is never invoked');
});

test('stat portability: on Darwin (BSD stat) an owned 0700 directory is PASS and only stat -f is used', (t) => {
  const home = ownedDir(path.join(tmp(t), 'home'));
  const env = dialect(t, 'Darwin');
  const r = bash(`${hostLib} echo "uid=[$(b1_stat_uid ${q(home)})]"; echo "mode=[$(b1_stat_mode ${q(home)})]"; b1_lima_home_check ${q(home)}`, { PATH: env.PATH });
  assert.equal(r.stdout, `uid=[${UID}]\nmode=[700]\nPASS\n`, r.stderr);
  assert.equal(/^-c/m.test(env.calls()), false);
  // 0755 is still BLOCKED through the same dialect.
  fs.chmodSync(home, 0o755);
  assert.equal(bash(`${hostLib} b1_lima_home_check ${q(home)} || true`, { PATH: env.PATH }).stdout, 'BLOCKED\n');
});

test('stat portability: on this platform a created 0700 home reports exactly "700" and exactly the uid', (t) => {
  const fresh = path.join(tmp(t), 'fresh');
  const r = bash(`${hostLib} umask 022; b1_lima_home_check ${q(fresh)}; b1_stat_mode ${q(fresh)}; b1_stat_uid ${q(fresh)}`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `PASS\n700\n${UID}\n`, 'one line each: no filesystem output, no concatenation');
});

// ---- persistent home ----------------------------------------------------------------------------------------
test('home: the dedicated path is $HOME/.prb1-lima, never /private/tmp or /tmp, and independent of the cwd', (t) => {
  const home = shortTmp(t);
  const short = tmp(t), deep = path.join(tmp(t), ...Array.from({ length: 8 }, () => 'a-very-long-repository-directory-name'));
  fs.mkdirSync(deep, { recursive: true });
  const outs = [short, deep].map((cwd) => bash(`${hostLib} b1_lima_home_path`, { cwd, env: { HOME: home } }));
  for (const o of outs) assert.equal(o.status, 0, o.stderr);
  assert.equal(outs[0].stdout, `${home}/.prb1-lima`);
  assert.equal(outs[1].stdout, outs[0].stdout);
  assert.equal(/^\/(private\/)?tmp\/prb1/.test(outs[0].stdout), false);
  assert.equal(fs.readFileSync(path.join(B1, 'lib/host.sh'), 'utf8').includes('/private/tmp'), false);
  assert.notEqual(path.basename(outs[0].stdout), '.lima', 'separate from the ordinary Lima home');
});

test('home: an empty, relative, root, malformed or non-existent HOME is B1_BLOCKED (no path printed)', (t) => {
  const d = tmp(t);
  const file = path.join(d, 'file'); fs.writeFileSync(file, '');
  const spaced = path.join(d, 'with space'); fs.mkdirSync(spaced);
  const cases = [undefined, '', 'relative/home', '/', `${d}/`, spaced, path.join(d, 'missing'), `${d}/../${path.basename(d)}`, `${d}/./x`, file];
  for (const h of cases) {
    const env = h === undefined ? {} : { HOME: h };
    const r = bash(`${hostLib} rc=0; out="$(b1_lima_home_path)" || rc=$?; echo "rc=$rc out=[$out]"`, { env });
    assert.equal(r.stdout, 'rc=1 out=[]\n', String(h));
  }
  assert.ok(RUN.includes('LIMA_HOME="$(b1_lima_home_path)" || blocked'));
});

test('home: the socket budget under a real HOME is 103 -> PASS and 104 -> BLOCKED (byte length)', (t) => {
  const base = shortTmp(t);
  const name = 'b1-0123456789ab-pf2';
  const homeFor = (total) => {   // a HOME such that $HOME/.prb1-lima/<name>/<sock> is exactly `total` bytes
    const need = total - SOCK.length - name.length - '.prb1-lima'.length - 3;
    const h = base + '/' + 'p'.repeat(need - base.length - 1);
    fs.mkdirSync(h, { recursive: true });
    return h;
  };
  for (const [total, expected] of [[103, 'PASS'], [104, 'BLOCKED']]) {
    const home = homeFor(total);
    const r = bash(`${hostLib} h="$(b1_lima_home_path)"; printf '%s' "$h/${name}/${SOCK}" | LC_ALL=C wc -c | tr -d ' '; b1_socket_path_check "$h" ${name} || true`, { env: { HOME: home } });
    assert.equal(r.stdout, `${total}\n${expected}\n`, String(total));
  }
});

// ---- missing runtime home -----------------------------------------------------------------------------------
function stub(d, { list = 'ok', del = 0 } = {}) {
  const st = path.join(d, 'state'); fs.mkdirSync(st, { recursive: true });
  const f = path.join(d, 'limactl');
  fs.writeFileSync(f, `#!/bin/sh
echo "$* home=\${LIMA_HOME:-}" >> '${d}/calls'
case "$1" in
  list) ${list === 'ok' ? `ls '${st}'` : 'exit 7'} ;;
  delete) for a in "$@"; do last="$a"; done; [ ${del} -eq 0 ] && rm -f '${st}'/"$last"; exit ${del} ;;
esac
exit 0
`, { mode: 0o755 });
  return { limactl: f, present: (n) => fs.writeFileSync(path.join(st, n), ''),
    calls: () => (fs.existsSync(path.join(d, 'calls')) ? fs.readFileSync(path.join(d, 'calls'), 'utf8') : '') };
}
const recover = (s, ledger, log, cur, legacy = '') =>
  bash(`${hostLib} rc=0; b1_recover_vms ${q(s.limactl)} ${q(ledger)} ${q(log)} ${q(cur)} ${q(legacy)} || rc=$?; echo "rc=$rc"`);

test('missing home: intent + recorded home missing -> VERIFY_ERROR, no done, limactl not run', (t) => {
  const d = tmp(t), s = stub(d), gone = path.join(d, 'gone'), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  fs.writeFileSync(ledger, `intent b1-0123456789ab-r ${gone}\n`);
  const r = recover(s, ledger, log, gone);
  assert.match(r.stdout, /rc=1/, r.stderr);
  assert.equal(fs.readFileSync(ledger, 'utf8'), `intent b1-0123456789ab-r ${gone}\n`, 'no done is written');
  assert.equal(fs.readFileSync(`${log}.recovery`, 'utf8'), 'b1-0123456789ab-r VERIFY_ERROR\n');
  assert.equal(s.calls(), '', 'limactl is not asked to inspect a vanished home');
  assert.equal(fs.existsSync(gone), false, 'recovery does not recreate the home');
});

test('missing home: created + recorded home missing -> VERIFY_ERROR, no done, no delete', (t) => {
  const d = tmp(t), s = stub(d), gone = path.join(d, 'gone'), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  fs.writeFileSync(ledger, `intent b1-0123456789ab-p ${gone}\ncreated b1-0123456789ab-p\n`);
  const r = recover(s, ledger, log, gone);
  assert.match(r.stdout, /rc=1/, r.stderr);
  assert.equal(fs.readFileSync(ledger, 'utf8').includes('done '), false);
  assert.equal(fs.readFileSync(`${log}.recovery`, 'utf8'), 'b1-0123456789ab-p VERIFY_ERROR\n');
  assert.equal(/^delete/m.test(s.calls()), false);
  // The direct verified delete also refuses a missing home.
  const out = bash(`${hostLib} b1_vm_delete_verified ${q(s.limactl)} b1-0123456789ab-p ${q(ledger)} ${q(log)} ${q(gone)}`).stdout;
  assert.equal(out, 'VERIFY_ERROR\n');
  assert.equal(s.calls(), '');
});

test('missing home: a missing, symlinked or non-directory home is never ABSENT; the run creates its home only after recovery', (t) => {
  const d = tmp(t), s = stub(d);   // the stub would list nothing (an "empty home")
  const real = ownedDir(path.join(d, 'real'));
  const link = path.join(d, 'link'); fs.symlinkSync(real, link);
  const file = path.join(d, 'file'); fs.writeFileSync(file, '');
  for (const h of [path.join(d, 'gone'), link, file, ''])
    assert.equal(bash(`${hostLib} b1_vm_presence ${q(s.limactl)} ${q(h)} b1-0123456789ab-r`).stdout, 'VERIFY_ERROR\n', h);
  assert.equal(bash(`${hostLib} b1_vm_presence ${q(s.limactl)} ${q(real)} b1-0123456789ab-r`).stdout, 'ABSENT\n');
  // Run order: an existing home is validated before recovery, a missing one is created only after recovery.
  const guarded = RUN.indexOf('if [ -e "$LIMA_HOME" ] || [ -L "$LIMA_HOME" ]; then');
  const recovery = RUN.indexOf('b1_recover_vms "$LIMACTL"');
  const checks = [...RUN.matchAll(/\[ "\$\(b1_lima_home_check "\$LIMA_HOME"\)" = PASS \] \|\| blocked/g)].map((m) => m.index);
  assert.equal(checks.length, 2);
  assert.ok(guarded > 0 && guarded < checks[0] && checks[0] < recovery && recovery < checks[1]);
  assert.ok(checks[1] < RUN.indexOf('stage SYNTHETIC_FIXTURES') && checks[1] < RUN.indexOf('stage VM_CREATE'));
});

// ---- existing recovery (kept) ---------------------------------------------------------------------------------
test('existing home: intent + home exists + inspection succeeds + absent -> INTENT_ABSENT_CONFIRMED', (t) => {
  const d = tmp(t), s = stub(d), home = ownedDir(path.join(d, 'home')), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  fs.writeFileSync(ledger, `intent b1-0123456789ab-rf2 ${home}\n`);
  const r = recover(s, ledger, log, home);
  assert.match(r.stdout, /rc=0/, r.stderr);
  assert.match(s.calls(), new RegExp(`^list --quiet home=${home}$`, 'm'));
  assert.equal(/^delete/m.test(s.calls()), false);
  assert.ok(fs.readFileSync(ledger, 'utf8').endsWith('done b1-0123456789ab-rf2\n'));
  assert.equal(fs.readFileSync(`${log}.recovery`, 'utf8'), 'b1-0123456789ab-rf2 INTENT_ABSENT_CONFIRMED\n');
});

test('existing home: created + home exists + instance present -> verified delete (DELETED, done)', (t) => {
  const d = tmp(t), s = stub(d), home = ownedDir(path.join(d, 'home')), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  s.present('b1-0123456789ab-pf1');
  fs.writeFileSync(ledger, `intent b1-0123456789ab-pf1 ${home}\ncreated b1-0123456789ab-pf1\n`);
  const r = recover(s, ledger, log, home);
  assert.match(r.stdout, /rc=0/, r.stderr);
  const calls = s.calls().split('\n').filter(Boolean);
  assert.deepEqual(calls.map((c) => c.split(' ')[0]), ['delete', 'list'], 'delete, then the inspection');
  assert.ok(calls.every((c) => c.endsWith(`home=${home}`)));
  assert.ok(fs.readFileSync(ledger, 'utf8').endsWith('done b1-0123456789ab-pf1\n'));
  assert.equal(fs.readFileSync(`${log}.recovery`, 'utf8'), 'b1-0123456789ab-pf1 DELETED\n');
});

test('legacy: the 2026-11-03 legacy home missing -> VERIFY_ERROR; the earlier ledger line is not rewritten', (t) => {
  const d = tmp(t), s = stub(d), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  const failed = 'b1-20261103T130730Z-40090-reference';
  fs.writeFileSync(ledger, `vm ${failed}\n`);
  const r = recover(s, ledger, log, ownedDir(path.join(d, 'cur')), path.join(d, 'lima-home'));
  assert.match(r.stdout, /rc=1/, r.stderr);
  assert.equal(fs.readFileSync(ledger, 'utf8'), `vm ${failed}\n`);
  assert.equal(fs.readFileSync(`${log}.recovery`, 'utf8'), `${failed} VERIFY_ERROR\n`);
  assert.equal(s.calls(), '');
  // With the legacy home present the existing resolution still applies (path-ledger.test.mjs keeps the full case).
  fs.mkdirSync(path.join(d, 'lima-home'));
  assert.match(recover(s, ledger, log, path.join(d, 'cur'), path.join(d, 'lima-home')).stdout, /rc=0/);
  assert.ok(fs.readFileSync(ledger, 'utf8').startsWith(`vm ${failed}\n`));
  assert.ok(fs.readFileSync(ledger, 'utf8').includes(`done ${failed}`));
});
