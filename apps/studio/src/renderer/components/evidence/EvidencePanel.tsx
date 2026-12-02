// Bottom Evidence panel of Phantom Studio (WP-5 Phase 2): a summary, not a second Evidence screen. The header line keeps
// the Verifier verdict, Recorded and Executed (or the recorded local run) so they stay above the fold; the body names the
// verified Evidence origin and every reason code the Verifier reported, and links to the Evidence screen, which holds
// every detail (files, observations, trace note, digests, RunRecords, integrity, limitations, share readiness).
import { originPresentationOf } from '../../../shared/bundle-view.ts';
import { rejectionText } from '../../../shared/reasons.ts';
import { displayStatusOf, errorText, type SessionState } from '../../../shared/status.ts';
import { VerdictChip } from '../ui/Badges.tsx';
import { Button } from '../ui/Button.tsx';
import { EmptyState, ErrorState } from '../ui/Feedback.tsx';
import { Panel } from '../ui/Panel.tsx';
import { EvidenceSummary } from './EvidenceViews.tsx';

export function EvidencePanel({ session, onOpenEvidence }: { readonly session: SessionState; readonly onOpenEvidence: () => void }) {
  const current = session.phase === 'loading' ? session.previous : session;
  const view = current.phase === 'loaded' ? current.view : null;
  const reasons = view === null ? [] : view.axes.filter((a) => a.reasonCode !== null);
  return (
    <Panel
      title="Evidence"
      icon="evidence"
      className="studio__evidence"
      id="evidence-panel"
      actions={view ? <EvidenceSummary view={view} verifying={session.phase === 'loading'} /> : undefined}
    >
      {view ? (
        <div className="evidence-brief">
          <dl className="evidence-brief__facts">
            <div className="evidence-brief__fact">
              <dt>Origin</dt>
              <dd>{originPresentationOf(view).title}</dd>
            </div>
            <div className="evidence-brief__fact">
              <dt>Reason codes</dt>
              <dd>
                {reasons.length === 0 ? (
                  'none reported by the Verifier'
                ) : (
                  <ul className="evidence-brief__reasons" aria-label="Reason codes reported by the Verifier">
                    {reasons.map((a) => (
                      <li key={a.axis}>
                        <strong>{a.axis}</strong> <VerdictChip verdict={a.verdict} /> <code>{a.reasonCode}</code>
                        {a.detail ? (
                          <>
                            {' '}
                            (<code>{a.detail}</code>)
                          </>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          </dl>
          <Button icon="evidence" onClick={onOpenEvidence}>
            Open full Evidence view
          </Button>
        </div>
      ) : (current.phase === 'rejected' || current.phase === 'error') && displayStatusOf(current) === 'ERROR' ? (
        <ErrorState title="No Evidence: the bundle could not be read" code={current.code}>
          <p>{errorText(current.code)}</p>
        </ErrorState>
      ) : current.phase === 'rejected' || current.phase === 'error' ? (
        <ErrorState title="No Evidence: the bundle was refused" code={current.code}>
          <p>{rejectionText(current.code)}</p>
        </ErrorState>
      ) : (
        <EmptyState icon="evidence" title="No Evidence yet">
          <p>The verdict, the Evidence origin, the recorded trials and the reason codes appear here once a synthetic bundle is open.</p>
        </EmptyState>
      )}
    </Panel>
  );
}
