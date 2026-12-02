// Stage 2B WP2 (HD-0001; exception production_vm_config_write, publication by the human-started RUNTIME_VALIDATION_1VM
// only): the production VM configuration writer. It reuses PrivateVmConfigWriter (O_EXCL / O_NOFOLLOW creation, intent
// and owned records, publication by hard link without overwrite, held-descriptor identity, read-back of content and
// identity, reconcile) and adds the runtime-validation bounds:
//   - the directory is exactly `<private data root>/configs` of an issued InstanceConfigBinding, and the root passed
//     checkPrivateRuntimeRoot (owner-only, no symlink, outside the repository, temporary and cloud folders);
//   - only the bound configuration is published: the text must be exactly renderInstanceConfig(binding.imagePath), its
//     digest the binding digest, with the isolation lines (plain, no network, no port forward, no mount);
//   - the file name is `<configs>/<prc-16 hex>.yaml` only (no caller-chosen path);
//   - after the write, the published file is read back through the writer's identity checks; a mismatch fails.
// Authority: openRuntimeValidationConfigWriter is the ONLY place that approves a writer, and only after the real
// private-root check. Stage 2B WP6-1b (HDR-24 W-B'): the APPROVED identity lives HERE, in a module-private set that no
// package-entry-reachable module can reach; the same writer is labelled FACTORY in config-writer-authority.ts so that a
// bound backend accepts it, and that label alone is never approval. openRuntimeValidationConfigWriterCore (tests: an
// injected root check, fault injection) returns a writer without any authority; src/testing/ may register it as a
// TEST_DOUBLE. The two never mix.
// No src module calls this factory yet (the entry is WP6); nothing here creates a VM or invokes Lima.
import { recordFactoryConfigWriter } from './config-writer-authority.ts';
import { isIssuedInstanceConfigBinding, type ConfigWriter, type InstanceConfigBinding } from './lima-backend.ts';
import { REQUIRED_ISOLATION_LINES, VM_NAME_PATTERN, instanceConfigDigest, isSafeAbsolutePath, renderInstanceConfig } from './lima-command.ts';
import { checkPrivateRuntimeRoot } from './lima-host-checks.ts';
import { consumeLeaseEffect, isTestLease } from './runtime-validation-lease.ts';
import { PrivateVmConfigWriter, VmConfigWriterRefused, type ConfigWriteStep } from './vm-config-writer.ts';

// Stage 2B WP6-4A A4 (HD-0007): the writer <-> lease binding. A writer opened by this factory may be bound to one TEST
// lease with the S5 permit's writer_open slot (bindConfigWriterToLease); a lease has at most one writer. A bound writer
// publishes only with the S6 permit given by bindPublishPermit, whose config_publish slot is consumed at the write
// itself (so the permit must still be outstanding, the lease executing, the lock held, the clock valid), and only
// once. An APPROVED (production) writer is never bound to a TEST lease; no production lease exists. A writer that is
// not bound behaves exactly as before (the existing production and test authorities are unchanged).
const OPENED_WRITERS = new WeakSet<object>();
const WRITER_LEASES = new WeakMap<object, object>();
const LEASES_WITH_WRITER = new WeakSet<object>();
const PUBLISH_PERMITS = new WeakMap<object, { readonly permit: object; readonly lease: object; readonly clock: () => unknown }>();
const PUBLISHED_ONCE = new WeakSet<object>();
// Stage 2B WP6-4B1 (HD-0009 B1, design C): what the bound writer published at S6 (path, VM name, digest; the identity
// is the inner writer's durable owned record, re-checked by publishedDigest), and the S7 permit whose config_verify slot
// a later write call consumes. At S7 the backend's write call is a VERIFICATION only: nothing is written again.
export interface PublishedConfig { readonly path: string; readonly vmName: string; readonly digest: string }
const PUBLISHED = new WeakMap<object, PublishedConfig>();
const LEASE_PUBLISHED = new WeakMap<object, PublishedConfig>();
const CREATE_PERMITS = new WeakMap<object, { readonly permit: object; readonly lease: object; readonly clock: () => unknown }>();

