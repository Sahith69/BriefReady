import {
  CARD_TITLES,
  recomputeAnalysis,
} from './blockers.ts';
import { extractClaimsFromSegment } from './extract.ts';
import type { ExtractedClaim } from './extract.ts';
import { createSourceIndex, resolveQuoteSpan } from './quotes.ts';
import type { SourceIndex } from './quotes.ts';
import {
  BUILDER_CONTENT_OWNER_PATTERN,
  CLIENT_CONTENT_OWNER_PATTERN,
  PASSIVE_MISSING_OWNER_PATTERN,
  isGreetingOrFiller,
  segmentMessage,
} from './rules.ts';
import type { TextSegment } from './rules.ts';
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
  const coverage: SentenceCoverage[] = [];
  const extractedSegments: Array<{
    segIdx: number;
    seg: TextSegment;
    rawSegSpan: { start: number; end: number };
    claims: ExtractedClaim[];
  }> = [];

  segments.forEach((seg, segIdx) => {
    const rawSegSpan = sourceIndex.mapNormRangeToRaw(seg.start, seg.end);
    const rawSegText = rawText.slice(rawSegSpan.start, rawSegSpan.end);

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

    const claims = extractClaimsFromSegment(seg.text, {
      mode: 'initial',
      hasConfirmedExplicitDate: false,
    });

    const missingOwnerNote =
      PASSIVE_MISSING_OWNER_PATTERN.test(seg.text) &&
      !CLIENT_CONTENT_OWNER_PATTERN.test(seg.text) &&
      !BUILDER_CONTENT_OWNER_PATTERN.test(seg.text)
        ? 'no owner stated'
        : undefined;

    extractedSegments.push({ segIdx, seg, rawSegSpan, claims });
    coverage.push({
      id: `seg-${segIdx}`,
      text: rawSegText,
      start: rawSegSpan.start,
      end: rawSegSpan.end,
      isBullet: seg.isBullet,
      status: 'Unmapped: Review',
      linkedItemIds: [],
      ...(missingOwnerNote ? { note: missingOwnerNote } : {}),
    });
  });

  // Only treat an explicit date as confirmed if it is actually Included (not "Not May 22").
  const hasConfirmedExplicitDate = extractedSegments.some(({ claims }) =>
    claims.some(
      (c) =>
        c.key === 'deadline_date' &&
        c.isExplicitDate &&
        c.status === 'Confirmed' &&
        c.scopeTag !== 'Excluded' &&
        c.scopeTag !== 'Deferred',
    ),
  );

  const candidates: CandidatePoint[] = [];
  for (const entry of extractedSegments) {
    const finalClaims = hasConfirmedExplicitDate
      ? extractClaimsFromSegment(entry.seg.text, {
          mode: 'initial',
          hasConfirmedExplicitDate: true,
        })
      : entry.claims;

    for (const claim of finalClaims) {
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

    const cov = coverage[cand.segmentIndex];
    if (cov) {
      cov.linkedItemIds.push(id);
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
  const seen = new Map<string, string>();
  const idRemap = new Map<string, string>();

  for (const item of items) {
    const spanKey = item.span ? `${item.span.start}-${item.span.end}` : 'amb';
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

  if (idRemap.size > 0) {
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

function appendMissingDecisions(items: BriefItem[]): BriefItem[] {
  const next = [...items];

  const hasUnclear = (cardId: CardId): boolean =>
    next.some((i) => i.cardId === cardId && i.status === 'Unclear');

  const hasConfirmedIncluded = (cardId: CardId): boolean =>
    next.some(
      (i) =>
        i.cardId === cardId &&
        i.status === 'Confirmed' &&
        i.scopeTag !== 'Excluded' &&
        i.scopeTag !== 'Deferred',
    );

  if (!hasConfirmedIncluded('goal') && !hasUnclear('goal')) {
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

  const hasActiveOrUnclearDeadline = next.some(
    (i) =>
      i.cardId === 'deadline' &&
      (i.status === 'Unclear' ||
        (i.status === 'Confirmed' && i.scopeTag !== 'Excluded')),
  );
  if (!hasActiveOrUnclearDeadline) {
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
