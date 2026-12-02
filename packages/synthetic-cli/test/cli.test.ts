// Acceptance tests of the synthetic verification demo CLI (Authorization SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY).
// Run alone: node --test packages/synthetic-cli/test/   (not part of npm test; not run by CI).
// Everything here is synthetic: bundled fixture values, temporary directories, the in-process CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { generateVerificationReport } from '../../verifier-core/src/index.ts';
import { AssemblyError, assemble, seal } from '../src/assemble.ts';
import { INPUT_FILE, MANIFEST_FILE, REPORT_FILE, readBundle } from '../src/bundle.ts';
import { CaseError, applyVariant, loadFixture, variantInfo, variantNames, type Fixture, type JsonObject } from '../src/cases.ts';
import { EXIT, NOTICES } from '../src/labels.ts';
import { evidenceOriginOf } from '../src/cli.ts';
import { VerificationError, verifyInput } from '../src/verify.ts';
import { cli, cliAsync, readJson, tempDir, writeJson } from './support.ts';

const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const runCase = (t: Parameters<typeof tempDir>[0], variant?: string) => {
  const out = path.join(tempDir(t), 'bundle');
  const result = cli(['run', '--case', 'candy-counter', '--out', out, ...(variant === undefined ? [] : ['--variant', variant])]);
  return { out, result };
};
// Rewrites one bundle file and refreshes its SHA-256 in the manifest (an attacker who updates the manifest).
function rewrite(dir: string, name: string, edit: (value: Record<string, unknown>) => void, refreshManifest: boolean): void {
  const file = path.join(dir, name);
  const value = readJson(file);
  edit(value);
  writeJson(file, value);
  if (!refreshManifest) return;
  const manifest = readJson(path.join(dir, MANIFEST_FILE));
  manifest.files = (manifest.files as { name: string; sha256: string }[]).map((f) =>
    f.name === name ? { name, sha256: sha256(fs.readFileSync(file)) } : f,
  );
  writeJson(path.join(dir, MANIFEST_FILE), manifest);
}
// Flips the first observation (obs-threw, a boolean) of a RunRecord, so the content really changes.
const flip = (record: JsonObject): void => {
  const observation = (record.observations as JsonObject[])[0]!;
  assert.equal(typeof observation.value, 'boolean');
  observation.value = !observation.value;
};
const copyBundle = (t: Parameters<typeof tempDir>[0], from: string): string => {
  const to = path.join(tempDir(t), 'copy');
  fs.cpSync(from, to, { recursive: true });
  return to;
};
const rejected = (dir: string, message: RegExp): void => {
  const r = cli(['verify', '--bundle', dir]);
  assert.equal(r.code, EXIT.REJECTED, r.out + r.err);
  assert.match(r.err, message);
  assert.match(r.err, /no verdict was produced/);
  assert.doesNotMatch(r.out, /overall verdict/);
};

