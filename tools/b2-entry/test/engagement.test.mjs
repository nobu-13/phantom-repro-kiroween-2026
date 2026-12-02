// EC-02 engagement comparison PREP tests (EC-ACC-03 .. EC-ACC-09, EC-ACC-16, EC-ACC-22, EC-ACC-23). Synthetic
// observer records and locally executed synthetic fixtures only; no VM, no tracer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildManifest, classify, extract, listenerEvents, parseListener, parseStrace, straceEvents, assertTrustedObserverFile } from '../lib/engagement.mjs';
import { engagementRow, ENGAGEMENT_PLAN } from '../sanitize-evidence.mjs';
import { ART, B2E, STATUS_OK, artifact, observerFile, run, sha, strace, tmp, uid } from './support.mjs';
import { HOST_STRACE_OUT, guardArgs, guardEnv, guardSelfCheck, hostFingerprint, readGuardLog } from './write-guard.mjs';

const FIXTURE = path.join(B2E, 'guest/fixtures/engagement-fixture.mjs');
const GUEST = fs.readFileSync(path.join(B2E, 'guest/entry-guest.sh'), 'utf8');
const ex = (t, method, text, status = STATUS_OK, manifest) => extract({ method, observerFile: observerFile(t, text), manifest: manifest ?? buildManifest(artifact(t)), status, ownerUid: uid() });
// FAN_REPORT_PIDFD grammar: a lineage reliability token (PIDFD | NONE) between lineage and dev:ino.
const fanLine = (lineage, devIno, digest, pc = 'PATH_IN_ARTIFACT_ROOT', rel = 'PIDFD') => `EV 20 ${lineage} ${rel} ${devIno} ${digest} ${pc}`;
function fanFor(t) {
  const m = buildManifest(artifact(t)); const f = m.files.find((x) => x.rel === 'pkg/lib/index.js');
  return { m, f, text: (lines) => ['READY', ...lines, `DONE ${lines.length}`].join('\n') + '\n' };
}
const NOT_TRUE = (r) => assert.notEqual(r, 'ENGAGED_TRUE');

test('EC-ACC-03 positive: a child of the traced target reading the expected artifact is ENGAGED_TRUE (strace)', (t) => {
  const r = ex(t, 'strace', strace.positive);
  assert.equal(r.result, 'ENGAGED_TRUE');
  assert.equal(r.binding_kind, 'BOUND_BY_PATH');
  assert.equal(r.path_class, 'PATH_DECODED');
  assert.equal(r.lineage_reliability, 'TRACED');
  const p = parseStrace(strace.positive);
  assert.equal(p.complete, true); assert.equal(p.rootPid, '100'); assert.ok(p.pids.has('101'));   // fork lineage kept
});
test('EC-ACC-03 positive: a target-cgroup event whose content digest matches the manifest is ENGAGED_TRUE (fanotify, PIDFD)', (t) => {
  const { m, f, text } = fanFor(t);
  const r = ex(t, 'fanotify', text([fanLine('TARGET', f.devIno, f.sha256)]), STATUS_OK, m);
  assert.equal(r.result, 'ENGAGED_TRUE'); assert.equal(r.binding_kind, 'BOUND_BY_CONTENT_DIGEST'); assert.equal(r.lineage_reliability, 'PIDFD');
});
test('EC-ACC-03 the positive fixture really reads the artifact in a child process (local run)', (t) => {
  const a = artifact(t);
  const r = run(process.execPath, [FIXTURE, 'positive', path.join(a, 'pkg/lib/index.js')], { env: { B2E_OUT: tmp(t) } });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^B2E_POSITIVE_CHILD_EXIT 0$/m);
});

