// HD-0036-B2-P2 (WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY, P2A): the closed schema of the Production Facts of one
// Reference Probe run and its fail-closed reading. Pure: the facts are passed in as plain data; nothing is read here. No
// issuer of production facts exists (PRODUCTION_FACTS_ISSUER_BOUND false): a PRODUCTION facts value is always refused for
// production use, whatever it says (productionFactsUseRules), and no value of this schema grants, starts or proves anything.
//
// Every fact names its source, the time it was observed and its trust status. The trust statuses are TEST_FAKE,
// OBSERVED_NOT_VERIFIED and NOT_AVAILABLE: there is no TRUSTED status in this schema (a same-user process can change
// every file fact; no Boot Session or Runner identity source exists; the Authorization signature is the gate's).
//   run           runId, nonceDigest, vmName from the Authorization envelope (never the caller's request)
//   effectiveUid  the Watchdog process's effective uid
//   evidenceRoot  the evidence root's path, device, inode, owner and mode
//   entries       file identities (key, device, inode) the store reported (at most 16)
//   bootSession   the boot session id or null (no source: NOT_AVAILABLE)
//   registry / ledger / journal  read contract only (NOT_BOUND in production)
//   runnerIdentity               NOT_AVAILABLE (RUNNER_IDENTITY_SOURCE_AVAILABLE false)
// A TEST facts value carries TEST_FAKE (or NOT_AVAILABLE) facts only; a PRODUCTION value never carries a TEST_FAKE fact.
import { isPlainDataRecord } from './canonical-digest.ts';
import { VM_NAME_PATTERN } from './lima-command.ts';
import { isNormalizedAbsolutePath } from './reference-probe-production-config.ts';

export const PRODUCTION_FACTS_SCHEMA = 'phantom-repro/reference-probe-production-facts/v1' as const;
export const PRODUCTION_FACTS_ISSUER_BOUND = false as const;
export const FACT_TRUST_STATUSES = Object.freeze(['TEST_FAKE', 'OBSERVED_NOT_VERIFIED', 'NOT_AVAILABLE'] as const);
export type FactTrust = (typeof FACT_TRUST_STATUSES)[number];
export const FACT_OBSERVED_AT = Object.freeze(['STARTUP', 'PREFLIGHT', 'STORE_OPERATION', 'NOT_OBSERVED'] as const);
export type FactObservedAt = (typeof FACT_OBSERVED_AT)[number];
export const FACT_SOURCES = Object.freeze({
  run: ['AUTHORIZATION_ENVELOPE'],
  effectiveUid: ['PROCESS_EFFECTIVE_UID', 'TEST_FAKE'],
  evidenceRoot: ['LSTAT_REALPATH_OPEN_FSTAT', 'TEST_FAKE'],
  entries: ['STORE_RECEIPT', 'TEST_FAKE'],
  bootSession: ['NONE', 'TEST_FAKE'],
  records: ['NOT_BOUND', 'TEST_FAKE'],
  runnerIdentity: ['NONE'],
} as const);
export interface FactMeta { readonly source: string; readonly observedAt: FactObservedAt; readonly trust: FactTrust }
export interface ProductionFactsV1 {
  readonly schema: typeof PRODUCTION_FACTS_SCHEMA;
  readonly origin: 'TEST' | 'PRODUCTION';
  readonly run: FactMeta & { readonly runId: string; readonly nonceDigest: string; readonly vmName: string; readonly signature: 'NOT_VERIFIED_HERE' };
  readonly effectiveUid: FactMeta & { readonly uid: number | null };
  readonly evidenceRoot: FactMeta & { readonly path: string; readonly dev: number | null; readonly ino: number | null; readonly ownerUid: number | null; readonly mode: number | null };
  readonly entries: readonly (FactMeta & { readonly key: string; readonly dev: number; readonly ino: number })[];
  readonly bootSession: FactMeta & { readonly id: string | null };
  readonly registry: FactMeta & { readonly status: 'NOT_BOUND' | 'TEST_FAKE' };
  readonly ledger: FactMeta & { readonly status: 'NOT_BOUND' | 'TEST_FAKE' };
  readonly journal: FactMeta & { readonly status: 'NOT_BOUND' | 'TEST_FAKE' };
  readonly runnerIdentity: FactMeta & { readonly status: 'NOT_AVAILABLE' };
}
const TOP = 'bootSession,effectiveUid,entries,evidenceRoot,journal,ledger,origin,registry,run,runnerIdentity,schema';
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const NONCE_DIGEST = /^sha256:[0-9a-f]{64}$/;
const BOOT = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const KEY = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const keys = (v: Record<string, unknown>) => Object.keys(v).sort().join(',');
const nat = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const natOrNull = (v: unknown) => v === null || nat(v);

