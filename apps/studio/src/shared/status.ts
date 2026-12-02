// Display status of the Phantom Studio session. This is a presentation mapping only:
//   PASS / FAIL / UNVERIFIED  copied from the Verifier's overallVerdict of a synthetic bundle the main process reloaded
//   REJECTED                  the bundle reader refused the bundle (its code says why); no verdict exists
//   NOT_RUN                   no bundle is loaded, so the Verifier has not produced anything in this session
//   ERROR                     Studio could not complete the request (IPC failure, unknown session, or the reader's
//                             catch-all bundle_read_failed for an unexpected exception); no verdict exists (WP-5 HD-B2)
//   UNKNOWN                   a loaded view whose verdict or Evidence class is not one Studio trusts; not a verdict
// The mapping never derives a verdict from axes, comparisons or counts, never shows PASS for anything but a synthetic
// Verifier PASS, and never turns an internal error or an unknown verdict into a reader refusal (WP-5 HD-3). The reader and
// the Verifier are unchanged: the main process still reports bundle_read_failed as a refusal; only its display differs.
import { originPresentationOf, type BundleView, type OverallVerdict } from './bundle-view.ts';
import { rejectionText } from './reasons.ts';

export type DisplayStatus = 'PASS' | 'FAIL' | 'UNVERIFIED' | 'REJECTED' | 'NOT_RUN' | 'ERROR' | 'UNKNOWN';

export const DISPLAY_STATUSES: readonly DisplayStatus[] = Object.freeze(['PASS', 'FAIL', 'UNVERIFIED', 'REJECTED', 'NOT_RUN', 'ERROR', 'UNKNOWN']);

// Codes the main process returns as a refusal although they are not a reader refusal: bundle_read_failed is the reader
// adapter's catch-all for an unexpected exception. Shown as ERROR, never as REJECTED (WP-5 HD-B2).
export const INTERNAL_READ_FAILURE_CODES: readonly string[] = Object.freeze(['bundle_read_failed']);

const VERIFIER_VERDICTS: readonly OverallVerdict[] = Object.freeze(['PASS', 'FAIL', 'UNVERIFIED']);

export type SessionState =
  | { readonly phase: 'empty' }
  | { readonly phase: 'loading'; readonly previous: SessionState }
  | { readonly phase: 'loaded'; readonly view: BundleView }
  | { readonly phase: 'rejected'; readonly code: string; readonly issues: readonly string[]; readonly directoryName: string }
  | { readonly phase: 'error'; readonly code: string };

export interface StatusPresentation {
  readonly status: DisplayStatus;
  // Text label shown with every status: the status is never conveyed by colour alone.
  readonly label: string;
  readonly summary: string;
  readonly icon: 'check' | 'cross' | 'question' | 'block' | 'dash' | 'alert' | 'info';
  readonly tone: 'positive' | 'negative' | 'caution' | 'neutral';
}

const PRESENTATION: Readonly<Record<DisplayStatus, StatusPresentation>> = Object.freeze({
  PASS: {
    status: 'PASS',
    label: 'PASS',
    summary: 'The Verifier accepted this synthetic bundle against its ReproContract.',
    icon: 'check',
    tone: 'positive',
  },
  FAIL: {
    status: 'FAIL',
    label: 'FAIL',
    summary: 'The Verifier found a mismatch or a rejected candidate in this synthetic bundle.',
    icon: 'cross',
    tone: 'negative',
  },
  UNVERIFIED: {
    status: 'UNVERIFIED',
    label: 'UNVERIFIED',
    summary: 'The Verifier could not decide: evidence is missing or not trustworthy enough.',
    icon: 'question',
    tone: 'caution',
  },
  REJECTED: {
    status: 'REJECTED',
    label: 'REJECTED',
    summary: 'The bundle was refused before verification. No verdict exists for it.',
    icon: 'block',
    tone: 'negative',
  },
  NOT_RUN: {
    status: 'NOT_RUN',
    label: 'NOT RUN',
    summary: 'No bundle is loaded. Nothing has been verified in this session. This is not a Verifier verdict.',
    icon: 'dash',
    tone: 'neutral',
  },
  ERROR: {
    status: 'ERROR',
    label: 'ERROR',
    summary: 'Studio could not complete the request, so the bundle was not read. No verdict is shown. Open the bundle again.',
    icon: 'alert',
    tone: 'negative',
  },
  UNKNOWN: {
    status: 'UNKNOWN',
    label: 'UNKNOWN RESULT',
    summary: 'The result is not in a form Studio trusts, so it is not shown as a verdict. No verdict is shown.',
    icon: 'info',
    tone: 'caution',
  },
});

export function isVerifierVerdict(value: unknown): value is OverallVerdict {
  return typeof value === 'string' && (VERIFIER_VERDICTS as readonly string[]).includes(value);
}

