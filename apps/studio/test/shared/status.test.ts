// Status mapping: PASS/FAIL/UNVERIFIED come only from the Verifier's overallVerdict; REJECTED and NOT_RUN mean
// no verdict exists. The PASS artwork gate and the workflow steps never claim work that did not happen.
import { describe, expect, it } from 'vitest';
import type { BundleView } from '../../src/shared/bundle-view.ts';
import { DISPLAY_STATUSES, displayStatusOf, errorText, isVerifierVerdict, mayShowPassArtwork, presentationOf, requiredEvidenceLabels, verificationArtworkOf, workflowSteps, type SessionState } from '../../src/shared/status.ts';
import { makeView } from '../support/view.ts';

const loaded = (overallVerdict: string, extra: Partial<BundleView> = {}): SessionState => ({ phase: 'loaded', view: makeView({ overallVerdict: overallVerdict as BundleView['overallVerdict'], ...extra }) });

describe('displayStatusOf', () => {
  it('copies the three Verifier verdicts', () => {
    expect(displayStatusOf(loaded('PASS'))).toBe('PASS');
    expect(displayStatusOf(loaded('FAIL'))).toBe('FAIL');
    expect(displayStatusOf(loaded('UNVERIFIED'))).toBe('UNVERIFIED');
  });
  // WP-5 HD-3 / HD-B2: REJECTED only for a reader refusal (an unknown refusal code included, U-3); internal errors are
  // ERROR; an untrusted loaded view is UNKNOWN. None of them is a verdict, and none is ever PASS.
  it('NOT_RUN without a bundle; REJECTED for reader refusals; ERROR for internal errors', () => {
    expect(displayStatusOf({ phase: 'empty' })).toBe('NOT_RUN');
    expect(displayStatusOf({ phase: 'rejected', code: 'bundle_file_sha256_mismatch', issues: [], directoryName: 'b' })).toBe('REJECTED');
    expect(displayStatusOf({ phase: 'rejected', code: 'bundle_artifact_invalid:contract', issues: [], directoryName: 'b' })).toBe('REJECTED');
    expect(displayStatusOf({ phase: 'rejected', code: 'some_future_reader_code', issues: [], directoryName: 'b' })).toBe('REJECTED');
    expect(displayStatusOf({ phase: 'rejected', code: 'bundle_read_failed', issues: [], directoryName: 'b' })).toBe('ERROR');
    for (const code of ['ipc_failed', 'bundle_session_unknown', 'x']) expect(displayStatusOf({ phase: 'error', code })).toBe('ERROR');
  });
  it('never shows PASS for an unknown or lower-case verdict, or for non-synthetic evidence: UNKNOWN', () => {
    for (const v of ['pass', 'Pass', 'OK', 'SUCCESS', 'NOT_APPLICABLE', '', 'PASS ', 'REJECTED']) expect(displayStatusOf(loaded(v))).toBe('UNKNOWN');
    expect(displayStatusOf(loaded('PASS', { evidenceClass: 'measured' as 'synthetic' }))).toBe('UNKNOWN');
  });
  it('error texts never use the reader refusal wording', () => {
    for (const code of ['ipc_failed', 'bundle_session_unknown', 'bundle_read_failed', 'x']) expect(errorText(code)).not.toMatch(/refused/);
  });
  it('keeps the previous status while loading', () => {
    expect(displayStatusOf({ phase: 'loading', previous: loaded('FAIL') })).toBe('FAIL');
    expect(displayStatusOf({ phase: 'loading', previous: { phase: 'empty' } })).toBe('NOT_RUN');
  });
  it('isVerifierVerdict accepts only the three overall verdicts', () => {
    expect(['PASS', 'FAIL', 'UNVERIFIED'].every(isVerifierVerdict)).toBe(true);
    for (const v of ['REJECTED', 'NOT_RUN', 'NOT_APPLICABLE', null, undefined, 1, {}]) expect(isVerifierVerdict(v)).toBe(false);
  });
});

