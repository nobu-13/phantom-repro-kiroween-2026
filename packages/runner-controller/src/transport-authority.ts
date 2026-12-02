// Transport and process-adapter authority (B2 real execution readiness). NOT exported from the package entry point.
// A transport's own `kind` field is a self-declaration and is never trusted. The authority of a transport is one of:
//   TEST_DOUBLE             - an in-memory fake transport registered by src/testing/ (tests only), recorded HERE;
//   REAL_WITH_TEST_ADAPTER  - the real transport class over a fake process adapter registered by src/testing/;
//   REAL_GATED              - the real transport created from an AUTHORIZED execution gate decision. The gate is never
//                             enabled in this scope, so no such transport can exist.
// Stage 2B WP6-1a: REAL_WITH_TEST_ADAPTER and REAL_GATED are no longer records of this module. They are private fields
// of the transport classes themselves (AsyncRealLimaTransport / RealLimaTransport, read by their brand-checked
// authorityOf), so no function can attach them to an arbitrary object, a copy, a Proxy or a prototype look-alike.
// This module keeps only the TEST_DOUBLE record; transport-authority-view.ts combines the three sources (real classes
// first) and is the only place that registers a test double (it refuses objects of the real classes).
// Process adapters are trusted the same way: only adapters registered here by src/testing/ (fakes) are accepted.
// There is no process adapter implementation in src (no child process API is imported anywhere).

export type TransportAuthority = 'TEST_DOUBLE' | 'REAL_WITH_TEST_ADAPTER' | 'REAL_GATED';

const TEST_TRANSPORTS = new WeakMap<object, 'TEST_DOUBLE'>();
const TEST_PROCESS_ADAPTERS = new WeakSet<object>();

// Unchecked TEST_DOUBLE record. Called only by transport-authority-view.ts (checked by test/boundary.test.ts), which
// refuses the real transport classes first. A record here never outranks the real classes' own authority (the view
// reads the classes first), and it never yields REAL_WITH_TEST_ADAPTER or REAL_GATED.
export function recordTestTransportEntry(transport: object): void {
  if (TEST_TRANSPORTS.has(transport)) throw new Error('transport_authority_already_recorded');
  TEST_TRANSPORTS.set(transport, 'TEST_DOUBLE');
}

export function testTransportAuthorityOf(transport: unknown): 'TEST_DOUBLE' | undefined {
  return typeof transport === 'object' && transport !== null ? TEST_TRANSPORTS.get(transport) : undefined;
}

export function recordTestProcessAdapter(adapter: object): void {
  TEST_PROCESS_ADAPTERS.add(adapter);
}

export function isTestProcessAdapter(adapter: unknown): boolean {
  return typeof adapter === 'object' && adapter !== null && TEST_PROCESS_ADAPTERS.has(adapter);
}

// B2 async boundary hardening: approved operating-system process adapters. A production transport accepts only an
// adapter in this set. Nothing in src adds to it: no OS binding exists (os_process_binding_implementation is denied), so
// the set is always empty in this scope and every production transport construction is refused. A later reviewed
// change that implements the binding is the only place that may approve an adapter (checked by test/boundary.test.ts).
const APPROVED_PROCESS_ADAPTERS = new WeakSet<object>();

export function isApprovedProcessAdapter(adapter: unknown): boolean {
  return typeof adapter === 'object' && adapter !== null && APPROVED_PROCESS_ADAPTERS.has(adapter);
}

// Approved OS process primitives (the binding under an approved adapter). Empty in this scope for the same reason.
const APPROVED_PROCESS_PRIMITIVES = new WeakSet<object>();

export function isApprovedProcessPrimitive(primitive: unknown): boolean {
  return typeof primitive === 'object' && primitive !== null && APPROVED_PROCESS_PRIMITIVES.has(primitive);
}
