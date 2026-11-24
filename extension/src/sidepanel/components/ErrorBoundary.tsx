import { Component, type ComponentChildren } from 'preact';
import { copy } from '../../shared/copy';

/** Any render error ends in a readable message, never a blank panel. */
export class ErrorBoundary extends Component<{ children: ComponentChildren; onReset?: () => void }, { failed: boolean }> {
  override state = { failed: false };

  override componentDidCatch(error: unknown): void {
    console.error('[twain] panel error', error instanceof Error ? error.name : 'error');
    this.props.onReset?.();
    this.setState({ failed: true });
  }

  override render() {
    if (this.state.failed) {
      return (
        <main class="screen" role="alert" data-testid="crashed">
          <p class="notice error">{copy.errors.crashed}</p>
          <div class="btn-row">
            <button class="btn primary" onClick={() => location.reload()}>
              {copy.common.retry}
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
