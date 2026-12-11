import { useEffect, useRef, useState } from 'react';
import { CARD_ORDER, formatBriefForCopy } from '../engine/index.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  ItemPatch,
  PointStatus,
  ScopeTag,
} from '../engine/index.ts';
import { downloadTextFile } from './clipboardExport.ts';
import { ChevronIcon, CopyIcon, DownloadIcon, ScopeAreaIcon } from './Icons.tsx';
import { StatusBadge } from './StatusBadge.tsx';
import { getCardReadinessVisual, getItemVisual } from './statusMeta.ts';
import type { KnockTabId } from './types.ts';

interface BriefCardsTabProps {
  hasInput: boolean;
  analysis: BriefAnalysis;
  onUpdateItem: (itemId: string, patch: ItemPatch) => void;
  onSetBuilderGuess: (cardId: CardId, guessText: string) => void;
  onCopyText: (label: string, text: string) => void;
  onSwitchTab: (tab: KnockTabId) => void;
}

interface EditingItemState {
  itemId: string;
  text: string;
  status: PointStatus;
  scopeTag: ScopeTag;
  error: string | null;
}

export function BriefCardsTab({
  hasInput,
  analysis,
  onUpdateItem,
  onSetBuilderGuess,
  onCopyText,
  onSwitchTab,
}: BriefCardsTabProps) {
  const [viewMode, setViewMode] = useState<'cards' | 'export'>('cards');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<EditingItemState | null>(null);

  const editInputRef = useRef<HTMLInputElement | null>(null);
  const editBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const restoreFocusIdRef = useRef<string | null>(null);

  const briefText = formatBriefForCopy(analysis);
  const allCollapsed = CARD_ORDER.every((id) => collapsed[id] ?? false);

  const toggleAllCards = () => {
    const nextState = !allCollapsed;
    const next: Record<string, boolean> = {};
    for (const id of CARD_ORDER) {
      next[id] = nextState;
    }
    setCollapsed(next);
  };

  useEffect(() => {
    if (editing?.itemId) {
      editInputRef.current?.focus();
    } else if (restoreFocusIdRef.current) {
      const targetId = restoreFocusIdRef.current;
      restoreFocusIdRef.current = null;
      editBtnRefs.current.get(targetId)?.focus();
    }
  }, [editing?.itemId]);

  const startEdit = (item: BriefItem) => {
    setEditing({
      itemId: item.id,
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
    }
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

  return (
    <div className="kn-stack">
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
                {allCollapsed ? 'Expand all' : 'Collapse all'}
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
          {CARD_ORDER.map((cardId) => {
            const card = analysis.cards[cardId];
            const isCollapsed = collapsed[cardId] ?? false;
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
                    type="button"
                    className="br-box-head"
                    aria-expanded={!isCollapsed}
                    onClick={() =>
                      setCollapsed((prev) => ({ ...prev, [cardId]: !isCollapsed }))
                    }
                  >
                    <span className="br-box-top">
                      <span className="kn-row-wrap">
                        <span className="br-box-icon">
                          <ScopeAreaIcon cardId={cardId} />
                        </span>
                        <StatusBadge visual={getCardReadinessVisual(card.readiness)} />
                      </span>
                      <span className="kn-caption" style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <ChevronIcon expanded={!isCollapsed} />
                      </span>
                    </span>
                    <span className="br-box-meta">
                      <span className="br-box-title">{card.title}</span>
                      <span className="kn-caption font-mono">
                        {confirmedInCard} confirmed · {openInCard} open
                      </span>
                    </span>
                  </button>
                </h3>

                {!isCollapsed && (
                  <div className="br-box-body">
                    {card.blockerReasons.length > 0 && (
                      <div className="kn-caption">
                        Open dependencies: <span style={{ color: 'var(--amber-fg)' }}>{card.blockerReasons.join(' · ')}</span>
                      </div>
                    )}

                    {card.items.map((item) => {
                      const isEditing = editing?.itemId === item.id;
                      const msgLabel =
                        analysis.messages.find((m) => m.id === item.sourceMessageId)?.label ??
                        item.sourceMessageId;
                      const errId = `edit-err-${item.id}`;

                      return (
                        <div key={item.id} className="kn-well">
                          <div className="kn-row-between">
                            <StatusBadge visual={getItemVisual(item)} />
                            {!isEditing && (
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
                            )}
                          </div>

                          <p style={{ marginTop: '8px', color: '#f7f9fa', fontWeight: 500, fontSize: '0.9rem' }}>
                            {item.text}
                          </p>

                          {item.quote && (
                            <div className="kn-quote-cite">
                              [{msgLabel}] "{item.quote}"
                            </div>
                          )}

                          {item.reason && (
                            <p className="kn-caption" style={{ marginTop: '6px' }}>
                              {item.reason}
                            </p>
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
                              <div className="kn-row-wrap" style={{ alignItems: 'flex-end' }}>
                                <div>
                                  <label htmlFor={`edit-status-${item.id}`} className="kn-caption" style={{ display: 'block', marginBottom: '4px' }}>
                                    Status
                                  </label>
                                  <select
                                    id={`edit-status-${item.id}`}
                                    className="kn-select"
                                    style={{ width: 'auto' }}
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
                                      style={{ width: 'auto' }}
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
                        id={`guess-${cardId}`}
                        type="text"
                        className="kn-input"
                        value={card.builderGuess ?? ''}
                        onChange={(e) => onSetBuilderGuess(cardId, e.target.value)}
                        placeholder={`Add a builder guess (not confirmed) for ${card.title}...`}
                      />
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
