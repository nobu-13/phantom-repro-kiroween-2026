// HD-0031 WP-C C6: the Reference Probe host staging writer. Every file operation happens only under an isolated test
// root (<os tmpdir>/phantom-rc-staging-root-...), which is removed after each test. PRODUCTION_STAGING_WRITE_AUTHORIZED
// stays false: any other root is refused before anything is written. HD-0032: the writer opens for an issued permit
// (its origin, run id and staging trial id); the root's name alone never decides.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  MAX_STAGED_FILE_BYTES,
  PRODUCTION_STAGING_WRITE_AUTHORIZED,
  ReferenceProbeStagingRefused,
  ReferenceProbeStagingWriter,
  STAGING_ROOT_TEST_DIR_PREFIX,
  auditReferenceProbeStaging,
  isStagedName,
} from '../src/reference-probe-staging-writer.ts';
import { bindReferenceProbePermit, consumeReferenceProbeRunPermit, recordReferenceProbePermit, type ReferenceProbePermitOrigin } from '../src/reference-probe-permit.ts';

const RUN = 'probe-run-1';
const TRIAL = `${RUN}-trial-0`;
// An issued permit for one run (record only: no gate, no registry). Its identity carries the run and staging trial ids.
const permitFor = (origin: ReferenceProbePermitOrigin = 'TEST', runId: string = RUN) => recordReferenceProbePermit(origin, {
  runId, store: {}, backend: {}, clock: {}, cancellation: {}, authorizationDigest: `sha256:${'1'.repeat(64)}`, executionBindingDigest: `sha256:${'2'.repeat(64)}`,
  transferPlanDigest: `sha256:${'3'.repeat(64)}`, probeAdmissionDigest: `sha256:${'4'.repeat(64)}`,
  executionIdentity: { probeRunId: runId, executionTrialIndex: 0, executionResourceId: `${runId}-trial-0`, executionVmName: 'prc-0000000000000000', stagingTrialId: `${runId}-trial-0` },
} as never)!;
const bytes = (s: string) => new TextEncoder().encode(s);

function tmpRoot(t: { after: (fn: () => void) => void }): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), STAGING_ROOT_TEST_DIR_PREFIX)));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const refusedWith = (rule: string) => (e: unknown) => e instanceof ReferenceProbeStagingRefused && e.rule === rule;

test('production staging writes stay unauthorized: a root outside the test prefix is refused before any write', (t) => {
  assert.equal(PRODUCTION_STAGING_WRITE_AUTHORIZED, false);
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-other-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  fs.chmodSync(parent, 0o700);
  // A PRODUCTION permit is refused for any root while the production write is not authorized; a TEST permit is refused
  // outside a test root (also for a test-prefixed directory that is not directly under the OS tmpdir).
  assert.throws(() => ReferenceProbeStagingWriter.open(parent, permitFor('PRODUCTION')), refusedWith('production_staging_write_not_authorized'));
  assert.throws(() => ReferenceProbeStagingWriter.open(parent, permitFor()), refusedWith('test_origin_requires_test_root'));
  const nested = path.join(parent, `${STAGING_ROOT_TEST_DIR_PREFIX}x`);
  fs.mkdirSync(nested, { mode: 0o700 });
  assert.throws(() => ReferenceProbeStagingWriter.open(nested, permitFor()), refusedWith('test_origin_requires_test_root'));
  assert.throws(() => ReferenceProbeStagingWriter.open(nested, permitFor('PRODUCTION')), refusedWith('production_staging_write_not_authorized'));
  assert.throws(() => auditReferenceProbeStaging(parent, 'PRODUCTION'), refusedWith('production_staging_write_not_authorized'));
  assert.deepEqual(fs.readdirSync(nested), []);
  for (const bad of ['relative/root', `${parent}/../x`, '']) assert.throws(() => ReferenceProbeStagingWriter.open(bad, permitFor()), refusedWith('staging_root_invalid'));
});

