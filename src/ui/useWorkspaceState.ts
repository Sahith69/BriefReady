import { useEffect, useRef, useState } from 'react';
import {
  CARD_ORDER,
  analyzeBriefRequest,
  areBaselinesCanonicallyEqual,
  createScopeBaseline,
  partitionChecklistItems,
} from '../engine/index.ts';
import type { BriefAnalysis, ScopeBaseline } from '../engine/index.ts';
import { copyPlainText } from './clipboardExport.ts';
import {
  clearSavedWorkspace,
  clearScopeBaseline,
  hasWorkspaceContent,
  loadCreepDiffDraft,
  loadCustomVagueWords,
  loadSavedWorkspace,
  loadScopeBaselines,
  mergeImportedBaselines,
  parseImportedBaselinesJson,
  reapplyCustomVagueWords,
  resolveInitialWorkspace,
  saveCreepDiffDraft,
  saveCustomVagueWords,
  saveScopeBaselines,
  saveWorkspace,
} from './storage.ts';
import type { CreepDiffDraft } from './storage.ts';
import type { ToastMessage } from './ToastRegion.tsx';
import type { KnockTabId } from './types.ts';

export interface NavTabDef {
  id: KnockTabId;
  label: string;
  shortLabel: string;
}

export const NAV_TABS: NavTabDef[] = [
  { id: 'review', label: 'Review & Quotes', shortLabel: 'Review' },
  { id: 'brief', label: 'Brief & Cards', shortLabel: 'Brief' },
  { id: 'checklist', label: 'Checklist', shortLabel: 'Tasks' },
  { id: 'replies', label: 'Questions & Replies', shortLabel: 'Replies' },
  { id: 'baseline', label: 'Baseline & Diff', shortLabel: 'Baseline' },
];

function loadInitialWorkspace(): {
  rawText: string;
  analysis: BriefAnalysis;
  customVagueWords: string[];
  baselineVersions: ScopeBaseline[];
  activeBaselineVersion: number;
} {
  const customVagueWords = loadCustomVagueWords();
  const baselineState = loadScopeBaselines();
  return {
    ...resolveInitialWorkspace(loadSavedWorkspace(), customVagueWords),
    customVagueWords,
    baselineVersions: baselineState.versions,
    activeBaselineVersion: baselineState.activeVersion,
  };
}

