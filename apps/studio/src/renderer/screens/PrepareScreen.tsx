// Prepare (WP-5): the start screen. Three separate tools, each with its input, process, output and limits stated: a
// conditions draft, the sample phantom of the bundled case, and verification of a synthetic bundle. In this build they
// do not feed each other, so they are shown side by side without numbers, arrows or "next" steps (WP-5 HD-2).
// Replaces Home, Target & Conditions, Generate & Compare and the import part of Import / Re-run.
import type { ReactNode } from 'react';
import { useStore, type PrepareTab } from '../state/store.tsx';
import { useActions } from '../state/actions.ts';
import { Badge } from '../components/ui/Badges.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Notice } from '../components/ui/Feedback.tsx';
import { Icon, type IconName } from '../components/ui/Icon.tsx';
import { Tabs } from '../components/ui/Tabs.tsx';
import { ConditionsDraft } from '../components/prepare/ConditionsDraft.tsx';
import { SamplePhantom } from '../components/prepare/SamplePhantom.tsx';
import { CASE_FLOW_PHASE_TEXT } from '../state/case-flow.ts';
import { IMPORT_CHECKS } from './EvidenceScreen.tsx';
import { ScreenHeader } from './ScreenHeader.tsx';

// Shell examples write bundles into a fresh directory outside the repository (the WP-3 safe demo path), never into
// ./candy-bundle or any other path in the working tree. The CLI refuses an existing --out path; it never overwrites.
export const CLI_EXAMPLES: readonly string[] = [
  'DEMO="$(mktemp -d "${TMPDIR:-/tmp}/phantom-demo.XXXXXX")" && mkdir -m 700 "$DEMO/bundles"',
  'node packages/synthetic-cli/src/bin.ts run --case candy-counter --out "$DEMO/bundles/baseline"',
  'node packages/synthetic-cli/src/bin.ts run --case candy-counter --variant mocked-phantom --out "$DEMO/bundles/mocked-phantom"',
  'node packages/synthetic-cli/src/bin.ts list',
];

export const INDEPENDENCE_NOTE =
  'These three tools are separate: a draft is not used by the sample phantom or by verification, the sample phantom is never verified, and a bundle comes from neither.';

interface ToolFacts {
  readonly input: string;
  readonly process: string;
  readonly output: string;
  readonly limits: string;
}

// WP-5 Phase 4: one short sentence per item; the details are in the tabs below and on the Evidence screen.
const TOOLS: Readonly<Record<'draft' | 'sample' | 'verify', ToolFacts>> = {
  draft: {
    input: 'Purpose, dependency and versions, scenarios, observables.',
    process: 'Checked in this window only.',
    output: 'A JSON file you save: an unverified draft.',
    limits: 'Not a ReproContract. Not used by the sample phantom or the Verifier.',
  },
  sample: {
    input: 'The bundled case candy-counter only. Not the draft.',
    process: 'Makes P0, then P1 = P0 + the same ChangeSet, and plans the four cells.',
    output: 'A plan: GENERATED · NOT RUN, no verdict.',
    limits: 'Nothing runs or is verified. Not in a packaged app.',
  },
  verify: {
    input: 'A synthetic bundle folder made with the CLI.',
    process: 'The reader checks the digests; the Verifier re-creates the report.',
    output: 'PASS, FAIL or UNVERIFIED in Phantom Studio, or REJECTED with the reader code.',
    limits: 'Synthetic only: not a real-environment result.',
  },
};

function Facts({ facts }: { readonly facts: ToolFacts }) {
  return (
    <dl className="tool-facts">
      <div className="tool-facts__row">
        <dt>Input</dt>
        <dd>{facts.input}</dd>
      </div>
      <div className="tool-facts__row">
        <dt>Process</dt>
        <dd>{facts.process}</dd>
      </div>
      <div className="tool-facts__row">
        <dt>Output</dt>
        <dd>{facts.output}</dd>
      </div>
      <div className="tool-facts__row">
        <dt>Limits</dt>
        <dd>{facts.limits}</dd>
      </div>
    </dl>
  );
}

// The main action sits right under the title (WP-5 Phase 4), then the four facts, then any help.
function ToolCard({ id, title, icon, facts, status, children, more }: { readonly id: string; readonly title: string; readonly icon: IconName; readonly facts: ToolFacts; readonly status?: ReactNode; readonly children: ReactNode; readonly more?: ReactNode }) {
  return (
    <li className="tool-card card">
      <h2 className="tool-card__title" id={`${id}-title`}>
        <Icon name={icon} /> {title}
      </h2>
      {status ? <div className="tool-card__status">{status}</div> : null}
      <div className="tool-card__actions">{children}</div>
      <Facts facts={facts} />
      {more ? <div className="tool-card__more-group">{more}</div> : null}
    </li>
  );
}

