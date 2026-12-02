// Evidence > Share readiness (formerly the Share Review screen, WP-5): a local, read-only review of what a share
// package would have to contain and what is still missing. Sharing is not authorized in this build: no package is
// created, nothing is approved or uploaded, and the private verification result stays available (baseline F-03). The
// approval gate stays: approving is never possible here and approvals are never created automatically.
import type { BundleView } from '../../../shared/bundle-view.ts';
import { Button } from '../ui/Button.tsx';
import { Digest, formatBytes } from '../ui/Data.tsx';
import { Notice } from '../ui/Feedback.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Panel } from '../ui/Panel.tsx';
import { MissingEvidence } from './EvidenceViews.tsx';
import { NOT_AUTHORIZED } from '../../screens/unavailable.ts';

export const SHARE_PREREQUISITES: readonly { readonly id: string; readonly label: string; readonly state: 'absent' | 'not_run' }[] = [
  { id: 'share-manifest', label: 'ShareManifest (files, digests, dependencies, constraints)', state: 'absent' },
  { id: 'disclosure', label: 'Disclosure inspection (secrets, forbidden structures, archives and logs)', state: 'not_run' },
  { id: 'license', label: 'License and third-party rights review', state: 'not_run' },
  { id: 'approval', label: 'Explicit human approval bound to the manifest digest', state: 'absent' },
  { id: 'replay', label: 'Replay in a clean environment by a different user', state: 'not_run' },
];

export function ShareReadiness({ view }: { readonly view: BundleView }) {
  return (
    <div className="evidence-stack">
      <Notice tone="info" title="Local verification stays available">
        Not being able to share does not hide or discard the private verification result. Verification and share approval are separate decisions. Share status:
        not inspected. Nothing leaves this machine.
      </Notice>
      <div className="share-grid">
        <Panel title="Files that would be considered" icon="file" headingLevel={2} framed={false}>
          <ul className="share-files">
            {view.files.map((f) => (
              <li key={f.name}>
                <Icon name="file" size={18} />
                <code>{f.name}</code>
                <span className="muted">{formatBytes(f.bytes)}</span>
                <Digest value={`sha256:${f.sha256}`} />
              </li>
            ))}
          </ul>
          <p className="muted">
            A synthetic bundle is a private comparison record (independence <code>{view.independence}</code>). It is not a third-party proof.
          </p>
        </Panel>
        <Panel title="Evidence completeness" icon="evidence" headingLevel={2} framed={false}>
          <MissingEvidence view={view} />
        </Panel>
        <Panel title="Sharing prerequisites" icon="shield" headingLevel={2} framed={false}>
          <ul className="check-list" aria-label="Sharing prerequisites">
            {SHARE_PREREQUISITES.map((p) => (
              <li key={p.id} className="check-list__item">
                <Icon name={p.state === 'absent' ? 'cross' : 'dash'} size={16} label={p.state === 'absent' ? 'absent' : 'not run'} />
                <span>
                  {p.label}: <strong>{p.state === 'absent' ? 'absent' : 'not run'}</strong>
                </span>
              </li>
            ))}
          </ul>
          <div className="share-actions">
            <Button icon="share" disabledReason={NOT_AUTHORIZED.sharing}>
              Create share package
            </Button>
            <Button icon="scroll" disabledReason={NOT_AUTHORIZED.publicSummary}>
              Generate public summary
            </Button>
            <Button icon="check" disabledReason="Not available: there is nothing inspected to approve, and approvals are never created automatically.">
              Approve sharing
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
