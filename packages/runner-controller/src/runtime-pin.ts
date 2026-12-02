// Node.js runtime pin verification, offline (B2-P1d; b2-p0 §1.3 S-C runtime part, design.md §8.4, EC-01).
// Checks, without running anything: the pin's form, the official SHASUMS256.txt line, the archive's SHA-256, the
// archive's tar structure, the ELF identity of <root>/bin/node (ELF64, little-endian, EM_AARCH64) and that the
// RuntimeProfile names the same runtime version. It does NOT prove the runtime identity inside a guest (version and
// architecture by execution are B2-P1c+), and SHASUMS256.txt's PGP signature is NOT_PERFORMED (b2-p0 §1.3, a
// product blocker for pin updates). Bytes are passed in; runtime-asset-file.ts reads files.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { validateRuntimeProfile, type DigestString } from '@phantom-repro/verifier-core';
import { canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';

// The approved EC-01 pin (B2E.11 Human Decision, EC-01 DECIDED; identical to tools/b2-entry/config/pins.json node).
// Changing any value needs a new Human Decision and, for a product pin update, the PGP procedure of b2-p0 §1.3.
export interface NodeRuntimePin {
  readonly version: string;
  readonly platform: string;
  readonly arch: string;
  readonly elfMachine: string;
  readonly archive: string;
  readonly archiveRoot: string;
  readonly binaryMember: string;
  readonly url: string;
  readonly shasumsUrl: string;
  readonly sha256: string;
  readonly source: Readonly<Record<string, string | boolean>>;
}

export const NODE_RUNTIME_PIN: NodeRuntimePin = Object.freeze({
  version: '26.13.0',
  platform: 'linux',
  arch: 'arm64',
  elfMachine: 'AARCH64',
  archive: 'node-v26.13.0-linux-arm64.tar.gz',
  archiveRoot: 'node-v26.13.0-linux-arm64',
  binaryMember: 'node-v26.13.0-linux-arm64/bin/node',
  url: 'https://nodejs.org/dist/v26.13.0/node-v26.13.0-linux-arm64.tar.gz',
  shasumsUrl: 'https://nodejs.org/dist/v26.13.0/SHASUMS256.txt',
  sha256: '439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791',
  source: Object.freeze({
    kind: 'OFFICIAL_SHASUMS256_TXT',
    readBy: 'kiro_web_fetch',
    date: '2026-11-04',
    archiveDownloaded: false,
    humanIndependentVerification: true,
    humanReviewDate: '2026-11-04',
    signatureVerification: 'NOT_PERFORMED',
    signatureVerificationNote:
      'SHASUMS256.txt.asc PGP verification is not required for the actual host probe; it is a product-time supply-chain hardening candidate.',
  }),
});

export const OFFICIAL_NODE_ORIGIN = 'https://nodejs.org/dist/';
export const MAX_SHASUMS_BYTES = 1024 * 1024;
export const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
export const MAX_UNPACKED_BYTES = 1024 * 1024 * 1024;
const EXACT_SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const PIN_FIELDS = ['arch', 'archive', 'archiveRoot', 'binaryMember', 'elfMachine', 'platform', 'sha256', 'shasumsUrl', 'source', 'url', 'version'];
const SOURCE_FIELDS = ['archiveDownloaded', 'date', 'humanIndependentVerification', 'humanReviewDate', 'kind', 'readBy', 'signatureVerification', 'signatureVerificationNote'];

// --- Pin form --------------------------------------------------------------------------------------
export function validateNodeRuntimePin(pin: unknown): readonly string[] {
  const rules: string[] = [];
  if (!isPlainDataRecord(pin)) return Object.freeze(['pin_not_plain_object']);
  if (Object.keys(pin).sort().join(',') !== PIN_FIELDS.join(',')) rules.push('pin_fields_not_closed');
  const v = pin.version;
  if (typeof v !== 'string' || !EXACT_SEMVER.test(v)) rules.push('version_floating_or_inexact');
  if (pin.platform !== 'linux') rules.push('platform_not_linux');
  if (pin.arch !== 'arm64') rules.push('arch_not_arm64');
  if (pin.elfMachine !== 'AARCH64') rules.push('elf_machine_not_aarch64');
  if (typeof pin.sha256 !== 'string' || !SHA256_HEX.test(pin.sha256)) rules.push('sha256_malformed');
  if (typeof v === 'string' && EXACT_SEMVER.test(v)) {
    const root = `node-v${v}-linux-arm64`;
    if (pin.archive !== `${root}.tar.gz`) rules.push('archive_name_inconsistent');
    if (pin.archiveRoot !== root) rules.push('archive_root_inconsistent');
    if (pin.binaryMember !== `${root}/bin/node`) rules.push('binary_member_inconsistent');
    if (pin.url !== `${OFFICIAL_NODE_ORIGIN}v${v}/${root}.tar.gz`) rules.push('url_not_official_or_inconsistent');
    if (pin.shasumsUrl !== `${OFFICIAL_NODE_ORIGIN}v${v}/SHASUMS256.txt`) rules.push('shasums_url_not_official_or_inconsistent');
  }
  const source = pin.source;
  if (!isPlainDataRecord(source) || Object.keys(source).sort().join(',') !== SOURCE_FIELDS.join(',')) rules.push('pin_source_not_closed');
  else {
    if (source.kind !== 'OFFICIAL_SHASUMS256_TXT') rules.push('pin_source_not_official_shasums');
    if (source.humanIndependentVerification !== true) rules.push('pin_not_human_verified');
    // The signature state is recorded as it is; a pin claiming a signature check that was never part of the
    // approved pin is rejected rather than trusted.
    if (source.signatureVerification !== 'NOT_PERFORMED') rules.push('pin_signature_state_unexpected');
  }
  return Object.freeze([...new Set(rules)]);
}

// --- SHASUMS256.txt ----------------------------------------------------------------------------------
export type ShasumsComparison = 'MATCH' | 'SHASUMS_NOT_TEXT' | 'SHASUMS_TOO_LARGE' | 'SHASUMS_MALFORMED' | 'SHASUMS_ENTRY_MISSING' | 'SHASUMS_ENTRY_DUPLICATED' | 'PIN_DIFFERS_FROM_SHASUMS';

// Exactly one "<sha256>  <archive>" line for the archive; every line must be well formed (never a guess).
export function compareShasums(text: unknown, pin: Pick<NodeRuntimePin, 'archive' | 'sha256'>): ShasumsComparison {
  if (typeof text !== 'string') return 'SHASUMS_NOT_TEXT';
  if (Buffer.byteLength(text, 'utf8') > MAX_SHASUMS_BYTES) return 'SHASUMS_TOO_LARGE';
  const hits: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line === '') continue;
    const m = line.match(/^([0-9a-f]{64}) [ *]?(\S+)$/);
    if (m === null) return 'SHASUMS_MALFORMED';
    if (m[2] === pin.archive) hits.push(m[1] as string);
  }
  if (hits.length === 0) return 'SHASUMS_ENTRY_MISSING';
  if (hits.length > 1) return 'SHASUMS_ENTRY_DUPLICATED';
  return hits[0] === pin.sha256 ? 'MATCH' : 'PIN_DIFFERS_FROM_SHASUMS';
}

