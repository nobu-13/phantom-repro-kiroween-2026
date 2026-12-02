// TEST-ONLY support of the WP-D Unified Readiness cores (HD-0034). Not exported from the package entry point; no
// production module imports src/testing/ (checked statically). It issues TEST harness ports, a fake read-only fact
// port that answers from a table the test declares, call counters for every port (to show that a refused preflight
// calls nothing after its refusal), and a fake Watchdog driver that only records the intended steps. Nothing here
// reads a file, starts anything, sends a signal or deletes anything; a run through it is synthetic
// (SYNTHETIC_PIPELINE), never a production result.
import { issueTestReferenceProbeHarnessPorts, type ReferenceProbeHarnessPorts } from '../reference-probe-execution-harness.ts';
import type { ProductionConfigFactPort, RootFact } from '../reference-probe-production-config.ts';
import { decideWatchdogStep, type WatchdogDecision, type WatchdogObservation, type WatchdogPhase } from '../reference-probe-watchdog.ts';

export function issueReferenceProbeHarnessPortsForTests(p: ReferenceProbeHarnessPorts): ReferenceProbeHarnessPorts {
  return issueTestReferenceProbeHarnessPorts(p);
}

// A fact port over a declared table (path -> fact). Unlisted paths are unavailable (undefined).
export function fakeConfigFactPortForTests(o: { readonly uid: number | undefined; readonly tmpRoot: string | undefined; readonly facts: Readonly<Record<string, RootFact>> }):
  { readonly port: ProductionConfigFactPort; readonly asked: string[] } {
  const asked: string[] = [];
  const port: ProductionConfigFactPort = Object.freeze({
    describe: (p: string) => { asked.push(p); return Object.hasOwn(o.facts, p) ? o.facts[p] : undefined; },
    effectiveUid: () => o.uid,
    tmpRoot: () => o.tmpRoot,
  });
  return { port, asked };
}

// Wraps every port with a counter. The wrapped object is a new, not yet issued object: the caller issues it.
export function countingHarnessPortsForTests(p: ReferenceProbeHarnessPorts): { readonly ports: ReferenceProbeHarnessPorts; readonly calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  const count = (name: string) => { calls[name] = (calls[name] ?? 0) + 1; };
  const wrap = <A extends unknown[], R>(name: string, f: (...a: A) => R) => (...a: A): R => { count(name); return f(...a); };
  const cf = p.configFacts;
  const ports: ReferenceProbeHarnessPorts = {
    execute: wrap('execute', p.execute),
    precondition: wrap('precondition', p.precondition),
    configFacts: cf === undefined ? undefined : { describe: wrap('describe', cf.describe), effectiveUid: wrap('effectiveUid', cf.effectiveUid), tmpRoot: wrap('tmpRoot', cf.tmpRoot) },
    policy: wrap('policy', p.policy),
    syntheticArchiveSha256: p.syntheticArchiveSha256,
    shasumsText: wrap('shasumsText', p.shasumsText),
    anchors: wrap('anchors', p.anchors),
    referenceEpochMs: wrap('referenceEpochMs', p.referenceEpochMs),
    watchdog: p.watchdog,
    environment: wrap('environment', p.environment),
    artifact: wrap('artifact', p.artifact),
    commandsAfterSeal: wrap('commandsAfterSeal', p.commandsAfterSeal),
    timing: wrap('timing', p.timing),
  };
  return { ports, calls };
}

// A fake Watchdog driver: applies each decision to a phase as the (absent) OS binding would report it, from the
// answers the test declares, and records the intended steps. It performs none of them.
export function driveFakeWatchdogForTests(start: WatchdogObservation, answer: (d: WatchdogDecision, o: WatchdogObservation) => Partial<WatchdogObservation>, maxSteps = 12): readonly WatchdogDecision[] {
  const out: WatchdogDecision[] = [];
  let o = start;
  const next: Partial<Record<WatchdogDecision['action'], WatchdogPhase>> = {
    REQUEST_TERM: 'TERM_REQUESTED', REQUEST_KILL: 'KILL_REQUESTED', CHECK_REAP: 'REAP_CHECKED', CHECK_GROUP: 'GROUP_CHECKED', REQUEST_VM_STOP_DELETE: 'VM_STOP_DELETE_REQUESTED', DONE: 'DONE', HUMAN_GATE: 'HUMAN_GATE',
  };
  for (let i = 0; i < maxSteps; i += 1) {
    const d = decideWatchdogStep(o);
    out.push(d);
    if (d.action === 'DONE' || d.action === 'HUMAN_GATE' || d.action === 'NONE') break;
    o = { ...o, ...(next[d.action] === undefined ? {} : { phase: next[d.action] as WatchdogPhase }), ...answer(d, o) };
  }
  return Object.freeze(out);
}
