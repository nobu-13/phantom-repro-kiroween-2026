// Test-only issuer of Stage 2B preflight evidence (origin TEST). The core admission tests use it to reach the private
// root and grant stages without a real host. The production admission refuses TEST evidence, and an admission built
// from it is never a production admission (executeRuntimeValidation names it admission_not_production).
import { PREFLIGHT_ITEMS, issuePreflightEvidenceForTests, type ItemCheck, type PreflightEvidence, type TestHostFacts } from '../runtime-validation-readiness.ts';

// A synthetic configuration digest unless the test binds a real one (bindInstanceConfig(...).digest).
export const TEST_VM_CONFIG_DIGEST = `sha256:${'c'.repeat(64)}`;
// Stage 2B WP6-4A A2: with `host`, a TEST host binding of those (test) files is issued with the evidence.
export function testPreflightEvidence(runId: string, override: Readonly<Record<string, ItemCheck | null>> = {}, vmConfigDigest: string = TEST_VM_CONFIG_DIGEST, host?: TestHostFacts): PreflightEvidence {
  const items: ItemCheck[] = [];
  for (const [item] of PREFLIGHT_ITEMS) {
    const o = override[item];
    if (o === null) continue;
    items.push(o ?? { item, status: 'VERIFIED', basis: 'synthetic test evidence' });
  }
  for (const [item, c] of Object.entries(override)) if (c !== null && !PREFLIGHT_ITEMS.some(([i]) => i === item)) items.push(c);
  return host === undefined ? issuePreflightEvidenceForTests(runId, items, vmConfigDigest) : issuePreflightEvidenceForTests(runId, items, vmConfigDigest, host);
}
