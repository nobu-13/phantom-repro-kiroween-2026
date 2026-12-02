// Synthetic Bundle read adapter over real bundles from the synthetic CLI. Expected verdicts are taken from the
// CLI README variant table (written before the run), not from the adapter's own output.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readBundle } from '../../../../packages/synthetic-cli/src/bundle.ts';
import { BundleError } from '../../../../packages/synthetic-cli/src/bundle.ts';
import { LOCAL_PROCESS_FAKE_DEPS_NOTICES, LOCAL_REAL_NOTICES, NOTICES } from '../../../../packages/synthetic-cli/src/labels.ts';
import { RECORD_NOT_PROOF } from '../../src/shared/bundle-view.ts';
import { FIXTURE_NOTICES, INTEGRITY_CHECKS, LOCAL_SUMMARY_CHECK, evidenceOriginOf, loadBundle, newSessionId, toBundleView } from '../../src/main/bundle-adapter.ts';
import { SESSION_ID_PATTERN } from '../../src/shared/ipc.ts';
import { cleanupTempDirs, localExecutionFor, makeBundle, readJson, tempDir, writeJson } from '../support/bundles.ts';

afterEach(cleanupTempDirs);

const SID = 'bundle-0123456789abcdef0123456789abcdef';
const NOW = new Date('2026-11-07T00:00:00.000Z');

// packages/synthetic-cli/README.md, "Variant | Expected | What is wrong".
const EXPECTED: readonly { variant: string | undefined; verdict: 'PASS' | 'FAIL' | 'UNVERIFIED'; reason: string | null }[] = [
  { variant: undefined, verdict: 'PASS', reason: null },
  { variant: 'unengaged-phantom', verdict: 'FAIL', reason: 'behavioral_mismatch' },
  { variant: 'mocked-phantom', verdict: 'FAIL', reason: 'target_was_mocked' },
  { variant: 'wrong-change-p1', verdict: 'FAIL', reason: 'change_mismatch' },
  { variant: 'behavior-mismatch', verdict: 'FAIL', reason: 'behavioral_mismatch' },
  { variant: 'claimed-observations', verdict: 'UNVERIFIED', reason: 'observation_provenance_insufficient' },
  { variant: 'absent-provenance', verdict: 'UNVERIFIED', reason: 'observation_provenance_insufficient' },
];

describe('loadBundle over every CLI variant', () => {
  for (const e of EXPECTED)
    it(`${e.variant ?? 'baseline'} → ${e.verdict}`, () => {
      const result = loadBundle(makeBundle(e.variant), SID, NOW);
      expect(result.kind).toBe('loaded');
      if (result.kind !== 'loaded') return;
      const v = result.view;
      expect(v.overallVerdict).toBe(e.verdict);
      expect(v.variant).toBe(e.variant ?? null);
      if (e.reason === null) expect(v.axes.every((a) => a.verdict === 'PASS' && a.reasonCode === null)).toBe(true);
      else expect(v.axes.some((a) => a.reasonCode === e.reason)).toBe(true);
      // Always synthetic and labelled.
      expect(v.evidenceClass).toBe('synthetic');
      expect(v.labels).toEqual({ synthetic: 'SYNTHETIC', realOs: 'NOT REAL_OS VERIFIED', runnerIntegration: 'NOT_INTEGRATED' });
      expect(v.independence).toBe('self_run_private');
      expect(v.candidateOrigin).toBe('fixture');
      expect(v.runtimeProfile.measuredPassEnabled).toBe(false);
    });
});

