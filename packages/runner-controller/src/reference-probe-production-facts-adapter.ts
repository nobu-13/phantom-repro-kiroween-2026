// HD-0036-B2-P2 (WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY, P2C): the Production Facts Adapter. Pure: every fact comes from
// an injected source; this module reads, opens, runs and signals nothing. In this scope only TEST sources exist
// (issueTestProductionFactSources: a plain-data JSON script, refused unless it is a string of the closed schema).
//
// What the adapter gathers, and from where (ProductionFactsV1, reference-probe-production-facts.ts):
//   run           runId, nonceDigest, vmName: derived from the Authorization envelope bytes only (readAuthorizationFacts);
//                 the caller's runId and vmName are compared with it, never used as the source. The envelope signature is
//                 the gate's (reference-probe-gate.ts) and is not verified here (signature NOT_VERIFIED_HERE).
//   effectiveUid  an EffectiveUidSource (production: none bound)
//   evidenceRoot  a RootIdentitySource answering Root Fact v2 (the binding's describeRoot is one; production: none bound)
//   bootSession   a BootSessionSource. None exists: BOOT_SESSION_SOURCE_AVAILABLE is false (Node.js has no API for the
//                 macOS boot session; no sysctl call and no subprocess are wired; the choice is a later Human Decision)
//   registry / ledger / journal  the read contract only (ProductionRecordReaders); PRODUCTION_RECORD_READERS_BOUND false
//   runnerIdentity NOT_AVAILABLE (RUNNER_IDENTITY_SOURCE_AVAILABLE false)
// Every value carries its trust status; a TEST value is TEST_FAKE (or NOT_AVAILABLE). PRODUCTION is REFUSED before any
// source is asked (production_facts_issuer_not_bound). No facts value of this adapter reaches a production entry:
// toProductionPreflightFacts always refuses (PRODUCTION_PREFLIGHT_FACTS_BOUND false; the Preflight's PRODUCTION facts set
// has no issuer), and TEST facts passed to the Preflight with origin PRODUCTION are refused there
// (production_preflight_facts_not_bound).
import { readAuthorizationFacts } from './reference-probe-evidence-manifest.ts';
import type { EvidenceRootFactV2 } from './reference-probe-evidence-store.ts';
import { parseBootSession } from './reference-probe-process-identity.ts';
import { isNormalizedAbsolutePath, rootFactRules } from './reference-probe-production-config.ts';
import { PRODUCTION_FACTS_ISSUER_BOUND, PRODUCTION_FACTS_SCHEMA, checkProductionFacts, productionFactsUseRules, type ProductionFactsV1 } from './reference-probe-production-facts.ts';
import { PRODUCTION_PREFLIGHT_FACTS_BOUND } from './reference-probe-production-preflight.ts';

export const BOOT_SESSION_SOURCE_AVAILABLE = false as const;
export const PRODUCTION_RECORD_READERS_BOUND = false as const;
export interface BootSessionSource { readonly read: () => string | undefined }
export interface EffectiveUidSource { readonly read: () => number | undefined }
export interface RootIdentitySource { readonly describe: (path: string) => EvidenceRootFactV2 | undefined }
export type RunRegistrationReading = 'NOT_REGISTERED' | 'REGISTERED_OPEN' | 'CLOSED' | 'UNKNOWN';
// The read contract of the private records (production: none bound). A reading can only move a decision towards the
// Human Gate; a consistent rewrite by the same user stays NOT_PROVEN.
export interface ProductionRecordReaders {
  readonly registry: (runId: string) => RunRegistrationReading;
  readonly ledger: (runId: string) => 'NO_ENTRY' | 'ENTRY' | 'UNKNOWN';
  readonly journal: (runId: string) => 'ABSENT' | 'PRESENT' | 'UNKNOWN';
}
export interface ProductionFactSources {
  readonly origin: 'TEST';
  readonly effectiveUid: EffectiveUidSource;
  readonly rootIdentity: RootIdentitySource;
  readonly bootSession: BootSessionSource;
  readonly records: ProductionRecordReaders;
}
const TEST_SOURCES = new WeakSet<object>();
const TEST_FACTS = new WeakSet<object>();
export const MAX_FACT_SOURCE_SCRIPT_BYTES = 4 * 1024;
const SCRIPT_KEYS = 'bootSessionText,journal,ledger,registry,root,uid';
const ROOT_KEYS = 'ancestorHasLink,dev,ino,kind,mode,ownerUid,realPath';

