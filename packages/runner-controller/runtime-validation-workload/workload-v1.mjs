// PHANTOM REPRO Stage 2B synthetic runtime-validation workload v1 (WP3, HD-0001 runtime_validation_workload_authoring).
// Written for RUNTIME_VALIDATION_1VM only: not a Candidate template, not the reference application, no dependency.
// It is run only inside the unit of the one Stage 2B VM by the guest Runner Agent (WP4), never on the host and never by
// Kiro. Contract: src/runtime-validation-workload.ts (identity, digest, expected output, limits, outcome rules).
//
// Deterministic: no input (no argv, no environment, no stdin), no clock, no randomness. Four fixed phases:
//   compute  100000 chained SHA-256 rounds from a fixed seed
//   memory   a 64 MiB buffer filled with a fixed 256-byte pattern (every page touched), hashed
//   disk     the first 8 MiB of that buffer written once to /tmp (the unit tmpfs), fsync'd, read back, hashed, removed
//   network  the network interfaces visible to the process must be exactly the loopback (no packet is sent)
// Output: exactly one JSON line on stdout; nothing on stderr. Exit 0 = PASS, 1 = FAIL (a phase differed), 2 = ERROR.
import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

const FORMAT = 'phantom-repro/runtime-validation-workload-result/v1';
const WORKLOAD_ID = 'phantom-repro/runtime-validation-workload/v1';
const COMPUTE_ROUNDS = 100000;
const MEMORY_BYTES = 64 * 1024 * 1024;
const DISK_BYTES = 8 * 1024 * 1024;
const DISK_PATH = '/tmp/phantom-rv-workload-v1.bin';
const EXPECTED = {
  compute: '1343f7254eb29a187d2aa0721c0a21959b3f55b8e77f1d79bfeb65f734e5fea2',
  memory: '32536dd2c8afe50a94da27539b8d81f550798933c04e2022f4264bcc85c587c8',
  disk: 'ff52dbbea5d2d232eb62161ff199421bb3568b0da4c12a96700664dcea699d50',
  interfaces: ['lo'],
};

const sha = (bytes) => createHash('sha256').update(bytes).digest();

function compute() {
  let h = sha(Buffer.from(WORKLOAD_ID, 'utf8'));
  for (let i = 0; i < COMPUTE_ROUNDS; i += 1) h = sha(h);
  return h.toString('hex');
}

function memory() {
  const pattern = Buffer.alloc(256);
  let p = sha(Buffer.from(`${WORKLOAD_ID}/memory`, 'utf8'));
  for (let i = 0; i < 8; i += 1) {
    p.copy(pattern, i * 32);
    p = sha(p);
  }
  const buffer = Buffer.alloc(MEMORY_BYTES);
  buffer.fill(pattern);
  return { buffer, digest: sha(buffer).toString('hex') };
}

function disk(buffer) {
  const bytes = buffer.subarray(0, DISK_BYTES);
  const fd = openSync(DISK_PATH, 'wx', 0o600);
  try {
    let off = 0;
    while (off < bytes.length) off += writeSync(fd, bytes, off, bytes.length - off);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const back = readFileSync(DISK_PATH);
  unlinkSync(DISK_PATH);
  return sha(back).toString('hex');
}

function network() {
  return Object.keys(networkInterfaces()).sort();
}

function main() {
  const failures = [];
  const c = compute();
  if (c !== EXPECTED.compute) failures.push('compute_digest_mismatch');
  const m = memory();
  if (m.digest !== EXPECTED.memory) failures.push('memory_digest_mismatch');
  const d = disk(m.buffer);
  if (d !== EXPECTED.disk) failures.push('disk_digest_mismatch');
  const n = network();
  if (n.join(',') !== EXPECTED.interfaces.join(',')) failures.push('network_interfaces_not_loopback_only');
  const result = {
    format: FORMAT,
    workload: WORKLOAD_ID,
    status: failures.length === 0 ? 'PASS' : 'FAIL',
    phases: {
      compute: { rounds: COMPUTE_ROUNDS, sha256: c },
      memory: { bytes: MEMORY_BYTES, sha256: m.digest },
      disk: { bytes: DISK_BYTES, sha256: d },
      network: { interfaces: n },
    },
    failures,
  };
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = failures.length === 0 ? 0 : 1;
}

try {
  main();
} catch (error) {
  const code = error instanceof Error ? error.code : undefined;
  const name = typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : 'exception';
  process.stdout.write(`${JSON.stringify({ format: FORMAT, workload: WORKLOAD_ID, status: 'ERROR', failures: [`error:${name}`] })}\n`);
  process.exitCode = 2;
}
