import {
  classifyAffixPolarity,
  extractTokenWindow,
  hasOverlappingSpan,
  scanMorphologicalFeatures,
  shouldSkipLexiconMatch,
} from './context.ts';
import {
  FEATURE_LEXICON_SCANNER,
  GOAL_LEXICON_SCANNER,
  VAGUE_LEXICON_SCANNER,
} from './lexicon.ts';
import {
  BUILDER_CONTENT_OWNER_PATTERN,
  BUDGET_PATTERN,
  CLIENT_CONTENT_OWNER_PATTERN,
  DONE_CRITERIA_PATTERN,
  EXPLICIT_DATE_PATTERN,
  FEATURE_DEFS,
  PAGE_COUNT_PATTERN,
  RELATIVE_DEADLINE_PATTERN,
  SELLING_INTENT_PATTERN,
  SITE_GOAL_DEFS,
  UNCLEAR_ASSET_PATTERN,
  WEEKDAY_ONLY_PATTERN,
  classifyPolarity,
  extractContextualClause,
  extractNamedPages,
  extractSpokenBudget,
  inspectExplicitDate,
  matchEcommerceGoal,
  trimPunctuation,
} from './rules.ts';
import type { CardId, PointStatus, ScopeTag } from './types.ts';

const GOAL_PRIORITY: Record<string, number> = {
  site_platform_ambiguous: 0,
  site_ecommerce: 1,
  site_mobile_app: 2,
  site_webapp: 3,
  site_portfolio: 4,
  site_landing: 5,
  site_website: 6,
};

const ECOMMERCE_GOAL_DEF = SITE_GOAL_DEFS.find((d) => d.key === 'site_ecommerce');
const SUPPORT_24_7_DEF = FEATURE_DEFS.find((d) => d.key === 'support_24_7');

function resolveAffixAwarePolarity(
  polarity: ReturnType<typeof classifyPolarity>,
  affixPolarity: ReturnType<typeof classifyAffixPolarity>,
): { status: PointStatus; scopeTag?: ScopeTag; reason?: string } {
  if (polarity.status === 'Unclear') {
    return { status: 'Unclear', reason: polarity.reason };
  }
  if (affixPolarity === 'Excluded') {
    return {
      status: 'Confirmed',
      scopeTag: 'Excluded',
      reason: 'Excluded by prefix/suffix',
    };
  }
  if (affixPolarity === 'Deferred') {
    return {
      status: 'Confirmed',
      scopeTag: 'Deferred',
      reason: 'Deferred to a later phase',
    };
  }
  return polarity;
}

const RELATIVE_DEADLINE_PATTERN_GLOBAL = new RegExp(RELATIVE_DEADLINE_PATTERN.source, 'gi');
const EXPLICIT_DATE_PATTERN_GLOBAL = new RegExp(EXPLICIT_DATE_PATTERN.source, 'gi');

const EVALUATIVE_SITE_QUALITY_RE =
  /\b(?:heavy|slow|bhari|laggy|clunky|bloated|ugly|buggy|outdated|complicated|confusing)\b(?:\s*[/,-]\s*(?:heavy|slow|bhari|laggy|clunky|bloated|ugly|buggy|outdated|complicated))?\s*$/i;

