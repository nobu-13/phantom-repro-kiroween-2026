// IPC trust boundary: sender checks, argument validation, closed channel set, dialog-only file access.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandlers, IpcRejectedError, suggestedDraftName, type HandlerDeps, type IpcSender } from '../../src/main/ipc-handlers.ts';
import { SettingsStore } from '../../src/main/settings-store.ts';
import { CAPABILITIES, appCapabilities } from '../../src/main/capabilities.ts';
import { emptyDraft, serializeDraft, type TargetDraft } from '../../src/shared/draft.ts';
import { IPC_CHANNEL_LIST, IPC_CHANNELS, type AppInfo, type BundleResult, type IpcChannel } from '../../src/shared/ipc.ts';
import { DEFAULT_SETTINGS } from '../../src/shared/settings.ts';
import { cleanupTempDirs, makeBundle, tempDir } from '../support/bundles.ts';

afterEach(cleanupTempDirs);

const TRUSTED: IpcSender = { senderUrl: 'app://studio/index.html', isMainFrame: true };
const INFO: AppInfo = {
  appVersion: '0.1.0',
  electronVersion: '45.2.3',
  chromeVersion: 'x',
  nodeVersion: 'x',
  platform: 'darwin/arm64',
  verifierId: 'phantom-repro-verifier-core',
  verifierVersion: '0.5.0',
  evidenceMode: 'SYNTHETIC_ONLY',
  capabilities: CAPABILITIES,
};

function validDraft(): TargetDraft {
  return {
    ...emptyDraft(),
    title: 'Candy counter crash',
    target: { dependencyName: 'candy-counter', beforeVersion: '1.0.0', afterVersion: '1.1.0' },
    scenarios: [{ scenarioId: 'scenario-wrapper-only', description: 'A bag with a wrapper-only candy.', trials: 3 }],
  };
}

function setup(overrides: Partial<HandlerDeps> = {}) {
  const dir = tempDir();
  let n = 0;
  const deps: HandlerDeps = {
    appInfo: () => INFO,
    chooseBundleDirectory: vi.fn(async () => undefined),
    chooseDraftSavePath: vi.fn(async () => undefined),
    chooseDraftOpenPath: vi.fn(async () => undefined),
    settings: new SettingsStore(path.join(dir, 'userData')),
    isTrustedSender: (s) => s.isMainFrame && s.senderUrl.startsWith('app://studio/'),
    now: () => new Date('2026-11-07T00:00:00Z'),
    newSessionId: () => `bundle-${String(++n).padStart(32, '0')}`,
    caseFlow: vi.fn(() => ({ kind: 'unavailable' as const, code: 'case_flow_test_double' })),
    ...overrides,
  };
  const handlers = createHandlers(deps);
  const call = (channel: IpcChannel, ...args: unknown[]) => handlers.get(channel)!(TRUSTED, args);
  return { deps, handlers, call, dir };
}

describe('channel set', () => {
  it('registers exactly the declared channels', () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual([...IPC_CHANNEL_LIST].sort());
    expect(IPC_CHANNEL_LIST.every((c) => c.startsWith('studio:'))).toBe(true);
  });
});

describe('sender checks', () => {
  const untrusted: IpcSender[] = [
    { senderUrl: 'https://example.invalid/', isMainFrame: true },
    { senderUrl: 'file:///etc/passwd', isMainFrame: true },
    { senderUrl: 'app://studio/index.html', isMainFrame: false },
    { senderUrl: 'app://evil/index.html', isMainFrame: true },
    { senderUrl: '', isMainFrame: true },
  ];
  for (const sender of untrusted)
    it(`rejects every channel from ${sender.senderUrl || '(empty)'} mainFrame=${sender.isMainFrame}`, async () => {
      const { handlers, deps } = setup();
      for (const [, handler] of handlers) await expect(handler(sender, [])).rejects.toThrow('ipc_sender_rejected');
      expect(deps.chooseBundleDirectory).not.toHaveBeenCalled();
      expect(deps.chooseDraftSavePath).not.toHaveBeenCalled();
    });
});

