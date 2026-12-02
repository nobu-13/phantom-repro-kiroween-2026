// H-11 (Human Decision: option (a)): the canonical invocation of a Candidate or reference entry inside the execution
// unit, and the scenario input the Runner supplies.
//   argv   [GUEST_NODE_BINARY, /phantom/app/<entry>, /phantom/in/scenario.json] (exactly three elements)
//   cwd    /phantom/app
//   env    the closed allowlist of design.md §5.2 (nothing inherited)
//   input  one canonical JSON file: an array of at most 256 plain objects, at most 64 KiB, UTF-8 without BOM,
//          byte-identical for the reference and the phantom side, bound to the reference bug scenario digest
//   output one stdout-json/v1 document (top-level keys = contract observable ids); stderr is diagnostics only
// No shell is involved: argv is an array, every element is checked against a metacharacter-free character set.
import { createHash } from 'node:crypto';
import { canonicalJson, canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';

export const GUEST_NODE_BINARY = '/opt/phantom/node/bin/node' as const;
export const GUEST_SCENARIO_PATH = '/phantom/in/scenario.json' as const;
export const GUEST_WORKDIR = '/phantom/app' as const;
export const MAX_SCENARIO_BYTES = 65536;
export const MAX_SCENARIO_ITEMS = 256;
export const INVOCATION_ENV = Object.freeze({ PATH: '/usr/bin:/bin', HOME: '/phantom/home', TMPDIR: '/tmp', LANG: 'C.UTF-8', TZ: 'UTC' });
// Characters that no shell treats specially. Applied to every argv element and every path the Runner hands over.
export const SAFE_ARG = /^[A-Za-z0-9/._-]{1,256}$/;
const ENTRY = /^[a-z0-9][a-z0-9._-]{0,63}(\/[a-z0-9][a-z0-9._-]{0,63}){0,3}\.(mjs|js)$/;

export interface Invocation {
  readonly argv: readonly [string, string, string];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export type InvocationResult = { readonly ok: true; readonly invocation: Invocation } | { readonly ok: false; readonly rules: readonly string[] };

export function buildInvocation(entry: string): InvocationResult {
  if (typeof entry !== 'string' || !ENTRY.test(entry) || entry.split('/').some((s) => s === '..' || s === '.')) return { ok: false, rules: ['entry_invalid'] };
  return { ok: true, invocation: Object.freeze({ argv: Object.freeze([GUEST_NODE_BINARY, `${GUEST_WORKDIR}/${entry}`, GUEST_SCENARIO_PATH] as const), cwd: GUEST_WORKDIR, env: INVOCATION_ENV }) };
}

// Checks an invocation received from anywhere (request, plan, agent request) against the fixed contract and the bundle
// file list: the entry must be a bundle file under /phantom/app.
export function validateInvocation(value: unknown, bundleFiles: readonly string[]): readonly string[] {
  const rules: string[] = [];
  if (!isPlainDataRecord(value) || Object.keys(value).sort().join(',') !== 'argv,cwd,env') return ['invocation_schema_invalid'];
  const { argv, cwd, env } = value;
  if (!Array.isArray(argv) || argv.length !== 3) rules.push('argv_shape_invalid');
  else {
    if (!argv.every((a) => typeof a === 'string' && SAFE_ARG.test(a))) rules.push('argv_unsafe_characters');
    if (argv[0] !== GUEST_NODE_BINARY) rules.push('argv_runtime_not_pinned');
    if (typeof argv[1] !== 'string' || !argv[1].startsWith(`${GUEST_WORKDIR}/`) || !bundleFiles.includes(argv[1]) || !ENTRY.test(argv[1].slice(GUEST_WORKDIR.length + 1)))
      rules.push('argv_entry_not_in_bundle');
    if (argv[2] !== GUEST_SCENARIO_PATH) rules.push('argv_scenario_path_not_fixed');
  }
  if (cwd !== GUEST_WORKDIR) rules.push('cwd_not_fixed');
  if (!isPlainDataRecord(env) || canonicalJson(env) !== canonicalJson(INVOCATION_ENV)) rules.push('env_not_allowlist');
  return Object.freeze(rules);
}

// --- scenario input ------------------------------------------------------------------------------------------------

export interface ScenarioFile {
  readonly scenarioId: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly inputDigest: string;
}

export type ScenarioFileResult = { readonly ok: true; readonly file: ScenarioFile } | { readonly ok: false; readonly rules: readonly string[] };

// The reference bug scenario digest rule (candidate-generator scenarioInputDigest), recomputed independently.
export function scenarioInputDigestOf(items: unknown): string | undefined {
  return canonicalSha256Digest({ format: 'phantom-repro/scenario-input/v1', items });
}

function checkItems(items: unknown): string[] {
  if (!Array.isArray(items)) return ['scenario_not_array'];
  if (items.length > MAX_SCENARIO_ITEMS) return ['scenario_too_many_items'];
  return items.every((i) => isPlainDataRecord(i)) ? [] : ['scenario_item_not_object'];
}

// Builds the bytes the Runner places at GUEST_SCENARIO_PATH: canonical JSON of the items plus a newline.
export function buildScenarioFile(scenarioId: string, items: unknown, expectedInputDigest: string): ScenarioFileResult {
  const rules = checkItems(items);
  const text = canonicalJson(items);
  if (text === undefined) rules.push('scenario_not_canonicalizable');
  const inputDigest = scenarioInputDigestOf(items);
  if (inputDigest === undefined || inputDigest !== expectedInputDigest) rules.push('scenario_input_digest_mismatch');
  if (rules.length > 0 || text === undefined || inputDigest === undefined) return { ok: false, rules: Object.freeze([...new Set(rules)]) };
  const bytes = new TextEncoder().encode(`${text}\n`);
  if (bytes.length > MAX_SCENARIO_BYTES) return { ok: false, rules: Object.freeze(['scenario_too_large']) };
  return { ok: true, file: Object.freeze({ scenarioId, bytes, sha256: createHash('sha256').update(bytes).digest('hex'), inputDigest }) };
}

// Validates scenario bytes received back (for example the bytes a later Agent reports it placed): exactly the canonical
// form, so that two readers cannot see different items.
export function validateScenarioBytes(bytes: Uint8Array, expectedInputDigest: string): readonly string[] {
  if (bytes.length > MAX_SCENARIO_BYTES) return ['scenario_too_large'];
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return ['scenario_bom'];
  let items: unknown;
  try {
    items = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return ['scenario_not_utf8_json'];
  }
  const rebuilt = buildScenarioFile('check', items, expectedInputDigest);
  if (!rebuilt.ok) return rebuilt.rules;
  return Buffer.compare(Buffer.from(rebuilt.file.bytes), Buffer.from(bytes)) === 0 ? [] : ['scenario_not_canonical'];
}
