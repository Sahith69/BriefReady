import { useRef, useState } from 'react';
import type { BriefAnalysis } from '../engine/index.ts';
import { HighlightedText } from './HighlightedText.tsx';
import { StatusBadge } from './StatusBadge.tsx';
import { getSentenceVisual } from './statusMeta.ts';
import type { KnockTabId } from './types.ts';

interface RequestReviewTabProps {
  rawText: string;
  hasInput: boolean;
  analysis: BriefAnalysis;
  onChangeRawText: (nextText: string) => void;
  onPickAmbiguousMatch: (itemId: string, matchIndex: number) => void;
  onSwitchTab: (tab: KnockTabId) => void;
}

const LONG_HIGHLIGHTS_CHAR_LIMIT = 450;
const LONG_HIGHLIGHTS_LINE_LIMIT = 6;
const COVERAGE_PAGE_SIZE = 5;

type ReviewFilter = 'all' | 'confirmed' | 'unclear' | 'excluded' | 'review';

function matchesReviewFilter(
  status: BriefAnalysis['coverage'][number]['status'],
  filter: ReviewFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'confirmed') {
    return status === 'Confirmed' || status === 'Confirmed + Unclear wording' || status === 'Deferred';
  }
  if (filter === 'unclear') {
    return status === 'Unclear' || status === 'Confirmed + Unclear wording';
  }
  if (filter === 'excluded') {
    return status === 'Excluded';
  }
  return status === 'Unmapped: Review';
}