// --- ELF identity ---------------------------------------------------------------------------------------
export type ElfIdentity = 'ELF64_LE_AARCH64' | 'ELF64_LE_X86_64' | 'ELF64_LE_OTHER' | 'NOT_ELF64' | 'NOT_LITTLE_ENDIAN' | 'NOT_ELF' | 'ELF_TRUNCATED';

export function elfIdentity(bytes: Uint8Array): ElfIdentity {
  if (bytes.length < 64) return 'ELF_TRUNCATED';
  if (bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) return 'NOT_ELF';
  if (bytes[4] !== 2) return 'NOT_ELF64';
  if (bytes[5] !== 1) return 'NOT_LITTLE_ENDIAN';
  const machine = (bytes[18] as number) | ((bytes[19] as number) << 8);
  if (machine === 183) return 'ELF64_LE_AARCH64';
  if (machine === 62) return 'ELF64_LE_X86_64';
  return 'ELF64_LE_OTHER';
}

// --- tar (ustar / GNU long name / pax path) ------------------------------------------------------------------
export interface TarEntry {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  readonly dataOffset: number;
}

export type TarParse = { readonly ok: true; readonly entries: readonly TarEntry[] } | { readonly ok: false; readonly rule: string };

function cString(block: Uint8Array, start: number, length: number): string {
  const slice = block.subarray(start, start + length);
  const end = slice.indexOf(0);
  return Buffer.from(end < 0 ? slice : slice.subarray(0, end)).toString('utf8');
}

