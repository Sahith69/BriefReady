import { useEffect, useRef, useState } from 'react';
import {
  CARD_ORDER,
  SAMPLE_REQUESTS,
  addChecklistItem,
  analyzeBriefRequest,
  applyClientReply,
  editChecklistItem,
  formatBriefForCopy,
  formatQuestionsForCopy,
  removeChecklistItem,
  resolveAmbiguousMatch,
  resolveScopeConflict,
  setCardBuilderGuess,
  toggleChecklistItem,
  updateBriefItem,
} from '../engine/index.ts';
import type { BriefAnalysis, CardId, ItemPatch } from '../engine/index.ts';
import { BriefCardsTab } from './BriefCardsTab.tsx';
import { ChecklistTab } from './ChecklistTab.tsx';
import { copyPlainText } from './clipboardExport.ts';
import {
  CheckSquareIcon,
  CopyIcon,
  FileTextIcon,
  LayersIcon,
  PlusIcon,
  SendIcon,
  ShieldCheckIcon,
} from './Icons.tsx';
import { RepliesTab } from './RepliesTab.tsx';
import { RequestReviewTab } from './RequestReviewTab.tsx';
import {
  clearSavedWorkspace,
  loadSavedWorkspace,
  saveWorkspace,
} from './storage.ts';
import type { KnockTabId } from './types.ts';

interface NavTabDef {
  id: KnockTabId;
  label: string;
  shortLabel: string;
}

const NAV_TABS: NavTabDef[] = [
  { id: 'review', label: 'Review & Quotes', shortLabel: 'Review' },
  { id: 'brief', label: 'Brief & Cards', shortLabel: 'Brief' },
  { id: 'checklist', label: 'Checklist', shortLabel: 'Tasks' },
  { id: 'replies', label: 'Questions & Replies', shortLabel: 'Replies' },
];

function hasWorkspaceContent(rawText: string, analysis: BriefAnalysis): boolean {
  return (
    rawText.trim().length > 0 ||
    analysis.messages.length > 1 ||
    analysis.items.some((i) => i.provenance === 'builder') ||
    CARD_ORDER.some((id) => Boolean(analysis.cards[id].builderGuess?.trim())) ||
    analysis.checklist.some((c) => c.provenance === 'builder')
  );
}

function createInitialState(): { rawText: string; analysis: BriefAnalysis } {
  const saved = loadSavedWorkspace();
  if (saved && hasWorkspaceContent(saved.rawText, saved.analysis)) {
    return saved;
  }
  return {
    rawText: '',
    analysis: analyzeBriefRequest(''),
  };
}