describe('presentation', () => {
  it('every status has a text label and an icon, and tones differ from each other only as a third cue', () => {
    const labels = new Set<string>();
    const icons = new Set<string>();
    for (const s of DISPLAY_STATUSES) {
      const p = presentationOf(s);
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.summary.length).toBeGreaterThan(20);
      labels.add(p.label);
      icons.add(p.icon);
    }
    expect(labels.size).toBe(DISPLAY_STATUSES.length);
    expect(icons.size).toBe(DISPLAY_STATUSES.length);
  });
  it('REJECTED, NOT_RUN, ERROR and UNKNOWN summaries say that no verdict exists; none of them has the positive tone', () => {
    expect(presentationOf('REJECTED').summary).toMatch(/No verdict/);
    expect(presentationOf('NOT_RUN').summary).toMatch(/Nothing has been verified.*not a Verifier verdict/);
    expect(presentationOf('ERROR').summary).toMatch(/No verdict is shown/);
    expect(presentationOf('UNKNOWN').summary).toMatch(/not shown as a verdict/);
    for (const s of ['REJECTED', 'NOT_RUN', 'ERROR', 'UNKNOWN'] as const) expect(presentationOf(s).tone).not.toBe('positive');
    expect(DISPLAY_STATUSES).toEqual(['PASS', 'FAIL', 'UNVERIFIED', 'REJECTED', 'NOT_RUN', 'ERROR', 'UNKNOWN']);
  });
});

describe('PASS artwork gate', () => {
  it('only a loaded Verifier PASS shows the artwork', () => {
    expect(mayShowPassArtwork(loaded('PASS'))).toBe(true);
    for (const s of [loaded('FAIL'), loaded('UNVERIFIED'), loaded('pass'), { phase: 'empty' } as const, { phase: 'error', code: 'x' } as const, { phase: 'rejected', code: 'x', issues: [], directoryName: 'd' } as const])
      expect(mayShowPassArtwork(s)).toBe(false);
  });
  it('not while re-verifying a PASS bundle', () => {
    expect(mayShowPassArtwork({ phase: 'loading', previous: loaded('PASS') })).toBe(false);
  });
});

// WP-5 HD-3: one artwork per state, or none; exhaustive over the session phases and the verdict / class / code inputs.
describe('state character selection', () => {
  const rejected = (code: string): SessionState => ({ phase: 'rejected', code, issues: [], directoryName: 'd' });
  const cases: [string, SessionState, ReturnType<typeof verificationArtworkOf>][] = [
    ['empty', { phase: 'empty' }, 'not_run'],
    ['PASS', loaded('PASS'), 'pass'],
    ['FAIL', loaded('FAIL'), 'fail'],
    ['UNVERIFIED', loaded('UNVERIFIED'), 'unverified'],
    ['reader refusal', rejected('bundle_file_sha256_mismatch'), 'rejected'],
    ['unknown reader code', rejected('some_future_reader_code'), 'rejected'],
    ['bundle_read_failed', rejected('bundle_read_failed'), null],
    ['ipc error', { phase: 'error', code: 'ipc_failed' }, null],
    ['unknown session', { phase: 'error', code: 'bundle_session_unknown' }, null],
    ['unknown verdict', loaded('pass'), null],
    ['non-synthetic PASS', loaded('PASS', { evidenceClass: 'measured' as 'synthetic' }), null],
    ['non-synthetic FAIL', loaded('FAIL', { evidenceClass: 'measured' as 'synthetic' }), null],
  ];
  for (const [name, session, expected] of cases)
    it(`${name} -> ${String(expected)}`, () => {
      expect(verificationArtworkOf(session)).toBe(expected);
      expect(mayShowPassArtwork(session)).toBe(expected === 'pass');
      // While verifying, no character at all, whatever the previous state.
      expect(verificationArtworkOf({ phase: 'loading', previous: session })).toBeNull();
    });
  it('the selected artwork always names the displayed status', () => {
    const byKey = { pass: 'PASS', fail: 'FAIL', unverified: 'UNVERIFIED', rejected: 'REJECTED', not_run: 'NOT_RUN' } as const;
    for (const [, session, expected] of cases) if (expected !== null) expect(displayStatusOf(session)).toBe(byKey[expected]);
  });
  it('labels always accompany a loaded result', () => {
    expect(requiredEvidenceLabels(makeView())).toEqual(['SYNTHETIC', 'NOT REAL_OS VERIFIED']);
  });
});

