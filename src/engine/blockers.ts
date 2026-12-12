import { EXPLICIT_DATE_PATTERN } from './rules.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  CardReadiness,
  ChecklistItem,
  ClientMessage,
  ClientQuestion,
  QuestionPriority,
  ScopeCard,
  ScopeConflict,
  ScopeTag,
  SentenceCoverage,
  SentenceStatus,
} from './types.ts';

export const CARD_ORDER: CardId[] = [
  'goal',
  'pages',
  'features',
  'content',
  'deadline',
  'done',
];

export const CARD_TITLES: Record<CardId, string> = {
  goal: 'Goal & Site Type',
  pages: 'Pages & Structure',
  features: 'Features & Exclusions',
  content: 'Content & Asset Owner',
  deadline: 'Timeline & Deadline',
  done: 'Definition of Done',
};

const STANDARD_CARD_MESSAGES: Record<
  Exclude<CardId, 'deadline'>,
  { confirmedUnclear: string; onlyUnclear: string }
> = {
  goal: {
    confirmedUnclear: 'clarify vague style/goal',
    onlyUnclear: 'clarify unclear goal wording',
  },
  pages: {
    confirmedUnclear: 'clarify page scope',
    onlyUnclear: 'clarify page count',
  },
  features: {
    confirmedUnclear: 'confirm tentative features',
    onlyUnclear: 'confirm unclear features',
  },
  content: {
    confirmedUnclear: 'confirm changing/unclear assets',
    onlyUnclear: 'confirm asset owner',
  },
  done: {
    confirmedUnclear: 'clarify completion details',
    onlyUnclear: 'clarify what finished means',
  },
};

/**
 * Computes readiness and upstream blockers for all 6 website scope cards
 * based on confirmed, unclear, and missing items.
 */
export function buildScopeCards(
  items: BriefItem[],
  existingCards?: Record<CardId, ScopeCard>,
): Record<CardId, ScopeCard> {
  const byCard = new Map<CardId, BriefItem[]>(
    CARD_ORDER.map((id) => [id, []]),
  );

  for (const item of items) {
    const bucket = byCard.get(item.cardId);
    if (bucket) {
      bucket.push(item);
    }
  }

  const cardItemsFor = (id: CardId): BriefItem[] => byCard.get(id) ?? [];

  const hasConfirmedIncluded = (id: CardId): boolean =>
    cardItemsFor(id).some(
      (i) =>
        i.status === 'Confirmed' &&
        i.scopeTag !== 'Excluded' &&
        i.scopeTag !== 'Deferred',
    );

  const hasOnlyExcludedOrDeferred = (id: CardId): boolean => {
    const stated = cardItemsFor(id).filter((i) => i.status === 'Confirmed');
    return (
      stated.length > 0 &&
      stated.every((i) => i.scopeTag === 'Excluded' || i.scopeTag === 'Deferred')
    );
  };

  const hasUnclear = (id: CardId): boolean =>
    cardItemsFor(id).some((i) => i.status === 'Unclear');

  const deadlineItems = cardItemsFor('deadline');
  const hasIncludedExplicitDate = deadlineItems.some(
    (i) =>
      i.key === 'deadline_date' &&
      i.status === 'Confirmed' &&
      i.scopeTag !== 'Excluded' &&
      i.scopeTag !== 'Deferred',
  );
  const hasExactDatePending =
    deadlineItems.some(
      (i) => i.key === 'deadline_date' && i.status !== 'Confirmed',
    ) ||
    (hasConfirmedIncluded('deadline') && !hasIncludedExplicitDate);

  const pagesConfirmed = hasConfirmedIncluded('pages');
  const featuresConfirmed = hasConfirmedIncluded('features');
  const contentConfirmed = hasConfirmedIncluded('content');

  const result = {} as Record<CardId, ScopeCard>;

  for (const id of CARD_ORDER) {
    const cardItems = cardItemsFor(id);
    const blockedBy: CardId[] = [];
    const blockerReasons: string[] = [];
    let readiness: CardReadiness = 'Empty';

    if (id === 'deadline') {
      if (hasConfirmedIncluded('deadline')) {
        if (hasExactDatePending) {
          blockedBy.push('deadline');
          blockerReasons.push('needs exact date');
        }
        if (!contentConfirmed) {
          blockedBy.push('content');
          blockerReasons.push('needs content owner');
        }
        if (hasUnclear('deadline') && !hasExactDatePending) {
          blockerReasons.push('clarify timing words');
        }
        readiness = blockerReasons.length > 0 ? 'Stated, not ready' : 'Settled';
      } else if (hasUnclear('deadline')) {
        readiness = 'Stated, not ready';
        blockerReasons.push('needs concrete date');
        if (!contentConfirmed) {
          blockedBy.push('content');
          blockerReasons.push('needs content owner');
        }
      } else if (hasOnlyExcludedOrDeferred('deadline')) {
        readiness = 'Excluded';
      } else {
        readiness = 'Empty';
      }
    } else {
      const messages = STANDARD_CARD_MESSAGES[id];
      if (hasConfirmedIncluded(id)) {
        if (id === 'goal') {
          if (!pagesConfirmed) {
            blockedBy.push('pages');
            blockerReasons.push('needs pages');
          }
          if (!featuresConfirmed) {
            blockedBy.push('features');
            blockerReasons.push('needs features');
          }
        }
        if (hasUnclear(id)) {
          blockerReasons.push(messages.confirmedUnclear);
        }
        readiness = blockerReasons.length > 0 ? 'Stated, not ready' : 'Settled';
      } else if (hasUnclear(id)) {
        readiness = 'Stated, not ready';
        blockerReasons.push(messages.onlyUnclear);
      } else if (hasOnlyExcludedOrDeferred(id)) {
        readiness = 'Excluded';
      } else {
        readiness = 'Empty';
      }
    }

    result[id] = {
      id,
      title: CARD_TITLES[id],
      readiness,
      blockedBy,
      blockerReasons,
      items: cardItems,
      builderGuess: existingCards?.[id]?.builderGuess,
    };
  }

  return result;
}

