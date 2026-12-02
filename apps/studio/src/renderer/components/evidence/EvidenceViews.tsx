// Evidence views over a BundleView. They display counts and values copied from the bundle and the Verifier's
// report. "Recorded" trials are RunRecords present in the bundle. Product Completion WP-1: every text that depends on
// where the RunRecords came from is selected from the closed vocabulary of the bundle's verified Evidence origin
// (originPresentationOf): a fixture bundle keeps "Executed 0"; a REAL_LOCAL bundle shows the local run it records, at
// claim level, and its local comparison, which is never a Verifier verdict. An unrecognised origin infers nothing.
import {
  LOCAL_MATCH_TEXT,
  RECORD_NOT_PROOF,
  originPresentationOf,
  type BundleView,
  type ComparisonView,
  type LocalComparisonScenarioView,
  type LocalMatch,
  type OriginPresentation,
  type RunRecordRowView,
  type TrialCountView,
} from '../../../shared/bundle-view.ts';
import { Badge, VerdictChip } from '../ui/Badges.tsx';
import { DataTable, Digest, MetaList, formatBytes } from '../ui/Data.tsx';
import { Icon } from '../ui/Icon.tsx';

// Executed trials of a fixture bundle or of a fake port: no process ran.
export const EXECUTED_TRIALS_SYNTHETIC = 0;

// The trial line of the overview: "Executed trials 0" with its reason, or for REAL_LOCAL the run the bundle records.
function runValue(view: BundleView, p: OriginPresentation): string {
  const local = view.evidenceOrigin?.local ?? null;
  switch (p.origin) {
    case 'FIXTURE':
      return `${EXECUTED_TRIALS_SYNTHETIC} — no process ran; the Runner is not integrated`;
    case 'LOCAL_SYNTHETIC_FAKE':
      return `${EXECUTED_TRIALS_SYNTHETIC} — in-memory FAKE port; no process ran`;
    case 'LOCAL_PROCESS_FAKE_DEPS':
      return `${EXECUTED_TRIALS_SYNTHETIC} — fake dependencies; nothing was placed or started`;
    case 'REAL_LOCAL':
      return local === null
        ? 'Not recorded'
        : `${local.counts.observed} OBSERVED, ${local.counts.observationFailed} observation failed of ${local.counts.total} — recorded by the bundle producer (claim level); Studio ran nothing; not independently verified`;
    default:
      return 'Unknown — the Evidence origin is not recognised; nothing is inferred';
  }
}

export function RunRecordOverview({ view }: { readonly view: BundleView }) {
  const p = originPresentationOf(view);
  return (
    <div className="overview">
      <h3 className="overview__title">RunRecord summary (synthetic)</h3>
      <MetaList
        items={[
          { label: 'Verifier verdict', value: <VerdictChip verdict={view.overallVerdict} /> },
          { label: 'Evidence origin', value: <span title={p.summary}><code>{p.origin}</code> {p.title}</span> },
          { label: 'Planned trials', value: `${view.plannedTrialsTotal} (from the ReproContract)` },
          { label: 'Recorded trials', value: `${view.recordedTrialsTotal} RunRecords in the bundle (${p.recordedLong})` },
          { label: p.runLabel, value: runValue(view, p) },
          { label: 'Evidence class', value: <code>{view.evidenceClass}</code> },
          { label: 'Candidate origin', value: <code>{view.candidateOrigin}</code> },
          { label: 'Independence', value: <code>{view.independence}</code> },
          { label: 'Note', value: `${view.labels.synthetic} / ${view.labels.realOs}` },
        ]}
      />
    </div>
  );
}