test('a test root writes exactly the closed names, exclusively, owner-only, and cleanup confirms removal', (t) => {
  const root = tmpRoot(t);
  assert.deepEqual(auditReferenceProbeStaging(root, 'TEST'), []);
  const w = ReferenceProbeStagingWriter.open(root, permitFor());
  assert.equal(w.stagingRoot, path.join(root, RUN));
  assert.equal(fs.lstatSync(w.stagingRoot).mode & 0o777, 0o700);
  for (const rel of [`${TRIAL}/scenario.json`, `${TRIAL}/agent-request.json`, `${TRIAL}/files/f000`, `${TRIAL}/bootstrap/main.ts`]) {
    assert.equal(w.write(rel, bytes(rel)), 'WRITTEN', rel);
    const file = path.join(w.stagingRoot, rel);
    assert.equal(fs.readFileSync(file, 'utf8'), rel);
    assert.equal(fs.lstatSync(file).mode & 0o777, 0o600);
  }
  // Exclusive create: the same name is never overwritten.
  assert.equal(w.write(`${TRIAL}/scenario.json`, bytes('other')), 'REFUSED');
  assert.equal(fs.readFileSync(path.join(w.stagingRoot, TRIAL, 'scenario.json'), 'utf8'), `${TRIAL}/scenario.json`);
  assert.deepEqual(auditReferenceProbeStaging(root, 'TEST'), [RUN]);
  assert.equal(w.cleanup(), 'REMOVED');
  assert.equal(fs.existsSync(w.stagingRoot), false);
  assert.deepEqual(auditReferenceProbeStaging(root, 'TEST'), []);
  assert.equal(w.write(`${TRIAL}/files/f001`, bytes('late')), 'REFUSED');
  assert.equal(fs.existsSync(w.stagingRoot), false);
});

test('names outside the closed staging layout, traversal and other trials are refused and write nothing', (t) => {
  const root = tmpRoot(t);
  const w = ReferenceProbeStagingWriter.open(root, permitFor());
  for (const rel of [
    `${TRIAL}/../escape`, `../${TRIAL}/scenario.json`, `${TRIAL}/files/f1`, `${TRIAL}/files/f0000`, `${TRIAL}/bootstrap/evil.sh`,
    `${TRIAL}/other.json`, `${RUN}-other/scenario.json`, `/abs/${TRIAL}/scenario.json`, `${TRIAL}/files/f000/x`, `${TRIAL}`, '',
  ]) {
    assert.equal(isStagedName(TRIAL, rel), false, rel);
    assert.equal(w.write(rel, bytes('x')), 'REFUSED', rel);
  }
  assert.equal(w.write(`${TRIAL}/scenario.json`, 'text' as never), 'REFUSED');
  assert.deepEqual(fs.readdirSync(w.stagingRoot), []);
  assert.equal(w.cleanup(), 'REMOVED');
});

test('size limits refuse an oversized file without leaving it', (t) => {
  const root = tmpRoot(t);
  const w = ReferenceProbeStagingWriter.open(root, permitFor());
  assert.equal(w.write(`${TRIAL}/files/f000`, new Uint8Array(MAX_STAGED_FILE_BYTES + 1)), 'REFUSED');
  assert.equal(fs.existsSync(path.join(w.stagingRoot, TRIAL, 'files', 'f000')), false);
  assert.equal(w.cleanup(), 'REMOVED');
});

test('a residue of an earlier run refuses the open and is reported by the audit', (t) => {
  const root = tmpRoot(t);
  const first = ReferenceProbeStagingWriter.open(root, permitFor());
  assert.equal(first.write(`${TRIAL}/scenario.json`, bytes('a')), 'WRITTEN');
  assert.throws(() => ReferenceProbeStagingWriter.open(root, permitFor()), refusedWith('staging_residue_present'));
  assert.deepEqual(auditReferenceProbeStaging(root, 'TEST'), [RUN]);
  assert.equal(fs.readFileSync(path.join(first.stagingRoot, TRIAL, 'scenario.json'), 'utf8'), 'a');
  assert.equal(first.cleanup(), 'REMOVED');
  assert.deepEqual(auditReferenceProbeStaging(root, 'TEST'), []);
});

