// Prepare > Conditions draft (formerly the Target & Conditions screen, WP-5): an editable draft of what to reproduce or
// compare. Kept in memory only; written only by the explicit "Save draft as JSON…" action through a native save dialog
// in the main process. A draft is always DRAFT_UNVERIFIED: it is not a ReproContract, it is not approved, nothing can run
// from it, and in this build neither the sample phantom nor the Verifier reads it.
import { useEffect, useMemo, useState } from 'react';
import {
  MAX_OBSERVABLES,
  MAX_READ_SCOPE,
  MAX_SCENARIOS,
  MAX_TRIALS,
  MIN_TRIALS,
  OBSERVABLE_TYPES,
  allowedRelations,
  validateDraft,
  type DraftIssue,
  type DraftObservable,
  type DraftScenario,
  type EntryKind,
  type ObservableType,
  type TargetDraft,
  type UsageKind,
} from '../../../shared/draft.ts';
import { Badge } from '../ui/Badges.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Feedback.tsx';
import { NumberField, RadioGroup, SelectField, TextArea, TextField, Toggle } from '../ui/Form.tsx';
import { ConfirmDialog } from '../ui/Modal.tsx';
import { Panel } from '../ui/Panel.tsx';
import { useActions } from '../../state/actions.ts';
import { useStore } from '../../state/store.tsx';

function issueMap(issues: readonly DraftIssue[]): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const i of issues) if (!map.has(i.path)) map.set(i.path, i.message);
  return map;
}

function nextId(prefix: string, taken: readonly string[]): string {
  for (let n = taken.length + 1; ; n++) if (!taken.includes(`${prefix}-${n}`)) return `${prefix}-${n}`;
}

