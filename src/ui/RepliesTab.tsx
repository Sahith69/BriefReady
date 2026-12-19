import { useMemo, useRef, useState } from 'react';
import {
  CARD_TITLES,
  DEFAULT_QUESTION_EXPORT_LIMIT,
  formatQuestionsForCopy,
} from '../engine/index.ts';
import type { BriefAnalysis } from '../engine/index.ts';
import { downloadTextFile } from './clipboardExport.ts';
import { CopyIcon, DownloadIcon, SendIcon } from './Icons.tsx';
import { ReplyLedgerPanel } from './ReplyLedgerPanel.tsx';
import type { KnockTabId } from './types.ts';

interface RepliesTabProps {
  hasInput: boolean;
  analysis: BriefAnalysis;
  onApplyReply: (replyText: string, targetItemId?: string) => void;
  onResolveConflict: (
    conflictId: string,
    action: 'kept_original' | 'adopted_reply' | 'marked_unclear',
  ) => void;
  onMarkConflictInformed?: (conflictId: string) => void;
  onCopyText: (label: string, text: string) => void;
  onSwitchTab: (tab: KnockTabId) => void;
  defaultSubTab?: 'action' | 'ledger';
}

export function RepliesTab({
  hasInput,
  analysis,
  onApplyReply,
  onResolveConflict,
  onMarkConflictInformed,
  onCopyText,
  onSwitchTab,
  defaultSubTab = 'action',
}: RepliesTabProps) {
  const [replyText, setReplyText] = useState('');
  const [targetItemId, setTargetItemId] = useState('');
  const [showAllQuestions, setShowAllQuestions] = useState(false);
  const [copyFormat, setCopyFormat] = useState<'email' | 'whatsapp'>('email');
  const [subTab, setSubTab] = useState<'action' | 'ledger'>(defaultSubTab);
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);

  const targetableItems = useMemo(() => {
    const open = analysis.items.filter((i) => i.status !== 'Confirmed');
    if (
      targetItemId &&
      !open.some((i) => i.id === targetItemId) &&
      analysis.items.some((i) => i.id === targetItemId)
    ) {
      const selected = analysis.items.find((i) => i.id === targetItemId);
      if (selected) {
        return [...open, selected];
      }
    }
    return open;
  }, [analysis.items, targetItemId]);
  const effectiveTargetItemId = targetableItems.some((i) => i.id === targetItemId)
    ? targetItemId
    : '';
  const topQuestionsCopy = useMemo(
    () => formatQuestionsForCopy(analysis, { format: copyFormat }),
    [analysis, copyFormat],
  );
  const allQuestionsCopy = useMemo(
    () =>
      formatQuestionsForCopy(analysis, {
        limit: null,
        format: copyFormat,
      }),
    [analysis, copyFormat],
  );
  const hasMoreThanDefaultLimit =
    hasInput && analysis.questions.length > DEFAULT_QUESTION_EXPORT_LIMIT;
  const visibleQuestions =
    hasMoreThanDefaultLimit && !showAllQuestions
      ? analysis.questions.slice(0, DEFAULT_QUESTION_EXPORT_LIMIT)
      : analysis.questions;
  const outcome = analysis.lastReplyOutcome;

  const messageLabel = (id: string): string =>
    analysis.messages.find((m) => m.id === id)?.label ?? id;

  const selectQuestionOption = (optionText: string, relatedItemId?: string) => {
    setTargetItemId(relatedItemId ?? '');
    setReplyText(optionText);
    replyInputRef.current?.focus();
  };

  const focusReplyForItem = (relatedItemId?: string) => {
    setTargetItemId(relatedItemId ?? '');
    replyInputRef.current?.focus();
  };

  const submitReply = () => {
    if (!replyText.trim() || !hasInput) {
      return;
    }
    onApplyReply(replyText, effectiveTargetItemId || undefined);
    setReplyText('');
    setTargetItemId('');
    replyInputRef.current?.focus();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitReply();
  };

  const ledgerCount = analysis.replyLedger?.length ?? 0;
  const actionCount =
    analysis.questions.length + analysis.conflicts.filter((c) => !c.resolvedAction).length;

  return (
    <div className="kn-stack" style={{ gap: '20px' }}>
      <div className="br-underline-tabs" role="tablist" aria-label="Replies view mode">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'action'}
          className={`br-underline-tab${subTab === 'action' ? ' is-active' : ''}`}
          onClick={() => setSubTab('action')}
        >
          Needs Action ({actionCount})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'ledger'}
          className={`br-underline-tab${subTab === 'ledger' ? ' is-active' : ''}`}
          onClick={() => setSubTab('ledger')}
        >
          Reply Ledger ({ledgerCount})
        </button>
      </div>

      {subTab === 'ledger' ? (
        <ReplyLedgerPanel hasInput={hasInput} analysis={analysis} />
      ) : (
        <>
      <div className="kn-split-grid">
        <div className="linear-card kn-card-pad kn-stack-sm">
          <div className="kn-row-between">
            <h2 className="kn-eyebrow">
              Client Questions ({hasInput ? analysis.questions.length : 0})
            </h2>
            <div className="kn-row-wrap">
              <div className="kn-seg-bar" role="group" aria-label="Question copy format">
                <button
                  type="button"
                  className={`kn-seg-btn ${copyFormat === 'email' ? 'is-active' : ''}`}
                  aria-pressed={copyFormat === 'email'}
                  onClick={() => setCopyFormat('email')}
                >
                  Email
                </button>
                <button
                  type="button"
                  className={`kn-seg-btn ${copyFormat === 'whatsapp' ? 'is-active' : ''}`}
                  aria-pressed={copyFormat === 'whatsapp'}
                  onClick={() => setCopyFormat('whatsapp')}
                >
                  WhatsApp
                </button>
              </div>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={!hasInput}
                onClick={() => downloadTextFile('client-questions.txt', allQuestionsCopy)}
              >
                <DownloadIcon />
                <span>Export .txt</span>
              </button>
              {hasMoreThanDefaultLimit && (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => onCopyText('All Client Questions', allQuestionsCopy)}
                >
                  <CopyIcon />
                  <span>Copy all ({analysis.questions.length})</span>
                </button>
              )}
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={!hasInput}
                title={
                  hasMoreThanDefaultLimit
                    ? `Copy top ${DEFAULT_QUESTION_EXPORT_LIMIT} of ${analysis.questions.length} priority questions`
                    : 'Copy prioritized questions'
                }
                onClick={() =>
                  onCopyText(
                    hasMoreThanDefaultLimit
                      ? `Top ${DEFAULT_QUESTION_EXPORT_LIMIT} Questions`
                      : 'Client Questions',
                    topQuestionsCopy,
                  )
                }
              >
                <CopyIcon />
                <span>Copy Questions</span>
              </button>
            </div>
          </div>

          {!hasInput ? (
            <div className="kn-well kn-stack-sm">
              <p className="kn-muted">
                Paste a client request on Review &amp; Quotes first to generate prioritized questions.
              </p>
              <div>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => onSwitchTab('review')}
                >
                  Go to Review &amp; Quotes
                </button>
              </div>
            </div>
          ) : analysis.questions.length === 0 ? (
            <div className="kn-well">
              <span className="badge-pill badge-pill-verified">✓ All Clear</span>
              <p className="kn-muted" style={{ marginTop: '6px' }}>
                No open questions remain across the 6 scope areas.
              </p>
            </div>
          ) : (
            <div className="kn-stack-sm">
              {visibleQuestions.map((q, idx) => (
                <div key={q.id} className="kn-well">
                  <div className="kn-row-between" style={{ marginBottom: '6px' }}>
                    <span className="kn-row-wrap">
                      <span className="badge-pill badge-pill-warning">
                        #{idx + 1} · {q.priority}
                      </span>
                      <span className="tag-neutral">{CARD_TITLES[q.cardId]}</span>
                    </span>
                    <span className="kn-row-wrap">
                      <span className="kn-caption font-mono">
                        Unlocks {q.unlocksCards.length} {q.unlocksCards.length === 1 ? 'area' : 'areas'}
                      </span>
                      {q.relatedItemId && (
                        <button
                          type="button"
                          className="tag-neutral tag-neutral-btn"
                          title="Target this question in Client Reply"
                          aria-label={`Target question in Client Reply: ${q.prompt}`}
                          onClick={() => focusReplyForItem(q.relatedItemId)}
                        >
                          Reply
                        </button>
                      )}
                    </span>
                  </div>
                  <p style={{ fontSize: '0.88rem', color: 'var(--text)' }}>{q.prompt}</p>
                  {Boolean(q.options?.length) && (
                    <div
                      className="kn-row-wrap"
                      style={{ marginTop: '8px' }}
                      role="group"
                      aria-label="Multiple-choice reply options"
                    >
                      {q.options?.map((opt) =>
                        q.relatedItemId ? (
                          <button
                            key={opt}
                            type="button"
                            className="tag-neutral tag-neutral-btn font-mono"
                            title="Prefill this reply option in Client Reply"
                            aria-label={`Prefill reply for "${q.prompt}": ${opt}`}
                            onClick={() => selectQuestionOption(opt, q.relatedItemId)}
                          >
                            {opt}
                          </button>
                        ) : (
                          <span key={opt} className="tag-neutral font-mono">
                            {opt}
                          </span>
                        ),
                      )}
                    </div>
                  )}
                </div>
              ))}
              {hasMoreThanDefaultLimit && (
                <div>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => setShowAllQuestions((prev) => !prev)}
                  >
                    {showAllQuestions
                      ? `Show top ${DEFAULT_QUESTION_EXPORT_LIMIT}`
                      : `Show all (${analysis.questions.length})`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <form className="linear-card kn-card-pad kn-stack-sm" onSubmit={handleSubmit}>
          <div className="kn-row-between">
            <h2 className="kn-eyebrow">Client Reply</h2>
            <span id="kn-reply-shortcut-hint" className="kn-caption">
              Ctrl/Cmd+Enter to apply
            </span>
          </div>

          <div>
            <label htmlFor="kn-reply-target" className="kn-caption" style={{ display: 'block', marginBottom: '4px' }}>
              Target Open Item (Optional)
            </label>
            <select
              id="kn-reply-target"
              className="kn-select"
              value={effectiveTargetItemId}
              disabled={!hasInput}
              onChange={(e) => setTargetItemId(e.target.value)}
            >
              <option value="">Auto-match across open items</option>
              {hasInput &&
                targetableItems.map((item) => {
                  const rawLabel = `[${CARD_TITLES[item.cardId]}] ${item.text}`;
                  const label =
                    rawLabel.length > 84 ? `${rawLabel.slice(0, 81)}...` : rawLabel;
                  return (
                    <option key={item.id} value={item.id} title={rawLabel}>
                      {label}
                    </option>
                  );
                })}
            </select>
          </div>

          <div>
            <label htmlFor="kn-reply-input" className="kn-caption" style={{ display: 'block', marginBottom: '4px' }}>
              Paste Client Follow-Up
            </label>
            <textarea
              ref={replyInputRef}
              id="kn-reply-input"
              className="kn-textarea"
              style={{ minHeight: '130px' }}
              maxLength={100_000}
              aria-describedby="kn-reply-shortcut-hint"
              value={replyText}
              disabled={!hasInput}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && hasInput) {
                  e.preventDefault();
                  submitReply();
                }
              }}
              placeholder={
                hasInput
                  ? "Paste the client's reply here to update scope or detect conflicts..."
                  : 'Paste a client request first before applying follow-up replies...'
              }
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="submit"
              className="btn-primary btn-sm"
              disabled={!hasInput || !replyText.trim()}
            >
              <SendIcon size={14} />
              <span>Apply Reply</span>
            </button>
          </div>

          <div
            className={outcome ? 'kn-well kn-stack-sm' : 'sr-only'}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {outcome && (
              outcome.ignoredAsVague ? (
                <>
                  <div>
                    <span className="badge-pill badge-pill-warning">
                      ! Vague Reply Not Applied
                    </span>
                  </div>
                  <p className="kn-muted">{outcome.ignoreReason}</p>
                </>
              ) : (
                <>
                  <div>
                    <span className="badge-pill badge-pill-verified">
                      ✓ {outcome.replyMessage.label} Processed
                    </span>
                  </div>
                  <p className="kn-caption">
                    Updated {outcome.resolvedItemIds.length} item(s) ·{' '}
                    {outcome.addedConflicts.length} new conflict(s) ·{' '}
                    {outcome.unmatchedSegments.length} unmapped line(s)
                  </p>
                  {outcome.unmatchedSegments.length > 0 && (
                    <div className="kn-quote-cite">
                      Unmapped: {outcome.unmatchedSegments.map((s) => `"${s}"`).join(', ')}
                    </div>
                  )}
                </>
              )
            )}
          </div>
        </form>
      </div>

      {analysis.conflicts.length > 0 && (
        <section className="linear-card kn-card-pad kn-stack-sm" aria-label="Contradictory client updates">
          <div className="kn-row-between">
            <h2 className="kn-eyebrow">Contradictory Client Updates ({analysis.conflicts.length})</h2>
            <span className="badge-pill badge-pill-danger">Review side by side</span>
          </div>

          {analysis.conflicts.map((conflict) => (
            <div key={conflict.id} className="kn-well">
              <div className="kn-row-between">
                <h3 style={{ fontSize: '0.88rem', color: 'var(--text)', margin: 0 }}>
                  {conflict.summary}
                </h3>
                {conflict.resolvedAction && (
                  <span
                    className={`badge-pill ${
                      conflict.resolvedAction === 'kept_original' &&
                      conflict.clientInformed === false
                        ? 'badge-pill-warning'
                        : 'badge-pill-verified'
                    }`}
                  >
                    {conflict.resolvedAction === 'kept_original' &&
                    conflict.clientInformed === false
                      ? 'Kept original · Client not yet informed'
                      : `Resolved: ${conflict.resolvedAction.replace('_', ' ')}`}
                  </span>
                )}
              </div>

              {conflict.resolvedAction === 'kept_original' &&
                conflict.confirmationDraft && (
                  <div className="kn-well" style={{ marginTop: '8px', fontSize: '0.82rem' }}>
                    <div className="kn-row-between" style={{ marginBottom: '4px' }}>
                      <span className="kn-caption font-mono">
                        Send confirmation to client:
                      </span>
                      <div className="kn-row-wrap">
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() =>
                            onCopyText('Conflict Confirmation', conflict.confirmationDraft!)
                          }
                        >
                          <CopyIcon />
                          <span>Copy Confirmation</span>
                        </button>
                        {conflict.clientInformed === false && onMarkConflictInformed && (
                          <button
                            type="button"
                            className="btn-primary btn-sm"
                            onClick={() => onMarkConflictInformed(conflict.id)}
                          >
                            <span>I sent it</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <p style={{ color: 'var(--text-body)' }}>{conflict.confirmationDraft}</p>
                  </div>
                )}

              <div className="kn-conflict-grid">
                <div className="kn-conflict-pane">
                  <span className="kn-caption font-mono">
                    Earlier · {messageLabel(conflict.originalMessageId)}
                  </span>
                  <p className="kn-quote-cite" style={{ marginTop: '6px', color: 'var(--text)' }}>
                    "{conflict.originalQuote}"
                  </p>
                </div>
                <div className="kn-conflict-pane">
                  <span className="kn-caption font-mono">
                    Newer · {messageLabel(conflict.replyMessageId)}
                  </span>
                  <p className="kn-quote-cite" style={{ marginTop: '6px', color: 'var(--text)' }}>
                    "{conflict.replyQuote}"
                  </p>
                </div>
              </div>

              <div
                className="kn-row-wrap"
                role="group"
                aria-label={`Resolve conflict: ${conflict.summary}`}
              >
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  aria-pressed={conflict.resolvedAction === 'kept_original'}
                  onClick={() => onResolveConflict(conflict.id, 'kept_original')}
                >
                  Keep Original
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm btn-adopt"
                  aria-pressed={conflict.resolvedAction === 'adopted_reply'}
                  onClick={() => onResolveConflict(conflict.id, 'adopted_reply')}
                >
                  Adopt Reply
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm btn-unclear"
                  aria-pressed={conflict.resolvedAction === 'marked_unclear'}
                  onClick={() => onResolveConflict(conflict.id, 'marked_unclear')}
                >
                  Mark Unclear
                </button>
              </div>
            </div>
          ))}
        </section>
      )}
        </>
      )}
    </div>
  );
}
