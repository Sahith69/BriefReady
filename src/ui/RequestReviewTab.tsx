import { useEffect, useMemo, useRef, useState } from 'react';
import {
  HINGLISH_UNVERIFIED_REASON,
  classifyCoverageCalibration,
  summarizeCalibration,
} from '../engine/index.ts';
import type { BriefAnalysis } from '../engine/index.ts';
import { downloadJsonFile } from './clipboardExport.ts';
import { HighlightedText } from './HighlightedText.tsx';
import { MESSY_SAMPLES } from './messySamples.ts';
import { StatusBadge } from './StatusBadge.tsx';
import { exportWorkspaceBackupJson, parseImportedWorkspaceBackupJson } from './storage.ts';
import { findManualSplitBoundaries, splitRawTextAtSegmentBoundary } from './manualSplit.ts';
import { getCalibrationVisual, getSentenceVisual } from './statusMeta.ts';
import type { KnockTabId } from './types.ts';

interface RequestReviewTabProps {
  rawText: string;
  hasInput: boolean;
  analysis: BriefAnalysis;
  customVagueWords?: string[];
  mode?: 'intake' | 'review' | 'both';
  onParseAndReview?: () => void;
  onChangeCustomVagueWords?: (words: string[]) => void;
  onRestoreWorkspace?: (
    rawText: string,
    analysis: BriefAnalysis,
    customVagueWords: string[],
  ) => void;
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

export function RequestReviewTab({
  rawText,
  hasInput,
  analysis,
  customVagueWords = [],
  mode = 'both',
  onParseAndReview,
  onChangeCustomVagueWords,
  onRestoreWorkspace,
  onChangeRawText,
  onPickAmbiguousMatch,
  onResolveUncertainSplit,
  onSwitchTab,
}: RequestReviewTabProps) {
  const [customVagueInput, setCustomVagueInput] = useState('');
  const [reviewSubTab, setReviewSubTab] = useState<'line' | 'source'>('line');
  const [backupError, setBackupError] = useState<string | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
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
  const requestInputRef = useRef<HTMLTextAreaElement | null>(null);
  const prevPageBtnRef = useRef<HTMLButtonElement | null>(null);
  const nextPageBtnRef = useRef<HTMLButtonElement | null>(null);

  const currentOrigText = analysis.messages[0]?.text ?? '';
  const effectiveHighlightId =
    highlightState.origText === currentOrigText
      ? highlightState.messageId
      : 'original';

  const activeMessage =
    analysis.messages.find((m) => m.id === effectiveHighlightId) ??
    analysis.messages[0];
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
          count: analysis.coverage.filter((seg) => matchesReviewFilter(seg.status, opt.id))
            .length,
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
  const totalPages = Math.max(
    1,
    Math.ceil(filteredCoverage.length / COVERAGE_PAGE_SIZE),
  );
  const rawPage =
    reviewState.origText === currentOrigText ? reviewState.page : 1;
  const currentPage = Math.min(Math.max(1, rawPage), totalPages);
  const pageStart = (currentPage - 1) * COVERAGE_PAGE_SIZE;
  const pagedCoverage = useMemo(
    () => filteredCoverage.slice(pageStart, pageStart + COVERAGE_PAGE_SIZE),
    [filteredCoverage, pageStart],
  );

  useEffect(() => {
    const focusTarget = pendingPageFocusRef.current;
    if (!focusTarget) {
      return;
    }
    pendingPageFocusRef.current = null;
    if (focusTarget === 'prev') {
      if (currentPage <= 1) {
        nextPageBtnRef.current?.focus();
      } else {
        prevPageBtnRef.current?.focus();
      }
    } else if (focusTarget === 'next') {
      if (currentPage >= totalPages) {
        prevPageBtnRef.current?.focus();
      } else {
        nextPageBtnRef.current?.focus();
      }
    } else {
      reviewHeadingRef.current?.focus();
    }
  }, [currentPage, totalPages, filteredCoverage.length]);

  const ambiguousItems = analysis.items.filter(
    (item) => (item.ambiguousMatches?.length ?? 0) > 1,
  );
  const calibrationSummary = useMemo(() => summarizeCalibration(analysis), [analysis]);

  const addCustomWordsFromInput = () => {
    if (!onChangeCustomVagueWords) {
      return;
    }
    const nextToAdd = customVagueInput
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter((w) => w.length >= 2);
    if (nextToAdd.length > 0) {
      const merged = Array.from(new Set([...customVagueWords, ...nextToAdd])).slice(0, 50);
      onChangeCustomVagueWords(merged);
    }
    setCustomVagueInput('');
  };

  if (mode === 'intake') {
    return (
      <div className="kn-stack" style={{ gap: '20px' }}>
        <div className="kn-stack-sm">
          <div className="kn-row-between">
            <label htmlFor="br-request-input" className="br-doc-eyebrow">
              Client Message or Chat
            </label>
            {rawText && (
              <button
                type="button"
                className="br-doc-action-link"
                onClick={() => {
                  onChangeRawText('');
                  setHighlightState({ messageId: 'original', origText: '' });
                  setHighlightsToggle(null);
                  setReviewState({ origText: '', filter: 'all', page: 1 });
                  requestInputRef.current?.focus();
                }}
              >
                Clear
              </button>
            )}
          </div>
          <textarea
            ref={requestInputRef}
            id="br-request-input"
            className="kn-textarea"
            style={{ minHeight: '190px' }}
            maxLength={100_000}
            value={rawText}
            onChange={(e) => onChangeRawText(e.target.value)}
            placeholder="Paste a WhatsApp chat, email, or client message here..."
            rows={8}
          />
        </div>

        {onChangeCustomVagueWords && (
          <div className="kn-stack-sm">
            <label htmlFor="br-custom-vague-input" className="br-doc-eyebrow">
              Custom Vague Words (Optional)
            </label>
            <div className="br-chip-input-wrap">
              {customVagueWords.map((word) => (
                <span key={word} className="tag-neutral" style={{ gap: '4px' }}>
                  <span>{word}</span>
                  <button
                    type="button"
                    aria-label={`Remove custom vague word: ${word}`}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      padding: '0 2px',
                      color: 'var(--text-muted)',
                      fontSize: '0.8rem',
                      lineHeight: 1,
                    }}
                    onClick={() =>
                      onChangeCustomVagueWords(customVagueWords.filter((w) => w !== word))
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                id="br-custom-vague-input"
                type="text"
                value={customVagueInput}
                onChange={(e) => setCustomVagueInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    addCustomWordsFromInput();
                  }
                }}
                onBlur={addCustomWordsFromInput}
                placeholder="e.g., flashy, punchy, futuristic..."
              />
            </div>
          </div>
        )}

        <div className="kn-row-wrap" style={{ gap: '10px', alignItems: 'center' }}>
          <button
            type="button"
            className="btn-paper-primary"
            disabled={!rawText.trim()}
            onClick={() => {
              addCustomWordsFromInput();
              onParseAndReview?.();
            }}
          >
            Parse &amp; Review →
          </button>
        </div>

        {!rawText.trim() && (
          <div className="kn-stack-sm" style={{ paddingTop: '10px', borderTop: '1px solid var(--border-subtle)' }}>
            <span className="br-doc-eyebrow">Load messy sample</span>
            <div className="kn-row-wrap">
              {MESSY_SAMPLES.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  className="btn-paper-secondary btn-sm"
                  title={sample.hint}
                  onClick={() => {
                    onChangeRawText(sample.text);
                    setHighlightState({ messageId: 'original', origText: sample.text });
                    setHighlightsToggle(null);
                    setReviewState({ origText: sample.text, filter: 'all', page: 1 });
                  }}
                >
                  {sample.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {onRestoreWorkspace && (
          <details className="br-details-plain">
            <summary>Workspace backup (.json)</summary>
            <div className="kn-row-wrap" style={{ marginTop: '10px', alignItems: 'center' }}>
              <button
                type="button"
                className="btn-paper-secondary btn-sm"
                disabled={!rawText.trim()}
                onClick={() => {
                  setBackupError(null);
                  downloadJsonFile(
                    'briefready-workspace-backup.json',
                    exportWorkspaceBackupJson({ rawText, analysis }, customVagueWords),
                  );
                }}
              >
                Export backup (.json)
              </button>
              <button
                type="button"
                className="btn-paper-secondary btn-sm"
                onClick={() => {
                  setBackupError(null);
                  backupFileInputRef.current?.click();
                }}
              >
                Import backup (.json)
              </button>
              <input
                ref={backupFileInputRef}
                type="file"
                accept="application/json,.json"
                className="sr-only"
                aria-label="Import workspace backup JSON file"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  if (file.size > 500 * 1024) {
                    setBackupError('Backup file exceeds the 500 KB safety limit.');
                    return;
                  }
                  const text = await file.text();
                  const parsed = parseImportedWorkspaceBackupJson(text);
                  if (!parsed.ok) {
                    setBackupError(parsed.error);
                    return;
                  }
                  setBackupError(null);
                  onRestoreWorkspace(
                    parsed.payload.rawText,
                    parsed.payload.analysis,
                    parsed.payload.customVagueWords,
                  );
                }}
              />
              {backupError && (
                <span className="kn-caption" role="alert" style={{ color: 'var(--rose-fg)' }}>
                  {backupError}
                </span>
              )}
            </div>
          </details>
        )}
      </div>
    );
  }

  if (mode === 'review') {
    const hasHinglish =
      analysis.clauses?.some((c) => c.flags.hinglish) ??
      analysis.coverage.some((c) => Boolean(c.flags?.hinglish));
    return (
      <div className="kn-stack" style={{ gap: '18px' }}>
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
            Line-by-Line
          </button>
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
            <strong>Hinglish detected:</strong> Mixed-language parsing is experimental — confirm highlighted clauses manually ({HINGLISH_UNVERIFIED_REASON}).
          </div>
        )}

        {reviewSubTab === 'source' ? (
          <div className="kn-stack-sm">
            <div className="kn-row-between">
              <span className="br-doc-eyebrow">Quote Highlights</span>
              <span className="kn-caption">Verbatim client text</span>
            </div>
            {hasInput ? (
              <div className="kn-source-box kn-highlight-box">
                <HighlightedText
                  text={activeHighlightText}
                  items={analysis.items}
                  messageId={activeHighlightId}
                />
              </div>
            ) : (
              <p className="kn-muted">Paste a client message on step 1 (Intake) to inspect highlights.</p>
            )}
          </div>
        ) : (
          <div className="kn-stack-sm">
            <span className="br-doc-eyebrow">Line-by-Line Review</span>
            {!hasInput ? (
              <p className="kn-muted">Paste a client message on step 1 (Intake) to review every sentence.</p>
            ) : (
              <ul className="br-doc-list">
                {analysis.coverage.map((seg) => {
                  const isOk =
                    seg.status === 'Confirmed' ||
                    seg.status === 'Excluded' ||
                    seg.status === 'Deferred';
                  const isUnclear =
                    seg.status === 'Unclear' ||
                    seg.status === 'Confirmed + Unclear wording' ||
                    seg.uncertainSplit;
                  const suffix =
                    seg.status === 'Deferred'
                      ? ' — deferred'
                      : seg.status === 'Excluded'
                        ? ' — excluded'
                        : '';
                  const boundaries = seg.isSplitClause ? [] : findManualSplitBoundaries(seg.text);
                  return (
                    <li key={seg.id} className="br-doc-row">
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', minWidth: 0 }}>
                        <span
                          className={isUnclear ? 'br-doc-q' : isOk ? 'br-doc-check' : 'br-doc-dash'}
                          aria-hidden="true"
                        >
                          {isUnclear ? '?' : isOk ? '✓' : '—'}
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <span style={{ fontSize: '0.93rem', color: 'var(--text-body)' }}>
                            {seg.text}
                            {suffix && <span style={{ color: 'var(--text-muted)' }}>{suffix}</span>}
                          </span>
                          <div className="kn-row-wrap" style={{ marginTop: '4px', gap: '8px' }}>
                            {seg.uncertainSplit && onResolveUncertainSplit && (
                              <button
                                type="button"
                                className="btn-paper-secondary btn-sm"
                                onClick={() => onResolveUncertainSplit(seg.id)}
                              >
                                Treat as one clause
                              </button>
                            )}
                            {boundaries.length > 0 && splitPickerSegId === seg.id && (
                              <div className="kn-row-wrap" style={{ gap: '4px' }}>
                                {boundaries.slice(0, 5).map((b) => (
                                  <button
                                    key={b.splitIndexInSeg}
                                    type="button"
                                    className="btn-paper-secondary btn-sm"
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
                                    After &ldquo;{b.afterWord}&rdquo;
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="br-doc-action-link"
                        onClick={() => {
                          if (boundaries.length > 0 && splitPickerSegId !== seg.id) {
                            setSplitPickerSegId(seg.id);
                          } else {
                            onSwitchTab('brief');
                          }
                        }}
                      >
                        {boundaries.length > 0 && splitPickerSegId === seg.id ? 'Cards' : 'Edit'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {ambiguousItems.length > 0 && (
          <details className="br-details-plain">
            <summary>Pick duplicate phrase matches ({ambiguousItems.length})</summary>
            <div className="kn-stack-sm" style={{ marginTop: '10px' }}>
              {ambiguousItems.map((item) => (
                <div key={item.id} className="kn-row-wrap">
                  <span className="kn-caption">&ldquo;{item.quote}&rdquo;:</span>
                  {item.ambiguousMatches?.map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="btn-paper-secondary btn-sm"
                      onClick={() => onPickAmbiguousMatch(item.id, idx)}
                    >
                      Match #{idx + 1}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    );
  }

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
                  setHighlightsToggle(null);
                  setReviewState({ origText: '', filter: 'all', page: 1 });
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
              maxLength={100_000}
              value={rawText}
              onChange={(e) => onChangeRawText(e.target.value)}
              placeholder="Paste a client project request, email, or chat message here..."
              rows={9}
            />

            <p className="kn-caption">
              Runs locally in your browser. Client messages stay on this device until you click Clear or New.
            </p>

            {!rawText.trim() && (
              <div className="kn-well kn-stack-sm" style={{ marginTop: '4px' }}>
                <span className="kn-caption">Load messy sample</span>
                <div className="kn-row-wrap">
                  {MESSY_SAMPLES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      className="btn-secondary btn-sm"
                      title={sample.hint}
                      onClick={() => {
                        onChangeRawText(sample.text);
                        setHighlightState({ messageId: 'original', origText: sample.text });
                        setHighlightsToggle(null);
                        setReviewState({ origText: sample.text, filter: 'all', page: 1 });
                      }}
                    >
                      {sample.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {onChangeCustomVagueWords && (
              <div className="kn-well kn-stack-sm" style={{ marginTop: '4px' }}>
                <label htmlFor="br-custom-vague-input" className="kn-caption">
                  Custom vague words (device-only · cleared on Clear or New)
                </label>
                <div className="kn-row-wrap">
                  <input
                    id="br-custom-vague-input"
                    type="text"
                    className="kn-input"
                    style={{ flex: '1 1 160px' }}
                    value={customVagueInput}
                    onChange={(e) => setCustomVagueInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addCustomWordsFromInput();
                      }
                    }}
                    placeholder="e.g. flashy, punchy, futuristic..."
                  />
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={
                      !customVagueInput
                        .split(',')
                        .some((part) => part.trim().length >= 2)
                    }
                    onClick={addCustomWordsFromInput}
                  >
                    Add word
                  </button>
                </div>
                {customVagueWords.length > 0 && (
                  <div className="kn-row-wrap" role="list" aria-label="Custom vague words">
                    {customVagueWords.map((word) => (
                      <span key={word} role="listitem" className="tag-neutral">
                        <span>{word}</span>
                        <button
                          type="button"
                          className="kn-link-btn"
                          style={{ minWidth: '24px', minHeight: '24px', padding: '0 4px', marginLeft: '4px' }}
                          aria-label={`Remove custom vague word: ${word}`}
                          onClick={() =>
                            onChangeCustomVagueWords(customVagueWords.filter((w) => w !== word))
                          }
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {onRestoreWorkspace && (
              <div className="kn-row-wrap" style={{ marginTop: '4px', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={!rawText.trim()}
                  onClick={() => {
                    setBackupError(null);
                    downloadJsonFile(
                      'briefready-workspace-backup.json',
                      exportWorkspaceBackupJson({ rawText, analysis }, customVagueWords),
                    );
                  }}
                >
                  Export backup (.json)
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    setBackupError(null);
                    backupFileInputRef.current?.click();
                  }}
                >
                  Import backup (.json)
                </button>
                <input
                  ref={backupFileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="sr-only"
                  aria-label="Import workspace backup JSON file"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    if (file.size > 500 * 1024) {
                      setBackupError('Backup file exceeds the 500 KB safety limit.');
                      return;
                    }
                    const text = await file.text();
                    const parsed = parseImportedWorkspaceBackupJson(text);
                    if (!parsed.ok) {
                      setBackupError(parsed.error);
                      return;
                    }
                    setBackupError(null);
                    onRestoreWorkspace(
                      parsed.payload.rawText,
                      parsed.payload.analysis,
                      parsed.payload.customVagueWords,
                    );
                    setHighlightState({ messageId: 'original', origText: parsed.payload.rawText });
                    setHighlightsToggle(null);
                    setReviewState({ origText: parsed.payload.rawText, filter: 'all', page: 1 });
                  }}
                />
                {backupError && (
                  <span className="kn-caption" role="alert" style={{ color: 'var(--rose-fg)' }}>
                    {backupError}
                  </span>
                )}
              </div>
            )}
          </div>

          {(analysis.clauses?.some((c) => c.flags.hinglish) ??
            analysis.coverage.some((c) => Boolean(c.flags?.hinglish))) && (
            <div
              role="status"
              className="linear-card kn-card-pad"
              style={{
                borderColor: 'var(--amber-bd)',
                color: 'var(--amber-fg)',
                fontSize: '0.84rem',
              }}
            >
              <strong>Hinglish detected:</strong> Hinglish / mixed-language support is experimental (full validation pending its own human-authored test set) — double-check these items manually, especially any kept as <strong>Unclear</strong> ({HINGLISH_UNVERIFIED_REASON}).
            </div>
          )}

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
                    <p className="kn-muted" style={{ color: 'var(--text)' }}>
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
                              if (ambiguousItems.length <= 1) {
                                pendingPageFocusRef.current = 'heading';
                              }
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

            <div id="kn-quote-highlights-body">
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
                    {activeHighlightLines} lines) — click{' '}
                    <strong>Expand</strong> to inspect full highlighted text.
                  </p>
                </div>
              )}
            </div>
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
                <span className="kn-caption">
                  {calibrationSummary.confident} Confident · {calibrationSummary.verify} Verify · {calibrationSummary.notAnalyzed} Not analyzed
                </span>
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
                {pagedCoverage.map((seg) => {
                  const canManualSplit =
                    seg.note !== 'Chat metadata' &&
                    seg.start >= 0 &&
                    seg.end <= rawText.length &&
                    rawText.slice(seg.start, seg.end) === seg.text;
                  const splitBoundaries = canManualSplit
                    ? findManualSplitBoundaries(seg.text)
                    : [];
                  const isPickingSplit = splitPickerSegId === seg.id && splitBoundaries.length > 0;

                  return (
                  <div key={seg.id} className="kn-well">
                    <div className="kn-row-between" style={{ marginBottom: '6px' }}>
                      <span className="kn-row-wrap">
                        {seg.isBullet && <span className="tag-neutral font-mono">bullet</span>}
                        {seg.isSplitClause && (
                          <span className="badge-pill badge-pill-accent">split clause</span>
                        )}
                        {seg.uncertainSplit && (
                          <>
                            <span className="badge-pill badge-pill-warning">
                              ! uncertain split
                            </span>
                            {onResolveUncertainSplit && (
                              <button
                                type="button"
                                className="btn-secondary btn-sm"
                                onClick={() => onResolveUncertainSplit(seg.id)}
                              >
                                Treat as one clause
                              </button>
                            )}
                          </>
                        )}
                        {splitBoundaries.length > 0 && (
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            aria-expanded={isPickingSplit}
                            onClick={() =>
                              setSplitPickerSegId((curr) => (curr === seg.id ? null : seg.id))
                            }
                          >
                            {isPickingSplit ? 'Cancel split' : 'Split here'}
                          </button>
                        )}
                        {seg.note && (
                          <span className="badge-pill badge-pill-warning">! {seg.note}</span>
                        )}
                      </span>
                      <span className="kn-row-wrap">
                        <StatusBadge visual={getSentenceVisual(seg.status)} />
                        <StatusBadge
                          visual={getCalibrationVisual(classifyCoverageCalibration(seg))}
                        />
                      </span>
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
                    {isPickingSplit && (
                      <div
                        className="kn-row-wrap"
                        role="group"
                        aria-label="Choose word boundary to split clause"
                        style={{ marginTop: '8px' }}
                      >
                        <span className="kn-caption">Split after:</span>
                        {splitBoundaries.map((b) => (
                          <button
                            key={`${seg.id}-split-${b.splitIndexInSeg}`}
                            type="button"
                            className="btn-secondary btn-sm font-mono"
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
                  </div>
                  );
                })}
                {filteredCoverage.length > COVERAGE_PAGE_SIZE && (
                  <div className="kn-row-between" role="navigation" aria-label="Line-by-Line Review pages">
                    <span className="kn-caption font-mono">
                      Showing {pageStart + 1}–{Math.min(pageStart + COVERAGE_PAGE_SIZE, filteredCoverage.length)} of {filteredCoverage.length} · Page {currentPage} of {totalPages}
                    </span>
                    <span className="kn-row-wrap">
                      <button
                        ref={prevPageBtnRef}
                        type="button"
                        className="btn-secondary btn-sm"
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
                        className="btn-secondary btn-sm"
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
          </div>
        </div>
      </div>

      {hasInput && (
        <section className="linear-card kn-card-pad" aria-label="Next recommended step">
          <div className="kn-row-between">
            <div>
              <h2 className="kn-eyebrow">Next Step</h2>
              <p className="kn-muted" style={{ color: 'var(--text)', marginTop: '4px' }}>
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
