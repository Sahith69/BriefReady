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
import { splitMessyChatSegments } from './splitter.ts';
import type { SplitSegment } from './splitter.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  ClientMessage,
  PointStatus,
  ReplyLedgerEntry,
  ReplyUpdateOutcome,
  ScopeConflict,
  ScopeTag,
} from './types.ts';

const VAGUE_TOKEN_PATTERN =
  /\b(?:hi|hello|hey|thanks|thank\s+you|sounds\s+good|looks\s+good|works\s+for\s+me|all\s+good|ok(?:ay)?|sure|yes|yeah|yep|cool|great|fine|noted|got\s+it)\b/gi;

const LEADING_NON_ANSWER_PREFIX =
  /^(?:(?:hi|hello|hey|thanks|thank\s+you|sounds\s+good|looks\s+good|works\s+for\s+me|ok(?:ay)?|sure|cool|great|fine)[!.,\s]+)+/i;

const OPTION_A_CLIENT_CONTENT =
  /(?:^|[\s,;])(\(a\)|option\s*a|[12]\s*a(?=$|[\s,.;:!?])|a\s*[-–:]\s*(?:we|client|i))(?=$|[\s,.;:!?])/i;

const OPTION_B_BUILDER_CONTENT =
  /(?:^|[\s,;])(\(b\)|option\s*b|[12]\s*b(?=$|[\s,.;:!?])|b\s*[-–:]\s*(?:you|builder))(?=$|[\s,.;:!?])/i;

const OPTION_C_UNDECIDED_CONTENT =
  /(?:^|[\s,;])(\(c\)|option\s*c|[12]\s*c(?=$|[\s,.;:!?])|c\s*[-–:]\s*not\s+decided(?:\s+yet)?|not\s+decided(?:\s+yet)?)(?=$|[\s,.;:!?])/i;

const OPTION_2_A_CLIENT_CONTENT =
  /(?:^|[\s,;])(2\s*a(?=$|[\s,.;:!?])|\(a\)\s*client|a\s*[-–:]\s*(?:we|client|i))(?=$|[\s,.;:!?])/i;

const OPTION_2_B_BUILDER_CONTENT =
  /(?:^|[\s,;])(2\s*b(?=$|[\s,.;:!?])|\(b\)\s*builder|b\s*[-–:]\s*(?:you|builder)|builder\s+writes(?:\/sources)?\s+content)(?=$|[\s,.;:!?])/i;

const OPTION_2_C_UNDECIDED_CONTENT =
  /(?:^|[\s,;])(2\s*c(?=$|[\s,.;:!?])|\(c\)\s*not\s+decided(?:\s+yet)?|c\s*[-–:]\s*not\s+decided(?:\s+yet)?)(?=$|[\s,.;:!?])/i;

const EXPLICIT_GOAL_1_OPTION_PATTERN = /\b1\s*[abcd]\b/i;

const STANDALONE_OPTION_CODE = /^(?:\(?[abcd]\)|option\s*[abcd]|[12]\s*[abcd])$/i;

const EXPLICIT_CONTENT_CUE =
  /\b(?:content|copy|text|photos?|images?|branding|assets?|client\s+provides|builder\s+writes(?:\s*\/\s*sources)?|we\s+(?:write|provide|send)|i\s+(?:provide|write|send)|you\s+(?:write|provide|source)|2\s*[abc])\b|(?:\(b\)|option\s*b)\s*builder\b|(?:\(c\)|option\s*c)\s*not\s+decided/i;

