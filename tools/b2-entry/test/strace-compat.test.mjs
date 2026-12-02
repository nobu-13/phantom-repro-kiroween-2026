// EC-ACC-48 strace execution / parser compatibility (Remote Audit on 2ee7844, REWORK_REQUIRED). The guest's strace
// options must keep the process exit records that parseStrace requires (EC-ACC-47): `-q` suppresses only the attach,
// detach and personality messages; `-qq` also suppresses the process exit status (strace(1),
// https://man7.org/linux/man-pages/man1/strace.1.html). No network, no Lima, no VM, no strace run: static checks of the
// guest invocation and the parser / extractor on synthetic records in the format that invocation produces.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildManifest, classify, extract, parseStrace, straceEvents } from '../lib/engagement.mjs';
import { ART, B2E, STATUS_OK, artifact, observerFile, strace, uid } from './support.mjs';

const GUEST = fs.readFileSync(path.join(B2E, 'guest/entry-guest.sh'), 'utf8');
// The code lines of the guest (comments removed): a "-qq" in a comment is documentation, not an option.
const CODE = GUEST.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
// The exact tracer argv of b2e_launch. Only the quiet level changed (-qq -> -q); the observer (root, outside the unit
// cgroup, -o controller-owned file), the traced set, -f (process tree lineage) and -y (path binding) are unchanged.
const STRACE_ARGV = 'pre=("${B2E_STRACE:-strace}" -f -q -y -e trace=open,openat,openat2,creat,execve,execveat -e signal=none -o "${B2E_STRACE_OUT:-${tracer#strace:}}" --)';

test('EC-ACC-48 the guest runs strace with -q (exit records kept); -qq / --quiet=...exit / -qqq is a static FAIL', () => {
  const lines = CODE.split('\n').filter((l) => /\bstrace\b/.test(l) && /\bpre=\(/.test(l));
  assert.equal(lines.length, 1, 'exactly one strace invocation');
  assert.equal(lines[0].trim().replace(/^strace:\*\) /, '').replace(/ ;;$/, ''), STRACE_ARGV);
  const argv = lines[0].slice(lines[0].indexOf('pre=(')).split(/\s+/);
  assert.equal(argv.filter((a) => a === '-q').length, 1);
  // Any option that suppresses the exit records is rejected, wherever it appears in the guest code.
  assert.doesNotMatch(CODE, /(^|\s)-q{2,}(\s|$)/m);
  assert.doesNotMatch(CODE, /--quiet=[^\s]*(exit|all)/);
  assert.doesNotMatch(CODE, /(^|\s)-[a-pr-zA-Z]*q[a-zA-Z]*q/m);   // combined short options such as -fqq
  // The same check applied to the old (-qq) invocation fails: the guard is not vacuous.
  const old = CODE.replace(' -f -q -y ', ' -f -qq -y ');
  assert.match(old, /(^|\s)-q{2,}(\s|$)/m);
  // The observer is still the controller: the trace file is root-owned 0600 (assertTrustedObserverFile) and lineage is
  // the traced tree (TRACED); nothing about who observes or what is traced changed.
  assert.match(fs.readFileSync(path.join(B2E, 'lib/engagement.mjs'), 'utf8'), /reliability: 'TRACED'/);
});