function octal(block: Uint8Array, start: number, length: number): number | undefined {
  if (((block[start] as number) & 0x80) !== 0) return undefined; // base-256: not used by the official archive
  const text = cString(block, start, length).trim();
  if (!/^[0-7]+$/.test(text)) return undefined;
  const value = Number.parseInt(text, 8);
  return Number.isSafeInteger(value) ? value : undefined;
}

function paxPath(data: Uint8Array): string | undefined | null {
  // Records "<len> key=value\n". Returns the path value, undefined if none, null if malformed.
  const text = Buffer.from(data).toString('utf8');
  let offset = 0;
  let found: string | undefined;
  while (offset < text.length) {
    const space = text.indexOf(' ', offset);
    if (space < 0) return null;
    const length = Number.parseInt(text.slice(offset, space), 10);
    if (!Number.isSafeInteger(length) || length <= 0 || offset + length > text.length) return null;
    const recordText = text.slice(space + 1, offset + length);
    if (!recordText.endsWith('\n')) return null;
    const eq = recordText.indexOf('=');
    if (eq < 0) return null;
    if (recordText.slice(0, eq) === 'path') found = recordText.slice(eq + 1, -1);
    offset += length;
  }
  return found;
}

export function parseTar(bytes: Uint8Array): TarParse {
  const entries: TarEntry[] = [];
  let offset = 0;
  let longName: string | undefined;
  while (true) {
    if (offset + 512 > bytes.length) return { ok: false, rule: 'tar_truncated' };
    const block = bytes.subarray(offset, offset + 512);
    if (block.every((b) => b === 0)) {
      const next = bytes.subarray(offset + 512, offset + 1024);
      if (next.length !== 512 || !next.every((b) => b === 0)) return { ok: false, rule: 'tar_end_marker_malformed' };
      break;
    }
    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += i >= 148 && i < 156 ? 32 : (block[i] as number);
    if (octal(block, 148, 8) !== sum) return { ok: false, rule: 'tar_header_checksum_mismatch' };
    const size = octal(block, 124, 12);
    if (size === undefined) return { ok: false, rule: 'tar_size_unsupported' };
    const type = String.fromCharCode(block[156] as number);
    const dataOffset = offset + 512;
    const next = dataOffset + Math.ceil(size / 512) * 512;
    if (next > bytes.length) return { ok: false, rule: 'tar_truncated' };
    const data = bytes.subarray(dataOffset, dataOffset + size);
    if (type === 'L') {
      longName = cString(data, 0, data.length);
    } else if (type === 'x') {
      const p = paxPath(data);
      if (p === null) return { ok: false, rule: 'tar_pax_malformed' };
      if (p !== undefined) longName = p;
    } else if (type === 'g') {
      const p = paxPath(data);
      if (p === null || p !== undefined) return { ok: false, rule: 'tar_global_pax_path_unsupported' };
    } else if (type === 'K') {
      // GNU long link name: not needed for identity checks.
    } else {
      const magic = cString(block, 257, 6);
      const prefix = magic === 'ustar' ? cString(block, 345, 155) : '';
      const base = cString(block, 0, 100);
      const name = longName ?? (prefix === '' ? base : `${prefix}/${base}`);
      longName = undefined;
      entries.push(Object.freeze({ name, type: type === '\0' ? '0' : type, size, dataOffset }));
    }
    offset = next;
  }
  return { ok: true, entries: Object.freeze(entries) };
}

