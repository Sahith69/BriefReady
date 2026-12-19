import { useEffect, useMemo, useRef, useState } from 'react';
import {
  HINGLISH_UNVERIFIED_REASON,
  classifyCoverageCalibration,
  summarizeCalibration,
} from '../engine/index.ts';
import type { BriefAnalysis } from '../engine/index.ts';
import { HighlightedText } from './HighlightedText.tsx';
import { findManualSplitBoundaries, splitRawTextAtSegmentBoundary } from './manualSplit.ts';
import { StatusBadge } from './StatusBadge.tsx';
import { getCalibrationVisual, getSentenceVisual } from './statusMeta.ts';
import type { KnockTabId } from './types.ts';

interface ReviewPaneProps {
  rawText: string;
  hasInput: boolean;
  analysis: BriefAnalysis;
  defaultSubTab?: 'line' | 'source';
  onChangeRawText: (nextText: string) => void;
  onPickAmbiguousMatch: (itemId: string, matchIndex: number) => void;
  onResolveUncertainSplit?: (segId: string) => void;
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

export function ReviewPane({
  rawText,
  hasInput,
  analysis,
  defaultSubTab = 'line',
  onChangeRawText,
  onPickAmbiguousMatch,
  onResolveUncertainSplit,
  onSwitchTab,
}: ReviewPaneProps) {
  const [reviewSubTab, setReviewSubTab] = useState<'line' | 'source'>(defaultSubTab);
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
  const [splitPickerSegId, setSplitPickerSegId] = useState<string | null>(null);
  const pendingPageFocusRef = useRef<'prev' | 'next' | 'heading' | null>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const prevPageBtnRef = useRef<HTMLButtonElement | null>(null);
  const nextPageBtnRef = useRef<HTMLButtonElement | null>(null);

  const currentOrigText = analysis.messages[0]?.text ?? '';
  const effectiveHighlightId =
    highlightState.origText === currentOrigText ? highlightState.messageId : 'original';

  const activeMessage =
    analysis.messages.find((m) => m.id === effectiveHighlightId) ?? analysis.messages[0];
  const activeHighlightText = activeMessage?.text ?? rawText;
  const activeHighlightLines = useMemo(
    () => activeHighlightText.split('\n').length,
    [activeHighlightText],
  );
  const isLongHighlightText =
    activeHighlightText.length > LONG_HIGHLIGHTS_CHAR_LIMIT ||
    activeHighlightLines > LONG_HIGHLIGHTS_LINE_LIMIT;
  const highlightsExpanded =
    highlightsToggle && highlightsToggle.sourceText === activeHighlightText
      ? highlightsToggle.expanded
      : !isLongHighlightText;

  const activeHighlightId = activeMessage?.id ?? 'original';
  const activeSpanCount = useMemo(
    () =>
      analysis.items.filter(
        (item) =>
          item.sourceMessageId === activeHighlightId &&
          (Boolean(item.span) || Boolean(item.ambiguousMatches?.length)),
      ).length,
    [analysis.items, activeHighlightId],
  );

  const requestedFilter: ReviewFilter =
    reviewState.origText === currentOrigText ? reviewState.filter : 'all';
  const filterOptions: Array<{ id: ReviewFilter; label: string; count: number }> = useMemo(
    () =>
      (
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
        .filter((opt) => opt.id === 'all' || opt.count > 0),
    [analysis.coverage],
  );
  const reviewFilter: ReviewFilter = filterOptions.some((o) => o.id === requestedFilter)
    ? requestedFilter
    : 'all';
  const filteredCoverage = useMemo(
    () => analysis.coverage.filter((seg) => matchesReviewFilter(seg.status, reviewFilter)),
    [analysis.coverage, reviewFilter],
  );
  const totalPages = Math.max(1, Math.ceil(filteredCoverage.length / COVERAGE_PAGE_SIZE));
  const rawPage = reviewState.origText === currentOrigText ? reviewState.page : 1;
  const currentPage = Math.min(Math.max(1, rawPage), totalPages);
  const pageStart = (currentPage - 1) * COVERAGE_PAGE_SIZE;
  const pagedCoverage = useMemo(
    () => filteredCoverage.slice(pageStart, pageStart + COVERAGE_PAGE_SIZE),
    [filteredCoverage, pageStart],
  );

  useEffect(() => {
    const focusTarget = pendingPageFocusRef.current;
    if (!focusTarget) return;
    pendingPageFocusRef.current = null;
    if (focusTarget === 'prev') {
      if (currentPage <= 1) nextPageBtnRef.current?.focus();
      else prevPageBtnRef.current?.focus();
    } else if (focusTarget === 'next') {
      if (currentPage >= totalPages) prevPageBtnRef.current?.focus();
      else nextPageBtnRef.current?.focus();
    } else {
      reviewHeadingRef.current?.focus();
    }
  }, [currentPage, totalPages, filteredCoverage.length]);

  const ambiguousItems = analysis.items.filter(
    (item) => (item.ambiguousMatches?.length ?? 0) > 1,
  );
  const calibrationSummary = useMemo(() => summarizeCalibration(analysis), [analysis]);
  const hasHinglish =
    analysis.clauses?.some((c) => c.flags.hinglish) ??
    analysis.coverage.some((c) => Boolean(c.flags?.hinglish));

  return (
    <div className="kn-stack" style={{ gap: '18px' }}>
      <div className="kn-row-between" style={{ gap: '10px', flexWrap: 'wrap' }}>
        <div className="br-underline-tabs" role="tablist" aria-label="Review display mode">
          <button
            type="button"
            role="tab"
            aria-selected={reviewSubTab === 'source'}
            className={`br-underline-tab${reviewSubTab === 'source' ? ' is-active' : ''}`}
            onClick={() => setReviewSubTab('source')}
          >
            Source
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reviewSubTab === 'line'}
            className={`br-underline-tab${reviewSubTab === 'line' ? ' is-active' : ''}`}
            onClick={() => setReviewSubTab('line')}
          >
            Line-by-Line ({analysis.coverage.length})
          </button>
        </div>
        {hasInput && (
          <span className="kn-caption font-mono">
            {calibrationSummary.confident} Confident · {calibrationSummary.verify} Verify ·{' '}
            {calibrationSummary.notAnalyzed} Not analyzed
          </span>
        )}
      </div>

      {hasHinglish && (
        <div
          role="status"
          style={{
            padding: '10px 12px',
            borderRadius: '7px',
            border: '1px solid var(--amber-bd)',
            background: 'var(--amber-bg)',
            color: 'var(--amber-fg)',
            fontSize: '0.82rem',
          }}
        >
          <strong>Hinglish detected:</strong> Mixed-language support is experimental — confirm
          highlighted clauses manually ({HINGLISH_UNVERIFIED_REASON}).
        </div>
      )}

      {reviewSubTab === 'source' ? (
        <div className="kn-stack-sm">
          <div className="kn-row-between">
            <h2 className="br-doc-eyebrow">Quote Highlights</h2>
            <span className="kn-row-wrap">
              <span className="kn-caption">Verbatim client text</span>
              {hasInput && (
                <button
                  type="button"
                  className="btn-paper-secondary btn-sm"
                  aria-expanded={highlightsExpanded}
                  aria-controls="kn-quote-highlights-body"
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

          {analysis.messages.length > 1 && (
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
                      setHighlightState({ messageId: msg.id, origText: currentOrigText })
                    }
                  >
                    {msg.label}
                  </button>
                );
              })}
            </div>
          )}

          <div id="kn-quote-highlights-body">
            {!hasInput ? (
              <p className="kn-muted">
                Paste a client message on step 1 (Intake) to inspect highlights.
              </p>
            ) : highlightsExpanded ? (
              <HighlightedText
                text={activeHighlightText}
                items={analysis.items}
                messageId={activeHighlightId}
              />
            ) : (
              <div className="kn-well">
                <p className="kn-muted">
                  Collapsed for long brief ({activeSpanCount} highlighted{' '}
                  {activeSpanCount === 1 ? 'quote' : 'quotes'} across {activeHighlightLines}{' '}
                  lines) — click <strong>Expand</strong> to inspect full highlighted text.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="kn-stack-sm">
          <div className="kn-row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
            <h2 ref={reviewHeadingRef} tabIndex={-1} className="br-doc-eyebrow">
              Line-by-Line Review
            </h2>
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
          </div>

          {!hasInput ? (
            <p className="kn-muted">
              Paste a client message on step 1 (Intake) to review every sentence.
            </p>
          ) : filteredCoverage.length === 0 ? (
            <div className="kn-well">
              <p className="kn-muted">
                No unclear, excluded, or unmapped sentences in this filter.
              </p>
            </div>
          ) : (
            <ul className="br-doc-list">
              {pagedCoverage.map((seg) => {
                const isOk =
                  seg.status === 'Confirmed' ||
                  seg.status === 'Excluded' ||
                  seg.status === 'Deferred';
                const isUnclear =
                  seg.status === 'Unclear' ||
                  seg.status === 'Confirmed + Unclear wording' ||
                  seg.uncertainSplit;
                const canManualSplit =
                  seg.note !== 'Chat metadata' &&
                  seg.start >= 0 &&
                  seg.end <= rawText.length &&
                  rawText.slice(seg.start, seg.end) === seg.text;
                const splitBoundaries = canManualSplit ? findManualSplitBoundaries(seg.text) : [];
                const isPickingSplit = splitPickerSegId === seg.id && splitBoundaries.length > 0;
                return (
                  <li key={seg.id} className="br-doc-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '8px' }}>
                    <div className="kn-row-between" style={{ gap: '8px', alignItems: 'flex-start' }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', minWidth: 0 }}>
                        <span
                          className={isUnclear ? 'br-doc-q' : isOk ? 'br-doc-check' : 'br-doc-dash'}
                          aria-hidden="true"
                        >
                          {isUnclear ? '?' : isOk ? '✓' : '—'}
                        </span>
                        <span style={{ fontSize: '0.93rem', color: 'var(--text-body)', wordBreak: 'break-word' }}>
                          {seg.text}
                        </span>
                      </div>
                      <span className="kn-row-wrap" style={{ flexShrink: 0 }}>
                        <StatusBadge visual={getSentenceVisual(seg.status)} />
                        <StatusBadge
                          visual={getCalibrationVisual(classifyCoverageCalibration(seg))}
                        />
                      </span>
                    </div>

                    <div className="kn-row-between" style={{ paddingLeft: '22px', gap: '8px' }}>
                      <span className="kn-row-wrap">
                        {seg.isBullet && <span className="tag-neutral font-mono">bullet</span>}
                        {seg.isSplitClause && (
                          <span className="badge-pill badge-pill-accent">split clause</span>
                        )}
                        {seg.uncertainSplit && (
                          <>
                            <span className="badge-pill badge-pill-warning">! uncertain split</span>
                            {onResolveUncertainSplit && (
                              <button
                                type="button"
                                className="btn-paper-secondary btn-sm"
                                onClick={() => onResolveUncertainSplit(seg.id)}
                              >
                                Treat as one clause
                              </button>
                            )}
                          </>
                        )}
                        {seg.note && (
                          <span className="badge-pill badge-pill-warning">! {seg.note}</span>
                        )}
                      </span>
                      <span className="kn-row-wrap">
                        {splitBoundaries.length > 0 && (
                          <button
                            type="button"
                            className="br-doc-action-link"
                            aria-expanded={isPickingSplit}
                            onClick={() =>
                              setSplitPickerSegId((curr) => (curr === seg.id ? null : seg.id))
                            }
                          >
                            {isPickingSplit ? 'Cancel split' : 'Split here'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="br-doc-action-link"
                          onClick={() => onSwitchTab('brief')}
                        >
                          View in Brief →
                        </button>
                      </span>
                    </div>

                    {isPickingSplit && (
                      <div
                        className="kn-row-wrap"
                        role="group"
                        aria-label="Choose word boundary to split clause"
                        style={{ paddingLeft: '22px', gap: '4px' }}
                      >
                        <span className="kn-caption">Split after:</span>
                        {splitBoundaries.map((b) => (
                          <button
                            key={`${seg.id}-split-${b.splitIndexInSeg}`}
                            type="button"
                            className="btn-paper-secondary btn-sm font-mono"
                            onClick={() => {
                              const nextText = splitRawTextAtSegmentBoundary(
                                rawText,
                                seg.start,
                                b.splitIndexInSeg,
                              );
                              setSplitPickerSegId(null);
                              onChangeRawText(nextText);
                            }}
                          >
                            &ldquo;{b.afterWord}&rdquo;
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {filteredCoverage.length > COVERAGE_PAGE_SIZE && (
            <div
              className="kn-row-between"
              role="navigation"
              aria-label="Line-by-Line Review pages"
              style={{ paddingTop: '6px' }}
            >
              <span className="kn-caption font-mono">
                Showing {pageStart + 1}–{Math.min(pageStart + COVERAGE_PAGE_SIZE, filteredCoverage.length)} of {filteredCoverage.length} · Page {currentPage} of {totalPages}
              </span>
              <span className="kn-row-wrap">
                <button
                  ref={prevPageBtnRef}
                  type="button"
                  className="btn-paper-secondary btn-sm"
                  disabled={currentPage <= 1}
                  onClick={() => {
                    setReviewState({
                      origText: currentOrigText,
                      filter: reviewFilter,
                      page: currentPage - 1,
                    });
                    pendingPageFocusRef.current = 'prev';
                  }}
                >
                  Prev
                </button>
                <button
                  ref={nextPageBtnRef}
                  type="button"
                  className="btn-paper-secondary btn-sm"
                  disabled={currentPage >= totalPages}
                  onClick={() => {
                    setReviewState({
                      origText: currentOrigText,
                      filter: reviewFilter,
                      page: currentPage + 1,
                    });
                    pendingPageFocusRef.current = 'next';
                  }}
                >
                  Next
                </button>
              </span>
            </div>
          )}
        </div>
      )}

      {ambiguousItems.length > 0 && (
        <details className="br-details-plain">
          <summary>Pick duplicate phrase matches ({ambiguousItems.length})</summary>
          <div className="kn-stack-sm" style={{ marginTop: '10px' }}>
            {ambiguousItems.map((item) => {
              const sourceText =
                analysis.messages.find((m) => m.id === item.sourceMessageId)?.text ?? rawText;
              return (
                <div key={item.id} className="kn-well kn-stack-sm">
                  <p className="kn-muted" style={{ color: 'var(--text)' }}>
                    {item.text} — <span className="font-mono">&ldquo;{item.quote}&rdquo;</span>{' '}
                    appears {item.ambiguousMatches?.length} times. Pick which occurrence applies:
                  </p>
                  <div className="kn-row-wrap">
                    {item.ambiguousMatches?.map((span, idx) => {
                      const ctxStart = Math.max(0, span.start - 18);
                      const ctxEnd = Math.min(sourceText.length, span.end + 18);
                      const snippet = sourceText.slice(ctxStart, ctxEnd).replace(/\s+/g, ' ');
                      return (
                        <button
                          key={`${item.id}-${span.start}-${span.end}`}
                          type="button"
                          className="btn-paper-secondary btn-sm"
                          onClick={() => {
                            onPickAmbiguousMatch(item.id, idx);
                            if (ambiguousItems.length <= 1) {
                              pendingPageFocusRef.current = 'heading';
                            }
                          }}
                        >
                          #{idx + 1}: &ldquo;{snippet}&rdquo;
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      )}

      {hasInput && (
        <div
          className="kn-row-between"
          style={{
            paddingTop: '14px',
            borderTop: '1px solid var(--border-subtle)',
            gap: '10px',
            flexWrap: 'wrap',
          }}
        >
          <span className="kn-caption">
            {analysis.questions[0]
              ? analysis.questions[0].prompt
              : 'All 6 scope areas have confirmed direction.'}
          </span>
          <div className="kn-row-wrap">
            <button
              type="button"
              className="btn-paper-secondary btn-sm"
              onClick={() => onSwitchTab('brief')}
            >
              Inspect Brief →
            </button>
            <button
              type="button"
              className="btn-paper-primary btn-sm"
              onClick={() => onSwitchTab('replies')}
            >
              Open Replies ({analysis.questions.length})
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
