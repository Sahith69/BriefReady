import { Component } from 'react';
import type { ReactNode } from 'react';
import './styles/layout.css';
import './styles/primitives.css';
import './styles/workspace.css';
import { AppShell } from './ui/AppShell.tsx';
import { clearSavedWorkspace } from './ui/storage.ts';

interface ErrorBoundaryState {
  hasError: boolean;
}

class WorkspaceErrorBoundary extends Component<
  { children: ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  private handleReset = () => {
    try {
      clearSavedWorkspace();
    } catch {
      // Ignore storage access errors in hardened browser contexts.
    }
    if (typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false });
  };

  render() {
    if (this.state.hasError) {
      return (
        <main className="kn-canvas" tabIndex={-1}>
          <div className="linear-card kn-card-pad kn-stack-sm" role="alert">
            <h1 className="kn-title-sm">Workspace state could not be displayed</h1>
            <p className="kn-muted">
              Clear your local draft storage to restart cleanly.
            </p>
            <div>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={this.handleReset}
              >
                Reset local draft
              </button>
            </div>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <WorkspaceErrorBoundary>
      <AppShell />
    </WorkspaceErrorBoundary>
  );
}

export default App;