function unsafeName(name: string, root: string): boolean {
  if (name === '' || name.startsWith('/') || name.includes('\\') || name.includes('\0')) return true;
  const parts = name.split('/');
  if (parts.some((p) => p === '..' || p === '.')) return true;
  return parts[0] !== root;
}

const normalized = (name: string) => name.split('/').filter((p) => p !== '' && p !== '.').join('/');

// --- Archive -------------------------------------------------------------------------------------------
export type ArchiveCheck =
  | { readonly ok: true; readonly archiveSha256: string; readonly elf: 'ELF64_LE_AARCH64' }
  | { readonly ok: false; readonly rule: string };

export function verifyNodeArchive(archive: unknown, pin: Pick<NodeRuntimePin, 'sha256' | 'archiveRoot' | 'binaryMember'>): ArchiveCheck {
  if (!(archive instanceof Uint8Array)) return { ok: false, rule: 'archive_not_bytes' };
  if (archive.length === 0) return { ok: false, rule: 'archive_empty' };
  if (archive.length > MAX_ARCHIVE_BYTES) return { ok: false, rule: 'archive_too_large' };
  const archiveSha256 = createHash('sha256').update(archive).digest('hex');
  if (archiveSha256 !== pin.sha256) return { ok: false, rule: 'archive_sha256_mismatch' };
  let tar: Uint8Array;
  try {
    tar = gunzipSync(archive, { maxOutputLength: MAX_UNPACKED_BYTES });
  } catch {
    return { ok: false, rule: 'archive_not_gzip_or_too_large' };
  }
  const parsed = parseTar(tar);
  if (!parsed.ok) return parsed;
  if (parsed.entries.length === 0) return { ok: false, rule: 'archive_has_no_entries' };
  for (const e of parsed.entries) if (unsafeName(e.name.replace(/\/$/, ''), pin.archiveRoot)) return { ok: false, rule: 'archive_entry_path_unsafe' };
  const candidates = parsed.entries.filter((e) => normalized(e.name) === pin.binaryMember);
  if (candidates.length === 0) return { ok: false, rule: 'binary_member_missing' };
  if (candidates.length > 1) return { ok: false, rule: 'binary_member_duplicated' };
  const member = candidates[0] as TarEntry;
  if (member.name !== pin.binaryMember) return { ok: false, rule: 'binary_member_name_not_exact' };
  if (member.type !== '0') return { ok: false, rule: 'binary_member_not_regular_file' };
  const elf = elfIdentity(tar.subarray(member.dataOffset, member.dataOffset + Math.min(member.size, 64)));
  if (elf !== 'ELF64_LE_AARCH64') return { ok: false, rule: `binary_elf_${elf.toLowerCase()}` };
  return { ok: true, archiveSha256, elf };
}

// --- Whole verification -----------------------------------------------------------------------------------
export interface RuntimeVerified {
  readonly status: 'VERIFIED_OFFLINE';
  // APPROVED_PIN only when the pin is exactly NODE_RUNTIME_PIN. A verification for any other pin (a synthetic test
  // pin, an edited pin) is UNTRUSTED_PIN and never lets the production gate pass.
  readonly pinTrust: 'APPROVED_PIN' | 'UNTRUSTED_PIN';
  readonly pinDigest: DigestString;
  readonly runtimeProfileDigest: string;
  readonly version: string;
  readonly platform: 'linux';
  readonly arch: 'arm64';
  readonly elf: 'ELF64_LE_AARCH64';
  // What this verification does not cover.
  readonly guestExecutionCheck: 'NOT_RUN';
  readonly signatureVerification: 'NOT_PERFORMED';
}
export interface RuntimeRejected {
  readonly status: 'REJECTED';
  readonly rules: readonly string[];
}
export type RuntimeVerification = RuntimeVerified | RuntimeRejected;

// Results issued by verifyNodeRuntimeAsset. A look-alike object built elsewhere is never accepted.
const ISSUED = new WeakSet<object>();

export interface RuntimeAssetInput {
  readonly pin: unknown;
  readonly shasumsText: unknown;
  readonly archiveBytes: unknown;
  readonly runtimeProfile: unknown;
}

