import { inspectHinglishClause } from '../hinglish.ts';
import type {
  AnalyzedClause,
  BriefAnalysis,
  BriefItem,
  CardId,
  ClauseFlags,
  ClientMessage,
  ScopeConflict,
  ScopeTag,
  SentenceCoverage,
  SentenceStatus,
} from '../types.ts';
import { PROJECT_MODE_PROFILES, buildScopeCards, resolveProjectMode } from './cards.ts';
import { buildChecklist } from './checklist.ts';
import { buildQuestions } from './questions.ts';

export function recomputeCoverage(
  coverage: SentenceCoverage[],
  items: BriefItem[],
  conflicts?: ScopeConflict[],
  messages?: ClientMessage[],
): SentenceCoverage[] {
  const itemById = new Map<string, BriefItem>();
  for (const item of items) {
    itemById.set(item.id, item);
  }

  const adoptedByItemId = new Map<string, ScopeConflict>();
  for (const conflict of conflicts ?? []) {
    if (conflict.resolvedAction === 'adopted_reply') {
      adoptedByItemId.set(conflict.originalItemId, conflict);
    }
  }

  return coverage.map((seg) => {
    if (seg.status === 'No requirement found') {
      return seg;
    }

    let supersededNote: string | undefined;
    const linked = seg.linkedItemIds
      .map((id) => {
        const adopted = adoptedByItemId.get(id);
        if (adopted?.originalItemSnapshot) {
          const replyLabel =
            messages?.find((m) => m.id === adopted.replyMessageId)?.label ??
            adopted.replyMessageId;
          supersededNote = `Updated in ${replyLabel}`;
          return adopted.originalItemSnapshot;
        }
        return itemById.get(id);
      })
      .filter((x): x is BriefItem => x !== undefined);

    const actionable = linked.filter((i) => i.status !== 'Missing');

    if (actionable.length === 0) {
      return {
        ...seg,
        status: 'Unmapped: Review',
        note: seg.note ?? 'No requirement pattern matched — review manually',
      };
    }

    const hasUnclear = actionable.some((i) => i.status === 'Unclear');
    const hasIncluded = actionable.some(
      (i) => i.status === 'Confirmed' && (i.scopeTag ?? 'Included') === 'Included',
    );
    const hasDeferred = actionable.some(
      (i) => i.status === 'Confirmed' && i.scopeTag === 'Deferred',
    );
    const allExcluded = actionable.every(
      (i) => i.status === 'Confirmed' && i.scopeTag === 'Excluded',
    );

    let status: SentenceStatus = 'Confirmed';
    if (allExcluded) {
      status = 'Excluded';
    } else if (!hasIncluded && hasDeferred && !hasUnclear) {
      status = 'Deferred';
    } else if (hasUnclear && !hasIncluded) {
      status = 'Unclear';
    } else if (hasIncluded && hasUnclear) {
      status = 'Confirmed + Unclear wording';
    }

    const preservedBaseNote =
      seg.note && !seg.note.startsWith('Updated in ') ? seg.note : undefined;
    const note = supersededNote ?? preservedBaseNote;

    return {
      ...seg,
      status,
      ...(note ? { note } : { note: undefined }),
    };
  });
}

export function normalizeDateTextForCompare(text: string): string {
  return text
    .replace(/^target\s+(?:launch\s+)?date:\s*/i, '')
    .trim()
    .toLowerCase();
}

const MULTI_PROVIDER_FEATURE_KEYS = new Set([
  'payments',
  'cms',
  'live_chat',
  'social_links',
  'notifications',
  'multilingual',
  'api_integrations',
  'analytics',
  'maps',
]);

const GENERIC_UMBRELLA_TERMS = new Set([
  'payment',
  'payments',
  'online payment',
  'online payments',
  'payment gateway',
  'payment processing',
  'checkout',
  'cms',
  'chat',
  'live chat',
  'analytics',
  'notifications',
  'api integration',
  'api integrations',
  'social media',
  'social links',
  'multilingual',
  'translations',
  'map',
  'maps',
]);

