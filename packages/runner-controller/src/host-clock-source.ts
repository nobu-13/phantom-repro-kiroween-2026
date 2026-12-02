// Stage 2B WP1a (HP-03-a, HD-0001 exception trusted_wall_clock_enablement): the ONLY binding of the macOS host clocks
// to HostClockAdapter. The wall clock (Date.now) and the monotonic clock (process.hrtime.bigint) are read here and
// nowhere else in src. The result is a LOCALLY trusted reading under the documented host / operator assumption
// (HOST_CLOCK_TRUST); it is NOT a cryptographic or independent trusted-time attestation and is never described as one.
//
// - All checks stay in HostClockAdapter (sample validation, wall / monotonic backwards, discontinuity, 1000 ms
//   uncertainty, permanent fault after a refusal). This module adds no check of its own and relaxes none.
// - Production readings: readProductionHostClock() reads through one process-wide adapter over the real OS clocks.
//   Only readings it returned are production readings (isProductionHostClockReading). A caller cannot supply a
//   timestamp, a sample or a source to this path, and a reading of any other adapter (a test clock) is never one.
// - hostClockSourceOver(ops) builds a source over injected operations for tests; its readings are ordinary issued
//   readings, never production readings.
// - Nothing runs at import time: the real operations are called only by readProductionHostClock().
import { HOST_CLOCK_SOURCE, HostClockAdapter, isIssuedHostClockReading, type HostClockReading, type HostClockResult, type HostClockSource } from './host-clock.ts';

export interface OsClockOperations {
  wallEpochMs(): unknown;
  monotonicNs(): unknown;
}

const REAL_OS_CLOCK: OsClockOperations = Object.freeze({
  wallEpochMs: () => Date.now(),
  monotonicNs: () => process.hrtime.bigint(),
});

// The sample is handed to HostClockAdapter unchanged; the adapter rejects anything that is not a positive safe-integer
// wall time and a non-negative bigint monotonic time (clock_sample_invalid), and a throwing operation (clock_source_threw).
export function hostClockSourceOver(ops: OsClockOperations): HostClockSource {
  return Object.freeze({ sample: () => ({ wallEpochMs: ops.wallEpochMs(), monotonicNs: ops.monotonicNs() }) });
}

let productionAdapter: HostClockAdapter | undefined;
const PRODUCTION_READINGS = new WeakSet<object>();

export function readProductionHostClock(): HostClockResult {
  productionAdapter ??= new HostClockAdapter(hostClockSourceOver(REAL_OS_CLOCK));
  const r = productionAdapter.read();
  if (r.ok) PRODUCTION_READINGS.add(r.reading);
  return r;
}

export function isProductionHostClockReading(v: unknown): v is HostClockReading {
  return isIssuedHostClockReading(v) && PRODUCTION_READINGS.has(v) && v.source === HOST_CLOCK_SOURCE;
}
