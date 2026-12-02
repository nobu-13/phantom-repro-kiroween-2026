// Stage 2A (G-18): the closed observation extractor registry of design.md §9.1 (Human Decision OQ-B-08). Pure: the
// extractors read captured bytes and facts that a later, separately authorized Runner Agent would produce. Nothing
// here reads a stream or a file, or starts anything. No Contract or Candidate code is evaluated; values are not interpreted
// (domain checks and comparison stay in Task A).
import { validateJsonValue, type JsonValue } from '@phantom-repro/verifier-core';

export const EXTRACTOR_IDS = Object.freeze(['process-exit-status/v1', 'observation-file-json/v1', 'stdout-json/v1', 'stderr-json/v1'] as const);
export type ExtractorId = (typeof EXTRACTOR_IDS)[number];

export function isExtractorId(value: unknown): value is ExtractorId {
  return typeof value === 'string' && (EXTRACTOR_IDS as readonly string[]).includes(value);
}

export interface CapturedStream {
  readonly bytes: Uint8Array;
  // True when the capture stopped at the stream limit. A truncated stream is never parsed.
  readonly truncated: boolean;
}

export type CapturedExit =
  | { readonly kind: 'exited'; readonly code: number }
  | { readonly kind: 'signaled'; readonly signal: string }
  | { readonly kind: 'not_observed' };

export type CapturedObservationFile =
  | { readonly kind: 'absent' }
  | { readonly kind: 'not_regular' }
  | { readonly kind: 'regular'; readonly bytes: Uint8Array; readonly truncated: boolean };

export interface CapturedTrialOutput {
  readonly exit: CapturedExit;
  readonly stdout: CapturedStream;
  readonly stderr: CapturedStream;
  readonly observationFile: CapturedObservationFile;
}

export type ExtractionStatus = 'ok' | 'missing' | 'extractor_failed';

export interface ExtractedObservation {
  readonly observableId: string;
  readonly extractionStatus: ExtractionStatus;
  readonly value?: JsonValue;
  // Closed reason for missing / extractor_failed (private, never written to a RunRecord).
  readonly rule?: string;
}

type Parsed = { readonly ok: true; readonly value: Record<string, unknown> } | { readonly ok: false; readonly rule: string };

// Duplicate object keys are invisible after JSON.parse, so the text is scanned once more. The text is already known
// to be valid JSON, which keeps the scanner small: it only tracks strings, object keys and nesting.
function hasDuplicateKey(text: string): boolean {
  const stack: { keys: Set<string> | null; expectKey: boolean }[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const token = text.slice(i, j + 1);
      const top = stack.at(-1);
      if (top !== undefined && top.keys !== null && top.expectKey) {
        const key = JSON.parse(token) as string;
        if (top.keys.has(key)) return true;
        top.keys.add(key);
        top.expectKey = false;
      }
      i = j + 1;
      continue;
    }
    if (c === '{') stack.push({ keys: new Set(), expectKey: true });
    else if (c === '[') stack.push({ keys: null, expectKey: false });
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',') {
      const top = stack.at(-1);
      if (top !== undefined && top.keys !== null) top.expectKey = true;
    }
    i += 1;
  }
  return false;
}

// -0 and integers outside the safe range cannot be carried exactly: JSON.parse would silently change them
// (9007199254740993 becomes 9007199254740992). The extractor refuses them instead of recording a different value.
function hasInexactNumber(value: unknown): boolean {
  if (typeof value === 'number') return Object.is(value, -0) || (Number.isInteger(value) && !Number.isSafeInteger(value));
  if (Array.isArray(value)) return value.some(hasInexactNumber);
  if (value !== null && typeof value === 'object') return Object.values(value).some(hasInexactNumber);
  return false;
}

// One UTF-8 JSON document whose top level is an object. Surrounding JSON whitespace is allowed (JSON.parse accepts
// exactly space, tab, LF and CR around a value). BOM, invalid UTF-8, extra bytes, several documents, duplicate keys,
// -0, integers beyond the safe range and values outside the Task A JSON policy are refused.
export function parseJsonDocument(bytes: Uint8Array): Parsed {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { ok: false, rule: 'json_bom' };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { ok: false, rule: 'json_invalid_utf8' };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, rule: 'json_not_single_document' };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { ok: false, rule: 'json_top_level_not_object' };
  if (hasDuplicateKey(text)) return { ok: false, rule: 'json_duplicate_key' };
  if (hasInexactNumber(value)) return { ok: false, rule: 'json_number_not_exact' };
  if (!validateJsonValue(value).ok) return { ok: false, rule: 'json_value_outside_task_a_policy' };
  return { ok: true, value: value as Record<string, unknown> };
}

const failed = (observableId: string, rule: string): ExtractedObservation => Object.freeze({ observableId, extractionStatus: 'extractor_failed', rule });
const missing = (observableId: string, rule: string): ExtractedObservation => Object.freeze({ observableId, extractionStatus: 'missing', rule });

function fromDocument(observableId: string, bytes: Uint8Array, truncated: boolean): ExtractedObservation {
  if (truncated) return failed(observableId, 'stream_truncated');
  const parsed = parseJsonDocument(bytes);
  if (!parsed.ok) return failed(observableId, parsed.rule);
  if (!Object.hasOwn(parsed.value, observableId)) return missing(observableId, 'key_absent');
  return Object.freeze({ observableId, extractionStatus: 'ok', value: parsed.value[observableId] as JsonValue });
}

export function extractObservation(extractorId: unknown, observableId: string, output: CapturedTrialOutput): ExtractedObservation {
  if (!isExtractorId(extractorId)) return failed(observableId, 'extractor_not_in_registry');
  switch (extractorId) {
    case 'process-exit-status/v1': {
      const exit = output.exit;
      if (exit.kind === 'exited') {
        return Number.isSafeInteger(exit.code) && exit.code >= 0 && exit.code <= 255
          ? Object.freeze({ observableId, extractionStatus: 'ok', value: exit.code })
          : failed(observableId, 'exit_code_out_of_range');
      }
      if (exit.kind === 'signaled') {
        return /^SIG[A-Z0-9]{1,16}$/.test(exit.signal)
          ? Object.freeze({ observableId, extractionStatus: 'ok', value: `SIGNAL:${exit.signal}` })
          : failed(observableId, 'signal_name_invalid');
      }
      return failed(observableId, 'exit_not_observed');
    }
    case 'stdout-json/v1':
      return fromDocument(observableId, output.stdout.bytes, output.stdout.truncated);
    case 'stderr-json/v1':
      return fromDocument(observableId, output.stderr.bytes, output.stderr.truncated);
    case 'observation-file-json/v1': {
      const file = output.observationFile;
      if (file.kind === 'absent') return missing(observableId, 'observation_file_absent');
      if (file.kind === 'not_regular') return failed(observableId, 'observation_file_not_regular');
      return fromDocument(observableId, file.bytes, file.truncated);
    }
  }
}