const ROOT_EXEC = '100 execve("/opt/b2e/node/bin/node", ["node", "x"], 0xffffd8a8 /* 6 vars */) = 0';
const CHILD_OPEN = `101 openat(AT_FDCWD</run/b1u/work>, "${ART}", O_RDONLY|O_CLOEXEC) = 5<${ART}>`;
test('EC-ACC-48 a -q trace with valid root and child exit records is complete; a missing exit record is not', (t) => {
  // -q output: no attach / detach messages, one exit record per traced process.
  for (const tail of [['101 +++ exited with 0 +++', '100 +++ exited with 0 +++'], ['101 +++ killed by SIGKILL +++', '100 +++ exited with 137 +++']]) {
    const p = parseStrace([ROOT_EXEC, CHILD_OPEN, ...tail].join('\n') + '\n');
    assert.equal(p.parsed, true); assert.equal(p.complete, true, tail.join('|'));
  }
  const p0 = parseStrace(strace.positive);
  assert.equal(p0.parsed, true); assert.equal(p0.complete, true);
  // -qq output of the same run (no exit records), a missing child exit, a missing root exit: incomplete.
  const m = buildManifest(artifact(t));
  for (const text of [[ROOT_EXEC, CHILD_OPEN], [ROOT_EXEC, CHILD_OPEN, '100 +++ exited with 0 +++'], [ROOT_EXEC, CHILD_OPEN, '101 +++ exited with 0 +++']]) {
    const body = text.join('\n') + '\n';
    const p = parseStrace(body);
    assert.equal(p.parsed, true); assert.equal(p.complete, false, body);
    assert.equal(extract({ method: 'strace', observerFile: observerFile(t, body), manifest: m, status: STATUS_OK, ownerUid: uid() }).result, 'EXTRACTOR_FAILED', body);
  }
});
test('EC-ACC-48 unresolved unfinished and malformed observer records stay EXTRACTOR_FAILED', (t) => {
  const m = buildManifest(artifact(t));
  const ex = (lines) => extract({ method: 'strace', observerFile: observerFile(t, lines.join('\n') + '\n'), manifest: m, status: STATUS_OK, ownerUid: uid() });
  const exits = ['101 +++ exited with 0 +++', '100 +++ exited with 0 +++'];
  const unresolved = ex([ROOT_EXEC, `101 openat(AT_FDCWD</run/b1u/work>, "${ART}", O_RDONLY <unfinished ...>`, ...exits]);
  assert.equal(unresolved.result, 'EXTRACTOR_FAILED'); assert.equal(unresolved.parse_failure, 'UNRESOLVED_UNFINISHED');
  for (const [bad, reason] of [['b2e injected malformed line', 'LINE_WITHOUT_PID'], ['101 openat(AT_FDCWD, "/x") = banana', 'MALFORMED_CALL'],
    ['101 +++ exited with x +++', 'MALFORMED_CALL'], ['101 +++ superseded by execve in pid 100 +++', 'MALFORMED_CALL'], ['101 <... openat resumed>) = 3', 'RESUMED_WITHOUT_UNFINISHED']]) {
    const r = ex([ROOT_EXEC, CHILD_OPEN, bad, ...exits]);
    assert.equal(r.result, 'EXTRACTOR_FAILED', bad); assert.equal(r.parse_failure, reason, bad);
  }
});
test('EC-ACC-48 ENGAGED_TRUE still needs target completion, artifact binding and strong lineage', (t) => {
  const m = buildManifest(artifact(t));
  const ex = (text, status = STATUS_OK) => extract({ method: 'strace', observerFile: observerFile(t, text), manifest: m, status, ownerUid: uid() });
  const full = [ROOT_EXEC, CHILD_OPEN, '101 +++ exited with 0 +++', '100 +++ exited with 0 +++'].join('\n') + '\n';
  assert.equal(ex(full).result, 'ENGAGED_TRUE');   // control
  // Target completion (EC-ACC-29 / EC-ACC-35).
  for (const te of ['TARGET_FAILED', 'RESULT_NOT_CONFIRMED', 'NOT_REAPED', 'SETUP_FAILED']) assert.equal(ex(full, { ...STATUS_OK, target_execution: te }).result, 'EXTRACTOR_FAILED', te);
  assert.equal(ex(full, { ...STATUS_OK, observer_exit_clean: 'NO' }).result, 'EXTRACTOR_FAILED');
  // Artifact binding: the same open of a same-named file outside the artifact root is not engagement.
  assert.equal(ex(strace.mock).result, 'ENGAGED_FALSE');
  // Strong lineage: a BOUND target event with a weak reliability is never ENGAGED_TRUE.
  const events = straceEvents(parseStrace(full), m);
  assert.ok(events.some((e) => e.binding === 'BOUND' && e.reliability === 'TRACED' && e.success));
  const base = { available: true, artifactUnchanged: true, started: true, parsed: true, complete: true, overflow: false, targetCompleted: true };
  assert.equal(classify({ ...base, events }), 'ENGAGED_TRUE');
  for (const reliability of ['PID', 'NONE']) assert.equal(classify({ ...base, events: events.map((e) => ({ ...e, reliability })) }), 'EXTRACTOR_FAILED', reliability);
  assert.equal(classify({ ...base, complete: false, events }), 'EXTRACTOR_FAILED');
});
