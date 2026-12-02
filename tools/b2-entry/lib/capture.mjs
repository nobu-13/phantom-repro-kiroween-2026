#!/usr/bin/env node
// Controller-side bounded stream capture (run by the root controller with the pinned Node.js, outside the unit).
// Stores at most <cap> bytes of stdin in <file>, keeps reading (the target never blocks), and writes the exact
// total byte count to <file>.total. usage: capture.mjs <cap-bytes> <file>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function capture(input, cap, file) {
  if (!Number.isSafeInteger(cap) || cap < 0) throw new Error('cap');
  const fd = fs.openSync(file, 'w', 0o600); let stored = 0, total = 0;
  try {
    for await (const chunk of input) {
      total += chunk.length;
      if (stored < cap) { const k = Math.min(cap - stored, chunk.length); fs.writeSync(fd, chunk, 0, k); stored += k; }
    }
  } finally { fs.closeSync(fd); }
  fs.writeFileSync(`${file}.total`, `${total}\n`, { mode: 0o600 });
  return { stored, total };
}

// Main-module detection through realpath (a /var -> /private/var style symlink must not silently skip the CLI).
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  capture(process.stdin, Number(process.argv[2]), process.argv[3]).catch(() => process.exit(1));
}
