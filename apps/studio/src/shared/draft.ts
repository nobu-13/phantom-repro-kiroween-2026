// Target & Conditions draft. A draft is the user's own description of what to reproduce or compare. It is NOT a
// ReproContract, it is not approved and it cannot be run: it is saved only when the user explicitly saves it in a
// native save dialog, and it always carries status DRAFT_UNVERIFIED. The same validator runs in the renderer
// (for immediate feedback) and in the main process (trust boundary, before anything is written).
import {
  CORRESPONDENCE_RELATIONS,
  ENTRY_KINDS,
  OBSERVABLE_TYPES,
  RELATIONS_BY_OBSERVABLE_TYPE,
  USAGE_KINDS,
  type CorrespondenceRelation,
  type EntryKind,
  type ObservableType,
  type UsageKind,
} from '../../../../packages/verifier-core/src/contracts/enums.ts';

export const DRAFT_FORMAT = 'phantom-repro-target-draft/v1';
export const DRAFT_STATUS = 'DRAFT_UNVERIFIED';
export const MIN_TRIALS = 3;
export const MAX_TRIALS = 20;
export const MAX_SCENARIOS = 16;
export const MAX_OBSERVABLES = 32;
export const MAX_READ_SCOPE = 32;
export const MAX_DRAFT_BYTES = 256 * 1024;

export interface DraftScenario {
  readonly scenarioId: string;
  readonly description: string;
  readonly trials: number;
}

export interface DraftObservable {
  readonly observableId: string;
  readonly observableType: ObservableType;
  readonly relation: CorrespondenceRelation;
  readonly required: boolean;
}

export interface TargetDraft {
  readonly draftFormat: typeof DRAFT_FORMAT;
  readonly status: typeof DRAFT_STATUS;
  readonly entry: EntryKind;
  readonly usage: UsageKind;
  readonly title: string;
  readonly target: {
    readonly dependencyName: string;
    readonly beforeVersion: string;
    readonly afterVersion: string;
  };
  readonly readScope: readonly string[];
  readonly scenarios: readonly DraftScenario[];
  readonly observables: readonly DraftObservable[];
  readonly notes: string;
}

export interface DraftIssue {
  readonly path: string;
  readonly message: string;
}

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
// npm package names (optionally scoped), conservative.
export const DEPENDENCY_PATTERN = /^(?:@[a-z0-9][a-z0-9._-]{0,63}\/)?[a-z0-9][a-z0-9._-]{0,127}$/;
export const VERSION_PATTERN = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,64})?$/;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function emptyDraft(entry: EntryKind = 'bug_reproduction'): TargetDraft {
  return {
    draftFormat: DRAFT_FORMAT,
    status: DRAFT_STATUS,
    entry,
    usage: 'local_only',
    title: '',
    target: { dependencyName: '', beforeVersion: '', afterVersion: '' },
    readScope: [],
    scenarios: [{ scenarioId: 'scenario-1', description: '', trials: MIN_TRIALS }],
    observables: [{ observableId: 'obs-1', observableType: 'presence', relation: 'EXACT', required: true }],
    notes: '',
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkKeys(value: Record<string, unknown>, allowed: readonly string[], path: string, issues: DraftIssue[]): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) issues.push({ path: `${path}.${key}`, message: 'Unknown field.' });
}

function checkText(value: unknown, path: string, max: number, issues: DraftIssue[], required: boolean): string {
  if (typeof value !== 'string') {
    issues.push({ path, message: 'Must be text.' });
    return '';
  }
  if (required && value.trim().length === 0) issues.push({ path, message: 'Required.' });
  if (value.length > max) issues.push({ path, message: `At most ${max} characters.` });
  if (CONTROL_CHARS.test(value)) issues.push({ path, message: 'Control characters are not allowed.' });
  return value;
}

// A read scope entry is a relative path inside the reference copy. Absolute paths, parent traversal, home
// shortcuts, drive letters and backslashes are refused: the draft never names a host path.
export function readScopeIssue(entry: string): string | undefined {
  if (entry.length === 0) return 'Empty path.';
  if (entry.length > 256) return 'At most 256 characters.';
  if (CONTROL_CHARS.test(entry)) return 'Control characters are not allowed.';
  if (entry.startsWith('/') || entry.startsWith('~') || /^[A-Za-z]:/.test(entry)) return 'Must be a relative path inside the reference copy.';
  if (entry.includes('\\')) return 'Use forward slashes.';
  if (entry.split('/').some((part) => part === '..')) return 'Parent directory segments (..) are not allowed.';
  if (/(^|\/)\.(env|ssh|aws|git)(\/|$|\.)/i.test(entry)) return 'Credential and VCS directories cannot be in the read scope.';
  return undefined;
}

