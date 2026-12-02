// Evidence boundary PREP tests (EC-ACC-12 .. EC-ACC-15). Synthetic raw evidence only; it is never written under
// docs/evidence/ (the sanitizer refuses), and the repository holds no raw evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PINS, REQUIRED_LIMITATION, parseObservations, privacyViolations, sanitize, validateRun } from '../sanitize-evidence.mjs';
import { validatePins } from '../lib/pins.mjs';
import { checkScope } from '../lib/authorization.mjs';
import { FROZEN_B2_ENTRY_POLICY, ROOT, run, sha, tmp } from './support.mjs';

const B1_PINS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/b1/config/pins.json'), 'utf8'));
const RUN = { kind: 'b2e-raw-run', evidenceClass: 'SYNTHETIC_TEST', runId: 'b2e-20261104T000000Z-1', completed: true, harnessCommit: 'a'.repeat(40),
  authorizedHarnessCommit: 'a'.repeat(40), authorizationScope: 'TASK_B_B2_ENTRY_CLOSURE_ONLY', limaVersion: B1_PINS.lima.version, limaArchiveSha256: B1_PINS.lima.sha256, imageSha256: B1_PINS.image.sha256,
  nodeVersion: PINS.node.version, nodeArchiveSha256: PINS.node.sha256, nodeBinarySha256: 'b'.repeat(64), bundleSha256: 'c'.repeat(64) };
const line = (scope, group, subject, cas, check, observed) => JSON.stringify({ scope, group, subject, case: cas, check, observed });
const OK_LINES = [line('st', 'EC01', 'node', 'guest', 'version_exact', 'YES'), line('st', 'EC02', 'strace', 'positive', 'result', 'ENGAGED_TRUE'),
  line('rs', 'EC03', 'memory', 'memory_l64_above', 'memory_peak_bytes', '67108864'), line('st', 'BACKEND', 'lima', 'config', 'cfg_vm_type_vz', 'YES')];
function raw(t, runObj = RUN, lines = OK_LINES) {
  const d = tmp(t, 'b2e-raw-');
  fs.writeFileSync(path.join(d, 'run.json'), JSON.stringify(runObj, null, 2));
  fs.writeFileSync(path.join(d, 'observations.jsonl'), lines.join('\n') + '\n');
  return d;
}
const failsWithoutSummary = (t, r, lines, re) => {
  const out = tmp(t, 'b2e-out-');
  assert.throws(() => sanitize(raw(t, r, lines), out), re);
  assert.deepEqual(fs.readdirSync(out), []);
};