export function RequestReviewTab({
  rawText,
  hasInput,
  analysis,
  onChangeRawText,
  onPickAmbiguousMatch,
  onSwitchTab,
}: RequestReviewTabProps) {
  const [highlightState, setHighlightState] = useState<{
    messageId: string;
    origText: string;
  }>({ messageId: 'original', origText: analysis.messages[0]?.text ?? '' });
  const [highlightsToggle, setHighlightsToggle] = useState<{
    sourceText: string;
    expanded: boolean;
  } | null>(null);
  const [reviewState, setReviewState] = useState<{
    origText: string;
    filter: ReviewFilter;
    page: number;
  }>({ origText: '', filter: 'all', page: 1 });
  const reviewHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const requestInputRef = useRef<HTMLTextAreaElement | null>(null);

  const currentOrigText = analysis.messages[0]?.text ?? '';
  const effectiveHighlightId =
    highlightState.origText === currentOrigText
      ? highlightState.messageId
      : 'original';

  const activeMessage =
    analysis.messages.find((m) => m.id === effectiveHighlightId) ??
    analysis.messages[0];
  const activeHighlightText = activeMessage?.text ?? rawText;
  const isLongHighlightText =
    activeHighlightText.length > LONG_HIGHLIGHTS_CHAR_LIMIT ||
    activeHighlightText.split('\n').length > LONG_HIGHLIGHTS_LINE_LIMIT;
  const highlightsExpanded =
    highlightsToggle && highlightsToggle.sourceText === activeHighlightText
      ? highlightsToggle.expanded
      : !isLongHighlightText;

  const activeHighlightId = activeMessage?.id ?? 'original';
  const activeSpanCount = analysis.items.filter(
    (item) =>
      item.sourceMessageId === activeHighlightId &&
      (Boolean(item.span) || Boolean(item.ambiguousMatches?.length)),
  ).length;

  const reviewFilter: ReviewFilter =
    reviewState.origText === currentOrigText ? reviewState.filter : 'all';
  const filterOptions: Array<{ id: ReviewFilter; label: string; count: number }> = (
    [
      { id: 'all', label: 'All' },
      { id: 'confirmed', label: 'Confirmed' },
      { id: 'unclear', label: 'Unclear' },
      { id: 'excluded', label: 'Excluded' },
      { id: 'review', label: 'Review' },
    ] as const
  )
    .map((opt) => ({
      ...opt,
      count: analysis.coverage.filter((seg) => matchesReviewFilter(seg.status, opt.id)).length,
    }))
    .filter((opt) => opt.id === 'all' || opt.count > 0);
  const filteredCoverage = analysis.coverage.filter((seg) =>
    matchesReviewFilter(seg.status, reviewFilter),
  );
  const totalPages = Math.max(
    1,
    Math.ceil(filteredCoverage.length / COVERAGE_PAGE_SIZE),
  );
  const rawPage =
    reviewState.origText === currentOrigText ? reviewState.page : 1;
  const currentPage = Math.min(Math.max(1, rawPage), totalPages);
  const pageStart = (currentPage - 1) * COVERAGE_PAGE_SIZE;
  const pagedCoverage = filteredCoverage.slice(
    pageStart,
    pageStart + COVERAGE_PAGE_SIZE,
  );

  const ambiguousItems = analysis.items.filter(
    (item) => (item.ambiguousMatches?.length ?? 0) > 1,
  );

  return (
    <div className="kn-stack">
      <div className="kn-split-grid kn-split-grid--stretch">
        <div className="kn-stack">
          <div className="linear-card kn-card-pad kn-stack-sm kn-request-card">
            <div className="kn-row-between">
              <h2 className="kn-eyebrow">
                <label htmlFor="br-request-input">Client Request</label>
              </h2>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => {
                  onChangeRawText('');
                  setHighlightState({ messageId: 'original', origText: '' });
                  requestInputRef.current?.focus();
                }}
                disabled={!rawText}
              >
                Clear
              </button>
            </div>

            <textarea
              ref={requestInputRef}
              id="br-request-input"
              className="kn-textarea kn-request-textarea"
              value={rawText}
              onChange={(e) => onChangeRawText(e.target.value)}
              placeholder="Paste a client project request, email, or chat message here..."
              rows={9}
            />

            <p className="kn-caption">
              Runs locally in your browser. Client messages stay on this device until you click Clear or New.
            </p>
          </div>

          {ambiguousItems.length > 0 && (
            <section
              className="linear-card kn-card-pad kn-stack-sm"
              aria-label="Clarify duplicate phrases"
            >
              <div className="kn-row-between">
                <h2 className="kn-eyebrow">
                  Duplicate Phrases ({ambiguousItems.length})
                </h2>
                <span className="badge-pill badge-pill-warning">Select match</span>
              </div>

              {ambiguousItems.map((item) => {
                const sourceText =
                  analysis.messages.find((m) => m.id === item.sourceMessageId)
                    ?.text ?? rawText;
                return (
                  <div key={item.id} className="kn-well kn-stack-sm">
                    <p className="kn-muted" style={{ color: '#f7f9fa' }}>
                      {item.text} — <span className="font-mono">"{item.quote}"</span>{' '}
                      appears {item.ambiguousMatches?.length} times. Pick which occurrence applies:
                    </p>
                    <div className="kn-row-wrap">
                      {item.ambiguousMatches?.map((span, idx) => {
                        const ctxStart = Math.max(0, span.start - 18);
                        const ctxEnd = Math.min(sourceText.length, span.end + 18);
                        const snippet = sourceText
                          .slice(ctxStart, ctxEnd)
                          .replace(/\s+/g, ' ');
                        return (
                          <button
                            key={`${item.id}-${span.start}-${span.end}`}
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() => {
                              onPickAmbiguousMatch(item.id, idx);
                              queueMicrotask(() => reviewHeadingRef.current?.focus());
                            }}
                          >
                            #{idx + 1}: "{snippet}"
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </section>
          )}
        </div>

        <div className="kn-stack">
          <div className="linear-card kn-card-pad kn-stack-sm">
            <div className="kn-row-between">
              <h2 className="kn-eyebrow">Quote Highlights</h2>
              <span className="kn-row-wrap">
                <span className="badge-pill badge-pill-verified">✓ Verbatim</span>
                {hasInput && (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    aria-expanded={highlightsExpanded}
                    onClick={() =>
                      setHighlightsToggle({
                        sourceText: activeHighlightText,
                        expanded: !highlightsExpanded,
                      })
                    }
                  >
                    {highlightsExpanded ? 'Collapse' : 'Expand'}
                  </button>
                )}
              </span>
            </div>

            {analysis.messages.length > 1 && highlightsExpanded && (
              <div className="kn-seg-bar" role="group" aria-label="Message highlight source">
                {analysis.messages.map((msg) => {
                  const isActive = activeMessage?.id === msg.id;
                  return (
                    <button
                      key={msg.id}
                      type="button"
                      aria-pressed={isActive}
                      className={`kn-seg-btn${isActive ? ' is-active' : ''}`}
                      onClick={() =>
                        setHighlightState({
                          messageId: msg.id,
                          origText: currentOrigText,
                        })
                      }
                    >
                      {msg.label}
                    </button>
                  );
                })}
              </div>
            )}

            {highlightsExpanded ? (
              <HighlightedText
                text={activeHighlightText}
                items={analysis.items}
                messageId={activeHighlightId}
              />
            ) : (
              <div className="kn-well">
                <p className="kn-muted">
                  Collapsed for long brief ({activeSpanCount} highlighted{' '}
                  {activeSpanCount === 1 ? 'quote' : 'quotes'} across{' '}
                  {activeHighlightText.split('\n').length} lines) — click{' '}
                  <strong>Expand</strong> to inspect full highlighted text.
                </p>
              </div>
            )}
          </div>

          <div className="linear-card kn-card-pad kn-stack-sm">
            <div className="kn-row-between">
              <h2
                ref={reviewHeadingRef}
                tabIndex={-1}
                className="kn-eyebrow"
              >
                Line-by-Line Review ({analysis.coverage.length})
              </h2>
              <span className="kn-row-wrap">
                {analysis.coverage.length > COVERAGE_PAGE_SIZE && (
                  <div className="kn-seg-bar" role="group" aria-label="Filter reviewed sentences">
                    {filterOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`kn-seg-btn${reviewFilter === opt.id ? ' is-active' : ''}`}
                        aria-pressed={reviewFilter === opt.id}
                        onClick={() =>
                          setReviewState({
                            origText: currentOrigText,
                            filter: opt.id,
                            page: 1,
                          })
                        }
                      >
                        {opt.label} ({opt.count})
                      </button>
                    ))}
                  </div>
                )}
                <span className="kn-caption">Every sentence accounted for</span>
              </span>
            </div>
            {analysis.coverage.length === 0 ? (
              <div className="kn-well">
                <p className="kn-muted">
                  Paste a project request on the left to extract confirmed scope, flag vague wording, and generate client questions.
                </p>
              </div>
            ) : filteredCoverage.length === 0 ? (
              <div className="kn-well">
                <p className="kn-muted">
                  No unclear, excluded, or unmapped sentences in this filter.
                </p>
              </div>
            ) : (
              <div className="kn-stack-sm">
                {pagedCoverage.map((seg) => (
                  <div key={seg.id} className="kn-well">
                    <div className="kn-row-between" style={{ marginBottom: '6px' }}>
                      <span className="kn-row-wrap">
                        {seg.isBullet && <span className="tag-neutral font-mono">bullet</span>}
                        {seg.note && (
                          <span className="badge-pill badge-pill-warning">! {seg.note}</span>
                        )}
                      </span>
                      <StatusBadge visual={getSentenceVisual(seg.status)} />
                    </div>
                    <p
                      className="font-mono"
                      style={{
                        fontSize: '0.82rem',
                        color: 'var(--text-body)',
                        wordBreak: 'break-word',
                      }}
                    >
                      {seg.text}
                    </p>
                  </div>
                ))}
                {filteredCoverage.length > COVERAGE_PAGE_SIZE && (
                  <div className="kn-row-between" role="navigation" aria-label="Line-by-Line Review pages">
                    <span className="kn-caption font-mono">
                      Showing {pageStart + 1}–{Math.min(pageStart + COVERAGE_PAGE_SIZE, filteredCoverage.length)} of {filteredCoverage.length} · Page {currentPage} of {totalPages}
                    </span>
                    <span className="kn-row-wrap">
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={currentPage <= 1}
                        onClick={() =>
                          setReviewState({
                            origText: currentOrigText,
                            filter: reviewFilter,
                            page: currentPage - 1,
                          })
                        }
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={currentPage >= totalPages}
                        onClick={() =>
                          setReviewState({
                            origText: currentOrigText,
                            filter: reviewFilter,
                            page: currentPage + 1,
                          })
                        }
                      >
                        Next
                      </button>
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {hasInput && (
        <section className="linear-card kn-card-pad" aria-label="Next recommended step">
          <div className="kn-row-between">
            <div>
              <h2 className="kn-eyebrow">Next Step</h2>
              <p className="kn-muted" style={{ color: '#f7f9fa', marginTop: '4px' }}>
                {analysis.questions[0]
                  ? analysis.questions[0].prompt
                  : 'All 6 scope areas have confirmed direction.'}
              </p>
            </div>
            <div className="kn-row-wrap">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onSwitchTab('brief')}
              >
                Inspect Scope Brief
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => onSwitchTab('replies')}
              >
                Questions &amp; Replies ({analysis.questions.length})
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
