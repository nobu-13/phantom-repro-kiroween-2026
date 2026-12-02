// HA-3 preparation (HD-0034 WP-D1, WP_D_UNIFIED_READINESS_CODE_ONLY): the offline pin check of runtime archive bytes
// that a caller already holds. Nothing is downloaded, read or written here: the archive bytes and the SHASUMS256.txt
// text are passed in (runtime-asset-file.ts or a test fixture reads them). It reuses runtime-pin.ts:
//   1. the pin form (validateNodeRuntimePin) and its kind: APPROVED_PIN only for exactly NODE_RUNTIME_PIN
//   2. the pin against the expected Reference Probe runtime (nodeVersion, nodeArchiveSha256 of the probe binding)
//   3. the SHASUMS256.txt line for the archive (exactly one well-formed entry, equal to the pin)
//   4. the archive bytes: size, SHA-256 equal to the pin, gzip / tar structure and the ELF identity of bin/node
// The PGP signature of SHASUMS256.txt is NOT_PERFORMED (runtime-pin.ts); a match therefore proves byte equality with
// the pin offline, never the authenticity of the pin itself (HA-3: the real archive and the PGP check).
import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical-digest.ts';
import { MAX_ARCHIVE_BYTES, NODE_RUNTIME_PIN, compareShasums, validateNodeRuntimePin, verifyNodeArchive, type NodeRuntimePin } from './runtime-pin.ts';

export interface RuntimeArchiveCheckInput {
  readonly archive: unknown;
  readonly shasumsText: unknown;
  // The pin to check against; production uses NODE_RUNTIME_PIN. A different pin is checked the same way but is never
  // APPROVED_PIN (synthetic test pins only).
  readonly pin: unknown;
  // What the probe binding names (REFERENCE_PROBE_RUNTIME_PIN nodeVersion / nodeArchiveSha256).
  readonly expected: { readonly nodeVersion: unknown; readonly nodeArchiveSha256: unknown };
  // An optional lower size limit (bytes) than MAX_ARCHIVE_BYTES.
  readonly maxBytes?: number;
}
export interface RuntimeArchiveCheck {
  readonly status: 'PIN_MATCHED_OFFLINE' | 'REFUSED';
  readonly rules: readonly string[];
  readonly pinKind: 'APPROVED_PIN' | 'NON_APPROVED_PIN' | 'INVALID_PIN';
  readonly archiveSha256: string | undefined;
  readonly archiveBytes: number | undefined;
  readonly pinSignature: 'NOT_PERFORMED';
  readonly download: 'NOT_PERFORMED';
}

const ISSUED = new WeakSet<object>();
export function isIssuedRuntimeArchiveCheck(v: unknown): v is RuntimeArchiveCheck {
  return typeof v === 'object' && v !== null && ISSUED.has(v);
}

export function checkRuntimeArchiveOffline(input: RuntimeArchiveCheckInput): RuntimeArchiveCheck {
  const rules: string[] = [];
  let archiveSha256: string | undefined;
  let archiveBytes: number | undefined;
  const pin = input?.pin;
  const pinRules = validateNodeRuntimePin(pin);
  const pinKind = pinRules.length > 0 ? 'INVALID_PIN' as const : canonicalJson(pin) === canonicalJson(NODE_RUNTIME_PIN) ? 'APPROVED_PIN' as const : 'NON_APPROVED_PIN' as const;
  rules.push(...pinRules.map((r) => `pin:${r}`));
  const p = pin as NodeRuntimePin;
  if (pinRules.length === 0) {
    if (input.expected?.nodeVersion !== p.version) rules.push('pin_version_not_expected');
    if (input.expected?.nodeArchiveSha256 !== p.sha256) rules.push('pin_sha256_not_expected');
    const s = compareShasums(input.shasumsText, p);
    if (s !== 'MATCH') rules.push(`shasums:${s.toLowerCase()}`);
  }
  const limit = input?.maxBytes === undefined ? MAX_ARCHIVE_BYTES : input.maxBytes;
  const archive = input?.archive;
  if (!(typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0 && limit <= MAX_ARCHIVE_BYTES)) rules.push('size_limit_invalid');
  else if (!(archive instanceof Uint8Array)) rules.push('archive_not_bytes');
  else {
    archiveBytes = archive.length;
    archiveSha256 = createHash('sha256').update(archive).digest('hex');
    if (archive.length === 0) rules.push('archive_empty');
    else if (archive.length > limit) rules.push('archive_too_large');
    else if (pinRules.length === 0) {
      const v = verifyNodeArchive(archive, p);
      if (!v.ok) rules.push(`archive:${v.rule}`);
    }
  }
  const c = Object.freeze({
    status: rules.length === 0 ? 'PIN_MATCHED_OFFLINE' as const : 'REFUSED' as const,
    rules: Object.freeze([...new Set(rules)]),
    pinKind,
    archiveSha256,
    archiveBytes,
    pinSignature: 'NOT_PERFORMED' as const,
    download: 'NOT_PERFORMED' as const,
  });
  ISSUED.add(c);
  return c;
}

// HD-0036-A WP-3: the runtime identity a valid pin names (version, platform, architecture, archive file), for the
// Runtime Attestation record check (reference-probe-runtime-attestation.ts). Undefined for a pin that is not valid.
// This is what the pin says; it is not an observation of a real runtime (NOT_PROVEN without the real archive).
export interface RuntimeIdentity {
  readonly nodeVersion: string;
  readonly platform: string;
  readonly arch: string;
  readonly archiveFile: string;
}
export function runtimeIdentityOfPin(pin: unknown): RuntimeIdentity | undefined {
  if (validateNodeRuntimePin(pin).length > 0) return undefined;
  const p = pin as NodeRuntimePin;
  return Object.freeze({ nodeVersion: p.version, platform: p.platform, arch: p.arch, archiveFile: p.archive });
}