const EXPLICIT_WEBSITE_REJECTION_RE =
  /\b(?:no|without|don'?t\s+(?:need|want)|do\s+not\s+(?:need|want)|skip|exclude|avoid)\s+(?:a\s+|an\s+|the\s+)?(?:[a-z]+\s+)?web\s*sites?\b|\bno\s+(?:web\s*sites?|site)\b|\bnot\s+(?:a|an)\s+(?:web\s*site|site)\b|\bweb\s*sites?\s+(?:nahi|nhi|not\s+(?:needed|required|wanted))\b/i;

const EXTERNAL_EVENT_START_CONTEXT_RE =
  /\b(?:admissions?|classes?|school|college|batch(?:es)?|course|session|term|sale|event|festival|season|campaign|conference|exams?)\b[^.!?\n]{0,28}\b(?:start(?:s|ing)?|begin(?:s|ning)?|open(?:s|ing)?)\b|\b(?:admissions?|classes?|session|exams?)\b[^.!?\n]{0,18}\b(?:start|begin|open)\b/i;

const PAYMENT_PROVIDER_ALIASES = new Set([
  'upi',
  'upi support',
  'upi payment',
  'upi payments',
  'upi qr',
  'upi autopay',
  'gpay',
  'google pay',
  'phonepe',
  'paytm',
  'amazon pay',
  'bharatpe',
  'bhim',
  'bhim upi',
  'razorpay',
  'cashfree',
  'instamojo',
  'payu',
  'ccavenue',
  'billdesk',
  'easebuzz',
  'stripe',
  'stripe checkout',
  'paypal',
  'square payments',
  'netbanking',
  'net banking',
]);

function formatPaymentProviderLabel(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes('gpay') || lower.includes('google pay')) return 'GPay';
  if (lower.includes('upi')) return 'UPI';
  if (lower.includes('phonepe')) return 'PhonePe';
  if (lower.includes('paytm')) return 'Paytm';
  if (lower.includes('razorpay')) return 'Razorpay';
  if (lower.includes('stripe')) return 'Stripe';
  if (lower.includes('paypal')) return 'PayPal';
  if (lower.includes('cashfree')) return 'Cashfree';
  if (lower.includes('instamojo')) return 'Instamojo';
  if (lower.includes('net')) return 'NetBanking';
  return trimPunctuation(raw);
}

export interface ExtractedClaim {
  cardId: CardId;
  key: string;
  text: string;
  status: PointStatus;
  scopeTag?: ScopeTag;
  quote: string;
  reason?: string;
  resolvesKeys: string[];
  isExplicitDate?: boolean;
}

export interface ExtractOptions {
  mode: 'initial' | 'reply';
  hasConfirmedExplicitDate?: boolean;
  referenceDate?: Date;
  inPagesSection?: boolean;
  customVagueWords?: string[];
  hinglishContext?: boolean;
}

/**
 * Canonical rule-based claim extractor shared by both initial request analysis
 * and follow-up client replies so polarity, dates, pages, and features stay consistent.
 */