function extractNormalizedSubFeature(quote?: string): string | null {
  if (!quote) {
    return null;
  }
  const cleaned = quote
    .toLowerCase()
    .replace(
      /^(?:(?:we|i)\s+)?(?:don't|do\s+not|doesn't|does\s+not|won't|will\s+not)\s+(?:need|want|include|use|add|support)\s+/i,
      '',
    )
    .replace(/^(?:exclude|excluded|skip|without|omit|drop|no|not)\s+(?:the\s+|a\s+|an\s+)?/i, '')
    .replace(/^(?:need|want|add|include|enable|use|support)\s+(?:the\s+|a\s+|an\s+)?/i, '')
    .replace(/[.,!?;:]+$/g, '')
    .trim();
  return cleaned || null;
}

/**
 * Checks whether two Confirmed requirements sharing the same semantic key contradict
 * each other (including same-date inclusions vs exclusions, while allowing "Not June 20"
 * alongside "June 10" and distinct providers like "BHIM UPI" alongside "exclude PayPal").
 */
export function areConflictingRequirements(
  existing: { key?: string; text: string; scopeTag?: ScopeTag; quote?: string },
  incoming: { key?: string; text: string; scopeTag?: ScopeTag; quote?: string },
): boolean {
  const existingTag = existing.scopeTag ?? 'Included';
  const incomingTag = incoming.scopeTag ?? 'Included';

  if (existing.key === 'deadline_date') {
    const sameDateText =
      normalizeDateTextForCompare(existing.text) ===
      normalizeDateTextForCompare(incoming.text);
    if (existingTag !== incomingTag) {
      return sameDateText;
    }
    if (existingTag === 'Excluded') {
      return false;
    }
    return !sameDateText;
  }

  if (existingTag !== incomingTag) {
    if (existing.key && MULTI_PROVIDER_FEATURE_KEYS.has(existing.key)) {
      const subA = extractNormalizedSubFeature(existing.quote);
      const subB = extractNormalizedSubFeature(incoming.quote);
      if (
        subA &&
        subB &&
        !GENERIC_UMBRELLA_TERMS.has(subA) &&
        !GENERIC_UMBRELLA_TERMS.has(subB) &&
        subA !== subB &&
        !subA.includes(subB) &&
        !subB.includes(subA)
      ) {
        return false;
      }
    }
    return true;
  }

  if (existing.key === 'page_count' || existing.key === 'content_owner') {
    return existing.text.toLowerCase() !== incoming.text.toLowerCase();
  }

  return false;
}

/**
 * Keeps canonical `missing-*` gap items synchronized with current Confirmed/Unclear
 * requirements across initial analysis, client replies, conflict adoption, and manual edits.
 */
export function syncMissingDecisions(items: BriefItem[]): BriefItem[] {
  const existingMissingById = new Map<string, BriefItem>();
  const activeItems: BriefItem[] = [];

  for (const item of items) {
    if (item.status === 'Missing' && item.id.startsWith('missing-')) {
      existingMissingById.set(item.id, item);
    } else {
      activeItems.push(item);
    }
  }

  const hasUnclear = (cardId: CardId): boolean =>
    activeItems.some((i) => i.cardId === cardId && i.status === 'Unclear');

  const hasConfirmedIncluded = (cardId: CardId): boolean =>
    activeItems.some(
      (i) =>
        i.cardId === cardId &&
        i.status === 'Confirmed' &&
        i.scopeTag !== 'Excluded' &&
        i.scopeTag !== 'Deferred',
    );

  const hasActiveOrUnclearDeadline = activeItems.some(
    (i) =>
      i.cardId === 'deadline' &&
      (i.status === 'Unclear' ||
        (i.status === 'Confirmed' && i.scopeTag !== 'Excluded')),
  );

  const modeProfile = PROJECT_MODE_PROFILES[resolveProjectMode(activeItems)];

  const missingDefs: Array<{
    needed: boolean;
    id: string;
    cardId: CardId;
    text: string;
    key: string;
  }> = [
    {
      needed: !hasConfirmedIncluded('goal') && !hasUnclear('goal'),
      id: 'missing-goal',
      cardId: 'goal',
      text: modeProfile.missingTexts.goal,
      key: 'goal',
    },
    {
      needed: !hasConfirmedIncluded('pages'),
      id: 'missing-pages',
      cardId: 'pages',
      text: modeProfile.missingTexts.pages,
      key: 'pages',
    },
    {
      needed: !hasConfirmedIncluded('features'),
      id: 'missing-features',
      cardId: 'features',
      text: modeProfile.missingTexts.features,
      key: 'features',
    },
    {
      needed: !hasConfirmedIncluded('content'),
      id: 'missing-content',
      cardId: 'content',
      text: modeProfile.missingTexts.content,
      key: 'content_owner',
    },
    {
      needed: !hasActiveOrUnclearDeadline,
      id: 'missing-deadline',
      cardId: 'deadline',
      text: modeProfile.missingTexts.deadline,
      key: 'deadline',
    },
    {
      needed: !hasConfirmedIncluded('done'),
      id: 'missing-done',
      cardId: 'done',
      text: modeProfile.missingTexts.done,
      key: 'done',
    },
  ];

  const hasUserGapOverride = (cardId: CardId, canonicalId: string): boolean =>
    activeItems.some(
      (i) =>
        i.id === canonicalId ||
        i.id === `edited-${canonicalId}` ||
        (i.cardId === cardId && i.status === 'Missing'),
    );

  const missingItems: BriefItem[] = [];
  for (const def of missingDefs) {
    if (!def.needed || hasUserGapOverride(def.cardId, def.id)) {
      continue;
    }
    const existing = existingMissingById.get(def.id);
    missingItems.push(
      existing
        ? {
            ...existing,
            text: existing.provenance === 'client' ? def.text : existing.text,
          }
        : {
            id: def.id,
            cardId: def.cardId,
            text: def.text,
            status: 'Missing',
            provenance: 'client',
            key: def.key,
            sourceMessageId: 'original',
          },
    );
  }

  return [...activeItems, ...missingItems];
}

/**
 * Recomputes all derived state (missing placeholders, 6 cards, blockers, checklist,
 * prioritized questions, and sentence coverage) from canonical items and guesses.
 */
export function recomputeAnalysis(analysis: BriefAnalysis): BriefAnalysis {
  const items = syncMissingDecisions(analysis.items);
  const cards = buildScopeCards(items, analysis.cards);
  const checklist = buildChecklist(
    items,
    analysis.checklist,
    analysis.dismissedChecklistSourceIds,
  );
  const combinedMessageText = analysis.messages.map((m) => m.text).join('\n');
  const questions = buildQuestions(items, cards, combinedMessageText);
  const coverage = recomputeCoverage(
    analysis.coverage,
    items,
    analysis.conflicts,
    analysis.messages,
  );
  const itemById = new Map<string, BriefItem>();
  for (const item of items) {
    itemById.set(item.id, item);
  }
  const clauses: AnalyzedClause[] = coverage.map((seg) => {
    const flags: ClauseFlags = seg.flags ?? inspectHinglishClause(seg.text);
    const linkedItems = seg.linkedItemIds
      .map((id) => itemById.get(id))
      .filter((x): x is BriefItem => x !== undefined);
    return {
      id: seg.id,
      text: seg.text,
      start: seg.start,
      end: seg.end,
      flags,
      items: linkedItems,
    };
  });

  return {
    ...analysis,
    items,
    cards,
    checklist,
    questions,
    coverage,
    clauses,
  };
}

