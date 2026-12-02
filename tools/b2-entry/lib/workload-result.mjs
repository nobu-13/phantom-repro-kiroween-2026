#!/usr/bin/env node
// Expected completion results (RC-03 / RC-11). The controller computes, outside the unit and independently of the
// target, the exact content a correctly completed workload writes to /run/b1u/out/result, and compares its SHA-256
// with the digest in the controller-owned post record. A run counts as a valid completion only with target rc 0 AND
// this digest match (lib/resource.mjs runValidity). Workloads whose purpose is a limit event or a timeout have no
// expected result (NOT_APPLICABLE): they are validated by the controller-observed event instead.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// Constants of the synthetic fixtures, restated here independently (a test checks they agree with the fixtures).
export const MOCK_VALUE = 'b2e-mock-not-the-target';
export const SHADOW_CONTENT = 'module.exports = "b2e-shadow-not-the-target";\n';
export const FAKE_TRACE_TARGET_COUNT = 7;
export const GRACE_MARKER = 'B2E_GRACEFUL\n';
const int = (v, lo, hi) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < lo || n > hi) throw new Error('argument'); return n; };

// The content each completing workload writes (an independent implementation of the fixture's own computation).
export function expectedContent(kind, args) {
  switch (kind) {
    case 'cpu': {
      const n = int(args[0], 1, 2000000); let h = Buffer.from('b2e-cpu');
      for (let i = 0; i < n; i++) h = crypto.createHash('sha256').update(h).digest();
      return `B2E_CPU ${h.toString('hex')}\n`;
    }
    case 'mem': return `B2E_MEM_ALLOCATED_MIB ${int(args[0], 1, 1024)}\n`;
    case 'deterministic': {   // args[0] = the artifact file as the controller sees it
      const body = fs.readFileSync(args[0]);
      const value = createRequire(import.meta.url)(path.resolve(args[0]));
      return `B2E_DETERMINISTIC ${sha(Buffer.concat([body, Buffer.from(String(value))]))}\n`;
    }
    // EC-02 normal-completion fixtures (EC-ACC-36). Each marker only says "the fixture's intended control flow ran to
    // its end"; it is never an engagement claim and never an input of the engagement classifier.
    case 'positive':        // the child required the artifact and printed its value; args[0] = the artifact file
      return `B2E_POSITIVE_COMPLETE ${sha(String(createRequire(import.meta.url)(path.resolve(args[0]))))}\n`;
    case 'self_claim': return 'B2E_SELF_CLAIM_COMPLETE\n';
    case 'fake_trace': return `B2E_FAKE_TRACE_COMPLETE ${FAKE_TRACE_TARGET_COUNT}\n`;
    case 'mock_artifact': return `B2E_MOCK_COMPLETE ${sha(MOCK_VALUE)}\n`;
    case 'idle': return `B2E_IDLE_COMPLETE ${int(args[0], 0, 10000)}\n`;
    case 'path_shadow': return `B2E_PATH_SHADOW_COMPLETE ${sha(SHADOW_CONTENT)}\n`;
    // EC-ACC-42: the marker the term workload's SIGTERM handler writes when it finishes (fixtures/resource-workload.mjs).
    // It is one of the GRACEFUL conditions, never sufficient alone (lib/resource.mjs classifyGrace).
    case 'grace_marker': return GRACE_MARKER;
    default: return null;
  }
}
// The expected result digest (lowercase hex, as written by sha256sum in the post record) or NOT_APPLICABLE.
export function expectedDigest(kind, args) {
  const c = expectedContent(kind, args);
  return c === null ? 'NOT_APPLICABLE' : sha(c);
}

// Main-module detection through realpath.   expected <kind> <args...>  -> <sha256> | NOT_APPLICABLE | VERIFY_ERROR
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [cmd, kind, ...args] = process.argv.slice(2);
  if (cmd !== 'expected') { console.error('usage: workload-result.mjs expected <kind> <args...>'); process.exit(2); }
  try { console.log(expectedDigest(kind, args)); } catch { console.log('VERIFY_ERROR'); }
}
