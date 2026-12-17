import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CARD_ORDER,
  CARD_TITLES,
  formatChecklistForCopy,
  lintChecklistDismissal,
  lintScopeEdit,
} from '../engine/index.ts';
import type { BriefAnalysis, CardId, ChecklistItem } from '../engine/index.ts';
import { downloadTextFile } from './clipboardExport.ts';
import { EditLintWarnings } from './EditLintWarnings.tsx';
import { CopyIcon, DownloadIcon } from './Icons.tsx';
import { StatusBadge } from './StatusBadge.tsx';
import { getChecklistVisual } from './statusMeta.ts';
import type { KnockTabId } from './types.ts';

interface ChecklistTabProps {
  hasInput: boolean;
  analysis: BriefAnalysis;
  onToggleItem: (checklistId: string) => void;
  onEditItem: (checklistId: string, text: string) => void;
  onAddItem: (cardId: CardId, text: string) => void;
  onRemoveItem: (checklistId: string) => void;
  onMoveToBuilderGuess?: (cardId: CardId, guessText: string) => void;
  onCopyText: (label: string, text: string) => void;
  onSwitchTab: (tab: KnockTabId) => void;
}

function sourceItemIdForChecklistRow(row: ChecklistItem): string | undefined {
  const origin = row.editedFromItemId ?? row.id;
  return origin.startsWith('chk-') && !origin.startsWith('chk-user-')
    ? origin.slice(4)
    : undefined;
}

