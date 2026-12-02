// Bundled synthetic cases. Only the fixtures listed here can be loaded: the CLI never reads a fixture from a
// path given on the command line and never executes anything from a fixture (fixtures are JSON data only).
// Variants are static patches stored in the same fixture file; applying one only replaces whole fields of
// the matching run entries with the values written in the fixture.
import fs from 'node:fs';
import { FIXTURE_FORMAT } from './labels.ts';

export const CASE_IDS = Object.freeze(['candy-counter'] as const);
export type CaseId = (typeof CASE_IDS)[number];

const FIXTURE_FILES: Readonly<Record<CaseId, URL>> = Object.freeze({
  'candy-counter': new URL('../fixtures/candy-counter.fixture.json', import.meta.url),
});

// Fields of a run entry that a variant may replace. evidenceClass, producerId, trials and the cell are not
// patchable: a variant cannot relabel synthetic records as measured or change who produced them.
const PATCHABLE_RUN_FIELDS: ReadonlySet<string> = new Set(['environment', 'observations', 'engagement', 'targetSubstitution', 'provenanceAssurance']);

const MAX_FIXTURE_BYTES = 1024 * 1024;

export type JsonObject = Record<string, unknown>;

export interface FixtureRun extends JsonObject {
  scenarioId: string;
  cell: string;
  trials: number[];
}

export interface Fixture extends JsonObject {
  fixtureFormat: string;
  caseId: CaseId;
  projectRequest: JsonObject;
  contract: JsonObject;
  changeSet: JsonObject;
  runtimeProfile: JsonObject;
  candidate: JsonObject;
  referenceSnapshotDigest: string;
  approvals: JsonObject[];
  runs: FixtureRun[];
  variants: Record<string, JsonObject>;
}

export class CaseError extends Error {}

export function isCaseId(value: string): value is CaseId {
  return (CASE_IDS as readonly string[]).includes(value);
}

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

export function loadFixture(caseId: CaseId): Fixture {
  const file = FIXTURE_FILES[caseId];
  const bytes = fs.readFileSync(file);
  if (bytes.length > MAX_FIXTURE_BYTES) throw new CaseError('fixture_too_large');
  const parsed: unknown = JSON.parse(bytes.toString('utf8'));
  if (!isObject(parsed) || parsed.fixtureFormat !== FIXTURE_FORMAT || parsed.caseId !== caseId) throw new CaseError('fixture_format_invalid');
  for (const key of ['projectRequest', 'contract', 'changeSet', 'runtimeProfile', 'candidate', 'variants'])
    if (!isObject(parsed[key])) throw new CaseError(`fixture_field_invalid:${key}`);
  if (typeof parsed.referenceSnapshotDigest !== 'string') throw new CaseError('fixture_field_invalid:referenceSnapshotDigest');
  if (!Array.isArray(parsed.approvals) || !parsed.approvals.every(isObject)) throw new CaseError('fixture_field_invalid:approvals');
  if (!Array.isArray(parsed.runs) || parsed.runs.length === 0) throw new CaseError('fixture_field_invalid:runs');
  for (const run of parsed.runs as unknown[]) {
    if (!isObject(run) || typeof run.scenarioId !== 'string' || typeof run.cell !== 'string') throw new CaseError('fixture_run_invalid');
    if (!Array.isArray(run.trials) || run.trials.length === 0 || !run.trials.every((t) => Number.isSafeInteger(t) && (t as number) > 0))
      throw new CaseError('fixture_run_trials_invalid');
  }
  return parsed as Fixture;
}

export function variantNames(fixture: Fixture): string[] {
  return Object.keys(fixture.variants).sort();
}

export interface VariantInfo {
  readonly name: string;
  readonly description: string;
  readonly expectedOverallVerdict: string;
  readonly expectedReason: string;
}

export function variantInfo(fixture: Fixture, name: string): VariantInfo {
  const variant = Object.hasOwn(fixture.variants, name) ? fixture.variants[name] : undefined;
  if (variant === undefined) throw new CaseError('variant_unknown');
  return Object.freeze({
    name,
    description: String(variant.description),
    expectedOverallVerdict: String(variant.expectedOverallVerdict),
    expectedReason: String(variant.expectedReason),
  });
}

// Returns a new fixture with the variant's static patches applied. The input fixture is not changed.
export function applyVariant(fixture: Fixture, name: string): Fixture {
  const variant = Object.hasOwn(fixture.variants, name) ? fixture.variants[name] : undefined;
  if (variant === undefined || !Array.isArray(variant.patches)) throw new CaseError('variant_unknown');
  const copy = structuredClone(fixture);
  for (const patch of variant.patches as unknown[]) {
    if (!isObject(patch) || !isObject(patch.set)) throw new CaseError('variant_patch_invalid');
    const targets = copy.runs.filter((run) => run.scenarioId === patch.scenarioId && run.cell === patch.cell);
    if (targets.length !== 1) throw new CaseError('variant_patch_target_invalid');
    for (const [field, value] of Object.entries(patch.set)) {
      if (!PATCHABLE_RUN_FIELDS.has(field)) throw new CaseError('variant_patch_field_not_allowed');
      (targets[0] as JsonObject)[field] = structuredClone(value);
    }
  }
  return copy;
}
