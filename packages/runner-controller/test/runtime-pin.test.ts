// B2-P1d: offline Node.js runtime pin verification with synthetic archives. The real archive is NOT_RUN here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  NODE_RUNTIME_PIN,
  compareShasums,
  elfIdentity,
  isRuntimeVerifiedOffline,
  validateNodeRuntimePin,
  verifyNodeArchive,
  verifyNodeRuntimeAsset,
} from '../src/index.ts';
import { issuedVerificationMatchesPinForTests } from '../src/runtime-pin.ts';
import { seal, syntheticRuntimeProfile, type Mutable } from './support/fixtures.ts';
import { elfHeader, shasumsFor, standardTarItems, syntheticPin, syntheticRuntimeAsset, tarBytes, type TarItem } from './support/p1bd-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = NODE_RUNTIME_PIN.archiveRoot;
const BIN = NODE_RUNTIME_PIN.binaryMember;

test('B2-P1d the approved pin is unchanged: valid, and identical to the B2 Entry pin record (EC-01)', () => {
  assert.deepEqual(validateNodeRuntimePin(NODE_RUNTIME_PIN), []);
  const pins = JSON.parse(readFileSync(path.resolve(here, '../../../tools/b2-entry/config/pins.json'), 'utf8')) as { node: unknown };
  assert.deepEqual(JSON.parse(JSON.stringify(NODE_RUNTIME_PIN)), pins.node);
  assert.equal(NODE_RUNTIME_PIN.version, '26.13.0');
  assert.equal(NODE_RUNTIME_PIN.sha256, '439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791');
  assert.equal(NODE_RUNTIME_PIN.source.signatureVerification, 'NOT_PERFORMED');
  assert.ok(Object.isFrozen(NODE_RUNTIME_PIN) && Object.isFrozen(NODE_RUNTIME_PIN.source));
});

test('B2-P1d malformed pins are rejected: floating version, platform, arch, names, URLs, SHA, unknown fields, signature claims', () => {
  const pin = (edit: (p: Mutable) => void) => {
    const p = JSON.parse(JSON.stringify(NODE_RUNTIME_PIN)) as Mutable;
    edit(p);
    return validateNodeRuntimePin(p);
  };
  for (const v of ['latest', 'lts/*', '26', '26.13', 'v26.13.0', '26.x', '^26.13.0', '26.13.0-rc.1', '026.13.0']) assert.ok(pin((p) => (p.version = v)).includes('version_floating_or_inexact'), v);
  assert.ok(pin((p) => (p.version = '26.13.1')).includes('archive_name_inconsistent'));
  assert.ok(pin((p) => (p.platform = 'darwin')).includes('platform_not_linux'));
  assert.ok(pin((p) => (p.arch = 'x64')).includes('arch_not_arm64'));
  assert.ok(pin((p) => (p.elfMachine = 'X86_64')).includes('elf_machine_not_aarch64'));
  for (const sha of ['', 'ABC', '439E9C438ACDF6A6FFE47418DA709153D66C4BED812E30A473FAACB107DD2791', '0'.repeat(63)]) assert.ok(pin((p) => (p.sha256 = sha)).includes('sha256_malformed'), sha);
  assert.ok(pin((p) => (p.url = 'https://mirror.example/node.tar.gz')).includes('url_not_official_or_inconsistent'));
  assert.ok(pin((p) => (p.shasumsUrl = 'https://nodejs.org/dist/latest/SHASUMS256.txt')).includes('shasums_url_not_official_or_inconsistent'));
  assert.ok(pin((p) => (p.binaryMember = `${ROOT}/bin/../bin/node`)).includes('binary_member_inconsistent'));
  assert.ok(pin((p) => (p.extra = 1)).includes('pin_fields_not_closed'));
  assert.ok(pin((p) => delete p.sha256).includes('pin_fields_not_closed'));
  assert.ok(pin((p) => ((p.source as Mutable).signatureVerification = 'VERIFIED')).includes('pin_signature_state_unexpected'));
  assert.ok(pin((p) => ((p.source as Mutable).humanIndependentVerification = false)).includes('pin_not_human_verified'));
  assert.deepEqual(validateNodeRuntimePin(null), ['pin_not_plain_object']);
});

