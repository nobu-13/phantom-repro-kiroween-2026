#!/usr/bin/env node
// EC-02 engagement comparison: observer-output parsers and the fail-closed classifier used by the comparison
// probe (guest, pinned Node.js) and by the synthetic tests (host). This is NOT the B2 engagement extractor.
//
// Inputs are controller-owned observer records only (strace -o file, fanotify / inotify listener output). Target
// stdout, stderr and target-writable files are never inputs: a self-claim or a fake trace cannot reach the
// classifier. The observer file itself must be a root-owned 0600 regular file (assertTrustedObserverFile).
//
// Results (design.md §6.2): ENGAGED_TRUE | ENGAGED_FALSE | EXTRACTOR_FAILED (start failure, incomplete or
// malformed trace, queue overflow, lineage or binding not established) | NOT_RUN (method not available) |
// VERIFY_ERROR (controller-side precondition not met). Nothing is inferred from a missing record.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { recordKind } from './diagnostics.mjs';

export const RESULTS = Object.freeze(['ENGAGED_TRUE', 'ENGAGED_FALSE', 'EXTRACTOR_FAILED', 'NOT_RUN', 'VERIFY_ERROR']);
export const METHODS = Object.freeze(['strace', 'fanotify', 'inotify']);
export const UNIT_ARTIFACT_ROOT = '/run/b1u/artifact';

// ---- manifest (controller side) --------------------------------------------------------------------------------
export function buildManifest(artifactRoot, unitRoot = UNIT_ARTIFACT_ROOT) {
  const files = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, name), st = fs.lstatSync(p);
      if (st.isSymbolicLink()) throw new Error('manifest_symlink');
      if (st.isDirectory()) walk(p);
      else if (st.isFile()) {
        files.push({ rel: path.relative(artifactRoot, p).split(path.sep).join('/'),
          sha256: crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'), devIno: `${st.dev}:${st.ino}` });
      } else throw new Error('manifest_special_file');
    }
  };
  walk(artifactRoot);
  return { unitRoot, files };
}
export function manifestDigest(m) {
  return crypto.createHash('sha256').update(JSON.stringify(m.files.map((f) => [f.rel, f.sha256]))).digest('hex');
}

