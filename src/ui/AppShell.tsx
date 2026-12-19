import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_QUESTION_EXPORT_LIMIT,
  addChecklistItem,
  analyzeBriefRequest,
  applyClientReply,
  editChecklistItem,
  formatBriefForCopy,
  formatChecklistForCopy,
  formatQuestionsForCopy,
  formatScopeReceipt,
  markConflictClientInformed,
  partitionChecklistItems,
  recordKeptLintWarning,
  removeChecklistItem,
  resolveAmbiguousMatch,
  resolveScopeConflict,
  resolveUncertainSplit,
  setCardBuilderGuess,
  summarizeBaselineCounts,
  toggleChecklistItem,
  updateBriefItem,
} from '../engine/index.ts';
import type { CardId, ItemPatch } from '../engine/index.ts';
import type { DemoScenarioId } from './demoScenarios.ts';
import {
  CheckSquareIcon,
  CopyIcon,
  FileTextIcon,
  LayersIcon,
  MoonIcon,
  SendIcon,
  ShieldCheckIcon,
  SunIcon,
} from './Icons.tsx';
import { InfoModal } from './InfoModal.tsx';
import type { InfoModalKind } from './InfoModal.tsx';
import { deriveBriefMetaLine, deriveProjectTitle } from './projectTitle.ts';
import { RequestReviewTab } from './RequestReviewTab.tsx';
import { ToastRegion } from './ToastRegion.tsx';
import type { KnockTabId } from './types.ts';
import { NAV_TABS, useWorkspaceState } from './useWorkspaceState.ts';

const DemoShowcase = lazy(() =>
  import('./DemoShowcase.tsx').then((m) => ({ default: m.DemoShowcase })),
);

const BriefCardsTab = lazy(() =>
  import('./BriefCardsTab.tsx').then((m) => ({ default: m.BriefCardsTab })),
);
const ChecklistTab = lazy(() =>
  import('./ChecklistTab.tsx').then((m) => ({ default: m.ChecklistTab })),
);
const RepliesTab = lazy(() =>
  import('./RepliesTab.tsx').then((m) => ({ default: m.RepliesTab })),
);
const ScopeBaselinePanel = lazy(() =>
  import('./ScopeBaselinePanel.tsx').then((m) => ({ default: m.ScopeBaselinePanel })),
);

function iconForTab(id: KnockTabId) {
  switch (id) {
    case 'review':
      return <FileTextIcon />;
    case 'brief':
      return <LayersIcon />;
    case 'checklist':
      return <CheckSquareIcon />;
    case 'replies':
      return <SendIcon />;
    case 'baseline':
      return <ShieldCheckIcon size={15} />;
  }
}

