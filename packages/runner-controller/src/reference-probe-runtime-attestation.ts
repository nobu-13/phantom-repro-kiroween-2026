// HD-0036-A WP-3 (WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY): the Runtime Attestation record of the Reference Probe
// runtime archive and its offline check. Pure: the record, the archive bytes and the SHASUMS256.txt text are passed in;
// nothing is downloaded, read, written, unpacked to disk or started here. No real archive, no real PGP check and no real
// runtime exists in this scope: realArchive, realPgp and realRuntime are always NOT_PROVEN.
//
// The record (phantom-repro/reference-probe-runtime-attestation/v1) is a closed schema:
//   recordClass   HUMAN_RECORDED (a human filled it in from a check done outside) or SYNTHETIC_TEST (built by a test)
//   runtime       nodeVersion, platform, arch, archiveFile: must equal what the pin names (runtimeIdentityOfPin)
//   archive       sha256, bytes: must equal the archive bytes handed in and the pin
//   shasums       fileSha256 (the SHA-256 of the SHASUMS256.txt bytes handed in) and entrySha256 (the archive's line)
//   pgp           the human's record of a PGP check of SHASUMS256.txt: check HUMAN_RECORDED_CHECK with the signature
//                 file's SHA-256, the signer's primary key fingerprint (40 upper-case hex) and the decision id, or
//                 NOT_RECORDED with all three null
//   cryptographicVerification  always NOT_PERFORMED_BY_THIS_MODULE
// A HUMAN_RECORDED_CHECK is a statement that a human ran a PGP verification; this module checks the statement's form
// only. It is not a cryptographic signature verification and never stands in for one (pgpSignatureVerification
// NOT_PERFORMED).
//
// Purpose PRODUCTION: refused for a SYNTHETIC_TEST record, a pin that is not the approved NODE_RUNTIME_PIN, or a record
// without a recorded PGP check. Purpose TEST: a SYNTHETIC_TEST record over a synthetic pin can be RECORD_CONSISTENT, and
// the result is labelled SYNTHETIC (it attests nothing about a real runtime).
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { checkRuntimeArchiveOffline, runtimeIdentityOfPin } from './reference-probe-runtime-archive.ts';
import { NODE_RUNTIME_PIN } from './runtime-pin.ts';

export const RUNTIME_ATTESTATION_SCHEMA = 'phantom-repro/reference-probe-runtime-attestation/v1' as const;
export interface RuntimeAttestationRecord {
  readonly schema: typeof RUNTIME_ATTESTATION_SCHEMA;
  readonly recordClass: 'HUMAN_RECORDED' | 'SYNTHETIC_TEST';
  readonly runtime: { readonly nodeVersion: string; readonly platform: string; readonly arch: string; readonly archiveFile: string };
  readonly archive: { readonly sha256: string; readonly bytes: number };
  readonly shasums: { readonly fileSha256: string; readonly entrySha256: string };
  readonly pgp: { readonly check: 'HUMAN_RECORDED_CHECK' | 'NOT_RECORDED'; readonly signatureFileSha256: string | null; readonly signerFingerprint: string | null; readonly decisionId: string | null };
  readonly cryptographicVerification: 'NOT_PERFORMED_BY_THIS_MODULE';
}
export interface RuntimeAttestationCheckInput {
  readonly record: unknown;
  readonly archive: unknown;
  readonly shasumsText: unknown;
  readonly pin: unknown;
  readonly purpose: 'PRODUCTION' | 'TEST';
}
export interface RuntimeAttestationCheck {
  readonly status: 'RECORD_CONSISTENT' | 'REFUSED';
  readonly rules: readonly string[];
  readonly attestationClass: 'SYNTHETIC' | 'HUMAN_RECORDED' | 'INVALID';
  readonly recordDigest: string | undefined;
  readonly pgpSignatureVerification: 'NOT_PERFORMED';
  readonly realArchive: 'NOT_PROVEN';
  readonly realPgp: 'NOT_PROVEN';
  readonly realRuntime: 'NOT_PROVEN';
  readonly download: 'NOT_PERFORMED';
}