// ---- strace (-f -q -y -e trace=open,openat,openat2,creat,execve,execveat -e signal=none -o FILE) -------------
// EC-ACC-48: -q keeps the "+++ exited with N +++" / "+++ killed by SIG... +++" records that the completeness rule
// below (EC-ACC-47: every traced process has an exit record) depends on; -qq would suppress them (strace(1)).
const FILE_CALLS = new Set(['open', 'openat', 'openat2', 'creat', 'execve', 'execveat']);
export function unescapeStrace(s) {
  return s.replace(/\\(x[0-9a-fA-F]{2}|[0-7]{1,3}|.)/g, (_, e) => {
    if (e[0] === 'x') return String.fromCharCode(parseInt(e.slice(1), 16));
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8));
    return { n: '\n', t: '\t', r: '\r', v: '\v', f: '\f' }[e] ?? e;
  });
}
function stringArgs(args) {
  const out = []; const re = /"((?:[^"\\]|\\.)*)"/g; let m;
  while ((m = re.exec(args)) !== null) out.push(unescapeStrace(m[1]));
  return out;
}
// Splits "name(args) = result" at the LAST ")<whitespace>= ". strace aligns return values in a column (`-a column`,
// default 40, strace(1)), so a short record such as a resumed one is padded: "<... openat resumed>)          = 5<...>"
// (EC-ACC-44). The result must be a closed shape: a number (optionally with a -y path decoration), "-1 E... (...)",
// or "?" (the call did not return); anything else is a malformed record.
const RESULT_SHAPE = /^(-?\d+(<.*>)?|-1 E[A-Z0-9]+( \(.*\))?|\?( <unavailable>)?)$/;
function splitCall(text) {
  const m = /^([a-z_0-9]+)\(/.exec(text); if (!m) return undefined;
  let at = -1, len = 0;
  for (const x of text.matchAll(/\)[ \t]+= /g)) { at = x.index; len = x[0].length; }
  if (at < 0) return undefined;
  const result = text.slice(at + len).trim();
  if (!RESULT_SHAPE.test(result)) return undefined;
  return { name: m[1], args: text.slice(m[0].length, at), result };
}
// The closed outcome of a call's result: SUCCESS (a non-negative value), ERROR (-1 E...), UNFINISHED (? : the call
// did not return, e.g. the process exited during it).
export function callOutcome(result) {
  if (/^\?/.test(result)) return 'UNFINISHED';
  if (/^-1 E/.test(result)) return 'ERROR';
  return /^\d+(<.*>)?$/.test(result) ? 'SUCCESS' : 'ERROR';
}
// A parse failure carries a closed reason, the 1-based line number and the closed kind of the offending record
// (lib/diagnostics.mjs recordKind), never the record text (RC-08, EC-ACC-34).
export function parseStrace(text) {
  const lines = String(text).split('\n').filter((l) => l !== '');
  const pending = new Map(), exits = new Map(), calls = [];
  let rootPid;
  const fail = (reason, i, body) => ({ parsed: false, reason, line: i + 1, kind: recordKind(body) });
  for (const [i, line] of lines.entries()) {
    const m = /^(\d+) +(.*)$/.exec(line);
    if (!m) return fail('line_without_pid', i, line);
    const pid = m[1], body = m[2];
    rootPid ??= pid;
    if (/^\+\+\+ (exited with \d+|killed by SIG[A-Z0-9]+( \(core dumped\))?) \+\+\+$/.test(body)) { exits.set(pid, body); continue; }
    let text = body;
    const unf = /^(.*) <unfinished \.\.\.>$/.exec(body);
    if (unf) {
      // A process has at most one call in flight: a second unfinished record before the resume leaves the first unresolved.
      if (pending.has(pid)) return fail('unresolved_unfinished', pending.get(pid).i, pending.get(pid).body);
      pending.set(pid, { head: unf[1], i, body }); continue;
    }
    const res = /^<\.\.\. ([a-z_0-9]+) resumed>(.*)$/.exec(body);
    if (res) {
      const head = pending.get(pid)?.head;
      if (head === undefined || !head.startsWith(`${res[1]}(`)) return fail('resumed_without_unfinished', i, body);
      pending.delete(pid); text = head + res[2];
    }
    const c = splitCall(text);
    if (!c) return fail('malformed_call', i, body);
    calls.push({ pid, ...c });
  }
  if (rootPid === undefined) return { parsed: false, reason: 'empty_trace', line: 0, kind: 'NONE' };
  // Audit fix 3: an unfinished record that was never resumed is an unresolved call whose outcome is unknown; the trace
  // is not parseable Evidence (EXTRACTOR_FAILED, never ENGAGED_TRUE / ENGAGED_FALSE). The diagnostic names the first
  // unresolved record by line number and closed kind only.
  if (pending.size > 0) {
    const first = [...pending.values()].reduce((a, b) => (b.i < a.i ? b : a));
    return fail('unresolved_unfinished', first.i, first.body);
  }
  // Complete only when EVERY traced process has an exit record (the root's exit alone is not enough).
  const pids = new Set([...calls.map((c) => c.pid), ...exits.keys()]);
  return { parsed: true, complete: [...pids].every((p) => exits.has(p)) && exits.has(rootPid), rootPid, calls, pids };
}
export function straceEvents(parsedTrace, manifest) {
  const rels = new Set(manifest.files.map((f) => f.rel)); const root = `${manifest.unitRoot}/`;
  const events = [];
  for (const c of parsedTrace.calls) {
    if (!FILE_CALLS.has(c.name)) continue;
    // With -y a directory fd is printed as AT_FDCWD</dir> (unquoted), so the first quoted string is the path.
    const arg = stringArgs(c.args)[0];
    const decoded = /^(\d+)<(.*)>$/.exec(c.result);
    // Only a returned, successful call is an access; an error or an unfinished call never is (EC-ACC-44).
    const outcome = callOutcome(c.result);
    const success = outcome === 'SUCCESS' && (c.name.startsWith('exec') ? c.result === '0' : true);
    const resolved = decoded ? unescapeStrace(decoded[2]) : (arg && arg.startsWith('/') ? arg : null);
    let binding = 'UNBOUND';
    if (resolved && resolved.startsWith(root) && rels.has(resolved.slice(root.length))) binding = 'BOUND';
    // Every traced process descends from the traced launcher (strace -f): lineage is the trace itself (TRACED).
    events.push({ source: 'observer', method: 'strace', lineage: 'TARGET', reliability: 'TRACED', binding, success, pathClass: resolved ? 'PATH_DECODED' : 'PATH_UNAVAILABLE' });
  }
  return events;
}

