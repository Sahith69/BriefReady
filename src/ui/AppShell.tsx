import { Suspense, lazy, useRef, useState } from 'react';
import {
  DEFAULT_QUESTION_EXPORT_LIMIT,
  addChecklistItem,
  applyClientReply,
  editChecklistItem,
  formatBriefForCopy,
  formatQuestionsForCopy,
  markConflictClientInformed,
  recordKeptLintWarning,
  removeChecklistItem,
  resolveAmbiguousMatch,
  resolveScopeConflict,
  resolveUncertainSplit,
  setCardBuilderGuess,
  toggleChecklistItem,
  updateBriefItem,
} from '../engine/index.ts';
import type { CardId, ItemPatch } from '../engine/index.ts';
import {
  CheckSquareIcon,
  CopyIcon,
  FileTextIcon,
  LayersIcon,
  PlusIcon,
  SendIcon,
  ShieldCheckIcon,
} from './Icons.tsx';
import { InfoModal } from './InfoModal.tsx';
import type { InfoModalKind } from './InfoModal.tsx';
import { RequestReviewTab } from './RequestReviewTab.tsx';
import { ToastRegion } from './ToastRegion.tsx';
import type { KnockTabId } from './types.ts';
import { NAV_TABS, useWorkspaceState } from './useWorkspaceState.ts';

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
  const railTabRefs = useRef<Map<KnockTabId, HTMLButtonElement>>(new Map());
  const mobileTabRefs = useRef<Map<KnockTabId, HTMLButtonElement>>(new Map());
  const howBtnRef = useRef<HTMLButtonElement | null>(null);
  const privacyBtnRef = useRef<HTMLButtonElement | null>(null);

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
    const refMap = orientation === 'vertical' ? railTabRefs.current : mobileTabRefs.current;
    refMap.get(targetTab)?.focus();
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
            onClick={ws.handleNewBrief}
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
            const isSelected = ws.activeTab === tab.id;
            const badge = ws.badgeForTab(tab.id);
            const hasConflictAlert = Boolean(badge?.isAlert);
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
                onClick={() => ws.handleSwitchTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx, 'vertical')}
              >
                <span className="kn-nav-label">
                  {iconForTab(tab.id)}
                  <span>{tab.label}</span>
                </span>
                {badge && (
                  <span className={`kn-nav-count${hasConflictAlert ? ' is-alert' : ''}`}>
                    {badge.text}
                    {hasConflictAlert && (
                      <span className="sr-only">
                        , {ws.openConflictCount} open conflict(s)
                      </span>
                    )}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="kn-rail-foot">
          <div className="kn-row-wrap" style={{ color: 'var(--emerald-fg)' }}>
            <ShieldCheckIcon size={14} />
            <span>Stays in browser · No server</span>
          </div>
          <div className="font-mono">{ws.settledCardCount}/6 scope cards settled</div>
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={!ws.hasActiveWorkspace}
            onClick={() =>
              ws.handleCopyText('Project Brief', formatBriefForCopy(ws.analysis))
            }
          >
            <CopyIcon />
            <span>Copy Brief</span>
          </button>
        </div>
      </aside>

      <div
        className="kn-content-wrap"
        inert={infoModal !== null ? true : undefined}
      >
        <header className="kn-mobile-header">
          <span className="kn-brand">BriefReady</span>
          <div className="kn-row-wrap">
            <span className="font-mono kn-caption">
              {ws.settledCardCount}/6 settled
            </span>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={ws.handleNewBrief}
            >
              New
            </button>
          </div>
        </header>

        <main id="main-workspace" ref={ws.mainRef} tabIndex={-1} className="kn-main">
          <div className="kn-canvas">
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
                    {ws.gateHeadline}
                  </p>
                </div>
                <div className="kn-row-wrap">
                  {ws.hasActiveWorkspace &&
                    ws.analysis.questions.length > DEFAULT_QUESTION_EXPORT_LIMIT && (
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() =>
                          ws.handleCopyText(
                            'All Client Questions',
                            formatQuestionsForCopy(ws.analysis, { limit: null }),
                          )
                        }
                      >
                        <CopyIcon />
                        <span>Copy all ({ws.analysis.questions.length})</span>
                      </button>
                    )}
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={!ws.hasActiveWorkspace}
                    title={
                      ws.hasActiveWorkspace &&
                      ws.analysis.questions.length > DEFAULT_QUESTION_EXPORT_LIMIT
                        ? `Copy top ${DEFAULT_QUESTION_EXPORT_LIMIT} of ${ws.analysis.questions.length} priority questions`
                        : 'Copy prioritized questions'
                    }
                    onClick={() =>
                      ws.handleCopyText(
                        ws.hasActiveWorkspace &&
                          ws.analysis.questions.length > DEFAULT_QUESTION_EXPORT_LIMIT
                          ? `Top ${DEFAULT_QUESTION_EXPORT_LIMIT} Questions`
                          : 'Client Questions',
                        formatQuestionsForCopy(ws.analysis),
                      )
                    }
                  >
                    <CopyIcon />
                    <span>Copy Questions</span>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={!ws.hasActiveWorkspace}
                    onClick={() => {
                      if (ws.baselineVersions.length === 0) {
                        ws.handleLockBaseline();
                      }
                      ws.handleSwitchTab('baseline', true);
                    }}
                  >
                    <ShieldCheckIcon size={14} />
                    <span>
                      {ws.baselineVersions.length > 0
                        ? `Baseline v${ws.latestBaselineVersion} Locked`
                        : 'Lock Baseline'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    disabled={!ws.hasActiveWorkspace}
                    onClick={() =>
                      ws.handleCopyText('Project Brief', formatBriefForCopy(ws.analysis))
                    }
                  >
                    <CopyIcon />
                    <span>Copy Brief</span>
                  </button>
                </div>
              </div>
            </section>

            <section className="kn-stats-grid" aria-label="Scope counts">
              <div className="kn-stat-tile">
                <div className="kn-stat-val" style={{ color: 'var(--emerald-fg)' }}>
                  {ws.confirmedCount}
                </div>
                <div className="kn-stat-label">Confirmed by quote</div>
              </div>
              <div className="kn-stat-tile">
                <div className="kn-stat-val" style={{ color: 'var(--amber-fg)' }}>
                  {ws.unclearCount}
                </div>
                <div className="kn-stat-label">Unclear wording</div>
              </div>
              <div className="kn-stat-tile">
                <div className="kn-stat-val" style={{ color: 'var(--neutral-fg)' }}>
                  {ws.missingCount}
                </div>
                <div className="kn-stat-label">Missing decisions</div>
              </div>
              <div className="kn-stat-tile">
                <div
                  className="kn-stat-val"
                  style={{ color: ws.openConflictCount > 0 ? 'var(--rose-fg)' : '#ffffff' }}
                >
                  {ws.openConflictCount > 0 ? ws.openConflictCount : `${ws.settledCardCount}/6`}
                </div>
                <div className="kn-stat-label">
                  {ws.openConflictCount > 0 ? 'Open conflicts' : 'Areas settled'}
                </div>
              </div>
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
          </div>
        </main>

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

      <div
        className="kn-mobile-tabs"
        role="tablist"
        aria-label="Mobile workspace navigation"
        aria-orientation="horizontal"
        inert={infoModal !== null ? true : undefined}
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
        inert={infoModal !== null}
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
        onClose={() => setInfoModal(null)}
        howBtnRef={howBtnRef}
        privacyBtnRef={privacyBtnRef}
      />
    </div>
  );
}
