import { EXPLICIT_DATE_PATTERN, classifyPolarity, segmentMessage } from '../rules.ts';
import type {
  BriefItem,
  CardId,
  ClientQuestion,
  ProjectMode,
  QuestionPriority,
  ScopeCard,
} from '../types.ts';
import {
  CARD_ORDER,
  CARD_TITLES,
  CONTENT_OWNER_OPTIONS,
  PROJECT_MODE_PROFILES,
  PROJECT_TYPE_OPTIONS,
  resolveProjectMode,
} from './cards.ts';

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
        prompt = `You mentioned "${quoted}" — how will buyers pay and receive what you're selling (printed & shipped vs. digital download), and who provides product/artwork photos?`;
        priority = 'High';
        options = [
          '(A) Digital download',
          '(B) Printed & shipped',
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
    const numMatch = /(₹|\$|€|£|rs\.?|inr|usd|eur|gbp)?\s*(\d+(?:,\d+)*(?:\.\d+)?)(?:\s*-\s*\d+(?:,\d+)*(?:\.\d+)?)?\s*([kKmM])?/i.exec(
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

  const hasConfirmedPayments = items.some(
    (i) => i.key === 'payments' && i.status === 'Confirmed' && i.scopeTag === 'Included',
  );
  if (
    hasConfirmedPayments &&
    rawRequest.trim().length > 0 &&
    !hasAffirmativeMatch(
      /\b(?:upi|gpay|google\s+pay|phonepe|paytm|stripe|razorpay|paypal|cash\s+on\s+delivery|cash-on-delivery|cod|credit\s+card|debit\s+card|cards?|net\s*banking)\b/i,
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
    !hasAffirmativeMatch(
      /\b(?:shiprocket|delhivery|courier|live|real[\s-]?time|status\s+updates?|simple\s+status)\b/i,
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

  const DOMAIN_FOLLOWUP_PACKS: Readonly<
    Record<
      string,
      Array<{
        id: string;
        prompt: string;
        answeredBy?: RegExp;
        skipIfKeysPresent?: readonly string[];
      }>
    >
  > = {
    site_ecommerce: [
      {
        id: 'dp-ecom-fulfillment',
        prompt: 'Store fulfillment: physical shipping, digital downloads, or local pickup?',
        answeredBy: /\b(?:digital\s+downloads?|shipping|shipped|pickup)\b/i,
        skipIfKeysPresent: ['payments'],
      },
    ],
    site_portfolio: [
      {
        id: 'dp-port-count',
        prompt: 'Portfolio: how many projects/pieces will launch in v1 and are images finalized?',
        answeredBy: /\b\d+\s+(?:projects?|pieces?|case\s+studies|galleries|photos)\b/i,
      },
    ],
    site_webapp: [
      {
        id: 'dp-saas-roles',
        prompt: 'Web app / portal: which user roles need separate views or permissions?',
        skipIfKeysPresent: ['auth'],
      },
    ],
  };

  const confirmedOrPresentKeys = new Set(
    items
      .filter((i) => i.status === 'Confirmed' && i.scopeTag === 'Included' && i.key)
      .map((i) => i.key!),
  );

  for (const item of items) {
    if (item.status !== 'Confirmed' || item.scopeTag !== 'Included' || !item.key) {
      continue;
    }
    const packEntries = DOMAIN_FOLLOWUP_PACKS[item.key];
    if (!packEntries) {
      continue;
    }
    for (const entry of packEntries) {
      if (entry.skipIfKeysPresent?.some((k) => confirmedOrPresentKeys.has(k))) {
        continue;
      }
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