// ---- fanotify listener (guest/fanotify_probe.py) ----------------------------------------------------------------
// READY | EV <mask-hex> <TARGET|OTHER|UNRESOLVED> <dev>:<ino> <sha256|NA> <PATH_IN_ARTIFACT_ROOT|PATH_OTHER|PATH_UNAVAILABLE>
// | OVERFLOW | ERROR <TOKEN> | DONE <count>
export function parseListener(text, kind) {
  const lines = String(text).split('\n').filter((l) => l !== '');
  const out = { parsed: true, started: false, complete: false, overflow: false, errors: [], events: [] };
  let done;
  for (const [i, line] of lines.entries()) {
    if (line === 'READY') { out.started = true; continue; }
    if (line === 'OVERFLOW') { out.overflow = true; continue; }
    let m;
    if ((m = /^ERROR ([A-Z0-9_]{1,64})$/.exec(line))) { out.errors.push(m[1]); continue; }
    if ((m = /^DONE (\d{1,9})$/.exec(line))) { if (done !== undefined) return { ...out, parsed: false, reason: 'listener_duplicate_done', line: i + 1, kind: 'OTHER' }; done = Number(m[1]); continue; }
    // FAN_REPORT_PIDFD grammar: a lineage reliability token (PIDFD | NONE) between lineage and dev:ino.
    if (kind === 'fanotify' && (m = /^EV ([0-9a-f]{1,16}) (TARGET|OTHER|UNRESOLVED) (PIDFD|NONE) (\d{1,20}:\d{1,20}) ([0-9a-f]{64}|NA) (PATH_IN_ARTIFACT_ROOT|PATH_OTHER|PATH_UNAVAILABLE)$/.exec(line))) {
      out.events.push({ mask: m[1], lineage: m[2], reliability: m[3], devIno: m[4], digest: m[5], pathClass: m[6] }); continue;
    }
    if (kind === 'inotify' && (m = /^EV ([A-Za-z0-9._/-]{1,512}) (IN_OPEN|IN_ACCESS)$/.exec(line))) {
      out.events.push({ rel: m[1], mask: m[2], lineage: 'UNRESOLVED' }); continue;
    }
    return { ...out, parsed: false, reason: 'listener_grammar', line: i + 1, kind: line.trim() === '' ? 'BLANK' : 'OTHER' };
  }
  out.complete = done !== undefined && done === out.events.length && out.errors.length === 0;
  return out;
}
export function listenerEvents(parsed, manifest, kind) {
  const byDevIno = new Map(manifest.files.map((f) => [f.devIno, f])); const rels = new Set(manifest.files.map((f) => f.rel));
  return parsed.events.map((e) => {
    let binding = 'UNBOUND';
    if (kind === 'fanotify') {
      const f = byDevIno.get(e.devIno);
      if (f) binding = e.digest === f.sha256 ? 'BOUND' : 'UNKNOWN';
    } else if (rels.has(e.rel)) binding = 'BOUND';
    // fanotify lineage reliability comes from the pidfd record; inotify has no process identity at all.
    const reliability = kind === 'fanotify' ? (e.reliability ?? 'NONE') : 'NONE';
    return { source: 'observer', method: kind, lineage: e.lineage, reliability, binding, success: true, pathClass: e.pathClass ?? 'PATH_UNAVAILABLE' };
  });
}