describe('workflow steps', () => {
  const states: SessionState[] = [{ phase: 'empty' }, loaded('PASS'), loaded('FAIL'), { phase: 'rejected', code: 'c', issues: [], directoryName: 'd' }, { phase: 'loading', previous: loaded('PASS') }];
  it('materialize, execute and observe are never done', () => {
    for (const s of states) {
      const steps = workflowSteps(s);
      expect(steps.map((x) => x.id)).toEqual(['contract', 'materialize', 'execute', 'observe', 'verify']);
      // WP-5 HD-B1: the first step is "Contract" (reading the ReproContract), not the Prepare screen.
      expect(steps.map((x) => x.label)).toEqual(['Contract', 'Materialize', 'Execute', 'Observe', 'Verify']);
      for (const id of ['materialize', 'execute', 'observe']) expect(steps.find((x) => x.id === id)?.state).toBe('not_run');
    }
  });
  it('verify is done only for a loaded bundle and names the Verifier verdict', () => {
    expect(workflowSteps(loaded('FAIL')).find((s) => s.id === 'verify')).toMatchObject({ state: 'done', note: 'Verifier result: FAIL' });
    expect(workflowSteps({ phase: 'empty' }).find((s) => s.id === 'verify')?.state).toBe('pending');
    expect(workflowSteps({ phase: 'rejected', code: 'c', issues: [], directoryName: 'd' }).find((s) => s.id === 'verify')).toMatchObject({ state: 'blocked', note: 'No verdict: bundle refused' });
    expect(workflowSteps({ phase: 'rejected', code: 'bundle_read_failed', issues: [], directoryName: 'd' }).find((s) => s.id === 'verify')).toMatchObject({ state: 'blocked', note: 'No verdict: the bundle could not be read' });
    expect(workflowSteps({ phase: 'loading', previous: loaded('PASS') }).find((s) => s.id === 'verify')?.state).toBe('pending');
  });
});

// Product Completion WP-1: the not-run note of Materialize / Execute / Observe follows the verified Evidence origin; the
// states never change (Studio runs nothing).
describe('WP-1 workflow step notes by Evidence origin', () => {
  const withOrigin = (origin: 'FIXTURE' | 'REAL_LOCAL' | 'LOCAL_PROCESS_FAKE_DEPS' | 'LOCAL_SYNTHETIC_FAKE' | undefined): SessionState => ({
    phase: 'loaded',
    view: makeView(origin === undefined ? {} : { evidenceOrigin: { origin, local: null } }),
  });
  it('notes per origin; materialize, execute and observe stay not_run', () => {
    const notes: [Parameters<typeof withOrigin>[0], string][] = [
      ['FIXTURE', 'Not run: synthetic fixture values, no process ran'],
      ['REAL_LOCAL', 'Not run in Studio: the bundle records a local run (claim level, not independently verified)'],
      ['LOCAL_PROCESS_FAKE_DEPS', 'Not run: fake dependencies, nothing was placed or started'],
      ['LOCAL_SYNTHETIC_FAKE', 'Not run: in-memory FAKE port, no process ran'],
      [undefined, 'Not run in Studio: Evidence origin not recognised'],
    ];
    for (const [origin, note] of notes)
      for (const id of ['materialize', 'execute', 'observe']) expect(workflowSteps(withOrigin(origin)).find((s) => s.id === id)).toMatchObject({ state: 'not_run', note });
  });
});
