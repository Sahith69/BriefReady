import { recomputeAnalysis } from './blockers.ts';
import { createSourceIndex, resolveQuoteSpan } from './quotes.ts';
import {
  BUILDER_CONTENT_OWNER_PATTERN,
  CLIENT_CONTENT_OWNER_PATTERN,
  DONE_CRITERIA_PATTERN,
  EXPLICIT_DATE_PATTERN,
  FEATURE_DEFS,
  PAGE_COUNT_PATTERN,
  RELATIVE_DEADLINE_PATTERN,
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
  ReplyUpdateOutcome,
  ScopeConflict,
  ScopeTag,
} from './types.ts';

const VAGUE_TOKEN_PATTERN =
  /\b(?:hi|hello|hey|thanks|thank\s+you|sounds\s+good|looks\s+good|works\s+for\s+me|all\s+good|ok(?:ay)?|sure|yes|yeah|yep|cool|great|fine|noted|got\s+it)\b/gi;

const LEADING_NON_ANSWER_PREFIX =
  /^(?:(?:hi|hello|hey|thanks|thank\s+you|sounds\s+good|looks\s+good|works\s+for\s+me|ok(?:ay)?|sure|cool|great|fine)[!.,\s]+)+/i;

const OPTION_A_CLIENT_CONTENT =
  /\b(?:1\s*a|option\s*a|\(a\)|a\s*[-–:]\s*(?:we|client|i))\b/i;

const OPTION_B_BUILDER_CONTENT =
  /\b(?:1\s*b|option\s*b|\(b\)|b\s*[-–:]\s*(?:you|builder))\b/i;

interface ExtractedReplyClaim {
  cardId: CardId;
  key: string;
  text: string;
  scopeTag: ScopeTag;
  quote: string;
  segmentText: string;
  resolvesKeys: string[];
}

export interface ApplyReplyOptions {
  /** Optional open item selected by the user to clarify directly from the reply. */
  targetItemId?: string;
}