test('B2-P1d SHASUMS256.txt: exactly one well-formed line for the archive, equal to the pin', () => {
  const { archive, pin } = syntheticRuntimeAsset();
  const p = pin as { archive: string; sha256: string };
  assert.equal(compareShasums(shasumsFor(archive), p), 'MATCH');
  assert.equal(compareShasums(shasumsFor(archive).replaceAll('\n', '\r\n'), p), 'MATCH');
  assert.equal(compareShasums(`${'0'.repeat(64)}  ${p.archive}\n`, p), 'PIN_DIFFERS_FROM_SHASUMS');
  assert.equal(compareShasums(`${'0'.repeat(64)}  other.tar.gz\n`, p), 'SHASUMS_ENTRY_MISSING');
  assert.equal(compareShasums(`${p.sha256}  ${p.archive}\n${p.sha256}  ${p.archive}\n`, p), 'SHASUMS_ENTRY_DUPLICATED');
  assert.equal(compareShasums(`${p.sha256.toUpperCase()}  ${p.archive}\n`, p), 'SHASUMS_MALFORMED');
  assert.equal(compareShasums(`${p.sha256}  ${p.archive}\ngarbage line\n`, p), 'SHASUMS_MALFORMED');
  assert.equal(compareShasums(`${p.sha256}  ./${p.archive}\n`, p), 'SHASUMS_ENTRY_MISSING');
  assert.equal(compareShasums(undefined, p), 'SHASUMS_NOT_TEXT');
  assert.equal(compareShasums('x'.repeat(1024 * 1024 + 1), p), 'SHASUMS_TOO_LARGE');
});

test('B2-P1d ELF identity: ELF64 little-endian AArch64 only', () => {
  assert.equal(elfIdentity(elfHeader(183)), 'ELF64_LE_AARCH64');
  assert.equal(elfIdentity(elfHeader(62)), 'ELF64_LE_X86_64');
  assert.equal(elfIdentity(elfHeader(40)), 'ELF64_LE_OTHER');
  assert.equal(elfIdentity(elfHeader(183, { cls: 1 })), 'NOT_ELF64');
  assert.equal(elfIdentity(elfHeader(183, { data: 2 })), 'NOT_LITTLE_ENDIAN');
  assert.equal(elfIdentity(elfHeader(183, { length: 63 })), 'ELF_TRUNCATED');
  assert.equal(elfIdentity(Buffer.from('#!/bin/sh\necho node\n'.padEnd(80, ' '))), 'NOT_ELF');
});

const archiveRule = (items: TarItem[] | Buffer) => {
  const archive = Buffer.isBuffer(items) ? items : gzipSync(tarBytes(items));
  const pin = syntheticPin(archive) as { sha256: string; archiveRoot: string; binaryMember: string };
  const r = verifyNodeArchive(archive, pin);
  return r.ok ? 'OK' : r.rule;
};

test('B2-P1d archive: the synthetic official layout is accepted; SHA-256 mismatch and non-gzip are rejected', () => {
  assert.equal(archiveRule(standardTarItems()), 'OK');
  const { archive, pin } = syntheticRuntimeAsset();
  const p = pin as { sha256: string; archiveRoot: string; binaryMember: string };
  const changed = Buffer.from(archive);
  changed[changed.length - 1] = (changed[changed.length - 1] as number) ^ 1;
  assert.deepEqual(verifyNodeArchive(changed, p), { ok: false, rule: 'archive_sha256_mismatch' });
  assert.deepEqual(verifyNodeArchive(archive, NODE_RUNTIME_PIN), { ok: false, rule: 'archive_sha256_mismatch' });
  assert.deepEqual(verifyNodeArchive(new Uint8Array(0), p), { ok: false, rule: 'archive_empty' });
  assert.deepEqual(verifyNodeArchive('bytes', p), { ok: false, rule: 'archive_not_bytes' });
  assert.equal(archiveRule(Buffer.from(tarBytes(standardTarItems()))), 'archive_not_gzip_or_too_large');
  assert.equal(archiveRule(gzipSync(Buffer.from('not a tar'))), 'tar_truncated');
});