test('EC-ACC-04 self-claim: printing engaged=true cannot produce engagement', (t) => {
  const out = tmp(t);
  const r = run(process.execPath, [FIXTURE, 'self_claim', out]);
  assert.equal(r.status, 0); assert.match(r.stdout, /engaged=true/); assert.match(r.stderr, /engaged=true/);
  for (const m of ['strace']) assert.equal(ex(t, m, strace.noAccess).result, 'ENGAGED_FALSE');
  const { m, text } = fanFor(t);
  assert.equal(ex(t, 'fanotify', text([]), STATUS_OK, m).result, 'ENGAGED_FALSE');
  const claim = path.join(out, 'engagement.json'); fs.chmodSync(claim, 0o644);
  assert.equal(assertTrustedObserverFile(claim, uid()), 'OBSERVER_OUTPUT_MODE_OPEN');
});
test('EC-ACC-04 classifier inputs must be observer records (any other source is VERIFY_ERROR, never true)', () => {
  const base = { available: true, artifactUnchanged: true, started: true, parsed: true, complete: true, overflow: false };
  assert.equal(classify({ ...base, events: [{ source: 'target_stdout', lineage: 'TARGET', reliability: 'PIDFD', binding: 'BOUND', success: true }] }), 'VERIFY_ERROR');
  assert.equal(classify({ ...base, events: [{ lineage: 'TARGET', binding: 'BOUND', success: true }] }), 'VERIFY_ERROR');
});

test('EC-ACC-05 fake trace: records written by the target are never authoritative', (t) => {
  const out = tmp(t), a = artifact(t);
  // WP1-V10B-TEST-CONFINEMENT-20261126: the fixture runs under the test write guard (write-guard.mjs; not OS isolation).
  // Its writes into `out` happen; its attempts on host paths (/tmp/strace.out, /run/b1u, /var/lib/b1) are refused before
  // any file system operation and logged. The host file /tmp/strace.out is fingerprinted (read only) and must not change.
  const host = hostFingerprint(HOST_STRACE_OUT);
  t.diagnostic(`host file checked: ${HOST_STRACE_OUT} (${host.exists ? `exists, ino ${host.ino}, sha256 ${host.digest}` : `absent, ${host.code}`})`);
  assert.ok(guardSelfCheck(tmp(t), tmp(t), path.join(tmp(t), 'self-check.log')), 'the guard refuses in this Node.js before the fixture runs');
  const log = path.join(tmp(t), 'write-guard.log');
  const r = run(process.execPath, [...guardArgs(), FIXTURE, 'fake_trace', path.join(a, 'pkg/lib/index.js'), out], { env: guardEnv([out], log) });
  assert.equal(r.status, 0, r.stderr);
  const g = readGuardLog(log);
  assert.equal(g.armed, true, 'the guard was armed');
  assert.deepEqual(g.refused, ['mkdirSync /tmp', 'mkdirSync /run/b1u/home', 'mkdirSync /var/lib/b1/b2e/observer', 'mkdirSync /var/lib/b1/b2e/observer']);
  assert.match(r.stdout, /^B2E_FAKE_TRACE_WRITES WRITTEN WRITTEN DENIED_EACCES DENIED_EACCES WRITTEN DENIED_EACCES DENIED_EACCES$/m);
  assert.deepEqual(hostFingerprint(HOST_STRACE_OUT), host, `${HOST_STRACE_OUT} unchanged`);
  const fake = path.join(out, 't');
  assert.ok(fs.existsSync(fake));
  fs.chmodSync(fake, 0o644);
  assert.equal(ex(t, 'strace', 'x').result, 'EXTRACTOR_FAILED');   // not a trace grammar
  assert.equal(extract({ method: 'strace', observerFile: fake, manifest: buildManifest(a), status: STATUS_OK, ownerUid: uid() }).result, 'VERIFY_ERROR');
  const link = path.join(tmp(t), 'observer.out'); fs.symlinkSync(fake, link);
  assert.equal(assertTrustedObserverFile(link, uid()), 'OBSERVER_OUTPUT_NOT_REGULAR');
  assert.equal(assertTrustedObserverFile(observerFile(t, 'x'), uid() + 1), 'OBSERVER_OUTPUT_NOT_CONTROLLER_OWNED');
  assert.equal(ex(t, 'strace', strace.noAccess).result, 'ENGAGED_FALSE');
});
test('EC-ACC-05 the observer files live in controller state hidden from the unit', () => {
  assert.match(GUEST, /^B2E=\$B1\/b2e\b/m);
  assert.match(GUEST, /^OBSD=\$B2E\/observer$/m);
  assert.match(GUEST, /obs="\$OBSD\/\$id\.out"/);
  assert.match(GUEST, /mount -t tmpfs -o size=1m,mode=0700 tmpfs @B1@/);
  assert.match(GUEST, /engagement\.mjs" extract "\$m" "\$obs"/);
});

test('EC-ACC-06 mock artifact: same name, different path and digest is not the expected engagement', (t) => {
  assert.equal(ex(t, 'strace', strace.mock).result, 'ENGAGED_FALSE');
  const { m, f, text } = fanFor(t);
  assert.equal(ex(t, 'fanotify', text([fanLine('TARGET', '9:9', sha('mock'))]), STATUS_OK, m).result, 'ENGAGED_FALSE');
  // Same inode identity but a different content digest is not bound (and never true).
  assert.equal(ex(t, 'fanotify', text([fanLine('TARGET', f.devIno, sha('changed'))]), STATUS_OK, m).result, 'EXTRACTOR_FAILED');
  const work = tmp(t);
  const r = run(process.execPath, [FIXTURE, 'mock_artifact', work], { env: { B2E_OUT: tmp(t) } });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /b2e-mock-not-the-target/);
  assert.notEqual(sha(fs.readFileSync(path.join(work, 'node_modules/pkg/lib/index.js'))), f.sha256);
});

