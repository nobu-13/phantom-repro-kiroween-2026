// Builds Phantom Studio into dist/ with Vite (in process; no child process, no network):
//   dist/electron/main.cjs     main process (CommonJS, so pre-ready code runs before `ready`), Verifier and
//                              Synthetic Bundle reader bundled in
//   dist/electron/preload.cjs  sandboxed preload (CommonJS, only `electron` is external)
//   dist/renderer/             renderer (React), all assets local, nothing inlined as data: URLs
// Usage: node scripts/build.mjs [--renderer-only]
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const rendererOnly = process.argv.includes('--renderer-only');
const nodeExternals = ['electron', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)];

const common = { root, configFile: false, logLevel: 'warn', publicDir: false };

if (!rendererOnly) {
  await build({
    ...common,
    build: {
      outDir: path.join(root, 'dist/electron'),
      emptyOutDir: true,
      target: 'node22',
      minify: false,
      sourcemap: false,
      ssr: path.join(root, 'src/main/main.ts'),
      rolldownOptions: { external: nodeExternals, output: { format: 'cjs', entryFileNames: 'main.cjs' } },
    },
    ssr: { noExternal: true, target: 'node' },
  });
  await build({
    ...common,
    build: {
      outDir: path.join(root, 'dist/electron'),
      emptyOutDir: false,
      target: 'node22',
      minify: false,
      sourcemap: false,
      ssr: path.join(root, 'src/preload/preload.ts'),
      rolldownOptions: { external: ['electron'], output: { format: 'cjs', entryFileNames: 'preload.cjs' } },
    },
    ssr: { noExternal: true, target: 'node' },
  });
}

await build({ configFile: path.join(root, 'vite.config.ts'), logLevel: 'warn' });
console.log(`PHANTOM_STUDIO_BUILD_OK ${rendererOnly ? 'renderer' : 'main+preload+renderer'}`);
