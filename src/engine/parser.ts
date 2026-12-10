import {
  CARD_TITLES,
  recomputeAnalysis,
} from './blockers.ts';
import { createSourceIndex, resolveQuoteSpan } from './quotes.ts';
import type { SourceIndex } from './quotes.ts';
import {
  BUILDER_CONTENT_OWNER_PATTERN,
  BUDGET_PATTERN,
  CLIENT_CONTENT_OWNER_PATTERN,
  DONE_CRITERIA_PATTERN,
  EXPLICIT_DATE_PATTERN,
  FEATURE_DEFS,
  PAGE_COUNT_PATTERN,
  PASSIVE_MISSING_OWNER_PATTERN,
  RELATIVE_DEADLINE_PATTERN,
  SITE_GOAL_DEFS,
  UNCLEAR_ASSET_PATTERN,
  VAGUE_TERMS,
  WEEKDAY_ONLY_PATTERN,
  classifyPolarity,
  extractNamedPages,
  isGreetingOrFiller,
  segmentMessage,
} from './rules.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  ClientMessage,
  PointStatus,
  ScopeCard,
  ScopeTag,
  SentenceCoverage,
} from './types.ts';

interface CandidatePoint {
  cardId: CardId;
  text: string;
  status: PointStatus;
  scopeTag?: ScopeTag;
  quote: string;
  key?: string;
  reason?: string;
  segmentText: string;
  segmentRawSpan: { start: number; end: number };
}

/**
 * Normalizes a matched quote snippet to a clean phrase inside `rawText` so
 * highlighting shows meaningful context (e.g. "No later than Friday" or
 * "don't need a blog") without leading/trailing punctuation.
 */
function trimPunctuation(text: string): string {
  return text.replace(/^[\s.,;:!?-]+|[\s.,;:!?-]+$/g, '');
}

/**
 * Extracts and verifies all requirements, ambiguities, exclusions, and missing
 * decisions from one raw client project request without inventing assumptions.
 */
