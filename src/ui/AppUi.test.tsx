import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_LINT_CONCEPT_GROUPS,
  analyzeBriefRequest,
  applyClientReply,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  lintScopeEdit,
  recordKeptLintWarning,
  resolveScopeConflict,
  resolveUncertainSplit,
  setCardBuilderGuess,
  toggleChecklistItem,
  updateBriefItem,
} from '../engine/index.ts';
import { AppShell } from './AppShell.tsx';
import { BriefCardsTab } from './BriefCardsTab.tsx';
import { ChecklistTab } from './ChecklistTab.tsx';
import { DemoShowcase } from './DemoShowcase.tsx';
import { EditLintWarnings } from './EditLintWarnings.tsx';
import { HighlightedText } from './HighlightedText.tsx';
import { RepliesTab } from './RepliesTab.tsx';
import { ReplyLedgerPanel } from './ReplyLedgerPanel.tsx';
import { RequestReviewTab } from './RequestReviewTab.tsx';
import { ScopeBaselinePanel } from './ScopeBaselinePanel.tsx';
import { deriveBriefMetaLine } from './projectTitle.ts';
import { buildHighlightSlices } from './highlight.ts';
import { findManualSplitBoundaries, splitRawTextAtSegmentBoundary } from './manualSplit.ts';
import {
  clearSavedWorkspace,
  exportWorkspaceBackupJson,
  loadCreepDiffDraft,
  loadCustomVagueWords,
  loadSavedWorkspace,
  loadScopeBaseline,
  loadScopeBaselines,
  mergeImportedBaselines,
  parseImportedBaselinesJson,
  parseImportedWorkspaceBackupJson,
  reapplyCustomVagueWords,
  resolveInitialWorkspace,
  saveCreepDiffDraft,
  saveCustomVagueWords,
  saveScopeBaseline,
  saveScopeBaselines,
  saveWorkspace,
} from './storage.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('BriefReady production UI rendering, persistence, and XSS safety', () => {
  it('renders clean blank initial state with zeros and no examples or premature Next Step question', () => {
    const html = renderToStaticMarkup(<AppShell />);
    expect(html).toContain('BriefReady');
    expect(html).toContain('New Project Intake');
    expect(html).toContain('Client Message or Chat');
    expect(html).not.toContain('Try an example request');
    expect(html).not.toContain('Examples');
    expect(html).not.toContain('Next Step');
    expect(html).not.toContain('Who writes the text');
    expect(html).not.toContain('Vague + Exclusion + Friday Cap');
  });

  it('uses Confirmed · Included, Confirmed + Unclear wording, Builder guess labels, and A/B/C options consistently', () => {
    const sample = "Build a modern website quickly. We don't need a blog. No later than Friday.";
    const analysis = analyzeBriefRequest(sample);

    const reviewHtml = renderToStaticMarkup(
      <RequestReviewTab
        mode="review"
        rawText={sample}
        hasInput
        analysis={analysis}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(reviewHtml).toContain('Confirmed + Unclear wording');
    expect(reviewHtml).not.toContain('Verified · Included');

    const briefCollapsedHtml = renderToStaticMarkup(
      <BriefCardsTab
        hasInput
        analysis={analysis}
        onUpdateItem={() => {}}
        onSetBuilderGuess={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(briefCollapsedHtml).toContain('Expand all');
    expect(briefCollapsedHtml).toContain('aria-expanded="false"');
    expect(briefCollapsedHtml).not.toContain('br-box-body');
    expect(briefCollapsedHtml).toContain('Missing: which pages and how many?');
    expect(briefCollapsedHtml).toContain('blocker');

    const briefHtml = renderToStaticMarkup(
      <BriefCardsTab
        hasInput
        analysis={analysis}
        onUpdateItem={() => {}}
        onSetBuilderGuess={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
        defaultExpanded
      />,
    );
    expect(briefHtml).toContain('br-cards-grid');
    expect(briefHtml).toContain('br-cards-col');
    expect(briefHtml).toContain('br-scope-box');
    expect(briefHtml).toContain('Collapse all');
    expect(briefHtml).toContain('Confirmed · Included');
    expect(briefHtml).toContain('Confirmed · Excluded');
    expect(briefHtml).toContain('Builder guess, not confirmed');
    expect(briefHtml).not.toContain('Your Working Note');
    expect(briefHtml).not.toContain('Verified · Included');

    const repliesHtml = renderToStaticMarkup(
      <RepliesTab
        hasInput
        analysis={analysis}
        onApplyReply={() => {}}
        onResolveConflict={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(repliesHtml).toContain('(A) Client provides all content');
    expect(repliesHtml).toContain('(B) Builder writes/sources content');
    expect(repliesHtml).toContain('(C) Not decided yet');
  });

  it('escapes untrusted HTML and script payloads safely inside HighlightedText', () => {
    const xss = '<script>alert(1)</script> Build a website with <img src=x onerror=alert(1)> photos.';
    const analysis = analyzeBriefRequest(xss);
    const html = renderToStaticMarkup(
      <HighlightedText text={xss} items={analysis.items} messageId="original" />,
    );

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img ');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('builds non-overlapping highlight slices across both initial requests and replies', () => {
    const text = "Build a website. We don't need a blog.";
    const base = analyzeBriefRequest(text);
    const origSlices = buildHighlightSlices(text, base.items, 'original');
    expect(origSlices.map((s) => s.text).join('')).toBe(text);
    expect(origSlices.some((s) => s.variant === 'excluded')).toBe(true);

    const replied = applyClientReply(base, '1A, 4 pages, May 22.');
    const replyMsg = replied.messages.find((m) => m.id === 'reply-1')!;
    const replySlices = buildHighlightSlices(replyMsg.text, replied.items, 'reply-1');
    expect(replySlices.map((s) => s.text).join('')).toBe(replyMsg.text);
    expect(replySlices.some((s) => s.variant === 'confirmed')).toBe(true);
  });

  it('persists, restores, clears, and safely rejects corrupted workspace storage', () => {
    const store = createMemoryStorage();
    const rawText = 'Build a 3-page website.';
    const analysis = analyzeBriefRequest(rawText);

    saveWorkspace({ rawText, analysis }, store);
    const loaded = loadSavedWorkspace(store);
    expect(loaded?.rawText).toBe(rawText);
    expect(loaded?.analysis.items.length).toBe(analysis.items.length);

    clearSavedWorkspace(store);
    expect(loadSavedWorkspace(store)).toBeNull();

    store.setItem('briefready.workspace.v1', '{broken-json');
    expect(loadSavedWorkspace(store)).toBeNull();

    store.setItem('briefready.workspace.v1', JSON.stringify({ rawText: 123 }));
    expect(loadSavedWorkspace(store)).toBeNull();

    // Array cards, missing card keys, invalid enums, and __proto__ must be rejected cleanly
    store.setItem(
      'briefready.workspace.v1',
      JSON.stringify({
        rawText: 'hi',
        analysis: {
          messages: [{ id: 'original', label: 'Original Request', text: 'hi' }],
          cards: [],
          items: [],
          coverage: [],
          checklist: [],
          questions: [],
          conflicts: [],
        },
      }),
    );
    expect(loadSavedWorkspace(store)).toBeNull();

    store.setItem(
      'briefready.workspace.v1',
      '{"rawText":"hi","analysis":{"messages":[{"id":"original","label":"Original Request","text":"hi"}],"cards":{"__proto__":{"polluted":true},"goal":{"id":"goal","title":"Goal","readiness":"Empty","blockedBy":[],"blockerReasons":[],"items":[]}},"items":[{"id":"x","cardId":"constructor","text":"t","status":"Confirmed","provenance":"client","sourceMessageId":"original"}],"coverage":[],"checklist":[],"questions":[],"conflicts":[]}}',
    );
    expect(loadSavedWorkspace(store)).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('renders semantic heading hierarchy, skip link, landmark separation, and accessible controls', () => {
    const html = renderToStaticMarkup(<AppShell />);
    expect(html).toContain('<h1');
    expect(html).toContain('Skip to main content');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-selected="true"');

    const sample = 'Launch by June 10 with modern site.';
    const analysis = analyzeBriefRequest(sample);
    const hlHtml = renderToStaticMarkup(
      <HighlightedText text={sample} items={analysis.items} messageId="original" />,
    );
    expect(hlHtml).toContain('class="sr-only"');

    const reviewHtml = renderToStaticMarkup(
      <RequestReviewTab
        mode="review"
        rawText={sample}
        hasInput
        analysis={analysis}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(reviewHtml).toContain('<h2');
  });

  it('splits outer highlight spans around nested higher-priority highlights rather than dropping them', () => {
    const text = 'Live on our domain with a modern blog.';
    const analysis = analyzeBriefRequest(text);
    const slices = buildHighlightSlices(text, analysis.items, 'original');
    expect(slices.map((s) => s.text).join('')).toBe(text);
    expect(slices.some((s) => s.variant === 'unclear' && s.text.includes('modern'))).toBe(true);
    expect(slices.some((s) => s.variant === 'confirmed' && s.text.includes('blog'))).toBe(true);

    const siblingText = "We don't need a blog and we want a gallery.";
    const siblingRes = analyzeBriefRequest(siblingText);
    const siblingSlices = buildHighlightSlices(siblingText, siblingRes.items, 'original');
    expect(siblingSlices.some((s) => s.variant === 'excluded')).toBe(true);
    expect(siblingSlices.some((s) => s.variant === 'confirmed' && s.text.includes('gallery'))).toBe(true);
  });

  it('re-analyzes unedited saved initial drafts with current engine rules while preserving edited/replied workspaces', () => {
    const raw = 'hey need a project  by 10/12/20';
    const current = analyzeBriefRequest(raw);
    // Simulate a stale localStorage payload from an older engine version marking 10/12/20 Confirmed
    const staleSaved = {
      rawText: raw,
      analysis: {
        ...current,
        items: current.items.map((item) =>
          item.key === 'deadline_date'
            ? { ...item, status: 'Confirmed' as const, scopeTag: 'Included' as const }
            : item,
        ),
      },
    };

    const refreshed = resolveInitialWorkspace(staleSaved);
    expect(refreshed.analysis.items.find((i) => i.key === 'deadline_date')?.status).toBe('Unclear');

    const withEdit = {
      rawText: raw,
      analysis: {
        ...staleSaved.analysis,
        checklist: [
          ...staleSaved.analysis.checklist,
          {
            id: 'chk-user-1',
            cardId: 'features' as const,
            text: 'Custom note',
            checked: false,
            status: 'Confirmed' as const,
            provenance: 'builder' as const,
          },
        ],
      },
    };
    const preserved = resolveInitialWorkspace(withEdit);
    expect(preserved.analysis.checklist.some((c) => c.id === 'chk-user-1')).toBe(true);
  });

  it('renders platform-neutral Next Step, card hints, and interactive project-type options when project type is missing', () => {
    const raw = 'hey need a project  by 13/12/2026 need upi feature';
    const analysis = analyzeBriefRequest(raw);

    const reviewHtml = renderToStaticMarkup(
      <RequestReviewTab
        mode="review"
        rawText={raw}
        hasInput
        analysis={analysis}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(reviewHtml).toContain('What type of project is this');
    expect(reviewHtml).not.toContain('Who writes the text');

    const cardsHtml = renderToStaticMarkup(
      <BriefCardsTab
        hasInput
        analysis={analysis}
        onUpdateItem={() => {}}
        onSetBuilderGuess={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(cardsHtml).toContain('Missing: project type, main goal, and audience?');
    expect(cardsHtml).not.toContain('Missing: which pages and how many?');

    const repliesHtml = renderToStaticMarkup(
      <RepliesTab
        hasInput
        analysis={analysis}
        onApplyReply={() => {}}
        onResolveConflict={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(repliesHtml).toContain('class="tag-neutral tag-neutral-btn font-mono"');
    expect(repliesHtml).toContain('role="group"');
    expect(repliesHtml).toContain('(C) Mobile app (iOS / Android)');
    expect(repliesHtml).toContain('Unlocks 1 area');
    expect(repliesHtml).not.toContain('main goal of the website');

    // When > 5 questions exist, RepliesTab renders both Copy Questions (top 5 default) and Copy all
    const manyQuestionsBrief = analyzeBriefRequest(
      'I need a simple and clean, creative, artistic website that is easy to navigate and without unnecessary complexity, to sell drawings.',
    );
    const manyRepliesHtml = renderToStaticMarkup(
      <RepliesTab
        hasInput
        analysis={manyQuestionsBrief}
        onApplyReply={() => {}}
        onResolveConflict={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(manyRepliesHtml).toContain('Copy Questions');
    expect(manyRepliesHtml).toContain('Copy all');
    expect(manyRepliesHtml).toContain('Show all (7)');
    expect(manyRepliesHtml).toContain('WhatsApp');
    expect(manyRepliesHtml).toContain('>Reply<');

    const reasonBrief = analyzeBriefRequest('Build a website. No blog.');
    const reasonSlices = buildHighlightSlices(
      'Build a website. No blog.',
      reasonBrief.items,
      'original',
    );
    const blogSlice = reasonSlices.find((s) => s.variant === 'excluded');
    expect(blogSlice?.label).toContain('Explicitly excluded by client');
  });

  it('rejects malformed optional arrays/strings in persisted storage and renders overlapping highlights without losing slices', () => {
    const store = createMemoryStorage();
    const valid = analyzeBriefRequest('Build a website.');
    saveWorkspace({ rawText: 'Build a website.', analysis: valid }, store);
    const parsed = JSON.parse(store.getItem('briefready.workspace.v1')!);
    parsed.analysis.questions[0].options = 'not-an-array';
    store.setItem('briefready.workspace.v1', JSON.stringify(parsed));
    expect(loadSavedWorkspace(store)).toBeNull();

    const overlapText = 'Maybe build a modern blog here.';
    const overlapSlices = buildHighlightSlices(
      overlapText,
      [
        {
          id: 'outer-1',
          cardId: 'goal',
          text: 'Outer confirmed phrase',
          status: 'Confirmed',
          scopeTag: 'Included',
          provenance: 'client',
          span: { start: 0, end: 25, sourceMessageId: 'original' },
          sourceMessageId: 'original',
        },
        {
          id: 'inner-1',
          cardId: 'goal',
          text: 'Vague term: "modern"',
          status: 'Unclear',
          provenance: 'client',
          span: { start: 14, end: 20, sourceMessageId: 'original' },
          sourceMessageId: 'original',
        },
      ],
      'original',
    );
    expect(overlapSlices.map((s) => s.text).join('')).toBe(overlapText);
    expect(overlapSlices.some((s) => s.variant === 'confirmed' && s.text === 'Maybe build a ')).toBe(true);
    expect(overlapSlices.some((s) => s.variant === 'unclear' && s.text === 'modern')).toBe(true);
    expect(overlapSlices.some((s) => s.variant === 'confirmed' && s.text === ' blog')).toBe(true);
  });

  it('auto-collapses Quote Highlights on long briefs and paginates Line-by-Line Review at 5 sentences per page', () => {
    const shortText = 'Build a website. No blog.';
    const shortAnalysis = analyzeBriefRequest(shortText);
    const shortHtml = renderToStaticMarkup(
      <RequestReviewTab
        mode="review"
        defaultSubTab="source"
        rawText={shortText}
        hasInput
        analysis={shortAnalysis}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(shortHtml).toContain('Collapse');
    expect(shortHtml).toContain('kn-mark');

    const longText = Array.from({ length: 12 }, (_, idx) =>
      idx === 0
        ? 'Build a modern website for our clinic.'
        : `Requirement line ${idx + 1} with appointment booking and contact form details.`,
    ).join('\n');
    const longAnalysis = analyzeBriefRequest(longText);
    const longSourceHtml = renderToStaticMarkup(
      <RequestReviewTab
        mode="review"
        defaultSubTab="source"
        rawText={longText}
        hasInput
        analysis={longAnalysis}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(longSourceHtml).toContain('Expand');
    expect(longSourceHtml).toContain('Collapsed for long brief');
    const longHtml = renderToStaticMarkup(
      <RequestReviewTab
        mode="review"
        rawText={longText}
        hasInput
        analysis={longAnalysis}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(longHtml).toContain('Showing 1–5 of 12 · Page 1 of 3');
    expect(longHtml).toContain('Confirmed (12)');
    expect(longHtml).toContain('Unclear (1)');
  });

  it('renders live edit linter warnings, non-blocking recovery buttons, concept group list, and multi-reply ledger state', () => {
    const base = analyzeBriefRequest(
      "Bakery website with online ordering using UPI. We don't need a blog, and no login. Live no later than 15 Jan 2027.",
    );
    const withBlockedGuess = setCardBuilderGuess(base, 'features', 'Maybe add a blog later');
    const briefHtml = renderToStaticMarkup(
      <BriefCardsTab
        hasInput
        analysis={withBlockedGuess}
        onUpdateItem={() => {}}
        onSetBuilderGuess={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
        defaultExpanded
      />,
    );
    expect(briefHtml).toContain(
      `Live edit linter active (${SUPPORTED_LINT_CONCEPT_GROUPS.length} concept groups)`,
    );
    expect(briefHtml).toContain('Re-adds excluded scope');
    expect(briefHtml).toContain('Clear guess');
    expect(briefHtml).toContain('Keep anyway');

    const editWarnings = lintScopeEdit('Add newsletter signup', base, {
      targetCardId: 'features',
    });
    const warnHtml = renderToStaticMarkup(
      <EditLintWarnings
        warnings={editWarnings}
        onRevert={() => {}}
        onMoveToBuilderGuess={() => {}}
        onKeepAnyway={() => {}}
      />,
    );
    expect(warnHtml).toContain('Unquoted scope');
    expect(warnHtml).toContain('Revert edit');
    expect(warnHtml).toContain('Move to Builder guess');
    expect(warnHtml).toContain('Keep anyway');

    const checklistHtml = renderToStaticMarkup(
      <ChecklistTab
        hasInput
        analysis={base}
        onToggleItem={() => {}}
        onEditItem={() => {}}
        onAddItem={() => {}}
        onRemoveItem={() => {}}
        onMoveToBuilderGuess={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(checklistHtml).toContain('Remove:');

    const r1 = applyClientReply(base, 'Sounds good');
    const r2 = applyClientReply(r1, "Launch on 20 Jan 2027, and we'll send photos.");
    const resolved =
      r2.conflicts[0] !== undefined
        ? resolveScopeConflict(r2, r2.conflicts[0].id, 'kept_original')
        : r2;

    const repliesHtml = renderToStaticMarkup(
      <RepliesTab
        hasInput
        analysis={resolved}
        onApplyReply={() => {}}
        onResolveConflict={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(repliesHtml).toContain('Reply Ledger (2)');
    const ledgerHtml = renderToStaticMarkup(
      <RepliesTab
        hasInput
        analysis={resolved}
        defaultSubTab="ledger"
        onApplyReply={() => {}}
        onResolveConflict={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(ledgerHtml).toContain('Ignored as vague');
    expect(ledgerHtml).toContain('Settled items');
    expect(ledgerHtml).toContain('Resolved: kept original');

    const store = createMemoryStorage();
    saveWorkspace({ rawText: base.messages[0].text, analysis: resolved }, store);
    expect(loadSavedWorkspace(store)?.analysis.replyLedger?.length).toBe(2);

    const corrupt = JSON.parse(store.getItem('briefready.workspace.v1')!);
    corrupt.analysis.replyLedger = [{ id: 123 }];
    store.setItem('briefready.workspace.v1', JSON.stringify(corrupt));
    expect(loadSavedWorkspace(store)).toBeNull();
  });

  it('rejects corrupted conflict snapshots, negative coverage spans, and oversized storage gracefully', () => {
    const store = createMemoryStorage();
    const base = analyzeBriefRequest(
      "Bakery website with online ordering. Live no later than 15 Jan 2027.",
    );
    const r1 = applyClientReply(base, 'Launch on 20 Jan 2027.');
    saveWorkspace({ rawText: base.messages[0].text, analysis: r1 }, store);

    const badSnap = JSON.parse(store.getItem('briefready.workspace.v1')!);
    badSnap.analysis.conflicts[0].originalItemSnapshot = {
      id: 'x',
      cardId: 'deadline',
      text: 't',
      status: 'Unclear',
      provenance: 'client',
      sourceMessageId: 'original',
      ambiguousMatches: 'not-an-array',
    };
    store.setItem('briefready.workspace.v1', JSON.stringify(badSnap));
    expect(loadSavedWorkspace(store)).toBeNull();

    saveWorkspace({ rawText: base.messages[0].text, analysis: base }, store);
    const badCov = JSON.parse(store.getItem('briefready.workspace.v1')!);
    badCov.analysis.coverage[0].start = -5;
    store.setItem('briefready.workspace.v1', JSON.stringify(badCov));
    expect(loadSavedWorkspace(store)).toBeNull();

    // saveWorkspace returns false when storage throws QuotaExceededError
    const throwingStore = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(saveWorkspace({ rawText: base.messages[0].text, analysis: base }, throwingStore)).toBe(false);
    expect(loadSavedWorkspace(throwingStore)).toBeNull();
  });

  it('keeps Reply #1 highlight switcher accessible even when a long initial brief auto-collapses', () => {
    const longText = Array.from({ length: 10 }, (_, idx) =>
      `Requirement line ${idx + 1} with appointment booking and contact details.`,
    ).join('\n');
    const base = analyzeBriefRequest(longText);
    const replied = applyClientReply(base, '4 pages, launch May 20, 2027.');
    const html = renderToStaticMarkup(
      <RequestReviewTab
        mode="review"
        defaultSubTab="source"
        rawText={longText}
        hasInput
        analysis={replied}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(html).toContain('Collapsed for long brief');
    expect(html).toContain('Message highlight source');
    expect(html).toContain('Reply #1');
  });

  it('renders accessible tablist/tabpanel roles and distinct Reply button labels', () => {
    const html = renderToStaticMarkup(<AppShell />);
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tab"');
    expect(html).toContain('role="tabpanel"');

    const analysis = analyzeBriefRequest('Build a website.');
    const repliesHtml = renderToStaticMarkup(
      <RepliesTab
        hasInput
        analysis={analysis}
        onApplyReply={() => {}}
        onResolveConflict={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(repliesHtml).toContain('aria-label="Target question in Client Reply:');
  });

  it('renders split clause badge on run-on messy chat and custom vague words chip UI + persistence', () => {
    const messy = 'need modern bakery site no blog launch friday';
    const messyAnalysis = analyzeBriefRequest(messy, {
      customVagueWords: ['flashy'],
    });
    const reviewHtml = renderToStaticMarkup(
      <RequestReviewTab
        mode="review"
        rawText={messy}
        hasInput
        analysis={messyAnalysis}
        customVagueWords={['flashy']}
        onChangeCustomVagueWords={() => {}}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    const intakeHtml = renderToStaticMarkup(
      <RequestReviewTab
        mode="intake"
        rawText={messy}
        hasInput
        analysis={messyAnalysis}
        customVagueWords={['flashy']}
        onChangeCustomVagueWords={() => {}}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(reviewHtml).toContain('split clause');
    expect(intakeHtml).toContain('Custom vague words');
    expect(intakeHtml).toContain('Remove custom vague word: flashy');

    const store = createMemoryStorage();
    saveCustomVagueWords(['flashy', 'kitschy'], store);
    expect(loadCustomVagueWords(store)).toEqual(['flashy', 'kitschy']);

    const unedited = analyzeBriefRequest('We want a flashy website.');
    const restored = resolveInitialWorkspace(
      { rawText: 'We want a flashy website.', analysis: unedited },
      loadCustomVagueWords(store),
    );
    expect(
      restored.analysis.items.some((i) => i.status === 'Unclear' && /flashy/i.test(i.quote ?? i.text)),
    ).toBe(true);

    clearSavedWorkspace(store);
    expect(loadCustomVagueWords(store)).toEqual([]);
  });

  it('renders ScopeBaselinePanel, persists locked baseline locally, and clears it on Clear/New', () => {
    const base = analyzeBriefRequest(
      "Bakery website with online ordering using UPI. We don't need a blog. Budget ₹40,000. Live no later than 15 Jan 2027.",
    );
    const unlockedHtml = renderToStaticMarkup(
      <ScopeBaselinePanel
        hasInput
        baseline={null}
        customVagueWords={[]}
        onLockBaseline={() => {}}
        onUnlockBaseline={() => {}}
        onCopyText={() => {}}
      />,
    );
    expect(unlockedHtml).toContain('Lock Scope Baseline');

    const baseline = createScopeBaseline(base, { lockedAt: '2026-12-18T11:00:00.000Z' });
    const lockedHtml = renderToStaticMarkup(
      <ScopeBaselinePanel
        hasInput
        baseline={baseline}
        customVagueWords={[]}
        onLockBaseline={() => {}}
        onUnlockBaseline={() => {}}
        onCopyText={() => {}}
      />,
    );
    expect(lockedHtml).toContain('Locked on device');
    expect(lockedHtml).toContain('Copy Scope Receipt');
    expect(lockedHtml).toContain('Check Scope Creep');

    const store = createMemoryStorage();
    expect(saveScopeBaseline(baseline, store)).toBe(true);
    expect(loadScopeBaseline(store)?.explicitDate?.token).toBe('15 jan 2027');

    // Clear / New erases the locked baseline from device storage
    clearSavedWorkspace(store);
    expect(loadScopeBaseline(store)).toBeNull();
  });

  it('uses valid ScopeBaselinePanel tokens/badges, wires customVagueWords cleanly without dropping replies, enforces 24px touch targets, and validates baseline sub-fields', () => {
    // 1. ScopeBaselinePanel uses real CSS tokens, badge pills, <h2> heading, and shows relativeDeadline
    const unlockedPanelHtml = renderToStaticMarkup(
      <ScopeBaselinePanel
        hasInput
        baseline={null}
        customVagueWords={[]}
        onLockBaseline={() => {}}
        onUnlockBaseline={() => {}}
        onCopyText={() => {}}
      />,
    );
    expect(unlockedPanelHtml).toContain('class="kn-well"');
    expect(unlockedPanelHtml).not.toContain('kn-quote-block');

    const relAnalysis = analyzeBriefRequest('Bakery website. Launch by Friday.');
    const relBaseline = createScopeBaseline(relAnalysis, { lockedAt: '2026-12-18T11:30:00.000Z' });
    const panelHtml = renderToStaticMarkup(
      <ScopeBaselinePanel
        hasInput
        baseline={relBaseline}
        customVagueWords={[]}
        onLockBaseline={() => {}}
        onUnlockBaseline={() => {}}
        onCopyText={() => {}}
      />,
    );
    expect(panelHtml).toContain('<h2 class="kn-eyebrow">Locked Scope Baseline');
    expect(panelHtml).toContain('badge-pill badge-pill-verified');
    expect(panelHtml).toContain('timeline (unclear) Friday');
    expect(panelHtml).not.toContain('kn-badge');
    expect(panelHtml).not.toContain('kn-quote-block');
    expect(panelHtml).not.toContain('--text-secondary');
    expect(panelHtml).not.toContain('--text-primary');
    expect(panelHtml).not.toContain('--emerald-border');

    // 2. AppShell tabpanel uses aria-label instead of broken hidden rail aria-labelledby
    const shellHtml = renderToStaticMarkup(<AppShell />);
    expect(shellHtml).toContain('role="tabpanel" aria-label="Review &amp; Quotes"');

    // 3. IntakePane custom vague remove button satisfies 24x24px minimum target
    const reviewHtml = renderToStaticMarkup(
      <RequestReviewTab
        mode="intake"
        rawText="Make it punchy"
        hasInput
        analysis={analyzeBriefRequest('Make it punchy', { customVagueWords: ['punchy'] })}
        customVagueWords={['punchy']}
        onChangeCustomVagueWords={() => {}}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(reviewHtml).toContain('min-width:24px;min-height:24px');

    // 4. BriefCardsTab builder guess live linter catches custom vague words
    const cardsWithCustomGuess = setCardBuilderGuess(
      analyzeBriefRequest('Bakery website.'),
      'goal',
      'Make hero punchy',
    );
    const briefHtml = renderToStaticMarkup(
      <BriefCardsTab
        hasInput
        analysis={cardsWithCustomGuess}
        customVagueWords={['punchy']}
        onUpdateItem={() => {}}
        onSetBuilderGuess={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
        defaultExpanded
      />,
    );
    expect(briefHtml).toContain('Adds vague wording');
    expect(briefHtml).toContain('punchy');

    // 5. reapplyCustomVagueWords preserves replies, manual edits, and checklist toggles
    const multiTurn = applyClientReply(
      analyzeBriefRequest('Bakery website. Make the homepage punchy.'),
      '4 pages and make it breezy.',
    );
    const siteItem = multiTurn.items.find((i) => i.key === 'site_website')!;
    const edited = updateBriefItem(multiTurn, siteItem.id, { text: 'Artisan bakery site' });
    const toggled = toggleChecklistItem(edited, edited.checklist[0].id);
    const withCustom = reapplyCustomVagueWords(toggled, ['punchy', 'breezy']);

    expect(withCustom.messages).toHaveLength(2);
    expect(withCustom.items.some((i) => i.text === 'Artisan bakery site')).toBe(true);
    expect(withCustom.checklist.some((c) => c.checked)).toBe(true);
    expect(withCustom.items.filter((i) => i.key?.startsWith('vague:custom:'))).toHaveLength(2);

    const clearedCustom = reapplyCustomVagueWords(withCustom, []);
    expect(clearedCustom.messages).toHaveLength(2);
    expect(clearedCustom.items.some((i) => i.key?.startsWith('vague:custom:'))).toBe(false);

    // 6. loadScopeBaseline rejects corrupted nested rawNegatedClauses / explicitDate / sourceMessages
    const store = createMemoryStorage();
    saveScopeBaseline(relBaseline, store);
    const corruptRaw = JSON.parse(store.getItem('briefready.scopeBaseline.v1')!);
    corruptRaw.rawNegatedClauses = [{ quote: 123 }];
    store.setItem('briefready.scopeBaseline.v1', JSON.stringify(corruptRaw));
    expect(loadScopeBaseline(store)).toBeNull();

    saveScopeBaseline(relBaseline, store);
    const corruptDate = JSON.parse(store.getItem('briefready.scopeBaseline.v1')!);
    corruptDate.explicitDate = { token: 42 };
    store.setItem('briefready.scopeBaseline.v1', JSON.stringify(corruptDate));
    expect(loadScopeBaseline(store)).toBeNull();
  });

  it('renders 5-tab Baseline nav, v1/v2 baseline switcher, resolutionHistory, keptLintWarnings audit log, and "Treat as one clause" button', () => {
    // 1. AppShell exposes dedicated 5th tab "Baseline & Diff" on desktop & mobile
    const shellHtml = renderToStaticMarkup(<AppShell />);
    expect(shellHtml).toContain('Baseline &amp; Diff');
    expect(shellHtml).toContain('kn-mobile-tab-baseline');

    // 2. ScopeBaselinePanel renders v1/v2 version selector & agreed delta summary
    const v1Base = createScopeBaseline(
      analyzeBriefRequest("Bakery website. We don't need a blog. Launch by 15 Jan 2027."),
      { lockedAt: '2026-12-18T10:00:00.000Z', version: 1 },
    );
    let updated = applyClientReply(
      analyzeBriefRequest("Bakery website. We don't need a blog. Launch by 15 Jan 2027."),
      'Actually add a blog',
    );
    updated = resolveScopeConflict(updated, updated.conflicts[0].id, 'adopted_reply');
    const v2Base = createScopeBaseline(updated, {
      lockedAt: '2026-12-19T10:00:00.000Z',
      version: 2,
      supersedesBaselineId: v1Base.id,
    });
    const versionedHtml = renderToStaticMarkup(
      <ScopeBaselinePanel
        hasInput
        baseline={v2Base}
        baselineVersions={[v1Base, v2Base]}
        activeVersion={2}
        customVagueWords={[]}
        onLockBaseline={() => {}}
        onLockNewVersion={() => {}}
        onSelectVersion={() => {}}
        onUnlockBaseline={() => {}}
        onCopyText={() => {}}
      />,
    );
    expect(versionedHtml).toContain('Locked on device · v2');
    expect(versionedHtml).toContain('Select baseline version');
    expect(versionedHtml).toContain('Lock v3');
    expect(versionedHtml).toContain('Agreed changes from v1 → v2');

    // 3. loadScopeBaselines migrates legacy single baseline cleanly & persists multiple versions
    const vStore = createMemoryStorage();
    saveScopeBaseline(v1Base, vStore);
    const migrated = loadScopeBaselines(vStore);
    expect(migrated.versions).toHaveLength(1);
    expect(migrated.activeVersion).toBe(1);

    saveScopeBaselines({ activeVersion: 2, versions: [v1Base, v2Base] }, vStore);
    const loadedMulti = loadScopeBaselines(vStore);
    expect(loadedMulti.versions).toHaveLength(2);
    expect(loadedMulti.activeVersion).toBe(2);

    // 4. ReplyLedgerPanel shows chronological resolutionHistory + Warnings Kept Anyway log
    let multiConflict = applyClientReply(
      analyzeBriefRequest('Bakery website. No blog.'),
      'Actually add a blog',
    );
    const cid = multiConflict.conflicts[0].id;
    multiConflict = resolveScopeConflict(multiConflict, cid, 'adopted_reply', {
      decidedAt: '2026-12-18T10:00:00.000Z',
    });
    multiConflict = resolveScopeConflict(multiConflict, cid, 'kept_original', {
      decidedAt: '2026-12-18T10:01:00.000Z',
    });
    const blogItem = multiConflict.items.find((i) => i.key === 'blog')!;
    const withKept = recordKeptLintWarning(multiConflict, {
      cardId: 'features',
      itemId: blogItem.id,
      sourceLabel: 'Card edit',
      editText: 'Keep blog note',
      warningKinds: ['readds_excluded'],
      summary: 'Client excluded Blog / Articles / News',
    });
    const ledgerHtml = renderToStaticMarkup(<ReplyLedgerPanel hasInput analysis={withKept} />);
    expect(ledgerHtml).toContain('Resolution history: 1. adopted reply → 2. kept original');
    expect(ledgerHtml).toContain('Warnings Kept Anyway (1)');
    expect(ledgerHtml).toContain('Keep blog note');

    const cardsHtml = renderToStaticMarkup(
      <BriefCardsTab
        hasInput
        analysis={withKept}
        onUpdateItem={() => {}}
        onSetBuilderGuess={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
        defaultExpanded
      />,
    );
    expect(cardsHtml).toContain('Kept despite warning');

    // Storage round-trip keeps keptLintWarnings & resolutionHistory valid
    saveWorkspace({ rawText: 'Bakery website. No blog.', analysis: withKept }, vStore);
    const restoredWorkspace = loadSavedWorkspace(vStore);
    expect(restoredWorkspace?.analysis.keptLintWarnings).toHaveLength(1);
    expect(restoredWorkspace?.analysis.conflicts[0]?.resolutionHistory).toHaveLength(2);

    // 5. RequestReviewTab renders "Treat as one clause" button on uncertainSplit segments
    const splitAnalysis = analyzeBriefRequest('Bakery website. No login and online ordering');
    const splitHtml = renderToStaticMarkup(
      <RequestReviewTab
        rawText="Bakery website. No login and online ordering"
        hasInput
        analysis={splitAnalysis}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onResolveUncertainSplit={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(splitHtml).toContain('! uncertain split');
    expect(splitHtml).toContain('Treat as one clause');

    const seg = splitAnalysis.coverage.find((s) => s.uncertainSplit)!;
    const resolvedSplit = resolveUncertainSplit(splitAnalysis, seg.id);
    const resolvedReviewHtml = renderToStaticMarkup(
      <RequestReviewTab
        rawText="Bakery website. No login and online ordering"
        hasInput
        analysis={resolvedSplit}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onResolveUncertainSplit={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(resolvedReviewHtml).not.toContain('Treat as one clause');

    // 6. ChecklistTab splits Deliverables / Not in scope / Constraints and disables To be confirmed checkboxes
    const chkHtml = renderToStaticMarkup(
      <ChecklistTab
        hasInput
        analysis={analyzeBriefRequest("Bakery website. No blog. Budget ₹40,000. Launch by 15 Jan 2027.")}
        onToggleItem={() => {}}
        onEditItem={() => {}}
        onAddItem={() => {}}
        onRemoveItem={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(chkHtml).toContain('Not in scope');
    expect(chkHtml).toContain('Constraints');
    expect(chkHtml).toContain('Confirm this item with the client before checking it off');

    // 7. parseImportedBaselinesJson validates schemaVersion=1, rejects extra keys & oversized files, and mergeImportedBaselines renumbers collisions
    const validJson = JSON.stringify({ schemaVersion: 1, versions: [v1Base] });
    const okImport = parseImportedBaselinesJson(validJson);
    expect(okImport.ok).toBe(true);
    if (okImport.ok) {
      expect(okImport.versions).toHaveLength(1);
    }

    const badSchema = parseImportedBaselinesJson(JSON.stringify({ schemaVersion: 2, versions: [v1Base] }));
    expect(badSchema.ok).toBe(false);
    if (!badSchema.ok) expect(badSchema.error).toContain('schemaVersion');

    const extraKey = parseImportedBaselinesJson(
      JSON.stringify({ schemaVersion: 1, versions: [v1Base], unexpected: true }),
    );
    expect(extraKey.ok).toBe(false);
    if (!extraKey.ok) expect(extraKey.error).toContain('unexpected');

    const oversized = parseImportedBaselinesJson('x'.repeat(500_005));
    expect(oversized.ok).toBe(false);

    // Colliding v1 (different scope) in merge mode must renumber to v2 with importedFromVersion=1 rather than overwriting v1
    const otherV1 = createScopeBaseline(analyzeBriefRequest('Dental clinic website. Launch 25 Feb 2027.'), {
      lockedAt: '2026-12-19T00:00:00.000Z',
      version: 1,
    });
    const merged = mergeImportedBaselines([v1Base], [otherV1]);
    expect(merged.renumberedCount).toBe(1);
    expect(merged.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(merged.versions[1]?.importedFromVersion).toBe(1);
    expect(merged.versions[1]?.contentHash).toMatch(/^[a-f0-9]{6}$/);

    // Invalid ISO lockedAt / oversized version must be rejected cleanly
    const badDateImport = parseImportedBaselinesJson(
      JSON.stringify({ schemaVersion: 1, versions: [{ ...v1Base, lockedAt: 'not-a-date' }] }),
    );
    expect(badDateImport.ok).toBe(false);
  });

  it('renders Hinglish safety notice in RequestReviewTab across date-error, vague-only, and unmapped clauses, and shows unmapped clauses in diff results', () => {
    for (const hinglishText of [
      'Build a clinic website. Blog nahi chahiye.',
      'Need a website to sell drawings and 31/2/27 ke andar submit karni hai',
      'Simple aur clean design hona chahiye',
      'Iska feel bilkul mast hona chahiye',
    ]) {
      const hinglishAnalysis = analyzeBriefRequest(hinglishText);
      const reviewHtml = renderToStaticMarkup(
        <RequestReviewTab
          rawText={hinglishText}
          hasInput={true}
          analysis={hinglishAnalysis}
          onChangeRawText={() => {}}
          onPickAmbiguousMatch={() => {}}
          onSwitchTab={() => {}}
        />,
      );
      expect(reviewHtml).toContain('Hinglish detected');
    }

    const a = analyzeBriefRequest('Bakery website with contact form. Launch 20 Feb 2027.');
    const v1 = createScopeBaseline(a, { version: 1, lockedAt: '2026-12-18T10:00:00.000Z' });
    const diffOut = diffAgainstScopeBaseline(v1, 'Add an in-browser DICOM X-ray slice viewer.');
    expect(diffOut.findings).toHaveLength(0);
    expect(diffOut.unmappedClauses).toHaveLength(1);
    expect(diffOut.unmappedClauses[0]).toContain('DICOM X-ray slice viewer');
  });

  it('renders calibrated trust labels, exposes Split here on long run-on segments, and persists ScopeCreep diff drafts safely', () => {
    const runOnText = 'Need website with photo gallery and contact form without blog';
    const runOnAnalysis = analyzeBriefRequest(runOnText);
    const reviewHtml = renderToStaticMarkup(
      <RequestReviewTab
        rawText={runOnText}
        hasInput={true}
        analysis={runOnAnalysis}
        onChangeRawText={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(reviewHtml).toContain('Split here');
    expect(reviewHtml).toContain('Confident');

    const seg = runOnAnalysis.coverage[0]!;
    const boundaries = findManualSplitBoundaries(seg.text);
    expect(boundaries.some((b) => b.afterWord === 'gallery')).toBe(true);
    const afterGallery = boundaries.find((b) => b.afterWord === 'gallery')!;
    const manuallySplit = splitRawTextAtSegmentBoundary(
      runOnText,
      seg.start,
      afterGallery.splitIndexInSeg,
    );
    expect(manuallySplit).toBe('Need website with photo gallery\nand contact form without blog');
    const reanalyzed = analyzeBriefRequest(manuallySplit);
    expect(reanalyzed.items.some((i) => i.key === 'contact_form' && i.scopeTag === 'Included')).toBe(
      true,
    );
    expect(reanalyzed.items.some((i) => i.key === 'blog' && i.scopeTag === 'Excluded')).toBe(true);

    // Persisted ScopeCreep Diff draft round-trip and clearing on Clear / New
    const mem = createMemoryStorage();
    saveCreepDiffDraft(
      {
        baselineId: 'base-v1',
        creepInput: 'Actually add a blog please.',
        checked: true,
        replyDrafts: { 'creep-1': 'Custom reply draft' },
      },
      mem,
    );
    const loadedDraft = loadCreepDiffDraft(mem);
    expect(loadedDraft?.baselineId).toBe('base-v1');
    expect(loadedDraft?.checked).toBe(true);
    expect(loadedDraft?.replyDrafts['creep-1']).toBe('Custom reply draft');

    clearSavedWorkspace(mem);
    expect(loadCreepDiffDraft(mem)).toBeNull();
  });

  it('round-trips workspace backup JSON and rejects oversized, wrong-schema, or forbidden keys', () => {
    const rawText = 'Need a bakery website with gallery. No blog.';
    const analysis = analyzeBriefRequest(rawText);
    const json = exportWorkspaceBackupJson({ rawText, analysis }, ['flashy']);
    const restored = parseImportedWorkspaceBackupJson(json);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.payload.rawText).toBe(rawText);
      expect(restored.payload.customVagueWords).toEqual(['flashy']);
    }

    expect(parseImportedWorkspaceBackupJson('x'.repeat(600_000)).ok).toBe(false);
    expect(
      parseImportedWorkspaceBackupJson(JSON.stringify({ ...JSON.parse(json), schemaVersion: 99 }))
        .ok,
    ).toBe(false);
    expect(
      parseImportedWorkspaceBackupJson(
        '{"schemaVersion":1,"exportedAt":"2026-12-19T00:00:00Z","rawText":"hi","analysis":{},"customVagueWords":[],"__proto__":{"polluted":true}}',
      ).ok,
    ).toBe(false);
  });

  it('renders top Demo button, scroll-driven DemoShowcase, and theme switch', () => {
    const shellHtml = renderToStaticMarkup(<AppShell />);
    expect(shellHtml).toContain('>Demo<');
    expect(shellHtml).toContain('Switch to dark mode');

    const showcaseHtml = renderToStaticMarkup(
      <DemoShowcase
        theme="light"
        onToggleTheme={() => {}}
        onClose={() => {}}
        onLoadIntoApp={() => {}}
      />,
    );
    expect(showcaseHtml).toContain('Messy chats in.');
    expect(showcaseHtml).toContain('WhatsApp');
    expect(showcaseHtml).toContain('Email');
    expect(showcaseHtml).toContain('Auto-play');
    expect(showcaseHtml).toContain('Impr notes');
    expect(showcaseHtml).toContain('Timestamps stripped.');
    expect(showcaseHtml).toContain('Every edit checked against client quotes.');
    expect(showcaseHtml).toContain('Only confirmed work can be checked off.');
    expect(showcaseHtml).toContain('Contradictions surface side by side.');
    expect(showcaseHtml).toContain('Lock v1. Catch every sneaky addition.');
    expect(showcaseHtml).toContain('Load WhatsApp Chat into App');
  });

  it('handles malformed backup JSON, duplicate baseline versions, mismatched rawText, and excluded meta dates safely', () => {
    expect(parseImportedWorkspaceBackupJson('{bad').ok).toBe(false);

    const rawText = 'Need a bakery site with gallery.';
    const analysis = analyzeBriefRequest(rawText);
    const json = exportWorkspaceBackupJson({ rawText, analysis }, ['  Flashy ', 'x', 'flashy']);
    const normRes = parseImportedWorkspaceBackupJson(json);
    expect(normRes.ok).toBe(true);
    if (normRes.ok) {
      expect(normRes.payload.customVagueWords).toEqual(['flashy']);
    }
    const mismatchJson = JSON.stringify({ ...JSON.parse(json), rawText: 'Different text' });
    expect(parseImportedWorkspaceBackupJson(mismatchJson).ok).toBe(false);

    const bl = createScopeBaseline(analysis, { version: 1 });
    const dupBaselineJson = JSON.stringify({
      schemaVersion: 1,
      exportedAt: '2026-12-19T00:00:00Z',
      versions: [bl, { ...bl, id: 'dup-id' }],
    });
    expect(parseImportedBaselinesJson(dupBaselineJson).ok).toBe(false);

    const excludedDateBrief = analyzeBriefRequest('Not March 20, 2027. Target launch April 5, 2027.');
    const meta = deriveBriefMetaLine(excludedDateBrief);
    expect(meta).not.toContain('March 20');
    expect(meta).toContain('April 5');
  });
});