export function ChecklistTab({
  hasInput,
  analysis,
  onToggleItem,
  onEditItem,
  onAddItem,
  onRemoveItem,
  onMoveToBuilderGuess,
  onCopyText,
  onSwitchTab,
}: ChecklistTabProps) {
  const [viewMode, setViewMode] = useState<'list' | 'export'>('list');
  const [newTaskText, setNewTaskText] = useState('');
  const [newTaskError, setNewTaskError] = useState<string | null>(null);
  const [newTaskCard, setNewTaskCard] = useState<CardId>('features');
  const [keptAddWarningKey, setKeptAddWarningKey] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [keptEditWarningKey, setKeptEditWarningKey] = useState<string | null>(null);
  const [pendingDismissId, setPendingDismissId] = useState<string | null>(null);

  const editInputRef = useRef<HTMLInputElement | null>(null);
  const newTaskInputRef = useRef<HTMLInputElement | null>(null);
  const deliverablesHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const editBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const restoreEditFocusIdRef = useRef<string | null>(null);

  const checklistCopy = formatChecklistForCopy(analysis);
  const completedCount = analysis.checklist.filter((c) => c.checked).length;

  const editingRow = editingId
    ? analysis.checklist.find((r) => r.id === editingId)
    : undefined;
  const editWarningKey = editingRow ? `${editingRow.id}:${draftText}` : '';
  const liveRowWarnings = useMemo(() => {
    if (!editingRow || !draftText.trim()) {
      return [];
    }
    return lintScopeEdit(draftText, analysis, {
      targetCardId: editingRow.cardId,
      editingItemId: sourceItemIdForChecklistRow(editingRow),
      isBuilderGuess: false,
    });
  }, [analysis, draftText, editingRow]);

  const addWarningKey = `${newTaskCard}:${newTaskText}`;
  const liveAddWarnings = useMemo(() => {
    if (!hasInput || !newTaskText.trim()) {
      return [];
    }
    return lintScopeEdit(newTaskText, analysis, {
      targetCardId: newTaskCard,
      isBuilderGuess: false,
    });
  }, [analysis, hasInput, newTaskCard, newTaskText]);

  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
    } else if (restoreEditFocusIdRef.current) {
      const targetId = restoreEditFocusIdRef.current;
      restoreEditFocusIdRef.current = null;
      const direct = editBtnRefs.current.get(targetId);
      if (direct) {
        direct.focus();
      } else {
        const editedRow = analysis.checklist.find(
          (c) => c.editedFromItemId === targetId,
        );
        if (editedRow && editBtnRefs.current.get(editedRow.id)) {
          editBtnRefs.current.get(editedRow.id)?.focus();
        } else {
          deliverablesHeadingRef.current?.focus();
        }
      }
    }
  }, [editingId, analysis.checklist]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskText.trim()) {
      setNewTaskError('Enter a task description before adding.');
      newTaskInputRef.current?.focus();
      return;
    }
    onAddItem(newTaskCard, newTaskText);
    setNewTaskText('');
    setNewTaskError(null);
    setKeptAddWarningKey(null);
  };

  const commitEdit = (id: string) => {
    if (!draftText.trim()) {
      setEditError('Task description cannot be empty.');
      editInputRef.current?.focus();
      return;
    }
    restoreEditFocusIdRef.current = id;
    onEditItem(id, draftText);
    setEditingId(null);
    setEditError(null);
    setKeptEditWarningKey(null);
  };

  const cancelEdit = () => {
    if (editingId) {
      restoreEditFocusIdRef.current = editingId;
    }
    setEditingId(null);
    setEditError(null);
    setKeptEditWarningKey(null);
  };

  const handleRequestRemove = (row: ChecklistItem) => {
    const dismissalWarning = lintChecklistDismissal(row, analysis);
    if (dismissalWarning && pendingDismissId !== row.id) {
      setPendingDismissId(row.id);
      return;
    }
    setPendingDismissId(null);
    onRemoveItem(row.id);
    queueMicrotask(() => deliverablesHeadingRef.current?.focus());
  };

  return (
    <div className="kn-stack">
      <div className="linear-card kn-card-pad">
        <div className="kn-row-between">
          <div>
            <h2 className="kn-eyebrow">Deliverables Checklist</h2>
            <p className="kn-muted" style={{ marginTop: '4px' }}>
              {hasInput
                ? `${completedCount} of ${analysis.checklist.length} completed · Open items stay marked To be confirmed.`
                : '0 of 0 completed · Paste a client request to populate deliverables.'}
            </p>
          </div>
          <div className="kn-row-wrap">
            <div className="kn-seg-bar" role="group" aria-label="Checklist view mode">
              <button
                type="button"
                aria-pressed={viewMode === 'list'}
                className={`kn-seg-btn${viewMode === 'list' ? ' is-active' : ''}`}
                disabled={!hasInput}
                onClick={() => setViewMode('list')}
              >
                Interactive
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
              onClick={() => downloadTextFile('deliverables-checklist.txt', checklistCopy)}
            >
              <DownloadIcon />
              <span>Export .txt</span>
            </button>
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={!hasInput}
              onClick={() => onCopyText('Deliverables Checklist', checklistCopy)}
            >
              <CopyIcon />
              <span>Copy Checklist</span>
            </button>
          </div>
        </div>
      </div>

      {!hasInput ? (
        <div className="linear-card kn-card-pad kn-stack-sm">
          <h2 className="kn-eyebrow">Deliverables (0)</h2>
          <p className="kn-muted">
            Paste a client request on Review &amp; Quotes first to generate confirmed deliverables and open items.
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
            <h2 className="kn-eyebrow">Formatted Checklist Export</h2>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => downloadTextFile('deliverables-checklist.txt', checklistCopy)}
            >
              <DownloadIcon />
              <span>Download</span>
            </button>
          </div>
          <pre
            className="kn-pre-export"
            tabIndex={0}
            role="region"
            aria-label="Formatted checklist export"
          >
            {checklistCopy}
          </pre>
        </div>
      ) : (
        <div className="kn-split-grid">
          <div className="linear-card kn-card-pad kn-stack-sm">
            <h2
              ref={deliverablesHeadingRef}
              tabIndex={-1}
              className="kn-eyebrow"
            >
              Deliverables ({analysis.checklist.length})
            </h2>

            {analysis.checklist.map((row) => {
              const editErrId = `chk-edit-err-${row.id}`;
              const dismissalWarning =
                pendingDismissId === row.id
                  ? lintChecklistDismissal(row, analysis)
                  : null;
              return (
                <div key={row.id} className="kn-well">
                  <div className="kn-row-between" style={{ marginBottom: '8px' }}>
                    <span className="kn-row-wrap">
                      <span className="tag-neutral">{CARD_TITLES[row.cardId]}</span>
                      <StatusBadge visual={getChecklistVisual(row)} />
                    </span>
                    <span className="kn-row-wrap">
                      <button
                        ref={(el) => {
                          if (el) {
                            editBtnRefs.current.set(row.id, el);
                          } else {
                            editBtnRefs.current.delete(row.id);
                          }
                        }}
                        type="button"
                        className="btn-secondary btn-sm"
                        aria-label={`Edit: ${row.text}`}
                        onClick={() => {
                          setEditingId(row.id);
                          setDraftText(row.text);
                          setEditError(null);
                          setKeptEditWarningKey(null);
                          setPendingDismissId(null);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm btn-danger-quiet"
                        aria-label={`Remove: ${row.text}`}
                        onClick={() => handleRequestRemove(row)}
                      >
                        Remove
                      </button>
                    </span>
                  </div>

                  {dismissalWarning && (
                    <EditLintWarnings
                      warnings={[dismissalWarning]}
                      revertLabel="Keep item"
                      keepAnywayLabel="Remove anyway"
                      onRevert={() => setPendingDismissId(null)}
                      onKeepAnyway={() => {
                        setPendingDismissId(null);
                        onRemoveItem(row.id);
                        queueMicrotask(() =>
                          deliverablesHeadingRef.current?.focus(),
                        );
                      }}
                    />
                  )}

                  {editingId === row.id ? (
                    <div
                      className="kn-inline-editor"
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation();
                          cancelEdit();
                        }
                      }}
                    >
                      <label htmlFor={`chk-edit-input-${row.id}`} className="kn-caption">
                        Task description
                      </label>
                      <input
                        ref={editInputRef}
                        id={`chk-edit-input-${row.id}`}
                        type="text"
                        className="kn-input"
                        value={draftText}
                        aria-invalid={editError ? true : undefined}
                        aria-describedby={editError ? editErrId : undefined}
                        onChange={(e) => {
                          setDraftText(e.target.value);
                          setEditError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitEdit(row.id);
                          }
                        }}
                      />
                      {editError && (
                        <p id={editErrId} role="alert" className="kn-field-error">
                          {editError}
                        </p>
                      )}
                      <EditLintWarnings
                        warnings={liveRowWarnings}
                        dismissed={keptEditWarningKey === editWarningKey}
                        onRevert={cancelEdit}
                        onMoveToBuilderGuess={
                          onMoveToBuilderGuess
                            ? () => {
                                onMoveToBuilderGuess(row.cardId, draftText.trim());
                                cancelEdit();
                              }
                            : undefined
                        }
                        onKeepAnyway={() => setKeptEditWarningKey(editWarningKey)}
                      />
                      <div className="kn-row-wrap">
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          onClick={() => commitEdit(row.id)}
                        >
                          Save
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
                  ) : (
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '10px',
                        minHeight: '24px',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={row.checked}
                        onChange={() => onToggleItem(row.id)}
                        style={{
                          marginTop: '3px',
                          width: '18px',
                          height: '18px',
                          flexShrink: 0,
                          accentColor: '#5e6ad2',
                        }}
                      />
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          fontSize: '0.88rem',
                          color: row.checked ? 'var(--text-faint)' : '#f7f9fa',
                          textDecoration: row.checked ? 'line-through' : 'none',
                        }}
                      >
                        {row.text}
                      </span>
                    </label>
                  )}

                  {row.quote && (
                    <div className="kn-quote-cite">"{row.quote}"</div>
                  )}
                </div>
              );
            })}
          </div>

          <form className="linear-card kn-card-pad kn-stack-sm" onSubmit={handleAdd}>
            <h2 className="kn-eyebrow">Add Custom Task</h2>
            <p className="kn-caption">
              Custom tasks stay labeled as your notes until confirmed by the client.
            </p>
            <div>
              <label htmlFor="kn-add-card" className="kn-caption" style={{ display: 'block', marginBottom: '4px' }}>
                Scope Area
              </label>
              <select
                id="kn-add-card"
                className="kn-select"
                value={newTaskCard}
                onChange={(e) => setNewTaskCard(e.target.value as CardId)}
              >
                {CARD_ORDER.map((id) => (
                  <option key={id} value={id}>
                    {CARD_TITLES[id]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="kn-add-task" className="kn-caption" style={{ display: 'block', marginBottom: '4px' }}>
                Task Description
              </label>
              <input
                ref={newTaskInputRef}
                id="kn-add-task"
                type="text"
                className="kn-input"
                value={newTaskText}
                aria-invalid={newTaskError ? true : undefined}
                aria-describedby={newTaskError ? 'kn-add-task-err' : undefined}
                onChange={(e) => {
                  setNewTaskText(e.target.value);
                  setNewTaskError(null);
                }}
                placeholder="Enter a deliverable or verification task..."
              />
              {newTaskError && (
                <p id="kn-add-task-err" role="alert" className="kn-field-error">
                  {newTaskError}
                </p>
              )}
              <EditLintWarnings
                warnings={liveAddWarnings}
                dismissed={keptAddWarningKey === addWarningKey}
                revertLabel="Clear draft"
                onRevert={() => {
                  setNewTaskText('');
                  setKeptAddWarningKey(null);
                }}
                onMoveToBuilderGuess={
                  onMoveToBuilderGuess && newTaskText.trim()
                    ? () => {
                        onMoveToBuilderGuess(newTaskCard, newTaskText.trim());
                        setNewTaskText('');
                        setKeptAddWarningKey(null);
                      }
                    : undefined
                }
                onKeepAnyway={() => setKeptAddWarningKey(addWarningKey)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn-primary btn-sm">
                Add Task
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
