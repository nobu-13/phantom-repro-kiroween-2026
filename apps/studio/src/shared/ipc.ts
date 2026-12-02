// Typed IPC contract between the Phantom Studio main process and the sandboxed renderer.
// This list is closed: the main process registers exactly these channels and the preload exposes exactly these
// functions. Every request payload is validated in the main process (trust boundary) before it is used.
// No channel accepts a file system path from the renderer; files are chosen in native dialogs only.
import type { BundleView } from './bundle-view.ts';
import type { CaseFlowResult } from './case-flow-view.ts';
import type { TargetDraft } from './draft.ts';
import type { StudioSettings } from './settings.ts';

export const IPC_CHANNELS = Object.freeze({
  appInfo: 'studio:app-info',
  bundleOpen: 'studio:bundle-open',
  bundleReverify: 'studio:bundle-reverify',
  bundleClose: 'studio:bundle-close',
  draftSave: 'studio:draft-save',
  draftOpen: 'studio:draft-open',
  settingsGet: 'studio:settings-get',
  settingsSet: 'studio:settings-set',
  settingsReset: 'studio:settings-reset',
  // HD-0023 T4: the bundled case flow (Case Intake -> Phantom Engine -> Four-Cell Plan). One argument: a bundled case id.
  caseFlowGenerate: 'studio:case-flow-generate',
} as const);

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
export const IPC_CHANNEL_LIST: readonly IpcChannel[] = Object.freeze(Object.values(IPC_CHANNELS));

// Capability of each backend part, as built into this client. These are facts about the build, not results.
export type CapabilityState = 'AVAILABLE' | 'NOT_INTEGRATED' | 'NOT_AUTHORIZED' | 'DISABLED';

export interface BackendCapability {
  readonly id: 'synthetic_bundle_reader' | 'verifier' | 'runner' | 'candidate_generator' | 'real_os' | 'measured_verification' | 'sharing';
  readonly state: CapabilityState;
  readonly reason: string;
}

export interface AppInfo {
  readonly appVersion: string;
  readonly electronVersion: string;
  readonly chromeVersion: string;
  readonly nodeVersion: string;
  readonly platform: string;
  readonly verifierId: string;
  readonly verifierVersion: string;
  readonly evidenceMode: 'SYNTHETIC_ONLY';
  readonly capabilities: readonly BackendCapability[];
}

// A bundle load either produces the Verifier's own result over the reloaded bundle, is refused by the reader
// (REJECTED: no verdict exists), or is cancelled by the user in the native dialog.
export type BundleResult =
  | { readonly kind: 'loaded'; readonly view: BundleView }
  | { readonly kind: 'rejected'; readonly code: string; readonly issues: readonly string[]; readonly directoryName: string }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'error'; readonly code: string };

export type DraftSaveResult =
  | { readonly kind: 'saved'; readonly fileName: string; readonly bytes: number }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'invalid'; readonly issues: readonly string[] }
  | { readonly kind: 'error'; readonly code: string };

export type DraftOpenResult =
  | { readonly kind: 'opened'; readonly fileName: string; readonly draft: TargetDraft }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'invalid'; readonly fileName: string; readonly issues: readonly string[] }
  | { readonly kind: 'error'; readonly code: string };

export type SettingsResult =
  | { readonly kind: 'ok'; readonly settings: StudioSettings; readonly persisted: boolean }
  | { readonly kind: 'invalid'; readonly issues: readonly string[] }
  | { readonly kind: 'error'; readonly code: string; readonly settings: StudioSettings };

// The only API the renderer can reach (window.phantomStudio). Every function maps to one channel above.
export interface StudioApi {
  readonly appInfo: () => Promise<AppInfo>;
  readonly openBundle: () => Promise<BundleResult>;
  readonly reverifyBundle: (sessionId: string) => Promise<BundleResult>;
  readonly closeBundle: (sessionId: string) => Promise<{ readonly closed: boolean }>;
  readonly saveDraft: (draft: TargetDraft) => Promise<DraftSaveResult>;
  readonly openDraft: () => Promise<DraftOpenResult>;
  readonly getSettings: () => Promise<SettingsResult>;
  readonly setSettings: (settings: StudioSettings) => Promise<SettingsResult>;
  readonly resetSettings: () => Promise<SettingsResult>;
  readonly generateCaseFlow: (caseId: string) => Promise<CaseFlowResult>;
}

export const STUDIO_API_KEYS = Object.freeze([
  'appInfo',
  'openBundle',
  'reverifyBundle',
  'closeBundle',
  'saveDraft',
  'openDraft',
  'getSettings',
  'setSettings',
  'resetSettings',
  'generateCaseFlow',
] as const satisfies readonly (keyof StudioApi)[]);

export const SESSION_ID_PATTERN = /^bundle-[0-9a-f]{32}$/;