export function extractClaimsFromSegment(
  segText: string,
  options: ExtractOptions,
): ExtractedClaim[] {
  const claims: ExtractedClaim[] = [];
  const classifyAt = (idx: number) =>
    classifyPolarity(segText, idx, { hinglishContext: options.hinglishContext });

  // 1. Site Goals (lexicon phrases + guarded e-commerce shop/store rules)
  const claimedGoalSpans: Array<{ start: number; end: number }> = [];
  let hasIncludedGoal = false;

  const goalCandidates: Array<{
    key: string;
    label: string;
    cardId: CardId;
    index: number;
    end: number;
    rawMatch: string;
  }> = GOAL_LEXICON_SCANNER.scan(segText).map((m) => ({
    key: m.meta.key,
    label: m.meta.label,
    cardId: m.meta.cardId,
    index: m.index,
    end: m.end,
    rawMatch: m.matched,
  }));

  if (ECOMMERCE_GOAL_DEF) {
    const ecomMatch = matchEcommerceGoal(segText);
    if (ecomMatch) {
      goalCandidates.push({
        key: ECOMMERCE_GOAL_DEF.key,
        label: ECOMMERCE_GOAL_DEF.label,
        cardId: ECOMMERCE_GOAL_DEF.cardId,
        index: ecomMatch.index,
        end: ecomMatch.index + ecomMatch[0].length,
        rawMatch: ecomMatch[0],
      });
    }
  }

  goalCandidates.sort(
    (a, b) =>
      (GOAL_PRIORITY[a.key] ?? 99) - (GOAL_PRIORITY[b.key] ?? 99) ||
      a.index - b.index ||
      b.end - a.end,
  );

  for (const def of goalCandidates) {
    const mStart = def.index;
    const mEnd = def.end;
    if (hasOverlappingSpan(claimedGoalSpans, mStart, mEnd)) {
      continue;
    }

    const win = extractTokenWindow(segText, mStart, mEnd);
    const affixPolarity = classifyAffixPolarity(win);
    const polarity = classifyAt(mStart);
    const leftGoalPrefix = segText.slice(Math.max(0, mStart - 28), mStart);
    if (def.key === 'site_website' && EVALUATIVE_SITE_QUALITY_RE.test(leftGoalPrefix)) {
      if (affixPolarity === 'Excluded' || polarity.scopeTag === 'Excluded') {
        const qualityQuote = extractContextualClause(segText, mStart);
        claims.push({
          cardId: 'features',
          key: 'performance_constraint',
          text: 'Performance constraint: avoid heavy or slow site',
          status: 'Confirmed',
          scopeTag: 'Included',
          quote: qualityQuote,
          reason: 'Quality/performance constraint (not a PWA deliverable or website exclusion)',
          resolvesKeys: ['features'],
        });
      }
      claimedGoalSpans.push({ start: mStart, end: mEnd });
      continue;
    }

    const isAmbiguousPlatform =
      def.key === 'site_platform_ambiguous' &&
      affixPolarity !== 'Excluded' &&
      polarity.scopeTag !== 'Excluded';
    const resolved = isAmbiguousPlatform
      ? {
          status: 'Unclear' as const,
          scopeTag: undefined,
          reason: 'Clarify whether you need a marketing website, web app, or mobile app',
        }
      : resolveAffixAwarePolarity(polarity, affixPolarity);
    if (
      def.key === 'site_website' &&
      resolved.scopeTag === 'Excluded' &&
      !affixPolarity &&
      !EXPLICIT_WEBSITE_REJECTION_RE.test(extractContextualClause(segText, mStart))
    ) {
      continue;
    }
    const isIncluded =
      resolved.status === 'Confirmed' && resolved.scopeTag === 'Included';
    if (hasIncludedGoal && isIncluded) {
      continue;
    }
    if (isIncluded) {
      hasIncludedGoal = true;
    }

    claimedGoalSpans.push({ start: mStart, end: mEnd });
    const quote =
      affixPolarity
        ? win.compoundToken
        : resolved.scopeTag === 'Excluded'
          ? extractContextualClause(segText, mStart)
          : trimPunctuation(def.rawMatch);
    claims.push({
      cardId: def.cardId,
      key: def.key,
      text: def.label,
      status: resolved.status,
      scopeTag: resolved.scopeTag,
      quote,
      reason: resolved.reason,
      resolvesKeys: ['goal', 'site_platform_ambiguous', def.key],
    });
  }

  // 2. Page Count
  const pageMatch = PAGE_COUNT_PATTERN.exec(segText);
  if (pageMatch) {
    const polarity = classifyAt(pageMatch.index);
    const matchedQuote = trimPunctuation(pageMatch[0]);
    claims.push({
      cardId: 'pages',
      key: 'page_count',
      text: `Page count: ${matchedQuote}`,
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote: matchedQuote,
      reason: polarity.reason,
      resolvesKeys: ['pages', 'page_count'],
    });
  }

  // 3. Named Pages (deduplicated per segment)
  const seenPageKeys = new Set<string>();
  for (const np of extractNamedPages(segText, options.inPagesSection)) {
    if (seenPageKeys.has(np.key)) {
      continue;
    }
    seenPageKeys.add(np.key);
    const polarity = classifyAt(np.index);
    claims.push({
      cardId: 'pages',
      key: np.key,
      text: np.label,
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote:
        polarity.scopeTag === 'Excluded'
          ? extractContextualClause(segText, np.index)
          : np.quote,
      reason: polarity.reason,
      resolvesKeys: ['pages'],
    });
  }

  // 4. Features & Exclusions / Deferrals (24/7 special pattern + compiled 880+ feature lexicon)
  const claimedFeatureSpans: Array<{ start: number; end: number }> = [];
  const seenFeatureSignatures = new Set<string>();

  if (SUPPORT_24_7_DEF) {
    const supportMatch = SUPPORT_24_7_DEF.pattern.exec(segText);
    if (supportMatch) {
      const mStart = supportMatch.index;
      const mEnd = mStart + supportMatch[0].length;
      claimedFeatureSpans.push({ start: mStart, end: mEnd });
      const polarity = classifyAt(mStart);
      seenFeatureSignatures.add(
        `${SUPPORT_24_7_DEF.key}|${polarity.status}|${polarity.scopeTag ?? ''}`,
      );
      const quote =
        polarity.scopeTag === 'Excluded' || polarity.scopeTag === 'Deferred'
          ? extractContextualClause(segText, mStart)
          : trimPunctuation(supportMatch[0]);
      claims.push({
        cardId: SUPPORT_24_7_DEF.cardId,
        key: SUPPORT_24_7_DEF.key,
        text: SUPPORT_24_7_DEF.label,
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote,
        reason: polarity.reason,
        resolvesKeys: ['features', SUPPORT_24_7_DEF.key],
      });
    }
  }

  const featureClaimsInSeg: Array<{
    claim: ExtractedClaim;
    isAlias: boolean;
    rawMatched: string;
    hitIndex: number;
  }> = [];

  for (const hit of FEATURE_LEXICON_SCANNER.scan(segText)) {
    if (hasOverlappingSpan(claimedFeatureSpans, hit.index, hit.end)) {
      continue;
    }
    const win = extractTokenWindow(segText, hit.index, hit.end);
    const clauseContext = segText.slice(
      Math.max(0, hit.index - 48),
      Math.min(segText.length, hit.end + 48),
    );
    if (shouldSkipLexiconMatch('feature', hit.meta.key, win, clauseContext)) {
      continue;
    }
    const affixPolarity = classifyAffixPolarity(win);
    const polarity = classifyAt(hit.index);
    const resolved = resolveAffixAwarePolarity(polarity, affixPolarity);
    const matchedLower = hit.matched.toLowerCase();
    const isPaymentAlias =
      hit.meta.key === 'payments' && PAYMENT_PROVIDER_ALIASES.has(matchedLower);

    // If an earlier non-excluded payments item already exists in this segment, fold
    // provider/alias hits (GPay, UPI, Razorpay, Paytm, PhonePe) cleanly into one payments item.
    if (hit.meta.key === 'payments' && resolved.scopeTag !== 'Excluded') {
      const existingPayments = featureClaimsInSeg.find(
        (f) => f.claim.key === 'payments' && f.claim.scopeTag !== 'Excluded',
      );
      if (existingPayments && isPaymentAlias) {
        claimedFeatureSpans.push({ start: hit.index, end: hit.end });
        const providerLabel = formatPaymentProviderLabel(hit.matched);
        const afterProvider = segText.slice(hit.end, Math.min(segText.length, hit.end + 28));
        const isTentativeNote =
          /^\s*(?:ya\s+kuch|or\s+something|or\s+similar|maybe|suggested)\b/i.test(afterProvider) ||
          matchedLower === 'razorpay';
        const suffix = isTentativeNote
          ? `${providerLabel} — optional suggestion, confirm`
          : providerLabel;
        if (!existingPayments.claim.text.includes(providerLabel)) {
          existingPayments.claim.text = existingPayments.claim.text.includes('(')
            ? existingPayments.claim.text.replace(/\)$/, `, ${suffix})`)
            : `${existingPayments.claim.text} (${suffix})`;
        }
        continue;
      }
    }

    const sig = `${hit.meta.key}|${resolved.status}|${resolved.scopeTag ?? ''}`;
    if (seenFeatureSignatures.has(sig)) {
      continue;
    }
    seenFeatureSignatures.add(sig);
    claimedFeatureSpans.push({ start: hit.index, end: hit.end });
    const quote = affixPolarity
      ? win.compoundToken
      : resolved.scopeTag === 'Excluded' || resolved.scopeTag === 'Deferred'
        ? extractContextualClause(segText, hit.index)
        : trimPunctuation(hit.matched);
    const created: ExtractedClaim = {
      cardId: hit.meta.cardId,
      key: hit.meta.key,
      text: hit.meta.label,
      status: resolved.status,
      scopeTag: resolved.scopeTag,
      quote,
      reason: resolved.reason,
      resolvesKeys: ['features', hit.meta.key],
    };
    featureClaimsInSeg.push({
      claim: created,
      isAlias: isPaymentAlias,
      rawMatched: hit.matched,
      hitIndex: hit.index,
    });
    claims.push(created);
  }

  for (const morph of scanMorphologicalFeatures(
    segText,
    claimedFeatureSpans,
    seenFeatureSignatures,
  )) {
    const polarity =
      morph.scopeTag === 'Excluded'
        ? {
            status: morph.status,
            scopeTag: morph.scopeTag,
            reason: morph.reason,
          }
        : classifyAt(morph.start);
    const quote =
      polarity.scopeTag === 'Excluded' || polarity.scopeTag === 'Deferred'
        ? extractContextualClause(segText, morph.start)
        : morph.quote;
    claimedFeatureSpans.push({ start: morph.start, end: morph.end });
    claims.push({
      cardId: morph.cardId,
      key: morph.key,
      text: morph.text,
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote: quote || morph.quote,
      reason: polarity.reason ?? morph.reason,
      resolvesKeys: morph.resolvesKeys,
    });
  }

  // 5. Content & Asset Ownership (plus separate uncertain asset check)
  const clientContentMatch = CLIENT_CONTENT_OWNER_PATTERN.exec(segText);
  const builderContentMatch = BUILDER_CONTENT_OWNER_PATTERN.exec(segText);
  if (clientContentMatch) {
    const polarity = classifyAt(clientContentMatch.index);
    claims.push({
      cardId: 'content',
      key: 'content_owner',
      text: 'Client provides copy/content or assets',
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote: trimPunctuation(clientContentMatch[0]),
      reason: polarity.reason,
      resolvesKeys: ['content_owner'],
    });
  } else if (builderContentMatch) {
    const polarity = classifyAt(builderContentMatch.index);
    claims.push({
      cardId: 'content',
      key: 'content_owner',
      text: 'Builder writes or sources content',
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote: trimPunctuation(builderContentMatch[0]),
      reason: polarity.reason,
      resolvesKeys: ['content_owner'],
    });
  }

  const assetMatch = UNCLEAR_ASSET_PATTERN.exec(segText);
  if (assetMatch) {
    const polarity = classifyAt(assetMatch.index);
    if (polarity.status === 'Unclear') {
      claims.push({
        cardId: 'content',
        key: 'unclear_asset',
        text: `Asset status unclear: ${trimPunctuation(segText)}`,
        status: 'Unclear',
        quote: trimPunctuation(segText),
        reason: polarity.reason ?? 'Asset details uncertain',
        resolvesKeys: [],
      });
    }
  }

  // 6. Dates & Deadlines (all explicit date mentions + relative fallback)
  EXPLICIT_DATE_PATTERN_GLOBAL.lastIndex = 0;
  const explicitDateMatches = Array.from(
    segText.matchAll(EXPLICIT_DATE_PATTERN_GLOBAL),
  );
  RELATIVE_DEADLINE_PATTERN_GLOBAL.lastIndex = 0;
  const relativeDateMatches = Array.from(
    segText.matchAll(RELATIVE_DEADLINE_PATTERN_GLOBAL),
  ).filter((m) => {
    const idx = m.index ?? 0;
    const end = idx + m[0].length;
    const localWindow = segText.slice(Math.max(0, idx - 35), Math.min(segText.length, end + 45));
    // Skip event anchors like "next month se admissions start ho rhe h" unless "launch"/"live" also qualifies them
    if (
      EXTERNAL_EVENT_START_CONTEXT_RE.test(localWindow) &&
      !/\b(?:launch|go\s*live|make\s+it\s+live|deliver|ready|ship)\b[^.!?\n]{0,20}$/i.test(
        segText.slice(Math.max(0, idx - 25), idx),
      )
    ) {
      return false;
    }
    return true;
  });
  const relativeDateMatch = relativeDateMatches[0] ?? null;
  const weekdayMatch = WEEKDAY_ONLY_PATTERN.exec(segText);

  let hasActiveExplicitDate = false;
  for (const explicitDateMatch of explicitDateMatches) {
    const matchIndex = explicitDateMatch.index ?? 0;
    const rawDateToken = trimPunctuation(explicitDateMatch[0]);
    const polarity = classifyAt(matchIndex);
    const dateInspection = inspectExplicitDate(rawDateToken, options.referenceDate);
    const hasDateValidationIssue =
      !dateInspection.isValid ||
      (polarity.scopeTag !== 'Excluded' &&
        (dateInspection.isAmbiguousOrder || dateInspection.isPast));

    if (polarity.scopeTag !== 'Excluded' && polarity.scopeTag !== 'Deferred') {
      hasActiveExplicitDate = true;
    }
    const quote =
      polarity.scopeTag === 'Excluded' && !hasDateValidationIssue
        ? extractContextualClause(segText, matchIndex)
        : relativeDateMatch && explicitDateMatches.length === 1
          ? extractContextualClause(segText, matchIndex)
          : rawDateToken;
    claims.push({
      cardId: 'deadline',
      key: 'deadline_date',
      text: `Target date: ${explicitDateMatch[0]}`,
      status: hasDateValidationIssue ? 'Unclear' : polarity.status,
      scopeTag: hasDateValidationIssue ? undefined : polarity.scopeTag,
      quote,
      reason: hasDateValidationIssue
        ? (dateInspection.reason ?? polarity.reason)
        : polarity.reason,
      resolvesKeys: ['deadline_date', 'deadline'],
      isExplicitDate: true,
    });
  }

  if (!hasActiveExplicitDate && relativeDateMatch) {
    const relIndex = relativeDateMatch.index ?? 0;
    const polarity = classifyAt(relIndex);
    const relPhrase = trimPunctuation(relativeDateMatch[0]);
    const isApproxRelative = /\b(?:like|about|around|approx(?:imately)?|roughly)\b/i.test(relPhrase);
    if (polarity.status === 'Confirmed' && polarity.scopeTag === 'Included' && !isApproxRelative) {
      claims.push({
        cardId: 'deadline',
        key: 'deadline_cap',
        text: `Deadline limit: ${relPhrase}`,
        status: 'Confirmed',
        scopeTag: 'Included',
        quote: relPhrase,
        reason: 'Firm timing cap stated, but calendar date unconfirmed',
        resolvesKeys: ['deadline'],
      });

      if (!options.hasConfirmedExplicitDate) {
        const dateTargetQuote = weekdayMatch ? weekdayMatch[0] : relPhrase;
        claims.push({
          cardId: 'deadline',
          key: 'deadline_date',
          text: `Exact calendar date for "${dateTargetQuote}"`,
          status: 'Unclear',
          quote: dateTargetQuote,
          reason: 'Relative weekday/window without calendar date',
          resolvesKeys: ['deadline_date'],
        });
      }
    } else {
      claims.push({
        cardId: 'deadline',
        key: 'deadline_cap',
        text: `Timeline mention: ${relPhrase}`,
        status: isApproxRelative ? 'Unclear' : polarity.status,
        scopeTag: isApproxRelative ? undefined : polarity.scopeTag,
        quote: relPhrase,
        reason: isApproxRelative
          ? 'Approximate relative timeline — confirm target date'
          : polarity.reason,
        resolvesKeys: ['deadline'],
      });
    }
  } else if (explicitDateMatches.length === 0 && weekdayMatch) {
    const polarity = classifyAt(weekdayMatch.index);
    claims.push({
      cardId: 'deadline',
      key: 'deadline_date',
      text:
        polarity.scopeTag === 'Excluded'
          ? `Excluded day: ${weekdayMatch[0]}`
          : `Mentioned day: ${weekdayMatch[0]} (exact date unclear)`,
      status: polarity.scopeTag === 'Excluded' ? 'Confirmed' : 'Unclear',
      scopeTag: polarity.scopeTag === 'Excluded' ? 'Excluded' : undefined,
      quote:
        polarity.scopeTag === 'Excluded'
          ? extractContextualClause(segText, weekdayMatch.index)
          : weekdayMatch[0],
      reason: polarity.reason ?? 'Weekday mentioned without exact date',
      resolvesKeys: ['deadline_date'],
    });
  }

  // 7. Definition of Done & Budget
  const doneMatch = DONE_CRITERIA_PATTERN.exec(segText);
  if (doneMatch) {
    const polarity = classifyAt(doneMatch.index);
    const doneClause = extractContextualClause(segText, doneMatch.index);
    claims.push({
      cardId: 'done',
      key: 'done',
      text: `Handoff / done condition: ${doneClause}`,
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote: doneClause,
      reason: polarity.reason,
      resolvesKeys: ['done'],
    });
  }

  const budgetMatch = BUDGET_PATTERN.exec(segText);
  if (budgetMatch) {
    const polarity = classifyAt(budgetMatch.index);
    const budgetQuote = trimPunctuation(budgetMatch[0]);
    const budgetWin = segText.slice(
      Math.max(0, budgetMatch.index - 20),
      Math.min(segText.length, budgetMatch.index + budgetMatch[0].length + 20),
    );
    const isRangeOrApproxBudget =
      /\d+\s*-\s*\d+/.test(budgetQuote) ||
      /\b(?:around|approx(?:imately)?|roughly)\b|\bke\s+aas[- ]?paas\b/i.test(budgetWin);
    const isUnclearBudget = isRangeOrApproxBudget || polarity.status === 'Unclear';
    const rangeMatch = /(\$|₹|€|£)?\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*([kKmM])\b/.exec(
      budgetQuote,
    );
    let formattedBudgetText = `Budget constraint: ${budgetQuote}`;
    if (rangeMatch && isUnclearBudget) {
      const curr = rangeMatch[1] ?? '';
      const scale = rangeMatch[4].toLowerCase() === 'm' ? 1_000_000 : 1_000;
      const lo = Math.round(Number(rangeMatch[2]) * scale).toLocaleString('en-US');
      const hi = Math.round(Number(rangeMatch[3]) * scale).toLocaleString('en-US');
      formattedBudgetText = `Budget constraint: approx ${curr}${lo}–${hi} (soft cap: "${budgetQuote}")`;
    }
    claims.push({
      cardId: 'goal',
      key: 'budget',
      text: formattedBudgetText,
      status: isUnclearBudget ? 'Unclear' : polarity.status,
      scopeTag: isUnclearBudget ? undefined : polarity.scopeTag,
      quote: budgetQuote,
      reason: isUnclearBudget
        ? (isRangeOrApproxBudget
            ? 'Approximate or range budget (confirm exact cap)'
            : (polarity.reason ?? 'Approximate or range budget (confirm exact cap)'))
        : polarity.reason,
      resolvesKeys: ['budget'],
    });
  } else {
    const spokenBudget = extractSpokenBudget(segText);
    if (spokenBudget) {
      const polarity = classifyAt(segText.indexOf(spokenBudget.quote));
      const isUnclear = spokenBudget.ambiguous || polarity.status === 'Unclear';
      claims.push({
        cardId: 'goal',
        key: 'budget',
        text: `Budget constraint: ${trimPunctuation(spokenBudget.quote)}`,
        status: isUnclear ? 'Unclear' : polarity.status,
        scopeTag: isUnclear ? undefined : polarity.scopeTag,
        quote: trimPunctuation(spokenBudget.quote),
        reason: isUnclear
          ? (polarity.reason ?? 'Approximate or spoken budget wording (confirm exact figure)')
          : polarity.reason,
        resolvesKeys: ['budget'],
      });
    }
  }

  // 7b. Implied selling / monetization verbs ("to sell drawings", "accept donations", "take orders")
  const sellMatch = SELLING_INTENT_PATTERN.exec(segText);
  if (
    sellMatch &&
    !claims.some(
      (c) =>
        (c.key === 'site_ecommerce' || c.key === 'payments') &&
        c.status === 'Confirmed' &&
        c.scopeTag === 'Included',
    )
  ) {
    const polarity = classifyAt(sellMatch.index);
    const sellQuote = trimPunctuation(sellMatch[0]);
    if (polarity.scopeTag === 'Excluded') {
      claims.push({
        cardId: 'features',
        key: 'selling_intent',
        text: 'No online selling / monetization',
        status: 'Confirmed',
        scopeTag: 'Excluded',
        quote: sellQuote,
        reason: polarity.reason ?? 'Explicitly excluded by client',
        resolvesKeys: ['selling_intent'],
      });
    } else {
      claims.push({
        cardId: 'features',
        key: 'selling_intent',
        text: 'Selling / monetization flow (payment & delivery unclear)',
        status: 'Unclear',
        quote: sellQuote,
        reason: `Implies selling ("${sellQuote}"), but payment method and delivery (shipping vs. digital download) are not specified`,
        resolvesKeys: ['selling_intent', 'payments'],
      });
    }
  }

  // 8. Vague Terms (skip negated or phrasal/non-style prev/next-word uses)
  const seenVagueKeys = new Set<string>();
  const seenVagueQuotes = new Set<string>();
  for (const hit of VAGUE_LEXICON_SCANNER.scan(segText)) {
    const vagueKey = `vague:${hit.meta.term.toLowerCase()}`;
    if (seenVagueKeys.has(vagueKey)) {
      continue;
    }
    const win = extractTokenWindow(segText, hit.index, hit.end);
    if (shouldSkipLexiconMatch('vague', vagueKey, win)) {
      continue;
    }
    const beforeVague = segText.slice(Math.max(0, hit.index - 32), hit.index);
    if (
      /\b(?:not|no|never|nothing|isn't|aren't|is\s+not|are\s+not|doesn't\s+need\s+to\s+be|don't\s+need(?:\s+(?:it|anything))?\s+to\s+be)(?:\s+(?:too|very|overly))?\s*$/i.test(
        beforeVague,
      )
    ) {
      continue;
    }
    seenVagueKeys.add(vagueKey);
    seenVagueQuotes.add(hit.matched.trim().toLowerCase());
    claims.push({
      cardId: hit.meta.cardId,
      key: vagueKey,
      text: `Vague term: "${hit.matched}"`,
      status: 'Unclear',
      quote: hit.matched,
      reason: hit.meta.questionPrompt,
      resolvesKeys: [],
    });
  }

  // 9. Custom user-defined vague words (respecting negation like "not flashy")
  if (options.customVagueWords?.length) {
    const seenCustom = new Set<string>();
    for (const rawWord of options.customVagueWords) {
      const normalizedWord = rawWord.trim().toLowerCase();
      if (normalizedWord.length < 2 || seenCustom.has(normalizedWord)) {
        continue;
      }
      seenCustom.add(normalizedWord);
      if (seenVagueKeys.has(`vague:${normalizedWord}`) || seenVagueQuotes.has(normalizedWord)) {
        continue;
      }
      const escaped = normalizedWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const customRe = new RegExp(`(?:^|[^a-z0-9])(${escaped})(?=$|[^a-z0-9])`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = customRe.exec(segText)) !== null) {
        const matched = m[1];
        const leadingLen = m[0].length - matched.length;
        const matchStart = m.index + leadingLen;
        const beforeCustom = segText.slice(Math.max(0, matchStart - 32), matchStart);
        if (
          /\b(?:not|no|never|nothing|isn't|aren't|is\s+not|are\s+not|doesn't\s+need\s+to\s+be|don't\s+need(?:\s+(?:it|anything))?\s+to\s+be)(?:\s+(?:too|very|overly))?\s*$/i.test(
            beforeCustom,
          )
        ) {
          continue;
        }
        const customKey = `vague:custom:${normalizedWord}`;
        seenVagueKeys.add(customKey);
        seenVagueQuotes.add(normalizedWord);
        claims.push({
          cardId: 'goal',
          key: customKey,
          text: `Vague term (custom): "${matched}"`,
          status: 'Unclear',
          quote: matched,
          reason: `Custom vague term "${matched}" — ask client for specific, measurable criteria`,
          resolvesKeys: [],
        });
        break;
      }
    }
  }

  return claims;
}
