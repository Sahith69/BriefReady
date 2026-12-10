import {
  BUILDER_CONTENT_OWNER_PATTERN,
  BUDGET_PATTERN,
  CLIENT_CONTENT_OWNER_PATTERN,
  DONE_CRITERIA_PATTERN,
  EXPLICIT_DATE_PATTERN,
  FEATURE_DEFS,
  PAGE_COUNT_PATTERN,
  RELATIVE_DEADLINE_PATTERN,
  SITE_GOAL_DEFS,
  UNCLEAR_ASSET_PATTERN,
  VAGUE_TERMS,
  WEEKDAY_ONLY_PATTERN,
  classifyPolarity,
  extractNamedPages,
  matchEcommerceGoal,
  trimPunctuation,
} from './rules.ts';
import type { CardId, PointStatus, ScopeTag } from './types.ts';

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

  // 1. Site Goals (with guarded e-commerce matching so physical shops & verbs don't over-trigger)
  const claimedGoalSpans: Array<{ start: number; end: number }> = [];
  let hasIncludedGoal = false;

  for (const def of SITE_GOAL_DEFS) {
    const m =
      def.key === 'site_ecommerce'
        ? matchEcommerceGoal(segText)
        : def.pattern.exec(segText);
    if (!m) {
      continue;
    }

    const mStart = m.index;
    const mEnd = m.index + m[0].length;
    const overlaps = claimedGoalSpans.some(
      (s) => Math.max(s.start, mStart) < Math.min(s.end, mEnd),
    );
    if (overlaps) {
      continue;
    }

    const polarity = classifyPolarity(segText, mStart);
    const isIncluded = polarity.status === 'Confirmed' && polarity.scopeTag === 'Included';
    if (hasIncludedGoal && isIncluded) {
      continue;
    }
    if (isIncluded) {
      hasIncludedGoal = true;
    }

    claimedGoalSpans.push({ start: mStart, end: mEnd });
    const quote =
      polarity.scopeTag === 'Excluded' ? trimPunctuation(segText) : trimPunctuation(m[0]);
    claims.push({
      cardId: def.cardId,
      key: def.key,
      text: def.label,
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote,
      reason: polarity.reason,
      resolvesKeys: ['goal', def.key],
    });
  }

  // 2. Page Count
  const pageMatch = PAGE_COUNT_PATTERN.exec(segText);
  if (pageMatch) {
    const polarity = classifyPolarity(segText, pageMatch.index);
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

  // 3. Named Pages
  for (const np of extractNamedPages(segText)) {
    const polarity = classifyPolarity(segText, np.index);
    claims.push({
      cardId: 'pages',
      key: np.key,
      text: np.label,
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote: polarity.scopeTag === 'Excluded' ? trimPunctuation(segText) : np.quote,
      reason: polarity.reason,
      resolvesKeys: ['pages'],
    });
  }

  // 4. Features & Exclusions / Deferrals
  for (const def of FEATURE_DEFS) {
    const m = def.pattern.exec(segText);
    if (!m) {
      continue;
    }
    const polarity = classifyPolarity(segText, m.index);
    const quote =
      polarity.scopeTag === 'Excluded' || polarity.scopeTag === 'Deferred'
        ? trimPunctuation(segText)
        : trimPunctuation(m[0]);
    claims.push({
      cardId: def.cardId,
      key: def.key,
      text: def.label,
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote,
      reason: polarity.reason,
      resolvesKeys: ['features', def.key],
    });
  }

  // 5. Content & Asset Ownership (plus separate uncertain asset check)
  const clientContentMatch = CLIENT_CONTENT_OWNER_PATTERN.exec(segText);
  const builderContentMatch = BUILDER_CONTENT_OWNER_PATTERN.exec(segText);
  if (clientContentMatch) {
    const polarity = classifyPolarity(segText, clientContentMatch.index);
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
    const polarity = classifyPolarity(segText, builderContentMatch.index);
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
    const polarity = classifyPolarity(segText, assetMatch.index);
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

  // 6. Dates & Deadlines (all branches check polarity)
  const explicitDateMatch = EXPLICIT_DATE_PATTERN.exec(segText);
  const relativeDateMatch = RELATIVE_DEADLINE_PATTERN.exec(segText);
  const weekdayMatch = WEEKDAY_ONLY_PATTERN.exec(segText);

  if (explicitDateMatch) {
    const polarity = classifyPolarity(segText, explicitDateMatch.index);
    const quote = trimPunctuation(
      polarity.scopeTag === 'Excluded'
        ? segText
        : relativeDateMatch
          ? segText
          : explicitDateMatch[0],
    );
    claims.push({
      cardId: 'deadline',
      key: 'deadline_date',
      text:
        options.mode === 'reply'
          ? `Target launch date: ${explicitDateMatch[0]}`
          : `Target date: ${explicitDateMatch[0]}`,
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote,
      reason: polarity.reason,
      resolvesKeys: ['deadline_date', 'deadline'],
      isExplicitDate: true,
    });
  } else if (relativeDateMatch) {
    const polarity = classifyPolarity(segText, relativeDateMatch.index);
    const relPhrase = trimPunctuation(relativeDateMatch[0]);
    if (polarity.status === 'Confirmed' && polarity.scopeTag === 'Included') {
      claims.push({
        cardId: 'deadline',
        key: 'deadline_cap',
        text:
          options.mode === 'reply'
            ? `Deadline update: ${relPhrase}`
            : `Deadline limit: ${relPhrase}`,
        status: 'Confirmed',
        scopeTag: 'Included',
        quote: relPhrase,
        reason: 'Firm timing cap stated, but calendar date unconfirmed',
        resolvesKeys: ['deadline'],
      });

      if (options.mode === 'initial' && !options.hasConfirmedExplicitDate) {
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
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: relPhrase,
        reason: polarity.reason,
        resolvesKeys: ['deadline'],
      });
    }
  } else if (weekdayMatch) {
    const polarity = classifyPolarity(segText, weekdayMatch.index);
    claims.push({
      cardId: 'deadline',
      key: 'deadline_date',
      text:
        polarity.scopeTag === 'Excluded'
          ? `Excluded day: ${weekdayMatch[0]}`
          : `Mentioned day: ${weekdayMatch[0]} (exact date unclear)`,
      status: polarity.scopeTag === 'Excluded' ? 'Confirmed' : 'Unclear',
      scopeTag: polarity.scopeTag === 'Excluded' ? 'Excluded' : undefined,
      quote: polarity.scopeTag === 'Excluded' ? trimPunctuation(segText) : weekdayMatch[0],
      reason: polarity.reason ?? 'Weekday mentioned without exact date',
      resolvesKeys: ['deadline_date'],
    });
  }

  // 7. Definition of Done & Budget
  const doneMatch = DONE_CRITERIA_PATTERN.exec(segText);
  if (doneMatch) {
    const polarity = classifyPolarity(segText, doneMatch.index);
    claims.push({
      cardId: 'done',
      key: 'done',
      text: `Handoff / done condition: ${trimPunctuation(segText)}`,
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote: trimPunctuation(segText),
      reason: polarity.reason,
      resolvesKeys: ['done'],
    });
  }

  const budgetMatch = BUDGET_PATTERN.exec(segText);
  if (budgetMatch) {
    const polarity = classifyPolarity(segText, budgetMatch.index);
    claims.push({
      cardId: 'goal',
      key: 'budget',
      text: `Budget constraint: ${trimPunctuation(budgetMatch[0])}`,
      status: polarity.status,
      scopeTag: polarity.scopeTag,
      quote: trimPunctuation(budgetMatch[0]),
      reason: polarity.reason,
      resolvesKeys: ['budget'],
    });
  }

  // 8. Vague Terms (skip explicitly negated uses such as "isn't urgent" or "not fancy")
  for (const vague of VAGUE_TERMS) {
    const m = vague.pattern.exec(segText);
    if (!m) {
      continue;
    }
    const beforeVague = segText.slice(Math.max(0, m.index - 32), m.index);
    if (
      /\b(?:not|no|never|isn't|aren't|is\s+not|are\s+not|doesn't\s+need\s+to\s+be|don't\s+need(?:\s+(?:it|anything))?\s+to\s+be|nothing)\s*$/i.test(
        beforeVague,
      )
    ) {
      continue;
    }
    claims.push({
      cardId: vague.cardId,
      key: `vague:${vague.term.toLowerCase()}`,
      text: `Vague term: "${m[0]}"`,
      status: 'Unclear',
      quote: m[0],
      reason: vague.questionPrompt,
      resolvesKeys: [],
    });
  }

  return claims;
}