const HEX64 = /^[0-9a-f]{64}$/;
const FINGERPRINT = /^[0-9A-F]{40}$/;
const DECISION = /^HD-[0-9]{4}(?:-[A-Za-z0-9]{1,16})?$/;
const keysAre = (v: unknown, keys: string) => isPlainDataRecord(v) && Object.keys(v).sort().join(',') === keys;
const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
// The canonical JSON of a schema-valid record: canonicalJson with null (an absent PGP fact) as the one extra value.
const recordJson = (v: unknown): string | undefined => {
  if (v === null) return 'null';
  if (isPlainDataRecord(v)) {
    const parts: string[] = [];
    for (const k of Object.keys(v).sort()) {
      const m = recordJson(v[k]);
      if (m === undefined) return undefined;
      parts.push(`${JSON.stringify(k)}:${m}`);
    }
    return `{${parts.join(',')}}`;
  }
  return canonicalJson(v);
};

// The closed schema of a record (empty = the form holds; nothing is compared with bytes here).
export function runtimeAttestationSchemaRules(record: unknown): readonly string[] {
  if (!keysAre(record, 'archive,cryptographicVerification,pgp,recordClass,runtime,schema,shasums')) return Object.freeze(['attestation_fields_not_closed']);
  const r = record as { schema: unknown; recordClass: unknown; cryptographicVerification: unknown; runtime: Record<string, unknown>; archive: Record<string, unknown>;
    shasums: Record<string, unknown>; pgp: Record<string, unknown> };
  const out: string[] = [];
  const need = (c: boolean, rule: string) => { if (!c) out.push(rule); };
  need(r.schema === RUNTIME_ATTESTATION_SCHEMA, 'attestation_schema_unknown');
  need(r.recordClass === 'HUMAN_RECORDED' || r.recordClass === 'SYNTHETIC_TEST', 'attestation_record_class_invalid');
  need(r.cryptographicVerification === 'NOT_PERFORMED_BY_THIS_MODULE', 'attestation_claims_cryptographic_verification');
  need(keysAre(r.runtime, 'arch,archiveFile,nodeVersion,platform') && Object.values(r.runtime as object).every((v) => typeof v === 'string' && v.length > 0 && v.length <= 128), 'attestation_runtime_invalid');
  need(keysAre(r.archive, 'bytes,sha256') && typeof r.archive.sha256 === 'string' && HEX64.test(r.archive.sha256) && Number.isSafeInteger(r.archive.bytes) && (r.archive.bytes as number) > 0,
    'attestation_archive_invalid');
  need(keysAre(r.shasums, 'entrySha256,fileSha256') && typeof r.shasums.fileSha256 === 'string' && HEX64.test(r.shasums.fileSha256) && typeof r.shasums.entrySha256 === 'string' &&
    HEX64.test(r.shasums.entrySha256), 'attestation_shasums_invalid');
  const g = r.pgp;
  if (!keysAre(g, 'check,decisionId,signatureFileSha256,signerFingerprint')) out.push('attestation_pgp_invalid');
  else if (g.check === 'HUMAN_RECORDED_CHECK')
    need(typeof g.signatureFileSha256 === 'string' && HEX64.test(g.signatureFileSha256) && typeof g.signerFingerprint === 'string' && FINGERPRINT.test(g.signerFingerprint) &&
      typeof g.decisionId === 'string' && DECISION.test(g.decisionId), 'attestation_pgp_record_invalid');
  else if (g.check === 'NOT_RECORDED') need(g.signatureFileSha256 === null && g.signerFingerprint === null && g.decisionId === null, 'attestation_pgp_record_invalid');
  else out.push('attestation_pgp_invalid');
  // A test-built record never claims a human's PGP check.
  if (r.recordClass === 'SYNTHETIC_TEST' && isPlainDataRecord(g) && g.check === 'HUMAN_RECORDED_CHECK') out.push('synthetic_record_claims_human_pgp_check');
  return Object.freeze(out);
}