export function analyzeBriefRequest(rawText: string): BriefAnalysis {
  const sourceMessageId = 'original';
  const messages: ClientMessage[] = [
    {
      id: sourceMessageId,
      label: 'Original Request',
      text: rawText,
    },
  ];

  const sourceIndex = createSourceIndex(rawText, sourceMessageId);
  const segments = segmentMessage(sourceIndex.normalized);
  const candidates: CandidatePoint[] = [];
  const coverage: SentenceCoverage[] = [];
  const segmentItemsMap = new Map<number, CandidatePoint[]>();

  const hasAnyExplicitDateInMessage = EXPLICIT_DATE_PATTERN.test(sourceIndex.normalized);

  segments.forEach((seg, segIdx) => {
    const rawSegSpan = sourceIndex.mapNormRangeToRaw(seg.start, seg.end);
    const rawSegText = rawText.slice(rawSegSpan.start, rawSegSpan.end);
    const segCandidates: CandidatePoint[] = [];
    segmentItemsMap.set(segIdx, segCandidates);

    if (isGreetingOrFiller(seg.text)) {
      coverage.push({
        id: `seg-${segIdx}`,
        text: rawSegText,
        start: rawSegSpan.start,
        end: rawSegSpan.end,
        isBullet: seg.isBullet,
        status: 'No requirement found',
        linkedItemIds: [],
        note: 'Greeting or closing',
      });
      return;
    }

    // Passive asset statements ("Photos will be uploaded.") stay flagged for owner review.
    if (
      PASSIVE_MISSING_OWNER_PATTERN.test(seg.text) &&
      !CLIENT_CONTENT_OWNER_PATTERN.test(seg.text) &&
      !BUILDER_CONTENT_OWNER_PATTERN.test(seg.text)
    ) {
      coverage.push({
        id: `seg-${segIdx}`,
        text: rawSegText,
        start: rawSegSpan.start,
        end: rawSegSpan.end,
        isBullet: seg.isBullet,
        status: 'Unmapped: Review',
        linkedItemIds: [],
        note: 'no owner stated',
      });
      return;
    }

    // 1. Site Goal / Type (avoid overlapping spans within the same phrase like "online store website",
    // while capturing distinct negated vs. positive goals in separate clauses like "website, not an online store").
    const claimedGoalSpans: Array<{ start: number; end: number }> = [];
    let hasIncludedGoal = false;
    for (const def of SITE_GOAL_DEFS) {
      const m = def.pattern.exec(seg.text);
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
      const polarity = classifyPolarity(seg.text, mStart);
      const isIncluded = polarity.status === 'Confirmed' && polarity.scopeTag === 'Included';
      if (hasIncludedGoal && isIncluded) {
        continue;
      }
      if (isIncluded) {
        hasIncludedGoal = true;
      }
      claimedGoalSpans.push({ start: mStart, end: mEnd });
      const quoteText =
        polarity.scopeTag === 'Excluded' ? trimPunctuation(seg.text) : m[0];
      segCandidates.push({
        cardId: def.cardId,
        text: def.label,
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: quoteText,
        key: def.key,
        reason: polarity.reason,
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    }

    // 2. Page Count (guarded against "phase 2", "24/7", etc.)
    const pageMatch = PAGE_COUNT_PATTERN.exec(seg.text);
    if (pageMatch) {
      const polarity = classifyPolarity(seg.text, pageMatch.index);
      segCandidates.push({
        cardId: 'pages',
        text: `Page count: ${pageMatch[0]}`,
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: trimPunctuation(pageMatch[0]),
        key: 'page_count',
        reason: polarity.reason,
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    }

    // 3. Named Pages (e.g. Home, About, Services, Pricing, Contact)
    for (const np of extractNamedPages(seg.text)) {
      const polarity = classifyPolarity(seg.text, np.index);
      segCandidates.push({
        cardId: 'pages',
        text: np.label,
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: polarity.scopeTag === 'Excluded' ? trimPunctuation(seg.text) : np.quote,
        key: np.key,
        reason: polarity.reason,
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    }

    // 4. Features & Exclusions / Deferrals
    for (const def of FEATURE_DEFS) {
      const m = def.pattern.exec(seg.text);
      if (!m) {
        continue;
      }
      const polarity = classifyPolarity(seg.text, m.index);
      const quoteText =
        polarity.scopeTag === 'Excluded' || polarity.scopeTag === 'Deferred'
          ? trimPunctuation(seg.text)
          : trimPunctuation(m[0]);
      segCandidates.push({
        cardId: def.cardId,
        text: def.label,
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: quoteText,
        key: def.key,
        reason: polarity.reason,
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    }

    // 5. Content & Asset Owner
    const clientContentMatch = CLIENT_CONTENT_OWNER_PATTERN.exec(seg.text);
    const builderContentMatch = BUILDER_CONTENT_OWNER_PATTERN.exec(seg.text);
    if (clientContentMatch) {
      const polarity = classifyPolarity(seg.text, clientContentMatch.index);
      segCandidates.push({
        cardId: 'content',
        text: 'Client provides copy/content or assets',
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: trimPunctuation(clientContentMatch[0]),
        key: 'content_owner',
        reason: polarity.reason,
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    } else if (builderContentMatch) {
      const polarity = classifyPolarity(seg.text, builderContentMatch.index);
      segCandidates.push({
        cardId: 'content',
        text: 'Builder writes or sources content',
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: trimPunctuation(builderContentMatch[0]),
        key: 'content_owner',
        reason: polarity.reason,
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    } else {
      const assetMatch = UNCLEAR_ASSET_PATTERN.exec(seg.text);
      if (assetMatch && !/\blogos?\b/i.test(assetMatch[0])) {
        const polarity = classifyPolarity(seg.text, assetMatch.index);
        if (polarity.status === 'Unclear') {
          segCandidates.push({
            cardId: 'content',
            text: `Asset status unclear: ${trimPunctuation(seg.text)}`,
            status: 'Unclear',
            quote: trimPunctuation(seg.text),
            key: 'unclear_asset',
            reason: polarity.reason ?? 'Asset details uncertain',
            segmentText: seg.text,
            segmentRawSpan: rawSegSpan,
          });
        }
      }
    }

    // 6. Dates & Deadlines (guarded against "phase 2" and "24/7")
    const explicitDateMatch = EXPLICIT_DATE_PATTERN.exec(seg.text);
    const relativeDateMatch = RELATIVE_DEADLINE_PATTERN.exec(seg.text);
    const weekdayMatch = WEEKDAY_ONLY_PATTERN.exec(seg.text);

    if (explicitDateMatch) {
      const polarity = classifyPolarity(seg.text, explicitDateMatch.index);
      const quotePhrase = trimPunctuation(
        relativeDateMatch ? seg.text : explicitDateMatch[0],
      );
      segCandidates.push({
        cardId: 'deadline',
        text: `Target date: ${explicitDateMatch[0]}`,
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: quotePhrase,
        key: 'deadline_date',
        reason: polarity.reason,
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    } else if (relativeDateMatch) {
      const polarity = classifyPolarity(seg.text, relativeDateMatch.index);
      const relPhrase = trimPunctuation(relativeDateMatch[0]);
      if (polarity.status === 'Confirmed' && polarity.scopeTag === 'Included') {
        segCandidates.push({
          cardId: 'deadline',
          text: `Deadline limit: ${relPhrase}`,
          status: 'Confirmed',
          scopeTag: 'Included',
          quote: relPhrase,
          key: 'deadline_cap',
          reason: 'Firm timing cap stated, but calendar date unconfirmed',
          segmentText: seg.text,
          segmentRawSpan: rawSegSpan,
        });
      } else {
        segCandidates.push({
          cardId: 'deadline',
          text: `Timeline mention: ${relPhrase}`,
          status: polarity.status,
          scopeTag: polarity.scopeTag,
          quote: relPhrase,
          key: 'deadline_cap',
          reason: polarity.reason,
          segmentText: seg.text,
          segmentRawSpan: rawSegSpan,
        });
      }

      if (!hasAnyExplicitDateInMessage) {
        const dateTargetQuote = weekdayMatch ? weekdayMatch[0] : relPhrase;
        segCandidates.push({
          cardId: 'deadline',
          text: `Exact calendar date for "${dateTargetQuote}"`,
          status: 'Unclear',
          quote: dateTargetQuote,
          key: 'deadline_date',
          reason: 'Relative weekday/window without calendar date',
          segmentText: seg.text,
          segmentRawSpan: rawSegSpan,
        });
      }
    } else if (weekdayMatch) {
      segCandidates.push({
        cardId: 'deadline',
        text: `Mentioned day: ${weekdayMatch[0]} (exact date unclear)`,
        status: 'Unclear',
        quote: weekdayMatch[0],
        key: 'deadline_date',
        reason: 'Weekday mentioned without exact date',
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    }

    // 7. Definition of Done & Budget Constraints
    const doneMatch = DONE_CRITERIA_PATTERN.exec(seg.text);
    if (doneMatch) {
      const polarity = classifyPolarity(seg.text, doneMatch.index);
      segCandidates.push({
        cardId: 'done',
        text: `Handoff / done condition: ${trimPunctuation(seg.text)}`,
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: trimPunctuation(seg.text),
        key: 'done',
        reason: polarity.reason,
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    }

    const budgetMatch = BUDGET_PATTERN.exec(seg.text);
    if (budgetMatch) {
      const polarity = classifyPolarity(seg.text, budgetMatch.index);
      segCandidates.push({
        cardId: 'goal',
        text: `Budget constraint: ${trimPunctuation(budgetMatch[0])}`,
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: trimPunctuation(budgetMatch[0]),
        key: 'budget',
        reason: polarity.reason,
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    }

    // 8. Vague Terms
    for (const vague of VAGUE_TERMS) {
      const m = vague.pattern.exec(seg.text);
      if (!m) {
        continue;
      }
      segCandidates.push({
        cardId: vague.cardId,
        text: `Vague term: "${m[0]}"`,
        status: 'Unclear',
        quote: m[0],
        key: `vague:${vague.term.toLowerCase()}`,
        reason: vague.questionPrompt,
        segmentText: seg.text,
        segmentRawSpan: rawSegSpan,
      });
    }

    candidates.push(...segCandidates);
    coverage.push({
      id: `seg-${segIdx}`,
      text: rawSegText,
      start: rawSegSpan.start,
      end: rawSegSpan.end,
      isBullet: seg.isBullet,
      status: 'Unmapped: Review',
      linkedItemIds: [],
    });
  });

  // Verify every quote against rawText via precomputed SourceIndex and link spans back to coverage.
  const verifiedItems: BriefItem[] = [];
  const segIdByCandidate = new Map<CandidatePoint, number>();
  segments.forEach((_, idx) => {
    for (const c of segmentItemsMap.get(idx) ?? []) {
      segIdByCandidate.set(c, idx);
    }
  });

  candidates.forEach((cand, idx) => {
    const res = resolveQuoteSpan(
      sourceIndex,
      cand.quote,
      sourceMessageId,
      cand.segmentText,
      cand.segmentRawSpan,
    );
    if (!res.matched) {
      return;
    }

    const id = `item-${idx + 1}`;
    const isAmbiguous = (res.ambiguousMatches?.length ?? 0) > 1;
    const exactQuote = res.span
      ? rawText.slice(res.span.start, res.span.end)
      : cand.quote;

    const item: BriefItem = {
      id,
      cardId: cand.cardId,
      text: cand.text,
      status: isAmbiguous ? 'Unclear' : cand.status,
      scopeTag: isAmbiguous ? undefined : cand.scopeTag,
      provenance: 'client',
      quote: exactQuote,
      span: res.span,
      ambiguousMatches: res.ambiguousMatches,
      reason: isAmbiguous
        ? `Repeated phrase "${cand.quote}" (${res.ambiguousMatches?.length} matches) — pick which one`
        : cand.reason,
      key: cand.key,
      sourceMessageId,
    };

    verifiedItems.push(item);

    const segIdx = segIdByCandidate.get(cand);
    if (segIdx !== undefined && coverage[segIdx]) {
      coverage[segIdx].linkedItemIds.push(id);
    }
  });

  // Deduplicate and merge repeated Unclear/deadline quotes across segments so repeated
  // occurrences stay Unclear with ambiguousMatches until the user picks one.
  const dedupedItems = mergeRepeatedQuotes(verifiedItems, sourceIndex, coverage);

  // Add explicit Missing entries for critical unresolved decisions.
  const withMissing = appendMissingDecisions(dedupedItems);

  const emptyCards = {} as Record<CardId, ScopeCard>;
  for (const cardId of Object.keys(CARD_TITLES) as CardId[]) {
    emptyCards[cardId] = {
      id: cardId,
      title: CARD_TITLES[cardId],
      readiness: 'Empty',
      blockedBy: [],
      blockerReasons: [],
      items: [],
    };
  }

  return recomputeAnalysis({
    messages,
    cards: emptyCards,
    items: withMissing,
    coverage,
    checklist: [],
    questions: [],
    conflicts: [],
  });
}

function mergeRepeatedQuotes(
  items: BriefItem[],
  sourceIndex: SourceIndex,
  coverage: SentenceCoverage[],
): BriefItem[] {
  const deduped: BriefItem[] = [];
  const seen = new Set<string>();
  const idRemap = new Map<string, string>();

  for (const item of items) {
    const spanKey = item.span ? `${item.span.start}-${item.span.end}` : 'amb';
    const sig = `${item.cardId}|${item.key ?? item.text}|${spanKey}|${item.status}|${item.scopeTag ?? ''}`;
    if (seen.has(sig)) {
      continue;
    }
    seen.add(sig);
    deduped.push(item);
  }

  // Group repeated occurrences of ambiguous/vague/deadline phrases across sentences
  // (e.g., "Make it simple. The checkout should be simple too.") into one Unclear item.
  const byKeyAndQuote = new Map<string, BriefItem[]>();
  for (const item of deduped) {
    const isRepeatableAmbiguous =
      Boolean(item.key?.startsWith('vague:')) ||
      item.key === 'deadline_date' ||
      item.key === 'deadline_cap';
    if (!isRepeatableAmbiguous || !item.quote) {
      continue;
    }
    const groupKey = `${item.cardId}|${item.key}|${item.quote.toLowerCase()}`;
    const list = byKeyAndQuote.get(groupKey) ?? [];
    list.push(item);
    byKeyAndQuote.set(groupKey, list);
  }

  const dropIds = new Set<string>();
  const replacements = new Map<string, BriefItem>();

  for (const group of byKeyAndQuote.values()) {
    if (group.length <= 1) {
      continue;
    }
    const first = group[0];
    const allMatches = sourceIndex.findAll(first.quote!);
    if (allMatches.length <= 1) {
      continue;
    }

    const merged: BriefItem = {
      ...first,
      status: 'Unclear',
      scopeTag: undefined,
      span: undefined,
      ambiguousMatches: allMatches,
      reason: `Repeated phrase "${first.quote}" (${allMatches.length} matches) — pick which one`,
    };
    replacements.set(first.id, merged);
    for (let i = 1; i < group.length; i += 1) {
      dropIds.add(group[i].id);
      idRemap.set(group[i].id, first.id);
    }
  }

  if (idRemap.size > 0) {
    for (const seg of coverage) {
      seg.linkedItemIds = Array.from(
        new Set(seg.linkedItemIds.map((id) => idRemap.get(id) ?? id)),
      );
    }
  }

  return deduped
    .filter((i) => !dropIds.has(i.id))
    .map((i) => replacements.get(i.id) ?? i);
}

function appendMissingDecisions(items: BriefItem[]): BriefItem[] {
  const next = [...items];

  const hasAny = (cardId: CardId): boolean =>
    next.some((i) => i.cardId === cardId);

  const hasConfirmedIncluded = (cardId: CardId): boolean =>
    next.some(
      (i) =>
        i.cardId === cardId &&
        i.status === 'Confirmed' &&
        i.scopeTag !== 'Excluded' &&
        i.scopeTag !== 'Deferred',
    );

  if (!hasAny('goal')) {
    next.push({
      id: 'missing-goal',
      cardId: 'goal',
      text: 'Website goal & target audience',
      status: 'Missing',
      provenance: 'client',
      key: 'goal',
      sourceMessageId: 'original',
    });
  }

  if (!hasConfirmedIncluded('pages')) {
    next.push({
      id: 'missing-pages',
      cardId: 'pages',
      text: 'Pages & page count',
      status: 'Missing',
      provenance: 'client',
      key: 'pages',
      sourceMessageId: 'original',
    });
  }

  if (!hasConfirmedIncluded('features')) {
    next.push({
      id: 'missing-features',
      cardId: 'features',
      text: 'Core features (what the site must do)',
      status: 'Missing',
      provenance: 'client',
      key: 'features',
      sourceMessageId: 'original',
    });
  }

  if (!hasConfirmedIncluded('content')) {
    next.push({
      id: 'missing-content',
      cardId: 'content',
      text: 'Content & asset owner (who provides text & photos)',
      status: 'Missing',
      provenance: 'client',
      key: 'content_owner',
      sourceMessageId: 'original',
    });
  }

  if (!hasAny('deadline')) {
    next.push({
      id: 'missing-deadline',
      cardId: 'deadline',
      text: 'Target launch date / timeline',
      status: 'Missing',
      provenance: 'client',
      key: 'deadline',
      sourceMessageId: 'original',
    });
  }

  if (!hasConfirmedIncluded('done')) {
    next.push({
      id: 'missing-done',
      cardId: 'done',
      text: 'What "finished" means (live URL, handoff, revisions)',
      status: 'Missing',
      provenance: 'client',
      key: 'done',
      sourceMessageId: 'original',
    });
  }

  return next;
}