// ---- classifier ------------------------------------------------------------------------------------------------
// A TARGET-bound event is authoritative only when its lineage reliability is strong: PIDFD (fanotify, hardened
// through a live pidfd) or TRACED (strace -f process tree). A PID-only / NONE reliability positive is never
// ENGAGED_TRUE: it fails closed to EXTRACTOR_FAILED.
const STRONG_LINEAGE = new Set(['PIDFD', 'TRACED']);
// targetCompleted (RC-02, EC-ACC-29): the controller confirmed that the target itself ran normally (setup complete,
// target rc 0 and, where defined, the expected result). Without it neither ENGAGED_TRUE nor ENGAGED_FALSE is
// possible: a target that never ran cannot show non-engagement (EXTRACTOR_FAILED, fail closed).
export function classify({ available, artifactUnchanged, started, parsed, complete, overflow, events, targetCompleted }) {
  if (available !== true) return 'NOT_RUN';
  if (artifactUnchanged !== true) return 'VERIFY_ERROR';
  if (started !== true || parsed !== true || complete !== true || overflow === true) return 'EXTRACTOR_FAILED';
  if (!Array.isArray(events) || events.some((e) => e?.source !== 'observer')) return 'VERIFY_ERROR';
  if (targetCompleted !== true) return 'EXTRACTOR_FAILED';
  const ok = events.filter((e) => e.success === true);
  if (ok.some((e) => e.binding === 'BOUND' && e.lineage === 'TARGET' && STRONG_LINEAGE.has(e.reliability))) return 'ENGAGED_TRUE';
  if (ok.some((e) => (e.binding === 'BOUND' && e.lineage === 'TARGET' && !STRONG_LINEAGE.has(e.reliability))
    || (e.binding === 'BOUND' && e.lineage === 'UNRESOLVED') || (e.binding === 'UNKNOWN' && e.lineage !== 'OTHER'))) return 'EXTRACTOR_FAILED';
  return 'ENGAGED_FALSE';
}

// The observer file must be a regular, non-symlink file owned by the controller uid with no group / other access.
export function assertTrustedObserverFile(file, uid = 0) {
  let st;
  try { st = fs.lstatSync(file); } catch { return 'OBSERVER_OUTPUT_MISSING'; }
  if (st.isSymbolicLink() || !st.isFile()) return 'OBSERVER_OUTPUT_NOT_REGULAR';
  if (st.uid !== uid) return 'OBSERVER_OUTPUT_NOT_CONTROLLER_OWNED';
  if ((st.mode & 0o077) !== 0) return 'OBSERVER_OUTPUT_MODE_OPEN';
  return 'TRUSTED';
}
function readStatus(file) {
  const s = {};
  for (const l of fs.readFileSync(file, 'utf8').split('\n')) { const m = /^([a-z_]{1,40})=([A-Z0-9_]{1,40})$/.exec(l); if (m) s[m[1]] = m[2]; }
  return s;
}

// Closed parse-failure diagnostics (RC-08). The token names the parser's reason; it does not claim a root cause
// (RC-10, strace MALFORMED in the first actual run, stays NOT_PROVEN).
const PARSE_FAILURE_TOKEN = Object.freeze({ line_without_pid: 'LINE_WITHOUT_PID', resumed_without_unfinished: 'RESUMED_WITHOUT_UNFINISHED', unresolved_unfinished: 'UNRESOLVED_UNFINISHED', malformed_call: 'MALFORMED_CALL',
  empty_trace: 'EMPTY_TRACE', listener_grammar: 'LISTENER_GRAMMAR', listener_duplicate_done: 'LISTENER_DUPLICATE_DONE' });
const parseDiag = (p) => ({ parse_failure: PARSE_FAILURE_TOKEN[p.reason] ?? 'VERIFY_ERROR', parse_failure_kind: /^[A-Z_]{1,32}$/.test(String(p.kind)) ? p.kind : 'OTHER',
  parse_failure_line_count: String(Number.isSafeInteger(p.line) && p.line >= 0 ? Math.min(p.line, 999999) : 0) });