describe('argument validation', () => {
  it('rejects extra or missing arguments', async () => {
    const { call } = setup();
    await expect(call(IPC_CHANNELS.appInfo, 'x')).rejects.toBeInstanceOf(IpcRejectedError);
    await expect(call(IPC_CHANNELS.bundleOpen, '/etc')).rejects.toThrow('ipc_argument_count');
    await expect(call(IPC_CHANNELS.bundleReverify)).rejects.toThrow('ipc_argument_count');
    await expect(call(IPC_CHANNELS.draftSave)).rejects.toThrow('ipc_argument_count');
    await expect(call(IPC_CHANNELS.settingsSet)).rejects.toThrow('ipc_argument_count');
  });
  it('rejects malformed session ids, including paths', async () => {
    const { call } = setup();
    for (const bad of ['/tmp/bundle', '../bundle', 'bundle-xyz', 42, null, { id: 1 }, `bundle-${'0'.repeat(31)}`])
      await expect(call(IPC_CHANNELS.bundleReverify, bad)).rejects.toThrow('ipc_session_id_invalid');
  });
  it('never accepts a path for opening a bundle: the directory comes only from the dialog', async () => {
    const { call, deps } = setup();
    await expect(call(IPC_CHANNELS.bundleOpen, makeBundle())).rejects.toThrow('ipc_argument_count');
    expect(deps.chooseBundleDirectory).not.toHaveBeenCalled();
  });
});

describe('bundle open / reverify / close', () => {
  it('cancel returns cancelled', async () => {
    const { call } = setup();
    await expect(call(IPC_CHANNELS.bundleOpen)).resolves.toEqual({ kind: 'cancelled' });
  });
  it('open → reverify → close over a real bundle', async () => {
    const bundle = makeBundle();
    const { call } = setup({ chooseBundleDirectory: async () => bundle });
    const opened = (await call(IPC_CHANNELS.bundleOpen)) as BundleResult;
    expect(opened.kind).toBe('loaded');
    if (opened.kind !== 'loaded') return;
    const again = (await call(IPC_CHANNELS.bundleReverify, opened.view.sessionId)) as BundleResult;
    expect(again).toMatchObject({ kind: 'loaded', view: { overallVerdict: 'PASS', sessionId: opened.view.sessionId } });
    await expect(call(IPC_CHANNELS.bundleClose, opened.view.sessionId)).resolves.toEqual({ closed: true });
    await expect(call(IPC_CHANNELS.bundleReverify, opened.view.sessionId)).resolves.toEqual({ kind: 'error', code: 'bundle_session_unknown' });
  });
  it('re-verification detects tampering after open and forgets the session', async () => {
    const bundle = makeBundle();
    const { call } = setup({ chooseBundleDirectory: async () => bundle });
    const opened = (await call(IPC_CHANNELS.bundleOpen)) as BundleResult;
    if (opened.kind !== 'loaded') throw new Error('not loaded');
    fs.appendFileSync(path.join(bundle, 'verification-report.json'), ' ');
    await expect(call(IPC_CHANNELS.bundleReverify, opened.view.sessionId)).resolves.toMatchObject({ kind: 'rejected', code: 'bundle_file_sha256_mismatch' });
    await expect(call(IPC_CHANNELS.bundleReverify, opened.view.sessionId)).resolves.toEqual({ kind: 'error', code: 'bundle_session_unknown' });
  });
  it('a refused bundle does not replace the open one', async () => {
    const good = makeBundle();
    const bad = tempDir();
    let next = good;
    const { call } = setup({ chooseBundleDirectory: async () => next });
    const opened = (await call(IPC_CHANNELS.bundleOpen)) as BundleResult;
    if (opened.kind !== 'loaded') throw new Error('not loaded');
    next = bad;
    await expect(call(IPC_CHANNELS.bundleOpen)).resolves.toMatchObject({ kind: 'rejected' });
    await expect(call(IPC_CHANNELS.bundleReverify, opened.view.sessionId)).resolves.toMatchObject({ kind: 'loaded' });
  });
  it('closing an unknown session closes nothing', async () => {
    const { call } = setup();
    await expect(call(IPC_CHANNELS.bundleClose, `bundle-${'a'.repeat(32)}`)).resolves.toEqual({ closed: false });
  });
});

