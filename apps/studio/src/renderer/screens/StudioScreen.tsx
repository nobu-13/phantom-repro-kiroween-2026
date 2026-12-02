// Phantom Studio: the approved layout as real components. Reference copy on the left, the phantom in the centre
// with the workflow steps, the Verifier's judgement on the right and Evidence at the bottom.
import { useState } from 'react';
import { displayStatusOf, workflowSteps } from '../../shared/status.ts';
import { moodOf, PhantomCharacter } from '../components/characters/Characters.tsx';
import { EvidencePanel } from '../components/evidence/EvidencePanel.tsx';
import { ReferencePanel } from '../components/evidence/ReferencePanel.tsx';
import { VerificationPanel } from '../components/evidence/VerificationPanel.tsx';
import { WorkflowStepper } from '../components/evidence/WorkflowStepper.tsx';
import { Button } from '../components/ui/Button.tsx';
import { UnavailableDisclosure } from '../components/settings/CapabilityList.tsx';
import { ConfirmDialog } from '../components/ui/Modal.tsx';
import { useActions } from '../state/actions.ts';
import { useMotion } from '../state/motion.ts';
import { useStore } from '../state/store.tsx';
import { NOT_INTEGRATED } from './unavailable.ts';
import { ScreenHeader } from './ScreenHeader.tsx';

const RUNNER_UNAVAILABLE = [
  { label: 'Run the four cells', reason: NOT_INTEGRATED.runner },
  { label: 'Re-run R0 / R1 / P0 / P1 trials', reason: NOT_INTEGRATED.rerunTrials },
] as const;

export function StudioScreen() {
  const { state, dispatch, api } = useStore();
  const actions = useActions();
  const { motion, ambient } = useMotion(state.settings);
  const [confirmClose, setConfirmClose] = useState(false);
  const session = state.session;
  const status = displayStatusOf(session);
  const loading = session.phase === 'loading';
  const loaded = session.phase === 'loaded' ? session.view : null;
  const backendMissing = api === null ? 'Backend unavailable in this window.' : undefined;

  return (
    <div className="screen screen--studio">
      <ScreenHeader title="Phantom Studio" subtitle="Open a synthetic bundle: the Verifier’s result, its reasons and the phantom. Synthetic bundles only." display />
      <div className="studio__actions" role="group" aria-label="Studio actions">
        <Button variant="primary" icon="folder" onClick={() => void actions.openBundle()} busy={loading} disabledReason={backendMissing}>
          Open synthetic bundle
        </Button>
        <Button icon="refresh" onClick={() => void actions.reverify()} disabledReason={loaded === null ? 'Open a bundle first.' : backendMissing} reasonMode="compact" busy={loading}>
          Re-verify from disk
        </Button>
        <Button variant="ghost" icon="close" onClick={() => setConfirmClose(true)} disabledReason={loaded === null ? 'No bundle is open.' : undefined} reasonMode="compact">
          Close bundle
        </Button>
        {/* WP-5 Phase 2: Generate and Compare are on Prepare, share readiness on Evidence. The Runner operations are one
            disclosure with their reasons; there is no button that could look runnable. */}
        <UnavailableDisclosure label="Runner operations unavailable in this build" items={RUNNER_UNAVAILABLE} />
      </div>
      <div className="studio__grid">
        <ReferencePanel session={session} onOpen={() => void actions.openBundle()} canOpen={api !== null} />
        <div className="studio__center" role="group" aria-label="Phantom and workflow">
          <PhantomCharacter mood={moodOf(status, loading)} animate={ambient || (motion && loading)} candidateId={loaded?.candidateId ?? null} />
          <WorkflowStepper steps={workflowSteps(session)} />
        </div>
        <VerificationPanel session={session} animate={motion} />
        <EvidencePanel session={session} onOpenEvidence={() => dispatch({ type: 'navigate', route: 'evidence' })} />
      </div>
      {confirmClose ? (
        <ConfirmDialog
          title="Close this bundle?"
          message={<p>Studio forgets the open bundle. The files on disk are not changed or deleted. You can open it again at any time.</p>}
          confirmLabel="Close bundle"
          onCancel={() => setConfirmClose(false)}
          onConfirm={() => {
            setConfirmClose(false);
            void actions.closeBundle();
          }}
        />
      ) : null}
    </div>
  );
}
