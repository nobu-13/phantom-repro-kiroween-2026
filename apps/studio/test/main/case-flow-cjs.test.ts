// HD-0023 T4: the case flow adapter, bundled exactly as the main process is bundled (scripts/build.mjs: Vite SSR,
// CommonJS, Node built-ins external, everything else inlined), initialises and runs in CommonJS. The bundle is built in
// memory (nothing is written to dist/), loaded from a fresh temporary directory with require, and run on the bundled
// synthetic case. No Electron, Candidate, reference, VM or guest is started; the flow only plans.
import fs from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const STUDIO = path.resolve(import.meta.dirname, '../..');
const REPO = path.resolve(STUDIO, '../..');
const nodeExternals = ['electron', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)];
let code = '';
let dir = '';
let adapter: {
  generateCaseFlow: (caseId: unknown, root: { ok: true; root: string } | { ok: false; code: string }) => { kind: string; view?: any; code?: string };
  repositoryRootOf: (appPath: string, isPackaged: boolean) => { ok: boolean; root?: string; code?: string };
};

beforeAll(async () => {
  // The main-process options of scripts/build.mjs, with the adapter as the entry and the output kept in memory.
  const out = await build({
    root: STUDIO,
    configFile: false,
    logLevel: 'silent',
    publicDir: false,
    build: {
      write: false,
      target: 'node22',
      minify: false,
      sourcemap: false,
      ssr: path.join(STUDIO, 'src/main/case-flow-adapter.ts'),
      rolldownOptions: { external: nodeExternals, output: { format: 'cjs', entryFileNames: 'case-flow-adapter.cjs' } },
    },
    ssr: { noExternal: true, target: 'node' },
  });
  const outputs = (Array.isArray(out) ? out : [out]) as { output: { type: string; code?: string; fileName: string }[] }[];
  const chunk = outputs.flatMap((o) => o.output).find((o) => o.type === 'chunk' && o.fileName === 'case-flow-adapter.cjs');
  code = chunk?.code ?? '';
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-studio-cjs-')));
  const file = path.join(dir, 'case-flow-adapter.cjs');
  fs.writeFileSync(file, code, { flag: 'wx', mode: 0o600 });
  adapter = createRequire(path.join(dir, 'index.cjs'))(file);
}, 120_000);

afterAll(() => {
  if (dir !== '') fs.rmSync(dir, { recursive: true, force: true });
});

describe('CommonJS bundle of the case flow adapter', () => {
  it('is CommonJS, inlines the product modules and leaves only Node built-ins external', () => {
    expect(code.length).toBeGreaterThan(10_000);
    expect(code).toMatch(/exports\.generateCaseFlow|exports, "generateCaseFlow"|generateCaseFlow/);
    const required = [...code.matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1]!);
    for (const r of required) expect(nodeExternals, r).toContain(r);
    expect(required).not.toContain('electron');
    // No module-level `new URL(..., import.meta.url)` survives: the case flow evaluates no file URL at initialisation.
    expect(code).not.toMatch(/^(const|let|var) [A-Za-z_$]+ = new URL\(/m);
  });
  it('initialises under require and runs the real case flow from the repository root: T2 digests, 24 trials NOT_RUN', () => {
    const root = adapter.repositoryRootOf(STUDIO, false);
    expect(root).toEqual({ ok: true, root: REPO });
    const r = adapter.generateCaseFlow('candy-counter', root as { ok: true; root: string });
    expect(r.kind).toBe('generated');
    expect(r.view.candidates.P0.candidateDigest).toBe('sha256:67ffc633fc4aa77de6af1d78535105e01a4dea69bd01682dce1c2273c78c8bb1');
    expect(r.view.candidates.P1.candidateDigest).toBe('sha256:7116763ee6bed0f2f98443a755b5c65d11fd82a5013c59343cc552ff12ab3737');
    expect(r.view.plan.trials).toHaveLength(24);
    expect([r.view.executable, r.view.executionStatus, r.view.verdict]).toEqual([false, 'NOT_RUN', 'NONE']);
  });
  it('in the bundle a packaged app is still refused, never simulated', () => {
    expect(adapter.generateCaseFlow('candy-counter', adapter.repositoryRootOf(STUDIO, true) as never)).toEqual({ kind: 'unavailable', code: 'case_flow_unavailable_in_packaged_app' });
  });
});
