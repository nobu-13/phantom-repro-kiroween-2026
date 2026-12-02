// IPC handlers of the main process. The channel set is closed (shared/ipc.ts). Every handler:
//   1. refuses a sender that is not the app's own top-level frame (app://studio),
//   2. validates the argument count and shape (the renderer is untrusted),
//   3. touches the file system only for a path the user chose in a native dialog, or for the settings file.
// No handler accepts a path, a command, a URL or code from the renderer. No handler starts a process, opens a
// network connection, runs a Runner or writes anything into a bundle. The case flow handler (HD-0023 T4) accepts one
// bundled case id and returns the display view of a non-executable plan (NOT_RUN, no verdict).
import fs from 'node:fs';
import path from 'node:path';
import { loadBundle, newSessionId } from './bundle-adapter.ts';
import type { SettingsStore } from './settings-store.ts';
import { MAX_DRAFT_BYTES, serializeDraft, validateDraft } from '../shared/draft.ts';
import { CASE_ID_PATTERN, isCaseFlowCaseId, type CaseFlowResult } from '../shared/case-flow-view.ts';
import {
  IPC_CHANNELS,
  SESSION_ID_PATTERN,
  type AppInfo,
  type BundleResult,
  type DraftOpenResult,
  type DraftSaveResult,
  type IpcChannel,
  type SettingsResult,
} from '../shared/ipc.ts';

export interface IpcSender {
  // URL of the frame that sent the message, and whether it is the top-level frame of the window.
  readonly senderUrl: string;
  readonly isMainFrame: boolean;
}

export interface HandlerDeps {
  readonly appInfo: () => AppInfo;
  readonly chooseBundleDirectory: () => Promise<string | undefined>;
  readonly chooseDraftSavePath: (suggestedName: string) => Promise<string | undefined>;
  readonly chooseDraftOpenPath: () => Promise<string | undefined>;
  readonly settings: SettingsStore;
  readonly isTrustedSender: (sender: IpcSender) => boolean;
  readonly now: () => Date;
  readonly newSessionId?: () => string;
  // The bundled case flow (main/case-flow-adapter.ts generateCaseFlow, bound to the repository root of this build).
  readonly caseFlow: (caseId: string) => CaseFlowResult;
}

export class IpcRejectedError extends Error {}

type Handler = (sender: IpcSender, args: readonly unknown[]) => Promise<unknown>;

function expectArgs(args: readonly unknown[], count: number): void {
  if (args.length !== count) throw new IpcRejectedError('ipc_argument_count');
}

