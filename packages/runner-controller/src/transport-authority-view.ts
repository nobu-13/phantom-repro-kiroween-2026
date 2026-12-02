// Stage 2B WP6-1a: the one read-only view of a transport's authority. NOT exported from the package entry point.
// The authority comes from three sources, read in this order:
//   1. AsyncRealLimaTransport.authorityOf  (private field: REAL_GATED or REAL_WITH_TEST_ADAPTER)
//   2. RealLimaTransport.authorityOf       (private field: REAL_WITH_TEST_ADAPTER)
//   3. the TEST_DOUBLE record of transport-authority.ts
// The real classes are read first, so a TEST_DOUBLE record can never change what a real-class instance is. No function
// anywhere attaches REAL_GATED or REAL_WITH_TEST_ADAPTER to an object: only the two transport factories construct
// instances with that private field (REAL_GATED needs an AUTHORIZED decision while REAL_EXECUTION_ENABLED, never here).
// recordTestTransport is the only TEST_DOUBLE registration. It refuses an object of the real classes, including a
// prototype look-alike (Object.create(<real class>.prototype)), so the label of a real class is never TEST_DOUBLE.
import { AsyncRealLimaTransport } from './async-process-transport.ts';
import { RealLimaTransport } from './process-transport.ts';
import { recordTestTransportEntry, testTransportAuthorityOf, type TransportAuthority } from './transport-authority.ts';

export function transportAuthorityOf(transport: unknown): TransportAuthority | undefined {
  return AsyncRealLimaTransport.authorityOf(transport) ?? RealLimaTransport.authorityOf(transport) ?? testTransportAuthorityOf(transport);
}

// TEST ONLY (src/testing/): registers an in-memory fake transport as a TEST_DOUBLE. Never a production authority.
export function recordTestTransport(transport: object): void {
  if (
    AsyncRealLimaTransport.authorityOf(transport) !== undefined ||
    RealLimaTransport.authorityOf(transport) !== undefined ||
    transport instanceof AsyncRealLimaTransport ||
    transport instanceof RealLimaTransport
  )
    throw new Error('transport_is_real_class');
  recordTestTransportEntry(transport);
}
