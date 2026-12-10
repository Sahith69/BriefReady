import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  CardReadiness,
  ChecklistItem,
  ClientQuestion,
  QuestionPriority,
  ScopeCard,
  SentenceCoverage,
  SentenceStatus,
} from './types.ts';
import { isGreetingOrFiller } from './rules.ts';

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

/**
 * Computes readiness and upstream blockers for all 6 website scope cards
 * based on confirmed, unclear, and missing items.
 */
export function buildScopeCards(
  items: BriefItem[],
  existingCards?: Record<CardId, ScopeCard>,
): Record<CardId, ScopeCard> {
  const byCard: Record<CardId, BriefItem[]> = {
    goal: [],
    pages: [],
    features: [],
    content: [],
    deadline: [],
    done: [],
  };

  for (const item of items) {
    byCard[item.cardId].push(item);
  }

  const hasConfirmedIncluded = (id: CardId): boolean =>
    byCard[id].some(
      (i) =>
        i.status === 'Confirmed' &&
        i.scopeTag !== 'Excluded' &&
        i.scopeTag !== 'Deferred',
    );

  const hasOnlyExcludedOrDeferred = (id: CardId): boolean => {
    const stated = byCard[id].filter((i) => i.status === 'Confirmed');
    return (
      stated.length > 0 &&
      stated.every((i) => i.scopeTag === 'Excluded' || i.scopeTag === 'Deferred')
    );
  };

  const hasUnclear = (id: CardId): boolean =>
    byCard[id].some((i) => i.status === 'Unclear');

  const hasExactDatePending = byCard.deadline.some(
    (i) => i.key === 'deadline_date' && i.status !== 'Confirmed',
  );

  const pagesConfirmed = hasConfirmedIncluded('pages');
  const featuresConfirmed = hasConfirmedIncluded('features');
  const contentConfirmed = hasConfirmedIncluded('content');

  const result = {} as Record<CardId, ScopeCard>;

  for (const id of CARD_ORDER) {
    const cardItems = byCard[id];
    const blockedBy: CardId[] = [];
    const blockerReasons: string[] = [];
    let readiness: CardReadiness = 'Empty';

    if (id === 'goal') {
      if (hasConfirmedIncluded('goal')) {
        if (!pagesConfirmed) {
          blockedBy.push('pages');
          blockerReasons.push('needs pages');
        }
        if (!featuresConfirmed) {
          blockedBy.push('features');
          blockerReasons.push('needs features');
        }
        if (hasUnclear('goal')) {
          blockerReasons.push('clarify vague style/goal');
        }
        readiness = blockerReasons.length > 0 ? 'Stated, not ready' : 'Settled';
      } else if (hasOnlyExcludedOrDeferred('goal')) {
        readiness = 'Excluded';
      } else if (hasUnclear('goal')) {
        readiness = 'Stated, not ready';
        blockerReasons.push('clarify unclear goal wording');
      } else {
        readiness = 'Empty';
      }
    } else if (id === 'pages') {
      if (pagesConfirmed) {
        if (hasUnclear('pages')) {
          readiness = 'Stated, not ready';
          blockerReasons.push('clarify page scope');
        } else {
          readiness = 'Settled';
        }
      } else if (hasOnlyExcludedOrDeferred('pages')) {
        readiness = 'Excluded';
      } else if (hasUnclear('pages')) {
        readiness = 'Stated, not ready';
        blockerReasons.push('clarify page count');
      } else {
        readiness = 'Empty';
      }
    } else if (id === 'features') {
      if (featuresConfirmed) {
        if (hasUnclear('features')) {
          readiness = 'Stated, not ready';
          blockerReasons.push('confirm tentative features');
        } else {
          readiness = 'Settled';
        }
      } else if (hasOnlyExcludedOrDeferred('features')) {
        readiness = 'Excluded';
      } else if (hasUnclear('features')) {
        readiness = 'Stated, not ready';
        blockerReasons.push('confirm unclear features');
      } else {
        readiness = 'Empty';
      }
    } else if (id === 'content') {
      if (contentConfirmed) {
        if (hasUnclear('content')) {
          readiness = 'Stated, not ready';
          blockerReasons.push('confirm changing/unclear assets');
        } else {
          readiness = 'Settled';
        }
      } else if (hasOnlyExcludedOrDeferred('content')) {
        readiness = 'Excluded';
      } else if (hasUnclear('content')) {
        readiness = 'Stated, not ready';
        blockerReasons.push('confirm asset owner');
      } else {
        readiness = 'Empty';
      }
    } else if (id === 'deadline') {
      const deadlineCapConfirmed = hasConfirmedIncluded('deadline');
      if (deadlineCapConfirmed) {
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
      } else {
        readiness = 'Empty';
      }
    } else if (id === 'done') {
      if (hasConfirmedIncluded('done')) {
        readiness = hasUnclear('done') ? 'Stated, not ready' : 'Settled';
        if (hasUnclear('done')) {
          blockerReasons.push('clarify completion details');
        }
      } else if (hasOnlyExcludedOrDeferred('done')) {
        readiness = 'Excluded';
      } else if (hasUnclear('done')) {
        readiness = 'Stated, not ready';
        blockerReasons.push('clarify what finished means');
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
): ChecklistItem[] {
  const prevByText = new Map<string, ChecklistItem>();
  for (const prev of previousChecklist ?? []) {
    prevByText.set(`${prev.cardId}:${prev.text}`, prev);
  }

  const next: ChecklistItem[] = [];
  const seenKeys = new Set<string>();

  for (const item of items) {
    if (item.status === 'Confirmed') {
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
        id: prev?.id ?? `chk-${item.id}`,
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
      const label = `${item.text} — To be confirmed`;
      const dedupeKey = `${item.cardId}:${label.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);

      const prev = prevByText.get(`${item.cardId}:${label}`);
      next.push({
        id: prev?.id ?? `chk-tbc-${item.id}`,
        cardId: item.cardId,
        text: label,
        checked: prev?.checked ?? false,
        status: 'To be confirmed',
        provenance: item.provenance,
      });
    }
  }

  // Preserve custom manually-added checklist rows added by the user during editing.
  for (const prev of previousChecklist ?? []) {
    if (prev.provenance === 'builder' && !next.some((c) => c.id === prev.id)) {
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
  itemKey: string | undefined,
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

  if (cardId === 'deadline' && itemKey === 'deadline_date') {
    unlocked.add('deadline');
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
      const unlocksCards = computeUnlocksCards(item.cardId, item.key, cards);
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
      const unlocksCards = computeUnlocksCards(item.cardId, item.key, cards);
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
        prompt = `Which exact calendar date do you mean for "${item.quote ?? 'that day'}"?`;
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
    const unlocksCards = computeUnlocksCards(cardId, undefined, cards);
    pushQuestion({
      id: `q-guess-${cardId}`,
      cardId,
      prompt: `Confirming my working note for ${CARD_TITLES[cardId]}: I assumed "${guess}" — is that right, or should we change it?`,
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
): SentenceCoverage[] {
  const itemById = new Map<string, BriefItem>();
  for (const item of items) {
    itemById.set(item.id, item);
  }

  return coverage.map((seg) => {
    if (isGreetingOrFiller(seg.text)) {
      return { ...seg, status: 'No requirement found', note: 'Greeting or closing' };
    }

    const linked = seg.linkedItemIds
      .map((id) => itemById.get(id))
      .filter((x): x is BriefItem => x !== undefined);

    if (linked.length === 0) {
      return {
        ...seg,
        status: 'Unmapped: Review',
        note: seg.note ?? 'No requirement pattern matched — review manually',
      };
    }

    const hasUnclear = linked.some((i) => i.status === 'Unclear');
    const hasIncluded = linked.some(
      (i) => i.status === 'Confirmed' && (i.scopeTag ?? 'Included') === 'Included',
    );
    const hasDeferred = linked.some(
      (i) => i.status === 'Confirmed' && i.scopeTag === 'Deferred',
    );
    const allExcluded = linked.every(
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
      status = 'Confirmed';
    }

    return { ...seg, status };
  });
}

/**
 * Recomputes all derived state (6 cards, blockers, checklist, prioritized questions,
 * and sentence coverage) from the canonical items, messages, and user guesses.
 */
export function recomputeAnalysis(analysis: BriefAnalysis): BriefAnalysis {
  const cards = buildScopeCards(analysis.items, analysis.cards);
  const checklist = buildChecklist(analysis.items, analysis.checklist);
  const questions = buildQuestions(analysis.items, cards);
  const coverage = recomputeCoverage(analysis.coverage, analysis.items);

  return {
    ...analysis,
    cards,
    checklist,
    questions,
    coverage,
  };
}
