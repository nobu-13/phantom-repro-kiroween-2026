// Connection to the existing Task A Verifier. The CLI does not decide anything itself: the overall verdict,
// the axis verdicts and their reasons are the VerificationReport produced by generateVerificationReport.
import { generateVerificationReport, type VerificationReport } from '../../verifier-core/src/index.ts';

export interface AxisLine {
  readonly axis: string;
  readonly verdict: string;
  readonly reasonCode?: string;
  readonly detail?: string;
  readonly stage?: string;
}

export interface VerificationOutcome {
  readonly report: VerificationReport;
  readonly overallVerdict: 'PASS' | 'FAIL' | 'UNVERIFIED';
  readonly axes: readonly AxisLine[];
}

export class VerificationError extends Error {}

export function verifyInput(input: unknown): VerificationOutcome {
  const generation = generateVerificationReport(input);
  if (!generation.ok) throw new VerificationError(`report_not_generated:${generation.reason}`);
  const report = generation.report;
  // The CLI only ever handles synthetic evidence. A report that is not synthetic or claims more than a private
  // comparison is refused instead of being shown.
  if (report.evidenceClass !== 'synthetic') throw new VerificationError('report_not_synthetic');
  if (report.independence !== 'self_run_private') throw new VerificationError('report_independence_unexpected');
  const overallVerdict = report.overallVerdict;
  if (overallVerdict !== 'PASS' && overallVerdict !== 'FAIL' && overallVerdict !== 'UNVERIFIED') throw new VerificationError('report_verdict_unexpected');
  return Object.freeze({
    report,
    overallVerdict,
    axes: Object.freeze(
      report.axes.map((a) =>
        Object.freeze({
          axis: a.axis,
          verdict: a.verdict,
          ...('reasonCode' in a && a.reasonCode !== undefined ? { reasonCode: a.reasonCode } : {}),
          ...('detail' in a && a.detail !== undefined ? { detail: a.detail } : {}),
          ...('stage' in a && a.stage !== undefined ? { stage: a.stage } : {}),
        }),
      ),
    ),
  });
}
