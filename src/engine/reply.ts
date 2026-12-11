import { areConflictingRequirements, recomputeAnalysis } from './blockers.ts';
import { extractClaimsFromSegment } from './extract.ts';
import type { ExtractedClaim } from './extract.ts';
import { createSourceIndex, resolveQuoteSpan } from './quotes.ts';
import {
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
  rawReplyText: string,
  options?: ApplyReplyOptions,
): BriefAnalysis {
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
      i.scopeTag !== 'Excluded' &&
      i.scopeTag !== 'Deferred',
  );
  const targetIsContent = options?.targetItemId
    ? analysis.items.find((i) => i.id === options.targetItemId)?.cardId === 'content'
    : false;
  const allowContentOptionShortcut = !contentOwnerConfirmed || targetIsContent;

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
    });

    let optionClaim: ExtractedReplyClaim | undefined;
    if (
      allowContentOptionShortcut &&
      !baseClaims.some((c) => c.key === 'content_owner')
    ) {
      const matchA = OPTION_A_CLIENT_CONTENT.exec(effectiveSeg);
      const matchB = OPTION_B_BUILDER_CONTENT.exec(effectiveSeg);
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
    const finalBaseClaims = replyHasConfirmedExplicitDate
      ? extractClaimsFromSegment(entry.effectiveSeg, {
          mode: 'reply',
          hasConfirmedExplicitDate: true,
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
      claims.push({
        cardId: targetItem.cardId,
        key: targetItem.key ?? targetItem.id,
        text: `${targetItem.text.split(':')[0]}: ${candidateQuote}`,
        status: 'Confirmed',
        scopeTag: 'Included',
        quote: candidateQuote,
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
      // Check for contradiction against an existing Confirmed item sharing the same key.
      const conflictingExisting = nextItems.find(
        (existing) =>
          existing.status === 'Confirmed' &&
          existing.key === claim.key &&
          areConflictingRequirements(existing, {
            key: claim.key,
            text: claim.text,
            scopeTag: effectiveScopeTag,
          }),
      );

      if (conflictingExisting) {
        const origLabel =
          analysis.messages.find((m) => m.id === conflictingExisting.sourceMessageId)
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
        };
        addedConflicts.push(conflict);
        continue;
      }

      // Skip identical restated Confirmed claims in multi-turn replies instead of duplicating rows.
      const alreadyConfirmedSame = nextItems.some(
        (existing) =>
          existing.status === 'Confirmed' &&
          existing.key === claim.key &&
          (existing.scopeTag ?? 'Included') === effectiveScopeTag &&
          existing.text.toLowerCase() === claim.text.toLowerCase(),
      );
      if (alreadyConfirmedSame) {
        continue;
      }
    } else if (effectiveStatus === 'Unclear' && !isAmbiguous) {
      const alreadyUnclearSame = nextItems.some(
        (existing) =>
          existing.status === 'Unclear' &&
          existing.key === claim.key &&
          existing.text.toLowerCase() === claim.text.toLowerCase() &&
          (existing.quote ?? '').toLowerCase() === exactQuote.toLowerCase(),
      );
      if (alreadyUnclearSame) {
        continue;
      }
    }

    const newItemId = `item-${replyMessage.id}-${i + 1}`;
    const replacedIds: string[] = [];

    if (effectiveStatus === 'Confirmed') {
      nextItems = nextItems.filter((existing) => {
        if (existing.status === 'Confirmed') {
          return true;
        }
        const matchesKey =
          existing.key !== undefined && claim.resolvesKeys.includes(existing.key);
        const matchesFallbackTarget =
          Boolean(claim.fromTargetFallback) &&
          options?.targetItemId === existing.id;
        const matchesDirectTarget =
          options?.targetItemId === existing.id &&
          existing.cardId === claim.cardId &&
          (matchesKey || claim.resolvesKeys.includes(existing.cardId));
        const matchesVagueOnSameCard =
          existing.cardId === claim.cardId &&
          Boolean(existing.key?.startsWith('vague:')) &&
          ((claim.cardId === 'deadline' && claim.key === 'deadline_date') ||
            (claim.cardId === 'pages' && claim.key === 'page_count'));

        if (
          matchesKey ||
          matchesFallbackTarget ||
          matchesDirectTarget ||
          matchesVagueOnSameCard
        ) {
          replacedIds.push(existing.id);
          return false;
        }
        return true;
      });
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

    nextItems.push(newItem);
    if (effectiveStatus === 'Confirmed') {
      resolvedItemIds.push(...replacedIds, newItemId);
      if (effectiveScopeTag === 'Included') {
        settledCards.add(claim.cardId);
      }
    }
  }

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
    messages: [...analysis.messages, replyMessage],
    cards: updatedCards,
    items: nextItems,
    coverage: updatedCoverage,
    conflicts: [...analysis.conflicts, ...addedConflicts],
    lastReplyOutcome: outcome,
  });
}