export function checkRuntimeAttestation(input: RuntimeAttestationCheckInput): RuntimeAttestationCheck {
  const rules: string[] = [];
  const record = input?.record;
  const purpose = input?.purpose;
  if (purpose !== 'PRODUCTION' && purpose !== 'TEST') rules.push('purpose_invalid');
  const schema = runtimeAttestationSchemaRules(record);
  rules.push(...schema);
  const r = record as RuntimeAttestationRecord;
  const identity = runtimeIdentityOfPin(input?.pin);
  const approved = identity !== undefined && canonicalJson(input.pin) === canonicalJson(NODE_RUNTIME_PIN);
  if (identity === undefined) rules.push('pin_invalid');
  if (schema.length === 0) {
    // Purpose: production never accepts a synthetic record, a non-approved pin or an unrecorded PGP check.
    if (purpose === 'PRODUCTION') {
      if (r.recordClass === 'SYNTHETIC_TEST') rules.push('synthetic_attestation_refused_for_production');
      if (!approved) rules.push('pin_not_approved_for_production');
      if (r.pgp.check !== 'HUMAN_RECORDED_CHECK') rules.push('pgp_check_not_recorded');
    } else if (purpose === 'TEST' && r.recordClass === 'HUMAN_RECORDED') rules.push('human_record_not_a_test_record');
    // Runtime version / architecture: the record equals what the pin names.
    if (identity !== undefined) {
      if (r.runtime.nodeVersion !== identity.nodeVersion) rules.push('runtime_version_not_pin');
      if (r.runtime.platform !== identity.platform) rules.push('runtime_platform_not_pin');
      if (r.runtime.arch !== identity.arch) rules.push('runtime_arch_not_pin');
      if (r.runtime.archiveFile !== identity.archiveFile) rules.push('runtime_archive_file_not_pin');
      const pinSha = (input.pin as { sha256: string }).sha256;
      if (r.archive.sha256 !== pinSha) rules.push('archive_digest_not_pin');
      if (r.shasums.entrySha256 !== pinSha) rules.push('shasums_entry_not_pin');
    }
    // Archive / SHASUMS: the bytes handed in equal the record (and the offline pin check of the bytes).
    const archive = input.archive;
    if (!(archive instanceof Uint8Array)) rules.push('archive_bytes_absent');
    else if (sha256Hex(archive) !== r.archive.sha256 || archive.length !== r.archive.bytes) rules.push('archive_digest_not_record');
    const text = input.shasumsText;
    if (typeof text !== 'string') rules.push('shasums_text_absent');
    else if (sha256Hex(Buffer.from(text, 'utf8')) !== r.shasums.fileSha256) rules.push('shasums_file_digest_not_record');
    if (identity !== undefined) {
      const offline = checkRuntimeArchiveOffline({ archive, shasumsText: text, pin: input.pin, expected: { nodeVersion: identity.nodeVersion, nodeArchiveSha256: (input.pin as { sha256: string }).sha256 } });
      rules.push(...offline.rules.map((x) => `offline:${x}`));
    }
  }
  const unique = Object.freeze([...new Set(rules)]);
  const text = schema.length === 0 ? recordJson(record) : undefined;
  return Object.freeze({
    status: unique.length === 0 ? 'RECORD_CONSISTENT' as const : 'REFUSED' as const,
    rules: unique,
    attestationClass: schema.length > 0 ? 'INVALID' as const : r.recordClass === 'SYNTHETIC_TEST' ? 'SYNTHETIC' as const : 'HUMAN_RECORDED' as const,
    recordDigest: text === undefined ? undefined : `sha256:${sha256Hex(text)}`,
    pgpSignatureVerification: 'NOT_PERFORMED' as const,
    realArchive: 'NOT_PROVEN' as const,
    realPgp: 'NOT_PROVEN' as const,
    realRuntime: 'NOT_PROVEN' as const,
    download: 'NOT_PERFORMED' as const,
  });
}