test('AC1: the bundled synthetic fixture passes the existing Verifier; the result is labelled SYNTHETIC and NOT REAL_OS VERIFIED', (t) => {
  const { out, result } = runCase(t);
  assert.equal(result.code, EXIT.PASS, result.err);
  assert.match(result.out, /overall verdict: PASS \(SYNTHETIC, NOT REAL_OS VERIFIED\)/);
  for (const axis of ['A1', 'A2', 'A3', 'A4']) assert.match(result.out, new RegExp(`  ${axis} PASS`));
  assert.match(result.out, /SYNTHETIC \| NOT REAL_OS VERIFIED/);
  assert.match(result.out, /RunRecords verified: 24/);
  const report = readJson(path.join(out, REPORT_FILE));
  assert.equal(report.overallVerdict, 'PASS');
  assert.equal(report.evidenceClass, 'synthetic');
  assert.equal(report.independence, 'self_run_private');
  assert.equal(report.candidateOrigin, 'fixture');
  assert.ok((report.limitations as string[]).some((l) => l.includes('実測Evidenceではない')));
  const input = readJson(path.join(out, INPUT_FILE));
  const records = input.runRecords as JsonObject[];
  // R0 / R1 / P0 / P1, two scenarios, three trials each.
  for (const cell of ['R0', 'R1', 'P0', 'P1'])
    for (const scenario of ['scenario-wrapper-only-candy', 'scenario-plain-bag'])
      assert.deepEqual(records.filter((r) => r.cell === cell && r.scenarioId === scenario).map((r) => r.trialNumber).sort(), [1, 2, 3]);
  for (const r of records) {
    assert.equal(r.evidenceClass, 'synthetic');
    assert.doesNotMatch(String(r.producerId), /runner/i);
  }
  const manifest = readJson(path.join(out, MANIFEST_FILE));
  assert.equal(manifest.label, 'SYNTHETIC');
  assert.equal(manifest.realOs, 'NOT REAL_OS VERIFIED');
  assert.equal(manifest.evidenceClass, 'synthetic');
  // The bundle on disk verifies again with the same result.
  const again = cli(['verify', '--bundle', out]);
  assert.equal(again.code, EXIT.PASS, again.err);
  assert.match(again.out, /overall verdict: PASS \(SYNTHETIC, NOT REAL_OS VERIFIED\)/);
});

test('AC2: invalid candidates are FAIL with the reason registered in the fixture before the run', (t) => {
  const fixture = loadFixture('candy-counter');
  const fails = variantNames(fixture).filter((name) => variantInfo(fixture, name).expectedOverallVerdict === 'FAIL');
  assert.deepEqual(fails, ['behavior-mismatch', 'mocked-phantom', 'unengaged-phantom', 'wrong-change-p1']);
  for (const name of fails) {
    const info = variantInfo(fixture, name);
    const { out, result } = runCase(t, name);
    assert.equal(result.code, EXIT.FAIL, `${name}: ${result.err}`);
    assert.match(result.out, /overall verdict: FAIL \(SYNTHETIC, NOT REAL_OS VERIFIED\)/, name);
    const report = readJson(path.join(out, REPORT_FILE));
    assert.equal(report.overallVerdict, 'FAIL', name);
    assert.ok((report.axes as JsonObject[]).some((a) => a.verdict === 'FAIL' && a.reasonCode === info.expectedReason), name);
    assert.equal(cli(['verify', '--bundle', out]).code, EXIT.FAIL, name);
  }
  // The specific findings the Verifier reports for each invalid candidate.
  const axes = (name: string) => readJson(path.join(runCase(t, name).out, REPORT_FILE)).axes as JsonObject[];
  assert.ok(axes('unengaged-phantom').some((a) => a.axis === 'A4' && a.reasonCode === 'behavioral_mismatch' && a.detail === 'target_not_engaged'));
  assert.ok(axes('mocked-phantom').some((a) => a.reasonCode === 'target_was_mocked' && a.stage === 'S7'));
  assert.ok(axes('wrong-change-p1').some((a) => a.axis === 'A2' && a.reasonCode === 'change_mismatch'));
  assert.ok(axes('behavior-mismatch').some((a) => a.axis === 'A2' && a.reasonCode === 'behavioral_mismatch'));
});

