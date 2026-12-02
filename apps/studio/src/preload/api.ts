// Builds the renderer-facing API from an invoke function. Kept separate from preload.ts so it can be tested
// without Electron. Each function forwards only its own declared arguments to its own fixed channel; extra
// arguments passed by the page are dropped.
import { IPC_CHANNELS, type IpcChannel, type StudioApi } from '../shared/ipc.ts';
import type { TargetDraft } from '../shared/draft.ts';
import type { StudioSettings } from '../shared/settings.ts';

export type Invoke = (channel: IpcChannel, ...args: unknown[]) => Promise<unknown>;

export function buildStudioApi(invoke: Invoke): StudioApi {
  const call = <T>(channel: IpcChannel, ...args: unknown[]): Promise<T> => invoke(channel, ...args) as Promise<T>;
  return Object.freeze({
    appInfo: () => call(IPC_CHANNELS.appInfo),
    openBundle: () => call(IPC_CHANNELS.bundleOpen),
    reverifyBundle: (sessionId: string) => call(IPC_CHANNELS.bundleReverify, sessionId),
    closeBundle: (sessionId: string) => call(IPC_CHANNELS.bundleClose, sessionId),
    saveDraft: (draft: TargetDraft) => call(IPC_CHANNELS.draftSave, draft),
    openDraft: () => call(IPC_CHANNELS.draftOpen),
    getSettings: () => call(IPC_CHANNELS.settingsGet),
    setSettings: (settings: StudioSettings) => call(IPC_CHANNELS.settingsSet, settings),
    resetSettings: () => call(IPC_CHANNELS.settingsReset),
    generateCaseFlow: (caseId: string) => call(IPC_CHANNELS.caseFlowGenerate, caseId),
  } satisfies StudioApi);
}
