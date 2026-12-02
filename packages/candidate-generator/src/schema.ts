// Strict structural validation helpers. Unknown keys are rejected, every field has one type, and errors carry a JSON
// pointer only (never the value).
import { GeneratorError, type FailureCode } from './errors.ts';

export type JsonRecord = Readonly<Record<string, unknown>>;

export function pointer(parent: string, key: string | number): string {
  return `${parent}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;
}

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

export class Reader {
  readonly code: FailureCode;
  constructor(code: FailureCode) {
    this.code = code;
  }
  fail(at: string): never {
    throw new GeneratorError(this.code, at);
  }
  record(value: unknown, at: string, required: readonly string[], optional: readonly string[] = []): JsonRecord {
    if (!isRecord(value)) this.fail(at);
    const allowed = new Set([...required, ...optional]);
    for (const key of Object.keys(value)) if (!allowed.has(key)) this.fail(pointer(at, key));
    for (const key of required) if (!Object.hasOwn(value, key)) this.fail(pointer(at, key));
    return value;
  }
  string(value: unknown, at: string, pattern?: RegExp, maxLength = 512): string {
    if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) this.fail(at);
    if (/[\u0000-\u001f\u007f]/.test(value)) this.fail(at);
    if (pattern !== undefined && !pattern.test(value)) this.fail(at);
    return value;
  }
  literal<T extends string | boolean>(value: unknown, at: string, expected: T): T {
    if (value !== expected) this.fail(at);
    return expected;
  }
  safeInteger(value: unknown, at: string, min: number, max: number): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) this.fail(at);
    return value;
  }
  array(value: unknown, at: string, min: number, max: number): readonly unknown[] {
    if (!Array.isArray(value) || value.length < min || value.length > max) this.fail(at);
    return value;
  }
  stringList(value: unknown, at: string, min: number, max: number, pattern?: RegExp): readonly string[] {
    const list = this.array(value, at, min, max).map((item, index) => this.string(item, pointer(at, index), pattern, 1024));
    if (new Set(list).size !== list.length) this.fail(at);
    return list;
  }
}

export const ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const PACKAGE_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const PINNED_VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
export const SHA256_HEX = /^[0-9a-f]{64}$/;
export const DIGEST = /^sha256:[0-9a-f]{64}$/;
export const EXPORT_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;

// Parses JSON text that must be one object. Duplicate keys cannot be detected by JSON.parse; callers that need exact
// byte binding compare canonical digests instead.
export function parseJsonObject(text: string, code: FailureCode, at: string): JsonRecord {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new GeneratorError(code, at);
  }
  if (!isRecord(value)) throw new GeneratorError(code, at);
  return value;
}

// Decodes UTF-8 strictly: invalid sequences are an input error, not a replacement character.
export function decodeUtf8(bytes: Uint8Array, code: FailureCode, at: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    throw new GeneratorError(code, at);
  }
}
