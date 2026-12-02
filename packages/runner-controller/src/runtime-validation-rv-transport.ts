// Stage 2B WP6-4A A3 (HD-0007): the TEST-only RV command gate. A refusal layer in front of an in-memory TEST_DOUBLE
// transport, driven by a TEST run lease. It adds no execution path and no authority:
//   - the inner transport must be a TEST_DOUBLE (transportAuthorityOf). REAL_GATED, REAL_WITH_TEST_ADAPTER, a Proxy,
//     a copy and anything unregistered are refused. The TEST_DOUBLE label is a registration made by src/testing/; it
//     does NOT prove that no OS effect exists behind it. The safety of the WP6-4A tests rests on them using injected
//     in-memory fakes only (boundary-checked: no OS binding, no process primitive, no real transport factory is named);
//   - the gate itself has no label: transportAuthorityOf(gate) is undefined, so no Lima backend accepts it; no new
//     TransportAuthority value (DELEGATED or similar) exists;
//   - only a TEST lease opens it (the S3 permit's one transport_open slot); there is no production factory;
//   - every command needs the current step permit's next effect slot (consumeLeaseEffect: run, permit, step, target,
//     registry lock, lease state, clock, deadline) and must match the context bound to the lease's host binding
//     (commandMatchesContext) and, for create, the bound configuration directory. Only then is the inner fake called.
// Whoever holds the inner fake can call it directly: this is a TEST proof of the lease rules, not a production
// authority. A production effect needs the permit enforced inside the object that issues the real command (HDR-02 A,
// HDR-03), which does not exist.
import type { LimaCommand, LimaCommandContext } from './lima-command.ts';
import { commandMatchesContext } from './process-transport.ts';
import { publishedConfigOfLease } from './runtime-validation-config-writer.ts';
import { leaseHostBindingView } from './runtime-validation-entry.ts';
import { consumeLeaseEffect, isTestLease } from './runtime-validation-lease.ts';
import { transportAuthorityOf } from './transport-authority-view.ts';

// Stage 2B WP6-4B1 (HD-0009 B3 / B4): what the gate saw come back from the inner (scripted, synthetic) transport, per
// command, separate from the slot it consumed and from the backend's own conclusion. EXITED_0 / EXITED_NONZERO: the
// fake reported an exit. UNCONFIRMED: anything else (timed out, failed to run, cancelled, a throw, a malformed result):
// the (simulated) process may still exist. None of this proves anything about a real OS process (HD-0008 §2).
export type RvObservationResult = 'EXITED_0' | 'EXITED_NONZERO' | 'UNCONFIRMED';
export interface RvObservation { readonly step: string; readonly op: string; readonly result: RvObservationResult }
const classify = (raw: unknown): RvObservationResult => {
  if (typeof raw !== 'object' || raw === null) return 'UNCONFIRMED';
  const r = raw as { status?: unknown; exitCode?: unknown };
  return r.status === 'EXITED' && Number.isSafeInteger(r.exitCode) ? (r.exitCode === 0 ? 'EXITED_0' : 'EXITED_NONZERO') : 'UNCONFIRMED';
};
const GATES = new WeakSet<object>();

export interface RvInnerTransport { run(command: LimaCommand, cancellation?: unknown): Promise<unknown> }
export type RvRefusal = { readonly status: 'REFUSED'; readonly rule: string };
export type RvOpenResult = { readonly ok: true; readonly transport: RvLimaTransport } | { readonly ok: false; readonly rule: string };

// Stage 2B WP6-1c pattern: a module-private construction token; only forTestLease holds it.
const CONSTRUCT = Symbol('rv-lima-transport');
const LEASES_WITH_TRANSPORT = new WeakSet<object>();
const refusal = (rule: string): RvRefusal => Object.freeze({ status: 'REFUSED' as const, rule });

export class RvLimaTransport {
  readonly #inner: RvInnerTransport;
  readonly #lease: object;
  readonly #context: LimaCommandContext;
  readonly #configDir: string;
  readonly #clock: () => unknown;
  #permit: object | undefined;
  readonly #observations: RvObservation[] = [];

  private constructor(token: symbol, inner: RvInnerTransport, lease: object, context: LimaCommandContext, configDir: string, clock: () => unknown) {
    if (token !== CONSTRUCT) throw new Error('rv_lima_transport_constructed_outside_factory');
    this.#inner = inner;
    this.#lease = lease;
    this.#context = context;
    this.#configDir = configDir;
    this.#clock = clock;
    GATES.add(this);
  }

