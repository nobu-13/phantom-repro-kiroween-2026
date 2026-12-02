// Task A Final Acceptance: pre-registered adversarial fixtures F1–F20 (expectations in support/adversarial-fixtures.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateVerificationReport } from '../src/report/generate.ts';
import { checkReportSelfConsistency } from '../src/gates/s2-integrity.ts';
import { FindingCollector } from '../src/gates/common.ts';
import type { ReproContract } from '../src/contracts/artifacts.ts';
import { ADVERSARIAL_FIXTURES } from './support/adversarial-fixtures.ts';
import { fakeDigest, seal } from './support/synthetic-fixtures.ts';
import { syntheticGateInput } from './support/gate-fixtures.ts';

type Mutable = Record<string, unknown>;

test('the fixture registry is complete (F1–F20) and frozen', () => {
  assert.deepEqual(ADVERSARIAL_FIXTURES.map((f) => f.id), Array.from({ length: 20 }, (_, i) => `F${i + 1}`));
  assert.equal(Object.isFrozen(ADVERSARIAL_FIXTURES), true);
  assert.ok(ADVERSARIAL_FIXTURES.every((f) => Object.isFrozen(f) && Object.isFrozen(f.expect)));
});

for (const f of ADVERSARIAL_FIXTURES.filter((x) => x.kind === 'input')) {
  test(`${f.id}: ${f.description}`, () => {
    const result = generateVerificationReport(f.build());
    const verdict = result.verdict;
    const e = f.expect;
    if (e.overall === 'NOT_PASS') assert.notEqual(verdict.overallVerdict, 'PASS');
    else assert.equal(verdict.overallVerdict, e.overall);
    if (e.axis !== undefined) {
      const axis = verdict.axes.find((a) => a.axis === e.axis);
      assert.ok(axis !== undefined);
      if (e.axisStatus !== undefined) assert.equal(axis.status, e.axisStatus);
      if (e.reasonCode !== undefined)
        assert.ok(
          axis.contributions.some((c) => c.reasonCode === e.reasonCode && (e.detail === undefined || c.detail === e.detail)),
          `${f.id}: ${JSON.stringify(axis.contributions.map((c) => [c.reasonCode, c.detail]))}`,
        );
    }
    // The generated report agrees with the verdict and is internally consistent.
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.report.overallVerdict, verdict.overallVerdict);
      assert.equal(result.selfConsistency.status, 'CLEAR');
      assert.equal(result.report.evidenceClass, 'synthetic');
      assert.equal(result.report.independence, 'self_run_private');
    }
    // A FAIL never comes with a PASS overall, and an UNVERIFIED expectation has no hidden FAIL axis.
    if (e.overall === 'UNVERIFIED') assert.ok(verdict.axes.every((a) => a.status !== 'FAIL'), JSON.stringify(verdict.axes.map((a) => a.status)));
  });
}

test('F20: report tampering / wrong policy digest -> verifier_integrity_failure', () => {
  const input = syntheticGateInput();
  const generated = generateVerificationReport(input);
  assert.ok(generated.ok);
  if (!generated.ok) return;
  const tampered = seal({ ...(structuredClone(generated.report) as unknown as Mutable), verifier: { ...generated.report.verifier, policyDigest: fakeDigest('old') } });
  const check = checkReportSelfConsistency(tampered, input.contract as unknown as ReproContract, new FindingCollector('S2', undefined, []));
  assert.notEqual(check.status, 'CLEAR');
  assert.ok(check.findings.every((x) => x.reasonCode === 'verifier_integrity_failure'));
  // A wrong recorded policy digest in the input is S2: the verdict is not PASS.
  const wrong = syntheticGateInput();
  wrong.verifierContext = { ...wrong.verifierContext, policyDigest: fakeDigest('old-policy') };
  const v = generateVerificationReport(wrong).verdict;
  assert.equal(v.overallVerdict, 'UNVERIFIED');
  assert.ok(v.axes.every((a) => a.contributions.some((c) => c.reasonCode === 'verifier_integrity_failure')));
});
