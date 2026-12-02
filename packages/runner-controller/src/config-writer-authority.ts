// Stage 2B r7 audit P1: VM configuration writer authority. A backend bound to a verified instance configuration accepts
// only a writer recorded here. A writer's own claims are never trusted.
//   TEST_DOUBLE  writers registered by src/testing/ (tests only);
//   FACTORY      writers built by the reviewed runtime-validation factory (runtime-validation-config-writer.ts). This
//                label only lets a bound backend ACCEPT the writer; it grants nothing else.
// Stage 2B WP6-1b (HDR-24 W-B'): there is no APPROVED record here any more. Whether a writer is the APPROVED production
// writer is decided only by the factory's own module-private set (isApprovedRuntimeValidationConfigWriter), which this
// package-entry-reachable module cannot write. Marking any object FACTORY therefore never makes it APPROVED.
export type ConfigWriterAuthority = 'TEST_DOUBLE' | 'FACTORY';
const TEST_CONFIG_WRITERS = new WeakSet<object>();
const FACTORY_CONFIG_WRITERS = new WeakSet<object>();

// The two labels are exclusive: a writer recorded as one is never recorded as the other.
export function recordTestConfigWriter(writer: object): void {
  if (FACTORY_CONFIG_WRITERS.has(writer)) throw new Error('config_writer_is_factory');
  TEST_CONFIG_WRITERS.add(writer);
}

// Called only by openRuntimeValidationConfigWriter (runtime-validation-config-writer.ts), after the real private-root
// check (checked by test/boundary.test.ts). No other src module and no test helper records a FACTORY writer.
export function recordFactoryConfigWriter(writer: object): void {
  if (TEST_CONFIG_WRITERS.has(writer)) throw new Error('config_writer_is_test_double');
  FACTORY_CONFIG_WRITERS.add(writer);
}

export function configWriterAuthorityOf(writer: unknown): ConfigWriterAuthority | undefined {
  if (typeof writer !== 'object' || writer === null) return undefined;
  if (FACTORY_CONFIG_WRITERS.has(writer)) return 'FACTORY';
  return TEST_CONFIG_WRITERS.has(writer) ? 'TEST_DOUBLE' : undefined;
}