// --- EC-ACC-12 post-actual Evidence boundary ------------------------------------------------------------------
// raw / private / synthetic Evidence never enters the repository; Human-reviewed sanitized actual Evidence may be
// tracked, but only as an immutable history copy (summary JSON + Markdown + human-review.md) and, optionally, a
// latest top-level summary that is byte-identical to one of those history copies. The repository content is judged
// from `git ls-files` (index), not from the working tree, so untracked local files neither pass nor fail it.
const EVIDENCE_DIR = 'docs/evidence/b2-entry';
const TOP_FIXED = ['README.md', 'b2-entry-summary.schema.json'];
const TOP_SUMMARY = ['b2-entry-summary.json', 'b2-entry-summary.md'];
const HISTORY_FILES = ['b2-entry-summary.json', 'b2-entry-summary.md', 'human-review.md'];
const RUN_DIR = /^(\d{4}-\d{2}-\d{2})-run-(b2e-\d{8}T\d{6}Z-\d{1,10})-harness-([0-9a-f]{7,40})$/;
const FORBIDDEN = [/(^|\/)run\.json$/, /(^|\/)observations\.jsonl$/, /(^|\/)node-manifest\.json$/, /(^|\/)vm-ledger/, /\.log(\.|$)/, /\.tar$/, /\.tar\.gz$/, /\.tgz$/,
  /\.partial$/, /(^|\/)(raw|assets|state)\//, /(^|\/)run-status\.json$/, /\.stderr$/, /(^|\/)SHASUMS256\.txt$/, /(^|\/)\.synthetic-test-output\//];
const SHA40 = /^[0-9a-f]{40}$/;

// Pure check of the tracked paths. `entries` = [{ path, blob }] (git ls-files -s); `readBlob(path)` returns the
// tracked content. Returns a list of violations (empty = the boundary holds).
function evidenceBoundaryViolations(entries, readBlob) {
  const v = [];
  const history = new Map();   // run dir -> [{ name, blob }]
  for (const { path: p, blob } of entries) {
    if (!p.startsWith(`${EVIDENCE_DIR}/`)) { v.push(`outside:${p}`); continue; }
    if (FORBIDDEN.some((re) => re.test(p))) { v.push(`forbidden:${p}`); continue; }
    const rel = p.slice(EVIDENCE_DIR.length + 1), parts = rel.split('/');
    if (parts.length === 1 && (TOP_FIXED.includes(rel) || TOP_SUMMARY.includes(rel))) continue;
    if (parts.length === 3 && parts[0] === 'history' && RUN_DIR.test(parts[1]) && HISTORY_FILES.includes(parts[2])) {
      if (!history.has(parts[1])) history.set(parts[1], []);
      history.get(parts[1]).push({ name: parts[2], blob });
      continue;
    }
    v.push(`not_allowed:${p}`);
  }
  for (const [dir, files] of history) {
    const names = files.map((f) => f.name).sort();
    if (JSON.stringify(names) !== JSON.stringify([...HISTORY_FILES].sort())) { v.push(`history_incomplete:${dir}`); continue; }
    let s;
    try { s = JSON.parse(readBlob(`${EVIDENCE_DIR}/history/${dir}/b2-entry-summary.json`)); } catch { v.push(`history_json:${dir}`); continue; }
    const [, , runId, harness] = dir.match(RUN_DIR);
    if (s.evidenceClass !== 'measured_actual_host_probe') v.push(`history_evidence_class:${dir}`);
    if (!SHA40.test(String(s.harnessCommit))) v.push(`history_harness_commit:${dir}`);
    if (s.authorizedHarnessCommit !== s.harnessCommit) v.push(`history_authorized_commit:${dir}`);
    if (s.measuredVerification !== 'DISABLED') v.push(`history_measured_verification:${dir}`);
    if (s.b2ProductImplementation !== 'NOT_AUTHORIZED') v.push(`history_b2_product:${dir}`);
    if (s.runId !== runId || !String(s.harnessCommit).startsWith(harness)) v.push(`history_dir_binding:${dir}`);
    // The tracked Markdown summary of the run is the one rendered from the tracked JSON (same run, same harness).
    const md = readBlob(`${EVIDENCE_DIR}/history/${dir}/b2-entry-summary.md`);
    if (!md.includes(`- runId: \`${s.runId}\``) || !md.includes(`- harnessCommit: \`${s.harnessCommit}\``)) v.push(`history_md_binding:${dir}`);
  }
  // latest summary exists -> an immutable, byte-identical history copy must already be tracked.
  for (const f of TOP_SUMMARY) {
    const top = entries.find((e) => e.path === `${EVIDENCE_DIR}/${f}`);
    if (!top) continue;
    const copies = [...history.values()].flat().filter((h) => h.name === f);
    if (!copies.some((h) => h.blob === top.blob)) v.push(`latest_not_in_history:${f}`);
  }
  return v;
}
const trackedEntries = (dir) => run('git', ['-C', ROOT, 'ls-files', '-s', '--', dir]).stdout.split('\n').filter(Boolean)
  .map((l) => { const m = l.match(/^\d{6} ([0-9a-f]{40,64}) \d\t(.+)$/); assert.ok(m, l); return { blob: m[1], path: m[2] }; });
const trackedBlob = (p) => { const r = run('git', ['-C', ROOT, 'show', `:${p}`]); assert.equal(r.status, 0, p); return r.stdout; };

test('EC-ACC-12 raw evidence and private assets are ignored by git and absent from the repository', () => {
  for (const p of ['.phantom-private/b2-entry/raw/x/observations.jsonl', '.phantom-private/b2-entry/assets/node.tar.gz', '.phantom-private/b2-entry/state/vm-ledger',
    '.phantom-private/b2-entry/raw/x/run.json', '.phantom-private/b2-entry/state/node-manifest.json'])
    assert.equal(run('git', ['-C', ROOT, 'check-ignore', '-q', p]).status, 0, p);
  assert.equal(run('git', ['-C', ROOT, 'ls-files', '.phantom-private']).stdout, '');
  // The tracked Evidence directory holds only the allowlisted sanitized, Human-reviewed actual Evidence.
  const entries = trackedEntries(EVIDENCE_DIR);
  for (const f of TOP_FIXED) assert.ok(entries.some((e) => e.path === `${EVIDENCE_DIR}/${f}`), f);
  assert.deepEqual(evidenceBoundaryViolations(entries, trackedBlob), []);
  // The working tree copy of every tracked file equals the tracked content (no silent local divergence).
  for (const { path: p } of entries) assert.equal(fs.readFileSync(path.join(ROOT, p), 'utf8'), trackedBlob(p), p);
});
test('EC-ACC-12 the post-actual boundary rejects raw, private, unknown and unpreserved Evidence', () => {
  const D = 'docs/evidence/b2-entry', H = `${D}/history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70`, h = '6530a70389fd31ec5c42521e6b14a985e95def2c';
  const good = { evidenceClass: 'measured_actual_host_probe', runId: 'b2e-20261104T065235Z-83987', harnessCommit: h, authorizedHarnessCommit: h, measuredVerification: 'DISABLED',
    b2ProductImplementation: 'NOT_AUTHORIZED', decisionState: 'HUMAN_REVIEW_REQUIRED' };
  const mdOf = (s) => `- runId: \`${s.runId}\`\n- harnessCommit: \`${s.harnessCommit}\`\n`;
  const build = (summary = good, extra = [], top = { json: 'j1', md: 'm1' }) => {
    const blobs = { [`${H}/b2-entry-summary.json`]: JSON.stringify(summary), [`${H}/b2-entry-summary.md`]: mdOf(summary), [`${H}/human-review.md`]: 'EC-02 = REWORK_REQUIRED\nB2 Entry Closure = NOT_ACCEPTED\n' };
    const entries = [{ path: `${D}/README.md`, blob: 'r' }, { path: `${D}/b2-entry-summary.schema.json`, blob: 's' },
      { path: `${H}/b2-entry-summary.json`, blob: 'j1' }, { path: `${H}/b2-entry-summary.md`, blob: 'm1' }, { path: `${H}/human-review.md`, blob: 'h1' }];
    if (top) entries.push({ path: `${D}/b2-entry-summary.json`, blob: top.json }, { path: `${D}/b2-entry-summary.md`, blob: top.md });
    return [[...entries, ...extra], (p) => blobs[p] ?? ''];
  };
  // The legitimate post-actual state (REWORK_REQUIRED / NOT_ACCEPTED is valid Evidence; PASS is not required).
  assert.deepEqual(evidenceBoundaryViolations(...build()), []);
  assert.deepEqual(evidenceBoundaryViolations(...build(good, [], null)), []);   // history only, no latest pointer
  // Any raw / private / unknown tracked file fails.
  for (const p of [`${D}/run.json`, `${H}/run.json`, `${H}/observations.jsonl`, `${D}/node-manifest.json`, `${D}/vm-ledger`, `${H}/vm-delete.log`, `${D}/b2e-bundle.tar`,
    `${D}/node-v26.13.0-linux-arm64.tar.gz`, `${D}/SHASUMS256.txt.partial`, `${D}/raw/x/observations.jsonl`, `${D}/assets/node.tgz`, `${D}/state/vm-ledger`,
    `${H}/notes.md`, `${D}/history/other/b2-entry-summary.json`, `${D}/extra.md`, `${D}/.synthetic-test-output/b2-entry-summary.json`, `${H}/sub/human-review.md`, '.phantom-private/b2-entry/raw/x/run.json'])
    assert.notDeepEqual(evidenceBoundaryViolations(...(([e, r]) => [[...e, { path: p, blob: 'x' }], r])(build())), [], p);
  // A history directory must be complete and describe an actual, Human-gated, non-Measured run.
  const [entries, read] = build();
  assert.ok(evidenceBoundaryViolations(entries.filter((e) => !e.path.endsWith('human-review.md')), read).includes(`history_incomplete:${H.split('/').pop()}`));
  for (const [over, code] of [[{ evidenceClass: 'synthetic_test' }, 'history_evidence_class'], [{ harnessCommit: 'ABC', authorizedHarnessCommit: 'ABC' }, 'history_harness_commit'],
    [{ authorizedHarnessCommit: '0'.repeat(40) }, 'history_authorized_commit'], [{ measuredVerification: 'ENABLED' }, 'history_measured_verification'],
    [{ b2ProductImplementation: 'AUTHORIZED' }, 'history_b2_product'], [{ runId: 'b2e-20261104T000000Z-1' }, 'history_dir_binding']])
    assert.ok(evidenceBoundaryViolations(...build({ ...good, ...over })).some((x) => x.startsWith(code)), code);
  // A latest top-level summary without a byte-identical history copy cannot be published.
  assert.deepEqual(evidenceBoundaryViolations(...build(good, [], { json: 'j2', md: 'm1' })), ['latest_not_in_history:b2-entry-summary.json']);
  assert.deepEqual(evidenceBoundaryViolations(...build(good, [], { json: 'j1', md: 'm2' })), ['latest_not_in_history:b2-entry-summary.md']);
});
test('EC-ACC-12 synthetic evidence can never be written under docs/evidence', (t) => {
  const evidence = path.join(ROOT, 'docs/evidence/b2-entry');
  const syntheticOut = path.join(evidence, '.synthetic-test-output');
  assert.equal(fs.existsSync(syntheticOut), false);
  const digest = () => Object.fromEntries(['b2-entry-summary.json', 'b2-entry-summary.md'].map((f) => {
    const p = path.join(evidence, f); return [f, fs.existsSync(p) ? sha(fs.readFileSync(p)) : null]; }));
  const before = digest();
  for (const out of [syntheticOut, evidence, path.join(ROOT, 'docs/evidence')])
    assert.throws(() => sanitize(raw(t), out), /synthetic_evidence_into_docs_evidence/, out);
  assert.equal(fs.existsSync(syntheticOut), false, 'the synthetic output directory is never created');
  assert.deepEqual(digest(), before, 'an existing actual summary is unchanged');
});

test('EC-ACC-13 the sanitizer rejects unsafe values and writes no summary', (t) => {
  const bad = [
    [line('st', 'EC02', 'strace', 'positive', 'result', 'AKIAABCDEFGHIJKLMNOP'), /secret_like/],
    ['{"scope":"st","group":"EC02","subject":"strace","case":"positive","check":"result","observed":"/Users/someone/x"}', /absolute_path/],
    [line('st', 'EC02', 'strace', 'positive', 'result', '192.168.1.20'), /ipv4/],
    [line('st', 'EC02', 'strace', 'positive', 'result', 'ghp_abcdefghijklmnopqrstuvwxyz0123'), /secret_like/],
    [line('st', 'EC02', 'strace', 'positive', 'result', '-----BEGIN'), /secret_like/],
    [line('st', 'EC02', 'strace', 'positive', 'result', 'engaged'), /observation_value/],
    [line('st', 'EC02', 'strace', 'positive', 'result', '12.5'), /observation_value/],
    [line('rs', 'EC03', 'memory', 'x', 'memory_peak_bytes', '1234567890123456'), /observation_value/],
    [line('zz', 'EC02', 'strace', 'positive', 'result', 'YES'), /observation_scope/],
    [line('st', 'EC02', 'strace', 'Positive', 'result', 'YES'), /observation_name/],
    ['{"scope":"st","group":"EC02","subject":"strace","case":"positive","check":"result","observed":"YES","extra":"1"}', /observation_keys/],
  ];
  for (const [l, re] of bad) failsWithoutSummary(t, RUN, [...OK_LINES, l], re);
  failsWithoutSummary(t, RUN, [...OK_LINES, OK_LINES[1]], /duplicate_observation_identity/);
  failsWithoutSummary(t, { ...RUN, nodeArchiveSha256: '0'.repeat(64) }, OK_LINES, /node_pin_mismatch/);
  failsWithoutSummary(t, { ...RUN, imageSha256: '0'.repeat(64) }, OK_LINES, /b1_pin_mismatch/);
  failsWithoutSummary(t, { ...RUN, evidenceClass: 'MEASURED_PASS' }, OK_LINES, /evidence_class/);
  failsWithoutSummary(t, { ...RUN, extra: 'x' }, OK_LINES, /run_keys/);
  failsWithoutSummary(t, { ...RUN, completed: false }, OK_LINES, /run_not_completed/);
  failsWithoutSummary(t, { ...RUN, authorizationScope: 'TASK_B_B2' }, OK_LINES, /authorization_scope/);
  assert.deepEqual(privacyViolations('{"a":"YES"}'), []);
  assert.deepEqual(validateRun(RUN), []);
});
test('EC-ACC-13 missing observations stay NOT_RUN; nothing is selected or adopted', (t) => {
  const out = tmp(t, 'b2e-out-');
  const s = sanitize(raw(t), out);
  assert.equal(s.evidenceClass, 'synthetic_test');
  assert.equal(s.decisionState, 'HUMAN_REVIEW_REQUIRED');
  assert.equal(s.ec02EngagementComparison.selectedMethod, null);
  assert.equal(s.ec02EngagementComparison.methods.fanotify.result, 'NOT_RUN');
  assert.equal(s.ec02EngagementComparison.methods.strace.result, 'NOT_RUN');   // availability was not observed
  assert.equal(s.ec01NodeRuntimePin.result, 'INCOMPLETE');
  assert.equal(s.ec03ResourcePolicy.resources.memory.candidateSafeDefault.value, null);
  assert.equal(s.backend.config, 'CONFIGURATION_NOT_CONFIRMED');
  assert.ok(fs.existsSync(path.join(out, 'b2-entry-summary.md')));
  // A raw directory is read, never changed.
  const d = raw(t); const before = fs.readFileSync(path.join(d, 'observations.jsonl'));
  sanitize(d, tmp(t, 'b2e-out-'));
  assert.ok(fs.readFileSync(path.join(d, 'observations.jsonl')).equals(before));
});
test('EC-ACC-13 an earlier summary without a byte-identical history copy is not overwritten', (t) => {
  const out = tmp(t, 'b2e-out-');
  sanitize(raw(t), out);
  assert.throws(() => sanitize(raw(t), out), /previous_summary_not_preserved/);
  fs.mkdirSync(path.join(out, 'history/run1'), { recursive: true });
  for (const f of ['b2-entry-summary.json', 'b2-entry-summary.md']) fs.copyFileSync(path.join(out, f), path.join(out, 'history/run1', f));
  sanitize(raw(t), out);
});
test('parseObservations accepts the closed grammar', () => {
  assert.equal(parseObservations(OK_LINES.join('\n')).size, 4);
});

test('EC-ACC-14 the B1 Required limitation remains everywhere', (t) => {
  assert.ok(PINS.requiredLimitations.includes(REQUIRED_LIMITATION));
  assert.ok(B1_PINS.limitations.includes(REQUIRED_LIMITATION));
  assert.deepEqual(sanitize(raw(t), tmp(t, 'b2e-out-')).requiredLimitations, [REQUIRED_LIMITATION]);
  const p = structuredClone(PINS); p.requiredLimitations = [];
  assert.ok(validatePins(p).includes('required_limitation_missing'));
  // The approved B1 VM template is used unchanged (no new template, no hostLoopback option).
  const sh = fs.readFileSync(path.join(ROOT, 'tools/b2-entry/run-entry-probes.sh'), 'utf8');
  assert.match(sh, /tools\/b1\/config\/b1-isolation\.yaml\.tmpl/);
  assert.equal(fs.readdirSync(path.join(ROOT, 'tools/b2-entry/config')).some((f) => f.endsWith('.yaml') || f.endsWith('.tmpl')), false);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'tools/b1/config/b1-isolation.yaml.tmpl'), 'utf8'), /^\s*hostLoopback/m);
});
test('EC-ACC-15 Measured Verification remains DISABLED', (t) => {
  assert.equal(PINS.measuredVerification, 'DISABLED');
  const s = sanitize(raw(t), tmp(t, 'b2e-out-'));
  assert.equal(s.measuredVerification, 'DISABLED'); assert.equal(s.b2ProductImplementation, 'NOT_AUTHORIZED');
  assert.doesNotMatch(JSON.stringify(s), /measured_pass"|"PASS"/);
  // The B2 Entry Closure scope as the frozen exact copy (the live policy is B2-P1a; see authorization-migration.test.mjs).
  const policy = JSON.parse(fs.readFileSync(FROZEN_B2_ENTRY_POLICY, 'utf8'));
  for (const d of ['measured_pass', 'measured_verification_enablement', 'b2_product_implementation', 'runner_agent', 'engagement_extractor_implementation']) {
    assert.ok(policy.implementationDenied.includes(d), d);
    const p = structuredClone(policy); p.implementationDenied = p.implementationDenied.filter((x) => x !== d);
    assert.equal(checkScope(p), 'DENIED_MISMATCH', d);
  }
  const p2 = structuredClone(PINS); p2.measuredVerification = 'ENABLED';
  assert.ok(validatePins(p2).includes('measured_verification_not_disabled'));
});

test('EC-ACC-27 the Evidence binds the executed harness to the Human-approved commit', (t) => {
  // Equal commits: accepted, and both are in the sanitized summary (JSON and Markdown) for audit.
  const out = tmp(t, 'b2e-out-');
  const s = sanitize(raw(t), out);
  assert.equal(s.harnessCommit, RUN.harnessCommit); assert.equal(s.authorizedHarnessCommit, RUN.harnessCommit);
  assert.equal(s.authorizedHarnessCommit, s.harnessCommit);
  const md = fs.readFileSync(path.join(out, 'b2-entry-summary.md'), 'utf8');
  assert.ok(md.includes(`- harnessCommit: \`${RUN.harnessCommit}\``)); assert.ok(md.includes(`- authorizedHarnessCommit: \`${RUN.harnessCommit}\``));
  // The schema requires the field.
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/evidence/b2-entry/b2-entry-summary.schema.json'), 'utf8'));
  assert.ok(schema.required.includes('authorizedHarnessCommit')); assert.equal(schema.properties.authorizedHarnessCommit.pattern, '^[0-9a-f]{40}$');
  // A mismatch, a missing field, a short or malformed value: the sanitizer rejects and writes no summary.
  failsWithoutSummary(t, { ...RUN, authorizedHarnessCommit: 'b'.repeat(40) }, OK_LINES, /authorized_commit_mismatch/);
  const { authorizedHarnessCommit: _drop, ...missing } = RUN;
  failsWithoutSummary(t, missing, OK_LINES, /run_keys/);
  failsWithoutSummary(t, { ...RUN, authorizedHarnessCommit: 'a'.repeat(12) }, OK_LINES, /authorized_harness_commit/);
  failsWithoutSummary(t, { ...RUN, authorizedHarnessCommit: 'A'.repeat(40) }, OK_LINES, /authorized_harness_commit/);
  assert.ok(validateRun({ ...RUN, harnessCommit: 'c'.repeat(40) }).includes('authorized_commit_mismatch'));
  // run-entry writes the field from the authorized commit and re-checks HEAD before writing run.json.
  const sh = fs.readFileSync(path.join(ROOT, 'tools/b2-entry/run-entry-probes.sh'), 'utf8');
  assert.match(sh, /"authorizedHarnessCommit": "\$AUTHORIZED_COMMIT"/);
  assert.ok(sh.lastIndexOf('b2e_authorized_commit_check') < sh.indexOf('cat > "$RAW/run.json"'));
});