// One-line Evidence summary for the Studio Evidence panel header, so the key facts are on screen without
// scrolling. Every value is copied from the view: the verdict is the Verifier's overallVerdict, recorded trials are
// the bundle's RunRecords with a note of their origin, and the last item is "Executed 0" (fixture, fake ports), the
// local run a REAL_LOCAL bundle records (claim level), or "unknown". While the bundle is re-verified the previous
// verdict is withheld rather than shown as current. Full details stay in the Evidence screen.
export function EvidenceSummary({ view, verifying = false }: { readonly view: BundleView; readonly verifying?: boolean }) {
  const p = originPresentationOf(view);
  const local = view.evidenceOrigin?.local ?? null;
  return (
    <div className="evidence-summary" role="group" aria-label="Evidence summary" aria-busy={verifying || undefined}>
      <dl className="evidence-summary__list">
        <div className="evidence-summary__item">
          <dt>Verdict</dt>
          <dd>
            {verifying ? <span className="evidence-summary__pending">re-verifying…</span> : <VerdictChip verdict={view.overallVerdict} />}{' '}
            <span className="evidence-summary__note">({view.labels.synthetic})</span>
          </dd>
        </div>
        <div className="evidence-summary__item">
          <dt>Recorded</dt>
          <dd>
            {view.recordedTrialsTotal} <span className="evidence-summary__note">({p.recordedNote})</span>
          </dd>
        </div>
        {p.origin === 'REAL_LOCAL' ? (
          <div className="evidence-summary__item">
            <dt>Local run</dt>
            <dd title={p.runTitle}>
              {local === null ? 'not recorded' : `${local.counts.observed} observed`} <span className="evidence-summary__note">(claim, not a verdict)</span>
            </dd>
          </div>
        ) : p.origin === 'UNKNOWN' ? (
          <div className="evidence-summary__item">
            <dt>Origin</dt>
            <dd title={p.runTitle}>unknown</dd>
          </div>
        ) : (
          <div className="evidence-summary__item">
            <dt>Executed</dt>
            <dd title={p.runTitle}>{EXECUTED_TRIALS_SYNTHETIC}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

export function TrialMatrix({ trials, caption = 'Planned versus recorded trials per scenario and cell. Executed trials: 0 (synthetic).' }: { readonly trials: readonly TrialCountView[]; readonly caption?: string | undefined }) {
  const scenarios = [...new Set(trials.map((t) => t.scenarioId))];
  const cells = ['R0', 'R1', 'P0', 'P1'] as const;
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Planned versus recorded trials">
      <table className="data-table trial-matrix">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Scenario</th>
            {cells.map((c) => (
              <th scope="col" key={c} className="align-end">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {scenarios.map((s) => (
            <tr key={s}>
              <th scope="row" className="mono">
                {s}
              </th>
              {cells.map((c) => {
                const t = trials.find((x) => x.scenarioId === s && x.cell === c);
                const complete = t !== undefined && t.recorded >= t.planned && t.planned > 0;
                return (
                  <td key={c} className="align-end">
                    <span className={complete ? 'trial-count' : 'trial-count trial-count--short'}>
                      {t?.recorded ?? 0} / {t?.planned ?? 0}
                      <span className="visually-hidden">{complete ? ' recorded of planned' : ' recorded of planned: incomplete'}</span>
                    </span>
                    {!complete ? <Icon name="alert" size={14} label="incomplete" /> : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ComparisonTable({ comparisons }: { readonly comparisons: readonly ComparisonView[] }) {
  return (
    <DataTable<ComparisonView>
      caption="Observable comparisons reported by the Verifier"
      rowKey={(c) => `${c.scenarioId}/${c.observableId}`}
      rows={comparisons}
      emptyText="The Verifier reported no comparisons."
      columns={[
        { key: 'scenario', header: 'Scenario', render: (c) => c.scenarioId, mono: true },
        { key: 'observable', header: 'Observable', render: (c) => c.observableId, mono: true },
        { key: 'relation', header: 'Relation', render: (c) => c.relation, mono: true },
        {
          key: 'result',
          header: 'Result',
          render: (c) => (
            <Badge tone={c.result === 'match' ? 'positive' : c.result === 'mismatch' ? 'negative' : 'caution'} icon={c.result === 'match' ? 'check' : c.result === 'mismatch' ? 'cross' : 'dash'}>
              {c.result.replace('_', ' ')}
            </Badge>
          ),
        },
        { key: 'delta', header: 'Delta', render: (c) => c.deltaVocabulary ?? '—', mono: true },
      ]}
    />
  );
}

export function RunRecordTable({ rows, view }: { readonly rows: readonly RunRecordRowView[]; readonly view: Pick<BundleView, 'evidenceOrigin'> }) {
  const p = originPresentationOf(view);
  return (
    <DataTable<RunRecordRowView>
      caption={p.recordsCaption}
      rowKey={(r) => r.runId}
      rows={rows}
      columns={[
        { key: 'run', header: 'Run ID', render: (r) => r.runId, mono: true },
        { key: 'cell', header: 'Cell', render: (r) => r.cell, mono: true },
        { key: 'trial', header: 'Trial', render: (r) => r.trialNumber, align: 'end' },
        { key: 'status', header: 'Declared status', render: (r) => <span title={p.declaredStatusTitle}>{r.declaredExecutionStatus} (declared)</span> },
        { key: 'prov', header: 'Provenance', render: (r) => <span title={p.provenanceTitle}>{r.provenanceAssurance} ({p.provenanceSuffix})</span>, mono: true },
        { key: 'obs', header: 'Observations', wrap: true, render: (r) => r.observations.map((o) => `${o.observableId}=${o.value ?? '∅'}${o.extractionStatus === 'ok' ? '' : ` [${o.extractionStatus}]`}`).join(', '), mono: true },
      ]}
    />
  );
}

export function BundleFiles({ view }: { readonly view: BundleView }) {
  return (
    <ul className="file-list" aria-label="Bundle files">
      {view.files.map((f) => (
        <li key={f.name} className="file-list__item">
          <Icon name="file" size={26} className="file-list__icon" />
          <span className="file-list__name">{f.name}</span>
          <span className="file-list__size">{formatBytes(f.bytes)}</span>
          <span className="file-list__status">
            <Icon name="check" size={16} /> {f.role === 'manifest' ? 'read' : 'SHA-256 OK'}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function IntegrityList({ view }: { readonly view: BundleView }) {
  return (
    <ul className="check-list" aria-label="Integrity checks performed by the bundle reader">
      {view.integrityChecks.map((c) => (
        <li key={c.id} className="check-list__item">
          <Icon name="check" size={16} label="checked" />
          <span>{c.label}</span>
        </li>
      ))}
      <li className="check-list__item check-list__item--limit">
        <Icon name="info" size={16} label="limitation" />
        <span>Not signed: integrity is checked, authenticity is not. Anyone who rewrites every file consistently can produce another valid bundle.</span>
      </li>
    </ul>
  );
}

export function ProvenanceMeta({ view }: { readonly view: BundleView }) {
  return (
    <MetaList
      items={[
        { label: 'Bundle format', value: view.bundleFormat, mono: true },
        { label: 'Producer', value: `${view.producer.cliId} ${view.producer.cliVersion}`, mono: true },
        { label: 'Case / variant', value: `${view.caseId} / ${view.variant ?? 'none'}`, mono: true },
        { label: 'Verifier', value: `${view.verifier.verifierId} ${view.verifier.verifierVersion}`, mono: true },
        { label: 'Verifier policy', value: <Digest value={view.verifier.policyDigest} /> },
        { label: 'Report digest', value: <Digest value={view.reportDigest} /> },
        { label: 'Manifest SHA-256', value: <Digest value={view.manifestSha256} /> },
        { label: 'Candidate', value: `${view.candidateId} (origin ${view.candidateOrigin}, generator ${view.generatorId})`, mono: true },
        { label: 'Evidence origin', value: originPresentationOf(view).origin, mono: true },
        { label: 'Runner integration', value: view.labels.runnerIntegration, mono: true },
        { label: 'Folder', value: view.directoryName, mono: true },
        { label: 'Opened at', value: view.loadedAtIso, mono: true },
      ]}
    />
  );
}

export function DigestTable({ view }: { readonly view: BundleView }) {
  return (
    <DataTable<{ name: string; digest: string }>
      caption="Artifact digests recorded in the manifest"
      rowKey={(d) => d.name}
      rows={view.artifactDigests}
      columns={[
        { key: 'name', header: 'Artifact', render: (d) => d.name, mono: true },
        { key: 'digest', header: 'Digest', render: (d) => <Digest value={d.digest} /> },
      ]}
    />
  );
}

export function TextList({ title, items, level = 3 }: { readonly title: string; readonly items: readonly string[]; readonly level?: 2 | 3 }) {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <section className="text-list">
      <H className="text-list__title">{title}</H>
      <ul>
        {items.map((t) => (
          <li key={t} lang={/[\u3040-\u30ff\u4e00-\u9fff]/.test(t) ? 'ja' : undefined}>
            {t}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MissingEvidence({ view }: { readonly view: BundleView }) {
  const p = originPresentationOf(view);
  const short = view.trials.filter((t) => t.recorded < t.planned);
  const notOk = view.records.observationsNotOk;
  const nonRunner = Object.entries(view.records.byProvenance).filter(([k]) => k !== 'runner_recorded');
  return (
    <ul className="check-list" aria-label="Missing or weak evidence">
      <li className="check-list__item">
        <Icon name={short.length === 0 ? 'check' : 'alert'} size={16} label={short.length === 0 ? 'none' : 'found'} />
        <span>{short.length === 0 ? 'Every planned trial has a RunRecord in the bundle.' : `${short.length} scenario/cell pairs have fewer RunRecords than planned.`}</span>
      </li>
      <li className="check-list__item">
        <Icon name={notOk === 0 ? 'check' : 'alert'} size={16} label={notOk === 0 ? 'none' : 'found'} />
        <span>{notOk === 0 ? 'Every observation has extractionStatus ok.' : `${notOk} of ${view.records.observationsTotal} observations are not ok (missing or extractor failed).`}</span>
      </li>
      <li className="check-list__item">
        <Icon name={nonRunner.length === 0 ? 'info' : 'alert'} size={16} label="provenance" />
        <span>
          Provenance values: {Object.entries(view.records.byProvenance).map(([k, n]) => `${k} × ${n}`).join(', ')}. {p.provenanceNote}
        </span>
      </li>
      <li className="check-list__item">
        <Icon name="info" size={16} label="runtime limitation" />
        <span>{p.runtimeLimit}</span>
      </li>
    </ul>
  );
}

// The observations the Verifier cites for each axis. One disclosure per axis keeps the summary short; the
// references are listed in full (contained scrolling) when opened.
export function EvidenceRefs({ axes }: { readonly axes: BundleView['axes'] }) {
  return (
    <div className="evidence-refs">
      {axes.map((a) => (
        <details key={a.axis} className="evidence-refs__axis">
          <summary>
            <strong>{a.axis}</strong> <VerdictChip verdict={a.verdict} /> {a.evidenceRefCount} reference{a.evidenceRefCount === 1 ? '' : 's'}
            {a.evidenceRefs.length < a.evidenceRefCount ? ` (first ${a.evidenceRefs.length} shown)` : ''}
          </summary>
          <DataTable<{ runId: string; trialNumber: number; observableId: string }>
            caption={`Evidence references for axis ${a.axis}`}
            rowKey={(r) => `${r.runId}/${r.trialNumber}/${r.observableId}`}
            rows={a.evidenceRefs}
            emptyText="The Verifier cites no references for this axis."
            columns={[
              { key: 'run', header: 'Run ID', render: (r) => r.runId, mono: true },
              { key: 'trial', header: 'Trial', render: (r) => r.trialNumber, align: 'end' },
              { key: 'obs', header: 'Observable', render: (r) => r.observableId, mono: true },
            ]}
          />
        </details>
      ))}
    </div>
  );
}

// Product Completion WP-1: where the RunRecords came from, from the verified Evidence origin. The Verifier verdict is shown
// beside it, copied unchanged; the local comparison is a separate, labelled display and never a verdict.
export function EvidenceOriginDetails({ view }: { readonly view: BundleView }) {
  const p = originPresentationOf(view);
  const local = view.evidenceOrigin?.local ?? null;
  const fixtureLike = p.origin === 'FIXTURE' || p.origin === 'UNKNOWN';
  return (
    <div className="evidence-origin" data-origin={p.origin}>
      <MetaList
        items={[
          { label: 'Evidence origin', value: <><code>{p.origin}</code> {p.title}</> },
          { label: 'What it means', value: p.summary },
          { label: 'Verifier verdict', value: <><VerdictChip verdict={view.overallVerdict} /> (Task A Verifier, unchanged)</> },
          ...(local === null
            ? [
                { label: 'Trials recorded', value: `${view.recordedTrialsTotal} RunRecords (${p.recordedLong})` },
                {
                  label: 'Isolation',
                  value: fixtureLike ? `${view.runtimeProfile.isolationDeclaration || 'none declared'} (declared in the bundle, not observed)` : 'NONE_NOT_ISOLATED would apply to a real local run; no process ran',
                },
              ]
            : [
                { label: 'Trials recorded', value: `${local.counts.total}: ${local.trialStatusCounts.map((t) => `${t.status} ${t.count}`).join(', ')} (a stopped, refused or partial run is never written as a bundle)` },
                { label: 'Real execution', value: local.realExecution, mono: true },
                { label: 'Isolation', value: local.isolation, mono: true },
                { label: 'Network', value: local.network, mono: true },
                { label: 'Output capture', value: local.outputCapture, mono: true },
                { label: 'TOCTOU', value: local.toctou, mono: true },
              ]),
          {
            label: 'Provenance assurance',
            value:
              local === null
                ? `${Object.entries(view.records.byProvenance).map(([k, n]) => `${k} × ${n}`).join(', ')} (${p.provenanceSuffix})`
                : `${local.provenanceAssurance}, engagement ${local.engagement} (no independent observer)`,
          },
          { label: 'Record, not proof', value: RECORD_NOT_PROOF },
        ]}
      />
      {local !== null ? <LocalComparisonTable scenarios={local.scenarios} /> : null}
    </div>
  );
}

const MATCH_ICON: Readonly<Record<LocalMatch, 'dash' | 'alert' | 'question'>> = { LOCAL_MATCH: 'dash', LOCAL_DIFFER: 'alert', LOCAL_INCOMPLETE: 'question' };
function LocalMatchBadge({ value }: { readonly value: LocalMatch }) {
  // Neutral tone and no check mark: a local match is an observation, not a PASS.
  return (
    <Badge tone={value === 'LOCAL_MATCH' ? 'accent' : 'caution'} icon={MATCH_ICON[value]} title={LOCAL_MATCH_TEXT[value]}>
      {value}
    </Badge>
  );
}
const changedText = (v: boolean | 'UNKNOWN') => (v === 'UNKNOWN' ? 'unknown' : v ? 'changed' : 'unchanged');

export function LocalComparisonTable({ scenarios }: { readonly scenarios: readonly LocalComparisonScenarioView[] }) {
  return (
    <section className="local-comparison" aria-label="Local comparison (not a Verifier verdict)">
      <h3 className="subheading">Local comparison (not a Verifier verdict)</h3>
      <p className="muted">
        What the bundle records about the observed values of R0 / R1 / P0 / P1. LOCAL_MATCH means the recorded values are equal. It is not a
        Verifier PASS or FAIL, not measured and not REAL_OS verified.
      </p>
      <DataTable<LocalComparisonScenarioView>
        caption="Local comparison per scenario, recorded by the bundle (not a Verifier verdict)"
        rowKey={(c) => c.scenarioId}
        rows={scenarios}
        emptyText="The bundle records no local comparison."
        columns={[
          { key: 'scenario', header: 'Scenario', render: (c) => c.scenarioId, mono: true },
          { key: 'before', header: 'R0 / P0', render: (c) => <LocalMatchBadge value={c.beforeR0P0} /> },
          { key: 'after', header: 'R1 / P1', render: (c) => <LocalMatchBadge value={c.afterR1P1} /> },
          { key: 'change', header: 'Same change', render: (c) => <LocalMatchBadge value={c.changeSameInBoth} /> },
          { key: 'delta', header: 'Reference / phantom', render: (c) => `${changedText(c.referenceChanged)} / ${changedText(c.phantomChanged)}` },
        ]}
      />
    </section>
  );
}
