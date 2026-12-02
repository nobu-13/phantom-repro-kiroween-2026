// VerificationReport generation (design.md §3.7, §4.4, §4.10, §6; HD-F-03). Pure and deterministic:
// no filesystem, network, clock, randomness, environment or mutable global state. No timestamp or random id.
// The generated report is always re-checked (schema, self-digest, self-consistency) before it is returned.
import type { ReproContract, RunRecord, VerificationReport } from '../contracts/artifacts.ts';
import { AXES, REQUIRED_LIMITATION_STATEMENTS, STAGES, type Axis } from '../contracts/enums.ts';
import { evaluateAxisLayer } from '../axis-layer.ts';
import { computeArtifactDigest } from '../digest/digest.ts';
import { finalizeAxes } from '../finalize/finalize.ts';
import type { AxisContribution, FinalAxisResult, FinalVerdict } from '../finalize/types.ts';
import { FindingCollector } from '../gates/common.ts';
import { checkReportSelfConsistency } from '../gates/s2-integrity.ts';
import type { GateResult, VerificationInput } from '../gates/types.ts';
import { TRUSTED_VERIFIER_IDENTITY, activeVerifierPolicyDigest } from '../policy/verifier-policy.ts';
import { validateVerificationReport } from '../validation/artifacts.ts';
import { isPlainRecord } from '../validation/json-value.ts';
import { isDigestString, type DigestString } from '../validation/primitives.ts';

export const REPORT_LIMITATIONS = Object.freeze([
  ...REQUIRED_LIMITATION_STATEMENTS,
  'このレポートは利用者の環境での私的な比較記録で、第三者による独立証明ではない（independence=self_run_private）。',
  'Task AにはRunnerが無い。synthetic fixtureのrunner_recordedは仮想的なRunner出力で、実測Evidenceではない。',
  '同値、原因の同一性、漏洩ゼロ、暗号的真正性、実行環境の完全性は主張しない。',
  '各軸の理由コードは代表の1件で、全ての理由は内部の軸の結果に残る（HD-F-03）。',
]);

const BASE_UNVERIFIED_SCOPE = Object.freeze([
  'ReproContractに宣言されていないシナリオ・入力・観測項目・試行は検証していない。',
  'Runnerによる実行、隔離、実行環境の完全性、measured Evidenceは検証していない（Task Aの範囲外）。',
]);

export type ReportGeneration =
  | {
      readonly ok: true;
      readonly report: VerificationReport;
      readonly verdict: FinalVerdict;
      readonly selfConsistency: GateResult;
    }
  // The input cannot be bound into a schema-valid report (for example an artifact whose digest cannot be
  // computed, or no RunRecord at all). The final verdict is still available.
  | { readonly ok: false; readonly reason: 'input_not_bindable'; readonly verdict: FinalVerdict };

export function generateVerificationReport(raw: unknown): ReportGeneration {
  const verdict = finalizeAxes(raw, evaluateAxisLayer(raw));
  const bound = bindDigests(raw);
  if (bound === undefined) return Object.freeze({ ok: false as const, reason: 'input_not_bindable' as const, verdict });
  const input = raw as VerificationInput;
  const records = new Map<string, RunRecord>();
  for (const record of [...input.runRecords].sort(byRunId)) if (!records.has(record.runId)) records.set(record.runId, record);

  const draft: Record<string, unknown> = {
    artifactType: 'VerificationReport',
    schemaVersion: '1',
    digest: `sha256:${'0'.repeat(64)}`,
    boundDigests: bound,
    verifier: {
      verifierId: TRUSTED_VERIFIER_IDENTITY.verifierId,
      verifierVersion: TRUSTED_VERIFIER_IDENTITY.verifierVersion,
      policyDigest: activeVerifierPolicyDigest(),
    },
    axes: verdict.axes.map((axis) => axisEntry(axis, records)),
    comparisons: verdict.contractValid ? comparisons(input.contract, verdict) : [],
    overallVerdict: verdict.overallVerdict,
    evidenceClass: input.runRecords.length > 0 && input.runRecords.every((r) => r.evidenceClass === 'measured') ? 'measured' : 'synthetic',
    candidateOrigin: input.candidate.candidateOrigin,
    independence: 'self_run_private',
    unverifiedScope: [
      ...BASE_UNVERIFIED_SCOPE,
      ...verdict.axes.filter((a) => a.status === 'FAIL' || a.status === 'UNVERIFIED').map((a) => `${a.axis}: ${a.status}（${primary(a)?.reasonCode ?? 'reason_unrecorded'}）`),
    ],
    limitations: [...REPORT_LIMITATIONS],
  };
  const digest = computeArtifactDigest(draft);
  if (!digest.ok) return Object.freeze({ ok: false as const, reason: 'input_not_bindable' as const, verdict });
  draft.digest = digest.value;

  // The generator's own output is checked like any other report.
  const validation = validateVerificationReport(draft);
  if (!validation.ok) {
    // An input with values outside their schema (for example an invalid candidateOrigin) cannot be bound.
    if (verdict.overallVerdict !== 'PASS') return Object.freeze({ ok: false as const, reason: 'input_not_bindable' as const, verdict });
    throw new Error('generated_report_invalid');
  }
  const effectiveContract = verdict.contractValid
    ? input.contract
    : ({ mode: { entry: 'bug_reproduction', requiredAxes: [...AXES], notApplicableAxes: [] } } as unknown as ReproContract);
  const selfConsistency = checkReportSelfConsistency(validation.value, effectiveContract, new FindingCollector('S2', undefined, []));
  if (selfConsistency.status !== 'CLEAR') throw new Error('generated_report_not_self_consistent');
  return Object.freeze({ ok: true as const, report: validation.value, verdict, selfConsistency });
}