export function PrepareScreen() {
  const { state, dispatch, api } = useStore();
  const actions = useActions();
  const flow = state.caseFlow;
  const generator = state.appInfo?.capabilities.find((c) => c.id === 'candidate_generator');
  const backendMissing = api === null ? 'Backend unavailable in this window.' : undefined;
  const generateBlocked = backendMissing ?? (generator !== undefined && generator.state !== 'AVAILABLE' ? generator.reason : undefined);
  const showTab = (tab: PrepareTab) => dispatch({ type: 'prepareTab', tab });
  // An unsaved draft is never thrown away: only its purpose changes. Otherwise a fresh draft starts.
  const startDraft = (entry: 'bug_reproduction' | 'change_comparison') => {
    if (state.draft.dirty) dispatch({ type: 'draftEdit', draft: { ...state.draft.value, entry } });
    else dispatch({ type: 'draftReset', entry });
    showTab('draft');
  };
  const openBundle = async () => {
    const outcome = await actions.openBundle();
    // The result (a verdict, or a refusal with its code) is shown in Phantom Studio; a cancelled dialog stays here.
    if (outcome === 'loaded' || outcome === 'rejected' || outcome === 'error') dispatch({ type: 'navigate', route: 'studio' });
  };

  return (
    <div className="screen screen--prepare">
      <ScreenHeader title="Prepare" subtitle="Write conditions, look at the sample phantom's plan, or verify a synthetic bundle. Nothing here runs an application." display />
      {api === null ? (
        <Notice tone="negative" title="Backend unavailable">
          This window has no connection to the Phantom Studio main process. Nothing can be opened, generated or saved here.
        </Notice>
      ) : null}
      <Notice tone="info" title="Three separate tools">
        {INDEPENDENCE_NOTE}
      </Notice>
      <ul className="prepare-tools" aria-label="Prepare tools">
        <ToolCard id="tool-draft" title="Conditions draft" icon="scroll" facts={TOOLS.draft} status={<Badge tone="caution" icon="alert">Unverified draft</Badge>}>
          <Button variant="primary" onClick={() => startDraft('bug_reproduction')}>
            Start a bug reproduction draft
          </Button>
          <Button onClick={() => startDraft('change_comparison')}>Start a comparison draft</Button>
        </ToolCard>
        <ToolCard
          id="tool-sample"
          title="Sample phantom (candy-counter)"
          icon="bat"
          facts={TOOLS.sample}
          status={<Badge tone={CASE_FLOW_PHASE_TEXT[flow.phase].tone}>{CASE_FLOW_PHASE_TEXT[flow.phase].label}</Badge>}
        >
          <Button
            variant="primary"
            icon="bat"
            onClick={() => {
              showTab('sample');
              void actions.generateCaseFlow();
            }}
            busy={flow.phase === 'GENERATING'}
            disabledReason={generateBlocked}
          >
            Generate phantom
          </Button>
        </ToolCard>
        <ToolCard
          id="tool-verify"
          title="Verify a synthetic bundle"
          icon="shield"
          facts={TOOLS.verify}
          more={
            <>
          <details className="tool-card__more">
            <summary>How to make a sample bundle</summary>
            <p className="muted">In a terminal, from the repository root. The bundles go to a new temporary folder outside the repository.</p>
            <pre className="code-block" tabIndex={0} aria-label="Synthetic CLI commands">
              {CLI_EXAMPLES.join('\n')}
            </pre>
          </details>
          <details className="tool-card__more">
            <summary>What is checked when a bundle is opened</summary>
            <ul className="plain-list">
              {IMPORT_CHECKS.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </details>
            </>
          }
        >
          <Button variant="primary" icon="folder" onClick={() => void openBundle()} busy={state.session.phase === 'loading'} disabledReason={backendMissing}>
            Open synthetic bundle
          </Button>
        </ToolCard>
      </ul>
      <Tabs
        label="Prepare sections"
        active={state.prepareTab}
        onChange={(id) => showTab(id === 'sample' ? 'sample' : 'draft')}
        items={[
          { id: 'draft', label: 'Conditions draft', content: <ConditionsDraft /> },
          { id: 'sample', label: 'Sample phantom', content: <SamplePhantom /> },
        ]}
      />
    </div>
  );
}
