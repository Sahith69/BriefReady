import { areConflictingRequirements, recomputeAnalysis } from './blockers.ts';
import { extractClaimsFromSegment } from './extract.ts';
import type { ExtractedClaim } from './extract.ts';
import { mergeRepeatedQuotes } from './parser.ts';
import { createSourceIndex, resolveQuoteSpan } from './quotes.ts';
import {
  classifyPolarity,
  extractContextualClause,
  isGreetingOrFiller,
  segmentMessage,
  trimPunctuation,
} from './rules.ts';
import type { TextSegment } from './rules.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  ClientMessage,
  PointStatus,
  ReplyUpdateOutcome,
  ScopeConflict,
  ScopeTag,
} from './types.ts';

const VAGUE_TOKEN_PATTERN =
  /\b(?:hi|hello|hey|thanks|thank\s+you|sounds\s+good|looks\s+good|works\s+for\s+me|all\s+good|ok(?:ay)?|sure|yes|yeah|yep|cool|great|fine|noted|got\s+it)\b/gi;

const LEADING_NON_ANSWER_PREFIX =
  /^(?:(?:hi|hello|hey|thanks|thank\s+you|sounds\s+good|looks\s+good|works\s+for\s+me|ok(?:ay)?|sure|cool|great|fine)[!.,\s]+)+/i;

const OPTION_A_CLIENT_CONTENT =
  /(?:^|[\s,;])(\(a\)|option\s*a|1\s*a(?=$|[\s,.;:!?])|a\s*[-–:]\s*(?:we|client|i))(?=$|[\s,.;:!?])/i;

const OPTION_B_BUILDER_CONTENT =
  /(?:^|[\s,;])(\(b\)|option\s*b|1\s*b(?=$|[\s,.;:!?])|b\s*[-–:]\s*(?:you|builder))(?=$|[\s,.;:!?])/i;

const OPTION_C_UNDECIDED_CONTENT =
  /(?:^|[\s,;])(\(c\)|option\s*c|1\s*c(?=$|[\s,.;:!?])|c\s*[-–:]\s*not\s+decided(?:\s+yet)?|not\s+decided(?:\s+yet)?)(?=$|[\s,.;:!?])/i;

const STANDALONE_OPTION_CODE = /^(?:\(?[abc]\)|option\s*[abc]|1\s*[abc])$/i;
const MAX_REPLY_CHARS = 100_000;

interface ExtractedReplyClaim {
  cardId: CardId;
  key: string;
  text: string;
  status: PointStatus;
  scopeTag?: ScopeTag;
  quote: string;
  reason?: string;
  segmentText: string;
  segmentRawSpan: { start: number; end: number };
  resolvesKeys: string[];
  isExplicitDate?: boolean;
  fromTargetFallback?: boolean;
}

export interface ApplyReplyOptions {
  /** Optional open item selected by the user to clarify directly from the reply. */
  targetItemId?: string;
  referenceDate?: Date;
}

function isVagueOnlySegment(text: string): boolean {
  const remainder = text.replace(VAGUE_TOKEN_PATTERN, '');
  return !/[a-z0-9]/i.test(remainder);
}

/**
 * Checks whether the entire reply contains only vague acknowledgements such as
 * "Sounds good", "Okay", or "Works for me" with no substantive details.
 */
export function isVagueAcknowledgementOnly(replyText: string): boolean {
  const segments = segmentMessage(replyText);
  return isSegmentsVagueOnly(segments);
}

function isSegmentsVagueOnly(segments: TextSegment[]): boolean {
  if (segments.length === 0) {
    return true;
  }

  return segments.every(
    (seg) => isGreetingOrFiller(seg.text) || isVagueOnlySegment(seg.text),
  );
}

function resolveConflictReplyQuote(
  rawReplyText: string,
  replyIndex: ReturnType<typeof createSourceIndex>,
  claim: ExtractedReplyClaim,
  fallbackQuote: string,
): string {
  if (claim.isExplicitDate || fallbackQuote.trim().split(/\s+/).length > 2) {
    return fallbackQuote;
  }

  const seg = claim.segmentText;
  const idx = seg.toLowerCase().indexOf(claim.quote.toLowerCase());
  if (idx === -1) {
    return fallbackQuote;
  }

  const expandedClause = extractContextualClause(seg, idx);
  if (
    !expandedClause ||
    expandedClause.length <= fallbackQuote.length
  ) {
    return fallbackQuote;
  }

  const expandedRes = resolveQuoteSpan(
    replyIndex,
    expandedClause,
    replyIndex.sourceMessageId,
    claim.segmentText,
    claim.segmentRawSpan,
  );
  if (expandedRes.matched && expandedRes.span) {
    return rawReplyText.slice(expandedRes.span.start, expandedRes.span.end);
  }
  return fallbackQuote;
}

