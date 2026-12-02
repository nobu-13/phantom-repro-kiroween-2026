#!/usr/bin/env node
// EC-01 architecture check without executing the binary: the ELF header of the archived bin/node must be
// ELF64, little-endian, e_machine EM_AARCH64 (183). Reads the header from stdin (tar -xzOf ... | elf.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function elfIdentity(buf) {
  if (!buf || buf.length < 20) return 'ELF_TRUNCATED';
  if (buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) return 'NOT_ELF';
  if (buf[4] !== 2) return 'NOT_ELF64';
  if (buf[5] !== 1) return 'NOT_LITTLE_ENDIAN';
  const machine = buf.readUInt16LE(18);
  if (machine === 183) return 'ELF64_LE_AARCH64';
  if (machine === 62) return 'ELF64_LE_X86_64';
  return 'ELF64_LE_OTHER';
}

// Main-module detection through realpath (a /var -> /private/var style symlink must not silently skip the CLI).
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const chunks = []; let n = 0;
  process.stdin.on('data', (c) => { if (n < 64) { chunks.push(c); n += c.length; } });
  process.stdin.on('end', () => {
    const id = elfIdentity(Buffer.concat(chunks).subarray(0, 64));
    console.log(id);
    process.exit(id === 'ELF64_LE_AARCH64' ? 0 : 1);
  });
}
