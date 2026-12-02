import { describe, expect, it, vi } from 'vitest';
import { buildStudioApi } from '../../src/preload/api.ts';
import { IPC_CHANNELS, STUDIO_API_KEYS } from '../../src/shared/ipc.ts';
import { DEFAULT_SETTINGS } from '../../src/shared/settings.ts';
import { emptyDraft } from '../../src/shared/draft.ts';

describe('preload API', () => {
  it('exposes exactly the declared functions, frozen', () => {
    const api = buildStudioApi(vi.fn(async () => undefined));
    expect(Object.keys(api).sort()).toEqual([...STUDIO_API_KEYS].sort());
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.values(api).every((f) => typeof f === 'function')).toBe(true);
  });
  it('maps each function to its fixed channel and forwards only declared arguments', async () => {
    const invoke = vi.fn(async (..._args: unknown[]) => undefined);
    const api = buildStudioApi(invoke);
    const sid = `bundle-${'0'.repeat(32)}`;
    const extra = (f: (...a: unknown[]) => unknown, ...a: unknown[]) => f(...a);
    await extra(api.appInfo as (...a: unknown[]) => unknown, '/etc/passwd');
    await extra(api.openBundle as (...a: unknown[]) => unknown, '/etc');
    await extra(api.reverifyBundle as (...a: unknown[]) => unknown, sid, 'extra');
    await api.closeBundle(sid);
    await api.saveDraft(emptyDraft());
    await api.openDraft();
    await api.getSettings();
    await api.setSettings(DEFAULT_SETTINGS);
    await api.resetSettings();
    await extra(api.generateCaseFlow as (...a: unknown[]) => unknown, 'candy-counter', '/etc/passwd');
    expect(invoke.mock.calls).toEqual([
      [IPC_CHANNELS.appInfo],
      [IPC_CHANNELS.bundleOpen],
      [IPC_CHANNELS.bundleReverify, sid],
      [IPC_CHANNELS.bundleClose, sid],
      [IPC_CHANNELS.draftSave, emptyDraft()],
      [IPC_CHANNELS.draftOpen],
      [IPC_CHANNELS.settingsGet],
      [IPC_CHANNELS.settingsSet, DEFAULT_SETTINGS],
      [IPC_CHANNELS.settingsReset],
      [IPC_CHANNELS.caseFlowGenerate, 'candy-counter'],
    ]);
  });
});
