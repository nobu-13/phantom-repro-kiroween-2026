#!/usr/bin/env node
// RC-08 closed diagnostics (EC-ACC-34). The controller classifies the captured target stderr into a closed token and
// a SHA-256 digest; the raw text never leaves the guest. A strace / listener parse failure is reported as a closed
// reason, the kind of the offending record and its line number, never the record itself.
// Diagnostics are for Human Review only: they are never a limit or timeout cause and never engagement evidence.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const STDERR_SIGNATURES = Object.freeze(['EMPTY', 'MODULE_NOT_FOUND', 'PERMISSION_DENIED', 'SIGNALLED', 'OUT_OF_MEMORY_REPORTED', 'JS_EXCEPTION', 'OTHER']);
export const PARSE_FAILURES = Object.freeze(['NONE', 'LINE_WITHOUT_PID', 'RESUMED_WITHOUT_UNFINISHED', 'UNRESOLVED_UNFINISHED', 'MALFORMED_CALL', 'EMPTY_TRACE', 'LISTENER_GRAMMAR', 'LISTENER_DUPLICATE_DONE']);
export const PARSE_FAILURE_KINDS = Object.freeze(['NONE', 'CALL_RECORD', 'UNFINISHED_RECORD', 'RESUMED_RECORD', 'EXIT_RECORD', 'SIGNAL_RECORD', 'STRACE_MESSAGE', 'BLANK', 'OTHER']);

// targetRc: the controller-observed exit status of the target (integer) or undefined when it did not return.
// Order: an explicit loader / permission / out-of-memory message first, then a signal exit, then emptiness, then
// other shapes.
export function stderrSignature(buf, targetRc) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf ?? ''));
  const text = b.toString('utf8');
  let signature;
  if (/MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|Cannot find module/.test(text)) signature = 'MODULE_NOT_FOUND';
  else if (/EACCES|EPERM|Permission denied|permission denied/.test(text)) signature = 'PERMISSION_DENIED';
  else if (/heap out of memory|ERR_MEMORY_ALLOCATION_FAILED|Allocation failed/.test(text)) signature = 'OUT_OF_MEMORY_REPORTED';
  else if (Number.isSafeInteger(targetRc) && targetRc >= 129 && targetRc <= 192) signature = 'SIGNALLED';
  else if (b.length === 0) signature = 'EMPTY';
  else if (/^\s*(Uncaught )?[A-Z][A-Za-z]*Error\b/m.test(text)) signature = 'JS_EXCEPTION';
  else signature = 'OTHER';
  return { signature, digest: crypto.createHash('sha256').update(b).digest('hex').toUpperCase() };
}

// ---- EC-ACC-50 positive child error diagnostics (closed tokens; never engagement evidence) -------------------------
// Reads only what Node.js itself prints for a system error, in its two standard shapes:
//   message     "Error: EACCES: permission denied, open '/x'"   or   "Error: EACCES: permission denied, uv_cwd"
//   properties  "  code: 'EACCES'"  "  syscall: 'open'"  "  path: '/x'"
// plus the spawn shape "spawnSync /x EACCES". Nothing is inferred beyond those fields: no error record -> UNKNOWN
// (NONE only when the stderr is empty); a message and properties that disagree -> UNKNOWN. The path is reduced to a
// closed class here and never returned. The denied target is named only for EACCES / EPERM.
export const CHILD_ERRNOS = Object.freeze(['EACCES', 'EPERM', 'OTHER', 'UNKNOWN', 'NONE', 'NOT_RUN']);
export const CHILD_SYSCALLS = Object.freeze(['UV_CWD', 'OPEN', 'STAT', 'EXEC', 'OTHER', 'UNKNOWN', 'NONE', 'NOT_RUN']);
export const CHILD_DENIED_TARGETS = Object.freeze(['CWD', 'ARTIFACT_ROOT', 'NODE_RUNTIME', 'OTHER', 'UNKNOWN', 'NONE', 'NOT_RUN']);
const SYSCALL_TOKEN = Object.freeze({ uv_cwd: 'UV_CWD', open: 'OPEN', openat: 'OPEN', stat: 'STAT', lstat: 'STAT', fstat: 'STAT', statx: 'STAT',
  spawn: 'EXEC', spawnSync: 'EXEC', execve: 'EXEC' });
