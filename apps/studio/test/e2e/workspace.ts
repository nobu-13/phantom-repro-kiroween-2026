// GUI-acceptance workspace contents (used by prepare-workspace.ts and by the Vitest fixture check).
// In process only: no child process, no network, no Electron. Bundles are made with the existing synthetic CLI
// (hand-written fixture data, SYNTHETIC / NOT REAL_OS VERIFIED). Writes only inside `root`, which must be empty.
import fs from 'node:fs';
import path from 'node:path';
import { main as cli } from '../../../../packages/synthetic-cli/src/cli.ts';

export const WORKSPACE_MARKER = '.phantom-studio-e2e-workspace';
export const USER_DATA_MARKER = '.phantom-studio-e2e-user-data';
export const USER_DATA_GROUPS = ['shell', 'bundles', 'drafts', 'settings'] as const;

export function buildWorkspace(root: string): void {
  if (fs.readdirSync(root).length !== 0) throw new Error('workspace root must be empty');
  const dir = (...p: string[]) => {
    const d = path.join(root, ...p);
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    return d;
  };
  const quiet = { out: () => undefined, err: () => undefined };

  const bundles = dir('bundles');
  const expected: Record<string, number> = { baseline: 0, 'mocked-phantom': 1, 'claimed-observations': 2 };
  for (const [name, code] of Object.entries(expected)) {
    const args = ['run', '--case', 'candy-counter', '--out', path.join(bundles, name), ...(name === 'baseline' ? [] : ['--variant', name])];
    const exit = cli(args, quiet);
    if (exit !== code) throw new Error(`synthetic CLI exit ${exit} for ${name} (expected ${code})`);
  }
  // A copy of the baseline whose report has one extra byte: the reader must refuse it (SHA-256 mismatch).
  fs.cpSync(path.join(bundles, 'baseline'), path.join(bundles, 'tampered-sha'), { recursive: true });
  fs.appendFileSync(path.join(bundles, 'tampered-sha', 'verification-report.json'), ' ');
  // A folder that is not a bundle at all.
  fs.writeFileSync(path.join(dir('bundles', 'not-a-bundle'), 'readme.txt'), 'not a bundle\n');

  const drafts = dir('drafts');
  const validDraft = {
    draftFormat: 'phantom-repro-target-draft/v1',
    status: 'DRAFT_UNVERIFIED',
    entry: 'change_comparison',
    usage: 'local_only',
    title: 'E2E imported draft',
    target: { dependencyName: 'candy-counter', beforeVersion: '1.0.0', afterVersion: '1.1.0' },
    readScope: ['src/'],
    scenarios: [{ scenarioId: 'wrapper-only', description: 'A bag with a wrapper-only candy.', trials: 3 }],
    observables: [{ observableId: 'obs-threw', observableType: 'presence', relation: 'EXACT', required: true }],
    notes: '',
  };
  fs.writeFileSync(path.join(drafts, 'valid.phantom-draft.json'), `${JSON.stringify(validDraft, null, 2)}\n`);
  fs.writeFileSync(path.join(drafts, 'malformed.json'), '{ "draftFormat": ');
  fs.writeFileSync(path.join(drafts, 'invalid-schema.json'), `${JSON.stringify({ ...validDraft, status: 'APPROVED', readScope: ['../secrets'] })}\n`);

  // One isolated Electron user-data directory per test group (see fixtures.ts). The parent has no marker, so it
  // can never be used as user data itself.
  for (const group of USER_DATA_GROUPS) fs.writeFileSync(path.join(dir('user-data', group), USER_DATA_MARKER), '');
  dir('saved');
  dir('screenshots');
  dir('playwright-output');
  fs.writeFileSync(path.join(root, WORKSPACE_MARKER), '');
}