test('identity: the run id of the permit must be well-formed; only an issued permit opens a writer', (t) => {
  const root = tmpRoot(t);
  for (const run of ['Probe', '../x', 'a/b', '-x', 'x'.repeat(60)])
    assert.throws(() => ReferenceProbeStagingWriter.open(root, permitFor('TEST', run)), refusedWith('staging_identity_invalid'), run);
  // Not an issued permit: refused before the root is looked at.
  const p = permitFor();
  for (const bad of [undefined, {}, { ...p }, new Proxy(p, {}), Object.create(p)]) assert.throws(() => ReferenceProbeStagingWriter.open(root, bad), refusedWith('staging_permit_required'));
  assert.deepEqual(fs.readdirSync(root), []);
});

test('symbolic links are refused on the root, inside the run directory, and are never followed by cleanup', (t) => {
  const root = tmpRoot(t);
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-outside-')));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'keep'), 'keep');
  // A root that is a link.
  const linkRoot = path.join(os.tmpdir(), `${STAGING_ROOT_TEST_DIR_PREFIX}link-${randomUUID()}`);
  fs.symlinkSync(root, linkRoot);
  t.after(() => fs.rmSync(linkRoot, { force: true }));
  assert.throws(() => ReferenceProbeStagingWriter.open(fs.realpathSync(os.tmpdir()) + path.sep + path.basename(linkRoot), permitFor()), refusedWith('staging_path_has_link'));
  // A directory component replaced by a link inside the run directory.
  const w = ReferenceProbeStagingWriter.open(root, permitFor());
  fs.symlinkSync(outside, path.join(w.stagingRoot, TRIAL));
  assert.equal(w.write(`${TRIAL}/scenario.json`, bytes('x')), 'REFUSED');
  assert.deepEqual(fs.readdirSync(outside), ['keep']);
  // A file name pre-created as a link is not followed (O_NOFOLLOW | O_EXCL).
  fs.rmSync(path.join(w.stagingRoot, TRIAL));
  fs.mkdirSync(path.join(w.stagingRoot, TRIAL), { mode: 0o700 });
  fs.symlinkSync(path.join(outside, 'keep'), path.join(w.stagingRoot, TRIAL, 'agent-request.json'));
  assert.equal(w.write(`${TRIAL}/agent-request.json`, bytes('overwrite')), 'REFUSED');
  assert.equal(fs.readFileSync(path.join(outside, 'keep'), 'utf8'), 'keep');
  assert.equal(w.cleanup(), 'REMOVED');
  assert.equal(fs.readFileSync(path.join(outside, 'keep'), 'utf8'), 'keep');
});

test('a root or directory open to group or others is refused', (t) => {
  const root = tmpRoot(t);
  fs.chmodSync(root, 0o755);
  assert.throws(() => ReferenceProbeStagingWriter.open(root, permitFor()), refusedWith('staging_path_not_owner_only'));
  assert.throws(() => auditReferenceProbeStaging(root, 'TEST'), refusedWith('staging_path_not_owner_only'));
  fs.chmodSync(root, 0o700);
  const w = ReferenceProbeStagingWriter.open(root, permitFor());
  fs.mkdirSync(path.join(w.stagingRoot, TRIAL), { mode: 0o700 });
  fs.chmodSync(path.join(w.stagingRoot, TRIAL), 0o777);
  assert.equal(w.write(`${TRIAL}/scenario.json`, bytes('x')), 'REFUSED');
  assert.equal(w.cleanup(), 'REMOVED');
});

