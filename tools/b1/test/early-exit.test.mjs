// B1 host harness early-exit regression tests (first actual run exited silently). No network, no VM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sanitize } from '../sanitize-evidence.mjs';

const B1 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bash = (script) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 30000 });
const hostLib = `set -euo pipefail; source '${path.join(B1, 'lib/common.sh')}'; source '${path.join(B1, 'lib/host.sh')}';`;
function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-early-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
const run = fs.readFileSync(path.join(B1, 'run-b1-probes.sh'), 'utf8');
const host = fs.readFileSync(path.join(B1, 'lib/host.sh'), 'utf8');

test('canary generator works under set -euo pipefail: exit 0, 24 lowercase hex, repeatable', () => {
  const r = bash(`${hostLib} for i in 1 2 3 4 5; do v="$(b1_canary_suffix)"; printf '%s\\n' "$v"; done; echo END`);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.pop(), 'END');
  assert.equal(lines.length, 5);
  for (const v of lines) assert.match(v, /^[0-9a-f]{24}$/);
});

test('the old `tr | head` canary construct is the defect class (exit 141 under pipefail) and is gone', () => {
  const old = bash(`set -euo pipefail; x="$(LC_ALL=C tr -dc 'a-z0-9' < /dev/urandom | head -c 24)"; echo reached`);
  assert.notEqual(old.status, 0);
  assert.equal(old.stdout.includes('reached'), false);
  for (const [name, src] of [['run-b1-probes.sh', run], ['lib/host.sh', host]]) {
    assert.equal(src.includes('tr -dc'), false, name);
    assert.equal(src.includes('/dev/urandom'), false, name);
  }
  const fn = host.slice(host.indexOf('b1_canary_suffix() {'), host.indexOf('\n}\n', host.indexOf('b1_canary_suffix() {')));
  assert.equal(/\|\s*head|tr -dc|\/dev\/urandom/.test(fn), false, 'no pipeline in the canary generator');
  assert.ok(run.includes('canary_suffix="$(b1_canary_suffix)"'));
  assert.equal(/echo[^\n]*PHANTOM_REPRO_B1_CANARY|b1_log[^\n]*PHANTOM_REPRO_B1_CANARY/.test(run), false, 'the canary value is never logged');
});

test('the canary generator fails non-zero when Node fails', (t) => {
  const d = tmp(t);
  fs.writeFileSync(path.join(d, 'node'), '#!/bin/sh\nexit 7\n', { mode: 0o755 });
  const r = spawnSync('bash', ['-c', `${hostLib} b1_canary_suffix; echo "unreachable"`], { encoding: 'utf8', env: { PATH: `${d}:${process.env.PATH}` } });
  assert.notEqual(r.status, 0);
  assert.equal(r.stdout.includes('unreachable'), false);
});

test('operational status: closed stages, boolean completed, numeric exit code', (t) => {
  const d = tmp(t);
  const f = path.join(d, 'run-status.json');
  for (const stage of ['PRECONDITIONS_COMPLETE', 'SYNTHETIC_FIXTURES', 'LISTENERS_READY', 'VM_CREATE', 'GUEST_PROBES', 'VM_CLEANUP', 'SANITIZE', 'COMPLETE']) {
    assert.equal(bash(`${hostLib} b1_status_write '${f}' ${stage} false 0`).status, 0, stage);
    assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { kind: 'b1-operational-status', stage, completed: false, exitCode: 0 });
  }
  assert.notEqual(bash(`${hostLib} b1_status_write '${f}' SOMETHING_ELSE false 0`).status, 0);
  assert.notEqual(bash(`${hostLib} b1_status_write '${f}' VM_CREATE maybe 0`).status, 0);
  assert.notEqual(bash(`${hostLib} b1_status_write '${f}' VM_CREATE false x1`).status, 0);
  // Every stage used by the run script is in the closed set.
  const used = [...run.matchAll(/^\s*(?:stage|.*;\s*stage) ([A-Z_]+)/gm)].map((m) => m[1]);
  assert.ok(used.length >= 8);
  for (const s of used) assert.match(s, /^(PRECONDITIONS_COMPLETE|SYNTHETIC_FIXTURES|LISTENERS_READY|VM_CREATE|GUEST_PROBES|VM_CLEANUP|SANITIZE|COMPLETE)$/);
});

test('EXIT report: non-completed runs print only `B1_FAILED stage=<STAGE> exit=<CODE>`', (t) => {
  const d = tmp(t);
  const f = path.join(d, 'run-status.json');
  const fail = bash(`${hostLib} b1_exit_report 141 SYNTHETIC_FIXTURES '${f}'`);
  assert.equal(fail.stderr.trim(), 'B1_FAILED stage=SYNTHETIC_FIXTURES exit=141');
  assert.equal(fail.stdout.trim(), '141');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { kind: 'b1-operational-status', stage: 'SYNTHETIC_FIXTURES', completed: false, exitCode: 141 });
  const early = bash(`${hostLib} b1_exit_report 0 VM_CREATE '${f}'`);
  assert.equal(early.stderr.trim(), 'B1_FAILED stage=VM_CREATE exit=1');
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).completed, false);
  const done = bash(`${hostLib} b1_exit_report 0 COMPLETE '${f}'`);
  assert.equal(done.stderr, '');
  assert.equal(done.stdout.trim(), '0');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { kind: 'b1-operational-status', stage: 'COMPLETE', completed: true, exitCode: 0 });
  assert.equal(/\//.test(fail.stderr), false, 'no paths in the diagnostic');
});

test('trap ordering: the EXIT trap and cleanup state exist before any cleanup target is created', () => {
  const trap = run.indexOf("trap 'on_exit $?' EXIT");
  const raw = run.indexOf('mkdir -p "$RAW" "$STATE"');
  assert.ok(raw > 0 && trap > raw, 'trap is set right after the RAW directory');
  for (const marker of ['VMS=()', 'SOCK="$STATE/b1-host-canary.sock"', 'cleanup() {'])
    assert.ok(run.indexOf(marker) > 0 && run.indexOf(marker) < trap, marker);
  for (const marker of ['b1_recover_vms "$LIMACTL"', 'b1_canary_suffix', 'b1_start_unix_listener', 'b1_start_tcp_listener', 'b1_lima_home_check', 'b1_socket_path_check', 'vm_up "$(role_of "$side")" "$side"'])
    assert.ok(run.indexOf(marker) > trap, marker);
  assert.equal(run.includes('trap cleanup EXIT'), false);
});

test('the sanitizer never derives a summary from the operational status', (t) => {
  const raw = tmp(t), out = path.join(tmp(t), 'out');
  fs.writeFileSync(path.join(raw, 'run-status.json'), JSON.stringify({ kind: 'b1-operational-status', stage: 'COMPLETE', completed: true, exitCode: 0 }));
  assert.throws(() => sanitize(raw, out), /raw_evidence_missing/);
  assert.equal(fs.existsSync(out), false);
  assert.equal(fs.readFileSync(path.join(B1, 'sanitize-evidence.mjs'), 'utf8').includes('run-status'), false);
});