test('AC3: a tampered Evidence Bundle is rejected before any verdict is shown', (t) => {
  const { out } = runCase(t);
  const failing = runCase(t, 'unengaged-phantom').out;

  // A changed file without a matching manifest.
  let dir = copyBundle(t, out);
  rewrite(dir, INPUT_FILE, (v) => flip((v.runRecords as JsonObject[])[0]!), false);
  rejected(dir, /bundle_file_sha256_mismatch/);

  // A changed RunRecord with the manifest SHA-256 refreshed: the artifact digest no longer matches.
  dir = copyBundle(t, out);
  rewrite(dir, INPUT_FILE, (v) => flip((v.runRecords as JsonObject[])[0]!), true);
  // The Task A validator itself detects the stale self digest.
  rejected(dir, /bundle_artifact_invalid:runRecords\/0[\s\S]*self_digest_mismatch/);

  // A changed RunRecord, re-sealed, with the manifest SHA-256 refreshed: the manifest's artifact digests differ.
  dir = copyBundle(t, out);
  rewrite(dir, INPUT_FILE, (v) => {
    const records = v.runRecords as JsonObject[];
    const r = structuredClone(records[0]!);
    flip(r);
    records[0] = seal(r);
  }, true);
  rejected(dir, /bundle_artifact_digests_mismatch/);

  // Everything above plus the manifest's artifact digests: the stored report is no longer the regenerated one.
  dir = copyBundle(t, out);
  rewrite(dir, INPUT_FILE, (v) => {
    const records = v.runRecords as JsonObject[];
    const r = structuredClone(records[0]!);
    flip(r);
    records[0] = seal(r);
  }, true);
  const input = readJson(path.join(dir, INPUT_FILE));
  const manifest = readJson(path.join(dir, MANIFEST_FILE));
  (manifest.artifactDigests as JsonObject).runRecords = (input.runRecords as JsonObject[]).map((r) => r.digest);
  writeJson(path.join(dir, MANIFEST_FILE), manifest);
  rejected(dir, /bundle_report_not_reproduced/);

  // A FAIL report relabelled PASS (report digest and manifest SHA-256 refreshed): not the regenerated report.
  dir = copyBundle(t, failing);
  rewrite(dir, REPORT_FILE, (v) => {
    v.overallVerdict = 'PASS';
    v.axes = (v.axes as JsonObject[]).map((a) => ({ axis: a.axis, verdict: 'PASS', stage: 'S8', evidenceRefs: a.evidenceRefs }));
    Object.assign(v, seal(v));
  }, true);
  rejected(dir, /bundle_(artifact_invalid|report_not_reproduced|artifact_digest_mismatch):?/);

  // A changed binding (P0 candidateDigest), re-sealed, everything refreshed: the stored report does not match.
  dir = copyBundle(t, out);
  rewrite(dir, INPUT_FILE, (v) => {
    const records = v.runRecords as JsonObject[];
    const at = records.findIndex((r) => r.cell === 'P0');
    records[at] = seal({ ...records[at]!, candidateDigest: `sha256:${'1'.repeat(64)}` });
  }, true);
  const input2 = readJson(path.join(dir, INPUT_FILE));
  const manifest2 = readJson(path.join(dir, MANIFEST_FILE));
  (manifest2.artifactDigests as JsonObject).runRecords = (input2.runRecords as JsonObject[]).map((r) => r.digest);
  writeJson(path.join(dir, MANIFEST_FILE), manifest2);
  rejected(dir, /bundle_report_not_reproduced/);

  // Manifest labels, extra entries, links and non-synthetic records.
  dir = copyBundle(t, out);
  rewrite(dir, MANIFEST_FILE, (v) => { v.evidenceClass = 'measured'; }, false);
  rejected(dir, /bundle_manifest_labels_invalid/);
  dir = copyBundle(t, out);
  rewrite(dir, MANIFEST_FILE, (v) => { v.realOs = 'REAL_OS VERIFIED'; }, false);
  rejected(dir, /bundle_manifest_labels_invalid/);
  dir = copyBundle(t, out);
  fs.writeFileSync(path.join(dir, 'extra.json'), '{}\n');
  rejected(dir, /bundle_entries_unexpected/);
  dir = copyBundle(t, out);
  fs.rmSync(path.join(dir, REPORT_FILE));
  fs.symlinkSync(path.join(out, REPORT_FILE), path.join(dir, REPORT_FILE));
  rejected(dir, /bundle_file_not_regular/);
  dir = copyBundle(t, out);
  fs.writeFileSync(path.join(dir, INPUT_FILE), 'not json');
  rejected(dir, /bundle_file_sha256_mismatch/);
  rejected(path.join(tempDir(t), 'missing'), /bundle_directory_missing/);
});

