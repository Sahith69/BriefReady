import {
  CARD_TITLES,
  areConflictingRequirements,
  normalizeDateTextForCompare,
  recomputeAnalysis,
} from './blockers.ts';
import { extractClaimsFromSegment } from './extract.ts';
import type { ExtractedClaim } from './extract.ts';
import { inspectHinglishClause } from './hinglish.ts';
import { createSourceIndex, resolveQuoteSpan } from './quotes.ts';
import type { SourceIndex } from './quotes.ts';
import {
  BUILDER_CONTENT_OWNER_PATTERN,
  CLIENT_CONTENT_OWNER_PATTERN,
  PASSIVE_MISSING_OWNER_PATTERN,
  isGreetingOrFiller,
  isSectionHeading,
  segmentMessage,
} from './rules.ts';
import { splitMessyChatSegments } from './splitter.ts';
import type { SplitSegment } from './splitter.ts';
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
  segmentIndex: number;
}

const MAX_INPUT_CHARS = 100_000;

export interface AnalyzeBriefOptions {
  referenceDate?: Date;
  customVagueWords?: string[];
}

/**
 * Extracts and verifies all requirements, ambiguities, exclusions, and missing
 * decisions from one raw client project request without inventing assumptions.
 */
export function analyzeBriefRequest(
  rawInput: string,
  options?: AnalyzeBriefOptions,
): BriefAnalysis {
  const rawText =
    rawInput.length > MAX_INPUT_CHARS
      ? rawInput.slice(0, MAX_INPUT_CHARS)
      : rawInput;
  const sourceMessageId = 'original';
  const messages: ClientMessage[] = [
    {
      id: sourceMessageId,
      label: 'Original Request',
      text: rawText,
    },
  ];

  const sourceIndex = createSourceIndex(rawText, sourceMessageId);
  const segments = splitMessyChatSegments(segmentMessage(sourceIndex.normalized));

  // Conversation-level Hinglish prior: when majority (>= 2 and > 50%) of non-noise
  // requirement segments are Hinglish, lower threshold on remaining clauses.
  let reqSegmentCount = 0;
  let strictHinglishCount = 0;
  for (const seg of segments) {
    if (seg.isChatNoise || isGreetingOrFiller(seg.text)) {
      continue;
    }
    reqSegmentCount += 1;
    if (inspectHinglishClause(seg.text).hinglish) {
      strictHinglishCount += 1;
    }
  }
  const conversationHinglishPrior =
    strictHinglishCount >= 2 && strictHinglishCount * 2 > reqSegmentCount;

  const coverage: SentenceCoverage[] = [];
  const extractedSegments: Array<{
    segIdx: number;
    seg: SplitSegment;
    rawSegSpan: { start: number; end: number };
    claims: ExtractedClaim[];
    inPagesSection: boolean;
  }> = [];

  let inPagesSection = false;
  segments.forEach((seg, segIdx) => {
    const rawSegSpan = sourceIndex.mapNormRangeToRaw(seg.start, seg.end);
    const rawSegText = rawText.slice(rawSegSpan.start, rawSegSpan.end);

    const segFlags = inspectHinglishClause(rawSegText, {
      relaxed: conversationHinglishPrior,
    });

    if (seg.isChatNoise) {
      coverage.push({
        id: `seg-${segIdx}`,
        text: rawSegText,
        start: rawSegSpan.start,
        end: rawSegSpan.end,
        isBullet: seg.isBullet,
        flags: { hinglish: false, hinglishScore: 0, hinglishMarkers: [] },
        status: 'No requirement found',
        linkedItemIds: [],
        note: 'Chat metadata',
      });
      return;
    }

    const isHeadingLine =
      !seg.isBullet &&
      !seg.isSplitClause &&
      seg.text.length <= 80 &&
      (isSectionHeading(seg.text) ||
        /^#{1,6}\s/.test(seg.text) ||
        /:\s*$/.test(seg.text) ||
        (seg.text.length <= 45 && !/[.!?]$/.test(seg.text) && /\bpages?\b/i.test(seg.text)));
    if (isHeadingLine) {
      inPagesSection = /\bpages?\b/i.test(seg.text);
    } else if (!seg.isBullet) {
      inPagesSection = false;
    }

    if (isGreetingOrFiller(seg.text)) {
      coverage.push({
        id: `seg-${segIdx}`,
        text: rawSegText,
        start: rawSegSpan.start,
        end: rawSegSpan.end,
        isBullet: seg.isBullet,
        ...(seg.isSplitClause ? { isSplitClause: true } : {}),
        flags: segFlags,
        status: 'No requirement found',
        linkedItemIds: [],
        note: isSectionHeading(seg.text) ? 'Section heading' : 'Greeting or closing',
      });
      return;
    }

    const segInPagesSection = seg.isBullet && inPagesSection;
    const claims: ExtractedClaim[] = seg.uncertainSplit
      ? [
          {
            cardId: 'features',
            key: `uncertain_split:${segIdx}`,
            text: `Unclear scope split: "${seg.text}"`,
            status: 'Unclear',
            quote: rawSegText,
            reason:
              'Ambiguous negation scope — confirm whether exclusion applies to all items or only the first',
            resolvesKeys: [],
          },
        ]
      : extractClaimsFromSegment(seg.text, {
          mode: 'initial',
          hasConfirmedExplicitDate: false,
          referenceDate: options?.referenceDate,
          inPagesSection: segInPagesSection,
          customVagueWords: options?.customVagueWords,
          hinglishContext: segFlags.hinglish || conversationHinglishPrior,
        });

    const missingOwnerNote =
      PASSIVE_MISSING_OWNER_PATTERN.test(seg.text) &&
      !CLIENT_CONTENT_OWNER_PATTERN.test(seg.text) &&
      !BUILDER_CONTENT_OWNER_PATTERN.test(seg.text)
        ? 'no owner stated'
        : undefined;

    extractedSegments.push({ segIdx, seg, rawSegSpan, claims, inPagesSection: segInPagesSection });
    coverage.push({
      id: `seg-${segIdx}`,
      text: rawSegText,
      start: rawSegSpan.start,
      end: rawSegSpan.end,
      isBullet: seg.isBullet,
      ...(seg.isSplitClause ? { isSplitClause: true } : {}),
      ...(seg.uncertainSplit ? { uncertainSplit: true } : {}),
      flags: segFlags,
      status: 'Unmapped: Review',
      linkedItemIds: [],
      ...(missingOwnerNote ? { note: missingOwnerNote } : {}),
    });
  });

  // Treat an explicit date as confirmed only when non-conflicting explicit dates are Included.
  const confirmedExplicitDateQuotes = new Set<string>();
  for (const entry of extractedSegments) {
    for (const c of entry.claims) {
      if (
        c.key === 'deadline_date' &&
        c.isExplicitDate &&
        c.status === 'Confirmed' &&
        c.scopeTag !== 'Excluded' &&
        c.scopeTag !== 'Deferred'
      ) {
        confirmedExplicitDateQuotes.add(c.quote.trim().toLowerCase());
      }
    }
  }
  const hasConfirmedExplicitDate = confirmedExplicitDateQuotes.size === 1;

  const candidates: CandidatePoint[] = [];
  let hasPriorNonExcludedGoal = false;
  let hasPriorConfirmedWebsite = false;

  const EXPLICIT_REPAIR_SEGMENT_RE =
    /^\s*(?:actually\s*,?\s*)?(?:no\s*,?\s*wait|wait\s*,?\s*no|i\s+mean|actually\s*,?\s*sorry|sorry\s*,?\s*(?:keep|include|add))\b/i;

  for (const entry of extractedSegments) {
    const finalClaims =
      hasConfirmedExplicitDate && !entry.seg.uncertainSplit
        ? entry.claims.filter(
            (c) => c.reason !== 'Relative weekday/window without calendar date',
          )
        : entry.claims;

    const segHasExplicitRepair = EXPLICIT_REPAIR_SEGMENT_RE.test(entry.seg.text);
    const hasOtherClaimsInSegment = finalClaims.some((c) => c.cardId !== 'goal');
    const startsWithAnaphoricSite = /^\s*(?:the|this|our)\s+(?:web\s*site|site)\b/i.test(
      entry.seg.text,
    );

    let addedWebsiteInSeg = false;
    let addedGoalInSeg = false;

    for (const claim of finalClaims) {
      const isIncludedWebsiteFollowup =
        claim.cardId === 'goal' &&
        claim.key === 'site_website' &&
        claim.status === 'Confirmed' &&
        claim.scopeTag === 'Included' &&
        (hasPriorConfirmedWebsite ||
          (hasPriorNonExcludedGoal &&
            (hasOtherClaimsInSegment || startsWithAnaphoricSite)));
      if (isIncludedWebsiteFollowup) {
        continue;
      }

      if (claim.cardId === 'goal' && claim.scopeTag !== 'Excluded') {
        addedGoalInSeg = true;
        if (claim.key === 'site_website' && claim.status === 'Confirmed') {
          addedWebsiteInSeg = true;
        }
      }

      if (segHasExplicitRepair && claim.key) {
        // Explicit repair ("No wait keep X") supersedes earlier conflicting/retracted claims on the same key
        // without deleting other claims extracted from the same repair segment.
        for (let ci = candidates.length - 1; ci >= 0; ci -= 1) {
          if (candidates[ci].key === claim.key && candidates[ci].segmentIndex !== entry.segIdx) {
            candidates.splice(ci, 1);
          }
        }
      }

      candidates.push({
        cardId: claim.cardId,
        text: claim.text,
        status: claim.status,
        scopeTag: claim.scopeTag,
        quote: claim.quote,
        key: claim.key,
        reason: claim.reason,
        segmentText: entry.seg.text,
        segmentRawSpan: entry.rawSegSpan,
        segmentIndex: entry.segIdx,
      });
    }

    if (addedGoalInSeg) {
      hasPriorNonExcludedGoal = true;
    }
    if (addedWebsiteInSeg) {
      hasPriorConfirmedWebsite = true;
    }
  }

  // Verify every quote against rawText via precomputed SourceIndex and link spans back to coverage.
  const verifiedItems: BriefItem[] = [];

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
    const hasConflictingKeyPolarity = candidates.some(
      (other) =>
        other.key === cand.key &&
        (other.status !== cand.status || other.scopeTag !== cand.scopeTag),
    );
    const canAutoResolveRepeatedIncluded =
      (res.ambiguousMatches?.length ?? 0) > 1 &&
      cand.cardId !== 'deadline' &&
      !cand.key?.startsWith('vague:') &&
      cand.status === 'Confirmed' &&
      cand.scopeTag === 'Included' &&
      !hasConflictingKeyPolarity;
    const isAmbiguous = (res.ambiguousMatches?.length ?? 0) > 1 && !canAutoResolveRepeatedIncluded;
    const effectiveSpan = canAutoResolveRepeatedIncluded
      ? (res.span ?? res.ambiguousMatches?.[0])
      : res.span;
    const effectiveAmbiguous = canAutoResolveRepeatedIncluded ? undefined : res.ambiguousMatches;
    const exactQuote = effectiveSpan
      ? rawText.slice(effectiveSpan.start, effectiveSpan.end)
      : cand.quote;

    const item: BriefItem = {
      id,
      cardId: cand.cardId,
      text: cand.text,
      status: isAmbiguous ? 'Unclear' : cand.status,
      scopeTag: isAmbiguous ? undefined : cand.scopeTag,
      provenance: 'client',
      quote: exactQuote,
      span: effectiveSpan,
      ambiguousMatches: effectiveAmbiguous,
      reason: isAmbiguous
        ? `Repeated phrase "${cand.quote}" (${res.ambiguousMatches?.length} matches) — pick which one`
        : cand.reason,
      key: cand.key,
      sourceMessageId,
    };

    verifiedItems.push(item);

    const cov = coverage[cand.segmentIndex];
    if (cov) {
      cov.linkedItemIds.push(id);
    }
  });

  // Deduplicate and merge repeated Unclear/deadline quotes across segments so repeated
  // occurrences stay Unclear with ambiguousMatches until the user picks one.
  const dedupedItems = mergeRepeatedQuotes(verifiedItems, sourceIndex, coverage);

  // Flag self-contradictory statements inside the initial message as Unclear instead of Settled.
  const hasIncludedPaymentOrStore = dedupedItems.some(
    (i) =>
      (i.key === 'payments' || i.key === 'site_ecommerce') &&
      i.status === 'Confirmed' &&
      i.scopeTag === 'Included',
  );
  const filteredDeduped = hasIncludedPaymentOrStore
    ? dedupedItems.filter((i) => !(i.key === 'selling_intent' && i.status === 'Unclear'))
    : dedupedItems;
  const reconciledItems = reconcileInitialContradictions(filteredDeduped);

  // Drop deadline_date / deadline_cap on pure availability or scheduling inquiries with no concrete project scope.
  const AVAILABILITY_INQUIRY_RE =
    /\b(?:are|would)\s+you\s+(?:free|available|booked|open)\b|\b(?:checking|asking\s+about)\s+(?:your\s+)?(?:availability|schedule|bandwidth)\b/i;
  const CONDITIONAL_PROJECT_RE =
    /\b(?:whether|if|in\s+case)\s+(?:we|our\s+team|my\s+team)\b[^.!?\n]{0,40}\b(?:even\s+)?(?:doing|moving\s+forward|proceeding|starting)\b/i;
  const BUILD_INTENT_RE =
    /\b(?:build|redesign|rebuild|create|launch|develop|make)\s+(?:a|an|our|my|the)\b/i;
  const hasConcreteScopeItem = reconciledItems.some(
    (i) => i.cardId !== 'deadline' && i.status !== 'Missing',
  );
  const shouldDropDeadlines =
    !hasConcreteScopeItem &&
    AVAILABILITY_INQUIRY_RE.test(rawText) &&
    (CONDITIONAL_PROJECT_RE.test(rawText) || !BUILD_INTENT_RE.test(rawText));
  const droppedIds = new Set<string>();
  const finalItems = shouldDropDeadlines
    ? reconciledItems.filter((i) => {
        if (i.key === 'deadline_date' || i.key === 'deadline_cap') {
          droppedIds.add(i.id);
          return false;
        }
        return true;
      })
    : reconciledItems;
  if (droppedIds.size > 0) {
    for (const cov of coverage) {
      cov.linkedItemIds = cov.linkedItemIds.filter((id) => !droppedIds.has(id));
    }
  }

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
    items: finalItems,
    coverage,
    checklist: [],
    questions: [],
    conflicts: [],
  });
}