function byRunId(a: RunRecord, b: RunRecord): number {
  return a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0;
}

// Recomputed digests (own digest field excluded) of every artifact the report binds. Declared digests are
// not trusted: a report binds what the content actually is.
function bindDigests(raw: unknown): VerificationReport['boundDigests'] | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const of = (value: unknown): DigestString | undefined => {
    const result = computeArtifactDigest(value);
    return result.ok ? result.value : undefined;
  };
  const contractDigest = of(raw.contract);
  const changeSetDigest = of(raw.changeSet);
  const runtimeProfileDigest = of(raw.runtimeProfile);
  const candidateDigest = of(raw.candidate);
  const referenceSnapshotDigest = isDigestString(raw.referenceSnapshotDigest) ? raw.referenceSnapshotDigest : undefined;
  if (!Array.isArray(raw.runRecords) || raw.runRecords.length === 0 || !Array.isArray(raw.approvals)) return undefined;
  const runRecordDigests = (raw.runRecords as unknown[]).map(of);
  const approvalDigests = (raw.approvals as unknown[]).map(of);
  if (
    contractDigest === undefined ||
    changeSetDigest === undefined ||
    runtimeProfileDigest === undefined ||
    candidateDigest === undefined ||
    referenceSnapshotDigest === undefined ||
    runRecordDigests.some((d) => d === undefined) ||
    approvalDigests.some((d) => d === undefined) ||
    !isPlainRecord(raw.candidate)
  )
    return undefined;
  return {
    contractDigest,
    changeSetDigest,
    runtimeProfileDigest,
    referenceSnapshotDigest,
    candidateDigest,
    runRecordDigests: [...(runRecordDigests as DigestString[])].sort(),
    approvalDigests: [...(approvalDigests as DigestString[])].sort(),
  };
}

const STAGE_ORDER = new Map<string, number>(STAGES.map((stage, index) => [stage, index]));

// HD-F-03: the report carries one reason per axis. The representative is the first contribution with the
// axis' final status, ordered by stage (S0 … S8), then reason code, then detail. All reasons stay in the
// internal axis results; the verdict does not depend on this choice.
function primary(axis: FinalAxisResult): AxisContribution | undefined {
  if (axis.status !== 'FAIL' && axis.status !== 'UNVERIFIED') return undefined;
  return [...axis.contributions]
    .filter((c) => c.status === axis.status && c.reasonCode !== undefined)
    .sort(
      (a, b) =>
        (STAGE_ORDER.get(a.stage) ?? 99) - (STAGE_ORDER.get(b.stage) ?? 99) ||
        (a.reasonCode! < b.reasonCode! ? -1 : a.reasonCode! > b.reasonCode! ? 1 : 0) ||
        ((a.detail ?? '') < (b.detail ?? '') ? -1 : (a.detail ?? '') > (b.detail ?? '') ? 1 : 0),
    )[0];
}

function axisEntry(axis: FinalAxisResult, records: ReadonlyMap<string, RunRecord>): VerificationReport['axes'][number] {
  if (axis.status === 'NOT_APPLICABLE') return { axis: axis.axis, verdict: 'NOT_APPLICABLE', evidenceRefs: [] };
  const relevant = axis.contributions.filter((c) => c.status === axis.status);
  const refs = new Map<string, { runId: string; trialNumber: number; observableId?: string }>();
  for (const c of relevant)
    for (const runId of c.runIds) {
      const record = records.get(runId);
      if (record === undefined) continue;
      const key = `${runId}\u0000${c.observableId ?? ''}`;
      refs.set(key, { runId, trialNumber: record.trialNumber, ...(c.observableId === undefined ? {} : { observableId: c.observableId }) });
    }
  const evidenceRefs = [...refs.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);
  const reason = primary(axis);
  return {
    axis: axis.axis,
    verdict: axis.status,
    ...(reason?.reasonCode === undefined ? {} : { reasonCode: reason.reasonCode }),
    ...(reason?.detail === undefined ? {} : { detail: reason.detail }),
    stage: axis.status === 'PASS' ? 'S8' : (reason?.stage ?? 'S8'),
    evidenceRefs,
  };
}

// One row per scenario × required observable (HD-F-03). result: any A1/A2 mismatch → mismatch; every
// evaluated A1/A2 unit PASS → match; otherwise not_compared. deltaVocabulary: the A3 classification shared
// by both sides when the A3 unit passed. No observation value is copied.
function comparisons(contract: ReproContract, verdict: FinalVerdict): VerificationReport['comparisons'] {
  const layer = verdict.axisLayer;
  const rows: VerificationReport['comparisons'][number][] = [];
  const axisOf = (axis: Axis) => verdict.axes.find((a) => a.axis === axis)?.status;
  for (const scenario of contract.scenarios)
    for (const observable of contract.observables) {
      if (!observable.required) continue;
      const units = layer.correspondence
        .filter((r) => axisOf(r.axis) !== 'NOT_APPLICABLE')
        .map((r) => r.observableResults.find((u) => u.scenarioId === scenario.scenarioId && u.observableId === observable.observableId));
      const result = units.some((u) => u?.status === 'FAIL')
        ? 'mismatch'
        : units.length > 0 && units.every((u) => u?.status === 'PASS')
          ? 'match'
          : 'not_compared';
      const delta = layer.delta.observableResults.find((u) => u.scenarioId === scenario.scenarioId && u.observableId === observable.observableId);
      const vocabulary = delta?.status === 'PASS' ? delta.referenceClassifications[0] : undefined;
      rows.push({
        scenarioId: scenario.scenarioId,
        observableId: observable.observableId,
        relation: observable.correspondence.relation,
        result,
        ...(vocabulary === undefined ? {} : { deltaVocabulary: vocabulary }),
      });
    }
  return rows;
}
