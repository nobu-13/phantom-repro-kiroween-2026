// What this build of Phantom Studio can and cannot do (HD-0023 T4: the bundled case flow). These are fixed facts of the
// build under the PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY authorization, shown to the user as readiness indicators. They are not
// results and they never change at run time.
import type { BackendCapability } from '../shared/ipc.ts';

export const CAPABILITIES: readonly BackendCapability[] = Object.freeze([
  {
    id: 'synthetic_bundle_reader',
    state: 'AVAILABLE',
    reason: 'Opens a synthetic Evidence Bundle you choose and re-checks its SHA-256 and artifact digests.',
  },
  {
    id: 'verifier',
    state: 'AVAILABLE',
    reason: 'The Task A Verifier regenerates the report of every bundle it opens. Studio shows its verdict unchanged.',
  },
  {
    id: 'runner',
    state: 'NOT_INTEGRATED',
    reason: 'The Task B Runner is not connected to Studio. No trial can be executed from here.',
  },
  {
    id: 'candidate_generator',
    state: 'AVAILABLE',
    reason: 'Generates P0 and P1 = P0 + ChangeSet for the bundled synthetic case with the deterministic Phantom Engine and binds them to a Four-Cell Plan. It plans only: nothing runs (NOT_RUN, no verdict).',
  },
  {
    id: 'real_os',
    state: 'NOT_AUTHORIZED',
    reason: 'Real operating system execution is not authorized. Nothing here is REAL_OS verified.',
  },
  {
    id: 'measured_verification',
    state: 'DISABLED',
    reason: 'Measured verification is disabled in the Verifier policy. Only synthetic evidence is read.',
  },
  {
    id: 'sharing',
    state: 'NOT_AUTHORIZED',
    reason: 'Creating or uploading share packages is not authorized. Review stays local.',
  },
] as const);

// A packaged app does not carry the case data (HD-0023 T4: packaging is a later product task), so generation is
// unavailable there with its reason.
export const PACKAGED_GENERATOR: BackendCapability = Object.freeze({
  id: 'candidate_generator',
  state: 'DISABLED',
  reason: 'Not available in a packaged app: the bundled case data is not part of the package. Run Phantom Studio from the repository to generate.',
});

export function appCapabilities(isPackaged = false): readonly BackendCapability[] {
  return isPackaged ? Object.freeze(CAPABILITIES.map((c) => (c.id === 'candidate_generator' ? PACKAGED_GENERATOR : c))) : CAPABILITIES;
}
