// Evidence: everything the bundle and the Verifier's report say, organised for review. Since WP-5 it also holds the
// share readiness (formerly Share Review) and the list of checks made when a bundle is opened (formerly Import / Re-run).
import { reasonText, rejectionText } from '../../shared/reasons.ts';
import { displayStatusOf, errorText, presentationOf } from '../../shared/status.ts';
import { Badge, StatusBadge, VerdictChip } from '../components/ui/Badges.tsx';
import { Button } from '../components/ui/Button.tsx';
import { DataTable, MetaList } from '../components/ui/Data.tsx';
import { EmptyState, ErrorState, Spinner } from '../components/ui/Feedback.tsx';
import { Panel } from '../components/ui/Panel.tsx';
import { UnavailableDisclosure } from '../components/settings/CapabilityList.tsx';
import { Tabs } from '../components/ui/Tabs.tsx';
import {
  BundleFiles,
  ComparisonTable,
  DigestTable,
  EvidenceOriginDetails,
  EvidenceRefs,
  IntegrityList,
  LocalComparisonTable,
  MissingEvidence,
  ProvenanceMeta,
  RunRecordOverview,
  RunRecordTable,
  TextList,
  TrialMatrix,
} from '../components/evidence/EvidenceViews.tsx';
import { originPresentationOf, type AxisView } from '../../shared/bundle-view.ts';
import { useActions } from '../state/actions.ts';
import { EVIDENCE_TABS, useStore, type EvidenceTab } from '../state/store.tsx';
import { ShareReadiness } from '../components/evidence/ShareReadiness.tsx';
import { ScreenHeader } from './ScreenHeader.tsx';
import { DISABLED, NOT_AUTHORIZED, NOT_INTEGRATED } from './unavailable.ts';

// What the reader and the Verifier check when a bundle is opened (shown in Integrity and on the Prepare screen).
export const IMPORT_CHECKS: readonly string[] = [
  'Exactly three files: manifest.json, verification-input.json, verification-report.json. No symbolic links, at most 8 MiB each.',
  'Bundle format, SYNTHETIC / NOT REAL_OS VERIFIED labels, synthetic-only RunRecords.',
  'SHA-256 of every file and the digest of every artifact; every Task A schema validator.',
  'The Verifier regenerates the report; it must equal the stored one.',
];

// Operations this build cannot perform here (WP-5): the re-runs of the former Import / Re-run screen and the export, each
// with its unchanged reason, in one disclosure next to Re-verify from disk (the only re-run this build performs). Shown
// with and without an open bundle.
const EVIDENCE_UNAVAILABLE = [
  { label: 'Re-run R0 / R1 / P0 / P1 trials', reason: NOT_INTEGRATED.rerunTrials },
  { label: 'Re-run on a real OS', reason: NOT_AUTHORIZED.realOs },
  { label: 'Measured verification', reason: DISABLED.measured },
  { label: 'Export evidence', reason: NOT_AUTHORIZED.export },
] as const;

const isEvidenceTab = (id: string): id is EvidenceTab => (EVIDENCE_TABS as readonly string[]).includes(id);

