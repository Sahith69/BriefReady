import {
  CARD_TITLES,
  SUPPORTED_LINT_CONCEPT_GROUPS,
} from '../engine/index.ts';
import type {
  BriefAnalysis,
  ConflictResolutionAction,
  ReplyLedgerEntry,
} from '../engine/index.ts';

interface ReplyLedgerPanelProps {
  hasInput: boolean;
  analysis: BriefAnalysis;
}

function formatResolutionStepLabel(action: ConflictResolutionAction): string {
  switch (action) {
    case 'kept_original':
      return 'kept original';
    case 'adopted_reply':
      return 'adopted reply';
    case 'marked_unclear':
      return 'marked unclear';
  }
}

function formatConflictResolutionLabel(
  action?: ConflictResolutionAction,
): string {
  switch (action) {
    case 'kept_original':
      return 'Resolved: kept original';
    case 'adopted_reply':
      return 'Resolved: adopted reply';
    case 'marked_unclear':
      return 'Resolved: marked unclear';
    default:
      return 'Pending review';
  }
}

function renderLedgerStatusBadge(entry: ReplyLedgerEntry) {
  if (entry.ignoredAsVague) {
    return (
      <span className="badge-pill badge-pill-warning">
        <span className="badge-pill-icon" aria-hidden="true">!</span>
        <span>Ignored as vague</span>
      </span>
    );
  }
  if (entry.conflictsOpened.length > 0) {
    return (
      <span className="badge-pill badge-pill-danger">
        <span className="badge-pill-icon" aria-hidden="true">!</span>
        <span>
          {entry.conflictsOpened.length}{' '}
          {entry.conflictsOpened.length === 1 ? 'conflict opened' : 'conflicts opened'}
        </span>
      </span>
    );
  }
  if (entry.settledItems.length > 0) {
    return (
      <span className="badge-pill badge-pill-verified">
        <span className="badge-pill-icon" aria-hidden="true">✓</span>
        <span>Settled {entry.settledItems.length}</span>
      </span>
    );
  }
  return (
    <span className="badge-pill badge-pill-neutral">
      <span className="badge-pill-icon" aria-hidden="true">·</span>
      <span>Logged</span>
    </span>
  );
}

/**
 * Displays the chronological Reply #1, #2, #3... ledger showing settled scope
 * changes, opened/resolved conflicts, and replies ignored as vague.
 */
