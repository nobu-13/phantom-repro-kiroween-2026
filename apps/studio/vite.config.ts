// Renderer build. Everything is emitted as local files under dist/renderer and loaded through app://studio.
// assetsInlineLimit 0: no data: URLs (the Content Security Policy allows only 'self').
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(root, 'src/renderer'),
  base: './',
  publicDir: false,
  plugins: [react()],
  build: {
    outDir: path.join(root, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome140',
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 2048,
  },
  server: { fs: { strict: true } },
});
