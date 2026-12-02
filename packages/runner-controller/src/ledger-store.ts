// Ledger storage interface (B2-P1b, B2-P1c). Implementations:
//   - private-ledger-store.ts: the product store (hardened; in B2-P1c it opens only test temporary directories,
//     because writing the production private data directory is not authorized).
//   - testing/test-ledger-stores.ts: memory and test-tempdir stores for tests only (never the product store).
export const LEDGER_FILE_NAME = 'run-ledger.jsonl';
export const MAX_LEDGER_BYTES = 16 * 1024 * 1024;

export interface LedgerStore {
  read(): string;
  // Appends the bytes durably. Throws on any failure; a failure may leave a torn final line.
  append(text: string): void;
  // Drops bytes after `byteLength` (used only to remove a torn, uncommitted final line during recovery).
  truncateTo(byteLength: number): void;
}

export class LedgerStoreRefused extends Error {
  readonly rule: string;
  constructor(rule: string) {
    super(`ledger_store_refused:${rule}`);
    this.rule = rule;
  }
}