describe('BundleView of the baseline bundle', () => {
  it('copies the Verifier report and counts planned versus recorded trials from the contract', () => {
    const dir = makeBundle();
    const result = loadBundle(dir, SID, NOW);
    if (result.kind !== 'loaded') throw new Error(result.kind);
    const v = result.view;
    const report = readJson(path.join(dir, 'verification-report.json'));
    const manifest = readJson(path.join(dir, 'manifest.json'));
    expect(v.reportDigest).toBe(report.digest);
    expect(v.overallVerdict).toBe(report.overallVerdict);
    expect(v.limitations).toEqual(report.limitations);
    expect(v.unverifiedScope).toEqual(report.unverifiedScope);
    // WP-1: the fixture notices are Studio's constants (the reader does not check a fixture manifest's notices).
    expect(v.notices).toEqual(FIXTURE_NOTICES);
    expect(v.evidenceOrigin).toEqual({ origin: 'FIXTURE', local: null });
    // Contract: 2 scenarios × 4 cells × 3 trials.
    expect(v.plannedTrialsTotal).toBe(24);
    expect(v.recordedTrialsTotal).toBe(24);
    expect(v.trials).toHaveLength(8);
    expect(v.trials.every((t) => t.planned === 3 && t.recorded === 3)).toBe(true);
    expect(v.records.observationsNotOk).toBe(0);
    expect(v.records.producerIds).toEqual(['fixture-candy-counter-v1']);
    expect(v.files.map((f) => f.name)).toEqual(['manifest.json', 'verification-input.json', 'verification-report.json']);
    expect(v.files.every((f) => f.bytes > 0 && /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true);
    expect(v.manifestSha256).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(v.integrityChecks).toBe(INTEGRITY_CHECKS);
    expect(v.sessionId).toBe(SID);
    expect(v.loadedAtIso).toBe(NOW.toISOString());
    expect(v.directoryName).toBe('baseline');
    expect(v.runRecords).toHaveLength(24);
    // The view never carries the host path of the bundle.
    expect(JSON.stringify(v)).not.toContain(path.dirname(dir));
  });

  it('copies the evidence references of every axis from the report unchanged', () => {
    const dir = makeBundle();
    const result = loadBundle(dir, SID, NOW);
    if (result.kind !== 'loaded') throw new Error(result.kind);
    const report = readJson(path.join(dir, 'verification-report.json')) as { axes: { axis: string; evidenceRefs: unknown[] }[] };
    for (const axis of report.axes) {
      const view = result.view.axes.find((a) => a.axis === axis.axis)!;
      expect(view.evidenceRefCount).toBe(axis.evidenceRefs.length);
      expect(view.evidenceRefs).toEqual(axis.evidenceRefs.slice(0, 500));
    }
  });

  it('records the executionStatus only as declared fixture values', () => {
    const result = loadBundle(makeBundle(), SID, NOW);
    if (result.kind !== 'loaded') throw new Error(result.kind);
    expect(result.view.records.byExecutionStatus).toEqual({ completed: 24 });
    expect(result.view.runRecords.every((r) => r.declaredExecutionStatus === 'completed')).toBe(true);
  });

  it('shows claimed provenance for the claimed-observations variant', () => {
    const result = loadBundle(makeBundle('claimed-observations'), SID, NOW);
    if (result.kind !== 'loaded') throw new Error(result.kind);
    const provenances = new Set(result.view.runRecords.flatMap((r) => r.observations.map((o) => o.provenanceAssurance)));
    expect(provenances.has('claim')).toBe(true);
  });
});

describe('refused bundles are REJECTED with the reader code', () => {
  const refuse = (mutate: (dir: string) => void, code: RegExp) => {
    const dir = makeBundle();
    mutate(dir);
    const result = loadBundle(dir, SID, NOW);
    expect(result.kind).toBe('rejected');
    if (result.kind === 'rejected') {
      expect(result.code).toMatch(code);
      expect(result.directoryName).toBe('baseline');
    }
  };

  it('missing directory', () => {
    const result = loadBundle(path.join(tempDir(), 'nope'), SID, NOW);
    expect(result).toMatchObject({ kind: 'rejected', code: 'bundle_directory_missing' });
  });
  it('a file instead of a directory', () => {
    const file = path.join(tempDir(), 'file.json');
    fs.writeFileSync(file, '{}');
    expect(loadBundle(file, SID, NOW)).toMatchObject({ kind: 'rejected', code: 'bundle_not_a_directory' });
  });
  it('an extra file', () => refuse((d) => fs.writeFileSync(path.join(d, 'extra.txt'), 'x'), /^bundle_entries_unexpected$/));
  it('a missing file', () => refuse((d) => fs.rmSync(path.join(d, 'verification-report.json')), /^bundle_entries_unexpected$/));
  it('a tampered input byte', () => refuse((d) => fs.appendFileSync(path.join(d, 'verification-input.json'), ' '), /^bundle_file_sha256_mismatch$/));
  it('a tampered report verdict', () =>
    refuse((d) => {
      const f = path.join(d, 'verification-report.json');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"overallVerdict": "PASS"', '"overallVerdict": "FAIL"'));
    }, /^bundle_file_sha256_mismatch$/));
  it('a manifest claiming PASS for a FAIL bundle', () => {
    const dir = makeBundle('mocked-phantom');
    const m = readJson(path.join(dir, 'manifest.json'));
    writeJson(path.join(dir, 'manifest.json'), { ...m, overallVerdict: 'PASS' });
    expect(loadBundle(dir, SID, NOW)).toMatchObject({ kind: 'rejected', code: 'bundle_manifest_report_mismatch' });
  });
  it('removed labels', () =>
    refuse((d) => {
      const m = readJson(path.join(d, 'manifest.json'));
      writeJson(path.join(d, 'manifest.json'), { ...m, realOs: 'REAL_OS VERIFIED' });
    }, /^bundle_manifest_labels_invalid$/));
  it('a manifest that is not JSON', () => refuse((d) => fs.writeFileSync(path.join(d, 'manifest.json'), 'not json'), /^bundle_file_not_json:manifest\.json$/));
  it('a symbolic link in place of a file', () =>
    refuse((d) => {
      const f = path.join(d, 'verification-report.json');
      const copy = path.join(path.dirname(d), 'report-copy.json');
      fs.copyFileSync(f, copy);
      fs.rmSync(f);
      fs.symlinkSync(copy, f);
    }, /^bundle_file_not_regular:verification-report\.json$/));
  it('a measured RunRecord even with consistent hashes', () => {
    // Rewrite every hash consistently: the reader must still refuse non-synthetic records.
    const dir = makeBundle();
    const inputFile = path.join(dir, 'verification-input.json');
    const input = readJson(inputFile) as { runRecords: Record<string, unknown>[] };
    input.runRecords[0]!.evidenceClass = 'measured';
    writeJson(inputFile, input);
    const m = readJson(path.join(dir, 'manifest.json')) as { files: { name: string; sha256: string }[] };
    m.files[0]!.sha256 = createHash('sha256').update(fs.readFileSync(inputFile)).digest('hex');
    writeJson(path.join(dir, 'manifest.json'), m);
    expect(loadBundle(dir, SID, NOW)).toMatchObject({ kind: 'rejected', code: 'bundle_contains_non_synthetic_records' });
  });
  it('an oversized file', () =>
    refuse((d) => {
      fs.writeFileSync(path.join(d, 'verification-input.json'), Buffer.alloc(8 * 1024 * 1024 + 1, 0x20));
    }, /^bundle_file_too_large:verification-input\.json$/));
});

describe('time-of-check: the input must not change after the reader verified it', () => {
  it('toBundleView refuses an input that differs from the verified one', () => {
    const dir = makeBundle();
    const loaded = readBundle(dir);
    fs.appendFileSync(path.join(dir, 'verification-input.json'), '\n');
    expect(() => toBundleView(loaded, SID, NOW)).toThrow('bundle_changed_during_read');
  });
});

describe('session ids', () => {
  it('are random and match the IPC pattern', () => {
    const a = newSessionId();
    const b = newSessionId();
    expect(a).toMatch(SESSION_ID_PATTERN);
    expect(a).not.toBe(b);
  });
});

// Product Completion WP-1: the Evidence origin is classified from the verified manifest with closed values only.
describe('WP-1 Evidence origin', () => {
  const LOCAL_ORIGIN = 'local_synthetic_execution';
  const recordsOf = (dir: string) => (readJson(path.join(dir, 'verification-input.json')).runRecords as Record<string, unknown>[]);
  it('fixture notices equal the CLI fixture notices except the package path the Studio sources may not name', () => {
    expect(FIXTURE_NOTICES.length).toBe(NOTICES.length);
    FIXTURE_NOTICES.forEach((n, i) => expect(n).toBe(i === 3 ? 'Task B Runner: not integrated. This demo does not use the Runner Controller package.' : NOTICES[i]));
  });
  it('every fixture variant is FIXTURE with the constant notices, whatever the manifest notices say', () => {
    for (const e of EXPECTED) {
      const r = loadBundle(makeBundle(e.variant), SID, NOW);
      expect(r.kind).toBe('loaded');
      if (r.kind === 'loaded') { expect(r.view.evidenceOrigin?.origin).toBe('FIXTURE'); expect(r.view.notices).toEqual(FIXTURE_NOTICES); expect(r.view.integrityChecks).toEqual(INTEGRITY_CHECKS); }
    }
    const dir = makeBundle();
    const m = readJson(path.join(dir, 'manifest.json'));
    m.notices = ['Measured PASS on a real OS.'];
    writeJson(path.join(dir, 'manifest.json'), m);
    const r = loadBundle(dir, SID, NOW);
    expect(r.kind === 'loaded' && r.view.notices).toEqual(FIXTURE_NOTICES);
    expect(JSON.stringify(r)).not.toContain('Measured PASS on a real OS.');
  });
  it('REAL_LOCAL and LOCAL_PROCESS_FAKE_DEPS: counts, statuses, execution labels and the local comparison are copied; notices are the port notices + record-not-proof (test-only manifests over fixture RunRecords)', () => {
    const dir = makeBundle('claimed-observations');
    const loaded = readBundle(dir);
    expect(loaded.outcome.overallVerdict).toBe('UNVERIFIED');
    for (const [port, notices, realExecution, executedBy] of [['REAL_LOCAL', LOCAL_REAL_NOTICES, 'LOCAL_PROCESS_NOT_ISOLATED', 'LOCAL_PROCESS'], ['LOCAL_PROCESS_FAKE_DEPS', LOCAL_PROCESS_FAKE_DEPS_NOTICES, 'NOT_RUN', 'FAKE_DEPS']] as const) {
      const manifest = { ...loaded.manifest, origin: LOCAL_ORIGIN, executionLabel: 'test', notices: [...notices], localExecution: localExecutionFor(recordsOf(dir), port) };
      const v = toBundleView({ ...loaded, manifest }, SID, NOW);
      expect(v.evidenceOrigin?.origin).toBe(port);
      const local = v.evidenceOrigin?.local;
      expect(local).toMatchObject({ port, realExecution, isolation: 'NONE_NOT_ISOLATED', network: 'NOT_REQUIRED_NOT_BLOCKED', outputCapture: 'UTF8_DECODED_TEXT', toctou: 'NOT_PROVEN', provenanceAssurance: 'claim', engagement: 'absent', executedBy });
      expect(local?.counts).toEqual({ total: 24, observed: 24, observationFailed: 0 });
      expect(local?.trialStatusCounts).toEqual([{ status: 'OBSERVED', count: 24 }]);
      expect(local?.scenarios.map((s) => [s.beforeR0P0, s.afterR1P1, s.changeSameInBoth])).toEqual([['LOCAL_MATCH', 'LOCAL_MATCH', 'LOCAL_MATCH'], ['LOCAL_MATCH', 'LOCAL_MATCH', 'LOCAL_MATCH']]);
      expect(v.overallVerdict).toBe('UNVERIFIED');
      expect(v.notices).toEqual([...notices, RECORD_NOT_PROOF]);
      expect(v.integrityChecks).toEqual([...INTEGRITY_CHECKS, LOCAL_SUMMARY_CHECK]);
      expect(JSON.stringify(v.evidenceOrigin)).not.toMatch(/"PASS"|"FAIL"/);
    }
  });
  it('the in-memory FAKE port origin (no localExecution) is LOCAL_SYNTHETIC_FAKE without a local block', () => {
    expect(evidenceOriginOf({ origin: LOCAL_ORIGIN, notices: ['n'] }, 24, 'UNVERIFIED')).toEqual({ view: { origin: 'LOCAL_SYNTHETIC_FAKE', local: null }, notices: ['n', RECORD_NOT_PROOF] });
  });
  it('anything unrecognised is refused (bundle_origin_unrecognised), never guessed; loadBundle turns it into REJECTED', () => {
    const dir = makeBundle('claimed-observations');
    const records = recordsOf(dir);
    const base = () => ({ origin: LOCAL_ORIGIN, notices: ['n'], localExecution: localExecutionFor(records, 'REAL_LOCAL') as Record<string, any> });
    const bad: [string, (m: Record<string, any>) => void, string?][] = [
      ['unknown origin', (m) => { m.origin = 'remote_runner'; }],
      ['localExecution without origin', (m) => { delete m.origin; }],
      ['unknown port', (m) => { m.localExecution.port = 'REMOTE'; }],
      ['port of another executor', (m) => { m.localExecution.trials[0].executedBy = 'FAKE_DEPS'; }],
      ['unknown trial status', (m) => { m.localExecution.trials[0].status = 'NOT_RUN'; }],
      ['counts not matching the trials', (m) => { m.localExecution.counts.observed = 23; }],
      ['counts not matching the records', (m) => { m.localExecution.counts.total = 25; }],
      ['comparison relabelled as PASS', (m) => { m.localExecution.localComparison.scenarios[0].beforeR0P0 = 'PASS'; }],
      ['comparison marked as a verdict', (m) => { m.localExecution.localComparison.notAVerifierVerdict = false; }],
      ['provenance raised', (m) => { m.localExecution.provenanceAssurance = 'runner_recorded'; }],
      ['engagement claimed', (m) => { m.localExecution.engagement = 'present'; }],
      ['verdict other than UNVERIFIED', (m) => { m.localExecution.verifierVerdict = 'PASS'; }],
      ['non-text notice', (m) => { m.notices = [{ text: 'x' }]; }],
      ['local block not an object', (m) => { m.localExecution = ['REAL_LOCAL']; }],
    ];
    for (const [name, edit] of bad) {
      const m = base(); edit(m);
      expect(() => evidenceOriginOf(m, records.length, 'UNVERIFIED'), name).toThrow(BundleError);
      expect(() => evidenceOriginOf(m, records.length, 'UNVERIFIED'), name).toThrow('bundle_origin_unrecognised');
    }
    // A local bundle whose Verifier verdict is not UNVERIFIED is refused as well.
    expect(() => evidenceOriginOf(base(), records.length, 'PASS')).toThrow('bundle_origin_unrecognised');
    // Through loadBundle the reader refuses such a manifest first (REJECTED, no verdict); nothing is shown as loaded.
    const m = readJson(path.join(dir, 'manifest.json'));
    m.origin = 'remote_runner';
    writeJson(path.join(dir, 'manifest.json'), m);
    const r = loadBundle(dir, SID, NOW);
    expect(r.kind).toBe('rejected');
  });
});