const GOAL_OPTION_SPECS: ReadonlyArray<{
  letter: 'a' | 'b' | 'c' | 'd';
  pattern: RegExp;
  key: string;
  text: string;
  status: PointStatus;
  scopeTag?: ScopeTag;
  reason?: string;
  resolvesKeys: string[];
}> = [
  {
    letter: 'a',
    pattern: /(?:^|[\s,;])(\(a\)|option\s*a|1\s*a(?=$|[\s,.;:!?]))/i,
    key: 'site_website',
    text: 'Website',
    status: 'Confirmed',
    scopeTag: 'Included',
    resolvesKeys: ['goal', 'site_platform_ambiguous', 'site_website'],
  },
  {
    letter: 'b',
    pattern: /(?:^|[\s,;])(\(b\)|option\s*b|1\s*b(?=$|[\s,.;:!?]))/i,
    key: 'site_webapp',
    text: 'Web application / SaaS platform',
    status: 'Confirmed',
    scopeTag: 'Included',
    resolvesKeys: ['goal', 'site_platform_ambiguous', 'site_webapp'],
  },
  {
    letter: 'c',
    pattern: /(?:^|[\s,;])(\(c\)|option\s*c|1\s*c(?=$|[\s,.;:!?]))/i,
    key: 'site_mobile_app',
    text: 'Mobile app (iOS / Android)',
    status: 'Confirmed',
    scopeTag: 'Included',
    resolvesKeys: ['goal', 'site_platform_ambiguous', 'site_mobile_app'],
  },
  {
    letter: 'd',
    pattern: /(?:^|[\s,;])(\(d\)|option\s*d|1\s*d(?=$|[\s,.;:!?])|something\s+else|not\s+decided(?:\s+yet)?)/i,
    key: 'goal',
    text: 'Project type not decided yet',
    status: 'Unclear',
    reason: 'Client marked project type undecided',
    resolvesKeys: [],
  },
];

const OPTION_D_GOAL_PATTERN = /(?:^|[\s,;])(\(d\)|option\s*d|1\s*d(?=$|[\s,.;:!?]))/i;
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
  customVagueWords?: string[];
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

function isSegmentsVagueOnly(
  segments: Array<{ text: string; isChatNoise?: boolean }>,
): boolean {
  const substantive = segments.filter((seg) => !seg.isChatNoise);
  if (substantive.length === 0) {
    return true;
  }

  return substantive.every(
    (seg) => isGreetingOrFiller(seg.text) || isVagueOnlySegment(seg.text),
  );
}

