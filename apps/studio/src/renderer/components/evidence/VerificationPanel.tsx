// Right panel of Phantom Studio: the Verifier's result for the loaded bundle, axis by axis, with the state character
// (WP-5 HD-3). At most one character is shown: the PASS artwork only for a synthetic Verifier PASS; the FAIL,
// UNVERIFIED, REJECTED and NOT RUN characters for exactly those states; none while verifying (an empty frame of the same
// size) and none for ERROR or UNKNOWN (a seal with the status text). The status name, the labels, the Evidence origin and
// the reason or reader codes are always written out next to it.
import { originPresentationOf } from '../../../shared/bundle-view.ts';
import { reasonText, rejectionText } from '../../../shared/reasons.ts';
import { displayStatusOf, errorText, mayShowPassArtwork, presentationOf, verificationArtworkOf, type SessionState } from '../../../shared/status.ts';
import { VerdictSeal, VerificationPassCharacter, VerificationStateCharacter } from '../characters/Characters.tsx';
import { StatusBadge, VerdictChip } from '../ui/Badges.tsx';
import { Spinner } from '../ui/Feedback.tsx';
import { Panel } from '../ui/Panel.tsx';

const AXIS_NAMES: Readonly<Record<string, string>> = {
  A1: 'Before change (R0 ↔ P0)',
  A2: 'After change (R1 ↔ P1)',
  A3: 'Change delta preserved',
  A4: 'Controls and target engagement',
};

export function VerificationPanel({ session, animate }: { readonly session: SessionState; readonly animate: boolean }) {
  const status = displayStatusOf(session);
  const loading = session.phase === 'loading';
  const current = session.phase === 'loading' ? session.previous : session;
  const p = presentationOf(status);
  const artwork = verificationArtworkOf(session);
  return (
    <Panel title="Verification" icon="shield" className={`studio__verification verification--${status.toLowerCase()}`} id="verification-panel" scroll>
      <div className="verification">
        <div className="verification__art">
          {loading ? (
            <div className="verification__art-placeholder" aria-hidden="true" />
          ) : mayShowPassArtwork(session) ? <VerificationPassCharacter status={status} animate={animate} /> : artwork !== null && artwork !== 'pass' ? (
            <VerificationStateCharacter artwork={artwork} animate={animate} />
          ) : (
            <VerdictSeal status={status} />
          )}
        </div>
        <div className="verification__summary" aria-live="polite">
          {loading ? <Spinner label="Verifier is re-checking the bundle…" /> : null}
          <StatusBadge status={status} size="lg" />
          <p className="verification__text">{p.summary}</p>
          {current.phase === 'loaded' ? <p className="verification__labels">{`${current.view.labels.synthetic} · ${current.view.labels.realOs}`}</p> : null}
          {current.phase === 'loaded' ? <p className="verification__origin">Evidence origin: {originPresentationOf(current.view).title}</p> : null}
          {current.phase === 'rejected' || current.phase === 'error' ? (
            <p className="verification__code">
              {status === 'ERROR' ? 'Code' : 'Reader code'}: <code>{current.code}</code> — {status === 'ERROR' ? errorText(current.code) : rejectionText(current.code)}
            </p>
          ) : null}
        </div>
        {current.phase === 'loaded' ? (
          <ul className="axis-list" aria-label="Verifier axes">
            {current.view.axes.map((axis) => (
              <li key={axis.axis} className="axis-list__item">
                <span className="axis-list__name">
                  <strong>{axis.axis}</strong> {AXIS_NAMES[axis.axis] ?? ''}
                </span>
                <VerdictChip verdict={axis.verdict} />
                {axis.reasonCode ? (
                  // WP-5 Phase 2: the code (and its detail and stage) here; the explanation is its title and is written
                  // out in Evidence > Summary > Axes and reasons.
                  <span className="axis-list__reason" title={reasonText(axis.reasonCode)}>
                    <code>{axis.reasonCode}</code>
                    {axis.detail ? (
                      <>
                        {' '}
                        (<code>{axis.detail}</code>)
                      </>
                    ) : null}
                    {axis.stage ? <> at {axis.stage}</> : null}
                    <span className="visually-hidden"> — {reasonText(axis.reasonCode)}</span>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
}