test('AC3: the existing Verifier reports a changed binding as evidence_binding_mismatch (never PASS)', () => {
  const input = assemble(loadFixture('candy-counter'));
  const records = input.runRecords.map((r) => (r.cell === 'P0' ? seal({ ...r, candidateDigest: `sha256:${'1'.repeat(64)}` }) : r));
  const outcome = verifyInput({ ...input, runRecords: records });
  assert.equal(outcome.overallVerdict, 'UNVERIFIED');
  assert.ok(outcome.axes.some((a) => a.reasonCode === 'evidence_binding_mismatch'));
});

test('AC4: claim and absent provenance are UNVERIFIED observation_provenance_insufficient, never PASS', (t) => {
  for (const name of ['claimed-observations', 'absent-provenance']) {
    const { out, result } = runCase(t, name);
    assert.equal(result.code, EXIT.UNVERIFIED, `${name}: ${result.err}`);
    assert.match(result.out, /overall verdict: UNVERIFIED \(SYNTHETIC, NOT REAL_OS VERIFIED\)/);
    assert.match(result.out, /observation_provenance_insufficient at S6/);
    const report = readJson(path.join(out, REPORT_FILE));
    assert.equal(report.overallVerdict, 'UNVERIFIED');
    assert.ok((report.axes as JsonObject[]).every((a) => a.verdict !== 'FAIL'));
  }
});

test('AC5: measured PASS is impossible: the CLI refuses measured fixtures and bundles, and the Verifier keeps measured input UNVERIFIED', (t) => {
  // The assembler refuses a fixture that labels any record measured.
  const fixture = loadFixture('candy-counter');
  const measured = structuredClone(fixture);
  measured.runs[0]!.evidenceClass = 'measured';
  assert.throws(() => assemble(measured), (e: unknown) => e instanceof AssemblyError && e.message === 'fixture_run_not_synthetic');
  // A variant cannot relabel records (evidenceClass and producerId are not patchable).
  const sneaky: Fixture = structuredClone(fixture);
  sneaky.variants.relabel = { patches: [{ scenarioId: 'scenario-plain-bag', cell: 'P1', set: { evidenceClass: 'measured' } }] };
  assert.throws(() => applyVariant(sneaky, 'relabel'), (e: unknown) => e instanceof CaseError && e.message === 'variant_patch_field_not_allowed');
  sneaky.variants.producer = { patches: [{ scenarioId: 'scenario-plain-bag', cell: 'P1', set: { producerId: 'phantom-repro-runner' } }] };
  assert.throws(() => applyVariant(sneaky, 'producer'), (e: unknown) => e instanceof CaseError);
  // In memory only (no bundle is written): measured-labelled records stay UNVERIFIED in the existing Verifier.
  const input = assemble(fixture);
  const relabelled = { ...input, runRecords: input.runRecords.map((r) => seal({ ...r, evidenceClass: 'measured' })) };
  const generation = generateVerificationReport(relabelled);
  assert.notEqual(generation.verdict.overallVerdict, 'PASS');
  assert.equal(generation.verdict.overallVerdict, 'UNVERIFIED');
  assert.ok(generation.verdict.axes.some((a) => a.contributions.some((c) => c.reasonCode === 'unsupported_runtime' && c.detail === 'measured_pass_disabled')));
  assert.throws(() => verifyInput(relabelled), (e: unknown) => e instanceof VerificationError);
  // A bundle that contains a measured record is refused before verification.
  const { out } = runCase(t);
  const dir = copyBundle(t, out);
  rewrite(dir, INPUT_FILE, (v) => {
    const records = v.runRecords as JsonObject[];
    records[0] = seal({ ...records[0]!, evidenceClass: 'measured' });
  }, true);
  rejected(dir, /bundle_contains_non_synthetic_records/);
});