function cleanQuote(raw: string): string {
  return raw.replace(/^[\s.,;:!?-]+|[\s.,;:!?-]+$/g, '');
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
  if (segments.length === 0) {
    return true;
  }

  return segments.every(
    (seg) => isGreetingOrFiller(seg.text) || isVagueOnlySegment(seg.text),
  );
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

  if (isVagueAcknowledgementOnly(replyIndex.normalized)) {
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

  const segments = segmentMessage(replyIndex.normalized);
  const claims: ExtractedReplyClaim[] = [];
  const unmatchedSegments: string[] = [];

  for (const seg of segments) {
    if (isGreetingOrFiller(seg.text) || isVagueOnlySegment(seg.text)) {
      continue;
    }

    // Strip leading filler like "Sounds good, May 22" so the remaining concrete part still parses cleanly.
    const effectiveSeg = seg.text.replace(LEADING_NON_ANSWER_PREFIX, '').trim();
    if (!effectiveSeg) {
      continue;
    }

    const segClaims: ExtractedReplyClaim[] = [];

    // 1. Explicit date
    const dateMatch = EXPLICIT_DATE_PATTERN.exec(effectiveSeg);
    if (dateMatch) {
      segClaims.push({
        cardId: 'deadline',
        key: 'deadline_date',
        text: `Target launch date: ${dateMatch[0]}`,
        scopeTag: 'Included',
        quote: cleanQuote(dateMatch[0]),
        segmentText: seg.text,
        resolvesKeys: ['deadline_date', 'deadline'],
      });
    } else {
      const relDate = RELATIVE_DEADLINE_PATTERN.exec(effectiveSeg);
      if (relDate) {
        const polarity = classifyPolarity(effectiveSeg, relDate.index);
        if (polarity.status === 'Confirmed') {
          segClaims.push({
            cardId: 'deadline',
            key: 'deadline_cap',
            text: `Deadline update: ${cleanQuote(relDate[0])}`,
            scopeTag: polarity.scopeTag ?? 'Included',
            quote: cleanQuote(relDate[0]),
            segmentText: seg.text,
            resolvesKeys: ['deadline'],
          });
        }
      }
    }

    // 2. Pages
    const pageCountMatch = PAGE_COUNT_PATTERN.exec(effectiveSeg);
    if (pageCountMatch) {
      const polarity = classifyPolarity(effectiveSeg, pageCountMatch.index);
      if (polarity.status === 'Confirmed') {
        segClaims.push({
          cardId: 'pages',
          key: 'page_count',
          text: `Page count: ${pageCountMatch[0]}`,
          scopeTag: polarity.scopeTag ?? 'Included',
          quote: cleanQuote(pageCountMatch[0]),
          segmentText: seg.text,
          resolvesKeys: ['pages', 'page_count'],
        });
      }
    }

    for (const np of extractNamedPages(effectiveSeg)) {
      const polarity = classifyPolarity(effectiveSeg, np.index);
      if (polarity.status === 'Confirmed') {
        segClaims.push({
          cardId: 'pages',
          key: np.key,
          text: np.label,
          scopeTag: polarity.scopeTag ?? 'Included',
          quote: np.quote,
          segmentText: seg.text,
          resolvesKeys: ['pages'],
        });
      }
    }

    // 3. Features (catches overrides like "actually add a blog")
    for (const def of FEATURE_DEFS) {
      const m = def.pattern.exec(effectiveSeg);
      if (!m) {
        continue;
      }
      const polarity = classifyPolarity(effectiveSeg, m.index);
      if (polarity.status === 'Confirmed') {
        segClaims.push({
          cardId: def.cardId,
          key: def.key,
          text: def.label,
          scopeTag: polarity.scopeTag ?? 'Included',
          quote: cleanQuote(effectiveSeg),
          segmentText: seg.text,
          resolvesKeys: ['features', def.key],
        });
      }
    }

    // 4. Content ownership (natural wording or Option A / Option B)
    const clientContent = CLIENT_CONTENT_OWNER_PATTERN.exec(effectiveSeg);
    const builderContent = BUILDER_CONTENT_OWNER_PATTERN.exec(effectiveSeg);
    if (clientContent || OPTION_A_CLIENT_CONTENT.test(effectiveSeg)) {
      const quote = clientContent ? cleanQuote(clientContent[0]) : cleanQuote(effectiveSeg);
      segClaims.push({
        cardId: 'content',
        key: 'content_owner',
        text: 'Client provides copy/content or assets',
        scopeTag: 'Included',
        quote,
        segmentText: seg.text,
        resolvesKeys: ['content_owner'],
      });
    } else if (builderContent || OPTION_B_BUILDER_CONTENT.test(effectiveSeg)) {
      const quote = builderContent ? cleanQuote(builderContent[0]) : cleanQuote(effectiveSeg);
      segClaims.push({
        cardId: 'content',
        key: 'content_owner',
        text: 'Builder writes or sources content',
        scopeTag: 'Included',
        quote,
        segmentText: seg.text,
        resolvesKeys: ['content_owner'],
      });
    }

    // 5. Definition of done
    const doneMatch = DONE_CRITERIA_PATTERN.exec(effectiveSeg);
    if (doneMatch) {
      const polarity = classifyPolarity(effectiveSeg, doneMatch.index);
      if (polarity.status === 'Confirmed') {
        segClaims.push({
          cardId: 'done',
          key: 'done',
          text: `Handoff / done condition: ${cleanQuote(effectiveSeg)}`,
          scopeTag: polarity.scopeTag ?? 'Included',
          quote: cleanQuote(effectiveSeg),
          segmentText: seg.text,
          resolvesKeys: ['done'],
        });
      }
    }

    if (segClaims.length === 0) {
      unmatchedSegments.push(seg.text);
    } else {
      claims.push(...segClaims);
    }
  }

  // Optional 1-click user-targeted clarification when the user picked an open item directly.
  if (claims.length === 0 && options?.targetItemId && unmatchedSegments.length > 0) {
    const targetItem = analysis.items.find((i) => i.id === options.targetItemId);
    if (targetItem && targetItem.status !== 'Confirmed') {
      const candidateQuote = cleanQuote(unmatchedSegments[0]);
      claims.push({
        cardId: targetItem.cardId,
        key: targetItem.key ?? targetItem.id,
        text: `${targetItem.text.split(':')[0]}: ${candidateQuote}`,
        scopeTag: 'Included',
        quote: candidateQuote,
        segmentText: unmatchedSegments[0],
        resolvesKeys: targetItem.key ? [targetItem.key] : [],
      });
      unmatchedSegments.shift();
    }
  }

  let nextItems = [...analysis.items];
  const resolvedItemIds: string[] = [];
  const addedConflicts: ScopeConflict[] = [];

  for (let i = 0; i < claims.length; i += 1) {
    const claim = claims[i];
    const res = resolveQuoteSpan(
      replyIndex,
      claim.quote,
      replyMessage.id,
      claim.segmentText,
    );
    if (!res.matched) {
      continue;
    }
    const exactQuote = res.span
      ? rawReplyText.slice(res.span.start, res.span.end)
      : claim.quote;

    // Check for contradiction against an existing Confirmed item sharing the same semantic key.
    const conflictingExisting = nextItems.find(
      (existing) =>
        existing.status === 'Confirmed' &&
        existing.key === claim.key &&
        isConflictingClaim(existing, claim),
    );

    if (conflictingExisting) {
      const conflict: ScopeConflict = {
        id: `conflict-${replyMessage.id}-${i + 1}`,
        key: claim.key,
        cardId: claim.cardId,
        summary: `${claim.text}: ${conflictingExisting.scopeTag ?? 'Confirmed'} in ${conflictingExisting.sourceMessageId} vs. ${claim.scopeTag} in ${replyMessage.label}`,
        originalItemId: conflictingExisting.id,
        originalQuote: conflictingExisting.quote ?? conflictingExisting.text,
        originalMessageId: conflictingExisting.sourceMessageId,
        replyQuote: exactQuote,
        replyMessageId: replyMessage.id,
      };
      addedConflicts.push(conflict);
      continue;
    }

    // Remove open Missing/Unclear items that this confirmed reply claim settles.
    const replacedIds: string[] = [];
    nextItems = nextItems.filter((existing) => {
      if (existing.status === 'Confirmed') {
        return true;
      }
      const matchesKey =
        existing.key !== undefined && claim.resolvesKeys.includes(existing.key);
      const matchesTarget = options?.targetItemId === existing.id;
      const matchesVagueOnSameCard =
        existing.cardId === claim.cardId &&
        Boolean(existing.key?.startsWith('vague:')) &&
        ((claim.cardId === 'deadline' && claim.key === 'deadline_date') ||
          (claim.cardId === 'pages' && claim.key === 'page_count'));

      if (matchesKey || matchesTarget || matchesVagueOnSameCard) {
        replacedIds.push(existing.id);
        return false;
      }
      return true;
    });

    const newItemId = `item-${replyMessage.id}-${i + 1}`;
    const newItem: BriefItem = {
      id: newItemId,
      cardId: claim.cardId,
      text: claim.text,
      status: 'Confirmed',
      scopeTag: claim.scopeTag,
      provenance: 'reply',
      quote: exactQuote,
      span: res.span,
      ambiguousMatches: res.ambiguousMatches,
      reason: `Confirmed via ${replyMessage.label}`,
      key: claim.key,
      sourceMessageId: replyMessage.id,
    };

    nextItems.push(newItem);
    resolvedItemIds.push(...replacedIds, newItemId);
  }

  const outcome: ReplyUpdateOutcome = {
    replyMessage,
    ignoredAsVague: false,
    resolvedItemIds,
    addedConflicts,
    unmatchedSegments,
  };

  return recomputeAnalysis({
    ...analysis,
    messages: [...analysis.messages, replyMessage],
    items: nextItems,
    conflicts: [...analysis.conflicts, ...addedConflicts],
    lastReplyOutcome: outcome,
  });
}

function isConflictingClaim(existing: BriefItem, incoming: ExtractedReplyClaim): boolean {
  const existingTag = existing.scopeTag ?? 'Included';
  if (existingTag !== incoming.scopeTag) {
    return true;
  }

  // Distinct confirmed dates, page counts, or content owners are conflicting changes.
  if (
    existing.key === 'deadline_date' ||
    existing.key === 'page_count' ||
    existing.key === 'content_owner'
  ) {
    return existing.text.toLowerCase() !== incoming.text.toLowerCase();
  }

  return false;
}
