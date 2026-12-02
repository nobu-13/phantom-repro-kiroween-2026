// Security policy of the Phantom Studio main process. Pure functions and constants only (no Electron import), so
// they can be unit-tested without launching Electron. main.ts wires them into Electron.
import path from 'node:path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'studio';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_ENTRY_URL = `${APP_ORIGIN}/index.html`;

// Strict Content Security Policy. Everything is bundled locally: no remote script, style, font, image or connection.
// React applies styles through the CSSOM (element.style), which style-src does not restrict, so no 'unsafe-inline'.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "manifest-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), hid=(), bluetooth=()',
});

// webPreferences for the only window. The renderer has no Node.js, runs in the Chromium sandbox and is isolated
// from the preload's context.
export function secureWebPreferences(preloadPath: string, devTools = false) {
  return Object.freeze({
    preload: preloadPath,
    devTools,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    experimentalFeatures: false,
    navigateOnDragDrop: false,
    spellcheck: false,
    safeDialogs: true,
    disableBlinkFeatures: 'Auxclick',
  } as const);
}

export function windowOptions(preloadPath: string, devTools = false) {
  return {
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'Phantom Studio',
    backgroundColor: '#160B26',
    autoHideMenuBar: false,
    webPreferences: secureWebPreferences(preloadPath, devTools),
  };
}

// True only for URLs of the bundled application itself.
export function isAppUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST && url.username === '' && url.password === '' && url.port === '';
}

// Navigation is allowed only within the app (the renderer is a single page; this permits reloads).
export function isAllowedNavigation(raw: string): boolean {
  return isAppUrl(raw);
}

// Network requests the session may make. Only the app scheme (and devtools in development builds) is allowed:
// no http(s), ws(s), file or any other scheme.
export function isAllowedRequest(raw: string, allowDevtools: boolean): boolean {
  if (isAppUrl(raw)) return true;
  if (allowDevtools && (raw.startsWith('devtools://') || raw.startsWith('chrome-extension://'))) return true;
  return false;
}

const MIME_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
});

export function mimeTypeOf(file: string): string | undefined {
  return MIME_TYPES[path.extname(file).toLowerCase()];
}

// Maps an app:// request URL onto a file inside the renderer directory. Returns undefined for anything outside
// that directory (traversal, encoded traversal, absolute paths, NUL bytes, unknown file types, other hosts).
export function resolveAppAsset(rendererRoot: string, raw: string): string | undefined {
  if (!isAppUrl(raw)) return undefined;
  const url = new URL(raw);
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return undefined;
  }
  if (pathname.includes('\0') || pathname.includes('\\')) return undefined;
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  const segments = pathname.split('/').filter((s) => s.length > 0);
  if (segments.some((s) => s === '..' || s === '.')) return undefined;
  const root = path.resolve(rendererRoot);
  const target = path.resolve(root, ...segments);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) return undefined;
  if (mimeTypeOf(target) === undefined) return undefined;
  return target;
}

// Permissions the renderer may obtain: none.
export function permissionAllowed(_permission: string): boolean {
  return false;
}
