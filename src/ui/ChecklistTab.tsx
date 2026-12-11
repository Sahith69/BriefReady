import { useState } from 'react';
import {
  CARD_ORDER,
  CARD_TITLES,
  formatChecklistForCopy,
} from '../engine/index.ts';
import type { BriefAnalysis, CardId } from '../engine/index.ts';
import { downloadTextFile } from './clipboardExport.ts';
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
  onCopyText: (label: string, text: string) => void;
  onSwitchTab: (tab: KnockTabId) => void;
}

export function ChecklistTab({
  hasInput,
  analysis,
  onToggleItem,
  onEditItem,
  onAddItem,
  onRemoveItem,
  onCopyText,
  onSwitchTab,
}: ChecklistTabProps) {
  const [viewMode, setViewMode] = useState<'list' | 'export'>('list');
  const [newTaskText, setNewTaskText] = useState('');
  const [newTaskCard, setNewTaskCard] = useState<CardId>('features');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');

  const checklistCopy = formatChecklistForCopy(analysis);
  const completedCount = analysis.checklist.filter((c) => c.checked).length;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskText.trim()) {
      return;
    }
    onAddItem(newTaskCard, newTaskText);
    setNewTaskText('');
  };

  const commitEdit = (id: string) => {
    if (!draftText.trim()) {
      return;
    }
    onEditItem(id, draftText);
    setEditingId(null);
  };

  return (
    <div className="kn-stack">
      <div className="linear-card kn-card-pad">
        <div className="kn-row-between">
          <div>
            <div className="kn-eyebrow">Deliverables Checklist</div>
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
                className={`kn-seg-btn${viewMode === 'list' ? ' is-active' : ''}`}
                disabled={!hasInput}
                onClick={() => setViewMode('list')}
              >
                Interactive
              </button>
              <button
                type="button"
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
          <span className="kn-eyebrow">Deliverables (0)</span>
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
            <span className="kn-eyebrow">Formatted Checklist Export</span>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => downloadTextFile('deliverables-checklist.txt', checklistCopy)}
            >
              <DownloadIcon />
              <span>Download</span>
            </button>
          </div>
          <pre className="kn-pre-export" tabIndex={0}>
            {checklistCopy}
          </pre>
        </div>
      ) : (
        <div className="kn-split-grid">
          <div className="linear-card kn-card-pad kn-stack-sm">
            <span className="kn-eyebrow">Deliverables ({analysis.checklist.length})</span>

            {analysis.checklist.map((row) => (
              <div key={row.id} className="kn-well">
                <div className="kn-row-between" style={{ marginBottom: '8px' }}>
                  <span className="kn-row-wrap">
                    <span className="tag-neutral">{CARD_TITLES[row.cardId]}</span>
                    <StatusBadge visual={getChecklistVisual(row)} />
                  </span>
                  <span className="kn-row-wrap">
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => {
                        setEditingId(row.id);
                        setDraftText(row.text);
                      }}
                    >
                      Edit
                    </button>
                    {row.provenance === 'builder' && (
                      <button
                        type="button"
                        className="btn-secondary btn-sm btn-danger-quiet"
                        onClick={() => onRemoveItem(row.id)}
                      >
                        Remove
                      </button>
                    )}
                  </span>
                </div>

                {editingId === row.id ? (
                  <div className="kn-inline-editor">
                    <input
                      aria-label="Edit task description"
                      type="text"
                      className="kn-input"
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitEdit(row.id);
                        } else if (e.key === 'Escape') {
                          setEditingId(null);
                        }
                      }}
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
                        onClick={() => setEditingId(null)}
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
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={row.checked}
                      onChange={() => onToggleItem(row.id)}
                      style={{
                        marginTop: '4px',
                        width: '16px',
                        height: '16px',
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
            ))}
          </div>

          <form className="linear-card kn-card-pad kn-stack-sm" onSubmit={handleAdd}>
            <span className="kn-eyebrow">Add Custom Task</span>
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
                id="kn-add-task"
                type="text"
                className="kn-input"
                value={newTaskText}
                onChange={(e) => setNewTaskText(e.target.value)}
                placeholder="e.g., Verify responsive layout on mobile Safari"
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
