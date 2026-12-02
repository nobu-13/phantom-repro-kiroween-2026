// Catches rendering errors of one screen so the rest of Studio stays usable. The error message itself is not
// shown (it may contain data); the user gets a reason and a way back.
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  readonly children: ReactNode;
  readonly resetKey: string;
  readonly onReset: () => void;
}

interface State {
  readonly failed: boolean;
  readonly resetKey: string;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    // Navigating to another screen clears the error.
    return props.resetKey !== state.resetKey ? { failed: false, resetKey: props.resetKey } : null;
  }

  override componentDidCatch(_error: unknown, _info: ErrorInfo): void {
    // Nothing is reported or uploaded (no telemetry).
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="state-block state-block--error" role="alert">
        <h2 className="state-block__title">This screen could not be shown</h2>
        <p className="state-block__text">A display error occurred. No data was changed and nothing was sent anywhere. The Verifier result, if any, is unaffected.</p>
        <div className="state-block__actions">
          <button type="button" className="button button--primary" onClick={this.props.onReset}>
            <span>Back to Prepare</span>
          </button>
        </div>
      </div>
    );
  }
}
