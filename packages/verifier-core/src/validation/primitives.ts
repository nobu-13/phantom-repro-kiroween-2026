// Primitive formats used by the artifact schemas. Pure functions, no I/O.

export type DigestString = `sha256:${string}`;

// design.md §2.6: "sha256:" + 64 lowercase hex characters.
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;
const DIGEST_ANY_CASE_PATTERN = /^sha256:[0-9a-fA-F]{64}$/;

// design.md §2.6: "0", or an optional "-" followed by digits without a leading zero.
const CANONICAL_INTEGER_STRING_PATTERN = /^(?:0|-?[1-9][0-9]*)$/;

// C0 controls and DEL.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

export type DigestFormatRule = 'expected_digest_string' | 'digest_uppercase_hex' | 'digest_malformed';

export function digestFormatRule(value: unknown): DigestFormatRule | undefined {
  if (typeof value !== 'string') return 'expected_digest_string';
  if (DIGEST_PATTERN.test(value)) return undefined;
  if (DIGEST_ANY_CASE_PATTERN.test(value)) return 'digest_uppercase_hex';
  return 'digest_malformed';
}

export function isDigestString(value: unknown): value is DigestString {
  return digestFormatRule(value) === undefined;
}

export function isCanonicalIntegerString(value: unknown): value is string {
  return typeof value === 'string' && CANONICAL_INTEGER_STRING_PATTERN.test(value);
}

// The Design Closure fixes no syntax for identifiers or version labels.
// Core-1 only requires a non-empty, well-formed string without control characters.
export function isPlainLabel(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.isWellFormed() && !CONTROL_CHARACTER.test(value);
}

// requirements.md §3.2 / §3.4 forbid floating version specifiers (浮動する版指定) for pinned versions.
// Core-1 does not require SemVer. It only rejects the common range / wildcard / tag markers.
const FLOATING_MARKERS = /[\^~*<>=|\s]/;
const FLOATING_TAGS = new Set(['latest', 'next']);

export function isPinnedVersionLabel(value: unknown): value is string {
  if (!isPlainLabel(value) || FLOATING_MARKERS.test(value) || FLOATING_TAGS.has(value)) return false;
  // Wildcard segments such as "22.x" or "1.X.0".
  return !value.split('.').some((segment) => segment === 'x' || segment === 'X');
}

// Minimal safety boundary for file paths in Candidate / ShareManifest / ChangeSet scope:
// no host absolute path (POSIX "/", Windows drive "C:", UNC or any backslash),
// no ".." segment, no control characters, not empty.
const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;

export function isSafeRelativePath(value: unknown): value is string {
  if (!isPlainLabel(value)) return false;
  if (value.startsWith('/') || value.includes('\\') || WINDOWS_DRIVE_PREFIX.test(value)) return false;
  return !value.split('/').includes('..');
}
