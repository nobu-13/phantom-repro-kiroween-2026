// Artifact digest (design.md §2.6, TA-REQ-23):
//   digest = "sha256:" + lowercase hex( SHA-256( UTF-8( JCS(envelope) ) ) )
// The PHANTOM REPRO JSON policy runs first (buildDigestEnvelope). Only canonicalization is
// delegated to the `canonicalize` package (RFC 8785 Appendix G); hashing uses node:crypto.
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import { IssueCollector, type ValidationResult } from '../validation/issues.ts';
import { checkJsonValue } from '../validation/json-value.ts';
import type { DigestString } from '../validation/primitives.ts';
import { buildDigestEnvelope, type DigestEnvelope } from './envelope.ts';

// Canonical JSON text of an envelope that already passed buildDigestEnvelope.
export function canonicalEnvelopeText(envelope: DigestEnvelope): string {
  const text = canonicalize(envelope);
  // After the PHANTOM policy check every value is serialisable; anything else is a programming error.
  if (typeof text !== 'string') throw new Error('canonicalize_returned_no_text');
  return text;
}

// SHA-256(UTF-8(JCS(value))) for a trusted, package-internal value (no envelope).
// Used for the Verifier policy digest (HD-G-03). The value must satisfy the JSON policy;
// a violation is a programming error in this package, so it throws.
export function digestTrustedJson(value: unknown): DigestString {
  const issues = new IssueCollector('artifact_invalid');
  checkJsonValue(value, '', issues);
  if (issues.size > 0) throw new Error('trusted_value_violates_json_policy');
  const text = canonicalize(value);
  if (typeof text !== 'string') throw new Error('canonicalize_returned_no_text');
  return digestCanonicalText(text);
}

// RFC 8785 canonical text of a value that already passed the JSON policy (used by EXACT).
// A policy violation here is a programming error: validated inputs are expected.
export function canonicalJsonText(value: unknown): string {
  const issues = new IssueCollector('artifact_invalid');
  checkJsonValue(value, '', issues);
  if (issues.size > 0) throw new Error('canonical_value_violates_json_policy');
  const text = canonicalize(value);
  if (typeof text !== 'string') throw new Error('canonicalize_returned_no_text');
  return text;
}

export function digestCanonicalText(text: string): DigestString {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

export function computeArtifactDigest(artifact: unknown): ValidationResult<DigestString> {
  const envelope = buildDigestEnvelope(artifact);
  if (!envelope.ok) return envelope;
  return Object.freeze({ ok: true as const, value: digestCanonicalText(canonicalEnvelopeText(envelope.value)) });
}
