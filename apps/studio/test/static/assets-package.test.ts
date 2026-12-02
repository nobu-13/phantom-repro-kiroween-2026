// Approved asset integrity, dependency manifest and packaging configuration (static; nothing is packaged).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.join(import.meta.dirname, '../..');
const REPO = path.join(ROOT, '../..');
const sha = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const json = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, unknown>;

// docs/design/references/PROVENANCE.md (approved 2026-11-07).
const APPROVED = {
  'Phantom.png': 'b111af2ef1431a06bae71f05d371e85184882dba5a85a43b0ac6a722655385e2',
  'Verification.png': '58f2924b4327d441d623d9d97481a4ea64907c1d8b35c87a04a179db6f683f83',
  'phantom-studio-approved.png': 'badf59d9208b6e859f7cc882118cb988aeec8fdb736497bc04275b78889c20ec',
  // PROVENANCE.md additions: 2026-11-09 (FAIL) and WP-5 Phase 0B (NOT RUN, UNVERIFIED, REJECTED).
  'VerificationFail.png': '2e0effcb88f9395a09ff217aeaff323839237d05415dfb87bf4c82c0aa89e53f',
  'VerificationNotrun.png': '14919b432383a949a88d1f951fbb5506c220ace51292f0dc0953f35b4ea2b92a',
  'VerificationUNVERIFIED.png': '6649fe5fb223847c1da749c0039798abd2aa54bd586d6c3d9cbe899134f5f3bc',
  'VerificationRejected.png': 'be6101dd6a2925f1d99a5a58527eb3cc9f4a2e966351d0c651af3642f1c0283e',
} as const;

// WP-5 HD-3: each application copy and the original it must equal byte for byte.
const COPIES: Readonly<Record<string, keyof typeof APPROVED>> = {
  'phantom.png': 'Phantom.png',
  'verification-pass.png': 'Verification.png',
  'verification-fail.png': 'VerificationFail.png',
  'verification-not-run.png': 'VerificationNotrun.png',
  'verification-unverified.png': 'VerificationUNVERIFIED.png',
  'verification-rejected.png': 'VerificationRejected.png',
};

describe('approved artwork', () => {
  it('the originals are unchanged', () => {
    for (const [name, digest] of Object.entries(APPROVED)) expect(sha(path.join(REPO, 'docs/design/references', name)), name).toBe(digest);
  });
  it('the application copies are byte-identical and recorded in PROVENANCE.json', () => {
    const dir = path.join(ROOT, 'src/renderer/assets/characters');
    for (const [copy, original] of Object.entries(COPIES)) expect(sha(path.join(dir, copy)), copy).toBe(APPROVED[original]);
    const prov = json(path.join(dir, 'PROVENANCE.json')) as { assets: { file: string; sha256: string; original: string; derivative: string }[] };
    expect(prov.assets.map((a) => a.file).sort()).toEqual(Object.keys(COPIES).sort());
    for (const a of prov.assets) {
      expect(sha(path.join(dir, a.file))).toBe(a.sha256);
      expect(sha(path.join(REPO, a.original))).toBe(a.sha256);
      expect(a.original).toBe(`docs/design/references/${COPIES[a.file]}`);
      expect(a.derivative).toBe('none (identical copy)');
    }
    expect(fs.readdirSync(dir).sort()).toEqual(['PROVENANCE.json', ...Object.keys(COPIES)].sort());
  });
  it('the copies are 8-bit RGBA PNGs of their original size (transparency preserved; FAIL is 1024 × 1536)', () => {
    for (const f of Object.keys(COPIES)) {
      const b = fs.readFileSync(path.join(ROOT, 'src/renderer/assets/characters', f));
      expect(b.subarray(1, 4).toString('latin1')).toBe('PNG');
      expect(b.readUInt32BE(16), f).toBe(f === 'verification-fail.png' ? 1024 : 1122);
      expect(b.readUInt32BE(20), f).toBe(f === 'verification-fail.png' ? 1536 : 1402);
      expect(b[24]).toBe(8);
      expect(b[25]).toBe(6);
    }
  });
  it('the composite reference is never bundled into the application', () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of walk(path.join(ROOT, 'src'))) {
      expect(path.basename(f)).not.toBe('phantom-studio-approved.png');
      if (/\.(tsx?|css)$/.test(f)) expect(fs.readFileSync(f, 'utf8')).not.toMatch(/phantom-studio-approved/);
    }
  });
});