/**
 * Generates deliverables checklist strictly from Confirmed items (plus explicit
 * Excluded/Deferred entries and "To be confirmed" placeholders for missing gaps).
 */
export function buildChecklist(
  items: BriefItem[],
  previousChecklist?: ChecklistItem[],
  dismissedSourceIds?: string[],
): ChecklistItem[] {
  const dismissed = new Set(dismissedSourceIds ?? []);
  const prevByText = new Map<string, ChecklistItem>();
  const editedByOrigin = new Map<string, ChecklistItem>();

  for (const prev of previousChecklist ?? []) {
    if (prev.provenance === 'builder' && prev.editedFromItemId) {
      editedByOrigin.set(prev.editedFromItemId, prev);
    } else {
      prevByText.set(`${prev.cardId}:${prev.text}`, prev);
    }
  }

  const next: ChecklistItem[] = [];
  const seenKeys = new Set<string>();

  for (const item of items) {
    if (item.status === 'Confirmed') {
      const generatedId = `chk-${item.id}`;
      if (dismissed.has(generatedId) || dismissed.has(item.id)) {
        continue;
      }
      const editedPrev =
        editedByOrigin.get(generatedId) ?? editedByOrigin.get(item.id);
      if (editedPrev) {
        if (!next.some((c) => c.id === editedPrev.id)) {
          next.push(editedPrev);
        }
        continue;
      }

      const scopeTag = item.scopeTag ?? 'Included';
      let label = item.text;
      if (scopeTag === 'Excluded') {
        label = `${item.text} (Excluded — do not build)`;
      } else if (scopeTag === 'Deferred') {
        label = `${item.text} (Deferred — Phase 2)`;
      }
      const dedupeKey = `${item.cardId}:${label.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);

      const prev = prevByText.get(`${item.cardId}:${label}`);
      next.push({
        id: prev?.id ?? generatedId,
        cardId: item.cardId,
        text: label,
        checked: prev?.checked ?? false,
        status: 'Confirmed',
        scopeTag,
        provenance: item.provenance,
        quote: item.quote,
        sourceMessageId: item.sourceMessageId,
      });
    } else if (item.status === 'Missing') {
      const generatedId = `chk-tbc-${item.id}`;
      if (dismissed.has(generatedId) || dismissed.has(item.id)) {
        continue;
      }
      const editedPrev =
        editedByOrigin.get(generatedId) ?? editedByOrigin.get(item.id);
      if (editedPrev) {
        if (!next.some((c) => c.id === editedPrev.id)) {
          next.push(editedPrev);
        }
        continue;
      }

      const label = `${item.text} — To be confirmed`;
      const dedupeKey = `${item.cardId}:${label.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);

      const prev = prevByText.get(`${item.cardId}:${label}`);
      next.push({
        id: prev?.id ?? generatedId,
        cardId: item.cardId,
        text: label,
        checked: prev?.checked ?? false,
        status: 'To be confirmed',
        provenance: item.provenance,
      });
    }
  }

  // Preserve standalone manual custom tasks while dropping stale edited rows whose source item vanished.
  for (const prev of previousChecklist ?? []) {
    if (
      prev.provenance === 'builder' &&
      !prev.editedFromItemId &&
      !next.some((c) => c.id === prev.id)
    ) {
      next.push(prev);
    }
  }

  return next;
}