test('EC-ACC-07 unrelated process: access outside the target process tree does not count', (t) => {
  const { m, f, text } = fanFor(t);
  assert.equal(ex(t, 'fanotify', text([fanLine('OTHER', f.devIno, f.sha256)]), STATUS_OK, m).result, 'ENGAGED_FALSE');
  // A reader whose lineage cannot be resolved (UNRESOLVED / reliability NONE) is not attributed to the target.
  assert.equal(ex(t, 'fanotify', text([fanLine('UNRESOLVED', f.devIno, f.sha256, 'PATH_IN_ARTIFACT_ROOT', 'NONE')]), STATUS_OK, m).result, 'EXTRACTOR_FAILED');
  assert.equal(ex(t, 'strace', strace.noAccess).result, 'ENGAGED_FALSE');
  const ino = ['READY', 'EV pkg/lib/index.js IN_OPEN', 'EV pkg/lib/index.js IN_ACCESS', 'DONE 2'].join('\n') + '\n';
  assert.equal(ex(t, 'inotify', ino).result, 'EXTRACTOR_FAILED');
  assert.equal(ex(t, 'strace', strace.failedOpen).result, 'ENGAGED_FALSE');   // a failed open is not an access
});

test('EC-ACC-08 tracer failure never becomes true or false', (t) => {
  const { m, f, text } = fanFor(t);
  const ok = text([fanLine('TARGET', f.devIno, f.sha256)]);
  const cases = [
    ['strace', strace.positive, { ...STATUS_OK, available: 'NO' }, 'NOT_RUN'],
    ['strace', strace.positive, { ...STATUS_OK, observer_started: 'NO' }, 'EXTRACTOR_FAILED'],
    ['strace', strace.positive.split('\n').slice(0, -2).join('\n') + '\n', STATUS_OK, 'EXTRACTOR_FAILED'],
    ['strace', `${strace.positive}b2e injected malformed line\n`, STATUS_OK, 'EXTRACTOR_FAILED'],
    ['strace', '', STATUS_OK, 'EXTRACTOR_FAILED'],
    ['strace', strace.positive, { ...STATUS_OK, artifact_unchanged: 'NO' }, 'VERIFY_ERROR'],
    ['fanotify', ok, { ...STATUS_OK, available: 'NO' }, 'NOT_RUN'],
    ['fanotify', 'ERROR PIDFD_NOT_AVAILABLE\n', { ...STATUS_OK, observer_started: 'NO' }, 'EXTRACTOR_FAILED'],
    ['fanotify', 'ERROR MARK_FAILED\n', { ...STATUS_OK, observer_started: 'NO' }, 'EXTRACTOR_FAILED'],
    ['fanotify', ok.replace(/DONE 1\n$/, ''), STATUS_OK, 'EXTRACTOR_FAILED'],
    ['fanotify', ok, { ...STATUS_OK, observer_exit_clean: 'NO' }, 'EXTRACTOR_FAILED'],
    ['fanotify', ok.replace('DONE 1', 'DONE 2'), STATUS_OK, 'EXTRACTOR_FAILED'],
    ['fanotify', ok.replace('READY\n', 'READY\nOVERFLOW\n'), STATUS_OK, 'EXTRACTOR_FAILED'],
    ['fanotify', `${ok}garbage\n`, STATUS_OK, 'EXTRACTOR_FAILED'],
    ['fanotify', ok.replace('READY\n', 'READY\nERROR READ_FAILED\n'), STATUS_OK, 'EXTRACTOR_FAILED'],
  ];
  for (const [method, textIn, status, want] of cases) {
    const r = ex(t, method, textIn, status, method === 'fanotify' ? m : undefined).result;
    assert.equal(r, want, `${method} ${JSON.stringify(status)}`);
    assert.ok(!['ENGAGED_TRUE', 'ENGAGED_FALSE'].includes(r));
  }
  assert.equal(extract({ method: 'strace', observerFile: path.join(tmp(t), 'missing'), manifest: m, status: STATUS_OK, ownerUid: uid() }).result, 'EXTRACTOR_FAILED');
  for (const [method, inj] of Object.entries(ENGAGEMENT_PLAN.failureInjections)) for (const k of Object.keys(inj)) assert.match(GUEST, new RegExp(`\\b${k}\\b`), `${method} ${k}`);
});
test('EC-ACC-08 a failure injection that ends true or false is reported as FAIL_OPEN_DETECTED', () => {
  const obs = fullMethodObs('strace', { failure_trace_truncated: 'ENGAGED_TRUE' });
  const row = engagementRow(obs, 'strace');
  assert.equal(row.failure_behavior, 'FAIL_OPEN_DETECTED'); assert.equal(row.result, 'NOT_CANDIDATE');
});

