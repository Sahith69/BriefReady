import type {
  BriefItem,
  CardId,
  CardReadiness,
  ProjectMode,
  ScopeCard,
} from '../types.ts';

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

export const PROJECT_TYPE_OPTIONS = [
  '(A) Website / marketing site',
  '(B) Web app / SaaS',
  '(C) Mobile app (iOS / Android)',
  '(D) Something else / not decided yet',
];

export const CONTENT_OWNER_OPTIONS = [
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

export const PROJECT_MODE_PROFILES: Record<ProjectMode, ProjectModeProfile> = {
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
