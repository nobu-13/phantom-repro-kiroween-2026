// HD-0036-A WP-5 (WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY): the parse of a reported OS process identity and its
// comparison with the identity a Runner recorded at its start. Pure: the texts are passed in (a fake in this scope);
// no process table is read, no system value is queried and no program is started here. The OS binding that would
// produce these texts (a ps / sysctl reading) is HD-0036-B and is denied in this scope.
//
// Inputs (the text forms the future binding is expected to hand over; their real-OS form is NOT_PROVEN):
//   status text   zero or one row "PID PPID PGID LSTART" for the queried pid, an optional header row starting with
//                 "PID"; LSTART is "Www Mmm d hh:mm:ss yyyy" (one-second resolution, host local time)
//   boot session  the boot session UUID (36 characters, 8-4-4-4-12 hex), the same for the whole boot
// The identity of an OS process is (pid, start time token, boot session). A pid alone never identifies anything.
//
// compareProcessIdentity:
//   SAME                   the same triple: the recorded program is (as far as the text shows) still running
//   GONE                   the status text has no row for the pid, in the same boot session
//   BOOT_SESSION_CHANGED   the host booted again since the record: the recorded program cannot be running; a row
//                          with the pid now is another program
//   PID_REUSE_SUSPECTED    a row with the pid but another start time: another program has the pid
//   UNVERIFIABLE           anything not well formed, a missing record, a missing boot session, another pid
// Limits (NOT_PROVEN): two programs started within the same second with the same pid are not distinguished; the texts
// can be wrong or stale (a reading is a snapshot); the start time is host local time and moves with a time zone change.
import type { ProcessIdentity } from './reference-probe-recovery.ts';

export type ProcessStatusParse =
  | { readonly status: 'ROW'; readonly pid: number; readonly ppid: number; readonly pgid: number; readonly startTimeToken: string }
  | { readonly status: 'NO_ROW' }
  | { readonly status: 'UNPARSEABLE'; readonly rule: string };
export type IdentityComparison = 'SAME' | 'GONE' | 'BOOT_SESSION_CHANGED' | 'PID_REUSE_SUSPECTED' | 'UNVERIFIABLE';

const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const WEEKDAYS = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
const BOOT_SESSION = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
const START_TOKEN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}$/;
const MAX_STATUS_TEXT = 4096;
const pid = (v: string) => (/^[1-9][0-9]{0,9}$/.test(v) && Number(v) <= 2147483647 ? Number(v) : undefined);
const pad = (n: number) => String(n).padStart(2, '0');

// One status row. The start time becomes the token yyyy-mm-ddThh:mm:ss (no time zone; never converted to an epoch).
export function parseProcessStatusText(text: unknown, queriedPid: unknown): ProcessStatusParse {
  const bad = (rule: string): ProcessStatusParse => Object.freeze({ status: 'UNPARSEABLE' as const, rule });
  if (typeof text !== 'string' || text.length > MAX_STATUS_TEXT || /[\0\r]/.test(text)) return bad('status_text_invalid');
  if (typeof queriedPid !== 'number' || !Number.isSafeInteger(queriedPid) || queriedPid <= 0) return bad('queried_pid_invalid');
  const rows = text.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  const data = rows[0]?.startsWith('PID') ? rows.slice(1) : rows;
  if (data.length === 0) return Object.freeze({ status: 'NO_ROW' as const });
  if (data.length > 1) return bad('status_more_than_one_row');
  const t = (data[0] as string).split(/ +/);
  if (t.length !== 8) return bad('status_row_form');
  const [p, pp, pg, dow, mon, day, clock, year] = t as [string, string, string, string, string, string, string, string];
  const ids = [pid(p), pid(pp) ?? (pp === '0' ? 0 : undefined), pid(pg)];
  if (ids.some((v) => v === undefined)) return bad('status_row_ids');
  if (ids[0] !== queriedPid) return bad('status_row_other_pid');
  const month = MONTHS.indexOf(mon) + 1;
  const d = /^[0-9]{1,2}$/.test(day) ? Number(day) : 0;
  const hms = clock.match(/^([0-9]{2}):([0-9]{2}):([0-9]{2})$/);
  if (!WEEKDAYS.has(dow) || month === 0 || d < 1 || d > 31 || hms === null || !/^[0-9]{4}$/.test(year)) return bad('status_row_start_time');
  const [h, mi, s] = [Number(hms[1]), Number(hms[2]), Number(hms[3])];
  if (h > 23 || mi > 59 || s > 60) return bad('status_row_start_time');
  return Object.freeze({ status: 'ROW' as const, pid: ids[0] as number, ppid: ids[1] as number, pgid: ids[2] as number, startTimeToken: `${year}-${pad(month)}-${pad(d)}T${clock}` });
}

