// Prepare > Sample phantom (formerly the Generate & Compare screen, HD-0023 T4; WP-5). Shows what the bundled synthetic
// case flow generated in the main process: P0 and P1 = P0 + ChangeSet bound to the Four-Cell Plan, with what was
// generated and planned for R0 / R1 / P0 / P1. It compares artefacts and the plan, never behaviour: nothing ran, every
// trial is NOT_RUN and there is no verdict. The Verifier's synthetic result of a bundle lives in Phantom Studio and
// Evidence. Generation is started from the Sample phantom tool card on the Prepare screen.
import { CASE_FLOW_CASE_IDS, type CaseFlowView, type PlanCellView, type PlanTrialView } from '../../../shared/case-flow-view.ts';
import { Badge } from '../ui/Badges.tsx';
import { DataTable, Digest, MetaList } from '../ui/Data.tsx';
import { EmptyState, ErrorState, Notice, Spinner } from '../ui/Feedback.tsx';
import { UnavailableDisclosure } from '../settings/CapabilityList.tsx';
import { Card, Panel } from '../ui/Panel.tsx';
import { CASE_FLOW_PHASE_TEXT, caseFlowCodeText } from '../../state/case-flow.ts';
import { useStore } from '../../state/store.tsx';
import { NOT_INTEGRATED } from '../../screens/unavailable.ts';

const CELL_TEXT: Readonly<Record<PlanCellView['cell'], string>> = {
  R0: 'Reference before the change',
  R1: 'Reference after the change',
  P0: 'Phantom before the change',
  P1: 'Phantom after the change (P0 + ChangeSet)',
};

function CandidateCard({ c }: { readonly c: CaseFlowView['candidates']['P0'] }) {
  return (
    <Card as="article" className="compare__candidate">
      <h3 className="compare__card-title">
        {c.cell} <span className="mono">{c.candidateId}</span>
      </h3>
      <MetaList
        items={[
          { label: 'Candidate digest', value: <Digest value={c.candidateDigest} /> },
          { label: 'Manifest digest', value: <Digest value={c.manifestDigest} /> },
          { label: 'Derivation', value: c.derivation === 'generated_from_relation' ? 'generated from the extracted relation' : 'P0 + the same ChangeSet', mono: false },
          { label: 'Pins', value: `${c.dependency.name}@${c.dependency.version}`, mono: true },
        ]}
      />
      <DataTable
        caption={`${c.cell} files`}
        columns={[
          { key: 'path', header: 'File', render: (f) => f.path, mono: true },
          { key: 'sha', header: 'SHA-256', render: (f) => <Digest value={f.sha256} /> },
          { key: 'bytes', header: 'Bytes', render: (f) => String(f.bytes), align: 'end' },
        ]}
        rows={c.files}
        rowKey={(f) => f.path}
      />
    </Card>
  );
}

// P1 = P0 + ChangeSet, as shown by the files themselves: every file but package.json has the same SHA-256 in both.
function derivationRows(v: CaseFlowView) {
  const p1 = new Map(v.candidates.P1.files.map((f) => [f.path, f.sha256] as const));
  return v.candidates.P0.files.map((f) => ({ path: f.path, p0: f.sha256, p1: p1.get(f.path) ?? '', same: p1.get(f.path) === f.sha256 }));
}

// WP-5 Phase 4: the facts first, copied from the view (nothing is computed into a result): status, P0 / P1, the
// derivation, trials planned and executed, and the verdict that does not exist. Everything else stays, unchanged, in
// Technical details below.
function SampleSummary({ v }: { readonly v: CaseFlowView }) {
  const rows = derivationRows(v);
  const same = rows.filter((r) => r.same).length;
  const differing = rows.filter((r) => !r.same).map((r) => r.path);
  const executed = v.plan.trials.filter((t) => (t.executionStatus as string) !== 'NOT_RUN').length;
  return (
    <section className="sample-summary" aria-label="Sample phantom summary">
      <dl className="sample-summary__facts">
        <div className="sample-summary__fact">
          <dt>Status</dt>
          <dd>
            <Badge tone="caution" icon="dash">
              GENERATED · NOT RUN
            </Badge>
          </dd>
        </div>
        <div className="sample-summary__fact">
          <dt>P0</dt>
          <dd className="mono">
            {v.candidates.P0.candidateId} · {v.candidates.P0.dependency.name}@{v.candidates.P0.dependency.version}
          </dd>
        </div>
        <div className="sample-summary__fact">
          <dt>P1</dt>
          <dd className="mono">
            {v.candidates.P1.candidateId} · {v.candidates.P1.dependency.name}@{v.candidates.P1.dependency.version}
          </dd>
        </div>
        <div className="sample-summary__fact">
          <dt>P1 = P0 + ChangeSet</dt>
          <dd>
            {same} of {rows.length} files identical{differing.length > 0 ? `; differs: ${differing.join(', ')}` : ''}
          </dd>
        </div>
        <div className="sample-summary__fact">
          <dt>Trials</dt>
          <dd>
            {v.plan.totals.trials} planned · {executed} executed
          </dd>
        </div>
        <div className="sample-summary__fact">
          <dt>Verdict</dt>
          <dd>no verdict</dd>
        </div>
      </dl>
    </section>
  );
}