export function AppShell() {
  const ws = useWorkspaceState();
  const [infoModal, setInfoModal] = useState<InfoModalKind>(null);
  const [demoOpen, setDemoOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return window.localStorage.getItem('briefready.theme.v1') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', theme === 'dark' ? '#0c0e13' : '#f7f7f5');
      }
    }
    try {
      window.localStorage.setItem('briefready.theme.v1', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);
  const [reviewView, setReviewView] = useState<'intake' | 'review'>('intake');
  const demoBtnRef = useRef<HTMLButtonElement | null>(null);
  const demoCloseTargetRef = useRef<'button' | 'main' | null>(null);
  const stepperRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const mobileTabRefs = useRef<Map<KnockTabId, HTMLButtonElement>>(new Map());
  const howBtnRef = useRef<HTMLButtonElement | null>(null);
  const privacyBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!demoOpen && demoCloseTargetRef.current) {
      const target = demoCloseTargetRef.current;
      demoCloseTargetRef.current = null;
      if (target === 'main') {
        ws.mainRef.current?.focus();
      } else {
        demoBtnRef.current?.focus();
      }
    }
  }, [demoOpen, ws.mainRef]);

  const handleCloseInfoModal = useCallback(() => setInfoModal(null), []);

  const handleCloseDemo = () => {
    demoCloseTargetRef.current = 'button';
    setDemoOpen(false);
  };

  const handleLoadDemoIntoApp = async (id: DemoScenarioId) => {
    const mod = await import('./demoScenarios.ts');
    const scenario = mod.DEMO_SCENARIOS[id];
    const parsed = analyzeBriefRequest(scenario.rawText, {
      customVagueWords: scenario.customVagueWords,
    });
    ws.applyDemoSnapshot({
      rawText: scenario.rawText,
      analysis: parsed,
      customVagueWords: scenario.customVagueWords,
      baselineVersions: [],
      activeBaselineVersion: 1,
      activeTab: 'review',
      creepDraft: null,
    });
    setReviewView('review');
    demoCloseTargetRef.current = 'main';
    setDemoOpen(false);
    ws.showNotice(`Loaded ${scenario.label} into workspace.`);
  };

  const handleStepKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    currentIdx: number,
  ) => {
    let targetIdx: number | null = null;
    if (e.key === 'ArrowRight') {
      targetIdx = (currentIdx + 1) % stepperItems.length;
    } else if (e.key === 'ArrowLeft') {
      targetIdx = (currentIdx - 1 + stepperItems.length) % stepperItems.length;
    } else if (e.key === 'Home') {
      targetIdx = 0;
    } else if (e.key === 'End') {
      targetIdx = stepperItems.length - 1;
    }
    if (targetIdx === null) {
      return;
    }
    e.preventDefault();
    const target = stepperItems[targetIdx];
    target.onSelect();
    stepperRefs.current.get(target.key)?.focus();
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
    ws.handleSwitchTab(targetTab);
    mobileTabRefs.current.get(targetTab)?.focus();
  };

  const projectTitle = deriveProjectTitle(ws.rawText, ws.analysis);
  const briefMetaLine = deriveBriefMetaLine(ws.analysis);
  const isIntake = ws.activeTab === 'review' && reviewView === 'intake';
  const docTitle = isIntake
    ? 'New Project Intake'
    : ws.activeTab === 'checklist'
      ? 'Deliverables Checklist'
      : ws.activeTab === 'replies'
        ? 'Client Replies & Conflicts'
        : ws.activeTab === 'baseline'
          ? `Baseline v${ws.activeScopeBaseline?.version ?? 1} & Scope-Creep Check`
          : projectTitle;

  const docSubtitlePrimary = isIntake
    ? 'Paste a WhatsApp chat, email, or client message. Stays in your browser.'
    : ws.activeTab === 'review'
      ? `${ws.confirmedCount} confirmed · ${ws.unclearCount} unclear · ${ws.missingCount} missing`
      : ws.activeTab === 'brief'
        ? [briefMetaLine, `${ws.settledCardCount}/6 areas settled`].filter(Boolean).join(' · ')
        : ws.activeTab === 'checklist'
          ? (() => {
              const deliv = partitionChecklistItems(ws.analysis.checklist).deliverables;
              return `${deliv.filter((c) => c.checked).length} of ${deliv.length} completed · Unconfirmed items stay disabled`;
            })()
          : ws.activeTab === 'replies'
            ? `${ws.openConflictCount} contradictory update${ws.openConflictCount === 1 ? '' : 's'} · ${ws.analysis.questions.length} open question${ws.analysis.questions.length === 1 ? '' : 's'}`
            : ws.activeScopeBaseline
              ? (() => {
                  const counts = summarizeBaselineCounts(ws.activeScopeBaseline);
                  const ack = ws.activeScopeBaseline.clientAcknowledged
                    ? 'Acknowledged by client'
                    : 'Not acknowledged by client';
                  return [
                    `${counts.deliverablesCount} deliverable${counts.deliverablesCount === 1 ? '' : 's'}`,
                    briefMetaLine,
                    ack,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                })()
              : 'Lock a baseline snapshot to diff later client messages.';

  const docSubtitleSecondary =
    ws.activeTab === 'review' && !isIntake && briefMetaLine
      ? briefMetaLine
      : ws.activeTab === 'replies' && briefMetaLine
        ? `${projectTitle} · ${briefMetaLine}`
        : null;

  const contextualCopy =
    ws.activeTab === 'checklist'
      ? { label: 'Copy Checklist', text: formatChecklistForCopy(ws.analysis) }
      : ws.activeTab === 'replies'
        ? {
            label: 'Copy Questions',
            text: formatQuestionsForCopy(ws.analysis, {
              limit: ws.analysis.questions.length > DEFAULT_QUESTION_EXPORT_LIMIT ? DEFAULT_QUESTION_EXPORT_LIMIT : null,
            }),
          }
        : ws.activeTab === 'baseline' && ws.activeScopeBaseline
          ? { label: 'Copy Receipt', text: formatScopeReceipt(ws.activeScopeBaseline) }
          : { label: 'Copy Brief', text: formatBriefForCopy(ws.analysis) };

  const stepperItems: Array<{
    key: string;
    label: string;
    idAttr: string;
    isActive: boolean;
    onSelect: () => void;
    tab: KnockTabId;
    idx: number;
  }> = [
    {
      key: 'intake',
      label: '1. Intake',
      idAttr: 'kn-step-intake',
      isActive: ws.activeTab === 'review' && reviewView === 'intake',
      onSelect: () => {
        setReviewView('intake');
        ws.handleSwitchTab('review');
      },
      tab: 'review',
      idx: 0,
    },
    {
      key: 'review',
      label: '2. Review',
      idAttr: 'kn-rail-tab-review',
      isActive: ws.activeTab === 'review' && reviewView === 'review',
      onSelect: () => {
        setReviewView('review');
        ws.handleSwitchTab('review');
      },
      tab: 'review',
      idx: 1,
    },
    {
      key: 'brief',
      label: '3. Brief',
      idAttr: 'kn-rail-tab-brief',
      isActive: ws.activeTab === 'brief',
      onSelect: () => ws.handleSwitchTab('brief'),
      tab: 'brief',
      idx: 2,
    },
    {
      key: 'checklist',
      label: '4. Tasks',
      idAttr: 'kn-rail-tab-checklist',
      isActive: ws.activeTab === 'checklist',
      onSelect: () => ws.handleSwitchTab('checklist'),
      tab: 'checklist',
      idx: 3,
    },
    {
      key: 'replies',
      label: '5. Replies',
      idAttr: 'kn-rail-tab-replies',
      isActive: ws.activeTab === 'replies',
      onSelect: () => ws.handleSwitchTab('replies'),
      tab: 'replies',
      idx: 4,
    },
    {
      key: 'baseline',
      label: '6. Baseline',
      idAttr: 'kn-rail-tab-baseline',
      isActive: ws.activeTab === 'baseline',
      onSelect: () => ws.handleSwitchTab('baseline'),
      tab: 'baseline',
      idx: 5,
    },
  ];

  return (
    <div className="kn-shell">
      <a
        href="#main-workspace"
        className="kn-skip-link"
        inert={infoModal !== null || demoOpen ? true : undefined}
      >
        Skip to main content
      </a>

      <header
        className="br-topbar"
        inert={infoModal !== null || demoOpen ? true : undefined}
      >
        <div className="br-topbar-brand">
          <FileTextIcon />
          <span className="kn-brand">BriefReady</span>
        </div>

        <nav
          className="br-stepper"
          role="tablist"
          aria-label="Workspace workflow steps"
          aria-orientation="horizontal"
        >
          {stepperItems.map((step, i) => (
            <span key={step.key} role="none" className="br-step-wrap">
              {i > 0 && (
                <span className="br-step-dot" aria-hidden="true">
                  ·
                </span>
              )}
              <button
                id={step.idAttr}
                ref={(el) => {
                  if (el) {
                    stepperRefs.current.set(step.key, el);
                  } else {
                    stepperRefs.current.delete(step.key);
                  }
                }}
                type="button"
                role="tab"
                aria-selected={step.isActive}
                aria-controls="kn-tabpanel-active"
                tabIndex={step.isActive ? 0 : -1}
                className={`br-step-btn${step.isActive ? ' is-active' : ''}`}
                onClick={step.onSelect}
                onKeyDown={(e) => handleStepKeyDown(e, step.idx)}
              >
                <span>{step.label}</span>
              </button>
            </span>
          ))}
        </nav>

        <div className="br-topbar-actions">
          <button
            type="button"
            className={`br-theme-switch${theme === 'dark' ? ' is-dark' : ''}`}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            <span className="br-theme-thumb" aria-hidden="true" />
            <span className="br-theme-icon is-sun" aria-hidden="true">
              <SunIcon size={13} />
            </span>
            <span className="br-theme-icon is-moon" aria-hidden="true">
              <MoonIcon size={13} />
            </span>
          </button>
          <button
            ref={demoBtnRef}
            type="button"
            className="btn-paper-secondary btn-sm"
            onClick={() => setDemoOpen(true)}
          >
            <span>Demo</span>
          </button>
          <button
            type="button"
            className="btn-paper-secondary btn-sm"
            disabled={!ws.hasActiveWorkspace}
            onClick={() => ws.handleCopyText(contextualCopy.label, contextualCopy.text)}
          >
            <CopyIcon />
            <span>{contextualCopy.label}</span>
          </button>
          <button
            type="button"
            className="btn-paper-primary btn-sm"
            disabled={!ws.hasActiveWorkspace}
            onClick={() => {
              if (ws.baselineVersions.length === 0) {
                ws.handleLockBaseline();
              }
              ws.handleSwitchTab('baseline', true);
            }}
          >
            <span>
              {ws.baselineVersions.length > 0
                ? `Baseline v${ws.latestBaselineVersion} Locked`
                : 'Lock v1'}
            </span>
          </button>
        </div>
      </header>

      <div
        className="br-paper-shell"
        inert={infoModal !== null || demoOpen ? true : undefined}
      >
        <div className="br-paper-sheet">
          <main id="main-workspace" ref={ws.mainRef} tabIndex={-1} className="kn-main">
            <section className="br-doc-head" aria-label="Document header">
              <h1 className="br-doc-title">{docTitle}</h1>
              <p className="br-doc-meta">{docSubtitlePrimary}</p>
              {docSubtitleSecondary && (
                <p className="kn-caption">{docSubtitleSecondary}</p>
              )}
            </section>

            <div
              id="kn-tabpanel-active"
              role="tabpanel"
              aria-label={NAV_TABS.find((t) => t.id === ws.activeTab)?.label ?? 'Workspace panel'}
            >
              {ws.activeTab === 'review' && (
                <RequestReviewTab
                  rawText={ws.rawText}
                  hasInput={ws.hasActiveWorkspace}
                  analysis={ws.analysis}
                  mode={reviewView}
                  onParseAndReview={() => {
                    setReviewView('review');
                    ws.announce('Switched to 2. Review.');
                  }}
                  customVagueWords={ws.customVagueWords}
                  onChangeCustomVagueWords={ws.handleUpdateCustomVagueWords}
                  onRestoreWorkspace={ws.handleRestoreWorkspace}
                  onChangeRawText={ws.handleChangeRawText}
                  onPickAmbiguousMatch={(itemId, matchIndex) => {
                    ws.updateAnalysis((prev) => resolveAmbiguousMatch(prev, itemId, matchIndex));
                    ws.announce('Selected duplicate phrase occurrence.');
                  }}
                  onResolveUncertainSplit={(segId) => {
                    ws.updateAnalysis((prev) => resolveUncertainSplit(prev, segId));
                    ws.showNotice('Treated uncertain split as one excluded clause.');
                  }}
                  onSwitchTab={(tab) => ws.handleSwitchTab(tab, true)}
                />
              )}

              <Suspense
                fallback={
                  <div className="linear-card kn-card-pad kn-muted" role="status">
                    Loading view…
                  </div>
                }
              >
                {ws.activeTab === 'brief' && (
                  <BriefCardsTab
                    hasInput={ws.hasActiveWorkspace}
                    analysis={ws.analysis}
                    customVagueWords={ws.customVagueWords}
                    defaultViewMode="document"
                    onUpdateItem={(itemId: string, patch: ItemPatch) => {
                      ws.updateAnalysis((prev) => updateBriefItem(prev, itemId, patch));
                      ws.announce('Updated brief item.');
                    }}
                    onSetBuilderGuess={(cardId: CardId, guessText: string) =>
                      ws.updateAnalysis((prev) => setCardBuilderGuess(prev, cardId, guessText))
                    }
                    onRecordKeptWarning={(entry) => {
                      ws.updateAnalysis((prev) => recordKeptLintWarning(prev, entry));
                      ws.showNotice('Logged "kept despite warning" in audit trail.');
                    }}
                    onCopyText={ws.handleCopyText}
                    onSwitchTab={(tab) => ws.handleSwitchTab(tab, true)}
                  />
                )}

                {ws.activeTab === 'checklist' && (
                  <ChecklistTab
                    hasInput={ws.hasActiveWorkspace}
                    analysis={ws.analysis}
                    customVagueWords={ws.customVagueWords}
                    onToggleItem={(id) =>
                      ws.updateAnalysis((prev) => toggleChecklistItem(prev, id))
                    }
                    onEditItem={(id, text) => {
                      ws.updateAnalysis((prev) => editChecklistItem(prev, id, text));
                      ws.announce('Updated deliverable task.');
                    }}
                    onAddItem={(cardId, text) => {
                      ws.updateAnalysis((prev) => addChecklistItem(prev, cardId, text));
                      ws.announce('Added custom deliverable task.');
                    }}
                    onRemoveItem={(id) => {
                      ws.updateAnalysis((prev) => removeChecklistItem(prev, id));
                      ws.announce('Removed deliverable task.');
                    }}
                    onMoveToBuilderGuess={(cardId, guessText) => {
                      ws.updateAnalysis((prev) => {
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
                      ws.showNotice('Moved item to Builder guess.');
                    }}
                    onRecordKeptWarning={(entry) => {
                      ws.updateAnalysis((prev) => recordKeptLintWarning(prev, entry));
                      ws.showNotice('Logged "kept despite warning" in audit trail.');
                    }}
                    onCopyText={ws.handleCopyText}
                    onSwitchTab={(tab) => ws.handleSwitchTab(tab, true)}
                  />
                )}

                {ws.activeTab === 'replies' && (
                  <RepliesTab
                    hasInput={ws.hasActiveWorkspace}
                    analysis={ws.analysis}
                    onApplyReply={(replyText, targetItemId) =>
                      ws.updateAnalysis((prev) =>
                        applyClientReply(prev, replyText, {
                          targetItemId,
                          customVagueWords: ws.customVagueWords,
                        }),
                      )
                    }
                    onResolveConflict={(conflictId, action) => {
                      ws.updateAnalysis((prev) => resolveScopeConflict(prev, conflictId, action));
                      ws.announce(`Conflict updated: ${action.replace('_', ' ')}.`);
                    }}
                    onMarkConflictInformed={(conflictId) => {
                      ws.updateAnalysis((prev) => markConflictClientInformed(prev, conflictId));
                      ws.showNotice('Marked client informed for conflict confirmation.');
                    }}
                    onCopyText={ws.handleCopyText}
                    onSwitchTab={(tab) => ws.handleSwitchTab(tab, true)}
                  />
                )}

                {ws.activeTab === 'baseline' && (
                  <ScopeBaselinePanel
                    hasInput={ws.hasActiveWorkspace}
                    baseline={ws.activeScopeBaseline}
                    baselineVersions={ws.baselineVersions}
                    activeVersion={ws.activeBaselineVersion}
                    canLockNewVersion={ws.canLockNewVersion}
                    pendingConflictCount={ws.pendingConflictCount}
                    customVagueWords={ws.customVagueWords}
                    onLockBaseline={ws.handleLockBaseline}
                    onLockNewVersion={ws.handleLockBaseline}
                    onSelectVersion={ws.handleSelectBaselineVersion}
                    onAcknowledgeBaseline={ws.handleAcknowledgeBaseline}
                    onImportBaselines={ws.handleImportBaselines}
                    onUnlockBaseline={ws.handleUnlockBaseline}
                    onCopyText={ws.handleCopyText}
                  />
                )}
              </Suspense>
            </div>
          </main>

          <footer className="br-doc-footer">
            <span className="font-mono">
              BriefReady · {ws.settledCardCount}/6 scope cards settled · Stays in browser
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

      <div
        className="kn-mobile-tabs"
        role="tablist"
        aria-label="Mobile workspace navigation"
        aria-orientation="horizontal"
        inert={infoModal !== null || demoOpen ? true : undefined}
      >
        {NAV_TABS.map((tab, idx) => {
          const isSelected = ws.activeTab === tab.id;
          const badge = ws.badgeForTab(tab.id);
          const hasConflictAlert = Boolean(badge?.isAlert);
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
              onClick={() => ws.handleSwitchTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx, 'horizontal')}
            >
              {iconForTab(tab.id)}
              <span>
                {tab.shortLabel}
                {badge ? ` (${badge.text})` : ''}
                {hasConflictAlert && (
                  <span className="sr-only">
                    , {ws.openConflictCount} open conflict(s)
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      <ToastRegion
        toast={ws.toast}
        liveAnnouncement={ws.liveAnnouncement}
        inert={infoModal !== null || demoOpen}
        onMouseEnter={() => ws.setToastHovered(true)}
        onMouseLeave={() => ws.setToastHovered(false)}
        onDismiss={() => {
          ws.setToast(null);
          ws.setToastHovered(false);
        }}
        focusTargetRef={ws.mainRef}
      />

      <InfoModal
        kind={infoModal}
        onClose={handleCloseInfoModal}
        howBtnRef={howBtnRef}
        privacyBtnRef={privacyBtnRef}
      />

      {demoOpen && (
        <Suspense fallback={null}>
          <DemoShowcase
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            onClose={handleCloseDemo}
            onLoadIntoApp={handleLoadDemoIntoApp}
          />
        </Suspense>
      )}
    </div>
  );
}