export function parseBootSession(text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined;
  const v = text.trim();
  return BOOT_SESSION.test(v) ? v.toUpperCase() : undefined;
}

const isIdentity = (v: unknown): v is ProcessIdentity =>
  typeof v === 'object' && v !== null && typeof (v as ProcessIdentity).pid === 'number' && Number.isSafeInteger((v as ProcessIdentity).pid) && (v as ProcessIdentity).pid > 0 &&
  typeof (v as ProcessIdentity).startTimeToken === 'string' && START_TOKEN.test((v as ProcessIdentity).startTimeToken) &&
  typeof (v as ProcessIdentity).bootSessionId === 'string' && BOOT_SESSION.test((v as ProcessIdentity).bootSessionId);

export interface IdentityObservationInput {
  readonly recorded: unknown;
  readonly statusText: unknown;
  readonly bootSessionText: unknown;
}
export interface IdentityObservation {
  readonly comparison: IdentityComparison;
  readonly rules: readonly string[];
  // The form the recovery and watchdog decision cores take (reference-probe-recovery.ts / reference-probe-watchdog.ts).
  readonly observed: ProcessIdentity | 'NO_PROCESS_WITH_PID' | undefined;
  // A process group to look at next (only for SAME).
  readonly pgid: number | undefined;
  readonly startTimeResolution: 'ONE_SECOND';
  readonly realOsProof: 'NOT_PROVEN';
}

export function observeProcessIdentity(input: IdentityObservationInput): IdentityObservation {
  const out = (comparison: IdentityComparison, rules: readonly string[], observed?: ProcessIdentity | 'NO_PROCESS_WITH_PID', pgid?: number): IdentityObservation => Object.freeze({
    comparison, rules: Object.freeze([...rules]), observed, pgid, startTimeResolution: 'ONE_SECOND' as const, realOsProof: 'NOT_PROVEN' as const,
  });
  const recorded = input?.recorded;
  if (!isIdentity(recorded)) return out('UNVERIFIABLE', ['recorded_identity_invalid']);
  const boot = parseBootSession(input.bootSessionText);
  if (boot === undefined) return out('UNVERIFIABLE', ['boot_session_unreadable']);
  const row = parseProcessStatusText(input.statusText, recorded.pid);
  if (boot !== recorded.bootSessionId.toUpperCase()) {
    // Another boot: the recorded program cannot run any more. The row, if any, is another program; never signalled.
    const observed = row.status === 'ROW' ? Object.freeze({ pid: row.pid, startTimeToken: row.startTimeToken, bootSessionId: boot }) : row.status === 'NO_ROW' ? 'NO_PROCESS_WITH_PID' as const : undefined;
    return out('BOOT_SESSION_CHANGED', ['boot_session_changed'], observed);
  }
  if (row.status === 'UNPARSEABLE') return out('UNVERIFIABLE', [row.rule]);
  if (row.status === 'NO_ROW') return out('GONE', [], 'NO_PROCESS_WITH_PID');
  const observed = Object.freeze({ pid: row.pid, startTimeToken: row.startTimeToken, bootSessionId: recorded.bootSessionId });
  if (row.startTimeToken !== recorded.startTimeToken) return out('PID_REUSE_SUSPECTED', ['start_time_differs'], observed);
  return out('SAME', [], observed, row.pgid);
}