function GeneratedView({ v }: { readonly v: CaseFlowView }) {
  const cellOf = (cell: PlanCellView['cell']) => v.plan.cells.find((c) => c.cell === cell)!;
  return (
    <>
      <Notice tone="caution" title="NOT RUN · no verdict">
        A plan only: no Candidate, reference application, VM or guest ran. It compares what was generated, not behaviour.
      </Notice>
      <SampleSummary v={v} />
      <details className="sample-details">
        <summary className="sample-details__summary">Technical details: digests, files, ChangeSet, relation and the {v.plan.totals.trials} planned trials</summary>
      <div className="compare__grid">
        <Panel title="Phantom: P0 and P1" icon="bat" id="compare-phantom">
          <div className="compare__candidates">
            <CandidateCard c={v.candidates.P0} />
            <CandidateCard c={v.candidates.P1} />
          </div>
        </Panel>
        <Panel title="Compare before / after" icon="flask" id="compare-cells">
          <DataTable
            caption="R0, R1, P0 and P1 of the Four-Cell Plan"
            columns={[
              { key: 'cell', header: 'Cell', render: (c: PlanCellView) => c.cell, mono: true },
              { key: 'what', header: 'What it is', render: (c: PlanCellView) => CELL_TEXT[c.cell], wrap: true },
              { key: 'dep', header: 'Dependency', render: (c: PlanCellView) => c.dependency, mono: true },
              { key: 'bundle', header: 'Bundle digest', render: (c: PlanCellView) => <Digest value={c.bundleDigest} /> },
              { key: 'candidate', header: 'Candidate digest', render: (c: PlanCellView) => (c.candidateDigest === undefined ? 'reference (no Candidate)' : <Digest value={c.candidateDigest} />) },
              { key: 'status', header: 'Status', render: (c: PlanCellView) => c.status, mono: true },
            ]}
            rows={v.plan.cells}
            rowKey={(c) => c.cell}
          />
          <h3 className="compare__subtitle">ChangeSet</h3>
          <MetaList
            items={[
              { label: 'ChangeSet digest', value: <Digest value={v.intake.changeSetDigest} /> },
              { label: 'Before (R0, P0)', value: `${v.intake.before.name}@${v.intake.before.version}`, mono: true },
              { label: 'Before artifact', value: <Digest value={v.intake.before.artifactDigest} /> },
              { label: 'After (R1, P1)', value: `${v.intake.after.name}@${v.intake.after.version}`, mono: true },
              { label: 'After artifact', value: <Digest value={v.intake.after.artifactDigest} /> },
            ]}
          />
          <h3 className="compare__subtitle">P1 = P0 + ChangeSet</h3>
          <DataTable
            caption="P0 and P1 files side by side"
            columns={[
              { key: 'path', header: 'File', render: (r: ReturnType<typeof derivationRows>[number]) => r.path, mono: true },
              { key: 'p0', header: 'P0 SHA-256', render: (r: ReturnType<typeof derivationRows>[number]) => <Digest value={r.p0} /> },
              { key: 'p1', header: 'P1 SHA-256', render: (r: ReturnType<typeof derivationRows>[number]) => <Digest value={r.p1} /> },
              { key: 'same', header: 'Same bytes', render: (r: ReturnType<typeof derivationRows>[number]) => (r.same ? 'yes' : r.path === 'package.json' ? 'no: pins the after version' : 'no') },
            ]}
            rows={derivationRows(v)}
            rowKey={(r) => r.path}
          />
          <p className="compare__note">
            P0 dependency {cellOf('P0').dependency}; P1 dependency {cellOf('P1').dependency}. P1 was derived from P0 by the ChangeSet, not generated on its own.
          </p>
        </Panel>
        <Panel title="Case and relation" icon="evidence" id="compare-case">
          <MetaList
            items={[
              { label: 'Case', value: v.caseId, mono: true },
              { label: 'Case digest', value: <Digest value={v.intake.caseDigest} /> },
              { label: 'Profile', value: v.intake.profile, mono: true },
              { label: 'Source', value: `${v.intake.sourceKind}, licence ${v.intake.license} (${v.intake.licenseAssurance})` },
              { label: 'Repro Contract', value: <Digest value={v.intake.reproContractDigest} /> },
              { label: 'Reference app snapshot', value: <Digest value={v.intake.referenceAppSnapshotDigest} /> },
              { label: 'Relation', value: `${v.engine.caseShape}: ${v.engine.driverExport} drives ${v.engine.factoryExport}() .${v.engine.feedMethod}() .${v.engine.totalMethod}()`, mono: true },
              { label: 'Relation digest', value: <Digest value={v.engine.relationDigest} /> },
              { label: 'Engine', value: `${v.engine.engineId} ${v.engine.engineVersion}`, mono: true },
              { label: 'Engine code digest', value: <Digest value={v.engine.codeDigest} /> },
              { label: 'Static policy', value: <Digest value={`sha256:${v.engine.staticPolicySha256}`} /> },
            ]}
          />
          <DataTable
            caption="Scenarios"
            columns={[
              { key: 'id', header: 'Scenario', render: (s: CaseFlowView['intake']['scenarios'][number]) => s.scenarioId, mono: true },
              { key: 'digest', header: 'Input digest', render: (s: CaseFlowView['intake']['scenarios'][number]) => <Digest value={s.inputDigest} /> },
            ]}
            rows={v.intake.scenarios}
            rowKey={(s) => s.scenarioId}
          />
        </Panel>
        <Panel title="Four-Cell Plan" icon="target" id="compare-plan">
          <MetaList
            items={[
              { label: 'Plan status', value: v.plan.status, mono: true },
              { label: 'Execution status', value: v.executionStatus, mono: true },
              { label: 'Verdict', value: 'none (nothing ran; no RunRecord exists)' },
              { label: 'Plan digest', value: <Digest value={v.plan.planDigest} /> },
              { label: 'Draft plan digest', value: <Digest value={v.plan.draftPlanDigest} /> },
              { label: 'Run id', value: v.plan.runId, mono: true },
              { label: 'Trials', value: `${v.plan.totals.trials} (R0 ${v.plan.totals.trialsByCell.R0}, R1 ${v.plan.totals.trialsByCell.R1}, P0 ${v.plan.totals.trialsByCell.P0}, P1 ${v.plan.totals.trialsByCell.P1})` },
              { label: 'VMs planned', value: `${v.plan.totals.vms}, one fresh VM per trial (none created)` },
            ]}
          />
          <DataTable
            caption="Planned trials"
            columns={[
              { key: 'trial', header: 'Trial', render: (t: PlanTrialView) => t.trialId, mono: true },
              { key: 'cell', header: 'Cell', render: (t: PlanTrialView) => t.cell, mono: true },
              { key: 'scenario', header: 'Scenario', render: (t: PlanTrialView) => t.scenarioId, mono: true },
              { key: 'n', header: '#', render: (t: PlanTrialView) => String(t.trialNumber), align: 'end' },
              { key: 'vm', header: 'VM name', render: (t: PlanTrialView) => t.vmName, mono: true },
              { key: 'status', header: 'Execution', render: (t: PlanTrialView) => <Badge tone="neutral" icon="dash">{t.executionStatus.replace('_', ' ')}</Badge> },
            ]}
            rows={v.plan.trials}
            rowKey={(t) => t.trialId}
          />
        </Panel>
      </div>
      </details>
    </>
  );
}

