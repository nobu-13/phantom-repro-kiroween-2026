// HD-0034 WP-D1 / HA-3 preparation: the offline pin check of runtime archive bytes (reference-probe-runtime-archive.ts).
// Synthetic gzip / tar archives built in memory only (no download, no file, no execution). A match is byte equality
// with a pin offline; the PGP signature of SHASUMS256.txt stays NOT_PERFORMED.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { NODE_RUNTIME_PIN } from '../src/runtime-pin.ts';
import { checkRuntimeArchiveOffline, isIssuedRuntimeArchiveCheck } from '../src/reference-probe-runtime-archive.ts';
import { elfHeader, shasumsFor, standardTarItems, syntheticRuntimeAsset, tarBytes } from './support/p1bd-fixtures.ts';

const asset = syntheticRuntimeAsset();
const sha256Of = (a: Uint8Array) => createHash('sha256').update(a).digest('hex');
const expected = (pin: Record<string, unknown>) => ({ nodeVersion: pin.version, nodeArchiveSha256: pin.sha256 });

test('HA-3: a synthetic archive that matches its synthetic pin and SHASUMS line passes offline, as NON_APPROVED_PIN, with no PGP and no download', () => {
  const r = checkRuntimeArchiveOffline({ archive: asset.archive, shasumsText: asset.shasums, pin: asset.pin, expected: expected(asset.pin) });
  assert.equal(r.status, 'PIN_MATCHED_OFFLINE', JSON.stringify(r.rules));
  assert.equal(r.pinKind, 'NON_APPROVED_PIN');
  assert.equal(r.archiveSha256, asset.pin.sha256);
  assert.equal(r.archiveBytes, asset.archive.length);
  assert.equal(r.pinSignature, 'NOT_PERFORMED');
  assert.equal(r.download, 'NOT_PERFORMED');
  assert.ok(isIssuedRuntimeArchiveCheck(r) && !isIssuedRuntimeArchiveCheck({ ...r }));
});

test('HA-3: the approved pin is recognised as APPROVED_PIN, and the synthetic bytes do not match it', () => {
  const r = checkRuntimeArchiveOffline({ archive: asset.archive, shasumsText: shasumsFor(asset.archive), pin: NODE_RUNTIME_PIN, expected: expected(NODE_RUNTIME_PIN as never) });
  assert.equal(r.pinKind, 'APPROVED_PIN');
  assert.equal(r.status, 'REFUSED');
  assert.ok(r.rules.includes('shasums:pin_differs_from_shasums'), JSON.stringify(r.rules));
  assert.ok(r.rules.includes('archive:archive_sha256_mismatch'), JSON.stringify(r.rules));
});

test('HA-3: mismatch, size, malformed SHASUMS and pin / profile mismatch each refuse', () => {
  const base = { archive: asset.archive, shasumsText: asset.shasums, pin: asset.pin, expected: expected(asset.pin) };
  const other = syntheticRuntimeAsset(standardTarItems(elfHeader(183, { length: 80 })));
  const cases: [Record<string, unknown>, string][] = [
    [{ archive: other.archive }, 'archive:archive_sha256_mismatch'],
    [{ archive: new Uint8Array() }, 'archive_empty'],
    [{ archive: 'not bytes' }, 'archive_not_bytes'],
    [{ maxBytes: 10 }, 'archive_too_large'],
    [{ maxBytes: 0 }, 'size_limit_invalid'],
    [{ shasumsText: 'not a shasums line\n' }, 'shasums:shasums_malformed'],
    [{ shasumsText: `${'a'.repeat(64)}  other.tar.gz\n` }, 'shasums:shasums_entry_missing'],
    [{ shasumsText: `${asset.shasums}${asset.pin.sha256}  ${NODE_RUNTIME_PIN.archive}\n` }, 'shasums:shasums_entry_duplicated'],
    [{ shasumsText: undefined }, 'shasums:shasums_not_text'],
    [{ expected: { nodeVersion: '26.12.0', nodeArchiveSha256: asset.pin.sha256 } }, 'pin_version_not_expected'],
    [{ expected: { nodeVersion: asset.pin.version, nodeArchiveSha256: 'b'.repeat(64) } }, 'pin_sha256_not_expected'],
    [{ pin: { ...asset.pin, url: 'https://example.invalid/node.tar.gz' } }, 'pin:url_not_official_or_inconsistent'],
    [{ pin: { ...asset.pin, extra: 1 } }, 'pin:pin_fields_not_closed'],
  ];
  for (const [over, rule] of cases) {
    const r = checkRuntimeArchiveOffline({ ...base, ...over } as never);
    assert.equal(r.status, 'REFUSED', rule);
    assert.ok(r.rules.includes(rule), `${rule}: ${JSON.stringify(r.rules)}`);
  }
  assert.equal(checkRuntimeArchiveOffline({ ...base, pin: { ...asset.pin, extra: 1 } }).pinKind, 'INVALID_PIN');
});

test('HA-3: the archive structure is checked (gzip, tar, the ELF identity of bin/node) after the digest', () => {
  for (const [archive, rule] of [
    [new TextEncoder().encode('plain bytes'), 'archive:archive_not_gzip_or_too_large'],
    [gzipSync(tarBytes(standardTarItems(elfHeader(62)))), 'archive:binary_elf_elf64_le_x86_64'],
    [gzipSync(tarBytes([])), 'archive:archive_has_no_entries'],
  ] as const) {
    // A pin and a SHASUMS line made for exactly these bytes: only the structure can fail.
    const pin = { ...asset.pin, sha256: sha256Of(archive) };
    const r = checkRuntimeArchiveOffline({ archive, shasumsText: shasumsFor(archive), pin, expected: expected(pin) });
    assert.equal(r.status, 'REFUSED', rule);
    assert.deepEqual(r.rules, [rule]);
  }
});