// TEST only: sources answering a fixed plain-data script. Anything but a JSON text of the closed schema is refused unread.
export function issueTestProductionFactSources(scriptJson: unknown): ProductionFactSources | undefined {
  if (typeof scriptJson !== 'string' || new TextEncoder().encode(scriptJson).length > MAX_FACT_SOURCE_SCRIPT_BYTES) return undefined;
  let v: unknown;
  try { v = JSON.parse(scriptJson); } catch { return undefined; }
  if (typeof v !== 'object' || v === null || Array.isArray(v) || Object.keys(v).sort().join(',') !== SCRIPT_KEYS) return undefined;
  const s = v as Record<string, unknown>;
  const root = s.root;
  if (!(root === null || (typeof root === 'object' && !Array.isArray(root) && Object.keys(root).sort().join(',') === ROOT_KEYS))) return undefined;
  if (!(s.uid === null || Number.isSafeInteger(s.uid)) || !(s.bootSessionText === null || typeof s.bootSessionText === 'string')) return undefined;
  if (!['NOT_REGISTERED', 'REGISTERED_OPEN', 'CLOSED', 'UNKNOWN'].includes(s.registry as string) || !['NO_ENTRY', 'ENTRY', 'UNKNOWN'].includes(s.ledger as string) ||
    !['ABSENT', 'PRESENT', 'UNKNOWN'].includes(s.journal as string)) return undefined;
  const frozenRoot = root === null ? undefined : Object.freeze({ ...(root as EvidenceRootFactV2) });
  const sources: ProductionFactSources = Object.freeze({
    origin: 'TEST' as const,
    effectiveUid: Object.freeze({ read: () => (s.uid === null ? undefined : s.uid as number) }),
    rootIdentity: Object.freeze({ describe: () => frozenRoot }),
    bootSession: Object.freeze({ read: () => (s.bootSessionText === null ? undefined : s.bootSessionText as string) }),
    records: Object.freeze({ registry: () => s.registry as RunRegistrationReading, ledger: () => s.ledger as 'NO_ENTRY', journal: () => s.journal as 'ABSENT' }),
  });
  TEST_SOURCES.add(sources);
  return sources;
}
export function isIssuedTestProductionFacts(v: unknown): v is ProductionFactsV1 {
  return typeof v === 'object' && v !== null && TEST_FACTS.has(v);
}

export interface ProductionFactsRequest {
  readonly origin: unknown;
  readonly envelopeBytes: unknown;
  // The caller's statements, compared with the envelope (never a source).
  readonly runId: unknown;
  readonly vmName: unknown;
  readonly evidenceRoot: unknown;
}
export interface ProductionFactsCollection {
  readonly status: 'TEST_FACTS' | 'REFUSED';
  readonly rules: readonly string[];
  readonly facts: ProductionFactsV1 | undefined;
  readonly registration: RunRegistrationReading | undefined;
  // Why these facts can never be used by a production entry (never empty).
  readonly productionUse: readonly string[];
  readonly trust: 'TEST_ONLY' | 'NONE';
  readonly executionPermission: 'NOT_GRANTED';
}