  // Read only (B3): the observations so far, in order (a frozen copy).
  get observations(): readonly RvObservation[] {
    return Object.freeze(this.#observations.map((o) => Object.freeze({ ...o })));
  }

  // Read only (B5 / O-8): true only when `lease` is the lease this gate was opened for.
  servesLease(lease: unknown): boolean {
    return lease === this.#lease;
  }

  // TEST ONLY. Opens the gate for one TEST lease, consuming the S3 permit's transport_open slot (last, so a refused
  // opening consumes nothing). One gate per lease.
  static forTestLease(inner: unknown, lease: unknown, s3Permit: unknown, opts: { readonly context: LimaCommandContext; readonly clock: () => unknown }): RvOpenResult {
    const no = (rule: string): RvOpenResult => Object.freeze({ ok: false as const, rule });
    if (!isTestLease(lease)) return no('lease_not_test');
    if (transportAuthorityOf(inner) !== 'TEST_DOUBLE' || typeof (inner as RvInnerTransport).run !== 'function') return no('inner_transport_not_test_double');
    if (LEASES_WITH_TRANSPORT.has(lease as object)) return no('lease_transport_already_open');
    const binding = leaseHostBindingView(lease);
    if (binding === undefined) return no('host_binding_absent');
    const context = opts?.context;
    if (typeof context !== 'object' || context === null || context.limactlPath !== binding.limaCliPath || context.limaHome !== binding.limaHome) return no('context_not_host_binding');
    if (typeof opts.clock !== 'function') return no('clock_absent');
    const slot = consumeLeaseEffect(s3Permit, lease, 'transport_open', { reading: opts.clock() });
    if (!slot.ok) return no(slot.rule);
    if (slot.step !== 'TRANSPORT_READY') return no('permit_not_transport_ready');
    LEASES_WITH_TRANSPORT.add(lease as object);
    return Object.freeze({ ok: true as const, transport: new RvLimaTransport(CONSTRUCT, inner as RvInnerTransport, lease as object, Object.freeze({ ...context }), binding.configDir, opts.clock) });
  }

  // The permit of the step whose effects the next commands use (checked on every command, not here).
  bindStepPermit(permit: unknown): void {
    this.#permit = typeof permit === 'object' && permit !== null ? permit : undefined;
  }

  async run(command: LimaCommand, cancellation?: unknown): Promise<unknown> {
    const permit = this.#permit;
    if (permit === undefined) return refusal('no_step_permit');
    if (!commandMatchesContext(this.#context, command)) return refusal('command_not_for_context');
    const c = command as LimaCommand;
    const vmName = c.op === 'create' ? c.argv[4] : c.op === 'start' || c.op === 'delete' ? c.argv[3] : undefined;
    if (c.op === 'create') {
      const file = c.argv[5] ?? '';
      if (file.slice(0, file.lastIndexOf('/')) !== this.#configDir) return refusal('config_path_not_bound_dir');
      // WP6-4B1 (B1): exactly the configuration this lease published at S6.
      if (file !== publishedConfigOfLease(this.#lease)?.path) return refusal('config_path_not_published');
    }
    const slot = consumeLeaseEffect(permit, this.#lease, c.op, { reading: this.#clock(), ...(vmName === undefined ? {} : { vmName }) });
    if (!slot.ok) return refusal(slot.rule);
    let raw: unknown;
    try {
      raw = await (cancellation === undefined ? this.#inner.run(command) : this.#inner.run(command, cancellation));
    } catch (e) {
      this.#observations.push(Object.freeze({ step: slot.step, op: c.op, result: 'UNCONFIRMED' as const }));
      throw e;
    }
    this.#observations.push(Object.freeze({ step: slot.step, op: c.op, result: classify(raw) }));
    return raw;
  }
}

// Read only (B5): true only for a gate constructed here (a copy, a Proxy, Object.create or a hand-made object is not).
export function isRvLimaTransport(v: unknown): boolean {
  return typeof v === 'object' && v !== null && GATES.has(v);
}
// Read only (O-8): true only when `gate` is a gate of this module opened for `lease`.
export function rvTransportLeaseIs(gate: unknown, lease: unknown): boolean {
  return isRvLimaTransport(gate) && (gate as RvLimaTransport).servesLease(lease);
}
// Read only (B3): the observations of a gate of this module (undefined for anything else).
export function rvTransportObservations(gate: unknown): readonly RvObservation[] | undefined {
  return isRvLimaTransport(gate) ? (gate as RvLimaTransport).observations : undefined;
}
