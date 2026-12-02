// TEST-ONLY (Stage 2B WP2): the runtime-validation configuration writer over a test private root (the OS temporary
// directory, so the root check is injected), registered as a TEST_DOUBLE. It is never APPROVED: only
// openRuntimeValidationConfigWriter records that authority, after the real private-root check.
import { recordTestConfigWriter } from '../config-writer-authority.ts';
import { openRuntimeValidationConfigWriterCore, type RuntimeValidationConfigWriterInput, type RuntimeValidationConfigWriterResult } from '../runtime-validation-config-writer.ts';
import type { ConfigWriteStep } from '../vm-config-writer.ts';

export function openTestRuntimeValidationConfigWriter(input: RuntimeValidationConfigWriterInput, rootCheck: (root: string, limaHome: string, repositoryRoot: string) => readonly string[],
  options: { readonly fault?: (step: ConfigWriteStep, name: string) => void } = {}): RuntimeValidationConfigWriterResult {
  const r = openRuntimeValidationConfigWriterCore(input, rootCheck, options);
  if (r.ok) recordTestConfigWriter(r.writer);
  return r;
}