/**
 * Applies a pasted client reply to the current brief analysis:
 * - Rejects vague acknowledgements ("Sounds good") without changing open items.
 * - Updates matching Missing/Unclear items with reply quotes & message provenance.
 * - Flags contradictory claims as ScopeConflict without silently overwriting history.
 */
export function applyClientReply(
  analysis: BriefAnalysis,
  rawReplyInput: string,
  options?: ApplyReplyOptions,
): BriefAnalysis {
  const rawReplyText =
    rawReplyInput.length > MAX_REPLY_CHARS
      ? rawReplyInput.slice(0, MAX_REPLY_CHARS)
      : rawReplyInput;
  const trimmed = rawReplyText.trim();
  if (!trimmed) {
    return analysis;
  }

  const replyNumber = analysis.messages.length; // 'original' is index 0
  const replyMessage: ClientMessage = {
    id: `reply-${replyNumber}`,
    label: `Reply #${replyNumber}`,
    text: rawReplyText,
  };
  const allMessages = [...analysis.messages, replyMessage];

  const replyIndex = createSourceIndex(rawReplyText, replyMessage.id);
  const segments = segmentMessage(replyIndex.normalized);

  if (isSegmentsVagueOnly(segments)) {
    const outcome: ReplyUpdateOutcome = {
      replyMessage,
      ignoredAsVague: true,
      ignoreReason:
        'Vague acknowledgement ("Sounds good" / "Okay") does not confirm specific open requirements.',
      resolvedItemIds: [],
      addedConflicts: [],
      unmatchedSegments: [],
    };
    return {
      ...analysis,
      messages: [...analysis.messages, replyMessage],
      lastReplyOutcome: outcome,
    };
  }

  const contentOwnerConfirmed = analysis.items.some(
    (i) =>
      i.key === 'content_owner' &&
      i.status === 'Confirmed' &&
      i.provenance !== 'builder' &&
      i.scopeTag !== 'Excluded' &&
      i.scopeTag !== 'Deferred',
  );
  const targetItem = options?.targetItemId
    ? analysis.items.find((i) => i.id === options.targetItemId)
    : undefined;
  const targetIsContent = targetItem?.cardId === 'content';
  const allowContentOptionShortcut =
    !contentOwnerConfirmed && (!targetItem || targetIsContent);

  const extractedSegments: Array<{
    seg: TextSegment;
    effectiveSeg: string;
    rawSegSpan: { start: number; end: number };
    claims: ExtractedClaim[];
    optionClaim?: ExtractedReplyClaim;
  }> = [];
  const unmatchedSegments: Array<{
    text: string;
    rawSpan: { start: number; end: number };
  }> = [];

  for (const seg of segments) {
    if (isGreetingOrFiller(seg.text) || isVagueOnlySegment(seg.text)) {
      continue;
    }

    // Strip leading filler like "Sounds good, May 22" so the remaining concrete part parses cleanly.
    const effectiveSeg = seg.text.replace(LEADING_NON_ANSWER_PREFIX, '').trim();
    if (!effectiveSeg) {
      continue;
    }

    const rawSegSpan = replyIndex.mapNormRangeToRaw(seg.start, seg.end);
    const baseClaims = extractClaimsFromSegment(effectiveSeg, {
      mode: 'reply',
      hasConfirmedExplicitDate: false,
      referenceDate: options?.referenceDate,
    });

    let optionClaim: ExtractedReplyClaim | undefined;
    if (
      allowContentOptionShortcut &&
      !baseClaims.some((c) => c.key === 'content_owner')
    ) {
      const cleanedSeg = trimPunctuation(effectiveSeg);
      const isOptionEligible =
        targetIsContent ||
        STANDALONE_OPTION_CODE.test(cleanedSeg) ||
        /\b(?:option\s*[abc]|1\s*[abc])\b/i.test(cleanedSeg) ||
        (/\b(?:content|copy|text|photos?|images?|branding)\b/i.test(cleanedSeg) &&
          !/\bpages?:/i.test(cleanedSeg));
      const hasMultiListPattern =
        /\(a\)/i.test(cleanedSeg) && /\(b\)/i.test(cleanedSeg);

      if ((isOptionEligible || targetIsContent) && !hasMultiListPattern) {
        const matchA = OPTION_A_CLIENT_CONTENT.exec(effectiveSeg);
        const matchB = OPTION_B_BUILDER_CONTENT.exec(effectiveSeg);
        const matchC = OPTION_C_UNDECIDED_CONTENT.exec(effectiveSeg);
        if (matchA) {
          optionClaim = {
            cardId: 'content',
            key: 'content_owner',
            text: 'Client provides copy/content or assets',
            status: 'Confirmed',
            scopeTag: 'Included',
            quote: trimPunctuation(matchA[1]),
            segmentText: seg.text,
            segmentRawSpan: rawSegSpan,
            resolvesKeys: ['content_owner'],
          };
        } else if (matchB) {
          optionClaim = {
            cardId: 'content',
            key: 'content_owner',
            text: 'Builder writes or sources content',
            status: 'Confirmed',
            scopeTag: 'Included',
            quote: trimPunctuation(matchB[1]),
            segmentText: seg.text,
            segmentRawSpan: rawSegSpan,
            resolvesKeys: ['content_owner'],
          };
        } else if (matchC) {
          optionClaim = {
            cardId: 'content',
            key: 'content_owner',
            text: 'Content ownership not decided yet',
            status: 'Unclear',
            quote: trimPunctuation(matchC[1]),
            reason: 'Client marked content ownership undecided',
            segmentText: seg.text,
            segmentRawSpan: rawSegSpan,
            resolvesKeys: [],
          };
        }
      }
    }

    if (baseClaims.length === 0 && !optionClaim) {
      unmatchedSegments.push({ text: seg.text, rawSpan: rawSegSpan });
      continue;
    }

    extractedSegments.push({
      seg,
      effectiveSeg,
      rawSegSpan,
      claims: baseClaims,
      optionClaim,
    });
  }

  const existingHasConfirmedExplicitDate = analysis.items.some(
    (i) =>
      i.key === 'deadline_date' &&
      i.status === 'Confirmed' &&
      i.provenance !== 'builder' &&
      i.scopeTag !== 'Excluded' &&
      i.scopeTag !== 'Deferred',
  );
  const replyHasConfirmedExplicitDate = extractedSegments.some(({ claims }) =>
    claims.some(
      (c) =>
        c.key === 'deadline_date' &&
        c.isExplicitDate &&
        c.status === 'Confirmed' &&
        c.scopeTag !== 'Excluded' &&
        c.scopeTag !== 'Deferred',
    ),
  );

  const claims: ExtractedReplyClaim[] = [];
  for (const entry of extractedSegments) {
    const finalBaseClaims =
      replyHasConfirmedExplicitDate || existingHasConfirmedExplicitDate
        ? extractClaimsFromSegment(entry.effectiveSeg, {
            mode: 'reply',
            hasConfirmedExplicitDate: true,
            referenceDate: options?.referenceDate,
          })
        : entry.claims;

    for (const c of finalBaseClaims) {
      claims.push({
        cardId: c.cardId,
        key: c.key,
        text: c.text,
        status: c.status,
        scopeTag: c.scopeTag,
        quote: c.quote,
        reason: c.reason,
        segmentText: entry.seg.text,
        segmentRawSpan: entry.rawSegSpan,
        resolvesKeys: c.resolvesKeys,
        isExplicitDate: c.isExplicitDate,
      });
    }
    if (entry.optionClaim) {
      claims.push(entry.optionClaim);
    }
  }

  // Optional 1-click user-targeted clarification when the user picked an open item directly.
  if (claims.length === 0 && options?.targetItemId && unmatchedSegments.length > 0) {
    const targetItem = analysis.items.find((i) => i.id === options.targetItemId);
    if (targetItem && targetItem.status !== 'Confirmed') {
      const firstUnmatched = unmatchedSegments.shift()!;
      const candidateQuote = trimPunctuation(firstUnmatched.text);
      const polarity = classifyPolarity(candidateQuote, 0);
      const baseLabel = targetItem.key?.startsWith('vague:')
        ? 'Clarification'
        : targetItem.text.split(':')[0];
      claims.push({
        cardId: targetItem.cardId,
        key: targetItem.key ?? targetItem.id,
        text: `${baseLabel}: ${candidateQuote}`,
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: candidateQuote,
        reason: polarity.reason,
        segmentText: firstUnmatched.text,
        segmentRawSpan: firstUnmatched.rawSpan,
        resolvesKeys: targetItem.key ? [targetItem.key] : [],
        fromTargetFallback: true,
      });
    }
  }

  let nextItems = [...analysis.items];
  const resolvedItemIds: string[] = [];
  const addedConflicts: ScopeConflict[] = [];
  const coverageRemap = new Map<string, string>();
  const settledCards = new Set<CardId>();
  const replyNewItems: BriefItem[] = [];

  for (let i = 0; i < claims.length; i += 1) {
    const claim = claims[i];
    const res = resolveQuoteSpan(
      replyIndex,
      claim.quote,
      replyMessage.id,
      claim.segmentText,
      claim.segmentRawSpan,
    );
    if (!res.matched) {
      continue;
    }

    const isAmbiguous = (res.ambiguousMatches?.length ?? 0) > 1;
    const effectiveStatus: PointStatus = isAmbiguous ? 'Unclear' : claim.status;
    const effectiveScopeTag: ScopeTag | undefined = isAmbiguous
      ? undefined
      : (claim.scopeTag ?? (effectiveStatus === 'Confirmed' ? 'Included' : undefined));
    const exactQuote = res.span
      ? rawReplyText.slice(res.span.start, res.span.end)
      : claim.quote;

    if (effectiveStatus === 'Confirmed' && effectiveScopeTag) {
      // Only client-quoted or reply-confirmed items can raise scope conflicts; builder overrides are superseded.
      const conflictingExisting = [...nextItems, ...replyNewItems].find(
        (existing) =>
          existing.status === 'Confirmed' &&
          existing.provenance !== 'builder' &&
          existing.key === claim.key &&
          areConflictingRequirements(existing, {
            key: claim.key,
            text: claim.text,
            scopeTag: effectiveScopeTag,
            quote: exactQuote,
          }),
      );

      if (conflictingExisting) {
        const origLabel =
          allMessages.find((m) => m.id === conflictingExisting.sourceMessageId)
            ?.label ?? conflictingExisting.sourceMessageId;
        const contextualReplyQuote = resolveConflictReplyQuote(
          rawReplyText,
          replyIndex,
          claim,
          exactQuote,
        );
        const conflict: ScopeConflict = {
          id: `conflict-${replyMessage.id}-${i + 1}`,
          key: claim.key,
          cardId: claim.cardId,
          summary: `${claim.text}: ${conflictingExisting.scopeTag ?? 'Confirmed'} in ${origLabel} vs. ${effectiveScopeTag} in ${replyMessage.label}`,
          originalItemId: conflictingExisting.id,
          originalQuote: conflictingExisting.quote ?? conflictingExisting.text,
          originalMessageId: conflictingExisting.sourceMessageId,
          replyQuote: contextualReplyQuote,
          replyMessageId: replyMessage.id,
          originalItemSnapshot: { ...conflictingExisting },
        };
        addedConflicts.push(conflict);
        continue;
      }

      // Skip identical restated claims from earlier messages instead of duplicating rows.
      const alreadyConfirmedSame = nextItems.some(
        (existing) =>
          existing.status === 'Confirmed' &&
          existing.provenance !== 'builder' &&
          existing.key === claim.key &&
          (existing.scopeTag ?? 'Included') === effectiveScopeTag &&
          existing.text.toLowerCase() === claim.text.toLowerCase(),
      );
      if (alreadyConfirmedSame) {
        continue;
      }
    }

    const newItemId = `item-${replyMessage.id}-${i + 1}`;
    const replacedIds: string[] = [];

    if (effectiveStatus === 'Confirmed') {
      const isIncluded = (effectiveScopeTag ?? 'Included') === 'Included';
      nextItems = nextItems.filter((existing) => {
        const isBuilderOverride =
          existing.provenance === 'builder' &&
          (existing.key === claim.key ||
            (isIncluded &&
              existing.key !== undefined &&
              claim.resolvesKeys.includes(existing.key)) ||
            (options?.targetItemId === existing.id &&
              existing.cardId === claim.cardId));
        if (existing.status === 'Confirmed' && !isBuilderOverride) {
          return true;
        }
        const matchesSameKeyUnclear =
          existing.status === 'Unclear' &&
          existing.key !== undefined &&
          existing.key === claim.key &&
          (isIncluded || claim.key !== 'deadline_date');
        const matchesIncludedResolvesKey =
          isIncluded &&
          existing.key !== undefined &&
          claim.resolvesKeys.includes(existing.key);
        const matchesFallbackTarget =
          Boolean(claim.fromTargetFallback) &&
          options?.targetItemId === existing.id;
        const matchesDirectTarget =
          options?.targetItemId === existing.id &&
          existing.cardId === claim.cardId &&
          (matchesSameKeyUnclear ||
            matchesIncludedResolvesKey ||
            (isIncluded && claim.resolvesKeys.includes(existing.cardId)));
        const matchesVagueOnSameCard =
          isIncluded &&
          existing.cardId === claim.cardId &&
          Boolean(existing.key?.startsWith('vague:')) &&
          ((claim.cardId === 'deadline' && claim.key === 'deadline_date') ||
            (claim.cardId === 'pages' && claim.key === 'page_count'));

        if (
          isBuilderOverride ||
          matchesSameKeyUnclear ||
          matchesIncludedResolvesKey ||
          matchesFallbackTarget ||
          matchesDirectTarget ||
          matchesVagueOnSameCard
        ) {
          replacedIds.push(existing.id);
          return false;
        }
        return true;
      });
    } else if (
      effectiveStatus === 'Unclear' &&
      claim.key === 'content_owner'
    ) {
      nextItems = nextItems.filter((existing) => existing.id !== 'missing-content');
    }

    for (const oldId of replacedIds) {
      coverageRemap.set(oldId, newItemId);
    }

    const newItem: BriefItem = {
      id: newItemId,
      cardId: claim.cardId,
      text: claim.text,
      status: effectiveStatus,
      scopeTag: effectiveScopeTag,
      provenance: 'reply',
      quote: exactQuote,
      span: res.span,
      ambiguousMatches: res.ambiguousMatches,
      reason: isAmbiguous
        ? `Repeated phrase "${claim.quote}" (${res.ambiguousMatches?.length} matches) — pick which one`
        : effectiveStatus === 'Confirmed'
          ? `Confirmed via ${replyMessage.label}`
          : (claim.reason ?? `Unclear wording in ${replyMessage.label}`),
      key: claim.key,
      sourceMessageId: replyMessage.id,
    };

    replyNewItems.push(newItem);
    if (effectiveStatus === 'Confirmed') {
      resolvedItemIds.push(...replacedIds, newItemId);
      if (effectiveScopeTag === 'Included') {
        settledCards.add(claim.cardId);
      }
    }
  }

  const mergedReplyItems = mergeRepeatedQuotes(replyNewItems, replyIndex);
  nextItems = [...nextItems, ...mergedReplyItems];

  let updatedCards = analysis.cards;
  if (settledCards.size > 0) {
    updatedCards = { ...analysis.cards };
    for (const cardId of settledCards) {
      if (
        !addedConflicts.some((c) => c.cardId === cardId) &&
        updatedCards[cardId]?.builderGuess
      ) {
        updatedCards[cardId] = {
          ...updatedCards[cardId],
          builderGuess: undefined,
        };
      }
    }
  }

  const updatedCoverage =
    coverageRemap.size > 0
      ? analysis.coverage.map((seg) => ({
          ...seg,
          linkedItemIds: Array.from(
            new Set(seg.linkedItemIds.map((id) => coverageRemap.get(id) ?? id)),
          ),
        }))
      : analysis.coverage;

  const outcome: ReplyUpdateOutcome = {
    replyMessage,
    ignoredAsVague: false,
    resolvedItemIds,
    addedConflicts,
    unmatchedSegments: unmatchedSegments.map((u) => u.text),
  };

  return recomputeAnalysis({
    ...analysis,
    messages: allMessages,
    cards: updatedCards,
    items: nextItems,
    coverage: updatedCoverage,
    conflicts: [...analysis.conflicts, ...addedConflicts],
    lastReplyOutcome: outcome,
  });
}
