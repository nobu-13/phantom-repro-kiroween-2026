// Canonical JSON and SHA-256 digest for closed private records (Runner Policy).
// Supported values: plain objects with string keys, dense plain arrays (B2-P1b ledger records), strings,
// booleans and safe integers. Keys are sorted by UTF-16 code units and strings use JSON string escaping, so for
// this subset the output equals the RFC 8785 (JCS) serialization. Anything else (sparse or decorated arrays,
// non-safe-integer numbers, null, accessors, symbols, class instances) is not canonicalizable and yields
// undefined (fail-closed). The Runner Policy schema has no array field, so a policy with an array never validates.
import { createHash } from 'node:crypto';
import { isDigestString, type DigestString } from '@phantom-repro/verifier-core';

export function isPlainDataRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) return false;
  }
  return true;
}

export function canonicalJson(value: unknown): string | undefined {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isSafeInteger(value) ? String(value) : undefined;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) return undefined;
    const items: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, i);
      if (descriptor === undefined || !('value' in descriptor)) return undefined;
      const item = canonicalJson(descriptor.value);
      if (item === undefined) return undefined;
      items.push(item);
    }
    return `[${items.join(',')}]`;
  }
  if (!isPlainDataRecord(value)) return undefined;
  const parts: string[] = [];
  for (const key of Object.keys(value).sort()) {
    const member = canonicalJson(value[key]);
    if (member === undefined) return undefined;
    parts.push(`${JSON.stringify(key)}:${member}`);
  }
  return `{${parts.join(',')}}`;
}

export function canonicalSha256Digest(value: unknown): DigestString | undefined {
  const canonical = canonicalJson(value);
  if (canonical === undefined) return undefined;
  const digest = `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
  return isDigestString(digest) ? digest : undefined;
}