test('cleanup reports UNCONFIRMED when the run directory was replaced by a link, and the residue then refuses the next run', (t) => {
  const root = tmpRoot(t);
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-outside-')));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'keep'), 'keep');
  const w = ReferenceProbeStagingWriter.open(root, permitFor());
  fs.rmSync(w.stagingRoot, { recursive: true });
  fs.symlinkSync(outside, w.stagingRoot);
  assert.equal(w.cleanup(), 'UNCONFIRMED');
  assert.equal(fs.readFileSync(path.join(outside, 'keep'), 'utf8'), 'keep');
  assert.deepEqual(auditReferenceProbeStaging(root, 'TEST'), [RUN]);
  assert.throws(() => ReferenceProbeStagingWriter.open(root, permitFor()), refusedWith('staging_residue_present'));
});

test('a writer is closed by its cleanup: it never writes into a later run directory of the same run id', (t) => {
  const root = tmpRoot(t);
  const first = ReferenceProbeStagingWriter.open(root, permitFor());
  assert.equal(first.cleanup(), 'REMOVED');
  const second = ReferenceProbeStagingWriter.open(root, permitFor());
  assert.equal(first.write(`${TRIAL}/scenario.json`, bytes('stale')), 'REFUSED');
  assert.deepEqual(fs.readdirSync(second.stagingRoot), []);
  assert.equal(second.write(`${TRIAL}/scenario.json`, bytes('fresh')), 'WRITTEN');
  assert.equal(second.cleanup(), 'REMOVED');
});

test('seal (HD-0032): no write after it, nothing removed; the residue then refuses the next run until the operator removes it', (t) => {
  const root = tmpRoot(t);
  const w = ReferenceProbeStagingWriter.open(root, permitFor());
  assert.equal(w.write(`${TRIAL}/scenario.json`, bytes('kept')), 'WRITTEN');
  w.seal();
  w.seal();
  assert.equal(w.write(`${TRIAL}/agent-request.json`, bytes('late')), 'REFUSED');
  assert.equal(fs.readFileSync(path.join(w.stagingRoot, TRIAL, 'scenario.json'), 'utf8'), 'kept');
  assert.equal(fs.existsSync(path.join(w.stagingRoot, TRIAL, 'agent-request.json')), false);
  assert.deepEqual(auditReferenceProbeStaging(root, 'TEST'), [RUN]);
  assert.throws(() => ReferenceProbeStagingWriter.open(root, permitFor()), refusedWith('staging_residue_present'));
});

test('origin (HD-0032): a consumed permit opens nothing; an unknown origin is refused by the audit', (t) => {
  const root = tmpRoot(t);
  const q = recordReferenceProbePermit('TEST', BINDING_OBJECTS.binding as never)!;
  for (const part of ['scope', 'transport', 'guest'] as const) bindReferenceProbePermit(q, part, { part }, 'TEST');
  assert.equal(consumeReferenceProbeRunPermit(q, 'TEST', { runId: RUN, ...BINDING_OBJECTS.objects }), undefined);
  assert.throws(() => ReferenceProbeStagingWriter.open(root, q), refusedWith('staging_permit_required'));
  for (const origin of ['OTHER', undefined, 'test']) assert.throws(() => auditReferenceProbeStaging(root, origin as never), refusedWith('staging_origin_invalid'), String(origin));
  assert.deepEqual(fs.readdirSync(root), []);
});
const BINDING_OBJECTS = (() => {
  const objects = { store: {}, backend: {}, clock: {}, cancellation: {} };
  return { objects, binding: { runId: RUN, ...objects, authorizationDigest: `sha256:${'1'.repeat(64)}`, executionBindingDigest: `sha256:${'2'.repeat(64)}`,
    transferPlanDigest: `sha256:${'3'.repeat(64)}`, probeAdmissionDigest: `sha256:${'4'.repeat(64)}`,
    executionIdentity: { probeRunId: RUN, executionTrialIndex: 0, executionResourceId: TRIAL, executionVmName: 'prc-0000000000000000', stagingTrialId: TRIAL } } };
})();
