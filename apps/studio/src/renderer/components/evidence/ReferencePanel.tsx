// Left panel of Phantom Studio: the reference copy (R0/R1) and the target, as declared in the loaded bundle.
// Everything here is read from the bundle's ReproContract, ChangeSet and RuntimeProfile; nothing was observed.
import { originPresentationOf } from '../../../shared/bundle-view.ts';
import { isInternalReadFailure, type SessionState } from '../../../shared/status.ts';
import { rejectionText } from '../../../shared/reasons.ts';
import { EvidenceLabels } from '../ui/Badges.tsx';
import { EmptyState, ErrorState } from '../ui/Feedback.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Panel } from '../ui/Panel.tsx';

export function ReferencePanel({ session, onOpen, canOpen }: { readonly session: SessionState; readonly onOpen: () => void; readonly canOpen: boolean }) {
  const current = session.phase === 'loading' ? session.previous : session;
  return (
    <Panel title="Reference (Target)" icon="target" className="studio__reference" id="reference-panel" scroll>
      {current.phase === 'loaded' ? (
        <div className="reference">
          <p className="reference__kicker">ReproCase</p>
          <p className="reference__case">
            <span className="reference__case-id">{current.view.caseId}</span>
            <span className="reference__case-note"> (synthetic)</span>
          </p>
          <EvidenceLabels synthetic={current.view.labels.synthetic} realOs={current.view.labels.realOs} />
          <ul className="reference__facts">
            <li>
              <span className="reference__fact-label">
                <Icon name="scroll" size={16} /> Scenarios
              </span>
              <span className="reference__fact-value">
                {current.view.contract.scenarioIds.length} declared: {current.view.contract.scenarioIds.join(', ')}
              </span>
            </li>
            <li>
              <span className="reference__fact-label">
                <Icon name="flask" size={16} /> ChangeSet
              </span>
              <span className="reference__fact-value">
                <code>{current.view.changeSet.targetDependency}</code> {current.view.changeSet.beforeVersion} → {current.view.changeSet.afterVersion}
              </span>
            </li>
            <li>
              <span className="reference__fact-label">
                <Icon name="shield" size={16} /> Environment
              </span>
              <span className="reference__fact-value">
                {current.view.runtimeProfile.os} / {current.view.runtimeProfile.cpu}, {current.view.runtimeProfile.runtime}
                <span className="reference__fact-note">{originPresentationOf(current.view).runtimeNote} Isolation: {current.view.runtimeProfile.isolationDeclaration}.</span>
              </span>
            </li>
            <li>
              <span className="reference__fact-label">
                <Icon name="bat" size={16} /> Variant
              </span>
              <span className="reference__fact-value">{current.view.variant ?? 'none (baseline case)'}</span>
            </li>
          </ul>
        </div>
      ) : current.phase === 'rejected' ? (
        // WP-5 HD-B2 (WP5-CLOSURE-AMENDMENT-20261201): an internal read failure is ERROR, not a reader refusal.
        <ErrorState title={isInternalReadFailure(current.code) ? 'Bundle could not be read' : 'Bundle refused'} code={current.code}>
          <p>{rejectionText(current.code)}</p>
          <p>Folder: {current.directoryName}</p>
        </ErrorState>
      ) : current.phase === 'error' ? (
        <ErrorState title="Bundle unavailable" code={current.code}>
          <p>{rejectionText(current.code)}</p>
        </ErrorState>
      ) : (
        <EmptyState icon="target" title="No reference loaded" actions={canOpen ? <button type="button" className="link-button" onClick={onOpen}>Open a synthetic bundle…</button> : undefined}>
          <p>The reference copy and its target appear here after you open a synthetic Evidence Bundle.</p>
        </EmptyState>
      )}
    </Panel>
  );
}