export function EvidenceScreen() {
  const { state, dispatch, api } = useStore();
  const actions = useActions();
  const tab = state.evidenceTab;
  const setTab = (id: string) => {
    if (isEvidenceTab(id)) dispatch({ type: 'evidenceTab', tab: id });
  };
  const session = state.session;
  const current = session.phase === 'loading' ? session.previous : session;
  const status = displayStatusOf(session);
  const origin = current.phase === 'loaded' ? originPresentationOf(current.view) : undefined;

  return (
    <div className="screen screen--evidence">
      <ScreenHeader title="Evidence" subtitle="Bundle contents, integrity, planned versus recorded trials, the Verifier's reasons and the share readiness.">
        {current.phase === 'loaded' ? null : <StatusBadge status={status} />}
        <Badge tone="neutral" icon="lock">
          Sharing NOT AUTHORIZED
        </Badge>
      </ScreenHeader>
      {session.phase === 'loading' ? <Spinner label="Verifier is re-checking the bundle…" /> : null}
      {current.phase === 'loaded' ? (
        <>
          <div className="evidence-status" role="group" aria-label="Verifier status of this bundle">
            <StatusBadge status={status} size="lg" />
            <div className="evidence-status__text">
              <p className="evidence-status__summary">{presentationOf(status).summary}</p>
              <p className="evidence-status__meta">
                <code>{current.view.directoryName}</code> · {current.view.plannedTrialsTotal} planned · {current.view.recordedTrialsTotal} recorded ({origin?.recordedNote}) · {origin?.runShort}
              </p>
            </div>
            {/* The bundle's own labels as one line of text (as in the Verification panel); the pills are in the page header (WP-5 round 4). */}
            <p className="evidence-status__labels">{`${current.view.labels.synthetic} · ${current.view.labels.realOs}`}</p>
            <div className="evidence-status__actions">
              <Button icon="refresh" onClick={() => void actions.reverify()} disabledReason={api === null ? 'Backend unavailable.' : undefined} reasonMode="compact">
                Re-verify from disk
              </Button>
              <UnavailableDisclosure label="Operations unavailable in this build" items={EVIDENCE_UNAVAILABLE} />
            </div>
          </div>
          <Tabs
            label="Evidence sections"
            active={tab}
            onChange={setTab}
            items={[
              {
                id: 'summary',
                label: 'Summary',
                content: (
                  <div className="evidence-grid">
                    <Panel title="Verifier result" icon="shield" headingLevel={2} framed={false}>
                      <RunRecordOverview view={current.view} />
                    </Panel>
                    <Panel title="Evidence origin" icon="flask" headingLevel={2} framed={false}>
                      <EvidenceOriginDetails view={current.view} />
                    </Panel>
                    <Panel title="Axes and reasons" icon="scroll" headingLevel={2} framed={false}>
                      <DataTable<AxisView>
                        caption="Axis verdicts reported by the Verifier"
                        rowKey={(a) => a.axis}
                        rows={current.view.axes}
                        columns={[
                          { key: 'axis', header: 'Axis', render: (a) => a.axis, mono: true },
                          { key: 'verdict', header: 'Verdict', render: (a) => <VerdictChip verdict={a.verdict} /> },
                          { key: 'reason', header: 'Reason', wrap: true, render: (a) => (a.reasonCode ? <><code>{a.reasonCode}</code>{a.detail ? <> (<code>{a.detail}</code>)</> : null}<br />{reasonText(a.reasonCode)}</> : '—') },
                          { key: 'stage', header: 'Stage', render: (a) => a.stage ?? '—', mono: true },
                          { key: 'refs', header: 'Evidence refs', render: (a) => a.evidenceRefCount, align: 'end' },
                        ]}
                      />
                    </Panel>
                    <Panel title="Missing evidence and runtime limits" icon="alert" headingLevel={2} framed={false}>
                      <MissingEvidence view={current.view} />
                    </Panel>
                    <Panel title="Evidence references" icon="evidence" headingLevel={2} framed={false}>
                      <EvidenceRefs axes={current.view.axes} />
                    </Panel>
                  </div>
                ),
              },
              {
                id: 'trials',
                label: 'Trials',
                content: (
                  <div className="evidence-stack">
                    <p className="muted">{origin?.trialsNote}</p>
                    <TrialMatrix trials={current.view.trials} caption={origin?.matrixCaption} />
                    <h2 className="subheading">Comparisons</h2>
                    <ComparisonTable comparisons={current.view.comparisons} />
                    {current.view.evidenceOrigin?.local ? <LocalComparisonTable scenarios={current.view.evidenceOrigin.local.scenarios} /> : null}
                    <h2 className="subheading">Trace</h2>
                    <p className="muted">No trace exists. {origin?.traceText}</p>
                  </div>
                ),
              },
              { id: 'records', label: 'RunRecords', content: <RunRecordTable rows={current.view.runRecords} view={current.view} /> },
              {
                id: 'integrity',
                label: 'Integrity',
                content: (
                  <div className="evidence-grid">
                    <Panel title="Files" icon="file" headingLevel={2} framed={false}>
                      <BundleFiles view={current.view} />
                    </Panel>
                    <Panel title="Checks performed on load" icon="check" headingLevel={2} framed={false}>
                      <IntegrityList view={current.view} />
                      <h3 className="subheading">What is checked when a bundle is opened</h3>
                      <ul className="plain-list">
                        {IMPORT_CHECKS.map((c) => (
                          <li key={c}>{c}</li>
                        ))}
                      </ul>
                    </Panel>
                    <Panel title="Artifact digests" icon="lock" headingLevel={2} framed={false}>
                      <DigestTable view={current.view} />
                    </Panel>
                  </div>
                ),
              },
              {
                id: 'metadata',
                label: 'Metadata',
                content: (
                  <div className="evidence-grid">
                    <Panel title="Provenance" icon="scroll" headingLevel={2} framed={false}>
                      <ProvenanceMeta view={current.view} />
                    </Panel>
                    <Panel title="Contract and change" icon="target" headingLevel={2} framed={false}>
                      <MetaList
                        items={[
                          { label: 'Contract', value: `${current.view.contract.contractId} ${current.view.contract.contractVersion}`, mono: true },
                          { label: 'Entry', value: current.view.contract.entry, mono: true },
                          { label: 'Required axes', value: current.view.contract.requiredAxes.join(', '), mono: true },
                          { label: 'Observables', value: current.view.contract.observables.map((o) => `${o.observableId} (${o.observableType}, ${o.relation}${o.required ? ', required' : ''})`).join('; '), mono: true },
                          { label: 'ChangeSet', value: `${current.view.changeSet.changeSetId}: ${current.view.changeSet.targetDependency} ${current.view.changeSet.beforeVersion} → ${current.view.changeSet.afterVersion}`, mono: true },
                          { label: 'Derivation', value: current.view.changeSet.derivationRule, mono: true },
                          { label: 'Runtime profile', value: `${current.view.runtimeProfile.profileId} (support status in fixture: ${current.view.runtimeProfile.supportStatus}; measured PASS ${current.view.runtimeProfile.measuredPassEnabled ? 'enabled' : 'disabled'})`, mono: true },
                        ]}
                      />
                    </Panel>
                  </div>
                ),
              },
              {
                id: 'limits',
                label: 'Limitations',
                content: (
                  <div className="evidence-stack">
                    <TextList level={2} title={`Known limitations (${origin?.origin ?? 'UNKNOWN'})`} items={current.view.notices} />
                    <TextList level={2} title="Not verified (Verifier report)" items={current.view.unverifiedScope} />
                    <TextList level={2} title="Limitations (Verifier report)" items={current.view.limitations} />
                  </div>
                ),
              },
              { id: 'share', label: 'Share readiness', content: <ShareReadiness view={current.view} /> },
            ]}
          />
        </>
      ) : current.phase === 'rejected' && status === 'ERROR' ? (
        <ErrorState level={2} title="This bundle could not be read" code={current.code}>
          <p>{errorText(current.code)} No verdict is shown. Open the bundle again. Folder: {current.directoryName}</p>
        </ErrorState>
      ) : current.phase === 'rejected' ? (
        <ErrorState
          level={2}
          title="This bundle was refused"
          code={current.code}
          actions={
            <Button icon="folder" onClick={() => void actions.openBundle()}>
              Open another bundle
            </Button>
          }
        >
          <p>{rejectionText(current.code)}</p>
          <p>No verdict exists for a refused bundle. Folder: {current.directoryName}</p>
          {current.issues.length > 0 ? (
            <ul className="issue-list">
              {current.issues.map((i) => (
                <li key={i}>
                  <code>{i}</code>
                </li>
              ))}
            </ul>
          ) : null}
        </ErrorState>
      ) : current.phase === 'error' ? (
        <ErrorState level={2} title="Evidence unavailable" code={current.code}>
          <p>{errorText(current.code)}</p>
        </ErrorState>
      ) : (
        <EmptyState
          level={2}
          icon="evidence"
          title="No bundle is open"
          actions={
            <>
              <Button variant="primary" icon="folder" onClick={() => void actions.openBundle()} disabledReason={api === null ? 'Backend unavailable.' : undefined}>
                Open synthetic bundle
              </Button>
              <UnavailableDisclosure label="Operations unavailable in this build" items={EVIDENCE_UNAVAILABLE} />
            </>
          }
        >
          <p>Status: NOT RUN. Open a synthetic Evidence Bundle to see its files, integrity checks, the Verifier's result and what sharing would require.</p>
        </EmptyState>
      )}
    </div>
  );
}