function extractUncertainSplitKeys(
  rawQuote: string,
  options?: ApplyReplyOptions,
): string[] {
  const cleaned = rawQuote
    .replace(/^unclear\s+scope\s+split:\s*"?/i, '')
    .replace(/"$/, '')
    .trim();
  const keys = new Set<string>();
  const collect = (text: string) => {
    for (const claim of extractClaimsFromSegment(text, {
      mode: 'reply',
      hasConfirmedExplicitDate: true,
      referenceDate: options?.referenceDate,
      customVagueWords: options?.customVagueWords,
    })) {
      if (
        claim.key &&
        !claim.key.startsWith('vague:') &&
        claim.key !== 'goal' &&
        !claim.key.startsWith('uncertain_split:')
      ) {
        keys.add(claim.key);
      }
    }
  };
  collect(cleaned);
  for (const part of cleaned.split(/\b(?:and|or)\b|,|;/i)) {
    const trimmed = part.trim();
    if (trimmed) {
      collect(trimmed);
    }
  }
  return Array.from(keys);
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
  const segments = splitMessyChatSegments(segmentMessage(replyIndex.normalized));

  if (isSegmentsVagueOnly(segments)) {
    const ignoreReason =
      'Vague acknowledgement ("Sounds good" / "Okay") does not confirm specific open requirements.';
    const outcome: ReplyUpdateOutcome = {
      replyMessage,
      ignoredAsVague: true,
      ignoreReason,
      resolvedItemIds: [],
      addedConflicts: [],
      unmatchedSegments: [],
    };
    const quoteSnippet = trimmed.length > 90 ? `${trimmed.slice(0, 87)}...` : trimmed;
    const ledgerEntry: ReplyLedgerEntry = {
      id: `ledger-${replyMessage.id}`,
      replyNumber,
      messageId: replyMessage.id,
      label: replyMessage.label,
      quoteSnippet,
      ignoredAsVague: true,
      ignoreReason,
      settledItems: [],
      conflictsOpened: [],
    };
    return {
      ...analysis,
      messages: [...analysis.messages, replyMessage],
      lastReplyOutcome: outcome,
      replyLedger: [...(analysis.replyLedger ?? []), ledgerEntry],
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
  const targetIsContent =
    targetItem?.id === 'missing-content' || targetItem?.key === 'content_owner';
  const targetIsGoal =
    targetItem?.id === 'missing-goal' ||
    targetItem?.key === 'site_platform_ambiguous' ||
    targetItem?.key === 'goal';
  const hasOpenGoalPlatform = analysis.items.some(
    (i) =>
      i.cardId === 'goal' &&
      (i.id === 'missing-goal' ||
        ((i.key === 'site_platform_ambiguous' || i.key === 'goal') &&
          i.status === 'Unclear')),
  );
  const allowContentOptionShortcut =
    (!contentOwnerConfirmed && !targetItem) || targetIsContent;

  const extractedSegments: Array<{
    seg: SplitSegment;
    effectiveSeg: string;
    rawSegSpan: { start: number; end: number };
    claims: ExtractedClaim[];
    optionClaims: ExtractedReplyClaim[];
  }> = [];
  const unmatchedSegments: Array<{
    text: string;
    rawSpan: { start: number; end: number };
  }> = [];

  for (const seg of segments) {
    if (seg.isChatNoise || isGreetingOrFiller(seg.text) || isVagueOnlySegment(seg.text)) {
      continue;
    }

    // Strip leading filler like "Sounds good, May 22" so the remaining concrete part parses cleanly.
    const effectiveSeg = seg.text.replace(LEADING_NON_ANSWER_PREFIX, '').trim();
    if (!effectiveSeg) {
      continue;
    }

    const rawSegSpan = replyIndex.mapNormRangeToRaw(seg.start, seg.end);
    const rawSegText = rawReplyText.slice(rawSegSpan.start, rawSegSpan.end);
    const baseClaims: ExtractedClaim[] = seg.uncertainSplit
      ? [
          {
            cardId: 'features',
            key: `uncertain_split:reply:${replyNumber}:${seg.start}`,
            text: `Unclear scope split: "${seg.text}"`,
            status: 'Unclear',
            quote: rawSegText,
            reason:
              'Ambiguous negation scope — confirm whether exclusion applies to all items or only the first',
            resolvesKeys: [],
          },
        ]
      : extractClaimsFromSegment(effectiveSeg, {
          mode: 'reply',
          hasConfirmedExplicitDate: false,
          referenceDate: options?.referenceDate,
          customVagueWords: options?.customVagueWords,
        });

    const optionClaims: ExtractedReplyClaim[] = [];
    const cleanedSeg = trimPunctuation(effectiveSeg);
    const hasMultiListPattern =
      (/\([abcd]\)/i.test(cleanedSeg) &&
        /\([abcd]\)/i.test(cleanedSeg.replace(/\([abcd]\)/i, ''))) ||
      /\boption\s*[abcd]\s*(?:or|\/|,)\s*(?:option\s*)?[abcd]\b/i.test(cleanedSeg) ||
      /\b1\s*[abcd]\s*(?:or|\/)\s*1?\s*[abcd]\b/i.test(cleanedSeg);
    const hasExplicitGoalCode = EXPLICIT_GOAL_1_OPTION_PATTERN.test(cleanedSeg);

    const shouldTryGoalOptions =
      !hasMultiListPattern &&
      !baseClaims.some((c) => c.cardId === 'goal') &&
      (targetIsGoal ||
        (!targetItem &&
          hasOpenGoalPlatform &&
          (hasExplicitGoalCode ||
            !EXPLICIT_CONTENT_CUE.test(cleanedSeg) ||
            OPTION_D_GOAL_PATTERN.test(effectiveSeg))));

    if (shouldTryGoalOptions) {
      for (const spec of GOAL_OPTION_SPECS) {
        const matchedOpt = spec.pattern.exec(effectiveSeg);
        if (matchedOpt) {
          optionClaims.push({
            cardId: 'goal',
            key: spec.key,
            text: spec.text,
            status: spec.status,
            scopeTag: spec.scopeTag,
            quote: trimPunctuation(matchedOpt[1]),
            reason: spec.reason,
            segmentText: seg.text,
            segmentRawSpan: rawSegSpan,
            resolvesKeys: spec.resolvesKeys,
          });
          break;
        }
      }
    }

    const useExplicitQuestion2Content =
      hasOpenGoalPlatform && !targetIsContent && !targetItem;

    if (
      allowContentOptionShortcut &&
      !baseClaims.some((c) => c.key === 'content_owner') &&
      (!useExplicitQuestion2Content || EXPLICIT_CONTENT_CUE.test(cleanedSeg))
    ) {
      const isOptionEligible =
        targetIsContent ||
        STANDALONE_OPTION_CODE.test(cleanedSeg) ||
        /\b(?:option\s*[abc]|[12]\s*[abc])\b/i.test(cleanedSeg) ||
        ((/\b(?:content|copy|text|photos?|images?|branding)\b/i.test(cleanedSeg) ||
          EXPLICIT_CONTENT_CUE.test(cleanedSeg)) &&
          !/\bpages?:/i.test(cleanedSeg));

      if ((isOptionEligible || targetIsContent) && !hasMultiListPattern) {
        const patA = useExplicitQuestion2Content
          ? OPTION_2_A_CLIENT_CONTENT
          : OPTION_A_CLIENT_CONTENT;
        const patB = useExplicitQuestion2Content
          ? OPTION_2_B_BUILDER_CONTENT
          : OPTION_B_BUILDER_CONTENT;
        const patC = useExplicitQuestion2Content
          ? OPTION_2_C_UNDECIDED_CONTENT
          : OPTION_C_UNDECIDED_CONTENT;
        const matchA = patA.exec(effectiveSeg);
        const matchB = patB.exec(effectiveSeg);
        const matchC = patC.exec(effectiveSeg);
        if (matchA) {
          optionClaims.push({
            cardId: 'content',
            key: 'content_owner',
            text: 'Client provides copy/content or assets',
            status: 'Confirmed',
            scopeTag: 'Included',
            quote: trimPunctuation(matchA[1]),
            segmentText: seg.text,
            segmentRawSpan: rawSegSpan,
            resolvesKeys: ['content_owner'],
          });
        } else if (matchB) {
          optionClaims.push({
            cardId: 'content',
            key: 'content_owner',
            text: 'Builder writes or sources content',
            status: 'Confirmed',
            scopeTag: 'Included',
            quote: trimPunctuation(matchB[1]),
            segmentText: seg.text,
            segmentRawSpan: rawSegSpan,
            resolvesKeys: ['content_owner'],
          });
        } else if (matchC) {
          optionClaims.push({
            cardId: 'content',
            key: 'content_owner',
            text: 'Content ownership not decided yet',
            status: 'Unclear',
            quote: trimPunctuation(matchC[1]),
            reason: 'Client marked content ownership undecided',
            segmentText: seg.text,
            segmentRawSpan: rawSegSpan,
            resolvesKeys: [],
          });
        }
      }
    }

    if (baseClaims.length === 0 && optionClaims.length === 0) {
      unmatchedSegments.push({ text: seg.text, rawSpan: rawSegSpan });
      continue;
    }

    extractedSegments.push({
      seg,
      effectiveSeg,
      rawSegSpan,
      claims: baseClaims,
      optionClaims,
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
      (replyHasConfirmedExplicitDate || existingHasConfirmedExplicitDate) &&
      !entry.seg.uncertainSplit
        ? entry.claims.filter(
            (c) => c.reason !== 'Relative weekday/window without calendar date',
          )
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
    for (const opt of entry.optionClaims) {
      claims.push(opt);
    }
  }

  // Optional 1-click user-targeted clarification when the user picked an open item directly.
  if (claims.length === 0 && options?.targetItemId && unmatchedSegments.length > 0) {
    const targetItem = analysis.items.find((i) => i.id === options.targetItemId);
    if (targetItem && targetItem.status !== 'Confirmed') {
      const firstUnmatched = unmatchedSegments.shift()!;
      const candidateQuote = trimPunctuation(firstUnmatched.text);
      const polarity = classifyPolarity(candidateQuote, candidateQuote.length);
      const isGoalTarget = targetItem.cardId === 'goal';
      const baseLabel = isGoalTarget
        ? 'Project goal'
        : targetItem.key?.startsWith('vague:')
          ? 'Clarification'
          : targetItem.text.split(':')[0];
      claims.push({
        cardId: targetItem.cardId,
        key: isGoalTarget ? 'goal' : (targetItem.key ?? targetItem.id),
        text: `${baseLabel}: ${candidateQuote}`,
        status: polarity.status,
        scopeTag: polarity.scopeTag,
        quote: candidateQuote,
        reason: polarity.reason,
        segmentText: firstUnmatched.text,
        segmentRawSpan: firstUnmatched.rawSpan,
        resolvesKeys: isGoalTarget
          ? ['goal', 'site_platform_ambiguous']
          : targetItem.key
            ? [targetItem.key]
            : [],
        fromTargetFallback: true,
      });
    }
  }

  const removedIds = new Set<string>();
  const confirmedByKey = new Map<string, BriefItem[]>();
  for (const item of analysis.items) {
    if (item.status === 'Confirmed' && item.provenance !== 'builder' && item.key) {
      const bucket = confirmedByKey.get(item.key) ?? [];
      bucket.push(item);
      confirmedByKey.set(item.key, bucket);
    }
  }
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
      const keyBucket = claim.key ? confirmedByKey.get(claim.key) : undefined;
      const conflictingExisting = keyBucket?.find(
        (existing) =>
          !removedIds.has(existing.id) &&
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

      // Skip identical restated claims from earlier messages (or non-repeatable claims within this reply).
      const isRepeatableQuoteKey =
        claim.key.startsWith('vague:') ||
        claim.key === 'deadline_date' ||
        claim.key === 'deadline_cap';
      const alreadyConfirmedSame = keyBucket?.some(
        (existing) =>
          !removedIds.has(existing.id) &&
          (!isRepeatableQuoteKey || existing.sourceMessageId !== replyMessage.id) &&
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
      for (const existing of analysis.items) {
        if (removedIds.has(existing.id)) {
          continue;
        }
        const isBuilderOverride =
          existing.provenance === 'builder' &&
          (existing.key === claim.key ||
            (isIncluded &&
              existing.key !== undefined &&
              claim.resolvesKeys.includes(existing.key)) ||
            (options?.targetItemId === existing.id &&
              existing.cardId === claim.cardId));
        if (existing.status === 'Confirmed' && !isBuilderOverride) {
          continue;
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
          removedIds.add(existing.id);
          replacedIds.push(existing.id);
        }
      }
    } else if (effectiveStatus === 'Unclear' && claim.key === 'content_owner') {
      removedIds.add('missing-content');
    } else if (
      effectiveStatus === 'Unclear' &&
      claim.cardId === 'goal' &&
      (options?.targetItemId || claim.key === 'goal')
    ) {
      for (const existing of analysis.items) {
        if (removedIds.has(existing.id)) {
          continue;
        }
        const shouldReplace =
          existing.id === 'missing-goal' ||
          (existing.status === 'Unclear' &&
            (existing.id === options?.targetItemId ||
              existing.key === 'site_platform_ambiguous'));
        if (shouldReplace) {
          removedIds.add(existing.id);
          if (existing.id !== 'missing-goal') {
            replacedIds.push(existing.id);
          }
        }
      }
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
    if (effectiveStatus === 'Confirmed' && newItem.key) {
      const bucket = confirmedByKey.get(newItem.key) ?? [];
      bucket.push(newItem);
      confirmedByKey.set(newItem.key, bucket);
    }
    if (effectiveStatus === 'Confirmed') {
      resolvedItemIds.push(...replacedIds, newItemId);
      if (effectiveScopeTag === 'Included') {
        settledCards.add(claim.cardId);
      }
    }
  }

  // Auto-resolve uncertain_split items when the reply confirms all sub-features in the split
  const confirmedReplyItems = replyNewItems.filter((item) => item.status === 'Confirmed');
  if (confirmedReplyItems.length > 0) {
    const replyConfirmedKeys = new Set(
      confirmedReplyItems.map((item) => item.key).filter((k): k is string => Boolean(k)),
    );
    const allConfirmedKeys = new Set<string>(replyConfirmedKeys);
    for (const item of analysis.items) {
      if (!removedIds.has(item.id) && item.status === 'Confirmed' && item.key) {
        allConfirmedKeys.add(item.key);
      }
    }
    const conflictedKeys = new Set(addedConflicts.map((c) => c.key));

    for (const existing of analysis.items) {
      if (
        removedIds.has(existing.id) ||
        existing.status !== 'Unclear' ||
        !existing.key?.startsWith('uncertain_split:')
      ) {
        continue;
      }
      const splitKeys = extractUncertainSplitKeys(existing.quote ?? existing.text, options);
      const targetMatches = options?.targetItemId === existing.id;
      const allSplitKeysSettled =
        splitKeys.length > 0 &&
        splitKeys.some((k) => replyConfirmedKeys.has(k)) &&
        splitKeys.every((k) => allConfirmedKeys.has(k) && !conflictedKeys.has(k));

      if (targetMatches || allSplitKeysSettled) {
        removedIds.add(existing.id);
        resolvedItemIds.push(existing.id);
        const targetRepl =
          confirmedReplyItems.find((item) => item.key && splitKeys.includes(item.key)) ??
          confirmedReplyItems[0];
        coverageRemap.set(existing.id, targetRepl.id);
      }
    }
  }

  const mergedReplyItems = mergeRepeatedQuotes(replyNewItems, replyIndex);
  const survivingMergedIds = new Set(mergedReplyItems.map((i) => i.id));
  const droppedReplyIds = replyNewItems
    .filter((i) => !survivingMergedIds.has(i.id))
    .map((i) => i.id);
  const firstSurvivingByKey = new Map<string, string>();
  for (const mItem of mergedReplyItems) {
    if (mItem.key && !firstSurvivingByKey.has(mItem.key)) {
      firstSurvivingByKey.set(mItem.key, mItem.id);
    }
  }
  const mergedDropRemap = new Map<string, string>();
  for (const dId of droppedReplyIds) {
    const orig = replyNewItems.find((i) => i.id === dId);
    const replacement =
      (orig?.key ? firstSurvivingByKey.get(orig.key) : undefined) ??
      mergedReplyItems[0]?.id;
    if (replacement) mergedDropRemap.set(dId, replacement);
  }
  const confirmedMergedIds = new Set(
    mergedReplyItems.filter((i) => i.status === 'Confirmed').map((i) => i.id),
  );
  const effectiveSettledCards = new Set<CardId>();
  for (const cardId of settledCards) {
    const hadNewItems = mergedReplyItems.some((i) => i.cardId === cardId);
    const hasConfirmedItem = mergedReplyItems.some(
      (i) => i.cardId === cardId && confirmedMergedIds.has(i.id),
    );
    if (!hadNewItems || hasConfirmedItem) {
      effectiveSettledCards.add(cardId);
    }
  }
  const filteredResolvedIds = resolvedItemIds.filter(
    (id) => !id.startsWith('item-reply-') || confirmedMergedIds.has(id),
  );
  const nextItems = [
    ...analysis.items.filter((item) => !removedIds.has(item.id)),
    ...mergedReplyItems,
  ];

  let updatedCards = analysis.cards;
  if (effectiveSettledCards.size > 0) {
    updatedCards = { ...analysis.cards };
    for (const cardId of effectiveSettledCards) {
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
    coverageRemap.size > 0 || mergedDropRemap.size > 0
      ? analysis.coverage.map((seg) => ({
          ...seg,
          linkedItemIds: Array.from(
            new Set(
              seg.linkedItemIds.map((id) => {
                const mapped = coverageRemap.get(id) ?? id;
                return mergedDropRemap.get(mapped) ?? mapped;
              }),
            ),
          ),
        }))
      : analysis.coverage;

  const outcome: ReplyUpdateOutcome = {
    replyMessage,
    ignoredAsVague: false,
    resolvedItemIds: filteredResolvedIds,
    addedConflicts,
    unmatchedSegments: unmatchedSegments.map((u) => u.text),
  };

  const quoteSnippet = trimmed.length > 90 ? `${trimmed.slice(0, 87)}...` : trimmed;
  const ledgerEntry: ReplyLedgerEntry = {
    id: `ledger-${replyMessage.id}`,
    replyNumber,
    messageId: replyMessage.id,
    label: replyMessage.label,
    quoteSnippet,
    ignoredAsVague: false,
    settledItems: mergedReplyItems
      .filter((i) => i.status === 'Confirmed')
      .map((i) => ({
        itemId: i.id,
        text: i.text,
        cardId: i.cardId,
        scopeTag: i.scopeTag,
        quote: i.quote,
      })),
    conflictsOpened: addedConflicts.map((c) => ({
      conflictId: c.id,
      summary: c.summary,
      resolvedAction: c.resolvedAction,
    })),
  };

  return recomputeAnalysis({
    ...analysis,
    messages: allMessages,
    cards: updatedCards,
    items: nextItems,
    coverage: updatedCoverage,
    conflicts: [...analysis.conflicts, ...addedConflicts],
    lastReplyOutcome: outcome,
    replyLedger: [...(analysis.replyLedger ?? []), ledgerEntry],
  });
}