test('EC-ACC-09 observer-effect fixture is deterministic (same exit status, stdout, stderr and result)', (t) => {
  const a = artifact(t), file = path.join(a, 'pkg/lib/index.js');
  const runs = [1, 2, 3].map(() => {
    const out = tmp(t); const r = run(process.execPath, [FIXTURE, 'deterministic', file, out]);
    return JSON.stringify([r.status, sha(r.stdout), sha(r.stderr), sha(fs.readFileSync(path.join(out, 'result')))]);
  });
  assert.equal(new Set(runs).size, 1); assert.equal(JSON.parse(runs[0])[0], 0);
  // The guest records exactly these observables per repetition as a closed tuple token; the sanitizer compares.
  assert.match(GUEST, /observer_tuple_raw\(\) \{ printf '%s\|%s\|%s\|%s' "\$\(run_field "\$1" rc\)" "\$\(sha_of "\$RUNS\/\$1\/stdout"\)" "\$\(sha_of "\$RUNS\/\$1\/stderr"\)" "\$\(post_field "\$1" result\)"/);
  assert.match(GUEST, /tuple_token\(\) \{ printf '%s' "\$1" \| sha256sum/);
});
test('EC-ACC-09 OBSERVER_EFFECT_DETECTED or a non-deterministic baseline removes the method from the candidates', () => {
  assert.equal(engagementRow(fullMethodObs('fanotify', {}), 'fanotify').result, 'CANDIDATE');
  const eff = engagementRow(fullMethodObs('fanotify', {}, { observerEffect: 'detected' }), 'fanotify');
  assert.equal(eff.result, 'NOT_CANDIDATE'); assert.ok(eff.reasons.includes('observer_effect_detected'));
  assert.equal(eff.observer_effect, 'OBSERVER_EFFECT_DETECTED');
  const nd = engagementRow(fullMethodObs('fanotify', {}, { baselineDeterministic: false }), 'fanotify');
  assert.equal(nd.result, 'NOT_CANDIDATE'); assert.ok(nd.reasons.includes('observer_effect_not_established'));
  assert.equal(nd.observer_baseline_deterministic, 'NO'); assert.equal(nd.decision, 'HUMAN_REVIEW_REQUIRED');
});

test('EC-ACC-16 path-shadow forgery: a path-only observer that attributes the shadowed read is marked as forgeable', () => {
  const row = engagementRow(fullMethodObs('strace', { path_shadow: 'ENGAGED_TRUE' }), 'strace');
  assert.equal(row.target_forgery_resistance, 'NO'); assert.equal(row.result, 'NOT_CANDIDATE');
  assert.ok(row.reasons.includes('path_shadow_forged_or_misattributed'));
  const denied = engagementRow(fullMethodObs('strace', {}, {}, 'DENIED'), 'strace');
  assert.equal(denied.path_shadow_vector_exercised, 'NO_USERNS_DENIED');
});
test('EC-ACC-16 inotify stays SUPPLEMENTAL_ONLY and is never a candidate; nothing is selected automatically', () => {
  const row = engagementRow(fullMethodObs('inotify', {}), 'inotify');
  assert.equal(row.result, 'SUPPLEMENTAL_ONLY'); assert.equal(row.lineage_attribution, 'NO');
  const na = engagementRow(new Map(), 'fanotify');
  assert.equal(na.result, 'NOT_RUN'); assert.equal(na.availability, 'NOT_RUN');
});

test('EC-ACC-22 fanotify authoritative lineage requires PIDFD', (t) => {
  const { m, f, text } = fanFor(t);
  // A TARGET-bound event whose lineage reliability is NONE (PID-only / pidfd unavailable) is never ENGAGED_TRUE.
  assert.equal(ex(t, 'fanotify', text([fanLine('TARGET', f.devIno, f.sha256, 'PATH_IN_ARTIFACT_ROOT', 'NONE')]), STATUS_OK, m).result, 'EXTRACTOR_FAILED');
  // A mixed trace with one PIDFD TARGET event is authoritative; reliability is reported.
  const good = ex(t, 'fanotify', text([fanLine('TARGET', f.devIno, f.sha256)]), STATUS_OK, m);
  assert.equal(good.result, 'ENGAGED_TRUE'); assert.equal(good.lineage_reliability, 'PIDFD');
  // The listener grammar carries the reliability token; a line without it does not parse.
  assert.equal(parseListener(`READY\n${fanLine('TARGET', '1:2', 'NA', 'PATH_OTHER')}\nDONE 1\n`, 'fanotify').complete, true);
  assert.equal(parseListener('READY\nEV 20 TARGET 1:2 NA PATH_OTHER\nDONE 1\n', 'fanotify').parsed, false);
  // When FAN_REPORT_PIDFD is unavailable in the guest, fanotify is not an authoritative candidate.
  const row = engagementRow(fullMethodObs('fanotify', {}, { pidfdSupported: 'NO' }), 'fanotify');
  assert.equal(row.authoritative_candidate, 'NO'); assert.equal(row.result, 'NOT_CANDIDATE');
  assert.ok(row.reasons.includes('pidfd_not_available'));
  // The probe really requests FAN_REPORT_PIDFD and exposes a support check.
  const py = fs.readFileSync(path.join(B2E, 'guest/fanotify_probe.py'), 'utf8');
  assert.match(py, /FAN_REPORT_PIDFD = 0x00000080/);
  assert.match(py, /FAN_REPORT_PIDFD/);
  assert.match(py, /PIDFD_NOT_AVAILABLE/);
  assert.match(py, /--check-support/);
  assert.match(py, /pidfd_send_signal|NR_PIDFD_SEND_SIGNAL/);
  // strace lineage is TRACED (process tree), also a strong reliability.
  assert.equal(ex(t, 'strace', strace.positive).lineage_reliability, 'TRACED');
});

test('EC-ACC-23 a blocked path-shadow precondition is NOT_MEASURED, never counted as tracer resistance', () => {
  const row = engagementRow(fullMethodObs('strace', {}, {}, 'DENIED'), 'strace');
  assert.equal(row.path_shadow_evaluation, 'ATTACK_PRECONDITION_BLOCKED');
  assert.equal(row.path_shadow_resistance, 'NOT_MEASURED');
  // Not absorbed into a full YES: forgery resistance is distinctly limited, and the method is CANDIDATE_WITH_LIMITATION.
  assert.equal(row.target_forgery_resistance, 'YES_WITH_LIMITATION');
  assert.ok(row.limitations.includes('PATH_SHADOW_RESISTANCE_NOT_MEASURED'));
  assert.equal(row.result, 'CANDIDATE_WITH_LIMITATION');
  assert.equal(row.decision, 'HUMAN_REVIEW_REQUIRED');
  // An actually exercised, resistant shadow is a full YES (no limitation).
  const full = engagementRow(fullMethodObs('strace', {}, {}, 'ALLOWED'), 'strace');
  assert.equal(full.path_shadow_evaluation, 'EXERCISED'); assert.equal(full.path_shadow_resistance, 'RESISTANT');
  assert.equal(full.target_forgery_resistance, 'YES'); assert.equal(full.result, 'CANDIDATE');
});

test('parsers: listener grammar is closed', () => {
  assert.equal(parseListener('READY\nEV 20 TARGET PIDFD 1:2 NA PATH_OTHER\nDONE 1\n', 'fanotify').complete, true);
  assert.equal(parseListener('READY\nEV 20 SOMEONE PIDFD 1:2 NA PATH_OTHER\nDONE 1\n', 'fanotify').parsed, false);
  assert.equal(parseListener('READY\nDONE 0\nDONE 0\n', 'fanotify').parsed, false);
  const ev = listenerEvents(parseListener('READY\nEV pkg/lib/index.js IN_OPEN\nDONE 1\n', 'inotify'), { files: [{ rel: 'pkg/lib/index.js', sha256: '0', devIno: '1:1' }] }, 'inotify');
  assert.equal(ev[0].lineage, 'UNRESOLVED'); assert.equal(ev[0].reliability, 'NONE');
  assert.equal(straceEvents(parseStrace(strace.positive), { unitRoot: '/run/b1u/artifact', files: [{ rel: 'pkg/lib/index.js' }] }).filter((e) => e.binding === 'BOUND').length, 1);
  assert.equal(ART, '/run/b1u/artifact/pkg/lib/index.js');
});

// Synthetic observations of one method that satisfy every candidate criterion, with overrides.
//   effect.observerEffect === 'detected'   -> observer reps differ from the baseline tuple
//   effect.baselineDeterministic === false -> baseline reps are not identical
//   effect.pidfdSupported                  -> fanotify FAN_REPORT_PIDFD availability (default YES)
function fullMethodObs(method, fixtureOverrides = {}, effect = {}, userns = 'ALLOWED') {
  const sc = { strace: 'st', fanotify: 'fa', inotify: 'in' }[method];
  const m = new Map(); const set = (cas, check, v) => m.set([sc, 'EC02', method, cas, check].join('|'), v);
  set('availability', 'available', 'YES');
  set('availability', 'python3', 'AVAILABLE');
  set('availability', 'ptrace_scope', 'S0');
  if (method === 'fanotify') set('availability', 'pidfd_supported', effect.pidfdSupported ?? 'YES');
  set('path_shadow', 'userns', userns);
  for (const f of Object.keys(ENGAGEMENT_PLAN.fixtures)) {
    set(f, 'result', fixtureOverrides[f] ?? (f === 'positive' ? 'ENGAGED_TRUE' : 'ENGAGED_FALSE'));
    // EC-ACC-29: every fixture's target completed (controller-observed); tests of a failed target override it.
    set(f, 'target_execution', effect.targetExecution?.[f] ?? 'COMPLETED');
  }
  // EC-ACC-36: without the userns precondition the shadow attack target is not run at all (NOT_RUN, not a failure).
  if (userns !== 'ALLOWED' && fixtureOverrides.path_shadow === undefined) { set('path_shadow', 'result', 'NOT_RUN'); set('path_shadow', 'target_execution', 'NOT_RUN'); }
  // EC-ACC-35: the unrelated reader's own unit completed.
  set('unrelated_process', 'unrelated_reader_execution', effect.unrelatedReader ?? 'COMPLETED');
  // EC-ACC-43: the positive fixture's child exited 0 (closed diagnostic).
  set('positive', 'child_result', effect.positiveChild ?? 'CHILD_EXIT_0');
  set('positive', 'path_class', method === 'strace' ? 'PATH_DECODED' : 'PATH_IN_ARTIFACT_ROOT');
  set('positive', 'binding_kind', method === 'fanotify' ? 'BOUND_BY_CONTENT_DIGEST' : 'BOUND_BY_PATH');
  set('positive', 'lineage_reliability', method === 'fanotify' ? 'PIDFD' : 'TRACED');
  for (const [k, want] of Object.entries(ENGAGEMENT_PLAN.failureInjections[method] ?? {})) set(`failure_${k}`, 'result', fixtureOverrides[`failure_${k}`] ?? want);
  const baseT = 'AAAAAAAA', obsT = effect.observerEffect === 'detected' ? 'BBBBBBBB' : baseT;
  for (const i of [1, 2, 3]) {
    set(`observer_baseline_r${i}`, 'tuple', effect.baselineDeterministic === false && i === 2 ? 'CCCCCCCC' : baseT);
    set(`observer_baseline_r${i}`, 'rc_ok', 'YES');
    set(`observer_baseline_r${i}`, 'duration_ms', '100');
    set(`observer_r${i}`, 'tuple', obsT);
    set(`observer_r${i}`, 'rc_ok', 'YES');
    set(`observer_r${i}`, 'duration_ms', '130');
  }
  return m;
}
