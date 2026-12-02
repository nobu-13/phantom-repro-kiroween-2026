// Static checks of the build output in apps/studio/dist (HUMAN-RUN: dist/ is in .kiroignore, so the agent does not
// read it). Prints only check names and PASS/FAIL, never file contents.
//   cd apps/studio && node scripts/verify-build.mjs
import { createHash } from 'node:crypto';
import { builtinModules } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, 'dist');
const APPROVED = {
  phantom: 'b111af2ef1431a06bae71f05d371e85184882dba5a85a43b0ac6a722655385e2',
  'verification-pass': '58f2924b4327d441d623d9d97481a4ea64907c1d8b35c87a04a179db6f683f83',
  // WP-5 HD-3: the four further state characters, byte-identical to their originals (no derivative, HD-B4).
  'verification-fail': '2e0effcb88f9395a09ff217aeaff323839237d05415dfb87bf4c82c0aa89e53f',
  'verification-not-run': '14919b432383a949a88d1f951fbb5506c220ace51292f0dc0953f35b4ea2b92a',
  'verification-unverified': '6649fe5fb223847c1da749c0039798abd2aa54bd586d6c3d9cbe899134f5f3bc',
  'verification-rejected': 'be6101dd6a2925f1d99a5a58527eb3cc9f4a2e966351d0c651af3642f1c0283e',
};
const URL_ALLOW = [/^http:\/\/www\.w3\.org\//, /^https:\/\/react\.dev\/errors\//];
const results = [];
const check = (name, fn) => {
  let ok = false;
  try {
    ok = fn() === true;
  } catch {
    ok = false;
  }
  results.push([name, ok]);
};
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const text = (f) => fs.readFileSync(f, 'utf8');
const requires = (src) => [...src.matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1]);

check('entry files exist', () => ['electron/main.cjs', 'electron/preload.cjs', 'renderer/index.html'].every((f) => fs.statSync(path.join(dist, f)).isFile()));
check('no stray main.js from an older ESM build', () => !fs.existsSync(path.join(dist, 'electron/main.js')));
check('character PNGs are byte-identical to the approved originals', () => {
  const pngs = fs.readdirSync(path.join(dist, 'renderer/assets')).filter((f) => f.endsWith('.png'));
  return Object.entries(APPROVED).every(([prefix, digest]) => {
    const f = pngs.filter((p) => p.startsWith(`${prefix}-`));
    return f.length === 1 && createHash('sha256').update(fs.readFileSync(path.join(dist, 'renderer/assets', f[0]))).digest('hex') === digest;
  }) && pngs.length === Object.keys(APPROVED).length;
});
check('index.html: one module script from ./assets, no inline script, CSP meta', () => {
  const html = text(path.join(dist, 'renderer/index.html'));
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  return scripts.length === 1 && /type="module"/.test(scripts[0]) && /src="\.\/assets\/[^"]+\.js"/.test(scripts[0]) && /<script[^>]*><\/script>/.test(html) && /http-equiv="Content-Security-Policy"/.test(html);
});
check('preload requires only electron', () => {
  const r = requires(text(path.join(dist, 'electron/preload.cjs')));
  return r.length > 0 && r.every((m) => m === 'electron');
});
check('main requires only electron and Node.js built-ins (no child_process/net/http)', () => {
  const allowed = new Set(['electron', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);
  const r = requires(text(path.join(dist, 'electron/main.cjs')));
  return r.every((m) => allowed.has(m)) && !r.some((m) => /child_process|^(node:)?(net|http|https|http2|dgram|tls|dns)$/.test(m));
});
check('no remote URLs except XML namespaces and React error links', () =>
  walk(dist)
    .filter((f) => /\.(js|cjs|css|html)$/.test(f))
    .every((f) => (text(f).match(/https?:\/\/[^\s"'`)\\]+/g) ?? []).every((u) => URL_ALLOW.some((a) => a.test(u)))));
check('no data: URLs in CSS and no source maps', () => walk(dist).every((f) => !f.endsWith('.map') && !(f.endsWith('.css') && /url\(\s*["']?data:/.test(text(f)))));

for (const [name, ok] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
const failed = results.filter(([, ok]) => !ok).length;
console.log(failed === 0 ? 'PHANTOM_STUDIO_BUILD_VERIFY_OK' : `PHANTOM_STUDIO_BUILD_VERIFY_FAIL ${failed}`);
process.exitCode = failed === 0 ? 0 : 1;