export function SamplePhantom() {
  const { state } = useStore();
  const flow = state.caseFlow;
  const phase = CASE_FLOW_PHASE_TEXT[flow.phase];

  return (
    <div className="sample-phantom">
      <div className="compare__actions" role="group" aria-label="Sample phantom actions">
        <p className="compare__case">
          Bundled case: <span className="mono">{CASE_FLOW_CASE_IDS[0]}</span>. A plan, not a result: nothing runs.
        </p>
        <UnavailableDisclosure label="Runner operations unavailable in this build" items={[{ label: 'Run the four cells', reason: NOT_INTEGRATED.rerunTrials }]} />
      </div>
      <div className="compare__status" role="status" aria-live="polite">
        <Badge tone={phase.tone} icon={flow.phase === 'GENERATED' ? 'dash' : flow.phase === 'REJECTED' || flow.phase === 'ERROR' ? 'alert' : 'info'}>
          {phase.label}
        </Badge>
        <span>{phase.text}</span>
      </div>
      {flow.phase === 'GENERATING' ? <Spinner label="Generating P0 and P1 and binding them to the Four-Cell Plan…" /> : null}
      {flow.phase === 'NOT_STARTED' ? (
        <EmptyState icon="bat" title="Nothing to compare yet" level={2}>
          Generate the phantom with the Sample phantom tool above. Studio then shows P0, P1 = P0 + ChangeSet, the four cells and every planned trial here.
        </EmptyState>
      ) : null}
      {flow.phase === 'REJECTED' ? (
        <ErrorState title={`The case was refused at ${flow.stage}`} level={2}>
          <ul className="plain-list">
            {flow.errors.map((e) => (
              <li key={`${e.code}${e.at}${e.rule ?? ''}`}>
                <code>{e.code}</code>
                {e.at === '' ? null : <> at <code>{e.at}</code></>}
                {e.rule === undefined ? null : <> ({e.rule})</>}
              </li>
            ))}
          </ul>
        </ErrorState>
      ) : null}
      {flow.phase === 'ERROR' ? (
        <ErrorState title={flow.unavailable ? 'Generation is not available here' : 'Generation did not complete'} code={flow.code} level={2}>
          {caseFlowCodeText(flow.code)}
        </ErrorState>
      ) : null}
      {flow.phase === 'GENERATED' ? <GeneratedView v={flow.view} /> : null}
    </div>
  );
}
