import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  CARD_ORDER,
  SUPPORTED_LINT_CONCEPT_GROUPS,
  classifyItemCalibration,
  formatBriefForCopy,
  getCardNextActionHints,
  lintScopeEdit,
} from '../engine/index.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  EditLintKind,
  ItemPatch,
  PointStatus,
  ScopeTag,
} from '../engine/index.ts';
import { downloadTextFile } from './clipboardExport.ts';
import { EditLintWarnings } from './EditLintWarnings.tsx';
import { ChevronIcon, CopyIcon, DownloadIcon, ScopeAreaIcon } from './Icons.tsx';
import { StatusBadge } from './StatusBadge.tsx';
import { getCalibrationVisual, getCardReadinessVisual, getItemVisual } from './statusMeta.ts';
import type { KnockTabId } from './types.ts';

interface BriefCardsTabProps {
  hasInput: boolean;
  analysis: BriefAnalysis;
  customVagueWords?: string[];
  onUpdateItem: (itemId: string, patch: ItemPatch) => void;
  onSetBuilderGuess: (cardId: CardId, guessText: string) => void;
  onRecordKeptWarning?: (entry: {
    cardId: CardId;
    itemId?: string;
    sourceLabel?: string;
    editText: string;
    warningKinds: EditLintKind[];
    summary: string;
  }) => void;
  onCopyText: (label: string, text: string) => void;
  onSwitchTab: (tab: KnockTabId) => void;
  defaultExpanded?: boolean;
  defaultViewMode?: 'document' | 'cards' | 'export';
}

interface EditingItemState {
  itemId: string;
  cardId: CardId;
  text: string;
  status: PointStatus;
  scopeTag: ScopeTag;
  error: string | null;
}

function formatCardStatusCounts(
  confirmedCount: number,
  openCount: number,
  blockerCount: number,
): string {
  const blockerLabel = `${blockerCount} ${blockerCount === 1 ? 'blocker' : 'blockers'}`;
  if (blockerCount > 0 && openCount === 0) {
    return `${confirmedCount} confirmed · ${blockerLabel}`;
  }
  if (blockerCount > 0) {
    return `${confirmedCount} confirmed · ${openCount} open · ${blockerLabel}`;
  }
  return `${confirmedCount} confirmed · ${openCount} open`;
}