test('AC5: a fixture producer that names a Runner is refused (no Runner impersonation)', () => {
  const fixture = loadFixture('candy-counter');
  const runner = structuredClone(fixture);
  runner.runs[0]!.producerId = 'phantom-repro-runner-v1';
  assert.throws(() => assemble(runner), (e: unknown) => e instanceof AssemblyError && e.message === 'fixture_producer_names_a_runner');
  const application = structuredClone(fixture);
  const r1 = application.runs.find((r) => r.cell === 'R1')!;
  (r1.changeApplication as JsonObject).producerId = 'Runner';
  assert.throws(() => assemble(application), (e: unknown) => e instanceof AssemblyError && e.message === 'fixture_producer_names_a_runner');
});

test('AC6: the same input gives byte-identical bundles and the same digests', (t) => {
  const a = runCase(t);
  const b = runCase(t);
  assert.equal(a.result.code, EXIT.PASS);
  assert.equal(b.result.code, EXIT.PASS);
  for (const name of [INPUT_FILE, REPORT_FILE, MANIFEST_FILE])
    assert.equal(sha256(fs.readFileSync(path.join(a.out, name))), sha256(fs.readFileSync(path.join(b.out, name))), name);
  const digestLine = (s: string) => s.split('\n').filter((l) => l.startsWith('report digest') || l.startsWith('bundle digest'));
  assert.deepEqual(digestLine(a.result.out), digestLine(b.result.out));
  assert.equal(readBundle(a.out).manifestSha256, readBundle(b.out).manifestSha256);
  // In memory as well.
  assert.equal(verifyInput(assemble(loadFixture('candy-counter'))).report.digest, verifyInput(assemble(loadFixture('candy-counter'))).report.digest);
});

test('AC8: the output and the bundle state that the Task B Runner is not integrated', (t) => {
  const { out, result } = runCase(t);
  assert.match(result.out, /Task B Runner: NOT_INTEGRATED/);
  assert.match(result.out, /does not use packages\/runner-controller/);
  assert.equal(readJson(path.join(out, MANIFEST_FILE)).runnerIntegration, 'NOT_INTEGRATED');
});

test('output safety: an existing path is never overwritten; a missing parent, unknown cases and variants are refused', (t) => {
  const { out } = runCase(t);
  const before = Object.fromEntries([INPUT_FILE, REPORT_FILE, MANIFEST_FILE].map((n) => [n, sha256(fs.readFileSync(path.join(out, n)))]));
  const again = cli(['run', '--case', 'candy-counter', '--out', out]);
  assert.equal(again.code, EXIT.OUTPUT_REFUSED);
  assert.match(again.err, /output_path_exists/);
  assert.equal(again.out, '');
  for (const [n, digest] of Object.entries(before)) assert.equal(sha256(fs.readFileSync(path.join(out, n))), digest, n);
  // An existing empty directory, a file and a symbolic link are refused as well.
  const base = tempDir(t);
  fs.mkdirSync(path.join(base, 'empty'));
  fs.writeFileSync(path.join(base, 'file'), 'keep');
  fs.symlinkSync(path.join(base, 'nowhere'), path.join(base, 'link'));
  for (const target of ['empty', 'file', 'link']) assert.equal(cli(['run', '--case', 'candy-counter', '--out', path.join(base, target)]).code, EXIT.OUTPUT_REFUSED, target);
  assert.equal(fs.readFileSync(path.join(base, 'file'), 'utf8'), 'keep');
  assert.deepEqual(fs.readdirSync(path.join(base, 'empty')), []);
  assert.equal(cli(['run', '--case', 'candy-counter', '--out', path.join(base, 'no-parent', 'bundle')]).code, EXIT.OUTPUT_REFUSED);
  assert.equal(cli(['run', '--case', '../fixtures/candy-counter.fixture.json', '--out', path.join(base, 'x')]).code, EXIT.USAGE);
  assert.equal(cli(['run', '--case', 'candy-counter', '--variant', 'unknown', '--out', path.join(base, 'y')]).code, EXIT.USAGE);
  assert.equal(cli(['run', '--case', 'candy-counter']).code, EXIT.USAGE); // --out is required
  assert.equal(cli(['run', '--case', 'candy-counter', '--out', path.join(base, 'z'), '--out', path.join(base, 'w')]).code, EXIT.USAGE);
  assert.equal(cli(['verify']).code, EXIT.USAGE);
  assert.equal(cli(['unknown']).code, EXIT.USAGE);
  for (const name of ['x', 'y', 'z', 'w']) assert.equal(fs.existsSync(path.join(base, name)), false, name);
});

