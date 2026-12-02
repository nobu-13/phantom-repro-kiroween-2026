// Static boundary of the Studio source. A source scan cannot prove the absence of every indirect path; it fixes
// what each layer may import and call, and fails when a forbidden capability appears.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.join(import.meta.dirname, '../..');
const SRC = path.join(ROOT, 'src');

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}
const read = (f: string) => fs.readFileSync(f, 'utf8');
const rel = (f: string) => path.relative(ROOT, f);
const layer = (name: string) => files(path.join(SRC, name));
const importsOf = (src: string) => [...src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'([^']+)'|^\s*import\s+'([^']+)'/gm)].map((m) => (m[1] ?? m[2])!);

const EVERYWHERE_FORBIDDEN: readonly RegExp[] = [
  /child_process/,
  /\bspawn\s*\(|\bexecFile\s*\(|\bexecSync\s*\(|\bfork\s*\(/,
  /node:(net|http|https|http2|dgram|dns|tls|vm|worker_threads|cluster|inspector)\b/,
  /\beval\s*\(/,
  /new\s+Function\s*\(/,
  /shell\.openExternal|openExternal\s*\(/,
  /nodeIntegration:\s*true|contextIsolation:\s*false|sandbox:\s*false|webSecurity:\s*false|allowRunningInsecureContent:\s*true|webviewTag:\s*true/,
  /runner-controller/,
  /limactl|\blima\b/i,
  /autoUpdater|electron-updater|crashReporter/,
  /\bnet\.request\b|\bnet\.fetch\b/,
  /process\.env/,
  /dangerouslySetInnerHTML|innerHTML\s*=/,
  /candidate-generator|generateCandidate/i,
];

const MAIN_ALLOWED = /^(electron|node:fs|node:os|node:path|node:crypto|\.\/[a-z-]+\.ts|\.\.\/shared\/[a-z-]+\.ts|\.\.\/\.\.\/\.\.\/\.\.\/packages\/verifier-core\/src\/index\.ts|\.\.\/\.\.\/\.\.\/\.\.\/packages\/synthetic-cli\/src\/bundle\.ts)$/;
const CASE_FLOW_IMPORTER = 'src/main/case-flow-adapter.ts';
const CASE_FLOW_SPECIFIER = '../../../../packages/synthetic-cli/src/case-flow.ts';
function mainImportViolations(file: string, source: string): string[] {
  return importsOf(source).filter((spec) => !MAIN_ALLOWED.test(spec) && !(file === CASE_FLOW_IMPORTER && spec === CASE_FLOW_SPECIFIER));
}

describe('every source file', () => {
  const all = files(SRC);
  it('exists', () => expect(all.length).toBeGreaterThan(30));
  for (const f of all)
    it(`${rel(f)} has no forbidden capability`, () => {
      const s = read(f);
      for (const p of EVERYWHERE_FORBIDDEN) expect(s, `${rel(f)} ${p}`).not.toMatch(p);
      // No remote URL other than the SVG/XML namespaces.
      for (const url of s.match(/https?:\/\/[^\s'"`)]+/g) ?? []) expect(url, rel(f)).toMatch(/^http:\/\/www\.w3\.org\//);
    });
});

describe('renderer', () => {
  const renderer = layer('renderer');
  it('never imports Node.js, Electron, the bundle reader or the Verifier engine', () => {
    for (const f of renderer)
      for (const spec of importsOf(read(f))) {
        expect(spec, rel(f)).not.toMatch(/^node:|^electron$|^fs$|^path$|^os$/);
        expect(spec, rel(f)).not.toMatch(/synthetic-cli|verifier-core\/src\/(index|report|gates|finalize|correspondence|delta|control|axis-layer)/);
        expect(spec, rel(f)).not.toMatch(/\/main\//);
      }
  });
  it('uses no network or storage API', () => {
    for (const f of renderer) expect(read(f), rel(f)).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|navigator\.sendBeacon|window\.open\s*\(/);
  });
  it('never assigns an overallVerdict or builds a BundleView itself', () => {
    for (const f of renderer) {
      const s = read(f);
      expect(s, rel(f)).not.toMatch(/overallVerdict\s*[:=]\s*['"`]/);
      expect(s, rel(f)).not.toMatch(/verdict\s*=\s*['"`](PASS|FAIL|UNVERIFIED)/);
    }
  });
  it('shows the PASS artwork from exactly one component, guarded by the PASS gate', () => {
    const users = renderer.filter((f) => read(f).includes('verification-pass.png'));
    expect(users.map(rel)).toEqual(['src/renderer/components/characters/Characters.tsx']);
    const panel = read(path.join(SRC, 'renderer/components/evidence/VerificationPanel.tsx'));
    expect(panel).toMatch(/mayShowPassArtwork\(session\) \? <VerificationPassCharacter/);
    expect(read(path.join(SRC, 'renderer/components/characters/Characters.tsx'))).toMatch(/if \(status !== 'PASS'\) return null;/);
  });
});

describe('preload', () => {
  it('imports only electron and its own API module, and exposes one object', () => {
    const preload = read(path.join(SRC, 'preload/preload.ts'));
    expect(importsOf(preload).sort()).toEqual(['./api.ts', 'electron']);
    expect([...preload.matchAll(/exposeInMainWorld\(/g)]).toHaveLength(1);
    expect(preload).toMatch(/exposeInMainWorld\('phantomStudio', buildStudioApi\(\(channel, \.\.\.args\) => ipcRenderer\.invoke\(channel, \.\.\.args\)\)\)/);
    expect(preload).not.toMatch(/ipcRenderer\.(on|send|sendSync|postMessage|addListener)\b/);
    expect(importsOf(read(path.join(SRC, 'preload/api.ts'))).every((s) => s.startsWith('../shared/'))).toBe(true);
  });
});

describe('main process', () => {
  const main = layer('main');
  it('imports only Electron, fs/os/path/crypto, its own modules, shared modules, the Verifier public API and the bundle reader', () => {
    for (const f of main) expect(mainImportViolations(rel(f), read(f)), rel(f)).toEqual([]);
  });
  // HD-0023 T4 addendum (changed rule, reported): exactly one file, src/main/case-flow-adapter.ts, may import exactly
  // one more module, the product case flow. No other file may import it, and no other package module is allowed.
  it('only the case flow adapter imports the case flow, and it imports nothing else from the packages', () => {
    const adapter = read(path.join(SRC, 'main/case-flow-adapter.ts'));
    expect(importsOf(adapter).filter((s) => s.includes('packages/'))).toEqual([CASE_FLOW_SPECIFIER]);
    for (const f of files(SRC)) if (rel(f) !== CASE_FLOW_IMPORTER) expect(importsOf(read(f)), rel(f)).not.toContain(CASE_FLOW_SPECIFIER);
    expect(read(path.join(SRC, 'main/main.ts'))).toMatch(/caseFlow: \(caseId\) => generateCaseFlow\(caseId, repositoryRootOf\(APP_ROOT, app\.isPackaged\)\),/);
  });
  it('T4 boundary negatives: unapproved package modules, other importers, process, network and dynamic loading are refused', () => {
    const bad: [string, string][] = [
      [CASE_FLOW_IMPORTER, "import { x } from '../../../../packages/runner-controller/src/candidate-executor.ts';"],
      [CASE_FLOW_IMPORTER, "import { x } from '../../../../packages/runner-controller/src/lima-backend.ts';"],
      [CASE_FLOW_IMPORTER, "import { x } from '../../../../packages/runner-controller/src/execution-gate.ts';"],
      [CASE_FLOW_IMPORTER, "import * as r from '../../../../packages/runner-controller/src/index.ts';"],
      [CASE_FLOW_IMPORTER, "import { x } from '../../../../packages/runner-controller/src/case-intake.ts';"],
      [CASE_FLOW_IMPORTER, "import * as g from '../../../../packages/candidate-generator/src/index.ts';"],
      [CASE_FLOW_IMPORTER, "import { x } from '../../../../packages/candidate-generator/src/phantom-engine.ts';"],
      [CASE_FLOW_IMPORTER, "import { main } from '../../../../packages/synthetic-cli/src/cli.ts';"],
      [CASE_FLOW_IMPORTER, "import { spawn } from 'node:child_process';"],
      [CASE_FLOW_IMPORTER, "import net from 'node:net';"],
      [CASE_FLOW_IMPORTER, "const m = await import('../../../../packages/synthetic-cli/src/case-flow.ts');"],
      ['src/main/ipc-handlers.ts', `import { runCaseFlowFrom } from '${CASE_FLOW_SPECIFIER}';`],
      ['src/main/main.ts', `import { runCaseFlowFrom } from '${CASE_FLOW_SPECIFIER}';`],
      ['src/main/bundle-adapter.ts', `import { runCaseFlowFrom } from '${CASE_FLOW_SPECIFIER}';`],
    ];
    for (const [file, source] of bad) {
      const v = [...mainImportViolations(file, source), ...EVERYWHERE_FORBIDDEN.filter((p) => p.test(source)).map(String), ...(/\bimport\s*\(/.test(source) ? ['dynamic import'] : [])];
      expect(v.length, `${file}: ${source}`).toBeGreaterThan(0);
    }
    expect(mainImportViolations(CASE_FLOW_IMPORTER, `import { runCaseFlowFrom } from '${CASE_FLOW_SPECIFIER}';`)).toEqual([]);
    // The renderer still cannot reach the case flow (or any package), even through shared modules.
    for (const f of [...layer('renderer'), ...layer('shared')]) expect(importsOf(read(f)).some((s) => /synthetic-cli|runner-controller|candidate-generator/.test(s)), rel(f)).toBe(false);
  });
  it('registers IPC only through ipcMain.handle with the guarded handler map', () => {
    const s = read(path.join(SRC, 'main/main.ts'));
    expect(s).not.toMatch(/ipcMain\.on\(|ipcMain\.once\(|ipcMain\.handleOnce\(/);
    expect([...s.matchAll(/ipcMain\.handle\(/g)]).toHaveLength(1);
    expect(s).toMatch(/setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
    expect(s).toMatch(/will-navigate/);
    expect(s).toMatch(/app\.enableSandbox\(\)/);
    expect(s).toMatch(/setPermissionRequestHandler/);
    expect(s).not.toMatch(/loadURL\((?!APP_ENTRY_URL)/);
    expect(s).not.toMatch(/loadFile\(/);
    // CommonJS entry: everything before `ready` runs synchronously (Electron ESM caveat).
    expect(read(path.join(ROOT, 'scripts/build.mjs'))).toMatch(/format: 'cjs', entryFileNames: 'main\.cjs'/);
    expect(s).not.toMatch(/import\.meta/);
    // The test user-data switch is validated before use and refusal exits instead of falling back.
    expect(s).toMatch(/resolveTestUserData\(app\.commandLine\.getSwitchValue\(TEST_USER_DATA_SWITCH\), os\.tmpdir\(\), app\.isPackaged\)/);
    expect(s).toMatch(/app\.exit\(2\)/);
  });
  it('writes files only in the draft handler and the settings store', () => {
    for (const f of main) {
      const writes = read(f).match(/writeFileSync|renameSync|rmSync|mkdirSync|appendFileSync|copyFileSync|unlinkSync/g) ?? [];
      if (writes.length > 0) expect(['src/main/ipc-handlers.ts', 'src/main/settings-store.ts']).toContain(rel(f));
    }
    expect(read(path.join(SRC, 'main/bundle-adapter.ts'))).not.toMatch(/writeFile|rmSync|renameSync|mkdirSync/);
  });
});

describe('responsive layout (static; no rendering engine)', () => {
  const css = (f: string) => read(path.join(SRC, 'renderer/styles', f));
  it('Phantom Studio keeps three columns in a fixed-height row down to the 1024 px window, one column only below', () => {
    const s = css('screens.css');
    expect(s).toMatch(/\.screen--studio \{[^}]*--studio-top: clamp\(330px, calc\(100vh - 448px\), 640px\)/);
    expect(s).toMatch(/grid-template-rows: var\(--studio-top\) auto;[\s\S]*?'reference center verification'[\s\S]*?'evidence evidence evidence'/);
    expect(s).toMatch(/@media \(max-width: 1180px\) \{\s*\.screen--studio \{[^}]*--studio-top[\s\S]*?grid-template-columns: minmax\(0, 1fr\) minmax\(0, 0\.9fr\) minmax\(0, 1fr\)/);
    expect(s).toMatch(/@media \(max-width: 900px\)[\s\S]*?'center' 'verification' 'reference' 'evidence'/);
    expect(s).not.toMatch(/\.studio__(reference|verification|evidence|actions)\s*\{[^}]*display:\s*none/);
  });
  it('fixed-height panels scroll inside, are keyboard-focusable, and the phantom fills its cell', () => {
    expect(css('components.css')).toMatch(/\.panel__body--scroll \{[^}]*overflow-y: auto/);
    expect(read(path.join(SRC, 'renderer/components/ui/Panel.tsx'))).toMatch(/panel__body--scroll" tabIndex=\{0\}/);
    for (const f of ['ReferencePanel.tsx', 'VerificationPanel.tsx']) expect(read(path.join(SRC, 'renderer/components/evidence', f))).toMatch(/id="(reference|verification)-panel" scroll>/);
    expect(css('screens.css')).toMatch(/\.phantom__image \{[^}]*height: 100%;[^}]*object-fit: contain;/);
  });
  // WP-5 Phase 5 (G-18): a scrolling table frame is the containing block of the absolutely positioned screen-reader text
  // inside it, so that text is clipped with the table and never widens the page.
  it('table frames scroll their tables and contain the visually hidden text inside them', () => {
    const block = /\.table-wrap \{([^}]*)\}/.exec(css('components.css'))?.[1] ?? '';
    expect(block).toMatch(/position: relative;/);
    expect(block).toMatch(/overflow: auto;/);
    expect(read(path.join(SRC, 'renderer/components/ui/Data.tsx'))).toMatch(/<div className="table-wrap" tabIndex=\{0\} role="region"/);
  });
  it('notifications are an in-flow dock, never an overlay', () => {
    const c = css('components.css');
    const block = /\.toast-region \{([^}]*)\}/.exec(c)?.[1] ?? '';
    expect(block).not.toMatch(/position:\s*(fixed|absolute|sticky)/);
    expect(block).toMatch(/max-height: 120px;[\s\S]*overflow-y: auto/);
    const app = read(path.join(SRC, 'renderer/App.tsx'));
    expect(app.indexOf('</main>')).toBeLessThan(app.indexOf('<ToastRegion'));
    expect(app.indexOf('<ToastRegion')).toBeLessThan(app.lastIndexOf('</div>'));
  });
  // WP-5 round 4 (screenshots of the 27/27 run): three layout defects, each pinned here because happy-dom has no
  // layout engine; the GUI suite covers the rendered result.
  it('in short windows only older informational notifications are hidden; problems always stay visible', () => {
    const c = css('components.css');
    const short = /@media \(max-height: 760px\) \{([\s\S]*?)\n\}/.exec(c)?.[1] ?? '';
    expect(short).toMatch(/\.toast-region__list > \.toast--info:not\(:last-child\),\s*\.toast-region__list > \.toast--positive:not\(:last-child\) \{\s*display: none;/);
    expect(short).not.toMatch(/toast--(negative|caution)/);
    expect(short).not.toMatch(/\.toast-region \{/);
  });
  it('the scroll bar of the main area never moves the layout (its space is always reserved)', () => {
    expect(/\.app__main \{([^}]*)\}/.exec(css('layout.css'))?.[1] ?? '').toMatch(/overflow: auto;[\s\S]*scrollbar-gutter: stable;/);
  });
  it('the verdict character casts no filter shadow that the scrolling panel body would cut into a hard edge', () => {
    const block = /\.verification-art__image \{([^}]*)\}/.exec(css('screens.css'))?.[1] ?? '';
    expect(block).toMatch(/object-fit: contain;/);
    expect(block).not.toMatch(/(^|\s)filter:/);
    expect(/\.verification-art__glow \{([^}]*)\}/.exec(css('screens.css'))?.[1] ?? '').toMatch(/position: absolute;\s*inset: 15% 5% 5%;/);
  });
  it('headers carry the evidence labels in flow (no absolute top bar, no padding hack)', () => {
    const l = css('layout.css');
    expect(l).not.toMatch(/\.topbar/);
    expect(l).not.toMatch(/padding-right: 420px/);
    expect(read(path.join(SRC, 'renderer/screens/ScreenHeader.tsx'))).toMatch(/<EvidenceLabels/);
  });
  it('sticky form actions never hide focused fields or their labels, and nothing shows through the bar', () => {
    expect(css('layout.css')).toMatch(/\.app__main:has\(\.form-actions\) \{\s*scroll-padding-top: 72px;\s*scroll-padding-bottom: 136px;/);
    const bar = /\.form-actions \{([^}]*)\}/.exec(css('screens.css'))?.[1] ?? '';
    expect(bar).toMatch(/position: sticky;/);
    expect(bar).toMatch(/background: var\(--color-panel-sunken\);/);
    expect(bar).not.toMatch(/background: rgba/);
  });
  it('workflow steps switch to a vertical checklist in a narrow frame (no overlapping labels)', () => {
    const s = css('screens.css');
    expect(s).toMatch(/\.stepper-frame \{[^}]*container: stepper \/ inline-size;/);
    const narrow = /@container stepper \(max-width: 599px\) \{([\s\S]*?)\n\}/.exec(s)?.[1] ?? '';
    expect(narrow).toMatch(/\.stepper \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
    expect(narrow).toMatch(/\.stepper__step \{[^}]*grid-template-columns: 22px minmax\(0, 1fr\) auto;/);
    expect(narrow).toMatch(/\.stepper__label \{[^}]*overflow-wrap: anywhere;/);
    expect(narrow).not.toMatch(/display:\s*none/);
    expect(read(path.join(SRC, 'renderer/components/evidence/WorkflowStepper.tsx'))).toMatch(/<div className="stepper-frame">\s*<ol className="stepper" aria-label="Workflow steps">/);
  });
  // WP-5 Phase 2 (HD-C2): the Studio Evidence panel is a summary. The verdict line stays on the panel header line (above
  // the fold), the body links to the Evidence screen, and every detail the panel's tabs held is reachable there.
  it('the Studio Evidence summary is on the panel header line, and every detail is one link away on the Evidence screen', () => {
    const panel = read(path.join(SRC, 'renderer/components/evidence/EvidencePanel.tsx'));
    expect(panel.indexOf('<EvidenceSummary')).toBeGreaterThan(panel.indexOf('actions={'));
    expect(panel.indexOf('<EvidenceSummary')).toBeLessThan(panel.indexOf('{view ? ('));
    expect(panel).not.toMatch(/<Tabs\b/);
    expect(panel).toMatch(/onClick=\{onOpenEvidence\}>\s*Open full Evidence view/);
    expect(css('screens.css')).toMatch(/\.studio__evidence \.panel__header \{\s*flex-wrap: wrap;/);
    const evidence = read(path.join(SRC, 'renderer/screens/EvidenceScreen.tsx'));
    for (const id of ['summary', 'trials', 'records', 'integrity', 'metadata', 'limits', 'share']) expect(evidence, id).toMatch(new RegExp(`id: '${id}'`));
    for (const view of ['<BundleFiles', '<ComparisonTable', '<LocalComparisonTable', 'traceText', '<ProvenanceMeta', '<DigestTable', '<RunRecordOverview', '<RunRecordTable', '<IntegrityList'])
      expect(evidence, view).toContain(view);
  });
  it('scenery behind headings and buttons is dimmed and buttons are opaque (approved PNGs untouched)', () => {
    const c = css('components.css');
    expect(/\.button--ghost \{([^}]*)\}/.exec(c)?.[1]).toMatch(/background: var\(--color-panel-sunken\);/);
    expect(/\.locked-actions__summary \{([^}]*)\}/.exec(c)?.[1]).toMatch(/background: var\(--color-panel-sunken\);/);
    const b = read(path.join(SRC, 'renderer/components/decor/Backdrop.tsx'));
    const opacity = (re: RegExp) => Number(re.exec(b)?.[1] ?? 'NaN');
    expect(opacity(/fill="url\(#pd-moonglow\)" opacity="([\d.]+)"/)).toBeLessThanOrEqual(0.5);
    expect(opacity(/fill="url\(#pd-moon\)" opacity="([\d.]+)"/)).toBeLessThanOrEqual(0.7);
    expect(opacity(/fill="#120720" opacity="([\d.]+)"/)).toBeLessThanOrEqual(0.5);
    expect(opacity(/fill="#0d0518" opacity="([\d.]+)"/)).toBeLessThanOrEqual(0.6);
    expect(/\.backdrop__lantern \{([^}]*)\}/.exec(css('layout.css'))?.[1]).toMatch(/opacity: 0\.55;/);
  });
  it('the sidebar collapses to icons below 1180px and keeps labels for assistive technology', () => {
    const s = css('layout.css');
    expect(s).toMatch(/@media \(max-width: 1180px\)[\s\S]*?--sidebar-width: 76px[\s\S]*?\.sidebar__item span[\s\S]*?clip: rect\(0 0 0 0\)/);
    expect(read(path.join(SRC, 'renderer/components/layout/Sidebar.tsx'))).toMatch(/title=\{item\.label\}/);
  });
  it('the window minimum width is at least the narrowest designed layout', () => {
    expect(read(path.join(SRC, 'main/security.ts'))).toMatch(/minWidth: 1024/);
  });
});

describe('e2e scaffolding', () => {
  it('is the only place that may launch Electron and is excluded from unit runs', () => {
    const config = read(path.join(ROOT, 'vitest.config.ts'));
    for (const m of config.matchAll(/include: \[([^\]]*)\]/g)) expect(m[1]).not.toMatch(/e2e/);
    for (const f of files(SRC)) expect(read(f), rel(f)).not.toMatch(/_electron|@playwright\/test/);
  });
});
