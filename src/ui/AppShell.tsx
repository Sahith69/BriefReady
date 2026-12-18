import { useEffect, useRef, useState } from 'react';
import {
  CARD_ORDER,
  DEFAULT_QUESTION_EXPORT_LIMIT,
  addChecklistItem,
  analyzeBriefRequest,
  applyClientReply,
  createScopeBaseline,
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
import type { BriefAnalysis, CardId, ItemPatch, ScopeBaseline } from '../engine/index.ts';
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
  clearScopeBaseline,
  hasWorkspaceContent,
  loadCustomVagueWords,
  loadSavedWorkspace,
  loadScopeBaseline,
  reapplyCustomVagueWords,
  resolveInitialWorkspace,
  saveCustomVagueWords,
  saveScopeBaseline,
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

function loadInitialWorkspace(): {
  rawText: string;
  analysis: BriefAnalysis;
  customVagueWords: string[];
  scopeBaseline: ScopeBaseline | null;
} {
  const customVagueWords = loadCustomVagueWords();
  return {
    ...resolveInitialWorkspace(loadSavedWorkspace(), customVagueWords),
    customVagueWords,
    scopeBaseline: loadScopeBaseline(),
  };
}

export function AppShell() {
  const [initial] = useState(loadInitialWorkspace);
  const [workspace, setWorkspace] = useState<{
    rawText: string;
    analysis: BriefAnalysis;
  }>({ rawText: initial.rawText, analysis: initial.analysis });
  const { rawText, analysis } = workspace;
  const [customVagueWords, setCustomVagueWords] = useState<string[]>(
    initial.customVagueWords,
  );
  const [scopeBaseline, setScopeBaseline] = useState<ScopeBaseline | null>(
    initial.scopeBaseline,
  );

  const [activeTab, setActiveTab] = useState<KnockTabId>('review');
  const [toast, setToast] = useState<{
    id: number;
    text: string;
    sticky: boolean;
  } | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState<{
    id: number;
    text: string;
  }>({ id: 0, text: '' });
  const [toastHovered, setToastHovered] = useState(false);
  const [infoModal, setInfoModal] = useState<'privacy' | 'how' | null>(null);

  const mainRef = useRef<HTMLElement | null>(null);
  const railTabRefs = useRef<Map<KnockTabId, HTMLButtonElement>>(new Map());
  const mobileTabRefs = useRef<Map<KnockTabId, HTMLButtonElement>>(new Map());
  const howBtnRef = useRef<HTMLButtonElement | null>(null);
  const privacyBtnRef = useRef<HTMLButtonElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const modalCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastModalKindRef = useRef<'privacy' | 'how' | null>(null);
  const toastIdRef = useRef(0);
  const announcementIdRef = useRef(0);
  const copySeqRef = useRef(0);
  const pendingTabFocusRef = useRef(false);

  const hasActiveWorkspace = hasWorkspaceContent(rawText, analysis);

  const announce = (text: string) => {
    announcementIdRef.current += 1;
    setLiveAnnouncement({ id: announcementIdRef.current, text });
  };

  const showNotice = (text: string, sticky = false) => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, sticky });
    announce(text);
  };

  useEffect(() => {
    if (!hasActiveWorkspace) {
      clearSavedWorkspace();
      return;
    }
    const savedOk = saveWorkspace({ rawText, analysis });
    if (!savedOk) {
      toastIdRef.current += 1;
      setToast({
        id: toastIdRef.current,
        text: 'Local draft exceeded browser storage limit — export .txt to keep a copy.',
        sticky: true,
      });
    }
  }, [rawText, analysis, hasActiveWorkspace]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || (e.key === 'briefready.workspace.v1' && e.newValue === null)) {
        setCustomVagueWords([]);
        setScopeBaseline(null);
        setWorkspace({
          rawText: '',
          analysis: analyzeBriefRequest(''),
        });
        return;
      }
      if (e.key === 'briefready.scopeBaseline.v1') {
        setScopeBaseline(loadScopeBaseline());
      } else if (e.key === 'briefready.customVagueWords.v1') {
        const nextWords = loadCustomVagueWords();
        setCustomVagueWords(nextWords);
        setWorkspace((prev) =>
          prev.rawText.trim()
            ? {
                ...prev,
                analysis: reapplyCustomVagueWords(prev.analysis, nextWords),
              }
            : prev,
        );
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    if (!toast || toast.sticky || toastHovered) {
      return;
    }
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast, toastHovered]);

  useEffect(() => {
    if (pendingTabFocusRef.current) {
      pendingTabFocusRef.current = false;
      mainRef.current?.focus({ preventScroll: true });
    }
  }, [activeTab]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const activeDef = NAV_TABS.find((t) => t.id === activeTab);
    document.title = activeDef
      ? `${activeDef.label} — BriefReady`
      : 'BriefReady — Quote-Verified Client Scope Review';
  }, [activeTab]);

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

  const handleSwitchTab = (nextTab: KnockTabId, moveFocusToMain = false) => {
    setActiveTab(nextTab);
    const label = NAV_TABS.find((t) => t.id === nextTab)?.label ?? nextTab;
    announce(`Switched to ${label} view.`);
    if (moveFocusToMain) {
      pendingTabFocusRef.current = true;
    }
  };

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    currentIdx: number,
    orientation: 'vertical' | 'horizontal',
  ) => {
    const prevKey = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
    const nextKey = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
    let targetIdx: number | null = null;
    if (e.key === nextKey) {
      targetIdx = (currentIdx + 1) % NAV_TABS.length;
    } else if (e.key === prevKey) {
      targetIdx = (currentIdx - 1 + NAV_TABS.length) % NAV_TABS.length;
    } else if (e.key === 'Home') {
      targetIdx = 0;
    } else if (e.key === 'End') {
      targetIdx = NAV_TABS.length - 1;
    }
    if (targetIdx === null) {
      return;
    }
    e.preventDefault();
    const targetTab = NAV_TABS[targetIdx].id;
    handleSwitchTab(targetTab);
    const refMap = orientation === 'vertical' ? railTabRefs.current : mobileTabRefs.current;
    refMap.get(targetTab)?.focus();
  };

  const handleChangeRawText = (nextText: string) => {
    const bounded = nextText.length > 100_000 ? nextText.slice(0, 100_000) : nextText;
    if (!bounded.trim()) {
      setCustomVagueWords([]);
      saveCustomVagueWords([]);
      setScopeBaseline(null);
      clearScopeBaseline();
    }
    setWorkspace({
      rawText: bounded,
      analysis: analyzeBriefRequest(bounded, { customVagueWords: bounded.trim() ? customVagueWords : [] }),
    });
  };

  const handleUpdateCustomVagueWords = (nextWords: string[]) => {
    setCustomVagueWords(nextWords);
    saveCustomVagueWords(nextWords);
    if (rawText.trim()) {
      setWorkspace((prev) => ({
        ...prev,
        analysis: reapplyCustomVagueWords(prev.analysis, nextWords),
      }));
    }
  };

  const handleNewBrief = () => {
    copySeqRef.current += 1;
    clearSavedWorkspace();
    setCustomVagueWords([]);
    setScopeBaseline(null);
    setWorkspace({
      rawText: '',
      analysis: analyzeBriefRequest(''),
    });
    setActiveTab('review');
    showNotice('Started a fresh blank brief.');
  };

  const handleLockBaseline = () => {
    if (!hasActiveWorkspace) {
      return;
    }
    const next = createScopeBaseline(analysis);
    setScopeBaseline(next);
    saveScopeBaseline(next);
    showNotice('Locked scope baseline on this device.');
  };

  const handleUnlockBaseline = () => {
    setScopeBaseline(null);
    clearScopeBaseline();
    showNotice('Unlocked scope baseline.');
  };

  const updateAnalysis = (updater: (prev: BriefAnalysis) => BriefAnalysis) => {
    setWorkspace((prev) => ({
      ...prev,
      analysis: updater(prev.analysis),
    }));
  };

  const handleCopyText = async (label: string, text: string) => {
    copySeqRef.current += 1;
    const seq = copySeqRef.current;
    const ok = await copyPlainText(text);
    if (seq !== copySeqRef.current) {
      return;
    }
    if (ok) {
      showNotice(`Copied ${label} to clipboard.`);
    } else {
      showNotice(`Clipboard blocked — use Export .txt or copy from preview.`, true);
    }
  };

  const confirmedCount = hasActiveWorkspace
    ? analysis.items.filter(
        (i) => i.status === 'Confirmed' && i.provenance !== 'builder',
      ).length
    : 0;
  const hasBuilderOverrides = analysis.items.some(
    (i) => i.provenance === 'builder',
  );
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
        ? hasBuilderOverrides
          ? 'All 6 scope areas have direction filled in (unconfirmed builder edits stay separate from client quotes).'
          : 'All 6 scope areas have confirmed direction backed by verbatim client quotes.'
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

  const handleModalKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !modalRef.current) {
      return;
    }
    const focusables = Array.from(
      modalRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (focusables.length === 0) {
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !modalRef.current.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !modalRef.current.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="kn-shell">
      <a
        href="#main-workspace"
        className="kn-skip-link"
        inert={infoModal !== null ? true : undefined}
      >
        Skip to main content
      </a>

      {/* Slim Left Rail (Desktop) */}
      <aside
        className="kn-rail"
        aria-label="Workspace navigation"
        inert={infoModal !== null ? true : undefined}
      >
        <div className="kn-rail-head">
          <span className="kn-brand">BriefReady</span>
          <button
            type="button"
            className="btn-secondary btn-sm"
            style={{ padding: '4px 9px' }}
            onClick={handleNewBrief}
            title="Start a new brief"
          >
            <PlusIcon size={13} />
            <span>New</span>
          </button>
        </div>

        <div
          className="kn-rail-nav"
          role="tablist"
          aria-label="Primary workspace navigation"
          aria-orientation="vertical"
        >
          {NAV_TABS.map((tab, idx) => {
            const isSelected = activeTab === tab.id;
            const count = countForTab(tab.id);
            const hasConflictAlert = tab.id === 'replies' && openConflictCount > 0;
            return (
              <button
                key={tab.id}
                id={`kn-rail-tab-${tab.id}`}
                ref={(el) => {
                  if (el) {
                    railTabRefs.current.set(tab.id, el);
                  } else {
                    railTabRefs.current.delete(tab.id);
                  }
                }}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls="kn-tabpanel-active"
                tabIndex={isSelected ? 0 : -1}
                className={`kn-nav-btn${isSelected ? ' is-active' : ''}`}
                onClick={() => handleSwitchTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx, 'vertical')}
              >
                <span className="kn-nav-label">
                  {iconForTab(tab.id)}
                  <span>{tab.label}</span>
                </span>
                <span className={`kn-nav-count${hasConflictAlert ? ' is-alert' : ''}`}>
                  {hasConflictAlert ? `! ${count}` : count}
                  {hasConflictAlert && (
                    <span className="sr-only">
                      , {openConflictCount} open conflict(s)
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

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

      {/* Right Column: Top-Level Header (mobile) + Main + Top-Level Footer */}
      <div
        className="kn-content-wrap"
        inert={infoModal !== null ? true : undefined}
      >
        <header className="kn-mobile-header">
          <span className="kn-brand">BriefReady</span>
          <div className="kn-row-wrap">
            <span className="font-mono kn-caption">
              {settledCardCount}/6 settled
            </span>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={handleNewBrief}
            >
              New
            </button>
          </div>
        </header>

        <main id="main-workspace" ref={mainRef} tabIndex={-1} className="kn-main">
          <div className="kn-canvas">
            {/* Top Scope Status Banner */}
            <section className="linear-card kn-card-pad" aria-label="Scope verification summary">
              <div className="kn-row-between" style={{ alignItems: 'center' }}>
                <div style={{ flex: '1 1 320px', maxWidth: '560px' }}>
                  <h1 className="kn-eyebrow">Scope Review</h1>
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
                  {hasActiveWorkspace &&
                    analysis.questions.length > DEFAULT_QUESTION_EXPORT_LIMIT && (
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() =>
                          handleCopyText(
                            'All Client Questions',
                            formatQuestionsForCopy(analysis, { limit: null }),
                          )
                        }
                      >
                        <CopyIcon />
                        <span>Copy all ({analysis.questions.length})</span>
                      </button>
                    )}
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={!hasActiveWorkspace}
                    title={
                      hasActiveWorkspace &&
                      analysis.questions.length > DEFAULT_QUESTION_EXPORT_LIMIT
                        ? `Copy top ${DEFAULT_QUESTION_EXPORT_LIMIT} of ${analysis.questions.length} priority questions`
                        : 'Copy prioritized questions'
                    }
                    onClick={() =>
                      handleCopyText(
                        hasActiveWorkspace &&
                          analysis.questions.length > DEFAULT_QUESTION_EXPORT_LIMIT
                          ? `Top ${DEFAULT_QUESTION_EXPORT_LIMIT} Questions`
                          : 'Client Questions',
                        formatQuestionsForCopy(analysis),
                      )
                    }
                  >
                    <CopyIcon />
                    <span>Copy Questions</span>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={!hasActiveWorkspace}
                    onClick={() => {
                      if (!scopeBaseline) {
                        handleLockBaseline();
                      }
                      handleSwitchTab('replies', true);
                    }}
                  >
                    <ShieldCheckIcon size={14} />
                    <span>{scopeBaseline ? 'Baseline Locked' : 'Lock Baseline'}</span>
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
            <div
              id="kn-tabpanel-active"
              role="tabpanel"
              aria-label={NAV_TABS.find((t) => t.id === activeTab)?.label ?? 'Workspace panel'}
            >
              {activeTab === 'review' && (
                <RequestReviewTab
                  rawText={rawText}
                  hasInput={hasActiveWorkspace}
                  analysis={analysis}
                  customVagueWords={customVagueWords}
                  onChangeCustomVagueWords={handleUpdateCustomVagueWords}
                  onChangeRawText={handleChangeRawText}
                  onPickAmbiguousMatch={(itemId, matchIndex) => {
                    updateAnalysis((prev) =>
                      resolveAmbiguousMatch(prev, itemId, matchIndex),
                    );
                    announce('Selected duplicate phrase occurrence.');
                  }}
                  onSwitchTab={(tab) => handleSwitchTab(tab, true)}
                />
              )}

              {activeTab === 'brief' && (
                <BriefCardsTab
                  hasInput={hasActiveWorkspace}
                  analysis={analysis}
                  customVagueWords={customVagueWords}
                  onUpdateItem={(itemId: string, patch: ItemPatch) => {
                    updateAnalysis((prev) => updateBriefItem(prev, itemId, patch));
                    announce('Updated brief item.');
                  }}
                  onSetBuilderGuess={(cardId: CardId, guessText: string) =>
                    updateAnalysis((prev) => setCardBuilderGuess(prev, cardId, guessText))
                  }
                  onCopyText={handleCopyText}
                  onSwitchTab={(tab) => handleSwitchTab(tab, true)}
                />
              )}

              {activeTab === 'checklist' && (
                <ChecklistTab
                  hasInput={hasActiveWorkspace}
                  analysis={analysis}
                  customVagueWords={customVagueWords}
                  onToggleItem={(id) =>
                    updateAnalysis((prev) => toggleChecklistItem(prev, id))
                  }
                  onEditItem={(id, text) => {
                    updateAnalysis((prev) => editChecklistItem(prev, id, text));
                    announce('Updated deliverable task.');
                  }}
                  onAddItem={(cardId, text) => {
                    updateAnalysis((prev) => addChecklistItem(prev, cardId, text));
                    announce('Added custom deliverable task.');
                  }}
                  onRemoveItem={(id) => {
                    updateAnalysis((prev) => removeChecklistItem(prev, id));
                    announce('Removed deliverable task.');
                  }}
                  onMoveToBuilderGuess={(cardId, guessText) => {
                    updateAnalysis((prev) => {
                      const existing = prev.cards[cardId].builderGuess?.trim();
                      if (!existing) {
                        return setCardBuilderGuess(prev, cardId, guessText);
                      }
                      const parts = existing.split(';').map((p) => p.trim().toLowerCase());
                      if (parts.includes(guessText.trim().toLowerCase())) {
                        return prev;
                      }
                      return setCardBuilderGuess(prev, cardId, `${existing}; ${guessText}`);
                    });
                    showNotice('Moved item to Builder guess.');
                  }}
                  onCopyText={handleCopyText}
                  onSwitchTab={(tab) => handleSwitchTab(tab, true)}
                />
              )}

              {activeTab === 'replies' && (
                <RepliesTab
                  hasInput={hasActiveWorkspace}
                  analysis={analysis}
                  baseline={scopeBaseline}
                  customVagueWords={customVagueWords}
                  onLockBaseline={handleLockBaseline}
                  onUnlockBaseline={handleUnlockBaseline}
                  onApplyReply={(replyText, targetItemId) =>
                    updateAnalysis((prev) =>
                      applyClientReply(prev, replyText, { targetItemId, customVagueWords }),
                    )
                  }
                  onResolveConflict={(conflictId, action) => {
                    updateAnalysis((prev) =>
                      resolveScopeConflict(prev, conflictId, action),
                    );
                    announce(`Conflict updated: ${action.replace('_', ' ')}.`);
                  }}
                  onCopyText={handleCopyText}
                  onSwitchTab={(tab) => handleSwitchTab(tab, true)}
                />
              )}
            </div>
          </div>
        </main>

        {/* Top-Level Footer Landmark */}
        <div className="kn-footer-wrap">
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
      </div>

      {/* Mobile Bottom Tab Bar */}
      <div
        className="kn-mobile-tabs"
        role="tablist"
        aria-label="Mobile workspace navigation"
        aria-orientation="horizontal"
        inert={infoModal !== null ? true : undefined}
      >
        {NAV_TABS.map((tab, idx) => {
          const isSelected = activeTab === tab.id;
          const count = countForTab(tab.id);
          const hasConflictAlert = tab.id === 'replies' && openConflictCount > 0;
          return (
            <button
              key={tab.id}
              id={`kn-mobile-tab-${tab.id}`}
              ref={(el) => {
                if (el) {
                  mobileTabRefs.current.set(tab.id, el);
                } else {
                  mobileTabRefs.current.delete(tab.id);
                }
              }}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls="kn-tabpanel-active"
              tabIndex={isSelected ? 0 : -1}
              className={`kn-mobile-tab-btn${isSelected ? ' is-active' : ''}`}
              onClick={() => handleSwitchTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx, 'horizontal')}
            >
              {iconForTab(tab.id)}
              <span>
                {tab.shortLabel} ({hasConflictAlert ? `! ${count}` : count})
                {hasConflictAlert && (
                  <span className="sr-only">
                    , {openConflictCount} open conflict(s)
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* Persistent Live Status Announcer */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement.text
          ? liveAnnouncement.id % 2 === 0
            ? liveAnnouncement.text
            : `${liveAnnouncement.text}\u200B`
          : ''}
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          className="kn-toast"
          inert={infoModal !== null ? true : undefined}
          onMouseEnter={() => setToastHovered(true)}
          onMouseLeave={() => setToastHovered(false)}
          onFocus={() => setToastHovered(true)}
          onBlur={() => setToastHovered(false)}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            className="kn-link-btn"
            style={{ color: '#a7f3d0', minWidth: '32px', minHeight: '32px' }}
            aria-label="Dismiss notification"
            onClick={() => {
              setToast(null);
              setToastHovered(false);
              mainRef.current?.focus({ preventScroll: true });
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Info Modal */}
      {infoModal && (
        <div
          className="kn-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setInfoModal(null);
            }
          }}
        >
          <div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="kn-modal-title"
            tabIndex={-1}
            className="kn-modal kn-stack-sm"
            onKeyDown={handleModalKeyDown}
          >
            <div className="kn-row-between">
              <h2 id="kn-modal-title" className="kn-title-sm">
                {infoModal === 'privacy' ? 'Privacy Guarantee' : 'How BriefReady Works'}
              </h2>
              <button
                ref={modalCloseBtnRef}
                type="button"
                className="kn-link-btn"
                style={{ minWidth: '32px', minHeight: '32px' }}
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
