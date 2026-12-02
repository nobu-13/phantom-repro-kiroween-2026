// Phantom Studio main process. Owns the only window, the app:// protocol that serves the bundled renderer, the
// session security policy and the closed IPC channel set. It never starts a process, never opens a network
// connection, never loads remote content and never runs a Runner. Verdicts come only from the Verifier, through
// the Synthetic Bundle reader.
// Built as CommonJS (dist/electron/main.cjs) so that everything below runs synchronously before the app's ready
// event (Electron ESM caveat: an ESM entry may run after ready).
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TRUSTED_VERIFIER_IDENTITY } from '../../../../packages/verifier-core/src/index.ts';
import { createHandlers, type IpcSender } from './ipc-handlers.ts';
import { SettingsStore } from './settings-store.ts';
import { appCapabilities } from './capabilities.ts';
import { generateCaseFlow, repositoryRootOf } from './case-flow-adapter.ts';
import { applicationMenuTemplate } from './menu.ts';
import { TEST_USER_DATA_SWITCH, resolveTestUserData } from './test-user-data.ts';
import {
  APP_ENTRY_URL,
  APP_SCHEME,
  SECURITY_HEADERS,
  isAllowedNavigation,
  isAllowedRequest,
  isAppUrl,
  mimeTypeOf,
  permissionAllowed,
  resolveAppAsset,
  windowOptions,
} from './security.ts';
import type { AppInfo } from '../shared/ipc.ts';

// app.getAppPath() is apps/studio when unpackaged and the app.asar when packaged.
const APP_ROOT = app.getAppPath();
const RENDERER_ROOT = path.join(APP_ROOT, 'dist', 'renderer');
const PRELOAD = path.join(APP_ROOT, 'dist', 'electron', 'preload.cjs');
const DEVTOOLS_ALLOWED = !app.isPackaged;

// Human-run GUI acceptance only: isolated user data in a prepared temporary directory. Refused (exit 2) unless it
// is valid; never falls back to the real user data directory.
let startupRefused = false;
if (app.commandLine.hasSwitch(TEST_USER_DATA_SWITCH)) {
  const checked = resolveTestUserData(app.commandLine.getSwitchValue(TEST_USER_DATA_SWITCH), os.tmpdir(), app.isPackaged);
  if (checked.ok) {
    app.setPath('userData', checked.directory);
    app.setPath('sessionData', checked.directory);
  } else {
    startupRefused = true;
    process.stderr.write(`PHANTOM_STUDIO_TEST_USER_DATA_REFUSED ${checked.reason}\n`);
    app.exit(2);
  }
}

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false, stream: false, codeCache: true } },
]);
app.enableSandbox();

const primaryInstance = !startupRefused && app.requestSingleInstanceLock();
if (!primaryInstance && !startupRefused) app.quit();

let mainWindow: BrowserWindow | null = null;

function appInfo(): AppInfo {
  return Object.freeze({
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron ?? '',
    chromeVersion: process.versions.chrome ?? '',
    nodeVersion: process.versions.node,
    platform: `${process.platform}/${process.arch}`,
    verifierId: TRUSTED_VERIFIER_IDENTITY.verifierId,
    verifierVersion: TRUSTED_VERIFIER_IDENTITY.verifierVersion,
    evidenceMode: 'SYNTHETIC_ONLY' as const,
    capabilities: appCapabilities(app.isPackaged),
  });
}

function senderOf(event: IpcMainInvokeEvent): IpcSender {
  const frame = event.senderFrame;
  return { senderUrl: frame?.url ?? '', isMainFrame: frame !== null && frame !== undefined && frame === event.sender.mainFrame };
}

function isTrustedSender(sender: IpcSender): boolean {
  return sender.isMainFrame && isAppUrl(sender.senderUrl) && mainWindow !== null;
}

function registerIpc(): void {
  const handlers = createHandlers({
    appInfo,
    chooseBundleDirectory: async () => {
      if (mainWindow === null) return undefined;
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Open a synthetic Evidence Bundle',
        buttonLabel: 'Open bundle',
        properties: ['openDirectory', 'dontAddToRecent'],
      });
      return result.canceled ? undefined : result.filePaths[0];
    },
    chooseDraftSavePath: async (suggestedName) => {
      if (mainWindow === null) return undefined;
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Save Target & Conditions draft',
        buttonLabel: 'Save draft',
        defaultPath: suggestedName,
        filters: [{ name: 'Phantom draft (JSON)', extensions: ['json'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation', 'dontAddToRecent'],
      });
      return result.canceled ? undefined : result.filePath;
    },
    chooseDraftOpenPath: async () => {
      if (mainWindow === null) return undefined;
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Import a Target & Conditions draft',
        buttonLabel: 'Import draft',
        properties: ['openFile', 'dontAddToRecent'],
        filters: [{ name: 'Phantom draft (JSON)', extensions: ['json'] }],
      });
      return result.canceled ? undefined : result.filePaths[0];
    },
    settings: new SettingsStore(app.getPath('userData')),
    isTrustedSender,
    now: () => new Date(),
    // HD-0023 T4: the bundled case flow, over the repository this unpackaged build lives in (unavailable when packaged).
    caseFlow: (caseId) => generateCaseFlow(caseId, repositoryRootOf(APP_ROOT, app.isPackaged)),
  });
  for (const [channel, handler] of handlers) ipcMain.handle(channel, (event, ...args: unknown[]) => handler(senderOf(event), args));
}

function serveRenderer(): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppAsset(RENDERER_ROOT, request.url);
    if (file === undefined || request.method !== 'GET') return new Response('Not found', { status: 404, headers: SECURITY_HEADERS });
    try {
      const stat = await fs.promises.lstat(file);
      if (!stat.isFile()) return new Response('Not found', { status: 404, headers: SECURITY_HEADERS });
      const body = await fs.promises.readFile(file);
      return new Response(body, { status: 200, headers: { ...SECURITY_HEADERS, 'Content-Type': mimeTypeOf(file) ?? 'application/octet-stream' } });
    } catch {
      return new Response('Not found', { status: 404, headers: SECURITY_HEADERS });
    }
  });
}

function hardenSession(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(permissionAllowed(permission)));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !isAllowedRequest(details.url, DEVTOOLS_ALLOWED) }));
  ses.on('will-download', (event) => event.preventDefault());
}

function createWindow(): void {
  const window = new BrowserWindow(windowOptions(PRELOAD, DEVTOOLS_ALLOWED));
  mainWindow = window;
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!isAllowedNavigation(url)) event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => {
    if (!isAllowedNavigation(event.url)) event.preventDefault();
  });
  window.once('ready-to-show', () => window.show());
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
  void window.loadURL(APP_ENTRY_URL);
}

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

app.on('second-instance', () => {
  if (mainWindow === null) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (primaryInstance && app.isReady() && BrowserWindow.getAllWindows().length === 0) createWindow();
});

void app.whenReady().then(() => {
  if (!primaryInstance) return;
  Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenuTemplate(process.platform, DEVTOOLS_ALLOWED)));
  hardenSession();
  serveRenderer();
  registerIpc();
  createWindow();
});