test('B2-P1d archive: missing, duplicated, non-regular, renamed or non-AArch64 binaries are rejected', () => {
  const items = standardTarItems();
  assert.equal(archiveRule(items.filter((i) => i.name !== BIN)), 'binary_member_missing');
  assert.equal(archiveRule([...items, { name: BIN, data: elfHeader(183) }]), 'binary_member_duplicated');
  assert.equal(archiveRule([...items, { name: `${ROOT}//bin/node`, data: elfHeader(62) }]), 'binary_member_duplicated');
  assert.equal(archiveRule(items.map((i) => (i.name === BIN ? { name: BIN, type: '2' } : i))), 'binary_member_not_regular_file');
  assert.equal(archiveRule(items.map((i) => (i.name === BIN ? { name: BIN, type: '1' } : i))), 'binary_member_not_regular_file');
  assert.equal(archiveRule(items.map((i) => (i.name === BIN ? { name: `${ROOT}/bin//node`, data: elfHeader(183) } : i))), 'binary_member_name_not_exact');
  assert.equal(archiveRule(standardTarItems(elfHeader(62))), 'binary_elf_elf64_le_x86_64');
  assert.equal(archiveRule(standardTarItems(elfHeader(183, { length: 32 }))), 'binary_elf_elf_truncated');
  assert.equal(archiveRule(standardTarItems(Buffer.from('#!/bin/sh\n'.padEnd(128, '#')))), 'binary_elf_not_elf');
});

test('B2-P1d archive: unsafe paths, a broken header checksum and a missing end marker are rejected', () => {
  const items = standardTarItems();
  for (const name of [`${ROOT}/../evil`, '/etc/passwd', 'other-root/bin/node', `${ROOT}/./bin/x`, './x'])
    assert.equal(archiveRule([...items, { name, data: Buffer.from('x') }]), 'archive_entry_path_unsafe', name);
  assert.equal(archiveRule([...items.slice(0, 3), { name: `${ROOT}/LICENSE`, data: Buffer.from('x'), badChecksum: true }]), 'tar_header_checksum_mismatch');
  const tar = tarBytes(items);
  assert.equal(archiveRule(gzipSync(tar.subarray(0, tar.length - 1024))), 'tar_truncated');
  const noEnd = Buffer.concat([tar.subarray(0, tar.length - 1024), Buffer.alloc(512, 0), Buffer.from('x'.repeat(512))]);
  assert.equal(archiveRule(gzipSync(noEnd)), 'tar_end_marker_malformed');
});

test('B2-P1d archive: GNU long names, pax paths and ustar prefixes resolve to the same member rules', () => {
  const items = standardTarItems().filter((i) => i.name !== BIN);
  const longName = Buffer.from(`${BIN}\0`);
  assert.equal(archiveRule([...items, { name: '././@LongLink', type: 'L', data: longName }, { name: 'ignored', data: elfHeader(183) }]), 'OK');
  const pax = (p: string) => {
    const body = ` path=${p}\n`;
    let len = body.length + 2;
    if (String(len).length + body.length !== len) len = String(len + 1).length + body.length;
    return Buffer.from(`${len}${body}`);
  };
  assert.equal(archiveRule([...items, { name: 'PaxHeader', type: 'x', data: pax(BIN) }, { name: 'short', data: elfHeader(183) }]), 'OK');
  assert.equal(archiveRule([...items, { name: 'PaxHeader', type: 'x', data: pax(`${ROOT}/../x`) }, { name: 'short', data: elfHeader(183) }]), 'archive_entry_path_unsafe');
  assert.equal(archiveRule([...items, { name: 'PaxHeader', type: 'x', data: Buffer.from('99 path=x\n') }, { name: 'short', data: elfHeader(183) }]), 'tar_pax_malformed');
  assert.equal(archiveRule([...items, { name: 'Global', type: 'g', data: pax(BIN) }, { name: BIN, data: elfHeader(183) }]), 'tar_global_pax_path_unsupported');
  assert.equal(archiveRule([...items, { name: 'node', prefix: `${ROOT}/bin`, data: elfHeader(183) }]), 'OK');
});