const PRIORITY_RANK: Record<QuestionPriority, number> = {
  High: 3,
  Medium: 2,
  Low: 1,
};

function computeUnlocksCards(
  cardId: CardId,
  cards: Record<CardId, ScopeCard>,
): CardId[] {
  const unlocked = new Set<CardId>([cardId]);

  if (cardId === 'content') {
    if (cards.deadline.readiness !== 'Empty') {
      unlocked.add('deadline');
    }
    if (cards.done.readiness === 'Empty' || cards.done.readiness === 'Stated, not ready') {
      unlocked.add('done');
    }
  }

  if (cardId === 'pages' || cardId === 'features') {
    if (cards.goal.blockedBy.includes(cardId)) {
      unlocked.add('goal');
    }
  }

  return Array.from(unlocked);
}

/**
 * Generates short, prioritized client questions ranked by how many open/blocked
 * cards each answer unlocks, plus priority (High > Medium > Low).
 */
export function buildQuestions(
  items: BriefItem[],
  cards: Record<CardId, ScopeCard>,
): ClientQuestion[] {
  const questions: ClientQuestion[] = [];
  const seenPrompts = new Set<string>();

  const pushQuestion = (q: ClientQuestion): void => {
    const normalized = q.prompt.toLowerCase();
    if (seenPrompts.has(normalized)) {
      return;
    }
    seenPrompts.add(normalized);
    questions.push(q);
  };

  for (const item of items) {
    if (item.status === 'Missing') {
      const unlocksCards = computeUnlocksCards(item.cardId, cards);
      let prompt = `Can you confirm: ${item.text}?`;
      let priority: QuestionPriority = 'High';
      let options: string[] | undefined;

      if (item.cardId === 'content') {
        prompt = 'Who writes the text and sends photos/branding?';
        options = ['(A) Client provides all content', '(B) Builder writes/sources content', '(C) Not decided yet'];
        priority = 'High';
      } else if (item.cardId === 'pages') {
        prompt = 'How many pages do you need, and which ones (e.g., Home, About, Contact)?';
        priority = 'High';
      } else if (item.cardId === 'features') {
        prompt = 'What must visitors be able to do on the site (e.g., contact form, booking, payments)?';
        priority = 'High';
      } else if (item.cardId === 'done') {
        prompt = 'What counts as "finished" (live on your domain, source files, revision rounds)?';
        priority = 'Medium';
      } else if (item.cardId === 'deadline') {
        prompt = 'What target launch date are you aiming for?';
        priority = 'High';
      } else if (item.cardId === 'goal') {
        prompt = 'What is the main goal of the website and who is the target audience?';
        priority = 'High';
      }

      pushQuestion({
        id: `q-gap-${item.id}`,
        cardId: item.cardId,
        prompt,
        priority,
        unlocksCards,
        options,
        source: 'gap',
        relatedItemId: item.id,
      });
    } else if (item.status === 'Unclear') {
      const unlocksCards = computeUnlocksCards(item.cardId, cards);
      let prompt = item.reason
        ? `Please clarify "${item.quote ?? item.text}" (${item.reason}).`
        : `Please clarify what you mean by "${item.quote ?? item.text}".`;
      let priority: QuestionPriority = item.cardId === 'deadline' || item.cardId === 'features' ? 'High' : 'Medium';

      if (item.ambiguousMatches && item.ambiguousMatches.length > 1) {
        prompt = `Phrase "${item.quote}" appears ${item.ambiguousMatches.length} times — pick which match this item refers to before sending.`;
        priority = 'High';
        pushQuestion({
          id: `q-amb-${item.id}`,
          cardId: item.cardId,
          prompt,
          priority,
          unlocksCards,
          source: 'ambiguous_quote',
          relatedItemId: item.id,
        });
        continue;
      }

      if (item.key === 'deadline_date') {
        const quoted = item.quote ?? '';
        const hasDateValidationReason = Boolean(
          item.reason &&
            (item.reason.includes('not a valid calendar date') ||
              item.reason.includes('in the past') ||
              item.reason.includes('ambiguous')),
        );
        prompt = hasDateValidationReason
          ? `Please clarify "${quoted}" (${item.reason}) — what exact upcoming launch date should we target?`
          : quoted && EXPLICIT_DATE_PATTERN.test(quoted)
            ? `Confirm whether "${quoted}" is your firm launch date.`
            : `Which exact calendar date do you mean for "${quoted || 'your target deadline'}"?`;
        priority = 'High';
      } else if (item.key?.startsWith('vague:')) {
        prompt = item.reason ?? prompt;
        priority = item.cardId === 'deadline' || item.cardId === 'pages' || item.cardId === 'features' ? 'High' : 'Medium';
      }

      pushQuestion({
        id: `q-unc-${item.id}`,
        cardId: item.cardId,
        prompt,
        priority,
        unlocksCards,
        source: 'unclear',
        relatedItemId: item.id,
      });
    }
  }

  for (const cardId of CARD_ORDER) {
    const guess = cards[cardId].builderGuess?.trim();
    if (!guess) {
      continue;
    }
    const unlocksCards = computeUnlocksCards(cardId, cards);
    pushQuestion({
      id: `q-guess-${cardId}`,
      cardId,
      prompt: `Confirming my "Builder guess, not confirmed" note for ${CARD_TITLES[cardId]}: I wrote "${guess}" — is that right, or should we change it?`,
      priority: cardId === 'done' ? 'Medium' : 'High',
      unlocksCards,
      options: ['(A) Yes, that works', '(B) No — let me adjust it'],
      source: 'builder_guess',
    });
  }

  questions.sort((a, b) => {
    if (b.unlocksCards.length !== a.unlocksCards.length) {
      return b.unlocksCards.length - a.unlocksCards.length;
    }
    return PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
  });

  return questions;
}

