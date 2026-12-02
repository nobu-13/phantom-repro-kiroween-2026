// Pure observable correspondence engine (design.md §4.1, §4.9). Reused by A1, A2 and the A4 control pairs.
// Order: (1) reference values in the declared domain, (2) reference stability over every pair of distinct
// reference trials, (3) all reference trials × all phantom trials. No representative value is used.
import type { ObservableSpec, RunRecord } from '../contracts/artifacts.ts';
import type { Detail, ReasonCode } from '../reasons/registry.ts';
import { inObservableDomain, relationHolds } from './relations.ts';
import { valueOf } from './shared.ts';
import type { ComparisonEvidence, ObservableCorrespondenceStatus } from './types.ts';

export interface ObservableComparison {
  readonly referenceTrialIds: readonly string[];
  readonly phantomTrialIds: readonly string[];
  readonly referenceStabilityComparisonCount: number;
  readonly comparisonCount: number;
  readonly status: ObservableCorrespondenceStatus;
  readonly reasonCode?: ReasonCode;
  readonly detail?: Detail;
  readonly evidenceReferences: readonly ComparisonEvidence[];
  readonly limitations: readonly string[];
}

export function compareObservableTrials(
  observable: ObservableSpec,
  reference: readonly RunRecord[],
  phantom: readonly RunRecord[],
): ObservableComparison {
  const refValues = reference.map((record) => ({ runId: record.runId, value: valueOf(record, observable.observableId) }));
  const phValues = phantom.map((record) => ({ runId: record.runId, value: valueOf(record, observable.observableId) }));
  const base = {
    referenceTrialIds: Object.freeze(refValues.map((v) => v.runId)),
    phantomTrialIds: Object.freeze(phValues.map((v) => v.runId)),
    referenceStabilityComparisonCount: (refValues.length * (refValues.length - 1)) / 2,
  };
  const finish = (
    status: ObservableCorrespondenceStatus,
    comparisonCount: number,
    evidence: readonly ComparisonEvidence[],
    reasonCode?: ReasonCode,
    detail?: Detail,
  ): ObservableComparison =>
    Object.freeze({
      ...base,
      comparisonCount,
      status,
      ...(reasonCode === undefined ? {} : { reasonCode }),
      ...(detail === undefined ? {} : { detail }),
      evidenceReferences: Object.freeze(evidence.map((e) => Object.freeze({ kind: e.kind, runIds: Object.freeze([...e.runIds]) }))),
      limitations: Object.freeze(
        status === 'UNVERIFIED' ? ['reference not established: reference × phantom comparisons were not evaluated'] : [],
      ),
    });

  // 1. Healthy reference values outside the declared domain (RQ-03, TA-ACC-33).
  const outside = refValues.filter((v) => !inObservableDomain(observable, v.value));
  if (outside.length > 0)
    return finish(
      'UNVERIFIED',
      0,
      outside.map((v) => ({ kind: 'reference_outside_domain', runIds: [v.runId] })),
      'observation_contract_missing',
      'reference_domain_mismatch',
    );

  // 2. Reference stability: every pair of distinct reference trials must satisfy the relation (design.md §4.9).
  const unstable: ComparisonEvidence[] = [];
  for (let i = 0; i < refValues.length; i++)
    for (let j = i + 1; j < refValues.length; j++) {
      const a = refValues[i]!;
      const b = refValues[j]!;
      if (!relationHolds(observable.correspondence, a.value, b.value)) unstable.push({ kind: 'reference_unstable', runIds: [a.runId, b.runId] });
    }
  if (unstable.length > 0) return finish('UNVERIFIED', 0, unstable, 'reference_not_reproducible');

  // 3. All reference trials × all phantom trials (TA-ACC-22). One mismatch is enough for FAIL.
  const mismatches: ComparisonEvidence[] = [];
  for (const r of refValues)
    for (const p of phValues) {
      if (!inObservableDomain(observable, p.value)) mismatches.push({ kind: 'phantom_outside_domain', runIds: [r.runId, p.runId] });
      else if (!relationHolds(observable.correspondence, r.value, p.value))
        mismatches.push({ kind: 'relation_not_satisfied', runIds: [r.runId, p.runId] });
    }
  const comparisons = refValues.length * phValues.length;
  return mismatches.length > 0 ? finish('FAIL', comparisons, mismatches, 'behavioral_mismatch') : finish('PASS', comparisons, []);
}