// extract: method + controller-owned files -> closed tokens (one key=VALUE per line).
export function extract({ method, observerFile, manifest, status, ownerUid = 0 }) {
  const out = { result: 'VERIFY_ERROR', bound_target_events: 'NO', bound_other_events: 'NO', bound_unresolved_events: 'NO', lineage_reliability: 'NOT_APPLICABLE', path_class: 'PATH_UNAVAILABLE', binding_kind: 'NOT_BOUND', event_count: '0', observer_output: 'NOT_RUN',
    parse_failure: 'NONE', parse_failure_kind: 'NONE', parse_failure_line_count: '0' };
  const available = status.available === 'YES';
  if (!available) return { ...out, result: 'NOT_RUN' };
  const artifactUnchanged = status.artifact_unchanged === 'YES';
  // A missing field is never a completion. A trial with an unrelated reader (EC-ACC-35) also needs that reader's own
  // unit to have COMPLETED; otherwise no ENGAGED_TRUE / ENGAGED_FALSE is possible.
  const readerOk = !Object.hasOwn(status, 'unrelated_reader_execution') || status.unrelated_reader_execution === 'COMPLETED';
  const targetCompleted = status.target_execution === 'COMPLETED' && readerOk;
  if (status.observer_started !== 'YES') return { ...out, result: classify({ available, artifactUnchanged, started: false }), observer_output: 'START_FAILED' };
  const trust = assertTrustedObserverFile(observerFile, ownerUid);
  out.observer_output = trust;
  if (trust !== 'TRUSTED') return { ...out, result: trust === 'OBSERVER_OUTPUT_MISSING' ? 'EXTRACTOR_FAILED' : 'VERIFY_ERROR' };
  const text = fs.readFileSync(observerFile, 'utf8');
  let events, st;
  if (method === 'strace') {
    const p = parseStrace(text);
    if (!p.parsed) return { ...out, result: 'EXTRACTOR_FAILED', observer_output: 'MALFORMED', ...parseDiag(p) };
    events = straceEvents(p, manifest); st = { started: true, parsed: true, complete: p.complete && status.observer_exit_clean === 'YES', overflow: false };
  } else if (method === 'fanotify' || method === 'inotify') {
    const p = parseListener(text, method);
    if (!p.parsed) return { ...out, result: 'EXTRACTOR_FAILED', observer_output: 'MALFORMED', ...parseDiag(p) };
    events = listenerEvents(p, manifest, method); st = { started: p.started, parsed: true, complete: p.complete && status.observer_exit_clean === 'YES', overflow: p.overflow };
  } else return out;
  const result = classify({ available, artifactUnchanged, ...st, events, targetCompleted });
  const bound = events.filter((e) => e.success && e.binding === 'BOUND');
  const boundTarget = bound.filter((e) => e.lineage === 'TARGET');
  const yn = (b) => (b ? 'YES' : 'NO');
  const classes = new Set(bound.map((e) => e.pathClass));
  // lineage_reliability of the TARGET-bound events: STRONG when every one is PIDFD / TRACED, WEAK when any is not.
  let reliability = 'NOT_APPLICABLE';
  if (boundTarget.length) reliability = boundTarget.every((e) => STRONG_LINEAGE.has(e.reliability))
    ? (method === 'fanotify' ? 'PIDFD' : 'TRACED') : 'WEAK_PID_ONLY';
  return { ...out, result,
    bound_target_events: yn(bound.some((e) => e.lineage === 'TARGET')),
    bound_other_events: yn(bound.some((e) => e.lineage === 'OTHER')),
    bound_unresolved_events: yn(bound.some((e) => e.lineage === 'UNRESOLVED')),
    lineage_reliability: reliability,
    path_class: classes.size === 1 ? [...classes][0] : (classes.size === 0 ? 'PATH_UNAVAILABLE' : 'PATH_MIXED'),
    binding_kind: bound.length === 0 ? 'NOT_BOUND' : (method === 'fanotify' ? 'BOUND_BY_CONTENT_DIGEST' : 'BOUND_BY_PATH'),
    event_count: String(Math.min(events.length, 999999)) };
}

// Main-module detection through realpath (a /var -> /private/var style symlink must not silently skip the CLI).
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === 'manifest') {          // manifest <artifact-root>
    process.stdout.write(`${JSON.stringify(buildManifest(a[0]))}\n`);
  } else if (cmd === 'manifest-digest') {   // manifest-digest <manifest.json>
    process.stdout.write(manifestDigest(JSON.parse(fs.readFileSync(a[0], 'utf8'))));
  } else if (cmd === 'extract') {    // extract <method> <observer-file> <manifest.json> <status-file> [owner-uid]
    const r = extract({ method: a[0], observerFile: a[1], manifest: JSON.parse(fs.readFileSync(a[2], 'utf8')), status: readStatus(a[3]), ownerUid: a[4] === undefined ? 0 : Number(a[4]) });
    for (const [k, v] of Object.entries(r)) console.log(`${k}=${v}`);
  } else { console.error('usage: engagement.mjs manifest <root> | manifest-digest <file> | extract <method> <observer> <manifest> <status> [uid]'); process.exit(2); }
}