export function ReplyLedgerPanel({ hasInput, analysis }: ReplyLedgerPanelProps) {
  const entries = analysis.replyLedger ?? [];
  const totalSettled = entries.reduce((sum, e) => sum + e.settledItems.length, 0);
  const totalVague = entries.filter((e) => e.ignoredAsVague).length;

  return (
    <section className="linear-card kn-card-pad kn-stack-sm" aria-label="Multi-reply ledger">
      <div className="kn-row-between">
        <div>
          <h2 className="kn-eyebrow">Reply Ledger ({hasInput ? entries.length : 0})</h2>
          <p className="kn-caption" style={{ marginTop: '4px' }}>
            {entries.length > 0
              ? `${entries.length} ${entries.length === 1 ? 'reply' : 'replies'} logged · ${totalSettled} item(s) settled · ${totalVague} ignored as vague`
              : 'Chronological audit trail across Reply #1, #2, and later client follow-ups.'}
          </p>
        </div>
        <details className="kn-details">
          <summary className="kn-details-summary">
            Supported rule groups ({SUPPORTED_LINT_CONCEPT_GROUPS.length})
          </summary>
          <div className="kn-concept-chip-grid" style={{ marginTop: '8px' }}>
            {SUPPORTED_LINT_CONCEPT_GROUPS.map((g) => (
              <span key={g.concept} className="tag-neutral">
                {g.label}
              </span>
            ))}
          </div>
        </details>
      </div>

      {!hasInput || entries.length === 0 ? (
        <div className="kn-well">
          <p className="kn-muted">
            No replies applied yet. Apply Reply #1 above to log what each reply settles, skips as vague, or puts in conflict.
          </p>
        </div>
      ) : (
        <div className="kn-stack-sm">
          {entries.map((entry) => (
            <div key={entry.id} className="kn-well kn-ledger-entry">
              <div className="kn-row-between">
                <span className="kn-row-wrap">
                  <h3 style={{ fontSize: '0.88rem', color: 'var(--text)', margin: 0 }}>
                    {entry.label}
                  </h3>
                  {renderLedgerStatusBadge(entry)}
                </span>
                <span className="kn-caption font-mono">Turn #{entry.replyNumber}</span>
              </div>

              <div className="kn-quote-cite">&quot;{entry.quoteSnippet}&quot;</div>

              {entry.ignoredAsVague && entry.ignoreReason && (
                <p className="kn-caption" style={{ marginTop: '6px' }}>
                  {entry.ignoreReason}
                </p>
              )}

              {entry.settledItems.length > 0 && (
                <div className="kn-ledger-sub">
                  <div className="kn-caption font-mono">Settled items</div>
                  <ul className="kn-ledger-list">
                    {entry.settledItems.map((item) => (
                      <li key={item.itemId} className="kn-row-wrap">
                        <span className="tag-neutral">{CARD_TITLES[item.cardId]}</span>
                        {item.scopeTag && (
                          <span
                            className={`badge-pill ${
                              item.scopeTag === 'Excluded'
                                ? 'badge-pill-danger'
                                : item.scopeTag === 'Deferred'
                                  ? 'badge-pill-supported'
                                  : 'badge-pill-verified'
                            }`}
                          >
                            {item.scopeTag}
                          </span>
                        )}
                        <span style={{ color: 'var(--text)', fontSize: '0.84rem' }}>
                          {item.text}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {entry.conflictsOpened.length > 0 && (
                <div className="kn-ledger-sub">
                  <div className="kn-caption font-mono">Conflicts</div>
                  <ul className="kn-ledger-list">
                    {entry.conflictsOpened.map((cRef) => {
                      const liveConflict = analysis.conflicts.find(
                        (c) => c.id === cRef.conflictId,
                      );
                      const liveAction =
                        liveConflict?.resolvedAction ?? cRef.resolvedAction;
                      const history =
                        liveConflict?.resolutionHistory ?? cRef.resolutionHistory ?? [];
                      const informed =
                        liveConflict?.clientInformed ?? cRef.clientInformed;
                      const informedAt =
                        liveConflict?.clientInformedAt ?? cRef.clientInformedAt;
                      return (
                        <li
                          key={cRef.conflictId}
                          style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}
                        >
                          <div className="kn-row-between">
                            <span style={{ color: 'var(--text)', fontSize: '0.84rem' }}>
                              {cRef.summary}
                            </span>
                            <span
                              className={`badge-pill ${
                                liveAction ? 'badge-pill-verified' : 'badge-pill-danger'
                              }`}
                            >
                              {formatConflictResolutionLabel(liveAction)}
                            </span>
                          </div>
                          {history.length > 0 && (
                            <div className="kn-caption font-mono">
                              Resolution history:{' '}
                              {history
                                .map(
                                  (step, idx) =>
                                    `${idx + 1}. ${formatResolutionStepLabel(step.action)}`,
                                )
                                .join(' → ')}
                              {liveAction === 'kept_original' &&
                                (informed === false
                                  ? ' · Client not yet informed'
                                  : informedAt
                                    ? ` · Client informed (${informedAt.slice(0, 16).replace('T', ' ')})`
                                    : '')}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {hasInput && (analysis.keptLintWarnings?.length ?? 0) > 0 && (
        <div className="kn-well kn-ledger-entry">
          <div className="kn-row-between">
            <h3 style={{ fontSize: '0.88rem', color: 'var(--text)', margin: 0 }}>
              Warnings Kept Anyway ({analysis.keptLintWarnings!.length})
            </h3>
            <span className="badge-pill badge-pill-warning">
              <span className="badge-pill-icon" aria-hidden="true">!</span>
              <span>Audit log</span>
            </span>
          </div>
          <ul className="kn-ledger-list">
            {analysis.keptLintWarnings!.map((kw) => (
              <li key={kw.id} className="kn-row-wrap">
                <span className="tag-neutral">{CARD_TITLES[kw.cardId]}</span>
                <span className="badge-pill badge-pill-warning">
                  Kept despite warning
                </span>
                <span style={{ color: 'var(--text)', fontSize: '0.84rem' }}>
                  &ldquo;{kw.editText}&rdquo;
                </span>
                {kw.summary && (
                  <span className="kn-caption">{kw.summary}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