describe('draft save', () => {
  it('refuses an invalid draft before showing any dialog', async () => {
    const { call, deps } = setup();
    const result = await call(IPC_CHANNELS.draftSave, { ...validDraft(), status: 'APPROVED' });
    expect(result).toMatchObject({ kind: 'invalid' });
    expect(deps.chooseDraftSavePath).not.toHaveBeenCalled();
  });
  it('refuses non-object payloads', async () => {
    const { call } = setup();
    for (const bad of [null, 'x', 1, [], { draftFormat: 'phantom-repro-target-draft/v1' }]) await expect(call(IPC_CHANNELS.draftSave, bad)).resolves.toMatchObject({ kind: 'invalid' });
  });
  it('writes exactly the serialized draft to the chosen path and returns only the file name', async () => {
    const out = path.join(tempDir(), 'my.phantom-draft.json');
    const suggest = vi.fn(async (_name: string) => out);
    const { call } = setup({ chooseDraftSavePath: suggest });
    const draft = validDraft();
    const result = await call(IPC_CHANNELS.draftSave, draft);
    expect(result).toEqual({ kind: 'saved', fileName: 'my.phantom-draft.json', bytes: Buffer.byteLength(serializeDraft(draft)) });
    expect(fs.readFileSync(out, 'utf8')).toBe(serializeDraft(draft));
    expect(suggest).toHaveBeenCalledWith('candy-counter-crash.phantom-draft.json');
  });
  it('cancel writes nothing', async () => {
    const { call } = setup();
    await expect(call(IPC_CHANNELS.draftSave, validDraft())).resolves.toEqual({ kind: 'cancelled' });
  });
  it('refuses a non-.json target and a symbolic link target', async () => {
    const dir = tempDir();
    const target = path.join(dir, 'real.json');
    fs.writeFileSync(target, 'keep');
    const link = path.join(dir, 'link.json');
    fs.symlinkSync(target, link);
    let chosen = path.join(dir, 'draft.txt');
    const { call } = setup({ chooseDraftSavePath: async () => chosen });
    await expect(call(IPC_CHANNELS.draftSave, validDraft())).resolves.toEqual({ kind: 'error', code: 'draft_extension_required' });
    chosen = link;
    await expect(call(IPC_CHANNELS.draftSave, validDraft())).resolves.toEqual({ kind: 'error', code: 'draft_target_not_regular_file' });
    expect(fs.readFileSync(target, 'utf8')).toBe('keep');
    chosen = 'relative.json';
    await expect(call(IPC_CHANNELS.draftSave, validDraft())).resolves.toEqual({ kind: 'error', code: 'draft_extension_required' });
  });
  it('suggests a safe file name', () => {
    expect(suggestedDraftName('../../etc/passwd')).toBe('etc-passwd.phantom-draft.json');
    expect(suggestedDraftName('   ')).toBe('target.phantom-draft.json');
    expect(suggestedDraftName('Ünïcødé Bug #1')).toBe('n-c-d-bug-1.phantom-draft.json');
  });
});

describe('draft open', () => {
  const openWith = async (content: string | Buffer | null, name = 'd.json') => {
    const dir = tempDir();
    const file = path.join(dir, name);
    if (content !== null) fs.writeFileSync(file, content);
    const { call } = setup({ chooseDraftOpenPath: async () => file });
    return call(IPC_CHANNELS.draftOpen);
  };
  it('opens a valid draft', async () => {
    await expect(openWith(serializeDraft(validDraft()))).resolves.toEqual({ kind: 'opened', fileName: 'd.json', draft: validDraft() });
  });
  it('refuses invalid JSON, invalid drafts, oversize files and missing files', async () => {
    await expect(openWith('{nope')).resolves.toMatchObject({ kind: 'invalid', issues: ['$: not valid JSON'] });
    await expect(openWith(JSON.stringify({ ...validDraft(), readScope: ['../secret'] }))).resolves.toMatchObject({ kind: 'invalid' });
    await expect(openWith(Buffer.alloc(256 * 1024 + 1, 0x20))).resolves.toMatchObject({ kind: 'invalid' });
    await expect(openWith(null)).resolves.toEqual({ kind: 'error', code: 'draft_missing' });
  });
  it('refuses a directory', async () => {
    const dir = tempDir();
    const { call } = setup({ chooseDraftOpenPath: async () => dir });
    await expect(call(IPC_CHANNELS.draftOpen)).resolves.toEqual({ kind: 'error', code: 'draft_not_regular_file' });
  });
});

describe('settings', () => {
  it('get → defaults, set → persisted, reset → defaults', async () => {
    const { call } = setup();
    await expect(call(IPC_CHANNELS.settingsGet)).resolves.toEqual({ kind: 'ok', settings: DEFAULT_SETTINGS, persisted: false });
    const changed = { ...DEFAULT_SETTINGS, textScale: 130, motion: 'reduce' };
    await expect(call(IPC_CHANNELS.settingsSet, changed)).resolves.toEqual({ kind: 'ok', settings: changed, persisted: true });
    await expect(call(IPC_CHANNELS.settingsGet)).resolves.toEqual({ kind: 'ok', settings: changed, persisted: true });
    await expect(call(IPC_CHANNELS.settingsReset)).resolves.toEqual({ kind: 'ok', settings: DEFAULT_SETTINGS, persisted: true });
  });
  it('refuses unknown keys and wrong values', async () => {
    const { call } = setup();
    for (const bad of [{ ...DEFAULT_SETTINGS, path: '/etc' }, { ...DEFAULT_SETTINGS, textScale: 999 }, { ...DEFAULT_SETTINGS, motion: 'wild' }, 'x', null])
      await expect(call(IPC_CHANNELS.settingsSet, bad)).resolves.toMatchObject({ kind: 'invalid' });
  });
});

