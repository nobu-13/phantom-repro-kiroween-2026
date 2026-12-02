// Test support: real Synthetic Evidence Bundles made in process by the existing synthetic CLI, written into
// owner-only temporary directories under the OS tmpdir and removed after each test. No child process, no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../../../../packages/synthetic-cli/src/cli.ts';

const made: string[] = [];

export function tempDir(prefix = 'phantom-studio-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.chmodSync(dir, 0o700);
  made.push(dir);
  return dir;
}

export function cleanupTempDirs(): void {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

// Creates a bundle with the CLI. Returns its directory. Throws if the CLI exits with a usage or refusal code.
export function makeBundle(variant?: string): string {
  const out = path.join(tempDir(), variant ?? 'baseline');
  const argv = ['run', '--case', 'candy-counter', '--out', out, ...(variant ? ['--variant', variant] : [])];
  const code = main(argv, { out: () => undefined, err: () => undefined });
  if (code > 2) throw new Error(`synthetic CLI exit ${code}`);
  return out;
}

export function readJson(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
}

export function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

// UI TEST DATA (synthetic, Product Completion WP-1): the manifest localExecution block a local process bundle would carry for
// the RunRecords of a fixture bundle. Used only to build in-memory LoadedBundle values for the adapter tests (the reader's
// acceptance of local bundles is tested in packages/synthetic-cli). It is test data: nothing ran.
export function localExecutionFor(records: readonly Record<string, unknown>[], port: 'REAL_LOCAL' | 'LOCAL_PROCESS_FAKE_DEPS'): Record<string, unknown> {
  const real = port === 'REAL_LOCAL';
  return {
    format: 'phantom-repro/local-execution-summary/v1', runStatus: 'COMPLETED', isolation: 'NONE_NOT_ISOLATED', network: 'NOT_REQUIRED_NOT_BLOCKED', outputCapture: 'UTF8_DECODED_TEXT',
    toctou: 'NOT_PROVEN', evidenceClass: 'synthetic', provenanceAssurance: 'claim', engagement: 'absent', verifierVerdict: 'UNVERIFIED', localComparisonIsVerdict: false,
    port, realExecution: real ? 'LOCAL_PROCESS_NOT_ISOLATED' : 'NOT_RUN',
    counts: { total: records.length, observed: records.length, observationFailed: 0 },
    trials: records.map((r) => ({ trialId: r.runId, cell: r.cell, scenarioId: r.scenarioId, trialNumber: r.trialNumber, status: 'OBSERVED', executedBy: real ? 'LOCAL_PROCESS' : 'FAKE_DEPS', outputCapture: 'UTF8_DECODED_TEXT', reasons: [] })),
    localComparison: {
      label: 'LOCAL_SYNTHETIC_EXECUTION | NOT ISOLATED | NOT REAL_OS VERIFIED | NOT MEASURED', notAVerifierVerdict: true, provenanceAssurance: 'claim', engagement: 'absent',
      scenarios: [
        { scenarioId: 'scenario-wrapper-only-candy', cells: {}, beforeR0P0: 'LOCAL_MATCH', afterR1P1: 'LOCAL_MATCH', referenceChanged: true, phantomChanged: true, changeSameInBoth: 'LOCAL_MATCH' },
        { scenarioId: 'scenario-plain-bag', cells: {}, beforeR0P0: 'LOCAL_MATCH', afterR1P1: 'LOCAL_MATCH', referenceChanged: false, phantomChanged: false, changeSameInBoth: 'LOCAL_MATCH' },
      ],
    },
  };
}
