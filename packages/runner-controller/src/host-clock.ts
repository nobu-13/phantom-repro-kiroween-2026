// Stage 2B (HP-03-a, Human Decision 2026-11-09): the macOS host system clock as a LOCALLY trusted time source, under an
// explicit host / operator trust assumption. It is NOT an independent trusted-time attestation and never claims to be.
//
// Trust boundary (HOST_CLOCK_TRUST): the host OS, its clock configuration (automatic time setting) and the human operator
// at the Terminal are trusted not to set the clock to a chosen value. What the adapter can still detect:
//   - a reading whose wall clock went backwards, or whose monotonic clock went backwards (inconsistent observation)
//   - a jump: the wall-clock advance between two readings differs from the monotonic advance by more than the tolerance
//   - a reading that is not bracketed tightly: the time spent reading counts against the 1000 ms uncertainty budget
//   - (in the authorization) a host clock earlier than the signed issuance time, or outside the validity window
// What it cannot detect: a clock that was already wrong before the first reading and stays consistent (a constant
// offset), or a change between two runs (no durable high-water mark yet; see stage2b-final-gate-closure.md).
//
// This module is pure. Samples come from an injected HostClockSource. Stage 2B WP1a: the OS binding (wall clock +
// monotonic clock) is host-clock-source.ts, the only src module that reads them (HOST_CLOCK_SOURCE_BOUND). Only readings
// issued by HostClockAdapter.read are clock readings (a timestamp built anywhere else never is), and only readings of
// the bound OS source are production readings (isProductionHostClockReading in host-clock-source.ts).

export const HOST_CLOCK_SOURCE = 'MACOS_HOST_CLOCK' as const;
export const HOST_CLOCK_TOLERANCE_MS = 1000;
export const HOST_CLOCK_SOURCE_BOUND = true as const;
export const HOST_CLOCK_TRUST = Object.freeze({
  source: HOST_CLOCK_SOURCE,
  trust: 'LOCAL_HOST_OPERATOR_ASSUMPTION' as const,
  independentAttestation: 'NONE' as const,
  assumptions: Object.freeze([
    'host_os_clock_not_set_to_a_chosen_value_by_operator_or_software',
    'macos_automatic_time_setting_enabled_by_operator',
    'single_operator_session_in_a_macos_terminal',
  ] as const),
});

export interface HostClockSample {
  readonly wallEpochMs: number;
  readonly monotonicNs: bigint;
}
export interface HostClockSource {
  sample(): unknown;
}

export interface HostClockReading {
  readonly source: typeof HOST_CLOCK_SOURCE;
  readonly trust: 'LOCAL_HOST_OPERATOR_ASSUMPTION';
  readonly epochMs: number;
  readonly uncertaintyMs: number;
  readonly monotonicNs: bigint;
}
export type HostClockResult = { readonly ok: true; readonly reading: HostClockReading } | { readonly ok: false; readonly rule: HostClockRule };

export const HOST_CLOCK_RULES = Object.freeze([
  'clock_sample_invalid', 'clock_source_threw', 'wall_clock_backwards', 'monotonic_clock_backwards', 'clock_reading_too_slow',
  'clock_discontinuity', 'clock_adapter_faulted',
] as const);
export type HostClockRule = (typeof HOST_CLOCK_RULES)[number];

const ISSUED = new WeakSet<object>();
const NS_PER_MS = 1_000_000n;

function sample(source: HostClockSource): HostClockSample | HostClockRule {
  let s: unknown;
  try { s = source.sample(); } catch { return 'clock_source_threw'; }
  if (typeof s !== 'object' || s === null) return 'clock_sample_invalid';
  const { wallEpochMs, monotonicNs } = s as Record<string, unknown>;
  if (typeof wallEpochMs !== 'number' || !Number.isSafeInteger(wallEpochMs) || wallEpochMs <= 0 || typeof monotonicNs !== 'bigint' || monotonicNs < 0n) return 'clock_sample_invalid';
  return { wallEpochMs, monotonicNs };
}

const absMs = (ns: bigint) => Number((ns < 0n ? -ns : ns) / NS_PER_MS) + ((ns % NS_PER_MS) !== 0n ? 1 : 0);

// One adapter per run. After any refusal it is faulted for good (no retry can hide an inconsistent observation).
export class HostClockAdapter {
  readonly #source: HostClockSource;
  #last: HostClockSample | undefined;
  #faulted = false;

  constructor(source: HostClockSource) {
    this.#source = source;
  }

  #fail(rule: HostClockRule): HostClockResult {
    this.#faulted = true;
    return Object.freeze({ ok: false as const, rule });
  }

  // Two samples bracket the reading. The reading's time is the first wall sample; its uncertainty is the bracket
  // length plus the disagreement between the wall and monotonic advance, rounded up; it must fit the tolerance.
  read(): HostClockResult {
    if (this.#faulted) return Object.freeze({ ok: false as const, rule: 'clock_adapter_faulted' as const });
    const a = sample(this.#source);
    if (typeof a === 'string') return this.#fail(a);
    const b = sample(this.#source);
    if (typeof b === 'string') return this.#fail(b);
    if (b.monotonicNs < a.monotonicNs) return this.#fail('monotonic_clock_backwards');
    if (b.wallEpochMs < a.wallEpochMs) return this.#fail('wall_clock_backwards');
    const last = this.#last;
    if (last !== undefined) {
      if (a.monotonicNs < last.monotonicNs) return this.#fail('monotonic_clock_backwards');
      if (a.wallEpochMs < last.wallEpochMs) return this.#fail('wall_clock_backwards');
      const drift = BigInt(a.wallEpochMs - last.wallEpochMs) * NS_PER_MS - (a.monotonicNs - last.monotonicNs);
      if (absMs(drift) > HOST_CLOCK_TOLERANCE_MS) return this.#fail('clock_discontinuity');
    }
    const bracketMs = absMs(b.monotonicNs - a.monotonicNs);
    const disagreementMs = absMs(BigInt(b.wallEpochMs - a.wallEpochMs) * NS_PER_MS - (b.monotonicNs - a.monotonicNs));
    const uncertaintyMs = bracketMs + disagreementMs + 1;
    if (uncertaintyMs > HOST_CLOCK_TOLERANCE_MS) return this.#fail('clock_reading_too_slow');
    this.#last = b;
    const reading: HostClockReading = Object.freeze({ source: HOST_CLOCK_SOURCE, trust: 'LOCAL_HOST_OPERATOR_ASSUMPTION' as const, epochMs: a.wallEpochMs, uncertaintyMs, monotonicNs: a.monotonicNs });
    ISSUED.add(reading);
    return Object.freeze({ ok: true as const, reading });
  }

  // Elapsed time between two readings of this adapter, from the monotonic clock only (never the wall clock).
  elapsedMs(from: HostClockReading, to: HostClockReading): number | undefined {
    if (!ISSUED.has(from) || !ISSUED.has(to) || to.monotonicNs < from.monotonicNs) return undefined;
    return Number((to.monotonicNs - from.monotonicNs) / NS_PER_MS);
  }

  get faulted(): boolean {
    return this.#faulted;
  }
}

export function isIssuedHostClockReading(v: unknown): v is HostClockReading {
  return typeof v === 'object' && v !== null && ISSUED.has(v);
}
