// B2-P1b: the file ledger store writes only into a dedicated child of the OS temporary directory.
// Every directory used here is a fresh mkdtemp directory removed after the test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LEDGER_FILE_NAME, LedgerStoreRefused } from '../src/index.ts';
import { TEST_LEDGER_DIR_PREFIX, openTestTempdirLedgerStore } from '../src/testing/test-ledger-stores.ts';

function tempdir(t: TestContext, prefix = TEST_LEDGER_DIR_PREFIX): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const refusedRule = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof LedgerStoreRefused) return error.rule;
    throw error;
  }
  return 'NOT_REFUSED';
};

test('B2-P1b the store appends, fsyncs and reads back exactly, with owner-only permissions', (t) => {
  const dir = tempdir(t);
  const store = openTestTempdirLedgerStore(dir);
  assert.equal(store.read(), '');
  store.append('{"a":1}\n');
  store.append('{"b":2}\n');
  assert.equal(store.read(), '{"a":1}\n{"b":2}\n');
  assert.equal(fs.statSync(path.join(dir, LEDGER_FILE_NAME)).mode & 0o777, 0o600);
  store.truncateTo(8);
  assert.equal(store.read(), '{"a":1}\n');
  assert.throws(() => store.truncateTo(100), /ledger_truncate_out_of_range/);
  assert.throws(() => store.truncateTo(-1), /ledger_truncate_out_of_range/);
});

test('B2-P1b the store refuses every directory that is not a dedicated child of the OS tmpdir', (t) => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  assert.equal(refusedRule(() => openTestTempdirLedgerStore(here)), 'directory_not_in_os_tmpdir');
  assert.equal(refusedRule(() => openTestTempdirLedgerStore(path.resolve(here, '../../..'))), 'directory_not_in_os_tmpdir');
  assert.equal(refusedRule(() => openTestTempdirLedgerStore(os.tmpdir())), 'directory_not_in_os_tmpdir');
  assert.equal(refusedRule(() => openTestTempdirLedgerStore('relative/dir')), 'directory_not_absolute');
  const wrongPrefix = tempdir(t, 'phantom-other-');
  assert.equal(refusedRule(() => openTestTempdirLedgerStore(wrongPrefix)), 'directory_not_test_ledger_dir');
  const nested = path.join(tempdir(t), `${TEST_LEDGER_DIR_PREFIX}nested`);
  fs.mkdirSync(nested);
  assert.equal(refusedRule(() => openTestTempdirLedgerStore(nested)), 'directory_not_in_os_tmpdir');
  // A symbolic link that looks like a test ledger directory but points elsewhere.
  const target = tempdir(t, 'phantom-elsewhere-');
  const link = path.join(os.tmpdir(), `${TEST_LEDGER_DIR_PREFIX}link-${path.basename(target)}`);
  fs.symlinkSync(target, link);
  t.after(() => fs.rmSync(link, { force: true }));
  assert.equal(refusedRule(() => openTestTempdirLedgerStore(link)), 'directory_not_plain');
});

test('B2-P1b the ledger file must be a regular file (a symbolic link is refused, nothing is written through it)', (t) => {
  const dir = tempdir(t);
  const outside = path.join(tempdir(t, 'phantom-outside-'), 'victim.txt');
  fs.writeFileSync(outside, 'unchanged');
  fs.symlinkSync(outside, path.join(dir, LEDGER_FILE_NAME));
  const store = openTestTempdirLedgerStore(dir);
  assert.equal(refusedRule(() => store.read()), 'ledger_file_not_regular');
  assert.equal(refusedRule(() => store.append('x\n')), 'ledger_file_not_regular');
  assert.equal(fs.readFileSync(outside, 'utf8'), 'unchanged');
});