export function validateDraft(value: unknown): { ok: true; draft: TargetDraft } | { ok: false; issues: DraftIssue[] } {
  const issues: DraftIssue[] = [];
  if (!isRecord(value)) return { ok: false, issues: [{ path: '$', message: 'A draft must be a JSON object.' }] };
  checkKeys(value, ['draftFormat', 'status', 'entry', 'usage', 'title', 'target', 'readScope', 'scenarios', 'observables', 'notes'], '$', issues);
  if (value.draftFormat !== DRAFT_FORMAT) issues.push({ path: '$.draftFormat', message: `Must be ${DRAFT_FORMAT}.` });
  if (value.status !== DRAFT_STATUS) issues.push({ path: '$.status', message: `A draft is always ${DRAFT_STATUS}.` });
  if (!(ENTRY_KINDS as readonly unknown[]).includes(value.entry)) issues.push({ path: '$.entry', message: 'Choose bug reproduction or change comparison.' });
  if (!(USAGE_KINDS as readonly unknown[]).includes(value.usage)) issues.push({ path: '$.usage', message: 'Choose local only or shareable.' });
  checkText(value.title, '$.title', 120, issues, true);
  checkText(value.notes, '$.notes', 4000, issues, false);

  if (!isRecord(value.target)) issues.push({ path: '$.target', message: 'Required.' });
  else {
    checkKeys(value.target, ['dependencyName', 'beforeVersion', 'afterVersion'], '$.target', issues);
    const name = checkText(value.target.dependencyName, '$.target.dependencyName', 214, issues, true);
    if (name.length > 0 && !DEPENDENCY_PATTERN.test(name)) issues.push({ path: '$.target.dependencyName', message: 'Use an npm package name such as candy-counter or @scope/name.' });
    const before = checkText(value.target.beforeVersion, '$.target.beforeVersion', 80, issues, true);
    const after = checkText(value.target.afterVersion, '$.target.afterVersion', 80, issues, true);
    if (before.length > 0 && !VERSION_PATTERN.test(before)) issues.push({ path: '$.target.beforeVersion', message: 'Use an exact version such as 1.0.0.' });
    if (after.length > 0 && !VERSION_PATTERN.test(after)) issues.push({ path: '$.target.afterVersion', message: 'Use an exact version such as 1.1.0.' });
    if (before.length > 0 && before === after) issues.push({ path: '$.target.afterVersion', message: 'The after version must differ from the before version.' });
  }

  if (!Array.isArray(value.readScope)) issues.push({ path: '$.readScope', message: 'Must be a list.' });
  else {
    if (value.readScope.length > MAX_READ_SCOPE) issues.push({ path: '$.readScope', message: `At most ${MAX_READ_SCOPE} entries.` });
    const seen = new Set<string>();
    value.readScope.forEach((entry, i) => {
      if (typeof entry !== 'string') return issues.push({ path: `$.readScope[${i}]`, message: 'Must be text.' });
      const problem = readScopeIssue(entry);
      if (problem) issues.push({ path: `$.readScope[${i}]`, message: problem });
      if (seen.has(entry)) issues.push({ path: `$.readScope[${i}]`, message: 'Duplicate entry.' });
      seen.add(entry);
      return undefined;
    });
  }

  const checkIdList = (list: unknown, path: string, key: string, max: number, each: (item: Record<string, unknown>, p: string) => void): void => {
    if (!Array.isArray(list)) return void issues.push({ path, message: 'Must be a list.' });
    if (list.length === 0) issues.push({ path, message: 'Add at least one.' });
    if (list.length > max) issues.push({ path, message: `At most ${max}.` });
    const ids = new Set<string>();
    list.forEach((item, i) => {
      const p = `${path}[${i}]`;
      if (!isRecord(item)) return void issues.push({ path: p, message: 'Must be an object.' });
      const id = item[key];
      if (typeof id !== 'string' || !ID_PATTERN.test(id)) issues.push({ path: `${p}.${key}`, message: 'Use lowercase letters, digits and hyphens (max 64).' });
      else if (ids.has(id)) issues.push({ path: `${p}.${key}`, message: 'Duplicate identifier.' });
      else ids.add(id);
      each(item, p);
    });
  };

  checkIdList(value.scenarios, '$.scenarios', 'scenarioId', MAX_SCENARIOS, (item, p) => {
    checkKeys(item, ['scenarioId', 'description', 'trials'], p, issues);
    checkText(item.description, `${p}.description`, 500, issues, true);
    if (typeof item.trials !== 'number' || !Number.isInteger(item.trials) || item.trials < MIN_TRIALS || item.trials > MAX_TRIALS)
      issues.push({ path: `${p}.trials`, message: `Whole number from ${MIN_TRIALS} to ${MAX_TRIALS} per cell.` });
  });

  checkIdList(value.observables, '$.observables', 'observableId', MAX_OBSERVABLES, (item, p) => {
    checkKeys(item, ['observableId', 'observableType', 'relation', 'required'], p, issues);
    const type = item.observableType;
    if (!(OBSERVABLE_TYPES as readonly unknown[]).includes(type)) issues.push({ path: `${p}.observableType`, message: 'Unknown observable type.' });
    if (!(CORRESPONDENCE_RELATIONS as readonly unknown[]).includes(item.relation)) issues.push({ path: `${p}.relation`, message: 'Unknown relation.' });
    else if ((OBSERVABLE_TYPES as readonly unknown[]).includes(type) && !RELATIONS_BY_OBSERVABLE_TYPE[type as ObservableType].includes(item.relation as CorrespondenceRelation))
      issues.push({ path: `${p}.relation`, message: `Not allowed for ${String(type)} observables.` });
    if (typeof item.required !== 'boolean') issues.push({ path: `${p}.required`, message: 'Must be true or false.' });
  });

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, draft: value as unknown as TargetDraft };
}

export function allowedRelations(type: ObservableType): readonly CorrespondenceRelation[] {
  return RELATIONS_BY_OBSERVABLE_TYPE[type];
}

export { ENTRY_KINDS, OBSERVABLE_TYPES, USAGE_KINDS };
export type { CorrespondenceRelation, EntryKind, ObservableType, UsageKind };

export function serializeDraft(draft: TargetDraft): string {
  return `${JSON.stringify(draft, null, 2)}\n`;
}
