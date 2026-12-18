import { inspectHinglishClause } from './hinglish.ts';
import { EXPLICIT_DATE_PATTERN, classifyPolarity, segmentMessage } from './rules.ts';
import type {
  AnalyzedClause,
  BriefAnalysis,
  BriefItem,
  CardId,
  CardReadiness,
  ChecklistItem,
  ChecklistItemKind,
  ClauseFlags,
  ClientMessage,
  ClientQuestion,
  ProjectMode,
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

const PROJECT_TYPE_OPTIONS = [
  '(A) Website / marketing site',
  '(B) Web app / SaaS',
  '(C) Mobile app (iOS / Android)',
  '(D) Something else / not decided yet',
];

const CONTENT_OWNER_OPTIONS = [
  '(A) Client provides all content',
  '(B) Builder writes/sources content',
  '(C) Not decided yet',
];

interface ProjectModeProfile {
  missingTexts: Record<CardId, string>;
  questions: Record<CardId, string>;
  cardHints: Record<CardId, string>;
  goalNeedsStructureBlocker: string;
  pagesConfirmedUnclear: string;
  pagesOnlyUnclear: string;
}

const PROJECT_MODE_PROFILES: Record<ProjectMode, ProjectModeProfile> = {
  unknown: {
    missingTexts: {
      goal: 'Project type, main goal & target audience',
      pages: 'Scope & structure (key pages, screens, or deliverables)',
      features: 'Core features (what users must be able to do)',
      content: 'Content & asset owner (who provides text, media & branding)',
      deadline: 'Target launch date / timeline',
      done: 'What "finished" means (launch/delivery, source files, revisions)',
    },
    questions: {
      goal: 'What type of project is this (website, web app, mobile app, or something else), what is its main goal, and who is the target audience?',
      pages: 'Roughly how many pages, screens, or deliverables do you need, and what are the main ones?',
      features: 'What core features or actions must users be able to complete (e.g., signup, booking, payments)?',
      content: 'Who provides the text/copy, images, and branding assets?',
      deadline: 'What target launch date are you aiming for?',
      done: 'What counts as "finished" (live link or app build, source files, handoff, revision rounds)?',
    },
    cardHints: {
      goal: 'Missing: project type, main goal, and audience?',
      pages: 'Missing: main pages, screens, or deliverables?',
      features: 'Missing: core features and user actions?',
      content: 'Missing: who provides text, media, and branding?',
      deadline: 'Missing: target launch calendar date?',
      done: 'Missing: what counts as finished and delivered?',
    },
    goalNeedsStructureBlocker: 'needs scope',
    pagesConfirmedUnclear: 'clarify structure scope',
    pagesOnlyUnclear: 'clarify scope size',
  },
  website: {
    missingTexts: {
      goal: 'Website goal & target audience',
      pages: 'Pages & page count',
      features: 'Core features (what the site must do)',
      content: 'Content & asset owner (who provides text & photos)',
      deadline: 'Target launch date / timeline',
      done: 'What "finished" means (live URL, handoff, revisions)',
    },
    questions: {
      goal: 'What is the main goal of the website and who is the target audience?',
      pages: 'How many pages do you need, and which ones (e.g., Home, About, Contact)?',
      features: 'What must visitors be able to do on the site (e.g., contact form, booking, payments)?',
      content: 'Who writes the text and sends photos/branding?',
      deadline: 'What target launch date are you aiming for?',
      done: 'What counts as "finished" (live on your domain, source files, revision rounds)?',
    },
    cardHints: {
      goal: 'Missing: website goal and target audience?',
      pages: 'Missing: which pages and how many?',
      features: 'Missing: core features and what visitors can do?',
      content: 'Missing: who provides text, photos, and logo?',
      deadline: 'Missing: target launch calendar date?',
      done: 'Missing: what counts as finished and live?',
    },
    goalNeedsStructureBlocker: 'needs pages',
    pagesConfirmedUnclear: 'clarify page scope',
    pagesOnlyUnclear: 'clarify page count',
  },
  ecommerce: {
    missingTexts: {
      goal: 'Store goal & target audience',
      pages: 'Store pages & catalog scope',
      features: 'Core store features (cart, checkout, payments)',
      content: 'Content & asset owner (product photos, descriptions, logo)',
      deadline: 'Target launch date / timeline',
      done: 'What "finished" means (live store, test checkout, handoff)',
    },
    questions: {
      goal: 'What are you selling in the online store, and who is the target audience?',
      pages: 'Which store pages do you need (e.g., Home, Catalog, Product details, Cart, Checkout), and roughly how many?',
      features: 'What must shoppers be able to do (e.g., search, cart, payment methods, order tracking)?',
      content: 'Who provides product photos, descriptions, pricing, and branding?',
      deadline: 'What target launch date are you aiming for?',
      done: 'What counts as "finished" (live store on your domain, test checkout, source files, revisions)?',
    },
    cardHints: {
      goal: 'Missing: store goal and target shoppers?',
      pages: 'Missing: which store pages and catalog depth?',
      features: 'Missing: shopping, cart, and checkout features?',
      content: 'Missing: who provides product photos, copy, and logo?',
      deadline: 'Missing: target launch calendar date?',
      done: 'Missing: live store and checkout handoff criteria?',
    },
    goalNeedsStructureBlocker: 'needs pages',
    pagesConfirmedUnclear: 'clarify page scope',
    pagesOnlyUnclear: 'clarify page count',
  },
  webapp: {
    missingTexts: {
      goal: 'Web app goal & target users',
      pages: 'App views, workflows & scope',
      features: 'Core app features & user roles',
      content: 'Content & asset owner (copy, UI assets, branding)',
      deadline: 'Target launch date / timeline',
      done: 'What "finished" means (live deployed app, repo, revisions)',
    },
    questions: {
      goal: 'What is the main goal of the web app and who are its primary users?',
      pages: 'Which main views or workflows do you need (e.g., Dashboard, Login, Settings, Billing), and roughly how many screens?',
      features: 'What must users be able to do in the web app (e.g., authentication, roles, payments, exports)?',
      content: 'Who provides product copy, UI text, and branding assets?',
      deadline: 'What target launch date are you aiming for?',
      done: 'What counts as "finished" (live deployed app, source repo, handoff, revision rounds)?',
    },
    cardHints: {
      goal: 'Missing: web app goal and target users?',
      pages: 'Missing: which app views and workflows?',
      features: 'Missing: core workflows, roles, and features?',
      content: 'Missing: who provides copy, UI assets, and logo?',
      deadline: 'Missing: target launch calendar date?',
      done: 'Missing: live deployed app and repo criteria?',
    },
    goalNeedsStructureBlocker: 'needs screens',
    pagesConfirmedUnclear: 'clarify view scope',
    pagesOnlyUnclear: 'clarify screen count',
  },
  mobile_app: {
    missingTexts: {
      goal: 'Mobile app goal & target users',
      pages: 'App screens & user flows',
      features: 'Core app features & device integrations',
      content: 'Content & brand asset owner (app copy, icon, store media)',
      deadline: 'Target launch date / timeline',
      done: 'What "finished" means (App Store / Play Store release, build files, revisions)',
    },
    questions: {
      goal: 'What is the main goal of the mobile app and who is the target audience?',
      pages: 'Which core screens or user flows do you need (e.g., Onboarding, Home, Profile, Settings), and roughly how many?',
      features: 'What must users be able to do in the app (e.g., login, push notifications, maps, payments)?',
      content: 'Who provides app copy, icons, screenshots, and branding assets?',
      deadline: 'What target launch date are you aiming for?',
      done: 'What counts as "finished" (App Store / Play Store submission, test build, source code, revision rounds)?',
    },
    cardHints: {
      goal: 'Missing: mobile app goal and target users?',
      pages: 'Missing: which app screens and user flows?',
      features: 'Missing: core mobile features and integrations?',
      content: 'Missing: who provides app copy, icon, and brand assets?',
      deadline: 'Missing: target release calendar date?',
      done: 'Missing: store release or test build handoff criteria?',
    },
    goalNeedsStructureBlocker: 'needs screens',
    pagesConfirmedUnclear: 'clarify screen scope',
    pagesOnlyUnclear: 'clarify screen count',
  },
};

/**
 * Infers the project category from confirmed non-excluded goal items so questions
 * and missing-scope hints never assume a marketing website prematurely.
 */
export function resolveProjectMode(items: readonly BriefItem[]): ProjectMode {
  const activeGoals = items.filter(
    (i) =>
      i.cardId === 'goal' &&
      i.status !== 'Missing' &&
      i.scopeTag !== 'Excluded' &&
      i.scopeTag !== 'Deferred',
  );

  const hasAmbiguousPlatform = activeGoals.some(
    (i) =>
      (i.key === 'site_platform_ambiguous' || i.key === 'goal') &&
      i.status === 'Unclear',
  );
  const confirmedTypes = activeGoals.filter(
    (i) =>
      i.status === 'Confirmed' &&
      i.key !== 'budget' &&
      !i.key?.startsWith('vague:'),
  );

  if (hasAmbiguousPlatform) {
    return 'unknown';
  }

  let matchedMode: ProjectMode = 'unknown';
  let bestRank = 0;
  const rankFor = (item: BriefItem): { mode: ProjectMode; rank: number } => {
    if (
      item.key === 'site_mobile_app' ||
      /\b(?:mobile\s+app|ios\s+app|android\s+app|ios\b|android\b)/i.test(item.text)
    ) {
      return { mode: 'mobile_app', rank: 4 };
    }
    if (
      item.key === 'site_ecommerce' ||
      /\b(?:online\s+store|e-?commerce|storefront)/i.test(item.text)
    ) {
      return { mode: 'ecommerce', rank: 3 };
    }
    if (
      item.key === 'site_webapp' ||
      /\b(?:web\s*app(?:lication)?|saas|dashboard|portal|crm|erp)/i.test(item.text)
    ) {
      return { mode: 'webapp', rank: 2 };
    }
    if (
      item.key === 'site_website' ||
      item.key === 'site_portfolio' ||
      item.key === 'site_landing' ||
      (item.key === 'goal' &&
        /\b(?:web\s*site|website|site|landing\s+page|portfolio)\b/i.test(item.text))
    ) {
      return { mode: 'website', rank: 1 };
    }
    return { mode: 'unknown', rank: 0 };
  };

  for (const item of confirmedTypes) {
    const candidate = rankFor(item);
    if (candidate.rank > bestRank) {
      bestRank = candidate.rank;
      matchedMode = candidate.mode;
    }
  }

  return matchedMode;
}

/**
 * Returns adaptive collapsed-card missing-decision hints tailored to the current ProjectMode.
 */
export function getCardNextActionHints(
  items: readonly BriefItem[],
): Record<CardId, string> {
  return PROJECT_MODE_PROFILES[resolveProjectMode(items)].cardHints;
}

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
  const modeProfile = PROJECT_MODE_PROFILES[resolveProjectMode(items)];

  const result = {} as Record<CardId, ScopeCard>;

  for (const id of CARD_ORDER) {
    const cardItems = cardItemsFor(id);
    const blockedBy: CardId[] = [];
    const blockerReasons: string[] = [];
    let readiness: CardReadiness = 'Empty';

    if (id === 'deadline') {
      const hasConflictingDates =
        deadlineItems.filter(
          (i) =>
            i.key === 'deadline_date' &&
            i.status === 'Unclear' &&
            i.reason?.startsWith('Two different dates stated'),
        ).length >= 2;
      if (hasConfirmedIncluded('deadline')) {
        if (hasConflictingDates) {
          blockedBy.push('deadline');
          blockerReasons.push('two different dates stated');
        } else if (hasExactDatePending) {
          blockedBy.push('deadline');
          blockerReasons.push('needs exact date');
        }
        if (!contentConfirmed) {
          blockedBy.push('content');
          blockerReasons.push('needs content owner');
        }
        if (hasUnclear('deadline') && !hasExactDatePending && !hasConflictingDates) {
          blockerReasons.push('clarify timing words');
        }
        if (existingCards?.[id]?.builderGuess?.trim()) {
          blockerReasons.push('unconfirmed builder guess');
        }
        readiness = blockerReasons.length > 0 ? 'Stated, not ready' : 'Settled';
      } else if (hasUnclear('deadline')) {
        readiness = 'Stated, not ready';
        blockerReasons.push(
          hasConflictingDates ? 'two different dates stated' : 'needs concrete date',
        );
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
      const messages =
        id === 'pages'
          ? {
              confirmedUnclear: modeProfile.pagesConfirmedUnclear,
              onlyUnclear: modeProfile.pagesOnlyUnclear,
            }
          : id === 'goal' &&
              cardItems.some(
                (i) => i.key === 'site_platform_ambiguous' && i.status === 'Unclear',
              )
            ? {
                confirmedUnclear: 'confirm platform type',
                onlyUnclear: 'confirm platform type',
              }
            : STANDARD_CARD_MESSAGES[id];
      if (hasConfirmedIncluded(id)) {
        if (id === 'goal') {
          if (!pagesConfirmed) {
            blockedBy.push('pages');
            blockerReasons.push(modeProfile.goalNeedsStructureBlocker);
          }
          if (!featuresConfirmed) {
            blockedBy.push('features');
            blockerReasons.push('needs features');
          }
        }
        if (hasUnclear(id)) {
          blockerReasons.push(messages.confirmedUnclear);
        }
        if (existingCards?.[id]?.builderGuess?.trim()) {
          blockerReasons.push('unconfirmed builder guess');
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
const CONSTRAINT_KEYS = new Set([
  'budget',
  'deadline',
  'deadline_date',
  'deadline_cap',
  'performance_constraint',
]);

/**
 * Classifies a BriefItem into its typed checklist role at creation time so
 * downstream groups and invariants never depend on display text matching.
 */
export function inferChecklistItemKind(
  item: Pick<BriefItem, 'cardId' | 'key' | 'scopeTag'>,
): ChecklistItemKind {
  if (item.scopeTag === 'Excluded' || item.scopeTag === 'Deferred') {
    return 'exclusion';
  }
  if (
    item.cardId === 'deadline' ||
    (item.key && CONSTRAINT_KEYS.has(item.key.toLowerCase()))
  ) {
    return 'constraint';
  }
  return 'deliverable';
}

/**
 * Resolves the typed checklist kind, falling back safely for legacy snapshots
 * saved before `kind` existed.
 */
export function getChecklistItemKind(
  row: Pick<ChecklistItem, 'kind' | 'cardId' | 'scopeTag' | 'text'>,
): ChecklistItemKind {
  if (row.kind === 'deliverable' || row.kind === 'exclusion' || row.kind === 'constraint') {
    return row.kind;
  }
  if (row.scopeTag === 'Excluded' || row.scopeTag === 'Deferred') {
    return 'exclusion';
  }
  if (row.cardId === 'deadline' || /^performance\s+constraint:/i.test(row.text)) {
    return 'constraint';
  }
  return 'deliverable';
}

/**
 * Partitions checklist items into Deliverables, Not in scope, and Constraints
 * using the typed `kind` property.
 */
export function partitionChecklistItems(checklist: ChecklistItem[]): {
  deliverables: ChecklistItem[];
  notInScope: ChecklistItem[];
  constraints: ChecklistItem[];
} {
  const deliverables: ChecklistItem[] = [];
  const notInScope: ChecklistItem[] = [];
  const constraints: ChecklistItem[] = [];

  for (const row of checklist) {
    const kind = getChecklistItemKind(row);
    if (kind === 'exclusion') {
      notInScope.push(row);
    } else if (kind === 'constraint') {
      constraints.push(row);
    } else {
      deliverables.push(row);
    }
  }
  return { deliverables, notInScope, constraints };
}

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

      const kind = inferChecklistItemKind(item);
      const prev = prevByText.get(`${item.cardId}:${label}`);
      next.push({
        id: prev?.id ?? generatedId,
        cardId: item.cardId,
        kind,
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

      const kind = inferChecklistItemKind(item);
      const prev = prevByText.get(`${item.cardId}:${label}`);
      next.push({
        id: prev?.id ?? generatedId,
        cardId: item.cardId,
        kind,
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
  unlocksFromGoal = false,
): CardId[] {
  const unlocked = new Set<CardId>([cardId]);

  if (cardId === 'goal' && unlocksFromGoal) {
    if (cards.pages.readiness === 'Empty') {
      unlocked.add('pages');
    }
    if (cards.content.readiness === 'Empty') {
      unlocked.add('content');
    }
    if (cards.done.readiness === 'Empty') {
      unlocked.add('done');
    }
  }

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

const VISUAL_STYLE_VAGUE_KEYS = new Set([
  'vague:modern',
  'vague:clean',
  'vague:sleek',
  'vague:minimal',
  'vague:premium',
  'vague:fancy',
  'vague:attractive',
  'vague:professional',
  'vague:creative',
  'vague:artistic',
]);

const FEATURE_OVERLAP_VAGUE_KEYS = new Set([
  'vague:user-friendly',
  'vague:complexity',
  'vague:basic',
  'vague:intuitive',
  'vague:lightweight',
  'vague:all-in-one',
]);

const MERGED_FEATURE_QUESTION_TAIL: Record<ProjectMode, string> = {
  unknown:
    'what core features or actions must users be able to complete (e.g., signup, booking, payments), and what can be left out?',
  website:
    'what must visitors be able to do (e.g., browse, contact form, booking, payments), and what can be left out?',
  ecommerce:
    'what must shoppers be able to do (e.g., search, cart, payment methods, order tracking), and what can be left out?',
  webapp:
    'what must users be able to do in the web app (e.g., authentication, roles, payments, exports), and what can be left out?',
  mobile_app:
    'what must users be able to do in the app (e.g., login, push notifications, maps, payments), and what can be left out?',
};

function formatQuotedTerms(quotes: string[]): string {
  const unique = Array.from(new Set(quotes.map((q) => q.trim()).filter(Boolean)));
  const wrapped = unique.map((q) => `"${q}"`);
  if (wrapped.length === 0) {
    return '';
  }
  if (wrapped.length === 1) {
    return wrapped[0];
  }
  if (wrapped.length === 2) {
    return `${wrapped[0]} and ${wrapped[1]}`;
  }
  return `${wrapped.slice(0, -1).join(', ')}, and ${wrapped[wrapped.length - 1]}`;
}

/**
 * Generates short, prioritized client questions ranked by how many open/blocked
 * cards each answer unlocks, plus priority (High > Medium > Low).
 */
export function buildQuestions(
  items: BriefItem[],
  cards: Record<CardId, ScopeCard>,
  rawRequest = '',
): ClientQuestion[] {
  const projectMode = resolveProjectMode(items);
  const modeProfile = PROJECT_MODE_PROFILES[projectMode];
  const hasSellingIntent =
    projectMode !== 'ecommerce' &&
    (items.some((i) => i.key === 'selling_intent' && i.status !== 'Confirmed') ||
      /\b(?:to\s+sell|sell\s+(?:my|our|their|handmade|custom|digital|physical)?\s*(?:drawings?|art|prints?|crafts?|goods|products?|merch|items|courses?|ebooks?))\b/i.test(
        rawRequest,
      ));
  const foundationalQuestionIds = new Set<string>();
  const questions: ClientQuestion[] = [];
  const seenPrompts = new Set<string>();

  const pushQuestion = (q: ClientQuestion, isFoundational = false): void => {
    const normalized = q.prompt.toLowerCase();
    if (seenPrompts.has(normalized)) {
      return;
    }
    seenPrompts.add(normalized);
    if (isFoundational) {
      foundationalQuestionIds.add(q.id);
    }
    questions.push(q);
  };

  const visualStyleItems = items.filter(
    (i) =>
      i.status === 'Unclear' &&
      i.cardId === 'goal' &&
      i.key !== undefined &&
      VISUAL_STYLE_VAGUE_KEYS.has(i.key) &&
      !(i.ambiguousMatches && i.ambiguousMatches.length > 1),
  );
  const consolidatedVisualIds = new Set<string>(
    visualStyleItems.length >= 2 ? visualStyleItems.map((i) => i.id) : [],
  );

  if (visualStyleItems.length >= 2) {
    const styleQuotes = visualStyleItems.map(
      (i) => i.quote ?? i.key?.replace(/^vague:/, '') ?? i.text,
    );
    pushQuestion({
      id: 'q-unc-visual-style',
      cardId: 'goal',
      prompt: `You described the look as ${formatQuotedTerms(styleQuotes)} — can you share 1–2 websites whose look you like?`,
      priority: 'Medium',
      unlocksCards: computeUnlocksCards('goal', cards),
      source: 'unclear',
      relatedItemId: visualStyleItems[0].id,
    });
  }

  const featureOverlapItems = items.filter(
    (i) =>
      i.status === 'Unclear' &&
      i.cardId === 'features' &&
      i.key !== undefined &&
      FEATURE_OVERLAP_VAGUE_KEYS.has(i.key) &&
      !(i.ambiguousMatches && i.ambiguousMatches.length > 1),
  );
  const hasMissingFeatures = items.some(
    (i) => i.status === 'Missing' && i.id === 'missing-features',
  );
  const mergeFeaturesIntoGap = hasMissingFeatures && featureOverlapItems.length > 0;
  const mergeFeaturesStandalone = !hasMissingFeatures && featureOverlapItems.length >= 2;
  const consolidatedFeatureIds = new Set<string>(
    mergeFeaturesIntoGap || mergeFeaturesStandalone
      ? featureOverlapItems.map((i) => i.id)
      : [],
  );
  if (mergeFeaturesIntoGap || mergeFeaturesStandalone) {
    for (const item of items) {
      if (item.key === 'selling_intent' && item.status === 'Unclear') {
        consolidatedFeatureIds.add(item.id);
      }
    }
  }

  if (mergeFeaturesStandalone) {
    const featureQuotes = featureOverlapItems.map(
      (i) => i.quote ?? i.key?.replace(/^vague:/, '') ?? i.text,
    );
    pushQuestion({
      id: 'q-unc-feature-scope',
      cardId: 'features',
      prompt: `You asked for ${formatQuotedTerms(featureQuotes)} — which exact interactions must stay easiest, and what features can be left out?`,
      priority: 'High',
      unlocksCards: computeUnlocksCards('features', cards),
      source: 'unclear',
      relatedItemId: featureOverlapItems[0].id,
    });
  }

  const deadlineUnclearItems = items.filter(
    (i) =>
      i.status === 'Unclear' &&
      i.cardId === 'deadline' &&
      !(i.ambiguousMatches && i.ambiguousMatches.length > 1),
  );
  const consolidatedDeadlineIds = new Set<string>(
    deadlineUnclearItems.length >= 2 ? deadlineUnclearItems.map((i) => i.id) : [],
  );

  if (deadlineUnclearItems.length >= 2) {
    const twoDatesItem = deadlineUnclearItems.find((i) =>
      i.reason?.startsWith('Two different dates stated'),
    );
    const otherQuotes = deadlineUnclearItems
      .filter((i) => i !== twoDatesItem)
      .map((i) => i.quote ?? i.text);
    const allQuotes = deadlineUnclearItems.map((i) => i.quote ?? i.text);
    const prompt = twoDatesItem
      ? `${twoDatesItem.reason} (plus ${formatQuotedTerms(otherQuotes)}) — what exact target launch date should we lock in?`
      : `You mentioned ${formatQuotedTerms(allQuotes)} — what exact target launch date should we lock in, and is there any hard cutoff?`;

    pushQuestion({
      id: 'q-unc-deadline-consolidated',
      cardId: 'deadline',
      prompt,
      priority: 'High',
      unlocksCards: computeUnlocksCards('deadline', cards),
      source: 'unclear',
      relatedItemId: (twoDatesItem ?? deadlineUnclearItems[0]).id,
    });
  }

  for (const item of items) {
    if (item.status === 'Missing') {
      const isFoundationalGoal = item.id === 'missing-goal';
      const unlocksCards = computeUnlocksCards(
        item.cardId,
        cards,
        isFoundationalGoal,
      );
      let prompt =
        modeProfile.questions[item.cardId] ?? `Can you confirm: ${item.text}?`;
      if (item.id === 'missing-features' && mergeFeaturesIntoGap) {
        const featureQuotes = featureOverlapItems.map(
          (i) => i.quote ?? i.key?.replace(/^vague:/, '') ?? i.text,
        );
        prompt = hasSellingIntent
          ? `You asked for ${formatQuotedTerms(featureQuotes)} — how will buyers pay and receive what you're selling (shipping vs. digital download), and what features can be left out?`
          : `You asked for ${formatQuotedTerms(featureQuotes)} — ${MERGED_FEATURE_QUESTION_TAIL[projectMode]}`;
      } else if (item.id === 'missing-features' && hasSellingIntent) {
        prompt =
          'How will buyers pay and receive what you’re selling (payments, shipping, or digital downloads), and which features are essential vs. left out?';
      }
      const priority: QuestionPriority =
        item.cardId === 'done' ? 'Medium' : 'High';
      let options: string[] | undefined;

      if (item.cardId === 'content') {
        options = CONTENT_OWNER_OPTIONS;
      } else if (isFoundationalGoal && projectMode === 'unknown') {
        options = PROJECT_TYPE_OPTIONS;
      }

      pushQuestion(
        {
          id: `q-gap-${item.id}`,
          cardId: item.cardId,
          prompt,
          priority,
          unlocksCards,
          options,
          source: 'gap',
          relatedItemId: item.id,
        },
        isFoundationalGoal,
      );
    } else if (item.status === 'Unclear') {
      if (
        consolidatedVisualIds.has(item.id) ||
        consolidatedFeatureIds.has(item.id) ||
        consolidatedDeadlineIds.has(item.id)
      ) {
        continue;
      }
      const isPlatformAmbiguity =
        item.key === 'site_platform_ambiguous' ||
        (item.cardId === 'goal' && item.key === 'goal');
      const unlocksCards = computeUnlocksCards(
        item.cardId,
        cards,
        isPlatformAmbiguity,
      );
      const quoted = item.quote ?? item.text;
      let prompt = item.reason
        ? `Could you clarify "${quoted}" — ${item.reason.charAt(0).toLowerCase()}${item.reason.slice(1)}?`
        : `Could you clarify what you mean by "${quoted}"?`;
      let priority: QuestionPriority = item.cardId === 'deadline' || item.cardId === 'features' ? 'High' : 'Medium';
      let options: string[] | undefined;

      if (item.ambiguousMatches && item.ambiguousMatches.length > 1) {
        prompt = `You mentioned "${item.quote}" ${item.ambiguousMatches.length} times — pick which match this item refers to before sending.`;
        priority = isPlatformAmbiguity ? 'High' : 'Low';
        pushQuestion(
          {
            id: `q-amb-${item.id}`,
            cardId: item.cardId,
            prompt,
            priority,
            unlocksCards,
            source: 'ambiguous_quote',
            relatedItemId: item.id,
          },
          isPlatformAmbiguity,
        );
        continue;
      }

      if (isPlatformAmbiguity) {
        const platformQuote = item.quote ?? 'project type';
        prompt =
          item.key === 'goal'
            ? `You noted "${platformQuote}" — which platform are we building (website, web app, mobile app, or something else), and who is it for?`
            : `You mentioned "${platformQuote}" — which platform are we building (website, web app, mobile app, or something else), and who is it for?`;
        priority = 'High';
        options = PROJECT_TYPE_OPTIONS;
      } else if (item.key === 'deadline_date') {
        const dateQuote = item.quote ?? '';
        const hasTwoDatesReason = Boolean(
          item.reason?.startsWith('Two different dates stated'),
        );
        const hasDateValidationReason = Boolean(
          item.reason &&
            (item.reason.includes('not a valid calendar date') ||
              item.reason.includes('in the past') ||
              item.reason.includes('ambiguous')),
        );
        const isDurationWindow =
          /\b(?:within|in|under|over)\b[^.!?;,\n]*\b(?:days?|weeks?|months?)\b/i.test(dateQuote) ||
          /\b\d+-(?:day|week|month)\b/i.test(dateQuote);
        prompt = hasTwoDatesReason
          ? (item.reason as string)
          : hasDateValidationReason
            ? `"${dateQuote}" appears ${item.reason} — what exact upcoming launch date should we target?`
            : dateQuote && EXPLICIT_DATE_PATTERN.test(dateQuote)
              ? `Can you confirm whether "${dateQuote}" is your firm launch date?`
              : isDurationWindow
                ? `When does "${dateQuote}" start (from today, kickoff, or content handoff), and what exact calendar date should we target?`
                : `Which exact calendar date do you mean for "${dateQuote || 'your target deadline'}"?`;
        priority = 'High';
        if (isDurationWindow && !hasTwoDatesReason && !hasDateValidationReason) {
          options = [
            '(A) Starts from today',
            '(B) Starts after kickoff & content handoff',
            '(C) Target a fixed calendar date instead',
          ];
        }
      } else if (item.reason?.startsWith('Deferred-pending-confirmation')) {
        const deferPhraseMatch = /client noted "([^"]+)"/.exec(item.reason);
        const deferNote = deferPhraseMatch?.[1] ?? 'Phase 2';
        prompt = `Should "${quoted}" wait until later (${deferNote}), or be included in v1?`;
        priority = 'High';
        options = ['(A) Defer to later phase (as noted)', '(B) Include in v1', '(C) Leave out'];
      } else if (item.reason?.includes('Tentative wording')) {
        prompt = `Should we include "${quoted}" in v1, or leave it out for later?`;
        priority = 'Medium';
        options = ['(A) Include in v1', '(B) Save for Phase 2 / later', '(C) Leave out'];
      } else if (item.key === 'budget' || item.reason?.includes('Approximate wording')) {
        prompt = `Is "${quoted}" a firm budget cap, or a rough target range?`;
        priority = 'Medium';
        options = ['(A) Firm cap', '(B) Flexible target range', '(C) Not decided yet'];
      } else if (item.key === 'selling_intent') {
        prompt = `You mentioned "${quoted}" — how will buyers pay and receive what you're selling (shipping vs. digital download)?`;
        priority = 'High';
        options = [
          '(A) Digital download',
          '(B) Physical shipping',
          '(C) Both / not decided yet',
        ];
      } else if (item.key?.startsWith('vague:')) {
        prompt = item.reason ?? prompt;
        priority = item.cardId === 'deadline' || item.cardId === 'pages' || item.cardId === 'features' ? 'High' : 'Medium';
        if (item.key === 'vague:simple') {
          options = [
            '(A) Clean / minimal visual look',
            '(B) Fewer features / simpler flow',
            '(C) Smaller starter scope',
          ];
        }
      }

      pushQuestion(
        {
          id: `q-unc-${item.id}`,
          cardId: item.cardId,
          prompt,
          priority,
          unlocksCards,
          options,
          source: 'unclear',
          relatedItemId: item.id,
        },
        isPlatformAmbiguity,
      );
    }
  }

  // Clarify WhatsApp order redirect vs on-site checkout when WhatsApp is used as order handoff channel
  if (
    /\bwhatsapp\b[^.!?\n]{0,40}\b(?:redirect|order|orders|details)\b|\b(?:redirect|order|orders)\b[^.!?\n]{0,40}\bwhatsapp\b/i.test(
      rawRequest,
    )
  ) {
    pushQuestion({
      id: 'q-whatsapp-order-flow',
      cardId: 'features',
      prompt: 'Should customers place orders via WhatsApp redirect with order details, or through an on-site checkout?',
      priority: 'High',
      unlocksCards: computeUnlocksCards('features', cards),
      options: ['(A) WhatsApp redirect with order details', '(B) On-site order form / checkout', '(C) Support both'],
      source: 'unclear',
    });
  }

  // Targeted feasibility & specification follow-ups for tight budgets, generic payments, order tracking, and store catalog size
  const budgetItem = items.find((i) => i.key === 'budget');
  const confirmedFeatureCount = items.filter(
    (i) => i.cardId === 'features' && i.status === 'Confirmed' && i.scopeTag === 'Included',
  ).length;
  const deadlineCapItem = items.find(
    (i) => i.key === 'deadline_cap' && i.status === 'Confirmed' && i.scopeTag === 'Included',
  );
  const daysMatch = /\b(\d+)\s+(?:working\s+|business\s+|calendar\s+)?days?\b/i.exec(
    deadlineCapItem?.quote ?? '',
  );
  const shortDeadlineDays = daysMatch ? Number(daysMatch[1]) : null;
  if (budgetItem?.quote) {
    const numMatch = /(₹|\$|€|£|rs\.?|inr|usd|eur|gbp)?\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*([kKmM])?/i.exec(
      budgetItem.quote,
    );
    if (numMatch) {
      let amount = Number(numMatch[2].replace(/,/g, ''));
      if (numMatch[3]?.toLowerCase() === 'k') amount *= 1000;
      if (numMatch[3]?.toLowerCase() === 'm') amount *= 1_000_000;
      const isInr =
        /₹|\brs\b|\binr\b|\brupees\b/i.test(budgetItem.quote) ||
        (!numMatch[1] && amount >= 1000 && /₹/i.test(rawRequest));
      const isTightBudget = isInr ? amount <= 15000 : amount <= 250;
      const isTightTimeline = shortDeadlineDays !== null && shortDeadlineDays <= 14;
      if (isTightBudget && (confirmedFeatureCount >= 4 || isTightTimeline)) {
        pushQuestion({
          id: 'q-feasibility-budget',
          cardId: 'goal',
          prompt: `Feasibility review: "${budgetItem.quote}" for ${confirmedFeatureCount} features${isTightTimeline ? ` within ${shortDeadlineDays} days` : ''} is very tight — should we trim v1 to core MVP scope, or adjust the budget/timeline?`,
          priority: 'High',
          unlocksCards: computeUnlocksCards('goal', cards),
          options: [
            '(A) Trim v1 to core MVP features',
            '(B) Adjust budget / timeline',
            '(C) Discuss scope options',
          ],
          source: 'unclear',
          relatedItemId: budgetItem.id,
        });
      }
    }
  }

  const hasConfirmedPayments = items.some(
    (i) => i.key === 'payments' && i.status === 'Confirmed' && i.scopeTag === 'Included',
  );
  if (
    hasConfirmedPayments &&
    rawRequest.trim().length > 0 &&
    !/\b(?:upi|gpay|google\s+pay|phonepe|paytm|stripe|razorpay|paypal|cash\s+on\s+delivery|cash-on-delivery|cod|credit\s+card|debit\s+card|cards?|net\s*banking)\b/i.test(
      rawRequest,
    )
  ) {
    pushQuestion({
      id: 'q-spec-payments',
      cardId: 'features',
      prompt:
        'Which payment methods do you need (e.g., UPI, cards, Razorpay, Stripe, or cash on delivery)?',
      priority: 'Medium',
      unlocksCards: computeUnlocksCards('features', cards),
      source: 'gap',
    });
  }

  const hasConfirmedOrderTracking = items.some(
    (i) => i.key === 'order_tracking' && i.status === 'Confirmed' && i.scopeTag === 'Included',
  );
  if (
    hasConfirmedOrderTracking &&
    rawRequest.trim().length > 0 &&
    !/\b(?:shiprocket|delhivery|courier|live|real[\s-]?time|status\s+updates?|simple\s+status)\b/i.test(
      rawRequest,
    )
  ) {
    pushQuestion({
      id: 'q-spec-order-tracking',
      cardId: 'features',
      prompt:
        'For order tracking, do you expect simple status updates (Placed / Shipped / Delivered) or live courier tracking?',
      priority: 'Low',
      unlocksCards: computeUnlocksCards('features', cards),
      options: [
        '(A) Simple status updates',
        '(B) Live courier tracking',
        '(C) Not decided yet',
      ],
      source: 'gap',
    });
  }

  const hasCatalogFeature = items.some(
    (i) => i.key === 'inventory_catalog' && i.status === 'Confirmed' && i.scopeTag === 'Included',
  );
  if (
    (projectMode === 'ecommerce' || hasCatalogFeature) &&
    rawRequest.trim().length > 0 &&
    !/\b\d+\s*(?:\+)?\s*(?:products?|items?|skus?|categories)\b/i.test(rawRequest)
  ) {
    pushQuestion({
      id: 'q-spec-catalog-size',
      cardId: 'pages',
      prompt: 'Roughly how many products and categories will you launch with?',
      priority: 'Medium',
      unlocksCards: computeUnlocksCards('pages', cards),
      source: 'gap',
    });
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
      prompt: `Should we include or plan for "${guess}" (${CARD_TITLES[cardId]})?`,
      priority: cardId === 'done' ? 'Medium' : 'High',
      unlocksCards,
      options: ['(A) Yes, that works', '(B) No — let me adjust it'],
      source: 'builder_guess',
    });
  }

  const HIGH_RISK_FOLLOWUPS: Readonly<
    Record<
      string,
      Array<{ id: string; prompt: string; answeredBy?: RegExp }>
    >
  > = {
    payments: [
      { id: 'hr-pay-catalog', prompt: 'Online ordering: how many products/SKUs will be listed at launch?' },
      { id: 'hr-pay-fulfillment', prompt: 'Online ordering: is fulfillment delivery, pickup, or digital download?' },
      {
        id: 'hr-pay-gateway',
        prompt: 'Online ordering: which payment gateway applies and who covers transaction fees?',
        answeredBy: /\b(?:upi|stripe|paypal|razorpay|cash\s+on\s+delivery)\b/i,
      },
    ],
    auth: [
      { id: 'hr-auth-roles', prompt: 'User accounts: what user roles or permissions are required?' },
      {
        id: 'hr-auth-method',
        prompt: 'User accounts: email/password only, or social login (Google/Apple)?',
        answeredBy: /\b(?:google|apple|facebook|oauth|sso|2fa)\b/i,
      },
    ],
    booking: [
      { id: 'hr-book-sync', prompt: 'Booking: should appointments sync with Google/Outlook Calendar or stay manual?' },
      { id: 'hr-book-rules', prompt: 'Booking: what buffer time, capacity, or cancellation rules apply?' },
    ],
  };

  const hasSelfReversal = /\bactually\s*,?\s*(?:yes|we\s+(?:will|do|need)|add|include|scratch\s+that)\b/i.test(
    rawRequest,
  );

  const hasAffirmativeMatch = (pattern: RegExp): boolean => {
    let sawAffirmative = false;
    let sawNegatedOrUnclear = false;

    for (const seg of segmentMessage(rawRequest)) {
      const m = pattern.exec(seg.text);
      if (!m) {
        continue;
      }
      // Keep question whenever clause expresses an unconfirmed "X or Y" choice
      if (/\b(?:upi|card|paypal|stripe|razorpay|google|apple)\s+or\s+/i.test(seg.text)) {
        sawNegatedOrUnclear = true;
        continue;
      }
      const pol = classifyPolarity(seg.text, m.index);
      if (pol.status === 'Confirmed' && pol.scopeTag === 'Included') {
        sawAffirmative = true;
      } else {
        sawNegatedOrUnclear = true;
      }
    }

    // Safe default for ambiguous / contradicted cases: keep the follow-up question
    if (sawNegatedOrUnclear && hasSelfReversal) {
      return false;
    }
    return sawAffirmative && !sawNegatedOrUnclear;
  };

  for (const item of items) {
    if (item.status !== 'Confirmed' || item.scopeTag !== 'Included' || !item.key) {
      continue;
    }
    const entries = HIGH_RISK_FOLLOWUPS[item.key];
    if (!entries) {
      continue;
    }
    for (const entry of entries.slice(0, 3)) {
      if (entry.answeredBy && hasAffirmativeMatch(entry.answeredBy)) {
        continue;
      }
      pushQuestion({
        id: `q-${entry.id}`,
        cardId: item.cardId,
        prompt: entry.prompt,
        priority: 'Medium',
        unlocksCards: [item.cardId],
        source: 'unclear',
        relatedItemId: item.id,
      });
    }
  }

  questions.sort((a, b) => {
    const aFoundational = foundationalQuestionIds.has(a.id) ? 1 : 0;
    const bFoundational = foundationalQuestionIds.has(b.id) ? 1 : 0;
    if (bFoundational !== aFoundational) {
      return bFoundational - aFoundational;
    }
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
