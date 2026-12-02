// The five workflow steps with what actually happened. A step is drawn as done only when it really happened in
// this session; Materialize, Execute and Observe are always "not run" here (no Runner is integrated).
// The frame is a CSS size container: in a narrow column the steps become a vertical checklist so that every
// label and its state stay readable (screens.css, "Workflow stepper").
import type { WorkflowStep } from '../../../shared/status.ts';
import { Icon, type IconName } from '../ui/Icon.tsx';

const STATE_TEXT: Readonly<Record<WorkflowStep['state'], string>> = {
  done: 'done',
  not_run: 'not run',
  pending: 'waiting',
  blocked: 'blocked',
};
const STATE_ICON: Readonly<Record<WorkflowStep['state'], IconName>> = {
  done: 'check',
  not_run: 'dash',
  pending: 'dash',
  blocked: 'block',
};

export function WorkflowStepper({ steps }: { readonly steps: readonly WorkflowStep[] }) {
  return (
    <div className="stepper-frame">
      <ol className="stepper" aria-label="Workflow steps">
        {steps.map((step) => (
          <li key={step.id} className={`stepper__step stepper__step--${step.state}`} data-state={step.state}>
            <span className="stepper__dot" aria-hidden="true">
              <Icon name={STATE_ICON[step.state]} size={16} />
            </span>
            <span className="stepper__label">{step.label}</span>
            <span className="stepper__state">{STATE_TEXT[step.state]}</span>
            <span className="visually-hidden">: {step.note}</span>
            <span className="stepper__tooltip" aria-hidden="true">
              {step.note}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
