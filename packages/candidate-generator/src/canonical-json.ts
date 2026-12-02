// Deterministic JSON for digests and for the files the generator writes. Accepts only plain objects, arrays, strings,
// booleans, null and safe integers (no floats, no undefined, no functions). Object keys are sorted by UTF-16 code
// units, which equals RFC 8785 ordering for this value domain. Numbers are safe integers, so their text is unique.
import { createHash } from 'node:crypto';

export type CanonicalValue = null | boolean | number | string | readonly CanonicalValue[] | { readonly [key: string]: CanonicalValue };

function check(value: unknown, depth: number): void {
  if (depth > 64) throw new Error('canonical_json_too_deep');
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('canonical_json_non_integer');
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) check(item, depth + 1);
    return;
  }
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    for (const item of Object.values(value)) check(item, depth + 1);
    return;
  }
  throw new Error('canonical_json_unsupported_value');
}

function write(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return JSON.stringify(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(write).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${write(record[key])}`).join(',')}}`;
}

// Canonical one-line text. Throws on values outside the domain: callers pass generator-built values only.
export function canonicalJson(value: unknown): string {
  check(value, 0);
  return write(value);
}

// Stable, human-readable text for files the generator writes: sorted keys, two-space indent, LF, final newline.
export function prettyCanonicalJson(value: unknown): string {
  check(value, 0);
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v !== null && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v as object).sort()) out[key] = sort((v as Record<string, unknown>)[key]);
      return out;
    }
    return v;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

// "sha256:" + hex of the canonical text. Used for every digest this package defines.
export function canonicalDigest(value: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(value))}`;
}

// Digest of a source tree given as (relative path, bytes) pairs. Used for the generator code identity; the caller
// supplies the bytes (the generator never reads its own source).
export function sourceTreeDigest(entries: readonly { readonly path: string; readonly bytes: Uint8Array }[]): string {
  const listing = [...entries]
    .map((entry) => ({ path: entry.path, sha256: sha256Hex(entry.bytes) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return canonicalDigest({ format: 'phantom-repro/source-tree/v1', files: listing });
}