describe('app info', () => {
  it('reports the fixed capabilities: the reader, the Verifier and (HD-0023 T4) the bundled case generator; nothing that runs', async () => {
    const { call } = setup();
    const info = (await call(IPC_CHANNELS.appInfo)) as AppInfo;
    const available = info.capabilities.filter((c) => c.state === 'AVAILABLE').map((c) => c.id);
    expect(available.sort()).toEqual(['candidate_generator', 'synthetic_bundle_reader', 'verifier']);
    for (const id of ['runner', 'real_os', 'measured_verification', 'sharing'])
      expect(info.capabilities.find((c) => c.id === id)?.state).not.toBe('AVAILABLE');
    expect(info.capabilities.find((c) => c.id === 'candidate_generator')?.reason).toMatch(/plans only: nothing runs \(NOT_RUN, no verdict\)/);
    // A packaged app carries no case data: generation is disabled there, with its reason.
    const packaged = appCapabilities(true).find((c) => c.id === 'candidate_generator');
    expect(packaged?.state).toBe('DISABLED');
    expect(packaged?.reason).toMatch(/packaged app/);
    expect(appCapabilities(false)).toBe(CAPABILITIES);
  });
});

describe('case flow channel (HD-0023 T4)', () => {
  it('takes exactly one bundled case id; anything else is refused before the flow is called', async () => {
    const caseFlow = vi.fn(() => ({ kind: 'unavailable' as const, code: 'case_flow_test_double' }));
    const { call } = setup({ caseFlow });
    await expect(call(IPC_CHANNELS.caseFlowGenerate)).rejects.toThrow('ipc_argument_count');
    await expect(call(IPC_CHANNELS.caseFlowGenerate, 'candy-counter', '/etc')).rejects.toThrow('ipc_argument_count');
    for (const bad of [1, null, {}, ['candy-counter'], '', '../candy-counter', '/etc/passwd', 'Candy-Counter', 'candy counter', 'a'.repeat(65)])
      await expect(call(IPC_CHANNELS.caseFlowGenerate, bad), String(bad)).rejects.toThrow('ipc_case_id_invalid');
    await expect(call(IPC_CHANNELS.caseFlowGenerate, 'other-case')).resolves.toEqual({ kind: 'error', code: 'case_flow_case_unknown' });
    expect(caseFlow).not.toHaveBeenCalled();
    await expect(call(IPC_CHANNELS.caseFlowGenerate, 'candy-counter')).resolves.toEqual({ kind: 'unavailable', code: 'case_flow_test_double' });
    expect(caseFlow).toHaveBeenCalledWith('candy-counter');
  });
  it('refuses an untrusted sender (another origin or a sub-frame) before anything runs', async () => {
    const caseFlow = vi.fn(() => ({ kind: 'unavailable' as const, code: 'x' }));
    const { handlers } = setup({ caseFlow });
    const h = handlers.get(IPC_CHANNELS.caseFlowGenerate)!;
    await expect(h({ senderUrl: 'https://evil.invalid/', isMainFrame: true }, ['candy-counter'])).rejects.toThrow('ipc_sender_rejected');
    await expect(h({ senderUrl: 'app://studio/index.html', isMainFrame: false }, ['candy-counter'])).rejects.toThrow('ipc_sender_rejected');
    expect(caseFlow).not.toHaveBeenCalled();
  });
  it('runs one flow at a time and turns an unexpected exception into an error code', async () => {
    let inner: unknown;
    const holder: { call?: (c: IpcChannel, ...a: unknown[]) => Promise<unknown> } = {};
    const { call } = setup({
      caseFlow: () => {
        void holder.call!(IPC_CHANNELS.caseFlowGenerate, 'candy-counter').then((r) => { inner = r; });
        return { kind: 'unavailable', code: 'outer' };
      },
    });
    holder.call = call;
    await expect(call(IPC_CHANNELS.caseFlowGenerate, 'candy-counter')).resolves.toEqual({ kind: 'unavailable', code: 'outer' });
    await vi.waitFor(() => expect(inner).toEqual({ kind: 'error', code: 'case_flow_busy' }));
    const { call: c2 } = setup({ caseFlow: () => { throw new Error('/private/secret'); } });
    await expect(c2(IPC_CHANNELS.caseFlowGenerate, 'candy-counter')).resolves.toEqual({ kind: 'error', code: 'case_flow_failed' });
  });
});