export function mergeRepeatedQuotes(
  items: BriefItem[],
  sourceIndex: SourceIndex,
  coverage?: SentenceCoverage[],
): BriefItem[] {
  const deduped: BriefItem[] = [];
  const seen = new Map<string, string>();
  const idRemap = new Map<string, string>();

  for (const item of items) {
    const isPageDedup =
      Boolean(item.key?.startsWith('page:')) && item.status === 'Confirmed';
    const spanKey = isPageDedup
      ? 'page'
      : item.span
        ? `${item.span.start}-${item.span.end}`
        : 'amb';
    const sig = `${item.cardId}|${item.key ?? item.text}|${spanKey}|${item.status}|${item.scopeTag ?? ''}`;
    const existingId = seen.get(sig);
    if (existingId) {
      idRemap.set(item.id, existingId);
      continue;
    }
    seen.set(sig, item.id);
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

  if (idRemap.size > 0 && coverage) {
    const resolveRemap = (id: string): string => {
      let current = id;
      const visited = new Set<string>();
      while (idRemap.has(current) && !visited.has(current)) {
        visited.add(current);
        current = idRemap.get(current)!;
      }
      return current;
    };

    for (const seg of coverage) {
      seg.linkedItemIds = Array.from(
        new Set(seg.linkedItemIds.map(resolveRemap)),
      );
    }
  }

  return deduped
    .filter((i) => !dropIds.has(i.id))
    .map((i) => replacements.get(i.id) ?? i);
}

function hasGroupConflict(key: string, group: BriefItem[]): boolean {
  if (key === 'deadline_date') {
    const tagsByDate = new Map<string, Set<ScopeTag>>();
    const nonExcludedDates = new Set<string>();
    for (const item of group) {
      const tag = item.scopeTag ?? 'Included';
      const normDate = normalizeDateTextForCompare(item.text);
      let tags = tagsByDate.get(normDate);
      if (!tags) {
        tags = new Set<ScopeTag>();
        tagsByDate.set(normDate, tags);
      }
      tags.add(tag);
      if (tag !== 'Excluded') {
        nonExcludedDates.add(normDate);
      }
      if (nonExcludedDates.size > 1 || tags.size > 1) {
        return true;
      }
    }
    return false;
  }

  if (key === 'page_count' || key === 'content_owner') {
    const firstTag = group[0].scopeTag ?? 'Included';
    const firstText = group[0].text.toLowerCase();
    for (let i = 1; i < group.length; i += 1) {
      if (
        (group[i].scopeTag ?? 'Included') !== firstTag ||
        group[i].text.toLowerCase() !== firstText
      ) {
        return true;
      }
    }
    return false;
  }

  const distinctTags = new Set<ScopeTag>();
  const reps: BriefItem[] = [];
  const seenRep = new Set<string>();
  for (const item of group) {
    const tag = item.scopeTag ?? 'Included';
    distinctTags.add(tag);
    const sig = `${tag}\0${(item.quote ?? '').trim().toLowerCase()}`;
    if (!seenRep.has(sig)) {
      seenRep.add(sig);
      reps.push(item);
    }
  }
  if (distinctTags.size <= 1) {
    return false;
  }
  for (let i = 0; i < reps.length; i += 1) {
    for (let j = i + 1; j < reps.length; j += 1) {
      if (areConflictingRequirements(reps[i], reps[j])) {
        return true;
      }
    }
  }
  return false;
}

function reconcileInitialContradictions(items: BriefItem[]): BriefItem[] {
  const confirmedByKey = new Map<string, BriefItem[]>();
  for (const item of items) {
    if (item.status !== 'Confirmed' || !item.key) {
      continue;
    }
    const list = confirmedByKey.get(item.key) ?? [];
    list.push(item);
    confirmedByKey.set(item.key, list);
  }

  const conflictingIds = new Set<string>();
  const conflictingDatesByGroup = new Map<string, string>();
  for (const [key, group] of confirmedByKey.entries()) {
    if (group.length <= 1) {
      continue;
    }
    if (hasGroupConflict(key, group)) {
      const isNonExcludedDateConflict =
        group[0].key === 'deadline_date' &&
        group.every((item) => item.scopeTag !== 'Excluded');
      const distinctDates = Array.from(
        new Set(group.map((item) => item.quote ?? item.text)),
      );
      const maxDates = 5;
      const shownDates = distinctDates.slice(0, maxDates);
      const dateSummary =
        distinctDates.length > maxDates
          ? `${shownDates.join(' vs. ')} (+${distinctDates.length - maxDates} more)`
          : shownDates.join(' vs. ');
      const conflictNote =
        isNonExcludedDateConflict && distinctDates.length >= 2
          ? `Two different dates stated (${dateSummary}) — confirm which launch date applies`
          : undefined;
      for (const item of group) {
        conflictingIds.add(item.id);
        if (conflictNote) {
          conflictingDatesByGroup.set(item.id, conflictNote);
        }
      }
    }
  }

  if (conflictingIds.size === 0) {
    return items;
  }

  return items.map((item) =>
    conflictingIds.has(item.id)
      ? {
          ...item,
          status: 'Unclear',
          scopeTag: undefined,
          reason:
            conflictingDatesByGroup.get(item.id) ??
            `Conflicting statements in initial request ("${item.quote ?? item.text}") — confirm which applies`,
        }
      : item,
  );
}
