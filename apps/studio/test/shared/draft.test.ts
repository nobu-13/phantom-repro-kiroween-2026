import { describe, expect, it } from 'vitest';
import { DRAFT_STATUS, emptyDraft, readScopeIssue, serializeDraft, validateDraft, type TargetDraft } from '../../src/shared/draft.ts';

const valid = (): TargetDraft => ({
  ...emptyDraft('change_comparison'),
  title: 'Update candy-counter',
  target: { dependencyName: '@sweets/candy-counter', beforeVersion: '1.0.0', afterVersion: '1.1.0-rc.1' },
  readScope: ['src/', 'package.json'],
  scenarios: [
    { scenarioId: 'plain-bag', description: 'A normal bag.', trials: 3 },
    { scenarioId: 'wrapper-only', description: 'A wrapper-only candy.', trials: 20 },
  ],
  observables: [
    { observableId: 'obs-threw', observableType: 'presence', relation: 'EXACT', required: true },
    { observableId: 'obs-count', observableType: 'numeric', relation: 'NUMERIC_TOLERANCE', required: true },
    { observableId: 'obs-status', observableType: 'categorical', relation: 'ENUM_EQUIVALENCE', required: false },
  ],
});

const issuesOf = (d: unknown) => {
  const r = validateDraft(d);
  return r.ok ? [] : r.issues.map((i) => i.path);
};

describe('validateDraft', () => {
  it('accepts a complete draft and round-trips through JSON', () => {
    const d = valid();
    expect(validateDraft(d)).toEqual({ ok: true, draft: d });
    expect(validateDraft(JSON.parse(serializeDraft(d)))).toEqual({ ok: true, draft: d });
  });
  it('the empty draft is invalid until required fields are filled', () => {
    expect(issuesOf(emptyDraft())).toEqual(expect.arrayContaining(['$.title', '$.target.dependencyName', '$.target.beforeVersion', '$.target.afterVersion', '$.scenarios[0].description']));
  });
  it('a draft can never claim to be approved or be another format', () => {
    expect(issuesOf({ ...valid(), status: 'APPROVED' })).toContain('$.status');
    expect(issuesOf({ ...valid(), draftFormat: 'phantom-repro-contract/v1' })).toContain('$.draftFormat');
    expect(DRAFT_STATUS).toBe('DRAFT_UNVERIFIED');
  });
  it('refuses unknown fields at every level', () => {
    expect(issuesOf({ ...valid(), verdict: 'PASS' })).toContain('$.verdict');
    expect(issuesOf({ ...valid(), target: { ...valid().target, path: '/x' } })).toContain('$.target.path');
    expect(issuesOf({ ...valid(), scenarios: [{ ...valid().scenarios[0], command: 'rm -rf /' }] })).toContain('$.scenarios[0].command');
  });
  it('enforces trials from 3 to 20 as whole numbers', () => {
    for (const trials of [2, 21, 3.5, Number.NaN, '3', -1]) expect(issuesOf({ ...valid(), scenarios: [{ ...valid().scenarios[0], trials }] })).toContain('$.scenarios[0].trials');
  });
  it('enforces relation per observable type (verifier-core table)', () => {
    expect(issuesOf({ ...valid(), observables: [{ observableId: 'o', observableType: 'presence', relation: 'NUMERIC_TOLERANCE', required: true }] })).toContain('$.observables[0].relation');
    expect(issuesOf({ ...valid(), observables: [{ observableId: 'o', observableType: 'structural', relation: 'STRUCTURAL', required: true }] })).toEqual([]);
    expect(issuesOf({ ...valid(), observables: [{ observableId: 'o', observableType: 'magic', relation: 'EXACT', required: true }] })).toContain('$.observables[0].observableType');
  });
  it('refuses duplicate and malformed identifiers', () => {
    const s = valid().scenarios[0]!;
    expect(issuesOf({ ...valid(), scenarios: [s, s] })).toContain('$.scenarios[1].scenarioId');
    for (const id of ['Upper', '-start', 'has space', 'a'.repeat(65), '', 'x/y']) expect(issuesOf({ ...valid(), scenarios: [{ ...s, scenarioId: id }] })).toContain('$.scenarios[0].scenarioId');
  });
  it('requires different exact before/after versions and an npm-style name', () => {
    expect(issuesOf({ ...valid(), target: { ...valid().target, afterVersion: '1.0.0' } })).toContain('$.target.afterVersion');
    expect(issuesOf({ ...valid(), target: { ...valid().target, beforeVersion: '^1.0.0' } })).toContain('$.target.beforeVersion');
    expect(issuesOf({ ...valid(), target: { ...valid().target, dependencyName: '../evil' } })).toContain('$.target.dependencyName');
  });
  it('refuses control characters and over-long text', () => {
    expect(issuesOf({ ...valid(), title: 'bad\u0007bell' })).toContain('$.title');
    expect(issuesOf({ ...valid(), notes: 'x'.repeat(4001) })).toContain('$.notes');
    expect(issuesOf({ ...valid(), title: 'Line\nbreaks are fine in notes only' })).toEqual([]);
  });
  it('limits list sizes', () => {
    const s = valid().scenarios[0]!;
    expect(issuesOf({ ...valid(), scenarios: [] })).toContain('$.scenarios');
    expect(issuesOf({ ...valid(), scenarios: Array.from({ length: 17 }, (_, i) => ({ ...s, scenarioId: `s-${i}` })) })).toContain('$.scenarios');
    expect(issuesOf({ ...valid(), readScope: Array.from({ length: 33 }, (_, i) => `f${i}`) })).toContain('$.readScope');
  });
  it('rejects non-objects', () => {
    for (const v of [null, [], 'x', 1, undefined]) expect(validateDraft(v).ok).toBe(false);
  });
});

describe('readScopeIssue', () => {
  it('accepts relative paths inside the reference copy', () => {
    for (const p of ['src/', 'package.json', 'lib/a/b.js', '.github/workflows/ci.yml', 'docs/.envelope.md']) expect(readScopeIssue(p), p).toBeUndefined();
  });
  it('refuses host paths, traversal and credential folders', () => {
    for (const p of ['/etc/passwd', '~/notes', 'C:/Windows', 'a\\b', '../up', 'a/../../b', '.env', '.env.local', 'config/.ssh/id_rsa', '.aws/credentials', '.git/config', '', 'a\u0000b', 'x'.repeat(257)])
      expect(readScopeIssue(p), p).toBeDefined();
  });
});