export function ConditionsDraft() {
  const { state, dispatch, api } = useStore();
  const actions = useActions();
  const draft = state.draft.value;
  const [showErrors, setShowErrors] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [scopeInput, setScopeInput] = useState('');
  const [attempt, setAttempt] = useState(0);
  const validation = useMemo(() => validateDraft(draft), [draft]);
  const issues = validation.ok ? [] : validation.issues;
  const errors = issueMap(issues);
  const err = (path: string) => (showErrors ? errors.get(path) : undefined);
  const edit = (next: TargetDraft) => dispatch({ type: 'draftEdit', draft: next });

  const setScenario = (i: number, patch: Partial<DraftScenario>) => edit({ ...draft, scenarios: draft.scenarios.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const setObservable = (i: number, patch: Partial<DraftObservable>) =>
    edit({
      ...draft,
      observables: draft.observables.map((o, j) => {
        if (j !== i) return o;
        const merged = { ...o, ...patch };
        // Keep the relation valid for the chosen type.
        return allowedRelations(merged.observableType).includes(merged.relation) ? merged : { ...merged, relation: allowedRelations(merged.observableType)[0]! };
      }),
    });

  // After a failed save attempt, move focus to the error summary so the problems are announced.
  useEffect(() => {
    if (attempt > 0) document.getElementById('draft-error-summary')?.focus();
  }, [attempt]);

  const save = () => {
    setShowErrors(true);
    if (!validation.ok) {
      setAttempt((n) => n + 1);
      return;
    }
    void actions.saveDraft(draft);
  };

  return (
    <div className="conditions-draft">
      <div className="conditions-draft__status" role="group" aria-label="Draft status">
        <Badge tone="caution" icon="alert">
          DRAFT_UNVERIFIED
        </Badge>
        {state.draft.dirty ? <Badge tone="primary">Unsaved changes</Badge> : state.draft.savedAs ? <Badge tone="positive" icon="check">Saved as {state.draft.savedAs}</Badge> : null}
        {state.draft.importedFrom ? <span className="muted">Last imported: {state.draft.importedFrom}</span> : null}
      </div>
      <Notice tone="info" title="A draft is not a contract">
        Say what to reproduce or compare, in plain words; nothing is detected or guessed for you. This draft is not a ReproContract, is not approved and cannot be
        run. In this build neither the sample phantom nor the Verifier reads it. It stays in this window until you save it with the button below. Studio never
        saves it automatically.
      </Notice>
      {state.draft.dirty ? <Notice tone="caution">The draft in this window has unsaved changes. Importing a draft replaces it.</Notice> : null}
      {showErrors && issues.length > 0 ? (
        <div className="error-summary" id="draft-error-summary" tabIndex={-1} role="alert">
          <p className="error-summary__title">{issues.length === 1 ? '1 problem to fix before saving' : `${issues.length} problems to fix before saving`}</p>
          <ul>
            {issues.slice(0, 12).map((i) => (
              <li key={`${i.path}:${i.message}`}>
                <code>{i.path.replace(/^\$\.?/, '') || 'draft'}</code>: {i.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <form
        className="target-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Panel title="Purpose" icon="target" headingLevel={2}>
          <RadioGroup<EntryKind>
            label="What do you want to do?"
            name="entry"
            value={draft.entry}
            onChange={(entry) => edit({ ...draft, entry })}
            options={[
              { value: 'bug_reproduction', label: 'Reproduce a bug', description: 'Keep a known failure and its fix visible in the phantom.' },
              { value: 'change_comparison', label: 'Compare before / after', description: 'Check that a dependency update keeps the declared behaviour.' },
            ]}
          />
          <RadioGroup<UsageKind>
            label="Usage"
            name="usage"
            value={draft.usage}
            onChange={(usage) => edit({ ...draft, usage })}
            options={[
              { value: 'local_only', label: 'Local only', description: 'Private verification on this machine. No sharing needed.' },
              { value: 'shareable', label: 'Intended for sharing later', description: 'Sharing itself is not available in this build.' },
            ]}
          />
          <TextField label="Title" required value={draft.title} onChange={(title) => edit({ ...draft, title })} error={err('$.title')} maxLength={120} placeholder="Candy counter crash on wrapper-only candy" />
        </Panel>

        <Panel title="Target dependency" icon="flask" headingLevel={2}>
          <div className="form-row">
            <TextField
              label="Dependency name"
              required
              mono
              value={draft.target.dependencyName}
              onChange={(dependencyName) => edit({ ...draft, target: { ...draft.target, dependencyName } })}
              error={err('$.target.dependencyName')}
              help="npm package name, for example candy-counter or @scope/name."
              maxLength={214}
            />
            <TextField
              label="Before version"
              required
              mono
              value={draft.target.beforeVersion}
              onChange={(beforeVersion) => edit({ ...draft, target: { ...draft.target, beforeVersion } })}
              error={err('$.target.beforeVersion')}
              help="Exact version, e.g. 1.0.0"
              maxLength={80}
            />
            <TextField
              label="After version"
              required
              mono
              value={draft.target.afterVersion}
              onChange={(afterVersion) => edit({ ...draft, target: { ...draft.target, afterVersion } })}
              error={err('$.target.afterVersion')}
              help="Exact version, e.g. 1.1.0"
              maxLength={80}
            />
          </div>
        </Panel>

        <Panel title="Scenarios" icon="scroll" headingLevel={2}>
          <p className="muted">
            Each scenario runs {MIN_TRIALS} to {MAX_TRIALS} trials in every cell (R0, R1, P0, P1). The minimum of {MIN_TRIALS} is an empirical floor, not a
            statistical guarantee.
          </p>
          {err('$.scenarios') ? <p className="field__error">{err('$.scenarios')}</p> : null}
          <ol className="repeat-list">
            {draft.scenarios.map((s, i) => (
              <li key={i} className="repeat-list__item">
                <div className="form-row">
                  <TextField label={`Scenario ${i + 1} ID`} required mono value={s.scenarioId} onChange={(scenarioId) => setScenario(i, { scenarioId })} error={err(`$.scenarios[${i}].scenarioId`)} maxLength={64} />
                  <NumberField label="Trials per cell" required value={s.trials} min={MIN_TRIALS} max={MAX_TRIALS} onChange={(trials) => setScenario(i, { trials })} error={err(`$.scenarios[${i}].trials`)} />
                </div>
                <TextArea label="What happens in this scenario" required value={s.description} onChange={(description) => setScenario(i, { description })} error={err(`$.scenarios[${i}].description`)} rows={2} maxLength={500} />
                <Button variant="ghost" icon="trash" onClick={() => edit({ ...draft, scenarios: draft.scenarios.filter((_, j) => j !== i) })} disabledReason={draft.scenarios.length <= 1 ? 'At least one scenario is needed.' : undefined}>
                  Remove scenario {i + 1}
                </Button>
              </li>
            ))}
          </ol>
          <Button
            icon="plus"
            onClick={() => edit({ ...draft, scenarios: [...draft.scenarios, { scenarioId: nextId('scenario', draft.scenarios.map((s) => s.scenarioId)), description: '', trials: MIN_TRIALS }] })}
            disabledReason={draft.scenarios.length >= MAX_SCENARIOS ? `At most ${MAX_SCENARIOS} scenarios.` : undefined}
          >
            Add scenario
          </Button>
        </Panel>

        <details className="advanced">
          <summary className="advanced__summary">Advanced conditions: observables and read scope</summary>
          <Panel title="Observables" icon="evidence" headingLevel={2}>
            <p className="muted">What the Verifier would compare. The relation must fit the observable type.</p>
            {err('$.observables') ? <p className="field__error">{err('$.observables')}</p> : null}
            <ol className="repeat-list">
              {draft.observables.map((o, i) => (
                <li key={i} className="repeat-list__item">
                  <div className="form-row">
                    <TextField label={`Observable ${i + 1} ID`} required mono value={o.observableId} onChange={(observableId) => setObservable(i, { observableId })} error={err(`$.observables[${i}].observableId`)} maxLength={64} />
                    <SelectField<ObservableType>
                      label="Type"
                      value={o.observableType}
                      onChange={(observableType) => setObservable(i, { observableType })}
                      options={OBSERVABLE_TYPES.map((t) => ({ value: t, label: t }))}
                      error={err(`$.observables[${i}].observableType`)}
                    />
                    <SelectField
                      label="Relation"
                      value={o.relation}
                      onChange={(relation) => setObservable(i, { relation })}
                      options={allowedRelations(o.observableType).map((r) => ({ value: r, label: r }))}
                      error={err(`$.observables[${i}].relation`)}
                    />
                  </div>
                  <Toggle label="Required" help="A required observable that is missing makes the result UNVERIFIED, never PASS." checked={o.required} onChange={(required) => setObservable(i, { required })} />
                  <Button variant="ghost" icon="trash" onClick={() => edit({ ...draft, observables: draft.observables.filter((_, j) => j !== i) })} disabledReason={draft.observables.length <= 1 ? 'At least one observable is needed.' : undefined}>
                    Remove observable {i + 1}
                  </Button>
                </li>
              ))}
            </ol>
            <Button
              icon="plus"
              onClick={() => edit({ ...draft, observables: [...draft.observables, { observableId: nextId('obs', draft.observables.map((o) => o.observableId)), observableType: 'presence', relation: 'EXACT', required: true }] })}
              disabledReason={draft.observables.length >= MAX_OBSERVABLES ? `At most ${MAX_OBSERVABLES} observables.` : undefined}
            >
              Add observable
            </Button>
          </Panel>
          <Panel title="Read scope of the reference copy" icon="lock" headingLevel={2}>
            <p className="muted">
              Relative paths inside the reference copy that may be read. Absolute paths, <code>..</code>, and credential or VCS folders (<code>.env</code>, <code>.ssh</code>,{' '}
              <code>.aws</code>, <code>.git</code>) are refused. Studio itself never reads credentials.
            </p>
            {err('$.readScope') ? <p className="field__error">{err('$.readScope')}</p> : null}
            <ul className="scope-list" aria-label="Read scope entries">
              {draft.readScope.length === 0 ? <li className="muted">No entries yet.</li> : null}
              {draft.readScope.map((entry, i) => (
                <li key={entry} className={err(`$.readScope[${i}]`) ? 'scope-list__item is-invalid' : 'scope-list__item'}>
                  <code>{entry}</code>
                  {err(`$.readScope[${i}]`) ? <span className="field__error">{err(`$.readScope[${i}]`)}</span> : null}
                  <button type="button" className="icon-button icon-button--small" aria-label={`Remove ${entry}`} onClick={() => edit({ ...draft, readScope: draft.readScope.filter((_, j) => j !== i) })}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <div className="form-row form-row--inline">
              <TextField label="Add a relative path" mono value={scopeInput} onChange={setScopeInput} placeholder="src/" maxLength={256} />
              <Button
                icon="plus"
                onClick={() => {
                  const entry = scopeInput.trim();
                  if (entry.length === 0 || draft.readScope.includes(entry)) return;
                  edit({ ...draft, readScope: [...draft.readScope, entry] });
                  setScopeInput('');
                  setShowErrors(true);
                }}
                disabledReason={draft.readScope.length >= MAX_READ_SCOPE ? `At most ${MAX_READ_SCOPE} entries.` : undefined}
              >
                Add path
              </Button>
            </div>
          </Panel>
        </details>

        <Panel title="Notes" icon="scroll" headingLevel={2}>
          <TextArea label="Notes for yourself" value={draft.notes} onChange={(notes) => edit({ ...draft, notes })} error={err('$.notes')} rows={3} maxLength={4000} />
        </Panel>

        <div className="form-actions">
          <Button variant="primary" icon="save" type="submit" disabledReason={api === null ? 'Backend unavailable: the draft cannot be written.' : undefined}>
            Save draft as JSON…
          </Button>
          <Button icon="import" onClick={() => void actions.openDraft()} disabledReason={api === null ? 'Backend unavailable.' : undefined}>
            Import draft…
          </Button>
          <Button variant="ghost" icon="trash" onClick={() => setConfirmDiscard(true)}>
            Discard draft
          </Button>
        </div>
      </form>
      {confirmDiscard ? (
        <ConfirmDialog
          title="Discard this draft?"
          danger
          message={<p>The draft in this window is cleared. A file you already saved is not touched.</p>}
          confirmLabel="Discard draft"
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            setConfirmDiscard(false);
            setShowErrors(false);
            dispatch({ type: 'draftReset', entry: draft.entry });
          }}
        />
      ) : null}
    </div>
  );
}