test('variants only replace whole run fields with static values from the fixture; the base fixture is unchanged', () => {
  const fixture = loadFixture('candy-counter');
  const original = JSON.stringify(fixture);
  for (const name of variantNames(fixture)) applyVariant(fixture, name);
  assert.equal(JSON.stringify(fixture), original);
  assert.throws(() => applyVariant(fixture, 'unknown'), CaseError);
  const broken: Fixture = structuredClone(fixture);
  broken.variants.ghost = { patches: [{ scenarioId: 'scenario-none', cell: 'P0', set: { engagement: [] } }] };
  assert.throws(() => applyVariant(broken, 'ghost'), (e: unknown) => e instanceof CaseError && e.message === 'variant_patch_target_invalid');
  // The list command shows every variant with its registered expectation.
  const listed = cli(['list']);
  assert.equal(listed.code, EXIT.PASS);
  for (const name of variantNames(fixture)) assert.match(listed.out, new RegExp(`--variant ${name}: expected`));
});

test('WP-M1-L2 Stage 1 local-run: refused while the real execution is not authorized, after the argument and --out checks; nothing is placed, started or written; no path, URL or repository input', async (t) => {
  const dir = tempDir(t);
  const listing = () => fs.readdirSync(dir).sort();
  const out = path.join(dir, 'local-evidence');
  const refused = await cliAsync(['local-run', '--case', 'candy-counter', '--out', out]);
  assert.equal(refused.code, EXIT.REJECTED);
  // WP-M1-L2 Stage 2A: nothing is read, placed, started or written. Stage 2B prep (changed expectation): the general CLI
  // never asks for the real port; the human entry local-real-run.ts is named.
  assert.match(refused.err, /REFUSED: local_real_entry_required/); assert.match(refused.err, /local-real-run\.ts --case candy-counter --out <new directory> --confirm LOCAL_PROCESS_NOT_ISOLATED/);
  assert.match(refused.err, /nothing was read, placed, started or written/);
  assert.equal(refused.out, '');
  assert.equal(fs.existsSync(out), false); assert.deepEqual(listing(), []);
  // --out: an existing directory, an existing file, a link (also a dangling one) and a missing parent are refused; nothing changes.
  fs.mkdirSync(path.join(dir, 'existing'));
  fs.writeFileSync(path.join(dir, 'file'), 'x');
  fs.symlinkSync(path.join(dir, 'existing'), path.join(dir, 'link'));
  fs.symlinkSync(path.join(dir, 'nowhere'), path.join(dir, 'dangling'));
  const before = listing();
  for (const target of ['existing', 'file', 'link', 'dangling']) {
    const r = await cliAsync(['local-run', '--case', 'candy-counter', '--out', path.join(dir, target)]);
    assert.equal(r.code, EXIT.OUTPUT_REFUSED, target); assert.match(r.err, /output_path_exists/, target);
  }
  assert.equal((await cliAsync(['local-run', '--case', 'candy-counter', '--out', path.join(dir, 'missing', 'x')])).code, EXIT.OUTPUT_REFUSED);
  assert.deepEqual(listing(), before); assert.deepEqual(fs.readdirSync(path.join(dir, 'existing')), []);
  // Only the bundled case id; no input path, URL, repository or extra option.
  for (const argv of [
    ['local-run', '--case', './cases/candy-counter', '--out', out], ['local-run', '--case', 'https://example.invalid/repo.git', '--out', out], ['local-run', '--case', 'trick-or-treat', '--out', out],
    ['local-run', '--case', 'candy-counter'], ['local-run', '--out', out], ['local-run', '--case', 'candy-counter', '--out', out, '--repo', 'x'], ['local-run', '--case', 'candy-counter', '--out', out, '--code', 'x'],
  ]) assert.equal((await cliAsync(argv)).code, EXIT.USAGE, argv.join(' '));
  // The synchronous main never runs local-run.
  assert.equal(cli(['local-run', '--case', 'candy-counter', '--out', out]).code, EXIT.USAGE);
  assert.equal(fs.existsSync(out), false); assert.deepEqual(listing(), before);
  const help = cli(['help']);
  assert.match(help.out, /local-run/); assert.match(help.out, /not authorized/);
});