export function BriefCardsTab({
  hasInput,
  analysis,
  customVagueWords = [],
  onUpdateItem,
  onSetBuilderGuess,
  onRecordKeptWarning,
  onCopyText,
  onSwitchTab,
  defaultExpanded = false,
  defaultViewMode = 'cards',
}: BriefCardsTabProps) {
  const [viewMode, setViewMode] = useState<'document' | 'cards' | 'export'>(defaultViewMode);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>(() => {
    if (!defaultExpanded) {
      return {};
    }
    const init: Record<string, boolean> = {};
    for (const id of CARD_ORDER) {
      init[id] = true;
    }
    return init;
  });
  const [editing, setEditing] = useState<EditingItemState | null>(null);
  const [keptEditWarningKey, setKeptEditWarningKey] = useState<string | null>(null);
  const [keptGuessWarnings, setKeptGuessWarnings] = useState<Record<string, string>>({});

  const editInputRef = useRef<HTMLInputElement | null>(null);
  const editBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const cardHeadRefs = useRef<Map<CardId, HTMLButtonElement>>(new Map());
  const guessInputRefs = useRef<Map<CardId, HTMLInputElement>>(new Map());
  const restoreFocusIdRef = useRef<string | null>(null);
  const restoreFocusCardRef = useRef<CardId | null>(null);

  const briefText = useMemo(() => formatBriefForCopy(analysis), [analysis]);
  const nextActionHints = useMemo(
    () => getCardNextActionHints(analysis.items),
    [analysis.items],
  );
  const allExpanded = CARD_ORDER.every((id) => Boolean(expandedCards[id]));

  const deferredEditingText = useDeferredValue(editing?.text ?? '');
  const editingLintKey = editing
    ? `${editing.itemId}:${deferredEditingText}:${editing.status}:${editing.scopeTag}`
    : '';
  const liveEditWarnings = useMemo(() => {
    if (!editing || !deferredEditingText.trim()) {
      return [];
    }
    return lintScopeEdit(deferredEditingText, analysis, {
      editingItemId: editing.itemId,
      targetCardId: editing.cardId,
      targetStatus: editing.status,
      targetScopeTag: editing.status === 'Confirmed' ? editing.scopeTag : undefined,
      isBuilderGuess: false,
      customVagueWords,
    });
  }, [analysis, editing, deferredEditingText, customVagueWords]);

  const toggleAllCards = () => {
    const nextState = !allExpanded;
    const next: Record<string, boolean> = {};
    for (const id of CARD_ORDER) {
      next[id] = nextState;
    }
    if (!nextState) {
      setEditing(null);
    }
    setExpandedCards(next);
  };

  useEffect(() => {
    if (editing?.itemId) {
      editInputRef.current?.focus();
    } else if (restoreFocusIdRef.current) {
      const targetId = restoreFocusIdRef.current;
      const fallbackCardId = restoreFocusCardRef.current;
      restoreFocusIdRef.current = null;
      restoreFocusCardRef.current = null;
      const btn = editBtnRefs.current.get(targetId);
      if (btn) {
        btn.focus();
      } else if (fallbackCardId) {
        cardHeadRefs.current.get(fallbackCardId)?.focus();
      }
    }
  }, [editing?.itemId]);

  const startEdit = (item: BriefItem) => {
    restoreFocusCardRef.current = item.cardId;
    setKeptEditWarningKey(null);
    setEditing({
      itemId: item.id,
      cardId: item.cardId,
      text: item.text,
      status: item.status,
      scopeTag: item.scopeTag ?? 'Included',
      error: null,
    });
  };

  const cancelEdit = () => {
    if (editing) {
      restoreFocusIdRef.current = editing.itemId;
      setEditing(null);
      setKeptEditWarningKey(null);
    }
  };

  const moveEditingToBuilderGuess = () => {
    const trimmed = editing?.text.trim();
    if (!editing || !trimmed) {
      return;
    }
    const existingGuess = analysis.cards[editing.cardId].builderGuess?.trim();
    const parts = existingGuess
      ? existingGuess.split(';').map((p) => p.trim().toLowerCase())
      : [];
    const nextGuess = !existingGuess
      ? trimmed
      : parts.includes(trimmed.toLowerCase())
        ? existingGuess
        : `${existingGuess}; ${trimmed}`;
    onSetBuilderGuess(editing.cardId, nextGuess);
    cancelEdit();
  };

  const commitEdit = () => {
    if (!editing) {
      return;
    }
    if (!editing.text.trim()) {
      setEditing({ ...editing, error: 'Requirement description cannot be empty.' });
      editInputRef.current?.focus();
      return;
    }
    const targetId =
      editing.itemId.startsWith('missing-') && editing.status !== 'Missing'
        ? `edited-${editing.itemId}`
        : editing.itemId;
    restoreFocusIdRef.current = targetId;
    onUpdateItem(editing.itemId, {
      text: editing.text.trim(),
      status: editing.status,
      scopeTag: editing.status === 'Confirmed' ? editing.scopeTag : undefined,
    });
    setEditing(null);
  };

  if (defaultViewMode === 'document' && viewMode === 'document') {
    const deliverables = analysis.items.filter(
      (i) =>
        i.status === 'Confirmed' &&
        i.scopeTag === 'Included' &&
        i.provenance !== 'builder' &&
        i.key !== 'budget' &&
        i.key !== 'performance_constraint' &&
        i.cardId !== 'deadline',
    );
    const exclusions = analysis.items.filter(
      (i) => i.scopeTag === 'Excluded' || i.scopeTag === 'Deferred',
    );
    const openDecisions = analysis.items.filter(
      (i) => i.status === 'Missing' || i.status === 'Unclear',
    );
    const cleanLabel = (text: string) => text.replace(/^[^:]+:\s*/, '');

    return (
      <div className="kn-stack" style={{ gap: '20px' }}>
        <div className="br-underline-tabs" role="tablist" aria-label="Brief display mode">
          <button
            type="button"
            role="tab"
            aria-selected
            className="br-underline-tab is-active"
            onClick={() => setViewMode('document')}
          >
            Document
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="br-underline-tab"
            onClick={() => setViewMode('cards')}
          >
            Scope Cards &amp; Linter
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="br-underline-tab"
            onClick={() => setViewMode('export')}
          >
            Export
          </button>
        </div>

        <section className="br-doc-section br-doc-section--first">
          <h2 className="br-doc-h2">Deliverables</h2>
          {deliverables.length === 0 ? (
            <p className="kn-muted">No confirmed deliverables yet.</p>
          ) : (
            <ul className="br-doc-list">
              {deliverables.map((item) => (
                <li key={item.id} className="br-doc-item">
                  <span className="br-doc-check" aria-hidden="true">✓</span>
                  <span>{cleanLabel(item.text)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="br-doc-section">
          <h2 className="br-doc-h2">Exclusions &amp; Phase 2</h2>
          {exclusions.length === 0 ? (
            <p className="kn-muted">No exclusions or deferred items stated yet.</p>
          ) : (
            <ul className="br-doc-list">
              {exclusions.map((item) => (
                <li key={item.id} className="br-doc-item">
                  <span className="br-doc-dash" aria-hidden="true">—</span>
                  <span>
                    {cleanLabel(item.text)}
                    {item.scopeTag === 'Deferred' ? ' (deferred to Phase 2)' : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="br-doc-section">
          <h2 className="br-doc-h2">Open Decisions</h2>
          {openDecisions.length === 0 ? (
            <p className="kn-muted">No open decisions remaining.</p>
          ) : (
            <ul className="br-doc-list">
              {openDecisions.map((item) => (
                <li key={item.id} className="br-doc-item">
                  <span className="br-doc-q" aria-hidden="true">?</span>
                  <span>{cleanLabel(item.text)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="kn-stack">
      {defaultViewMode === 'document' && (
        <div className="br-underline-tabs" role="tablist" aria-label="Brief display mode">
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="br-underline-tab"
            onClick={() => setViewMode('document')}
          >
            Document
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'cards'}
            className={`br-underline-tab${viewMode === 'cards' ? ' is-active' : ''}`}
            onClick={() => setViewMode('cards')}
          >
            Scope Cards &amp; Linter
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'export'}
            className={`br-underline-tab${viewMode === 'export' ? ' is-active' : ''}`}
            onClick={() => setViewMode('export')}
          >
            Export
          </button>
        </div>
      )}
      <div className="linear-card kn-card-pad">
        <div className="kn-row-between">
          <div>
            <h2 className="kn-eyebrow">Project Brief Breakdown</h2>
            <p className="kn-muted" style={{ marginTop: '4px' }}>
              Review each scope area, adjust points, or add a "Builder guess, not confirmed" note separately from client quotes.
            </p>
          </div>
          <div className="kn-row-wrap">
            {viewMode === 'cards' && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={!hasInput}
                onClick={toggleAllCards}
              >
                {allExpanded ? 'Collapse all' : 'Expand all'}
              </button>
            )}
            <div className="kn-seg-bar" role="group" aria-label="Brief view mode">
              <button
                type="button"
                aria-pressed={viewMode === 'cards'}
                className={`kn-seg-btn${viewMode === 'cards' ? ' is-active' : ''}`}
                disabled={!hasInput}
                onClick={() => setViewMode('cards')}
              >
                Scope Cards
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'export'}
                className={`kn-seg-btn${viewMode === 'export' ? ' is-active' : ''}`}
                disabled={!hasInput}
                onClick={() => setViewMode('export')}
              >
                Export Preview
              </button>
            </div>
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={!hasInput}
              onClick={() => downloadTextFile('project-brief.txt', briefText)}
            >
              <DownloadIcon />
              <span>Export .txt</span>
            </button>
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={!hasInput}
              onClick={() => onCopyText('Project Brief', briefText)}
            >
              <CopyIcon />
              <span>Copy Brief</span>
            </button>
          </div>
        </div>
        <details className="kn-details" style={{ marginTop: '10px' }}>
          <summary className="kn-details-summary">
            Live edit linter active ({SUPPORTED_LINT_CONCEPT_GROUPS.length} concept groups)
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

      {!hasInput ? (
        <div className="linear-card kn-card-pad kn-stack-sm">
          <p className="kn-muted">
            Paste a client request on Review &amp; Quotes to populate the 6 scope cards.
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
      ) : viewMode === 'export' ? (
        <div className="linear-card kn-card-pad kn-stack-sm">
          <div className="kn-row-between">
            <h2 className="kn-eyebrow">Plain-Text Brief Export</h2>
            <div className="kn-row-wrap">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => downloadTextFile('project-brief.txt', briefText)}
              >
                <DownloadIcon />
                <span>Download</span>
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onCopyText('Project Brief', briefText)}
              >
                <CopyIcon />
                <span>Copy</span>
              </button>
            </div>
          </div>
          <pre
            className="kn-pre-export"
            tabIndex={0}
            role="region"
            aria-label="Plain-text brief export"
          >
            {briefText}
          </pre>
        </div>
      ) : (
        <div className="br-cards-grid">
          {[CARD_ORDER.slice(0, 3), CARD_ORDER.slice(3)].map((columnCardIds, colIdx) => (
            <div key={colIdx} className="br-cards-col">
              {columnCardIds.map((cardId) => {
                const card = analysis.cards[cardId];
                const isExpanded = Boolean(expandedCards[cardId]);
                const confirmedInCard = card.items.filter(
                  (i) => i.status === 'Confirmed' && i.provenance !== 'builder',
                ).length;
                const openInCard = card.items.filter(
                  (i) => i.status !== 'Confirmed' || i.provenance === 'builder',
                ).length;

                return (
                  <section
                    key={cardId}
                    className="br-scope-box"
                    data-readiness={card.readiness}
                    aria-label={card.title}
                  >
                    <h3 style={{ margin: 0 }}>
                      <button
                        ref={(el) => {
                          if (el) {
                            cardHeadRefs.current.set(cardId, el);
                          } else {
                            cardHeadRefs.current.delete(cardId);
                          }
                        }}
                        type="button"
                        className="br-box-head"
                        aria-expanded={isExpanded}
                        onClick={() => {
                          const willCollapse = isExpanded;
                          if (
                            willCollapse &&
                            editing &&
                            card.items.some((i) => i.id === editing.itemId)
                          ) {
                            setEditing(null);
                          }
                          setExpandedCards((prev) => ({
                            ...prev,
                            [cardId]: !prev[cardId],
                          }));
                        }}
                      >
                        <span className="br-box-top">
                          <StatusBadge visual={getCardReadinessVisual(card.readiness)} />
                          <ChevronIcon expanded={isExpanded} />
                        </span>
                        <span className="br-box-meta">
                          <span className="br-box-title-group">
                            <span className="br-box-icon">
                              <ScopeAreaIcon cardId={cardId} size={15} />
                            </span>
                            <span className="br-box-title">{card.title}</span>
                          </span>
                          <span className="br-box-count">
                            {formatCardStatusCounts(
                              confirmedInCard,
                              openInCard,
                              card.blockerReasons.length,
                            )}
                          </span>
                        </span>
                        {card.readiness === 'Empty' && (
                          <span className="br-box-hint">{nextActionHints[cardId]}</span>
                        )}
                        {card.blockerReasons.length > 0 && (
                          <span className="br-blocker-row">
                            {card.blockerReasons.map((reason, idx) => (
                              <span key={reason} className="br-blocker-chip">
                                {idx > 0 && <span className="sr-only">, </span>}
                                {reason}
                              </span>
                            ))}
                          </span>
                        )}
                      </button>
                    </h3>

                    {isExpanded && (
                      <div className="br-box-body">
                        {card.items.map((item) => {
                          const isEditing = editing?.itemId === item.id;
                          const msgLabel =
                            analysis.messages.find((m) => m.id === item.sourceMessageId)?.label ??
                            item.sourceMessageId;
                          const errId = `edit-err-${item.id}`;
                          const keptForItem = (analysis.keptLintWarnings ?? []).filter(
                            (kw) =>
                              kw.itemId === item.id ||
                              (!kw.itemId &&
                                kw.cardId === cardId &&
                                kw.editText.toLowerCase() === item.text.trim().toLowerCase()),
                          );

                          return (
                            <div key={item.id} className="kn-well">
                              <div className="kn-row-wrap">
                                <StatusBadge visual={getItemVisual(item)} />
                                <StatusBadge
                                  visual={getCalibrationVisual(classifyItemCalibration(item))}
                                />
                                {keptForItem.length > 0 && (
                                  <span className="badge-pill badge-pill-warning">
                                    Kept despite warning
                                  </span>
                                )}
                              </div>

                              <p style={{ marginTop: '8px', color: 'var(--text)', fontWeight: 500, fontSize: '0.9rem' }}>
                                {item.text}
                              </p>

                              {keptForItem.length > 0 && (
                                <p className="kn-caption" style={{ marginTop: '4px' }}>
                                  Warning audit: {keptForItem[keptForItem.length - 1].summary}
                                </p>
                              )}

                              {item.quote && (
                                <div className="kn-quote-cite">
                                  [{msgLabel}] Client said &ldquo;{item.quote}&rdquo;
                                  {item.quote.trim().toLowerCase() !== item.text.trim().toLowerCase()
                                    ? ` (mapped to: ${item.text})`
                                    : ''}
                                </div>
                              )}

                              {item.reason && (
                                <p className="kn-caption" style={{ marginTop: '6px' }}>
                                  {item.reason}
                                </p>
                              )}

                              {!isEditing && (
                                <div className="br-item-actions">
                                  <button
                                    ref={(el) => {
                                      if (el) {
                                        editBtnRefs.current.set(item.id, el);
                                      } else {
                                        editBtnRefs.current.delete(item.id);
                                      }
                                    }}
                                    type="button"
                                    className="btn-secondary btn-sm"
                                    aria-label={`Edit: ${item.text}`}
                                    onClick={() => startEdit(item)}
                                  >
                                    Edit
                                  </button>
                                </div>
                              )}

                              {isEditing && editing && (
                                <div
                                  className="kn-inline-editor"
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      e.stopPropagation();
                                      cancelEdit();
                                    }
                                  }}
                                >
                                  <label htmlFor={`edit-item-${item.id}`} className="kn-caption">
                                    Edit requirement (marked as your edit until confirmed by the client)
                                  </label>
                                  <input
                                    ref={editInputRef}
                                    id={`edit-item-${item.id}`}
                                    type="text"
                                    className="kn-input"
                                    value={editing.text}
                                    aria-invalid={editing.error ? true : undefined}
                                    aria-describedby={editing.error ? errId : undefined}
                                    onChange={(e) =>
                                      setEditing({
                                        ...editing,
                                        text: e.target.value,
                                        error: null,
                                      })
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        commitEdit();
                                      }
                                    }}
                                  />
                                  {editing.error && (
                                    <p id={errId} role="alert" className="kn-field-error">
                                      {editing.error}
                                    </p>
                                  )}
                                  <EditLintWarnings
                                    warnings={liveEditWarnings}
                                    dismissed={keptEditWarningKey === editingLintKey}
                                    onRevert={cancelEdit}
                                    onMoveToBuilderGuess={moveEditingToBuilderGuess}
                                    onKeepAnyway={() => {
                                      setKeptEditWarningKey(editingLintKey);
                                      if (onRecordKeptWarning && liveEditWarnings.length > 0) {
                                        onRecordKeptWarning({
                                          cardId: item.cardId,
                                          itemId: item.id,
                                          sourceLabel: 'Card edit',
                                          editText: editing.text.trim(),
                                          warningKinds: liveEditWarnings.map((w) => w.kind),
                                          summary: liveEditWarnings
                                            .map((w) => w.message)
                                            .join(' · '),
                                        });
                                      }
                                      editInputRef.current?.focus();
                                    }}
                                  />
                                  <div className="kn-row-wrap" style={{ alignItems: 'flex-end' }}>
                                    <div>
                                      <label htmlFor={`edit-status-${item.id}`} className="kn-caption" style={{ display: 'block', marginBottom: '4px' }}>
                                        Status
                                      </label>
                                      <select
                                        id={`edit-status-${item.id}`}
                                        className="kn-select"
                                        style={{ maxWidth: '100%' }}
                                        value={editing.status}
                                        onChange={(e) =>
                                          setEditing({
                                            ...editing,
                                            status: e.target.value as PointStatus,
                                          })
                                        }
                                      >
                                        <option value="Confirmed">Confirmed</option>
                                        <option value="Unclear">Unclear</option>
                                        <option value="Missing">Missing</option>
                                      </select>
                                    </div>

                                    {editing.status === 'Confirmed' && (
                                      <div>
                                        <label htmlFor={`edit-scope-${item.id}`} className="kn-caption" style={{ display: 'block', marginBottom: '4px' }}>
                                          Scope tag
                                        </label>
                                        <select
                                          id={`edit-scope-${item.id}`}
                                          className="kn-select"
                                          style={{ maxWidth: '100%' }}
                                          value={editing.scopeTag}
                                          onChange={(e) =>
                                            setEditing({
                                              ...editing,
                                              scopeTag: e.target.value as ScopeTag,
                                            })
                                          }
                                        >
                                          <option value="Included">Included</option>
                                          <option value="Excluded">Excluded</option>
                                          <option value="Deferred">Deferred (Phase 2)</option>
                                        </select>
                                      </div>
                                    )}

                                    <button
                                      type="button"
                                      className="btn-primary btn-sm"
                                      onClick={commitEdit}
                                    >
                                      Save Changes
                                    </button>
                                    <button
                                      type="button"
                                      className="btn-secondary btn-sm"
                                      onClick={cancelEdit}
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        <div className="kn-well br-box-guess">
                          <label htmlFor={`guess-${cardId}`} className="kn-caption" style={{ display: 'block', marginBottom: '6px' }}>
                            Builder guess, not confirmed (kept separate from client quotes · adds a confirmation question)
                          </label>
                          <input
                            ref={(el) => {
                              if (el) {
                                guessInputRefs.current.set(cardId, el);
                              } else {
                                guessInputRefs.current.delete(cardId);
                              }
                            }}
                            id={`guess-${cardId}`}
                            type="text"
                            className="kn-input"
                            value={card.builderGuess ?? ''}
                            onChange={(e) => onSetBuilderGuess(cardId, e.target.value)}
                            placeholder={`Add a builder guess (not confirmed) for ${card.title}...`}
                          />
                          {(() => {
                            const guessWarnings = card.builderGuess?.trim()
                              ? lintScopeEdit(card.builderGuess, analysis, {
                                  targetCardId: cardId,
                                  isBuilderGuess: true,
                                  customVagueWords,
                                })
                              : [];
                            return (
                              <EditLintWarnings
                                warnings={guessWarnings}
                                dismissed={keptGuessWarnings[cardId] === (card.builderGuess ?? '')}
                                revertLabel="Clear guess"
                                onRevert={() => {
                                  onSetBuilderGuess(cardId, '');
                                  setKeptGuessWarnings((prev) => {
                                    const next = { ...prev };
                                    delete next[cardId];
                                    return next;
                                  });
                                  guessInputRefs.current.get(cardId)?.focus();
                                }}
                                onKeepAnyway={() => {
                                  const text = (card.builderGuess ?? '').trim();
                                  setKeptGuessWarnings((prev) => ({
                                    ...prev,
                                    [cardId]: card.builderGuess ?? '',
                                  }));
                                  if (onRecordKeptWarning && text && guessWarnings.length > 0) {
                                    onRecordKeptWarning({
                                      cardId,
                                      sourceLabel: 'Builder guess',
                                      editText: text,
                                      warningKinds: guessWarnings.map((w) => w.kind),
                                      summary: guessWarnings
                                        .map((w) => w.message)
                                        .join(' · '),
                                    });
                                  }
                                  guessInputRefs.current.get(cardId)?.focus();
                                }}
                              />
                            );
                          })()}
                          {(analysis.keptLintWarnings ?? []).some(
                            (kw) =>
                              kw.cardId === cardId &&
                              !card.items.some((item) => item.id === kw.itemId),
                          ) && (
                            <div className="kn-caption" style={{ marginTop: '6px' }}>
                              {(analysis.keptLintWarnings ?? [])
                                .filter(
                                  (kw) =>
                                    kw.cardId === cardId &&
                                    !card.items.some((item) => item.id === kw.itemId),
                                )
                                .map((kw) => (
                                  <div key={kw.id}>
                                    Kept despite warning ({kw.sourceLabel ?? 'Edit'}): &ldquo;{kw.editText}&rdquo;
                                  </div>
                                ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