export const RUNTIME_VALIDATION_CONFIG_DIR_NAME = 'configs' as const;
// Lines that a runtime-validation configuration must never contain (defence in depth beyond the exact text).
const FORBIDDEN_LINES = Object.freeze([/^\s*(mounts|portForwards|networks|additionalDisks):(?!\s*\[\]\s*$)/, /^\s*-?\s*location:\s*"?~/, /^\s*mountType:/, /^\s*-\s*(guestPort|hostPort|hostSocket|lima|socket|vzNAT):/]);

export interface RuntimeValidationConfigWriterInput {
  readonly privateDataRoot: string;
  readonly limaHome: string;
  readonly repositoryRoot: string;
  readonly binding: unknown;
}
export type RuntimeValidationConfigWriterResult = { readonly ok: true; readonly writer: RuntimeValidationConfigWriter } | { readonly ok: false; readonly rules: readonly string[] };
type RootCheck = (root: string, limaHome: string, repositoryRoot: string) => readonly string[];

// The only isolation check of a configuration text: exactly the bound, rendered configuration.
export function runtimeValidationConfigRules(binding: InstanceConfigBinding, text: unknown): readonly string[] {
  const rules: string[] = [];
  const expected = renderInstanceConfig(binding.imagePath);
  if (typeof text !== 'string' || expected === undefined || text !== expected) rules.push('config_text_not_bound_rendering');
  if (typeof text !== 'string' || instanceConfigDigest(text) !== binding.digest) rules.push('config_digest_mismatch');
  const lines = typeof text === 'string' ? text.split('\n') : [];
  for (const l of REQUIRED_ISOLATION_LINES) if (!lines.includes(l)) rules.push(`config_isolation_line_missing:${l}`);
  if (lines.some((l) => FORBIDDEN_LINES.some((re) => re.test(l)))) rules.push('config_forbidden_line');
  return Object.freeze([...new Set(rules)]);
}

const CONSTRUCT = Symbol('runtime-validation-config-writer');

export class RuntimeValidationConfigWriter implements ConfigWriter {
  readonly #inner: PrivateVmConfigWriter;
  readonly #binding: InstanceConfigBinding;
  #failed = false;

  // Constructed only by open() below (module-private token).
  constructor(token: symbol, inner: PrivateVmConfigWriter, binding: InstanceConfigBinding) {
    if (token !== CONSTRUCT) throw new Error('runtime_validation_config_writer_constructed_outside_factory');
    this.#inner = inner;
    this.#binding = binding;
  }

  get binding(): InstanceConfigBinding {
    return this.#binding;
  }

  #nameOf(file: unknown): string | undefined {
    if (typeof file !== 'string' || !file.startsWith(`${this.#binding.configDir}/`)) return undefined;
    const base = file.slice(this.#binding.configDir.length + 1);
    return base.endsWith('.yaml') && VM_NAME_PATTERN.test(base.slice(0, -5)) && file === `${this.#inner.directory}/${base}` ? base : undefined;
  }

  write(file: string, text: string): 'WRITTEN' | 'FAILED' {
    if (this.#nameOf(file) === undefined) return 'FAILED';
    if (runtimeValidationConfigRules(this.#binding, text).length > 0) return 'FAILED';
    // Stage 2B WP6-4B1 (B1): after the S6 publication a write call of a lease-bound writer only VERIFIES the published
    // file (same path, the bound text, the recorded digest re-read through the inner writer's identity checks), under
    // the S7 permit's config_verify slot, once. It never writes, replaces or republishes.
    if (WRITER_LEASES.has(this) && PUBLISHED_ONCE.has(this)) {
      const pub = PUBLISHED.get(this);
      const c = CREATE_PERMITS.get(this);
      CREATE_PERMITS.delete(this);
      if (pub === undefined || c === undefined || c.lease !== WRITER_LEASES.get(this) || file !== pub.path) return 'FAILED';
      if (!consumeLeaseEffect(c.permit, c.lease, 'config_verify', { reading: c.clock() }).ok) return 'FAILED';
      return this.#inner.publishedDigest(file) === pub.digest && pub.digest === this.#binding.digest ? 'WRITTEN' : 'FAILED';
    }
    // Stage 2B WP6-4A A4: a lease-bound writer publishes once, under the outstanding S6 permit's config_publish slot.
    if (WRITER_LEASES.has(this)) {
      const p = PUBLISH_PERMITS.get(this);
      if (p === undefined || PUBLISHED_ONCE.has(this) || p.lease !== WRITER_LEASES.get(this)) return 'FAILED';
      PUBLISH_PERMITS.delete(this);
      if (!consumeLeaseEffect(p.permit, p.lease, 'config_publish', { reading: p.clock() }).ok) return 'FAILED';
      PUBLISHED_ONCE.add(this);
    }
    if (this.#inner.write(file, text) !== 'WRITTEN') return 'FAILED';
    // Read back through the writer's own identity and content check before anything may use the file.
    if (this.#inner.publishedDigest(file) !== this.#binding.digest) {
      this.#failed = true;
      return 'FAILED';
    }
    // Stage 2B WP6-4B1 (B1): record the S6 publication of a lease-bound writer.
    const lease = WRITER_LEASES.get(this);
    if (lease !== undefined) {
      const base = file.slice(this.#binding.configDir.length + 1);
      const pub: PublishedConfig = Object.freeze({ path: file, vmName: base.slice(0, -5), digest: this.#binding.digest });
      PUBLISHED.set(this, pub);
      LEASE_PUBLISHED.set(lease, pub);
    }
    return 'WRITTEN';
  }

  publishedDigest(file: string): string | undefined {
    return this.#nameOf(file) === undefined ? undefined : this.#inner.publishedDigest(file);
  }

  recoveryRequired(): boolean {
    return this.#failed || this.#inner.recoveryRequired();
  }

  // Removes only the files this writer published and still owns (identity and content re-checked by the inner writer).
  removeOwned(): readonly string[] {
    return this.#inner.removeOwned();
  }

  close(): void {
    this.#inner.close();
  }
}

function open(input: RuntimeValidationConfigWriterInput, rootCheck: RootCheck, fault: ((step: ConfigWriteStep, name: string) => void) | undefined): RuntimeValidationConfigWriterResult {
  const refused = (rules: readonly string[]): RuntimeValidationConfigWriterResult => Object.freeze({ ok: false as const, rules: Object.freeze([...rules]) });
  if (!isIssuedInstanceConfigBinding(input.binding)) return refused(['config_binding_not_issued']);
  const binding = input.binding;
  if (!isSafeAbsolutePath(input.privateDataRoot) || !isSafeAbsolutePath(input.limaHome)) return refused(['private_root_or_lima_home_path_unsafe']);
  const configDir = `${input.privateDataRoot}/${RUNTIME_VALIDATION_CONFIG_DIR_NAME}`;
  if (binding.configDir !== configDir) return refused(['binding_config_dir_not_private_root_configs']);
  let root: readonly string[];
  try { root = rootCheck(input.privateDataRoot, input.limaHome, input.repositoryRoot); } catch { root = ['private_root_check_failed']; }
  if (!Array.isArray(root) || root.length > 0) return refused(Array.isArray(root) ? root : ['private_root_check_failed']);
  let inner: PrivateVmConfigWriter;
  try {
    inner = PrivateVmConfigWriter.open({ configDir, repositoryRoot: input.repositoryRoot, runtimeValidationConfigs: true, ...(fault === undefined ? {} : { fault }) });
  } catch (e) {
    return refused([e instanceof VmConfigWriterRefused ? e.rule : 'config_writer_open_failed']);
  }
  // A directory with leftovers or problems is never used for a new run (reconcile decided on open()).
  if (inner.recoveryRequired()) {
    inner.close();
    return refused(['config_dir_recovery_required']);
  }
  const writer = new RuntimeValidationConfigWriter(CONSTRUCT, inner, binding);
  OPENED_WRITERS.add(writer);
  return Object.freeze({ ok: true as const, writer });
}

// Tests: an injected root check (a test root lives in the OS temporary directory) and fault injection. The writer has
// no authority; a VM-creating backend refuses it unless src/testing/ registered it as a TEST_DOUBLE.
export function openRuntimeValidationConfigWriterCore(input: RuntimeValidationConfigWriterInput, rootCheck: RootCheck, options: { readonly fault?: (step: ConfigWriteStep, name: string) => void } = {}): RuntimeValidationConfigWriterResult {
  return open(input, rootCheck, options.fault);
}

// The production writers this factory opened (identity only; never exported, never written anywhere else).
const APPROVED_RUNTIME_VALIDATION_WRITERS = new WeakSet<object>();

// Production: the real private-root check, no fault injection, then the FACTORY label and the one APPROVED record.
export function openRuntimeValidationConfigWriter(input: RuntimeValidationConfigWriterInput): RuntimeValidationConfigWriterResult {
  const r = open(input, checkPrivateRuntimeRoot, undefined);
  if (r.ok) {
    recordFactoryConfigWriter(r.writer);
    APPROVED_RUNTIME_VALIDATION_WRITERS.add(r.writer);
  }
  return r;
}

// Read only: true only for the exact writer object opened by openRuntimeValidationConfigWriter (a copy, a Proxy, a
// prototype look-alike, a TEST_DOUBLE or an object labelled FACTORY by anyone else is never approved).
export function isApprovedRuntimeValidationConfigWriter(writer: unknown): boolean {
  return typeof writer === 'object' && writer !== null && APPROVED_RUNTIME_VALIDATION_WRITERS.has(writer);
}

// --- Stage 2B WP6-4A A4 (HD-0007): writer <-> lease ---------------------------------------------------------------
export type WriterLeaseResult = { readonly ok: true } | { readonly ok: false; readonly rule: string };
const noBind = (rule: string): WriterLeaseResult => Object.freeze({ ok: false as const, rule });

// Binds a writer opened by this factory to a TEST lease, consuming the S5 permit's writer_open slot (last: a refusal
// consumes nothing). One writer per lease, one lease per writer. An APPROVED writer is never bound to a TEST lease.
export function bindConfigWriterToLease(writer: unknown, lease: unknown, s5Permit: unknown, reading: unknown): WriterLeaseResult {
  if (typeof writer !== 'object' || writer === null || !OPENED_WRITERS.has(writer)) return noBind('writer_not_opened_by_factory');
  if (!isTestLease(lease)) return noBind('lease_not_test');
  if (APPROVED_RUNTIME_VALIDATION_WRITERS.has(writer)) return noBind('approved_writer_not_for_test_lease');
  if (WRITER_LEASES.has(writer)) return noBind('writer_already_bound');
  if (LEASES_WITH_WRITER.has(lease as object)) return noBind('lease_writer_already_bound');
  const slot = consumeLeaseEffect(s5Permit, lease, 'writer_open', { reading });
  if (!slot.ok) return noBind(slot.rule);
  if (slot.step !== 'WRITER_OPENED') return noBind('permit_not_writer_opened');
  WRITER_LEASES.set(writer, lease as object);
  LEASES_WITH_WRITER.add(lease as object);
  return Object.freeze({ ok: true as const });
}

// Gives a bound writer the S6 permit for its one publication; the slot is consumed by the write itself.
export function bindPublishPermit(writer: unknown, lease: unknown, s6Permit: unknown, clock: () => unknown): WriterLeaseResult {
  if (typeof writer !== 'object' || writer === null || WRITER_LEASES.get(writer) !== lease || lease === undefined) return noBind('writer_not_for_lease');
  if (PUBLISHED_ONCE.has(writer) || PUBLISH_PERMITS.has(writer)) return noBind('writer_publish_already_used');
  if (typeof s6Permit !== 'object' || s6Permit === null || typeof clock !== 'function') return noBind('publish_permit_invalid');
  PUBLISH_PERMITS.set(writer, Object.freeze({ permit: s6Permit, lease: lease as object, clock }));
  return Object.freeze({ ok: true as const });
}

// Read only: true only for the exact writer bound to this lease.
export function configWriterLeaseIs(writer: unknown, lease: unknown): boolean {
  return typeof writer === 'object' && writer !== null && lease !== undefined && WRITER_LEASES.get(writer) === lease;
}

// --- Stage 2B WP6-4B1 (HD-0009 B1): the S6 publication and the S7 verification -----------------------------------
// Gives a bound writer that has published the S7 permit whose config_verify slot the backend's write call consumes.
export function bindCreatePermit(writer: unknown, lease: unknown, s7Permit: unknown, clock: () => unknown): WriterLeaseResult {
  if (typeof writer !== 'object' || writer === null || WRITER_LEASES.get(writer) !== lease || lease === undefined) return noBind('writer_not_for_lease');
  if (!PUBLISHED_ONCE.has(writer) || !PUBLISHED.has(writer)) return noBind('config_not_published');
  if (CREATE_PERMITS.has(writer)) return noBind('create_permit_already_bound');
  if (typeof s7Permit !== 'object' || s7Permit === null || typeof clock !== 'function') return noBind('create_permit_invalid');
  CREATE_PERMITS.set(writer, Object.freeze({ permit: s7Permit, lease: lease as object, clock }));
  return Object.freeze({ ok: true as const });
}

// Read only: what this writer, or the writer bound to this lease, published at S6 (path, VM name, digest).
export function publishedConfigOf(writer: unknown): PublishedConfig | undefined {
  return typeof writer === 'object' && writer !== null ? PUBLISHED.get(writer) : undefined;
}
export function publishedConfigOfLease(lease: unknown): PublishedConfig | undefined {
  return typeof lease === 'object' && lease !== null ? LEASE_PUBLISHED.get(lease) : undefined;
}