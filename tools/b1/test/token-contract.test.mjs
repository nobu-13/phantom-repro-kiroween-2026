// Producer / sanitizer closed-token contract (actual run: B1_SANITIZE_FAILED raw_observation_token:26, the guest
// kernel observation kept lower-case letters while the sanitizer TOKEN is /^[A-Z0-9_]{1,64}$/).
// The sanitizer is NOT changed; the producer is. No network, no VM: `uname` is a stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseObservations } from '../sanitize-evidence.mjs';

const B1 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUEST = fs.readFileSync(path.join(B1, 'guest/probe-guest.sh'), 'utf8');
const SANITIZER = fs.readFileSync(path.join(B1, 'sanitize-evidence.mjs'), 'utf8');
const TOKEN = /^[A-Z0-9_]{1,64}$/;
const guestLib = `B1_GUEST_LIB_ONLY=1 source '${path.join(B1, 'guest/probe-guest.sh')}';`;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-tok-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
const run = (script, env = {}, PATH = process.env.PATH) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH, ...env }, timeout: 30000 });
// A stub uname that prints a fixed release (-r) and machine (-m) string.
function unameStub(t, { release, machine = 'aarch64' }) {
  const d = tmp(t);
  fs.writeFileSync(path.join(d, 'uname'), `#!/bin/sh\ncase "$1" in -r) printf '%s\\n' ${q(release)} ;; -m) printf '%s\\n' ${q(machine)} ;; *) echo Linux ;; esac\n`, { mode: 0o755 });
  return `${d}:${process.env.PATH}`;
}
// The input goes through stdin (arguments cannot carry NUL bytes), exactly like the producers' pipes.
const token = (prefix, fallback, input) => spawnSync('bash', ['-c', `${guestLib} b1_closed_token ${q(prefix)} ${q(fallback)}`],
  { encoding: 'utf8', input, env: { PATH: process.env.PATH }, timeout: 30000 }).stdout;