const ARTIFACT_ROOT = '/run/b1u/artifact', NODE_RUNTIME = '/opt/b2e/node';
function pathClass(p) {
  if (typeof p !== 'string' || !p.startsWith('/') || p.split('/').some((s) => s === '..' || s === '.')) return 'UNKNOWN';
  const under = (root) => p === root || p.startsWith(`${root}/`);
  return under(ARTIFACT_ROOT) ? 'ARTIFACT_ROOT' : under(NODE_RUNTIME) ? 'NODE_RUNTIME' : 'OTHER';
}
export function childErrorTokens(buf) {
  const text = (Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf ?? ''))).toString('utf8');
  if (text.length === 0) return { errno: 'NONE', syscall: 'NONE', deniedTarget: 'NONE' };
  const unknown = { errno: 'UNKNOWN', syscall: 'UNKNOWN', deniedTarget: 'UNKNOWN' };
  // The error line Node.js prints (start of a line, an "...Error: " prefix, an errno-shaped code).
  const msg = /^(?:Uncaught )?[A-Za-z]{0,32}Error: (E[A-Z]{2,15}): [^,\n]{1,200}, ([A-Za-z_][A-Za-z0-9_]{0,31})(?: '([^'\n]{0,4096})')?\s*$/m.exec(text);
  const spawn = /^(?:Uncaught )?[A-Za-z]{0,32}Error: (spawn(?:Sync)?) (\/[^\s]{0,4096}) (E[A-Z]{2,15})\s*$/m.exec(text);
  const prop = (k) => new RegExp(`^\\s*${k}: '([^'\\n]{0,4096})',?$`, 'm').exec(text)?.[1];
  const props = { code: prop('code'), syscall: prop('syscall'), path: prop('path') };
  let code, sc, p;
  if (msg) [code, sc, p] = [msg[1], msg[2], msg[3]];
  else if (spawn) [code, sc, p] = [spawn[3], spawn[1], spawn[2]];
  else if (props.code && /^E[A-Z]{2,15}$/.test(props.code)) [code, sc, p] = [props.code, props.syscall, props.path];
  else return unknown;
  if (code === 'ERROR') return unknown;
  // Node.js reports a spawn error's syscall property as "spawnSync <file>": compare its first word only.
  if (props.syscall !== undefined && /^spawn(Sync)? /.test(props.syscall)) props.syscall = props.syscall.split(' ')[0];
  // The property block, when present, must agree with the message (no mixing of two different errors).
  if ((props.code !== undefined && props.code !== code) || (props.syscall !== undefined && sc !== undefined && props.syscall !== sc)
    || (props.path !== undefined && p !== undefined && props.path !== p)) return unknown;
  p ??= props.path; sc ??= props.syscall;
  const errno = code === 'EACCES' || code === 'EPERM' ? code : 'OTHER';
  const syscall = sc === undefined ? 'UNKNOWN' : (SYSCALL_TOKEN[sc] ?? 'OTHER');
  let deniedTarget = 'NONE';
  if (errno !== 'OTHER') deniedTarget = syscall === 'UV_CWD' ? 'CWD' : p !== undefined ? pathClass(p) : 'UNKNOWN';
  return { errno, syscall, deniedTarget };
}

// The kind of one observer record (the strace body without its pid, or a whole line), as a closed token.
export function recordKind(body) {
  const s = String(body ?? '');
  if (s.trim() === '') return 'BLANK';
  if (/^strace: /.test(s)) return 'STRACE_MESSAGE';
  if (/^--- /.test(s)) return 'SIGNAL_RECORD';
  if (/^\+\+\+ /.test(s)) return 'EXIT_RECORD';
  if (/^<\.\.\. [a-z_0-9]+ resumed>/.test(s)) return 'RESUMED_RECORD';
  if (/<unfinished \.\.\.>$/.test(s)) return 'UNFINISHED_RECORD';
  if (/^[a-z_0-9]+\(/.test(s)) return 'CALL_RECORD';
  return 'OTHER';
}

// Main-module detection through realpath (a /var -> /private/var style symlink must not silently skip the CLI).
//   stderr <captured-file> <target-rc|NOT_RUN>  -> "signature=<TOKEN>" and "digest=<64 uppercase hex>"
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [cmd, file, rc] = process.argv.slice(2);
  if (cmd === 'child-error') {   // child-error <captured-child-stderr> -> errno= syscall= denied_target= (closed tokens)
    let t = { errno: 'UNKNOWN', syscall: 'UNKNOWN', deniedTarget: 'UNKNOWN' };
    try { t = childErrorTokens(fs.readFileSync(file)); } catch { /* unreadable: UNKNOWN */ }
    console.log(`errno=${t.errno}`); console.log(`syscall=${t.syscall}`); console.log(`denied_target=${t.deniedTarget}`);
    process.exit(0);
  }
  if (cmd !== 'stderr') { console.error('usage: diagnostics.mjs stderr <file> <rc|NOT_RUN> | child-error <file>'); process.exit(2); }
  let buf;
  try { buf = fs.readFileSync(file); } catch { console.log('signature=VERIFY_ERROR'); console.log('digest=VERIFY_ERROR'); process.exit(0); }
  const n = /^(0|[1-9][0-9]{0,2})$/.test(String(rc)) ? Number(rc) : undefined;
  const r = stderrSignature(buf, n);
  console.log(`signature=${r.signature}`); console.log(`digest=${r.digest}`);
}
