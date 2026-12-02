// HD-0036-B1 (WP_D_PRODUCTION_BINDING_B1_CODE_ONLY): the one shared Preflight of a Reference Probe run, a pure decision
// over the run request and a facts port. The execution harness (reference-probe-execution-harness.ts) and the
// orchestrator's production path (reference-probe-orchestrator.ts, the PRODUCTION_PREFLIGHT stage right after the
// unchanged PRODUCTION_PRECONDITION and before any registry, ledger, staging or file) call this same function, so the
// two entries cannot check different conditions. It reads, writes, opens and starts nothing itself: every fact comes
// from the facts port (asked lazily, in the fixed order below, each answer through a catch).
//
// Fixed order; the first refusal stops it and nothing after it is asked:
//   POLICY               the live policy fact (its SHA-256)
//   AUTHORIZATION_SCOPE  the envelope parses; one trial, one VM, trial index 0, R1 x ctl-plain x trial 1, the request's
//                        probe run id; the request's Lima context is the bound transfer context
//   ROOTS                the five roots (registry, staging, evidence, VM config, LIMA_HOME) from the facts port
//   RUNTIME_ARCHIVE      PRODUCTION: the offline pin check against NODE_RUNTIME_PIN and the authorized pin; TEST: the
//                        declared synthetic archive digest
//   TRUST_ANCHOR         every anchor the facts port names is a valid candidate (none: refused)
//   WATCHDOG             a heartbeat timeout and a margin are configured
// Fail-closed: an unknown origin, an absent or malformed facts port, a throwing fact and an internal error are REFUSED,
// never a pass. PRODUCTION needs facts issued by a production binding; none exists and none can be issued in this scope
// (PRODUCTION_PREFLIGHT_FACTS_BOUND false; the set below has no issuer), so PRODUCTION is always REFUSED at POLICY with
// production_preflight_facts_not_bound, whatever object is passed (TEST facts included). A PASS of this function is a
// decision over the facts it was given; it grants, starts and proves nothing (executionPermission NOT_GRANTED). Whether
// a future production entry reaches it before every side effect is NOT_PROVEN until a production binding exists (B2).
import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical-digest.ts';
import { readAuthorizationFacts } from './reference-probe-evidence-manifest.ts';
import { checkProductionConfig, type ProductionConfigFactPort, type ReadinessOrigin } from './reference-probe-production-config.ts';
import { checkRuntimeArchiveOffline } from './reference-probe-runtime-archive.ts';
import { checkTrustAnchorCandidate } from './reference-probe-trust-anchor.ts';
import { NODE_RUNTIME_PIN } from './runtime-pin.ts';

export const PRODUCTION_PREFLIGHT_FACTS_BOUND = false as const;
export const REFERENCE_PROBE_PREFLIGHT_STEPS = Object.freeze(['POLICY', 'AUTHORIZATION_SCOPE', 'ROOTS', 'RUNTIME_ARCHIVE', 'TRUST_ANCHOR', 'WATCHDOG'] as const);
export type ReferenceProbePreflightStep = (typeof REFERENCE_PROBE_PREFLIGHT_STEPS)[number];

// The facts port: the same members as the harness ports that carry these facts (a harness port object is one).
export interface ReferenceProbePreflightFacts {
  readonly policy: () => { readonly policySha256: string } | undefined;
  readonly configFacts: ProductionConfigFactPort | undefined;
  // TEST only: the declared SHA-256 of the synthetic runtime archive. Ignored for PRODUCTION.
  readonly syntheticArchiveSha256: string | undefined;
  readonly shasumsText: () => string | undefined;
  readonly anchors: () => readonly unknown[];
  // A declared reference time for the anchor validity (not a trusted clock).
  readonly referenceEpochMs: () => number | undefined;
  readonly watchdog: { readonly heartbeatTimeoutMs: number; readonly marginMs: number } | undefined;
}
// The members of a run request this decision reads (structurally the orchestrator's ReferenceProbeRunRequest).
export interface ReferenceProbePreflightRun {
  readonly envelopeBytes: Uint8Array;
  readonly executionInput: { readonly probeRunId?: unknown; readonly transfer?: { readonly lima?: unknown } };
  readonly repositoryRoot: string;
  readonly privateDataRoot: string;
  readonly stagingRoot: string;
  readonly runtimeArchive: Uint8Array | undefined;
  readonly limaContext: { readonly limaHome: string };
  readonly configDir: string;
}
export interface ReferenceProbePreflightRecord {
  readonly step: ReferenceProbePreflightStep;
  readonly status: 'PASS' | 'REFUSED';
  readonly rules: readonly string[];
}
export type ReferenceProbePreflightResult =
  | {
    readonly ok: true; readonly records: readonly ReferenceProbePreflightRecord[]; readonly policySha256: string;
    readonly authorization: NonNullable<ReturnType<typeof readAuthorizationFacts>>; readonly archiveSha256: string | undefined;
    readonly archivePinMode: 'APPROVED_PIN' | 'SYNTHETIC_TEST_PIN'; readonly executionPermission: 'NOT_GRANTED';
  }
  | { readonly ok: false; readonly records: readonly ReferenceProbePreflightRecord[]; readonly step: ReferenceProbePreflightStep; readonly rules: readonly string[]; readonly executionPermission: 'NOT_GRANTED' };