/**
 * Updates sentence-level coverage statuses from linked brief items.
 */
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

function normalizeDateTextForCompare(text: string): string {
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
      text: 'Website goal & target audience',
      key: 'goal',
    },
    {
      needed: !hasConfirmedIncluded('pages'),
      id: 'missing-pages',
      cardId: 'pages',
      text: 'Pages & page count',
      key: 'pages',
    },
    {
      needed: !hasConfirmedIncluded('features'),
      id: 'missing-features',
      cardId: 'features',
      text: 'Core features (what the site must do)',
      key: 'features',
    },
    {
      needed: !hasConfirmedIncluded('content'),
      id: 'missing-content',
      cardId: 'content',
      text: 'Content & asset owner (who provides text & photos)',
      key: 'content_owner',
    },
    {
      needed: !hasActiveOrUnclearDeadline,
      id: 'missing-deadline',
      cardId: 'deadline',
      text: 'Target launch date / timeline',
      key: 'deadline',
    },
    {
      needed: !hasConfirmedIncluded('done'),
      id: 'missing-done',
      cardId: 'done',
      text: 'What "finished" means (live URL, handoff, revisions)',
      key: 'done',
    },
  ];

  const missingItems: BriefItem[] = [];
  for (const def of missingDefs) {
    if (!def.needed || activeItems.some((i) => i.id === def.id)) {
      continue;
    }
    missingItems.push(
      existingMissingById.get(def.id) ?? {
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
  const questions = buildQuestions(items, cards);
  const coverage = recomputeCoverage(
    analysis.coverage,
    items,
    analysis.conflicts,
    analysis.messages,
  );

  return {
    ...analysis,
    items,
    cards,
    checklist,
    questions,
    coverage,
  };
}
