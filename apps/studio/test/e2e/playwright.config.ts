// Playwright launch tests for Phantom Studio (authorization item studio_electron_launch_tests).
// HUMAN-RUN ONLY: these tests start Electron. They are excluded from `vitest run` and from CI.
// Requires PHANTOM_STUDIO_E2E_WORKSPACE from `node test/e2e/prepare-workspace.ts`; every output (Playwright
// results, screenshots, saved drafts, Electron user data) goes into that temporary workspace, never into the
// repository or the real user data directory.
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

const workspace = process.env.PHANTOM_STUDIO_E2E_WORKSPACE ?? '';
if (!path.isAbsolute(workspace) || !fs.existsSync(path.join(workspace, '.phantom-studio-e2e-workspace')))
  throw new Error('PHANTOM_STUDIO_E2E_WORKSPACE must name a workspace made by test/e2e/prepare-workspace.ts');

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.e2e\.ts$/,
  timeout: 60_000,
  retries: 0,
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  outputDir: path.join(workspace, 'playwright-output'),
  use: { trace: 'off', screenshot: 'off', video: 'off' },
});