// The closed-schema check (shape, sources, trust per origin, the run binding's form). [] only for a well-formed value.
export function checkProductionFacts(v: unknown): readonly string[] {
  const out: string[] = [];
  if (!isPlainDataRecord(v) || keys(v) !== TOP || v.schema !== PRODUCTION_FACTS_SCHEMA) return Object.freeze(['production_facts_schema_invalid']);
  const origin = v.origin;
  if (origin !== 'TEST' && origin !== 'PRODUCTION') return Object.freeze(['production_facts_origin_invalid']);
  const meta = (name: string, f: unknown, extra: string, sources: readonly string[]): Record<string, unknown> | undefined => {
    if (!isPlainDataRecord(f) || keys(f) !== [...extra.split(','), 'observedAt', 'source', 'trust'].sort().join(',')) { out.push(`${name}:fact_shape_invalid`); return undefined; }
    if (!sources.includes(f.source as string)) out.push(`${name}:source_invalid`);
    if (!(FACT_OBSERVED_AT as readonly unknown[]).includes(f.observedAt)) out.push(`${name}:observed_at_invalid`);
    if (!(FACT_TRUST_STATUSES as readonly unknown[]).includes(f.trust)) out.push(`${name}:trust_invalid`);
    if (origin === 'PRODUCTION' && (f.trust === 'TEST_FAKE' || f.source === 'TEST_FAKE')) out.push(`${name}:test_fact_in_production`);
    if (origin === 'TEST' && f.trust === 'OBSERVED_NOT_VERIFIED') out.push(`${name}:observed_fact_in_test`);
    if ((f.trust === 'NOT_AVAILABLE') !== (f.observedAt === 'NOT_OBSERVED')) out.push(`${name}:availability_inconsistent`);
    return f;
  };
  const run = meta('run', v.run, 'nonceDigest,runId,signature,vmName', FACT_SOURCES.run);
  if (run !== undefined && (typeof run.runId !== 'string' || !RUN_ID.test(run.runId) || typeof run.nonceDigest !== 'string' || !NONCE_DIGEST.test(run.nonceDigest) ||
    typeof run.vmName !== 'string' || !VM_NAME_PATTERN.test(run.vmName) || run.signature !== 'NOT_VERIFIED_HERE')) out.push('run:binding_invalid');
  const uid = meta('effectiveUid', v.effectiveUid, 'uid', FACT_SOURCES.effectiveUid);
  if (uid !== undefined && (!natOrNull(uid.uid) || (uid.uid === null) !== (uid.trust === 'NOT_AVAILABLE') || uid.uid === 0)) out.push('effectiveUid:value_invalid');
  const root = meta('evidenceRoot', v.evidenceRoot, 'dev,ino,mode,ownerUid,path', FACT_SOURCES.evidenceRoot);
  if (root !== undefined && (!isNormalizedAbsolutePath(root.path) || ![root.dev, root.ino, root.ownerUid, root.mode].every(natOrNull) ||
    ([root.dev, root.ino].includes(null)) !== (root.trust === 'NOT_AVAILABLE'))) out.push('evidenceRoot:value_invalid');
  if (!Array.isArray(v.entries) || v.entries.length > 16) out.push('entries:invalid');
  else (v.entries as unknown[]).forEach((e, i) => {
    const m = meta(`entries.${i}`, e, 'dev,ino,key', FACT_SOURCES.entries);
    if (m !== undefined && (typeof m.key !== 'string' || !KEY.test(m.key) || !nat(m.dev) || !nat(m.ino) || m.trust === 'NOT_AVAILABLE')) out.push(`entries.${i}:value_invalid`);
  });
  const boot = meta('bootSession', v.bootSession, 'id', FACT_SOURCES.bootSession);
  if (boot !== undefined && (!(boot.id === null || (typeof boot.id === 'string' && BOOT.test(boot.id))) || (boot.id === null) !== (boot.trust === 'NOT_AVAILABLE') ||
    (boot.source === 'NONE') !== (boot.id === null))) out.push('bootSession:value_invalid');
  for (const name of ['registry', 'ledger', 'journal'] as const) {
    const m = meta(name, v[name], 'status', FACT_SOURCES.records);
    if (m !== undefined && (m.status !== m.source || (m.status === 'NOT_BOUND') !== (m.trust === 'NOT_AVAILABLE'))) out.push(`${name}:status_invalid`);
  }
  const ri = meta('runnerIdentity', v.runnerIdentity, 'status', FACT_SOURCES.runnerIdentity);
  if (ri !== undefined && (ri.status !== 'NOT_AVAILABLE' || ri.trust !== 'NOT_AVAILABLE')) out.push('runnerIdentity:status_invalid');
  return Object.freeze([...new Set(out)]);
}

// Whether a facts value may be used by a production entry: never in this scope. The rules say why (all of them).
export function productionFactsUseRules(v: unknown): readonly string[] {
  const issuer: boolean = PRODUCTION_FACTS_ISSUER_BOUND;
  const out: string[] = [issuer ? 'production_facts_issuer_unexpectedly_bound' : 'production_facts_issuer_not_bound'];
  const schema = checkProductionFacts(v);
  out.push(...schema);
  if (schema.length === 0) {
    const f = v as ProductionFactsV1;
    if (f.origin !== 'PRODUCTION') out.push('facts_origin_not_production');
    for (const name of ['run', 'effectiveUid', 'evidenceRoot', 'bootSession', 'registry', 'ledger', 'journal', 'runnerIdentity'] as const)
      if (f[name].trust !== 'OBSERVED_NOT_VERIFIED') out.push(`${name}:${f[name].trust === 'TEST_FAKE' ? 'test_fact' : 'not_available'}`);
    out.push('no_trusted_fact_status_exists');
  }
  return Object.freeze([...new Set(out)]);
}