// Product Completion WP-1: a fixture bundle keeps its exact display (the verify output is line-for-line what it printed at
// bba37fb), its origin is FIXTURE, and a tampered fixture bundle is still refused without a verdict.
test('WP-1 fixture regression: run and verify print exactly the bba37fb lines for a fixture bundle; origin FIXTURE; tampering still refused', (t) => {
  const { out, result } = runCase(t);
  assert.equal(result.code, EXIT.PASS);
  const v = cli(['verify', '--bundle', out]);
  assert.equal(v.code, EXIT.PASS);
  const lines = [
    'PHANTOM REPRO synthetic verification demo',
    '  SYNTHETIC | NOT REAL_OS VERIFIED',
    '  evidenceClass=synthetic  independence=self_run_private',
    '  Task B Runner: NOT_INTEGRATED (bundled fixture values only; no process, no VM, no network)',
    `bundle: ${out}`,
    'case: candy-counter  variant: none',
    'integrity: SHA-256 of every file, every artifact digest and the regenerated report match (not signed)',
    'RunRecords verified: 24 (synthetic, from the bundled fixture)',
    'overall verdict: PASS (SYNTHETIC, NOT REAL_OS VERIFIED)',
    'axes:', '  A1 PASS', '  A2 PASS', '  A3 PASS', '  A4 PASS',
    'report digest: sha256:e0f76beb02b9dcbe34f83c42948b5cff3fa5f6c7b5f8da971e3682ee1b1b9769',
    'bundle digest (sha256 of manifest.json): sha256:1b7dcf3fdfae4794e7579f7a3fdf3657192a64e6fd21754e493f92c166c0fc46',
    'notices:',
    ...NOTICES.map((n) => `  - ${n}`),
  ];
  assert.equal(v.out, lines.join('\n'));
  assert.equal(v.err, '');
  assert.match(result.out, /^PHANTOM REPRO synthetic verification demo\n/);
  assert.ok(result.out.endsWith(NOTICES.map((n) => `  - ${n}`).join('\n')));
  assert.equal(evidenceOriginOf(readBundle(out).manifest), 'FIXTURE');
  // FAIL and UNVERIFIED fixture variants keep their verdicts and the fixture header.
  for (const [variant, code] of [['mocked-phantom', EXIT.FAIL], ['claimed-observations', EXIT.UNVERIFIED]] as const) {
    const r = runCase(t, variant);
    const again = cli(['verify', '--bundle', r.out]);
    assert.equal(again.code, code, variant); assert.match(again.out, /^PHANTOM REPRO synthetic verification demo\n/); assert.match(again.out, /\(synthetic, from the bundled fixture\)/);
  }
  // A fixture manifest with a changed notice is not displayed with that text: the CLI prints its own constants.
  const m = readJson(path.join(out, MANIFEST_FILE));
  m.notices = ['Measured PASS on a real OS.'];
  writeJson(path.join(out, MANIFEST_FILE), m);
  const changed = cli(['verify', '--bundle', out]);
  assert.ok(!changed.out.includes('Measured PASS on a real OS.'));
  assert.ok(changed.out.endsWith(NOTICES.map((n) => `  - ${n}`).join('\n')));
  // Tampering a fixture bundle is still refused (exit 3, no verdict).
  fs.appendFileSync(path.join(out, INPUT_FILE), ' ');
  const tampered = cli(['verify', '--bundle', out]);
  assert.equal(tampered.code, EXIT.REJECTED); assert.match(tampered.err, /no verdict was produced/); assert.ok(!/overall verdict/.test(tampered.out));
});