test('B2-P1d the whole verification: VERIFIED_OFFLINE only when pin, SHASUMS, archive, ELF and RuntimeProfile version all agree', () => {
  const { archive, pin, shasums } = syntheticRuntimeAsset();
  const profile = syntheticRuntimeProfile();
  const ok = verifyNodeRuntimeAsset({ pin, shasumsText: shasums, archiveBytes: archive, runtimeProfile: profile });
  assert.equal(ok.status, 'VERIFIED_OFFLINE');
  if (ok.status === 'VERIFIED_OFFLINE') {
    assert.equal(ok.guestExecutionCheck, 'NOT_RUN');
    assert.equal(ok.signatureVerification, 'NOT_PERFORMED');
    assert.equal(ok.version, '26.13.0');
  }
  const rules = (over: Partial<{ pin: unknown; shasumsText: unknown; archiveBytes: unknown; runtimeProfile: unknown }>) => {
    const r = verifyNodeRuntimeAsset({ pin, shasumsText: shasums, archiveBytes: archive, runtimeProfile: profile, ...over });
    return r.status === 'REJECTED' ? r.rules : [];
  };
  const oldNode = seal({ ...profile, runtime: { kind: 'node', version: '22.18.0' } });
  assert.deepEqual(rules({ runtimeProfile: oldNode }), ['runtime_profile:version_differs_from_pin']);
  assert.deepEqual(rules({ runtimeProfile: seal({ ...profile, runtime: { kind: 'deno', version: '26.13.0' } }) }), ['runtime_profile:runtime_kind_not_node']);
  const tampered = { ...profile, os: 'x' };
  assert.deepEqual(rules({ runtimeProfile: tampered }), ['runtime_profile:failed_task_a_validation']);
  assert.deepEqual(rules({ shasumsText: `${'0'.repeat(64)}  ${NODE_RUNTIME_PIN.archive}\n` }), ['shasums:pin_differs_from_shasums']);
  assert.deepEqual(rules({ archiveBytes: gzipSync(tarBytes(standardTarItems(elfHeader(62)))) }), ['archive:archive_sha256_mismatch']);
  assert.deepEqual(rules({ pin: { ...(pin as Mutable), version: 'latest' } }).slice(0, 1), ['pin:version_floating_or_inexact']);
  // The approved pin with the synthetic archive: SHASUMS and archive both disagree with the approved SHA-256.
  assert.deepEqual(rules({ pin: NODE_RUNTIME_PIN }), ['shasums:pin_differs_from_shasums', 'archive:archive_sha256_mismatch']);
});

test('B2-P1d the runtime gate accepts only an issued verification for this pin and this RuntimeProfile', () => {
  const { archive, pin, shasums } = syntheticRuntimeAsset();
  const profile = syntheticRuntimeProfile();
  const ok = verifyNodeRuntimeAsset({ pin, shasumsText: shasums, archiveBytes: archive, runtimeProfile: profile });
  assert.equal(issuedVerificationMatchesPinForTests(ok, profile, pin), true);
  assert.equal(isRuntimeVerifiedOffline(ok, profile), false); // production gate: approved pin only
  assert.equal(issuedVerificationMatchesPinForTests({ ...ok }, profile, pin), false); // look-alike copy
  assert.equal(issuedVerificationMatchesPinForTests(JSON.parse(JSON.stringify(ok)), profile, pin), false);
  const other = seal({ ...profile, profileVersion: '1.0.1' });
  assert.equal(issuedVerificationMatchesPinForTests(ok, other, pin), false);
  const rejected = verifyNodeRuntimeAsset({ pin, shasumsText: '', archiveBytes: archive, runtimeProfile: profile });
  assert.equal(issuedVerificationMatchesPinForTests(rejected, profile, pin), false);
  for (const v of [undefined, null, 'VERIFIED_OFFLINE', { status: 'VERIFIED_OFFLINE' }]) assert.equal(issuedVerificationMatchesPinForTests(v, profile, pin), false);
  assert.ok(Object.isFrozen(ok));
});