describe('dependency manifest', () => {
  it('declares exactly the approved direct dependencies and no other dependency field', () => {
    const p = json(path.join(ROOT, 'package.json'));
    expect(p.dependencies).toEqual({
      react: '19.3.1',
      'react-dom': '19.3.1',
      '@fontsource/cinzel-decorative': '5.3.0',
      '@fontsource/cormorant-garamond': '5.3.0',
      '@fontsource/inter': '5.3.0',
      '@fontsource/jetbrains-mono': '5.3.0',
    });
    expect(Object.keys(p.devDependencies as object)).toHaveLength(13);
    expect((p.devDependencies as Record<string, string>).electron).toBe('45.2.3');
    for (const k of ['optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies', 'overrides', 'build']) expect(Object.hasOwn(p, k), k).toBe(false);
    expect(p.private).toBe(true);
  });
});

describe('packaging configuration (not executed)', () => {
  const cfg = json(path.join(ROOT, 'electron-builder.json')) as Record<string, any>;
  it('never publishes, signs with a Developer ID or notarizes', () => {
    expect(cfg.publish).toBeNull();
    expect(cfg.mac.identity).toBeNull();
    expect(cfg.mac.notarize).toBe(false);
    expect(JSON.stringify(cfg)).not.toMatch(/github|s3|bintray|spaces|snapStore|keygen/i);
  });
  it('packages only the build output into an integrity-checked asar', () => {
    expect(cfg.asar).toBe(true);
    expect(cfg.files).toEqual(['dist/**/*', 'package.json', '!**/node_modules/**/*']);
    expect(cfg.npmRebuild).toBe(false);
    expect(cfg.extraResources ?? []).toEqual([]);
  });
  it('sets the Electron fuses to the hardened values', () => {
    expect(cfg.electronFuses).toEqual({
      runAsNode: false,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: false,
      resetAdHocDarwinSignature: true,
    });
  });
  it('targets macOS .app via dir, ZIP and DMG, and keeps Windows/Linux targets declared for later verification', () => {
    expect(cfg.mac.target.map((t: { target: string }) => t.target).sort()).toEqual(['dir', 'dmg', 'zip']);
    expect(cfg.win.target).toBeDefined();
    expect(cfg.linux.target).toBeDefined();
    expect(cfg.directories.output).toBe('release');
  });
  it('main entry points to the built main process', () => {
    expect(json(path.join(ROOT, 'package.json')).main).toBe('dist/electron/main.cjs');
  });
  it('the packaging output directory is git-ignored', () => {
    const lines = fs.readFileSync(path.join(REPO, '.gitignore'), 'utf8').split(/\r?\n/);
    expect(lines).toContain(`apps/studio/${cfg.directories.output}/`);
  });
});

describe('human-run build verification script', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/verify-build.mjs'), 'utf8');
  it('prints only check names and markers, never file contents', () => {
    const logs = [...src.matchAll(/console\.(log|error)\(([^;]*)\);/g)].map((m) => m[2]!);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatch(/^`\$\{ok \? 'PASS' : 'FAIL'\}  \$\{name\}`$/);
    expect(logs[1]).toMatch(/PHANTOM_STUDIO_BUILD_VERIFY_OK/);
    expect(src).not.toMatch(/process\.stdout|writeFileSync|appendFileSync|rmSync|from 'node:child_process'|from 'child_process'|spawn\(|exec\(/);
  });
  it('checks the approved PNG digests', () => {
    for (const original of Object.values(COPIES)) expect(src, original).toContain(APPROVED[original]);
    expect(src).toMatch(/pngs\.length === Object\.keys\(APPROVED\)\.length/);
  });
});

describe('documentation matches the build', () => {
  it('no document refers to the retired ESM entry dist/electron/main.js', () => {
    const docs = [path.join(ROOT, 'README.md'), ...fs.readdirSync(path.join(ROOT, 'docs')).map((f) => path.join(ROOT, 'docs', f))];
    for (const f of docs) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/dist\/electron\/main\.js\b/);
  });
});