export function suggestedDraftName(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${slug.length > 0 ? slug : 'target'}.phantom-draft.json`;
}

function regularFileOrAbsent(file: string): 'absent' | 'file' | 'other' {
  try {
    const stat = fs.lstatSync(file);
    return stat.isFile() && !stat.isSymbolicLink() ? 'file' : 'other';
  } catch {
    return 'absent';
  }
}

export function createHandlers(deps: HandlerDeps): ReadonlyMap<IpcChannel, Handler> {
  // The only bundle the renderer can refer to: its directory stays in the main process.
  let current: { sessionId: string; directory: string } | undefined;
  // One case flow at a time.
  let caseFlowBusy = false;
  const makeSessionId = deps.newSessionId ?? newSessionId;

  const open = async (): Promise<BundleResult> => {
    const directory = await deps.chooseBundleDirectory();
    if (directory === undefined) return { kind: 'cancelled' };
    const sessionId = makeSessionId();
    const result = loadBundle(directory, sessionId, deps.now());
    // A refused bundle does not replace the bundle that is already open.
    if (result.kind === 'loaded') current = { sessionId, directory };
    return result;
  };

  const handlers = new Map<IpcChannel, Handler>([
    [IPC_CHANNELS.appInfo, async (_s, args) => (expectArgs(args, 0), deps.appInfo())],
    [IPC_CHANNELS.bundleOpen, async (_s, args) => (expectArgs(args, 0), open())],
    [
      IPC_CHANNELS.bundleReverify,
      async (_s, args): Promise<BundleResult> => {
        expectArgs(args, 1);
        const [sessionId] = args;
        if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) throw new IpcRejectedError('ipc_session_id_invalid');
        if (current === undefined || current.sessionId !== sessionId) return { kind: 'error', code: 'bundle_session_unknown' };
        // Re-reads the same user-selected directory and lets the Verifier regenerate the report again.
        const result = loadBundle(current.directory, sessionId, deps.now());
        if (result.kind !== 'loaded') current = undefined;
        return result;
      },
    ],
    [
      IPC_CHANNELS.bundleClose,
      async (_s, args) => {
        expectArgs(args, 1);
        const [sessionId] = args;
        if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) throw new IpcRejectedError('ipc_session_id_invalid');
        const closed = current?.sessionId === sessionId;
        if (closed) current = undefined;
        return { closed };
      },
    ],
    [
      IPC_CHANNELS.draftSave,
      async (_s, args): Promise<DraftSaveResult> => {
        expectArgs(args, 1);
        const checked = validateDraft(args[0]);
        if (!checked.ok) return { kind: 'invalid', issues: checked.issues.slice(0, 50).map((i) => `${i.path}: ${i.message}`) };
        const text = serializeDraft(checked.draft);
        const bytes = Buffer.byteLength(text);
        if (bytes > MAX_DRAFT_BYTES) return { kind: 'invalid', issues: ['$: draft is larger than 256 KiB'] };
        const file = await deps.chooseDraftSavePath(suggestedDraftName(checked.draft.title));
        if (file === undefined) return { kind: 'cancelled' };
        if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.json') return { kind: 'error', code: 'draft_extension_required' };
        if (regularFileOrAbsent(file) === 'other') return { kind: 'error', code: 'draft_target_not_regular_file' };
        try {
          // The native save dialog already asked the user before replacing an existing file.
          fs.writeFileSync(file, text, { flag: 'w', mode: 0o644 });
        } catch {
          return { kind: 'error', code: 'draft_write_failed' };
        }
        return { kind: 'saved', fileName: path.basename(file), bytes };
      },
    ],
    [
      IPC_CHANNELS.draftOpen,
      async (_s, args): Promise<DraftOpenResult> => {
        expectArgs(args, 0);
        const file = await deps.chooseDraftOpenPath();
        if (file === undefined) return { kind: 'cancelled' };
        const fileName = path.basename(file);
        let stat: fs.Stats;
        try {
          stat = fs.lstatSync(file);
        } catch {
          return { kind: 'error', code: 'draft_missing' };
        }
        if (!stat.isFile()) return { kind: 'error', code: 'draft_not_regular_file' };
        if (stat.size > MAX_DRAFT_BYTES) return { kind: 'invalid', fileName, issues: ['$: draft is larger than 256 KiB'] };
        let parsed: unknown;
        try {
          parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch {
          return { kind: 'invalid', fileName, issues: ['$: not valid JSON'] };
        }
        const checked = validateDraft(parsed);
        if (!checked.ok) return { kind: 'invalid', fileName, issues: checked.issues.slice(0, 50).map((i) => `${i.path}: ${i.message}`) };
        return { kind: 'opened', fileName, draft: checked.draft };
      },
    ],
    [IPC_CHANNELS.settingsGet, async (_s, args): Promise<SettingsResult> => (expectArgs(args, 0), deps.settings.read())],
    [IPC_CHANNELS.settingsSet, async (_s, args): Promise<SettingsResult> => (expectArgs(args, 1), deps.settings.write(args[0]))],
    [IPC_CHANNELS.settingsReset, async (_s, args): Promise<SettingsResult> => (expectArgs(args, 0), deps.settings.reset())],
    [
      IPC_CHANNELS.caseFlowGenerate,
      async (_s, args): Promise<CaseFlowResult> => {
        expectArgs(args, 1);
        const [caseId] = args;
        if (typeof caseId !== 'string' || !CASE_ID_PATTERN.test(caseId)) throw new IpcRejectedError('ipc_case_id_invalid');
        if (!isCaseFlowCaseId(caseId)) return { kind: 'error', code: 'case_flow_case_unknown' };
        if (caseFlowBusy) return { kind: 'error', code: 'case_flow_busy' };
        caseFlowBusy = true;
        try {
          return deps.caseFlow(caseId);
        } catch {
          return { kind: 'error', code: 'case_flow_failed' };
        } finally {
          caseFlowBusy = false;
        }
      },
    ],
  ]);

  // Sender check wraps every handler.
  const guarded = new Map<IpcChannel, Handler>();
  for (const [channel, handler] of handlers)
    guarded.set(channel, async (sender, args) => {
      if (!deps.isTrustedSender(sender)) throw new IpcRejectedError('ipc_sender_rejected');
      return handler(sender, args);
    });
  return guarded;
}