function identity(t, { release, machine, ID, VERSION_ID }) {
  const env = {};
  if (ID !== undefined) env.ID = ID;
  if (VERSION_ID !== undefined) env.VERSION_ID = VERSION_ID;
  const r = run(`${guestLib} unset ID VERSION_ID; ${ID !== undefined ? 'ID="$ID_IN";' : ''} ${VERSION_ID !== undefined ? 'VERSION_ID="$VERSION_ID_IN";' : ''} identity_token_obs`,
    { ID_IN: ID ?? '', VERSION_ID_IN: VERSION_ID ?? '' }, unameStub(t, { release, machine }));
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
const valueOf = (out, check) => JSON.parse(out.split('\n').filter(Boolean).find((l) => l.includes(`"check":"${check}"`))).observed;

// ---- kernel ----------------------------------------------------------------------------------------------
test('kernel: 6.17.0-100-generic becomes an upper-case token with K kept', (t) => {
  const out = identity(t, { release: '6.17.0-100-generic', ID: 'ubuntu', VERSION_ID: '26.04' });
  assert.equal(valueOf(out, 'kernel'), 'K6_17_0_100_GENERIC');
  assert.match(valueOf(out, 'kernel'), TOKEN);
});

test('kernel: no lower-case letter survives and "-" / "." become "_"', (t) => {
  const v = valueOf(identity(t, { release: '5.15.0-1-aws-arm64+rc.x', ID: 'ubuntu', VERSION_ID: '26.04' }), 'kernel');
  assert.equal(/[a-z]/.test(v), false);
  assert.equal(v, 'K5_15_0_1_AWS_ARM64_RC_X');
  assert.equal(/[-.+]/.test(v), false);
});

test('kernel: the token is at most 64 characters; a very long release is truncated by the producer', (t) => {
  const exact = valueOf(identity(t, { release: 'a'.repeat(63), ID: 'ubuntu', VERSION_ID: '1' }), 'kernel');
  assert.equal(exact, 'K' + 'A'.repeat(63)); assert.equal(exact.length, 64);
  for (const n of [64, 65, 300, 5000]) {
    const v = valueOf(identity(t, { release: '6.17.0-' + 'x'.repeat(n), ID: 'ubuntu', VERSION_ID: '1' }), 'kernel');
    assert.equal(v.length, 64, String(n));
    assert.match(v, TOKEN);
    assert.ok(v.startsWith('K6_17_0_XXX'));
  }
});

test('kernel: unexpected symbols leave no invalid character; an empty release is KUNKNOWN', (t) => {
  const v = valueOf(identity(t, { release: 'a b\t"quoted" $(x) `y` ;|&<>*?/\\ é\u0000', ID: 'ubuntu', VERSION_ID: '1' }), 'kernel');
  assert.match(v, TOKEN);
  assert.equal(/[^A-Z0-9_]/.test(v), false);
  assert.equal(valueOf(identity(t, { release: '', ID: 'ubuntu', VERSION_ID: '1' }), 'kernel'), 'KUNKNOWN');
  assert.equal(valueOf(identity(t, { release: '---', ID: 'ubuntu', VERSION_ID: '1' }), 'kernel'), 'K___');
});

// ---- other dynamic observations ------------------------------------------------------------------------------
test('os_id, os_version and arch are valid tokens, including odd and missing values', (t) => {
  const cases = [
    [{ ID: 'ubuntu', VERSION_ID: '26.04', machine: 'aarch64' }, ['UBUNTU', 'V26_04', 'AARCH64']],
    [{ ID: 'opensuse-leap', VERSION_ID: '15.6 LTS (x)', machine: 'arm64' }, ['OPENSUSE_LEAP', 'V15_6_LTS__X_', 'ARM64']],
    [{ machine: 'x86_64' }, ['UNKNOWN', 'VUNKNOWN', 'X86_64']],   // ID / VERSION_ID unset -> the "unknown" default
    [{ ID: '', VERSION_ID: '', machine: '' }, ['UNKNOWN', 'VUNKNOWN', 'UNKNOWN']],
    [{ ID: 'a'.repeat(200), VERSION_ID: '1'.repeat(200), machine: 'b'.repeat(200) }, ['A'.repeat(64), 'V' + '1'.repeat(63), 'B'.repeat(64)]],
  ];
  for (const [input, [id, version, arch]] of cases) {
    const out = identity(t, { release: '6.17.0-1-generic', ...input });
    assert.equal(valueOf(out, 'os_id'), id); assert.equal(valueOf(out, 'os_version'), version); assert.equal(valueOf(out, 'arch'), arch);
    for (const c of ['os_id', 'os_version', 'arch', 'kernel']) assert.match(valueOf(out, c), TOKEN, c);
  }
});

test('ptrace_scope: the value is S + a closed token (0-3, NA, empty or garbage)', () => {
  for (const [input, expected] of [['0\n', 'S0'], ['3\n', 'S3'], ['NA', 'SNA'], ['', 'SNA'], ['weird value/1\n', 'SWEIRD_VALUE_1'], ['9'.repeat(200), 'S' + '9'.repeat(63)]]) {
    const v = token('S', 'NA', input);
    assert.equal(v, expected, JSON.stringify(input)); assert.match(v, TOKEN);
  }
  // The tracing mode uses the helper with the same prefix and fallback.
  assert.ok(GUEST.includes(`| b1_closed_token S NA)"`));
  assert.equal(GUEST.includes('"S$(cat'), false, 'no raw command output is concatenated into an observation');
});

test('helper: every output is 1..64 characters of [A-Z0-9_] for any prefix and input', () => {
  const inputs = ['', ' ', '\n\n', 'abc', 'A-B.C', 'é', '\u0000', 'x'.repeat(10000), 'a\nb\r\nc'];
  for (const prefix of ['', 'K', 'V', 'S']) for (const input of inputs) {
    const v = token(prefix, 'UNKNOWN', input);
    assert.match(v, TOKEN, `${prefix}|${JSON.stringify(input.slice(0, 10))}`);
  }
  assert.equal(token('K', 'UNKNOWN', 'a\nb\r\nc'), 'KABC', 'line breaks are removed, not turned into extra characters');
});

// ---- audit of every observation call -----------------------------------------------------------------------
// Every `obs <probe> <check> <observed>` in the guest script must have a literal closed token or one of the
// explicitly reviewed closed producers as <observed>.
function observedExpressions(text) {
  const found = [];
  text.split('\n').forEach((line, i) => {
    if (/^\s*#/.test(line) || /^obs\(\)/.test(line)) return;
    for (const seg of line.split(/\bobs /).slice(1)) {
      const m = /^([A-Z]) /.exec(seg); if (!m) continue;
      let k = m[0].length;
      const word = () => {   // one shell word, honouring double quotes and nested $( )
        const start = k;
        const dq = () => { k++; while (k < seg.length && seg[k] !== '"') { if (seg[k] === '\\') k++; else if (seg[k] === '$' && seg[k + 1] === '(') sub(); k++; } };
        const sub = () => { k += 2; let d = 1; while (k < seg.length && d > 0) { const c = seg[k]; if (c === '"') { dq(); } else if (c === '(') d++; else if (c === ')') { d--; if (d === 0) break; } else if (c === '\\') k++; k++; } };
        if (seg[k] === '"') { dq(); k++; } else { while (k < seg.length && !/[\s;]/.test(seg[k])) k++; }
        return seg.slice(start, k);
      };
      word();            // check name
      while (seg[k] === ' ') k++;
      found.push({ line: i + 1, observed: word() });
    }
  });
  return found;
}
const REVIEWED = [
  /^"\$\(.*\| b1_closed_token [^)]*\)"$/,      // normalized by the helper
  /^"\$\(cmp_ns "\$inner" "\$outer"\)"$/,       // DISTINCT | SHARED
  /^"\$\(classify_limit_raise .*\)"$/,          // RAISED | DENIED | VERIFY_ERROR
  /^"\$\(unit_leftovers \w+\)"$/,               // NONE | LEFTOVER | VERIFY_ERROR
  /^"\$dropped"$/,                              // POLICY_DROPPED | NOT_DROPPED | NOT_RUN
  /^"\$\(closed_choice "[^"]*"( [A-Z0-9_]+)+\)"$/,   // one of the listed tokens, else VERIFY_ERROR
  /^"\$\(classify_limit_raise_proof( "\$\w+")+\)"$/,   // RAISED | DENIED | VERIFY_ERROR
  /^"\$\(canary_scan_(files|session_env|process_env) [^"$`;|&]*\)"$/,   // PRESENT | ABSENT
];
test('audit: every observed value in probe-guest.sh is a literal token or a reviewed closed producer', () => {
  const calls = observedExpressions(GUEST);
  assert.ok(calls.length > 60, `parsed ${calls.length} observation calls`);
  const bad = calls.filter((c) => !(TOKEN.test(c.observed.replace(/^"|"$/g, '')) && !c.observed.includes('$')) && !REVIEWED.some((re) => re.test(c.observed)));
  assert.deepEqual(bad, []);
  // The reviewed producers really are closed.
  const closed = (fn, args) => run(`${guestLib} ${fn} ${args}`).stdout.trim();
  for (const v of [closed('classify_limit_raise', "RAISED ''"), closed('classify_limit_raise', "DENIED '10 20'"), closed('classify_limit_raise', "X ''"), closed('cmp_ns', 'a b'), closed('cmp_ns', 'a a')])
    assert.match(v, TOKEN);
  // closed_choice never passes an unlisted or free-text value through.
  for (const [args, expected] of [["YES YES NO", 'YES'], ["'' YES NO", 'VERIFY_ERROR'], ["'yes' YES NO", 'VERIFY_ERROR'], ["'/x 1.2.3.4' YES NO", 'VERIFY_ERROR'], ["OK OK FAILED", 'OK']])
    assert.equal(closed('closed_choice', args), expected, args);
  for (const args of ["YES YES DENIED 1 1", "NO YES DENIED 1 1", "YES YES RAISED 1 1", "YES YES DENIED 1 2", "'' '' '' '' ''", "YES YES 'free text' 1 1"])
    assert.match(closed('classify_limit_raise_proof', args), /^(RAISED|DENIED|VERIFY_ERROR)$/, args);
  for (const fn of ['canary_scan_files /nonexistent', 'canary_scan_session_env /nonexistent', 'canary_scan_process_env /nonexistent'])
    assert.match(closed(fn, ''), /^(PRESENT|ABSENT)$/, fn);
  assert.equal(GUEST.includes('K$(uname'), false, 'the old kernel producer is gone');
});

// ---- producer -> sanitizer, one boundary test ------------------------------------------------------------------
test('cross-component: guest identity output, as the host records it, passes the unchanged sanitizer parser', (t) => {
  // The host (run-b1-probes.sh) prepends the side to each guest line exactly like this.
  assert.ok(fs.readFileSync(path.join(B1, 'run-b1-probes.sh'), 'utf8').includes(`sed -e "s/^{/{\\"side\\":\\"$side\\",/"`));
  const releases = ['6.17.0-100-generic', '6.8.0-1017-aws', '7.0.0-rc1+', 'x'.repeat(400), '', 'weird kernel "name" $(id)'];
  for (const release of releases) {
    const guestOut = identity(t, { release, ID: 'Ubuntu', VERSION_ID: '26.04' });
    const lines = guestOut.split('\n').filter(Boolean).map((l) => l.replace(/^\{/, '{"side":"reference",'));
    assert.equal(lines.length, 4);
    const parsed = parseObservations(lines.join('\n') + '\n');   // throws raw_observation_token:<n> on a violation
    assert.deepEqual(parsed.map((o) => o.check).sort(), ['arch', 'kernel', 'os_id', 'os_version']);
    for (const o of parsed) assert.match(o.observed, TOKEN);
  }
  // The exact value observed in the failing run (kernel, 17 characters, lower-case) is rejected by the sanitizer
  // as before: the producer was fixed, the contract was not widened.
  assert.throws(() => parseObservations('{"side":"reference","probe":"B","check":"kernel","observed":"K6_17_0_100_generic"}\n'), /raw_observation_token:1/);
  assert.throws(() => parseObservations('{"side":"reference","probe":"B","check":"kernel","observed":"K' + 'A'.repeat(64) + '"}\n'), /raw_observation_token:1/);
  assert.ok(SANITIZER.includes('const TOKEN = /^[A-Z0-9_]{1,64}$/;'));
});