export function AppShell() {
  const [initialState] = useState(createInitialState);
  const [rawText, setRawText] = useState(initialState.rawText);
  const [analysis, setAnalysis] = useState<BriefAnalysis>(initialState.analysis);
  const [activeTab, setActiveTab] = useState<KnockTabId>('review');
  const [toast, setToast] = useState<string | null>(null);
  const [infoModal, setInfoModal] = useState<'privacy' | 'how' | null>(null);
  const howBtnRef = useRef<HTMLButtonElement | null>(null);
  const privacyBtnRef = useRef<HTMLButtonElement | null>(null);
  const modalCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const modalDoneBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastModalKindRef = useRef<'privacy' | 'how' | null>(null);

  const hasActiveWorkspace = hasWorkspaceContent(rawText, analysis);

  useEffect(() => {
    if (!hasActiveWorkspace) {
      clearSavedWorkspace();
      return;
    }
    saveWorkspace({ rawText, analysis });
  }, [rawText, analysis, hasActiveWorkspace]);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (infoModal) {
      lastModalKindRef.current = infoModal;
      modalCloseBtnRef.current?.focus();
      const handleKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setInfoModal(null);
        }
      };
      window.addEventListener('keydown', handleKey);
      return () => window.removeEventListener('keydown', handleKey);
    }

    if (lastModalKindRef.current === 'how') {
      howBtnRef.current?.focus();
      lastModalKindRef.current = null;
    } else if (lastModalKindRef.current === 'privacy') {
      privacyBtnRef.current?.focus();
      lastModalKindRef.current = null;
    }
  }, [infoModal]);

  const handleChangeRawText = (nextText: string) => {
    if (!nextText.trim()) {
      clearSavedWorkspace();
    }
    setRawText(nextText);
    setAnalysis(analyzeBriefRequest(nextText));
  };

  const handleSelectSample = (sampleId: string) => {
    const sample = SAMPLE_REQUESTS.find((s) => s.id === sampleId);
    if (!sample) {
      return;
    }
    setRawText(sample.requestText);
    setAnalysis(analyzeBriefRequest(sample.requestText));
  };

  const handleNewBrief = () => {
    clearSavedWorkspace();
    setRawText('');
    setAnalysis(analyzeBriefRequest(''));
    setActiveTab('review');
    setToast('Started a fresh blank brief.');
  };

  const handleCopyText = async (label: string, text: string) => {
    const ok = await copyPlainText(text);
    setToast(
      ok
        ? `Copied ${label} to clipboard.`
        : `Clipboard blocked — copy ${label} from Export Preview.`,
    );
  };

  const confirmedCount = hasActiveWorkspace
    ? analysis.items.filter(
        (i) => i.status === 'Confirmed' && i.provenance !== 'builder',
      ).length
    : 0;
  const unclearCount = hasActiveWorkspace
    ? analysis.items.filter((i) => i.status === 'Unclear').length
    : 0;
  const missingCount = hasActiveWorkspace
    ? analysis.items.filter((i) => i.status === 'Missing').length
    : 0;
  const settledCardCount = hasActiveWorkspace
    ? CARD_ORDER.filter((id) => analysis.cards[id].readiness === 'Settled').length
    : 0;
  const openConflictCount = hasActiveWorkspace
    ? analysis.conflicts.filter((c) => !c.resolvedAction).length
    : 0;

  const gateHeadline = !hasActiveWorkspace
    ? 'Paste a client request to extract confirmed requirements, highlight quotes, and surface open questions.'
    : openConflictCount > 0
      ? `${openConflictCount} contradictory client update(s) need review before locking scope.`
      : settledCardCount === CARD_ORDER.length
        ? 'All 6 scope areas have confirmed direction backed by verbatim client quotes.'
        : 'Client wording matched to verbatim quotes. Unclear wording and missing decisions stay separate until confirmed.';

  const countForTab = (id: KnockTabId): number => {
    if (!hasActiveWorkspace) {
      return 0;
    }
    switch (id) {
      case 'review':
        return unclearCount;
      case 'brief':
        return confirmedCount;
      case 'checklist':
        return analysis.checklist.length;
      case 'replies':
        return analysis.questions.length;
    }
  };

  const iconForTab = (id: KnockTabId) => {
    switch (id) {
      case 'review':
        return <FileTextIcon />;
      case 'brief':
        return <LayersIcon />;
      case 'checklist':
        return <CheckSquareIcon />;
      case 'replies':
        return <SendIcon />;
    }
  };

  return (
    <div className="kn-shell">
      {/* Slim Left Rail (Desktop) */}
      <aside className="kn-rail" aria-label="Workspace navigation">
        <div className="kn-rail-head">
          <a href="#main-workspace" className="kn-brand">
            BriefReady
          </a>
          <button
            type="button"
            className="btn-secondary btn-sm"
            style={{ height: '26px', padding: '0 8px' }}
            onClick={handleNewBrief}
            title="Start a new brief"
          >
            <PlusIcon size={13} />
            <span>New</span>
          </button>
        </div>

        <nav className="kn-rail-nav" aria-label="Primary tabs">
          {NAV_TABS.map((tab) => {
            const isSelected = activeTab === tab.id;
            const count = countForTab(tab.id);
            const hasConflictAlert = tab.id === 'replies' && openConflictCount > 0;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isSelected ? 'page' : undefined}
                className={`kn-nav-btn${isSelected ? ' is-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                <span className="kn-nav-label">
                  {iconForTab(tab.id)}
                  <span>{tab.label}</span>
                </span>
                <span className={`kn-nav-count${hasConflictAlert ? ' is-alert' : ''}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="kn-rail-foot">
          <div className="kn-row-wrap" style={{ color: 'var(--emerald-fg)' }}>
            <ShieldCheckIcon size={14} />
            <span>Stays in browser · No server</span>
          </div>
          <div className="font-mono">{settledCardCount}/6 scope cards settled</div>
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={!hasActiveWorkspace}
            onClick={() =>
              handleCopyText('Project Brief', formatBriefForCopy(analysis))
            }
          >
            <CopyIcon />
            <span>Copy Brief</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main id="main-workspace" className="kn-main">
        {/* Mobile Header */}
        <header className="kn-mobile-header">
          <span className="kn-brand">BriefReady</span>
          <div className="kn-row-wrap">
            <span className="font-mono kn-caption">
              {settledCardCount}/6 settled
            </span>
            <button
              type="button"
              className="btn-secondary btn-sm"
              style={{ height: '26px', padding: '0 8px' }}
              onClick={handleNewBrief}
            >
              New
            </button>
          </div>
        </header>

        <div className="kn-canvas">
          {/* Top Scope Status Banner */}
          <section className="linear-card kn-card-pad" aria-label="Scope verification summary">
            <div className="kn-row-between" style={{ alignItems: 'center' }}>
              <div style={{ flex: '1 1 320px', maxWidth: '560px' }}>
                <div className="kn-eyebrow">Scope Review</div>
                <p
                  style={{
                    fontSize: '0.98rem',
                    fontWeight: 500,
                    color: '#ffffff',
                    marginTop: '4px',
                    lineHeight: 1.5,
                  }}
                >
                  {gateHeadline}
                </p>
              </div>
              <div className="kn-row-wrap">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={!hasActiveWorkspace}
                  onClick={() =>
                    handleCopyText('Client Questions', formatQuestionsForCopy(analysis))
                  }
                >
                  <CopyIcon />
                  <span>Copy Questions</span>
                </button>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  disabled={!hasActiveWorkspace}
                  onClick={() =>
                    handleCopyText('Project Brief', formatBriefForCopy(analysis))
                  }
                >
                  <CopyIcon />
                  <span>Copy Brief</span>
                </button>
              </div>
            </div>
          </section>

          {/* 4-Tile Mono Summary Strip */}
          <section className="kn-stats-grid" aria-label="Scope counts">
            <div className="kn-stat-tile">
              <div className="kn-stat-val" style={{ color: 'var(--emerald-fg)' }}>
                {confirmedCount}
              </div>
              <div className="kn-stat-label">Confirmed by quote</div>
            </div>
            <div className="kn-stat-tile">
              <div className="kn-stat-val" style={{ color: 'var(--amber-fg)' }}>
                {unclearCount}
              </div>
              <div className="kn-stat-label">Unclear wording</div>
            </div>
            <div className="kn-stat-tile">
              <div className="kn-stat-val" style={{ color: 'var(--neutral-fg)' }}>
                {missingCount}
              </div>
              <div className="kn-stat-label">Missing decisions</div>
            </div>
            <div className="kn-stat-tile">
              <div
                className="kn-stat-val"
                style={{ color: openConflictCount > 0 ? 'var(--rose-fg)' : '#ffffff' }}
              >
                {openConflictCount > 0 ? openConflictCount : `${settledCardCount}/6`}
              </div>
              <div className="kn-stat-label">
                {openConflictCount > 0 ? 'Open conflicts' : 'Areas settled'}
              </div>
            </div>
          </section>

          {/* Active Workspace View */}
          {activeTab === 'review' && (
            <RequestReviewTab
              rawText={rawText}
              hasInput={hasActiveWorkspace}
              analysis={analysis}
              onChangeRawText={handleChangeRawText}
              onSelectSample={handleSelectSample}
              onPickAmbiguousMatch={(itemId, matchIndex) =>
                setAnalysis((prev) => resolveAmbiguousMatch(prev, itemId, matchIndex))
              }
              onSwitchTab={setActiveTab}
            />
          )}

          {activeTab === 'brief' && (
            <BriefCardsTab
              hasInput={hasActiveWorkspace}
              analysis={analysis}
              onUpdateItem={(itemId: string, patch: ItemPatch) =>
                setAnalysis((prev) => updateBriefItem(prev, itemId, patch))
              }
              onSetBuilderGuess={(cardId: CardId, guessText: string) =>
                setAnalysis((prev) => setCardBuilderGuess(prev, cardId, guessText))
              }
              onCopyText={handleCopyText}
              onSwitchTab={setActiveTab}
            />
          )}

          {activeTab === 'checklist' && (
            <ChecklistTab
              hasInput={hasActiveWorkspace}
              analysis={analysis}
              onToggleItem={(id) =>
                setAnalysis((prev) => toggleChecklistItem(prev, id))
              }
              onEditItem={(id, text) =>
                setAnalysis((prev) => editChecklistItem(prev, id, text))
              }
              onAddItem={(cardId, text) =>
                setAnalysis((prev) => addChecklistItem(prev, cardId, text))
              }
              onRemoveItem={(id) =>
                setAnalysis((prev) => removeChecklistItem(prev, id))
              }
              onCopyText={handleCopyText}
              onSwitchTab={setActiveTab}
            />
          )}

          {activeTab === 'replies' && (
            <RepliesTab
              hasInput={hasActiveWorkspace}
              analysis={analysis}
              onApplyReply={(replyText, targetItemId) =>
                setAnalysis((prev) =>
                  applyClientReply(prev, replyText, { targetItemId }),
                )
              }
              onResolveConflict={(conflictId, action) =>
                setAnalysis((prev) =>
                  resolveScopeConflict(prev, conflictId, action),
                )
              }
              onCopyText={handleCopyText}
              onSwitchTab={setActiveTab}
            />
          )}

          {/* Footer Strip */}
          <footer className="kn-footer-strip">
            <span className="font-mono">
              BriefReady · Quote-checked scope review
            </span>
            <div className="kn-row-wrap">
              <button
                ref={howBtnRef}
                type="button"
                className="kn-link-btn"
                onClick={() => setInfoModal('how')}
              >
                How it works
              </button>
              <button
                ref={privacyBtnRef}
                type="button"
                className="kn-link-btn"
                onClick={() => setInfoModal('privacy')}
              >
                Privacy
              </button>
            </div>
          </footer>
        </div>
      </main>

      {/* Mobile Bottom Tab Bar */}
      <nav className="kn-mobile-tabs" aria-label="Mobile navigation">
        {NAV_TABS.map((tab) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              className={`kn-mobile-tab-btn${isSelected ? ' is-active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {iconForTab(tab.id)}
              <span>{tab.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Toast Notification */}
      {toast && (
        <div className="kn-toast" role="status" aria-live="polite">
          <span>{toast}</span>
          <button
            type="button"
            className="kn-link-btn"
            style={{ color: '#a7f3d0' }}
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
          >
            ✕
          </button>
        </div>
      )}

      {/* Info Modal */}
      {infoModal && (
        <div
          className="kn-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={infoModal === 'privacy' ? 'Privacy guarantee' : 'How BriefReady works'}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setInfoModal(null);
            }
          }}
        >
          <div
            className="kn-modal kn-stack-sm"
            onKeyDown={(e) => {
              if (e.key !== 'Tab') {
                return;
              }
              if (e.shiftKey && document.activeElement === modalCloseBtnRef.current) {
                e.preventDefault();
                modalDoneBtnRef.current?.focus();
              } else if (!e.shiftKey && document.activeElement === modalDoneBtnRef.current) {
                e.preventDefault();
                modalCloseBtnRef.current?.focus();
              }
            }}
          >
            <div className="kn-row-between">
              <h2 className="kn-title-sm">
                {infoModal === 'privacy' ? 'Privacy Guarantee' : 'How BriefReady Works'}
              </h2>
              <button
                ref={modalCloseBtnRef}
                type="button"
                className="kn-link-btn"
                aria-label="Close modal"
                onClick={() => setInfoModal(null)}
              >
                ✕
              </button>
            </div>
            {infoModal === 'privacy' ? (
              <p className="kn-muted">
                Every request, client reply, edit, and export runs using rule-based checks right in your browser—no AI APIs or accounts. Working drafts stay only in browser storage on this device (never uploaded or stored on a server) and are erased when you click Clear or New.
              </p>
            ) : (
              <p className="kn-muted">
                1. Paste a client request to extract confirmed items with verbatim quotes, check every sentence, and flag unclear wording or missing gaps. 2. Review the 6 scope cards, customize checklist tasks, and keep any "Builder guess, not confirmed" notes separate from client quotes. 3. Send ranked questions and paste replies to settle gaps or compare contradictions side by side.
              </p>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
              <button
                ref={modalDoneBtnRef}
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => setInfoModal(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