export function useWorkspaceState() {
  const [initial] = useState(loadInitialWorkspace);
  const [workspace, setWorkspace] = useState<{
    rawText: string;
    analysis: BriefAnalysis;
  }>({ rawText: initial.rawText, analysis: initial.analysis });
  const { rawText, analysis } = workspace;
  const [customVagueWords, setCustomVagueWords] = useState<string[]>(
    initial.customVagueWords,
  );
  const [baselineVersions, setBaselineVersions] = useState<ScopeBaseline[]>(
    initial.baselineVersions,
  );
  const [activeBaselineVersion, setActiveBaselineVersion] = useState<number>(
    initial.activeBaselineVersion,
  );

  const [activeTab, setActiveTab] = useState<KnockTabId>('review');
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState<{
    id: number;
    text: string;
  }>({ id: 0, text: '' });
  const [toastHovered, setToastHovered] = useState(false);

  const mainRef = useRef<HTMLElement | null>(null);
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
      try {
        window.localStorage.removeItem('briefready.workspace.v1');
      } catch {
        // ignore storage errors
      }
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
        setBaselineVersions([]);
        setActiveBaselineVersion(1);
        setWorkspace({
          rawText: '',
          analysis: analyzeBriefRequest(''),
        });
        return;
      }
      if (
        e.key === 'briefready.scopeBaseline.v1' ||
        e.key === 'briefready.scopeBaselineVersions.v1'
      ) {
        const nextBaselines = loadScopeBaselines();
        setBaselineVersions(nextBaselines.versions);
        setActiveBaselineVersion(nextBaselines.activeVersion);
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
    const timer = setTimeout(() => setToast(null), 2800);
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

  const handleSwitchTab = (nextTab: KnockTabId, moveFocusToMain = false) => {
    setActiveTab(nextTab);
    const label = NAV_TABS.find((t) => t.id === nextTab)?.label ?? nextTab;
    announce(`Switched to ${label} view.`);
    if (moveFocusToMain) {
      pendingTabFocusRef.current = true;
    }
  };

  const handleChangeRawText = (nextText: string) => {
    const bounded = nextText.length > 100_000 ? nextText.slice(0, 100_000) : nextText;
    if (!bounded.trim()) {
      setCustomVagueWords([]);
      saveCustomVagueWords([]);
      setBaselineVersions([]);
      setActiveBaselineVersion(1);
      clearScopeBaseline();
    }
    setWorkspace({
      rawText: bounded,
      analysis: analyzeBriefRequest(bounded, {
        customVagueWords: bounded.trim() ? customVagueWords : [],
      }),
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

  const handleRestoreWorkspace = (
    rawTextNext: string,
    analysisNext: BriefAnalysis,
    customWordsNext: string[],
  ) => {
    setCustomVagueWords(customWordsNext);
    saveCustomVagueWords(customWordsNext);
    setWorkspace({
      rawText: rawTextNext,
      analysis: analysisNext,
    });
    showNotice('Restored workspace from JSON backup.');
  };

  const captureSnapshot = () => ({
    rawText,
    analysis,
    customVagueWords,
    baselineVersions,
    activeBaselineVersion,
    activeTab,
    creepDraft: loadCreepDiffDraft(),
  });

  const applyDemoSnapshot = (next: {
    rawText: string;
    analysis: BriefAnalysis;
    customVagueWords: string[];
    baselineVersions: ScopeBaseline[];
    activeBaselineVersion: number;
    activeTab: KnockTabId;
    creepDraft: CreepDiffDraft | null;
  }) => {
    setCustomVagueWords(next.customVagueWords);
    saveCustomVagueWords(next.customVagueWords);
    setBaselineVersions(next.baselineVersions);
    setActiveBaselineVersion(next.activeBaselineVersion);
    if (next.baselineVersions.length > 0) {
      saveScopeBaselines({
        activeVersion: next.activeBaselineVersion,
        versions: next.baselineVersions,
      });
    } else {
      clearScopeBaseline();
    }
    saveCreepDiffDraft(next.creepDraft);
    setWorkspace({
      rawText: next.rawText,
      analysis: next.analysis,
    });
    setActiveTab(next.activeTab);
  };

  const handleNewBrief = () => {
    copySeqRef.current += 1;
    clearSavedWorkspace();
    setCustomVagueWords([]);
    setBaselineVersions([]);
    setActiveBaselineVersion(1);
    setWorkspace({
      rawText: '',
      analysis: analyzeBriefRequest(''),
    });
    setActiveTab('review');
    showNotice('Started a fresh blank brief.');
  };

  const activeScopeBaseline =
    baselineVersions.find((b) => (b.version ?? 1) === activeBaselineVersion) ??
    baselineVersions[baselineVersions.length - 1] ??
    null;

  const latestBaselineVersion = baselineVersions.reduce(
    (max, b) => Math.max(max, b.version ?? 1),
    0,
  );

  const handleLockBaseline = () => {
    if (!hasActiveWorkspace) {
      return;
    }
    const nextVersion = latestBaselineVersion + 1;
    const prevLatest = baselineVersions[baselineVersions.length - 1];
    const next = createScopeBaseline(analysis, {
      version: nextVersion,
      supersedesBaselineId: prevLatest?.id,
    });
    const nextVersions = [...baselineVersions, next].slice(-20);
    setBaselineVersions(nextVersions);
    setActiveBaselineVersion(nextVersion);
    const savedOk = saveScopeBaselines({ activeVersion: nextVersion, versions: nextVersions });
    showNotice(
      savedOk
        ? `Locked scope baseline v${nextVersion} on this device.`
        : `Locked v${nextVersion} in memory, but browser storage failed — export .json backup.`,
      !savedOk,
    );
  };

  const handleSelectBaselineVersion = (version: number) => {
    setActiveBaselineVersion(version);
    saveScopeBaselines({ activeVersion: version, versions: baselineVersions });
  };

  const handleUnlockBaseline = () => {
    setBaselineVersions([]);
    setActiveBaselineVersion(1);
    clearScopeBaseline();
    showNotice('Unlocked scope baselines.');
  };

  const handleAcknowledgeBaseline = (
    version: number,
    ack: ScopeBaseline['clientAcknowledged'],
  ) => {
    const safeAck = ack
      ? { ...ack, confirmationQuote: ack.confirmationQuote.slice(0, 1000) }
      : ack;
    const nextVersions = baselineVersions.map((b) =>
      (b.version ?? 1) === version ? { ...b, clientAcknowledged: safeAck } : b,
    );
    setBaselineVersions(nextVersions);
    const savedOk = saveScopeBaselines({
      activeVersion: activeBaselineVersion,
      versions: nextVersions,
    });
    showNotice(
      savedOk
        ? `Saved client acknowledgement on baseline v${version}.`
        : 'Saved acknowledgement in memory, but browser storage failed — export .json backup.',
      !savedOk,
    );
  };

  const handleImportBaselines = (rawJson: string, mode: 'merge' | 'replace') => {
    const parsed = parseImportedBaselinesJson(rawJson);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error } as const;
    }
    if (mode === 'replace') {
      setBaselineVersions(parsed.versions);
      setActiveBaselineVersion(parsed.activeVersion);
      const savedOk = saveScopeBaselines({
        activeVersion: parsed.activeVersion,
        versions: parsed.versions,
      });
      showNotice(
        savedOk
          ? `Replaced baselines with ${parsed.versions.length} imported version(s).`
          : 'Replaced baselines in memory, but browser storage failed.',
        !savedOk,
      );
      return { ok: true } as const;
    }
    const merged = mergeImportedBaselines(baselineVersions, parsed.versions);
    setBaselineVersions(merged.versions);
    setActiveBaselineVersion(merged.activeVersion);
    const savedOk = saveScopeBaselines({
      activeVersion: merged.activeVersion,
      versions: merged.versions,
    });
    showNotice(
      !savedOk
        ? 'Merged baselines in memory, but browser storage failed.'
        : merged.renumberedCount > 0
          ? `Merged baselines (${merged.renumberedCount} colliding version renumbered).`
          : `Merged ${parsed.versions.length} imported baseline(s).`,
      !savedOk,
    );
    return { ok: true } as const;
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
      showNotice('Clipboard blocked — use Export .txt or copy from preview.', true);
    }
  };

  const confirmedCount = hasActiveWorkspace
    ? analysis.items.filter((i) => i.status === 'Confirmed' && i.provenance !== 'builder').length
    : 0;
  const hasBuilderOverrides = analysis.items.some((i) => i.provenance === 'builder');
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
  const pendingConflictCount = analysis.conflicts.filter(
    (c) => !c.resolvedAction || c.clientInformed === false,
  ).length;
  const canLockNewVersion =
    baselineVersions.length === 0 ||
    !areBaselinesCanonicallyEqual(
      createScopeBaseline(analysis),
      baselineVersions[baselineVersions.length - 1],
    );

  const gateHeadline = !hasActiveWorkspace
    ? 'Paste a client request to extract confirmed requirements, highlight quotes, and surface open questions.'
    : openConflictCount > 0
      ? `${openConflictCount} contradictory client update(s) need review before locking scope.`
      : settledCardCount === CARD_ORDER.length
        ? hasBuilderOverrides
          ? 'All 6 scope areas have direction filled in (unconfirmed builder edits stay separate from client quotes).'
          : 'All 6 scope areas have confirmed direction backed by verbatim client quotes.'
        : 'Client wording matched to verbatim quotes. Unclear wording and missing decisions stay separate until confirmed.';

  const badgeForTab = (id: KnockTabId): { text: string; isAlert?: boolean } | null => {
    if (!hasActiveWorkspace) {
      return null;
    }
    switch (id) {
      case 'review':
        return { text: unclearCount > 0 ? String(unclearCount) : '✓' };
      case 'brief': {
        const openCards = Math.max(0, CARD_ORDER.length - settledCardCount);
        return { text: openCards > 0 ? String(openCards) : '✓' };
      }
      case 'checklist': {
        const { deliverables } = partitionChecklistItems(analysis.checklist);
        const openDeliverables = deliverables.filter(
          (c) => c.status === 'To be confirmed',
        ).length;
        return { text: openDeliverables > 0 ? String(openDeliverables) : '✓' };
      }
      case 'replies': {
        const pendingTotal = analysis.questions.length + openConflictCount;
        return {
          text: pendingTotal > 0 ? (openConflictCount > 0 ? `! ${pendingTotal}` : String(pendingTotal)) : '✓',
          isAlert: openConflictCount > 0,
        };
      }
      case 'baseline':
        return {
          text: baselineVersions.length > 0 ? `v${latestBaselineVersion}` : 'Unlocked',
        };
    }
  };

  return {
    rawText,
    analysis,
    customVagueWords,
    baselineVersions,
    activeBaselineVersion,
    activeScopeBaseline,
    latestBaselineVersion,
    canLockNewVersion,
    pendingConflictCount,
    activeTab,
    toast,
    setToast,
    toastHovered,
    setToastHovered,
    liveAnnouncement,
    mainRef,
    hasActiveWorkspace,
    confirmedCount,
    unclearCount,
    missingCount,
    settledCardCount,
    openConflictCount,
    gateHeadline,
    badgeForTab,
    announce,
    showNotice,
    handleSwitchTab,
    handleChangeRawText,
    handleUpdateCustomVagueWords,
    handleRestoreWorkspace,
    captureSnapshot,
    applyDemoSnapshot,
    handleNewBrief,
    handleLockBaseline,
    handleSelectBaselineVersion,
    handleUnlockBaseline,
    handleAcknowledgeBaseline,
    handleImportBaselines,
    updateAnalysis,
    handleCopyText,
  };
}