export function verifyNodeRuntimeAsset(input: RuntimeAssetInput): RuntimeVerification {
  const reject = (rules: readonly string[]): RuntimeVerification => Object.freeze({ status: 'REJECTED' as const, rules: Object.freeze([...rules]) });
  const pinRules = validateNodeRuntimePin(input.pin);
  if (pinRules.length > 0) return reject(pinRules.map((r) => `pin:${r}`));
  const pin = input.pin as NodeRuntimePin;
  const pinDigest = canonicalSha256Digest(pin);
  if (pinDigest === undefined) return reject(['pin:digest_not_computable']);
  const rules: string[] = [];
  const shasums = compareShasums(input.shasumsText, pin);
  if (shasums !== 'MATCH') rules.push(`shasums:${shasums.toLowerCase()}`);
  const archive = verifyNodeArchive(input.archiveBytes, pin);
  if (!archive.ok) rules.push(`archive:${archive.rule}`);
  const profile = validateRuntimeProfile(input.runtimeProfile);
  if (!profile.ok) rules.push('runtime_profile:failed_task_a_validation');
  else {
    if (profile.value.runtime.kind !== 'node') rules.push('runtime_profile:runtime_kind_not_node');
    if (profile.value.runtime.version !== pin.version) rules.push('runtime_profile:version_differs_from_pin');
  }
  if (rules.length > 0 || !profile.ok) return reject(rules);
  const result: RuntimeVerified = Object.freeze({
    status: 'VERIFIED_OFFLINE' as const,
    pinTrust: pinDigest === APPROVED_PIN_DIGEST ? ('APPROVED_PIN' as const) : ('UNTRUSTED_PIN' as const),
    pinDigest,
    runtimeProfileDigest: profile.value.digest,
    version: pin.version,
    platform: 'linux' as const,
    arch: 'arm64' as const,
    elf: 'ELF64_LE_AARCH64' as const,
    guestExecutionCheck: 'NOT_RUN' as const,
    signatureVerification: 'NOT_PERFORMED' as const,
  });
  ISSUED.add(result);
  return result;
}

// Digest of the approved pin, fixed at module load. The production gate compares against this value only.
const APPROVED_PIN_DIGEST: DigestString = (() => {
  const digest = canonicalSha256Digest(NODE_RUNTIME_PIN);
  if (digest === undefined) throw new Error('approved_pin_not_digestible');
  return digest;
})();

function issuedFor(verification: unknown, runtimeProfile: unknown, pinDigest: string | undefined): boolean {
  if (typeof verification !== 'object' || verification === null || !ISSUED.has(verification)) return false;
  const v = verification as RuntimeVerification;
  if (v.status !== 'VERIFIED_OFFLINE' || pinDigest === undefined || v.pinDigest !== pinDigest) return false;
  const profile = validateRuntimeProfile(runtimeProfile);
  return profile.ok && profile.value.digest === v.runtimeProfileDigest;
}

// The production gate (B2-P1c Runtime Pin Trust Boundary). True only for a result issued by verifyNodeRuntimeAsset
// (WeakSet) for exactly the approved NODE_RUNTIME_PIN (pinTrust APPROVED_PIN and the fixed digest) and exactly this
// RuntimeProfile. There is no pin parameter: a caller cannot choose which pin is trusted. Extra arguments are ignored.
export function isRuntimeVerifiedOffline(verification: unknown, runtimeProfile: unknown): boolean {
  if (!issuedFor(verification, runtimeProfile, APPROVED_PIN_DIGEST)) return false;
  return (verification as RuntimeVerified).pinTrust === 'APPROVED_PIN';
}

// Test-only: the same issuance check for a caller-chosen pin. Not exported from the package entry point (index.ts);
// only src/testing/ uses it, and no production module imports src/testing/ (checked statically).
export function issuedVerificationMatchesPinForTests(verification: unknown, runtimeProfile: unknown, pin: unknown): boolean {
  return issuedFor(verification, runtimeProfile, canonicalSha256Digest(pin));
}