export function collectProductionFacts(request: ProductionFactsRequest, sources: unknown): ProductionFactsCollection {
  const issuer: boolean = PRODUCTION_FACTS_ISSUER_BOUND;
  const boot: boolean = BOOT_SESSION_SOURCE_AVAILABLE;
  const readers: boolean = PRODUCTION_RECORD_READERS_BOUND;
  const refuse = (rules: readonly string[]): ProductionFactsCollection => Object.freeze({
    status: 'REFUSED' as const, rules: Object.freeze([...new Set(rules)]), facts: undefined, registration: undefined,
    productionUse: Object.freeze(['production_facts_issuer_not_bound']), trust: 'NONE' as const, executionPermission: 'NOT_GRANTED' as const,
  });
  const r = (typeof request === 'object' && request !== null ? request : {}) as Partial<ProductionFactsRequest>;
  // PRODUCTION: refused before any source is asked.
  if (r.origin === 'PRODUCTION') return refuse([issuer ? 'production_facts_issuer_unexpectedly_bound' : 'production_facts_issuer_not_bound',
    boot ? 'boot_session_source_unexpectedly_available' : 'boot_session_source_not_available', readers ? 'production_record_readers_unexpectedly_bound' : 'production_record_readers_not_bound']);
  if (r.origin !== 'TEST') return refuse(['production_facts_origin_invalid']);
  if (typeof sources !== 'object' || sources === null || !TEST_SOURCES.has(sources)) return refuse(['fact_sources_not_issued']);
  const src = sources as ProductionFactSources;
  const ask = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };
  const rules: string[] = [];
  // run: the envelope only.
  const auth = readAuthorizationFacts(r.envelopeBytes);
  if (auth === undefined) return refuse(['authorization_envelope_unreadable']);
  if (typeof auth.probeRunId !== 'string' || auth.probeRunId !== r.runId) rules.push('run_id_not_envelope');
  if (typeof auth.executionVmName !== 'string' || auth.executionVmName !== r.vmName) rules.push('vm_name_not_envelope');
  // effective uid and the evidence root (Root Fact v2 and the shared root rules).
  const uid = ask(() => src.effectiveUid.read());
  if (!(typeof uid === 'number' && Number.isSafeInteger(uid) && uid > 0)) rules.push('effective_uid_unavailable_or_root');
  if (!isNormalizedAbsolutePath(r.evidenceRoot)) return refuse([...rules, 'evidence_root_not_normalized_absolute']);
  const root = ask(() => src.rootIdentity.describe(r.evidenceRoot as string));
  rules.push(...rootFactRules(r.evidenceRoot, root, typeof uid === 'number' ? uid : undefined).map((x) => `root:${x}`));
  const rootOk = root !== undefined && Number.isSafeInteger(root.dev) && root.dev >= 0 && Number.isSafeInteger(root.ino) && root.ino > 0;
  if (!rootOk) rules.push('root:root_fact_identity_unavailable');
  if (rules.length > 0) return refuse(rules);
  // boot session and the records: what the TEST sources say.
  const bootId = parseBootSession(ask(() => src.bootSession.read()));
  const registration = ask(() => src.records.registry(r.runId as string)) ?? 'UNKNOWN';
  const rt = root as EvidenceRootFactV2;
  const meta = (source: string, observedAt: string) => ({ source, observedAt, trust: 'TEST_FAKE' });
  const none = { source: 'NONE', observedAt: 'NOT_OBSERVED', trust: 'NOT_AVAILABLE' };
  const facts = {
    schema: PRODUCTION_FACTS_SCHEMA, origin: 'TEST',
    run: { ...meta('AUTHORIZATION_ENVELOPE', 'PREFLIGHT'), runId: auth.probeRunId, nonceDigest: auth.nonceDigest, vmName: auth.executionVmName, signature: 'NOT_VERIFIED_HERE' },
    effectiveUid: { ...meta('TEST_FAKE', 'STARTUP'), uid },
    evidenceRoot: { ...meta('TEST_FAKE', 'PREFLIGHT'), path: r.evidenceRoot, dev: rt.dev, ino: rt.ino, ownerUid: rt.ownerUid ?? null, mode: rt.mode ?? null },
    entries: [],
    bootSession: bootId === undefined ? { ...none, id: null } : { ...meta('TEST_FAKE', 'STARTUP'), id: bootId },
    registry: { ...meta('TEST_FAKE', 'PREFLIGHT'), status: 'TEST_FAKE' },
    ledger: { ...meta('TEST_FAKE', 'PREFLIGHT'), status: 'TEST_FAKE' },
    journal: { ...meta('TEST_FAKE', 'PREFLIGHT'), status: 'TEST_FAKE' },
    runnerIdentity: { ...none, status: 'NOT_AVAILABLE' },
  };
  const schema = checkProductionFacts(facts);
  if (schema.length > 0) return refuse(['production_facts_schema_internal', ...schema]);
  const frozen = Object.freeze(Object.fromEntries(Object.entries(facts).map(([k, v]) => [k, Array.isArray(v) ? Object.freeze([...v]) : typeof v === 'object' && v !== null ? Object.freeze({ ...v }) : v]))) as unknown as ProductionFactsV1;
  TEST_FACTS.add(frozen);
  return Object.freeze({
    status: 'TEST_FACTS' as const, rules: Object.freeze([]), facts: frozen, registration, productionUse: productionFactsUseRules(frozen), trust: 'TEST_ONLY' as const,
    executionPermission: 'NOT_GRANTED' as const,
  });
}

// The connection contract to the Production Preflight: what a production entry would hand in as its facts. Never in this
// scope: always REFUSED, with every reason (PRODUCTION_PREFLIGHT_FACTS_BOUND false, the facts' production use rules).
export function toProductionPreflightFacts(facts: unknown): { readonly status: 'REFUSED'; readonly rules: readonly string[]; readonly executionPermission: 'NOT_GRANTED' } {
  const bound: boolean = PRODUCTION_PREFLIGHT_FACTS_BOUND;
  const rules = [bound ? 'production_preflight_facts_unexpectedly_bound' : 'production_preflight_facts_not_bound', ...productionFactsUseRules(facts)];
  if (isIssuedTestProductionFacts(facts)) rules.push('test_facts_never_production');
  return Object.freeze({ status: 'REFUSED' as const, rules: Object.freeze([...new Set(rules)]), executionPermission: 'NOT_GRANTED' as const });
}