export function displayStatusOf(session: SessionState): DisplayStatus {
  switch (session.phase) {
    case 'empty':
      return 'NOT_RUN';
    case 'loading':
      return displayStatusOf(session.previous);
    case 'rejected':
      return isInternalReadFailure(session.code) ? 'ERROR' : 'REJECTED';
    case 'error':
      return 'ERROR';
    case 'loaded':
      return isVerifierVerdict(session.view.overallVerdict) && session.view.evidenceClass === 'synthetic'
        ? session.view.overallVerdict
        : 'UNKNOWN';
  }
}

export function isInternalReadFailure(code: string): boolean {
  return INTERNAL_READ_FAILURE_CODES.includes(code);
}

// Text for an ERROR code. Never the reader's refusal wording: an internal error is not a refusal.
export function errorText(code: string): string {
  if (code === 'bundle_read_failed' || code === 'bundle_session_unknown') return rejectionText(code);
  if (code === 'ipc_failed') return 'The request to the main process failed.';
  return 'Studio could not complete the request.';
}

// WP-5 Phase 3: the state character shown on the right of Phantom Studio. Exactly one artwork per state, or none:
//   PASS -> pass, FAIL -> fail, UNVERIFIED -> unverified, REJECTED -> rejected, NOT_RUN -> not_run;
//   LOADING (verifying), ERROR and UNKNOWN -> null (no character; a seal with the status text instead).
// The character never explains the state on its own: the status name, the labels and the reason codes are text.
export type ArtworkKey = 'pass' | 'fail' | 'unverified' | 'rejected' | 'not_run';

export function verificationArtworkOf(session: SessionState): ArtworkKey | null {
  if (session.phase === 'loading') return null;
  switch (displayStatusOf(session)) {
    case 'PASS':
      return session.phase === 'loaded' ? 'pass' : null;
    case 'FAIL':
      return 'fail';
    case 'UNVERIFIED':
      return 'unverified';
    case 'REJECTED':
      return session.phase === 'rejected' ? 'rejected' : null;
    case 'NOT_RUN':
      return session.phase === 'empty' ? 'not_run' : null;
    case 'ERROR':
    case 'UNKNOWN':
      return null;
  }
}

export function presentationOf(status: DisplayStatus): StatusPresentation {
  return PRESENTATION[status];
}

// The approved PASS artwork (Verification.png) carries success language. It may be shown only for a bundle the
// Verifier itself reported as PASS, never while loading, and never for any other state.
export function mayShowPassArtwork(session: SessionState): boolean {
  return verificationArtworkOf(session) === 'pass';
}

// Labels that must accompany every loaded synthetic result.
export function requiredEvidenceLabels(view: BundleView): readonly string[] {
  return [view.labels.synthetic, view.labels.realOs];
}

export type StepState = 'done' | 'not_run' | 'pending' | 'blocked';

export interface WorkflowStep {
  readonly id: 'contract' | 'materialize' | 'execute' | 'observe' | 'verify';
  readonly label: string;
  readonly state: StepState;
  readonly note: string;
}

// The five workflow steps of the approved layout, with what actually happened for the loaded bundle. The first step is
// "Contract" (WP-5 HD-B1, formerly "Prepare"): it reads the ReproContract and ChangeSet from the bundle, and is not the
// Prepare screen.
// Materialize, Execute and Observe never run in Studio. Their note follows the bundle's verified Evidence origin (WP-1): a
// fixture bundle holds fixture values; a REAL_LOCAL bundle records a local run that Studio did not perform or observe.
export function workflowSteps(session: SessionState): readonly WorkflowStep[] {
  const loaded = session.phase === 'loaded' ? session.view : undefined;
  const rejected = session.phase === 'rejected' || session.phase === 'error';
  const unread = rejected && displayStatusOf(session) === 'ERROR';
  const notRunNote = loaded ? originPresentationOf(loaded).stepNote : 'Not run: Runner not integrated';
  return Object.freeze([
    {
      id: 'contract',
      label: 'Contract',
      state: loaded ? 'done' : rejected ? 'blocked' : 'pending',
      note: loaded ? 'ReproContract and ChangeSet read from the bundle' : unread ? 'Bundle not read' : rejected ? 'Bundle refused' : 'No bundle loaded',
    },
    { id: 'materialize', label: 'Materialize', state: 'not_run', note: notRunNote },
    { id: 'execute', label: 'Execute', state: 'not_run', note: notRunNote },
    { id: 'observe', label: 'Observe', state: 'not_run', note: notRunNote },
    {
      id: 'verify',
      label: 'Verify',
      state: loaded ? 'done' : rejected ? 'blocked' : 'pending',
      note: loaded ? `Verifier result: ${loaded.overallVerdict}` : unread ? 'No verdict: the bundle could not be read' : rejected ? 'No verdict: bundle refused' : 'Verifier not run',
    },
  ]);
}
