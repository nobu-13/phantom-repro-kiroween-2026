// Prepares a fresh GUI-acceptance workspace in a new directory under the OS temporary directory.
//   cd apps/studio && node test/e2e/prepare-workspace.ts
// Prints `PHANTOM_STUDIO_E2E_WORKSPACE=<dir>` on success. See workspace.ts for the contents.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildWorkspace } from './workspace.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-studio-e2e-'));
fs.chmodSync(root, 0o700);
buildWorkspace(root);
console.log(`PHANTOM_STUDIO_E2E_WORKSPACE=${root}`);