// PRODUCTION facts: issued only by a production binding. No issuer exists in this scope (nothing adds to this set).
const PRODUCTION_FACTS = new WeakSet<object>();
const FACT_MEMBERS = ['policy', 'configFacts', 'syntheticArchiveSha256', 'shasumsText', 'anchors', 'referenceEpochMs', 'watchdog'] as const;
const RULE = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;
const safeRules = (rules: readonly unknown[]) => [...new Set(rules.map((r) => (typeof r === 'string' && RULE.test(r) ? r : 'rule_redacted')))].slice(0, 64);
const HEX64 = /^[0-9a-f]{64}$/;
const ask = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };

export function evaluateReferenceProbePreflight(origin: unknown, run: unknown, evidenceRoot: unknown, facts: unknown): ReferenceProbePreflightResult {
  const records: ReferenceProbePreflightRecord[] = [];
  let current: ReferenceProbePreflightStep = 'POLICY';
  const refuse = (rules: readonly unknown[]): ReferenceProbePreflightResult => {
    const r = Object.freeze(safeRules(rules.length > 0 ? rules : ['preflight_refused']));
    records.push(Object.freeze({ step: current, status: 'REFUSED' as const, rules: r }));
    return Object.freeze({ ok: false as const, records: Object.freeze([...records]), step: current, rules: r, executionPermission: 'NOT_GRANTED' as const });
  };
  const pass = (step: ReferenceProbePreflightStep) => { records.push(Object.freeze({ step, status: 'PASS' as const, rules: Object.freeze([]) })); };
  try {
    // The origin and the facts port (before any fact is asked).
    if (origin !== 'TEST' && origin !== 'PRODUCTION') return refuse(['preflight_origin_unknown']);
    if (typeof facts !== 'object' || facts === null) return refuse(['preflight_facts_unavailable']);
    if (origin === 'PRODUCTION' && !PRODUCTION_FACTS.has(facts)) return refuse(['production_preflight_facts_not_bound']);
    const f = facts as Record<string, unknown>;
    for (const k of FACT_MEMBERS) if (!Object.hasOwn(f, k)) return refuse(['preflight_facts_malformed']);
    for (const k of ['policy', 'shasumsText', 'anchors', 'referenceEpochMs'] as const) if (typeof f[k] !== 'function') return refuse(['preflight_facts_malformed']);
    const p = facts as ReferenceProbePreflightFacts;
    const o = origin as ReadinessOrigin;
    // POLICY.
    const policy = ask(p.policy);
    if (!(typeof policy === 'object' && policy !== null && typeof policy.policySha256 === 'string' && HEX64.test(policy.policySha256))) return refuse(['policy_fact_unavailable']);
    pass('POLICY');
    // AUTHORIZATION_SCOPE (a pre-check of the envelope's scope; the gate verifies the signature and the binding).
    current = 'AUTHORIZATION_SCOPE';
    const r = (typeof run === 'object' && run !== null ? run : {}) as Partial<ReferenceProbePreflightRun>;
    const auth = readAuthorizationFacts(r.envelopeBytes);
    const scope: string[] = [];
    if (auth === undefined) scope.push('authorization_envelope_unreadable');
    else {
      if (auth.operation !== 'REFERENCE_PROBE_1TRIAL') scope.push('operation_not_reference_probe');
      if (auth.maxTrials !== 1 || auth.maxVms !== 1) scope.push('not_one_trial_one_vm');
      if (auth.executionTrialIndex !== 0) scope.push('trial_index_not_zero');
      if (auth.draftCell !== 'R1' || auth.draftScenarioId !== 'ctl-plain' || auth.draftTrialNumber !== 1) scope.push('slot_not_r1_ctl_plain_trial_1');
      if (auth.probeRunId !== r.executionInput?.probeRunId) scope.push('probe_run_id_not_request');
    }
    if (canonicalJson(r.limaContext) === undefined || canonicalJson(r.limaContext) !== canonicalJson(r.executionInput?.transfer?.lima)) scope.push('lima_context_not_bound_transfer_context');
    if (scope.length > 0 || auth === undefined) return refuse(scope);
    pass('AUTHORIZATION_SCOPE');
    // ROOTS.
    current = 'ROOTS';
    const config = checkProductionConfig({
      origin: o, repositoryRoot: r.repositoryRoot as string, vmName: String(auth.executionVmName),
      roots: { registry: r.privateDataRoot as string, staging: r.stagingRoot as string, evidence: evidenceRoot as string, vmConfig: r.configDir as string, limaHome: r.limaContext?.limaHome as string },
    }, p.configFacts);
    if (config.rules.length > 0) return refuse(config.rules);
    pass('ROOTS');
    // RUNTIME_ARCHIVE.
    current = 'RUNTIME_ARCHIVE';
    let archiveSha256: string | undefined;
    let archivePinMode: 'APPROVED_PIN' | 'SYNTHETIC_TEST_PIN' = 'SYNTHETIC_TEST_PIN';
    const archiveRules: string[] = [];
    if (o === 'PRODUCTION') {
      const archive = checkRuntimeArchiveOffline({ archive: r.runtimeArchive, shasumsText: ask(p.shasumsText), pin: NODE_RUNTIME_PIN,
        expected: { nodeVersion: NODE_RUNTIME_PIN.version, nodeArchiveSha256: auth.nodeArchiveSha256 } });
      archiveRules.push(...archive.rules);
      archiveSha256 = archive.archiveSha256;
      archivePinMode = 'APPROVED_PIN';
    } else {
      const declared = p.syntheticArchiveSha256;
      archiveSha256 = r.runtimeArchive instanceof Uint8Array ? createHash('sha256').update(r.runtimeArchive).digest('hex') : undefined;
      if (typeof declared !== 'string' || !HEX64.test(declared)) archiveRules.push('synthetic_archive_digest_not_declared');
      else if (archiveSha256 !== declared) archiveRules.push('synthetic_archive_digest_mismatch');
    }
    if (archiveRules.length > 0) return refuse(archiveRules);
    pass('RUNTIME_ARCHIVE');
    // TRUST_ANCHOR.
    current = 'TRUST_ANCHOR';
    const anchors = ask(p.anchors);
    const reference = ask(p.referenceEpochMs);
    const anchorRules = !Array.isArray(anchors) || anchors.length === 0 ? ['trust_anchor_absent'] : anchors.flatMap((a) => checkTrustAnchorCandidate(a, reference).rules.map((x) => `anchor:${x}`));
    if (anchorRules.length > 0) return refuse(anchorRules);
    pass('TRUST_ANCHOR');
    // WATCHDOG.
    current = 'WATCHDOG';
    const w = p.watchdog;
    const watchdogOk = typeof w === 'object' && w !== null && Number.isSafeInteger(w.heartbeatTimeoutMs) && w.heartbeatTimeoutMs > 0 && Number.isSafeInteger(w.marginMs) && w.marginMs >= 0;
    if (!watchdogOk) return refuse(['external_watchdog_not_configured']);
    pass('WATCHDOG');
    return Object.freeze({
      ok: true as const, records: Object.freeze([...records]), policySha256: policy.policySha256, authorization: auth, archiveSha256, archivePinMode, executionPermission: 'NOT_GRANTED' as const,
    });
  } catch {
    // An internal failure (a throwing accessor, a malformed request) never passes.
    return refuse(['preflight_internal_error']);
  }
}
