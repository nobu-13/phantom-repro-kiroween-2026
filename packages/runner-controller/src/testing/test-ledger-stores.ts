// TEST-ONLY ledger stores (B2-P1b; moved here by B2-P1c so that they are never used as the product store).
// Not exported from the package entry point; production code never imports src/testing/ (checked statically).
// The product store is private-ledger-store.ts. The file store here refuses every directory except a dedicated
// child (not a symbolic link) of the OS temporary directory whose name starts with TEST_LEDGER_DIR_PREFIX. Writes are
// append-only, one complete line per call, followed by fsync.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { LEDGER_FILE_NAME, LedgerStoreRefused, MAX_LEDGER_BYTES, type LedgerStore } from '../ledger-store.ts';

export const TEST_LEDGER_DIR_PREFIX = 'phantom-rc-ledger-';

export class MemoryLedgerStore implements LedgerStore {
  #text = '';
  read(): string {
    return this.#text;
  }
  append(text: string): void {
    this.#text += text;
  }
  truncateTo(byteLength: number): void {
    const bytes = Buffer.from(this.#text, 'utf8');
    if (!Number.isSafeInteger(byteLength) || byteLength < 0 || byteLength > bytes.length) throw new Error('ledger_truncate_out_of_range');
    this.#text = bytes.subarray(0, byteLength).toString('utf8');
  }
}

function assertTestTempdir(directory: string): string {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new LedgerStoreRefused('directory_not_absolute');
  const stat = fs.lstatSync(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new LedgerStoreRefused('directory_not_plain');
  const tmpRoot = fs.realpathSync(os.tmpdir());
  const real = fs.realpathSync(directory);
  if (path.dirname(real) !== tmpRoot) throw new LedgerStoreRefused('directory_not_in_os_tmpdir');
  if (!path.basename(real).startsWith(TEST_LEDGER_DIR_PREFIX)) throw new LedgerStoreRefused('directory_not_test_ledger_dir');
  return real;
}

class TestTempdirLedgerStore implements LedgerStore {
  readonly #file: string;
  constructor(directory: string) {
    this.#file = path.join(assertTestTempdir(directory), LEDGER_FILE_NAME);
  }
  #checkFile(): boolean {
    try {
      const stat = fs.lstatSync(this.#file);
      if (stat.isSymbolicLink() || !stat.isFile()) throw new LedgerStoreRefused('ledger_file_not_regular');
      if (stat.size > MAX_LEDGER_BYTES) throw new LedgerStoreRefused('ledger_file_too_large');
      return true;
    } catch (error) {
      if (error instanceof LedgerStoreRefused) throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }
  read(): string {
    return this.#checkFile() ? fs.readFileSync(this.#file, 'utf8') : '';
  }
  append(text: string): void {
    this.#checkFile();
    const bytes = Buffer.from(text, 'utf8');
    const fd = fs.openSync(this.#file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
    try {
      let offset = 0;
      while (offset < bytes.length) offset += fs.writeSync(fd, bytes, offset, bytes.length - offset);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }
  truncateTo(byteLength: number): void {
    if (!this.#checkFile()) throw new LedgerStoreRefused('ledger_file_missing');
    const size = fs.lstatSync(this.#file).size;
    if (!Number.isSafeInteger(byteLength) || byteLength < 0 || byteLength > size) throw new Error('ledger_truncate_out_of_range');
    const fd = fs.openSync(this.#file, fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW);
    try {
      fs.ftruncateSync(fd, byteLength);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }
}

// The only file-backed store. `directory` must be a test temporary directory (see the module comment).
export function openTestTempdirLedgerStore(directory: string): LedgerStore {
  return new TestTempdirLedgerStore(directory);
}
