import type { EditLintWarning } from '../engine/index.ts';

interface EditLintWarningsProps {
  warnings: readonly EditLintWarning[];
  dismissed?: boolean;
  revertLabel?: string;
  moveToGuessLabel?: string;
  keepAnywayLabel?: string;
  onRevert?: () => void;
  onMoveToBuilderGuess?: () => void;
  onKeepAnyway?: () => void;
}

/**
 * Displays non-blocking scope-edit lint warnings with client quote evidence
 * and recovery actions (revert, quarantine as Builder guess, or keep anyway).
 */
export function EditLintWarnings({
  warnings,
  dismissed = false,
  revertLabel = 'Revert edit',
  moveToGuessLabel = 'Move to Builder guess',
  keepAnywayLabel = 'Keep anyway',
  onRevert,
  onMoveToBuilderGuess,
  onKeepAnyway,
}: EditLintWarningsProps) {
  if (warnings.length === 0 || dismissed) {
    return null;
  }

  return (
    <div className="kn-lint-panel" role="region" aria-label="Scope edit warnings">
      {warnings.map((warning) => {
        const isDanger = warning.severity === 'danger';
        return (
          <div
            key={warning.id}
            className={`kn-lint-item ${isDanger ? 'is-danger' : 'is-warning'}`}
          >
            <div className="kn-row-between">
              <span
                className={`badge-pill ${isDanger ? 'badge-pill-danger' : 'badge-pill-warning'}`}
              >
                <span className="badge-pill-icon" aria-hidden="true">
                  {isDanger ? '✕' : '!'}
                </span>
                <span>{warning.title}</span>
              </span>
              {warning.sourceMessageLabel && (
                <span className="kn-caption font-mono">{warning.sourceMessageLabel}</span>
              )}
            </div>
            <p className="kn-muted" style={{ fontSize: '0.82rem' }}>
              {warning.message}
            </p>
            {warning.clientQuote && (
              <div className="kn-quote-cite">
                [{warning.sourceMessageLabel ?? 'Client quote'}] &quot;{warning.clientQuote}&quot;
              </div>
            )}
          </div>
        );
      })}

      {(onRevert || onMoveToBuilderGuess || onKeepAnyway) && (
        <div className="kn-row-wrap" role="group" aria-label="Edit warning actions">
          {onRevert && (
            <button type="button" className="btn-secondary btn-sm" onClick={onRevert}>
              {revertLabel}
            </button>
          )}
          {onMoveToBuilderGuess && (
            <button
              type="button"
              className="btn-secondary btn-sm btn-unclear"
              onClick={onMoveToBuilderGuess}
            >
              {moveToGuessLabel}
            </button>
          )}
          {onKeepAnyway && (
            <button type="button" className="btn-secondary btn-sm" onClick={onKeepAnyway}>
              {keepAnywayLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
