// BrowserWindow hardening, CSP, navigation, request filtering and app:// asset resolution.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APP_ENTRY_URL,
  CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
  isAllowedNavigation,
  isAllowedRequest,
  isAppUrl,
  mimeTypeOf,
  permissionAllowed,
  resolveAppAsset,
  secureWebPreferences,
  windowOptions,
} from '../../src/main/security.ts';
import { applicationMenuTemplate } from '../../src/main/menu.ts';

describe('webPreferences', () => {
  it('isolates and sandboxes the renderer with no Node.js', () => {
    const p = secureWebPreferences('/x/preload.cjs');
    expect(p).toMatchObject({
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
      devTools: false,
    });
    expect(Object.isFrozen(p)).toBe(true);
    expect(windowOptions('/x/preload.cjs').webPreferences.sandbox).toBe(true);
    expect(windowOptions('/x/preload.cjs', true).webPreferences.devTools).toBe(true);
  });
  it('has a minimum size that keeps the layout usable', () => {
    const o = windowOptions('/p');
    expect(o.minWidth).toBeGreaterThanOrEqual(1024);
    expect(o.minHeight).toBeGreaterThanOrEqual(640);
    expect(o.backgroundColor).toBe('#160B26');
  });
});

describe('Content Security Policy', () => {
  it('allows only self and no inline or eval', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'none'");
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("connect-src 'none'");
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/unsafe-inline|unsafe-eval|wasm-unsafe|\*|https?:|data:|blob:/);
    expect(SECURITY_HEADERS['Content-Security-Policy']).toBe(CONTENT_SECURITY_POLICY);
    expect(SECURITY_HEADERS['X-Content-Type-Options']).toBe('nosniff');
  });
  it('matches the meta CSP of index.html (except frame-ancestors, which meta cannot carry)', async () => {
    const fs = await import('node:fs');
    const html = fs.readFileSync(path.join(import.meta.dirname, '../../src/renderer/index.html'), 'utf8');
    const meta = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
    expect(meta).toBe(CONTENT_SECURITY_POLICY.replace("; frame-ancestors 'none'", ''));
    expect(html).not.toMatch(/<script>(?!<\/script>)/);
  });
});

describe('URLs', () => {
  it('recognises only the app origin', () => {
    expect(isAppUrl(APP_ENTRY_URL)).toBe(true);
    expect(isAppUrl('app://studio/assets/x.js')).toBe(true);
    for (const bad of ['https://studio/index.html', 'app://studio.evil/index.html', 'app://evil/', 'app://user:pw@studio/', 'app://studio:8080/', 'file:///index.html', 'javascript:alert(1)', 'not a url', ''])
      expect(isAppUrl(bad)).toBe(false);
  });
  it('blocks external navigation', () => {
    expect(isAllowedNavigation('app://studio/index.html')).toBe(true);
    for (const bad of ['https://example.com', 'http://localhost:5173', 'file:///etc/passwd', 'about:blank', 'data:text/html,hi']) expect(isAllowedNavigation(bad)).toBe(false);
  });
  it('blocks every network request except the app (and devtools only when allowed)', () => {
    expect(isAllowedRequest('app://studio/assets/a.js', false)).toBe(true);
    for (const bad of ['https://registry.npmjs.org/', 'http://127.0.0.1/', 'ws://localhost/', 'wss://x/', 'file:///etc/hosts', 'ftp://x/', 'data:,x', 'devtools://devtools/x'])
      expect(isAllowedRequest(bad, false)).toBe(false);
    expect(isAllowedRequest('devtools://devtools/bundled/x', true)).toBe(true);
    expect(isAllowedRequest('https://example.com', true)).toBe(false);
  });
  it('denies every permission', () => {
    for (const p of ['media', 'geolocation', 'notifications', 'openExternal', 'clipboard-read', 'fileSystem', 'unknown']) expect(permissionAllowed(p)).toBe(false);
  });
});

describe('app:// asset resolution', () => {
  const root = path.resolve('/srv/renderer');
  it('maps app URLs into the renderer directory', () => {
    expect(resolveAppAsset(root, 'app://studio/index.html')).toBe(path.join(root, 'index.html'));
    expect(resolveAppAsset(root, 'app://studio/')).toBe(path.join(root, 'index.html'));
    expect(resolveAppAsset(root, 'app://studio/assets/a-1.js?x=1#y')).toBe(path.join(root, 'assets/a-1.js'));
  });
  it('URL dot segments are normalised by the URL parser and stay inside the root', () => {
    expect(resolveAppAsset(root, 'app://studio/../../secret.html')).toBe(path.join(root, 'secret.html'));
    expect(resolveAppAsset(root, 'app://studio/%2e%2e/secret.html')).toBe(path.join(root, 'secret.html'));
    expect(resolveAppAsset(root, 'app://studio/assets/%2e%2e/%2e%2e/etc/passwd.html')).toBe(path.join(root, 'etc/passwd.html'));
  });
  it('refuses traversal, encoded traversal, backslashes, NUL, other hosts and unknown types', () => {
    for (const bad of [
      'app://studio/assets/..%2f..%2fsecret.js',
      'app://studio/assets%5c..%5csecret.js',
      'app://studio/a%00.js',
      'app://studio/%E0%A4%A',
      'app://other/index.html',
      'https://studio/index.html',
      'app://studio/config.yaml',
      'app://studio/main.ts',
      'app://studio/.env',
    ])
      expect(resolveAppAsset(root, bad), bad).toBeUndefined();
  });
  it('has MIME types for the built renderer files', () => {
    for (const f of ['a.html', 'a.js', 'a.css', 'a.png', 'a.woff2', 'a.woff', 'a.svg']) expect(mimeTypeOf(f)).toBeDefined();
    expect(mimeTypeOf('a.exe')).toBeUndefined();
  });
});

describe('application menu', () => {
  it('contains only roles and hides devtools in packaged builds', () => {
    const flat = (items: readonly Record<string, unknown>[]): Record<string, unknown>[] => items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? flat(i.submenu as Record<string, unknown>[]) : [])]);
    const packaged = flat(applicationMenuTemplate('darwin', false) as Record<string, unknown>[]);
    expect(packaged.some((i) => i.role === 'toggleDevTools')).toBe(false);
    expect(packaged.every((i) => i.click === undefined)).toBe(true);
    expect(flat(applicationMenuTemplate('linux', true) as Record<string, unknown>[]).some((i) => i.role === 'toggleDevTools')).toBe(true);
  });
});
