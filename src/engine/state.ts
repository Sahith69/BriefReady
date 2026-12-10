import { recomputeAnalysis } from './blockers.ts';
import { extractClaimsFromSegment } from './extract.ts';
import { createSourceIndex, resolveQuoteSpan } from './quotes.ts';
import { classifyPolarity } from './rules.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  ChecklistItem,
  PointStatus,
  ScopeTag,
} from './types.ts';

export interface ItemPatch {
  text?: string;
  status?: PointStatus;
  scopeTag?: ScopeTag;
}

let userChecklistCounter = 0;

function nextUserChecklistId(): string {
  userChecklistCounter += 1;
  return `chk-user-${userChecklistCounter}`;
}

/**
 * Edits or relabels a single brief item. Any change to text, status, or scopeTag
 * marks provenance as 'builder' and clears stale client quote/span evidence so
 * builder overrides cannot pass as verbatim client quotes.
 */
export function updateBriefItem(
  analysis: BriefAnalysis,
  itemId: string,
  patch: ItemPatch,
): BriefAnalysis {
  const items: BriefItem[] = analysis.items.map((item) => {
    if (item.id !== itemId) {
      return item;
    }

    const textChanged = patch.text !== undefined && patch.text !== item.text;
    const statusChanged = patch.status !== undefined && patch.status !== item.status;
    const scopeTagChanged =
      patch.scopeTag !== undefined && patch.scopeTag !== item.scopeTag;
    const overriddenByBuilder = textChanged || statusChanged || scopeTagChanged;

    if (!overriddenByBuilder) {
      return item;
    }

    const nextStatus = patch.status ?? item.status;
    const nextScopeTag =
      nextStatus === 'Confirmed'
        ? (patch.scopeTag ?? item.scopeTag ?? 'Included')
        : (patch.scopeTag !== undefined ? patch.scopeTag : item.scopeTag);

    return {
      ...item,
      text: patch.text ?? item.text,
      status: nextStatus,
      scopeTag: nextScopeTag,
      provenance: 'builder',
      quote: undefined,
      span: undefined,
      ambiguousMatches: nextStatus === 'Confirmed' ? undefined : item.ambiguousMatches,
    };
  });

  return recomputeAnalysis({ ...analysis, items });
}

/**
 * Resolves a duplicate-phrase Unclear item when the user picks one specific
 * highlight occurrence from `ambiguousMatches`.
 */
export function resolveAmbiguousMatch(
  analysis: BriefAnalysis,
  itemId: string,
  matchIndex: number,
): BriefAnalysis {
  const items: BriefItem[] = analysis.items.map((item) => {
    if (item.id !== itemId || !item.ambiguousMatches?.length) {
      return item;
    }
    const chosen = item.ambiguousMatches[matchIndex];
    if (!chosen) {
      return item;
    }

    const quoteUnclear =
      item.quote !== undefined &&
      classifyPolarity(item.quote, item.quote.length).status === 'Unclear';

    let chosenPolarityStatus: PointStatus = 'Confirmed';
    let chosenScopeTag: ScopeTag = item.scopeTag ?? 'Included';
    let chosenReason = 'User selected intended occurrence';

    const msgText = analysis.messages.find(
      (m) => m.id === item.sourceMessageId,
    )?.text;
    if (msgText) {
      const beforeChosen = msgText.slice(0, chosen.start);
      const afterChosen = msgText.slice(chosen.start);
      const sentStartMatch = /[^.!?\n]*$/.exec(beforeChosen);
      const sentEndMatch = /^[^.!?\n]*/.exec(afterChosen);
      const localSentence = `${sentStartMatch?.[0] ?? ''}${sentEndMatch?.[0] ?? ''}`;
      const localOffset = (sentStartMatch?.[0] ?? '').length;
      const polarity = classifyPolarity(localSentence, localOffset);
      chosenPolarityStatus = polarity.status;
      if (polarity.scopeTag) {
        chosenScopeTag = polarity.scopeTag;
      }
      if (polarity.status === 'Unclear' && polarity.reason) {
        chosenReason = polarity.reason;
      }
    }

    const staysUnclear =
      Boolean(item.key?.startsWith('vague:')) ||
      item.key === 'deadline_date' ||
      Boolean(item.reason?.startsWith('Tentative')) ||
      quoteUnclear ||
      chosenPolarityStatus === 'Unclear';

    return {
      ...item,
      span: chosen,
      ambiguousMatches: undefined,
      status: staysUnclear ? 'Unclear' : 'Confirmed',
      scopeTag: staysUnclear ? undefined : chosenScopeTag,
      reason: staysUnclear
        ? (chosenPolarityStatus === 'Unclear' ? chosenReason : item.reason)
        : 'User selected intended occurrence',
    };
  });

  return recomputeAnalysis({ ...analysis, items });
}

/**
 * Sets or clears a quarantined builder working guess on one scope card.
 * Guesses never enter Confirmed facts and automatically generate confirm questions.
 */
export function setCardBuilderGuess(
  analysis: BriefAnalysis,
  cardId: CardId,
  guessText: string,
): BriefAnalysis {
  const trimmed = guessText.trim();
  const cards = {
    ...analysis.cards,
    [cardId]: {
      ...analysis.cards[cardId],
      builderGuess: trimmed || undefined,
    },
  };

  return recomputeAnalysis({ ...analysis, cards });
}

/**
 * Resolves a contradictory reply conflict explicitly chosen by the user.
 */
export function resolveScopeConflict(
  analysis: BriefAnalysis,
  conflictId: string,
  action: 'kept_original' | 'adopted_reply' | 'marked_unclear',
): BriefAnalysis {
  const conflict = analysis.conflicts.find((c) => c.id === conflictId);
  if (!conflict) {
    return analysis;
  }

  const conflicts = analysis.conflicts.map((c) =>
    c.id === conflictId ? { ...c, resolvedAction: action } : c,
  );

  if (action === 'kept_original') {
    return recomputeAnalysis({ ...analysis, conflicts });
  }

  const origMsgLabel =
    analysis.messages.find((m) => m.id === conflict.originalMessageId)?.label ??
    conflict.originalMessageId;
  const replyMsg = analysis.messages.find((m) => m.id === conflict.replyMessageId);
  const replyMsgLabel = replyMsg?.label ?? conflict.replyMessageId;

  if (action === 'marked_unclear') {
    const items: BriefItem[] = analysis.items.map((item) =>
      item.id === conflict.originalItemId
        ? {
            ...item,
            status: 'Unclear',
            scopeTag: undefined,
            reason: `Conflicting client statements (${origMsgLabel} vs. ${replyMsgLabel}) — clarify with client`,
          }
        : item,
    );
    const checklist = analysis.checklist.filter(
      (c) =>
        c.editedFromItemId !== `chk-${conflict.originalItemId}` &&
        c.editedFromItemId !== conflict.originalItemId,
    );
    return recomputeAnalysis({ ...analysis, items, checklist, conflicts });
  }

  const replyRes = replyMsg
    ? resolveQuoteSpan(
        createSourceIndex(replyMsg.text, replyMsg.id),
        conflict.replyQuote,
        replyMsg.id,
      )
    : undefined;
  const exactReplyQuote =
    replyMsg && replyRes?.matched && replyRes.span
      ? replyMsg.text.slice(replyRes.span.start, replyRes.span.end)
      : conflict.replyQuote;

  const extracted = extractClaimsFromSegment(conflict.replyQuote, {
    mode: 'reply',
    hasConfirmedExplicitDate: true,
  });
  let adoptedClaim =
    extracted.find((c) => c.key === conflict.key) ??
    extracted.find((c) => c.cardId === conflict.cardId);

  if (!adoptedClaim && conflict.key === 'content_owner') {
    if (/(?:^|\s)(?:\(a\)|option\s*a|1\s*a)\b/i.test(conflict.replyQuote)) {
      adoptedClaim = {
        cardId: 'content',
        key: 'content_owner',
        text: 'Client provides copy/content or assets',
        status: 'Confirmed',
        scopeTag: 'Included',
        quote: exactReplyQuote,
        resolvesKeys: ['content_owner'],
      };
    } else if (/(?:^|\s)(?:\(b\)|option\s*b|1\s*b)\b/i.test(conflict.replyQuote)) {
      adoptedClaim = {
        cardId: 'content',
        key: 'content_owner',
        text: 'Builder writes or sources content',
        status: 'Confirmed',
        scopeTag: 'Included',
        quote: exactReplyQuote,
        resolvesKeys: ['content_owner'],
      };
    }
  }

  const items: BriefItem[] = analysis.items.map((item) => {
    if (item.id !== conflict.originalItemId) {
      return item;
    }
    return {
      ...item,
      text: adoptedClaim?.text ?? item.text,
      status: 'Confirmed',
      scopeTag: adoptedClaim?.scopeTag ?? item.scopeTag ?? 'Included',
      provenance: 'reply',
      quote: exactReplyQuote,
      span: replyRes?.matched ? replyRes.span : undefined,
      ambiguousMatches: replyRes?.matched ? replyRes.ambiguousMatches : undefined,
      sourceMessageId: conflict.replyMessageId,
      reason: `Adopted from ${replyMsgLabel}`,
    };
  });

  const checklist = analysis.checklist.filter(
    (c) =>
      c.editedFromItemId !== `chk-${conflict.originalItemId}` &&
      c.editedFromItemId !== conflict.originalItemId,
  );

  return recomputeAnalysis({ ...analysis, items, checklist, conflicts });
}

export function toggleChecklistItem(
  analysis: BriefAnalysis,
  checklistId: string,
): BriefAnalysis {
  return {
    ...analysis,
    checklist: analysis.checklist.map((item) =>
      item.id === checklistId ? { ...item, checked: !item.checked } : item,
    ),
  };
}

export function editChecklistItem(
  analysis: BriefAnalysis,
  checklistId: string,
  text: string,
): BriefAnalysis {
  const trimmed = text.trim();
  if (!trimmed) {
    return analysis;
  }

  return {
    ...analysis,
    checklist: analysis.checklist.map((item) =>
      item.id === checklistId
        ? {
            ...item,
            id: item.id.startsWith('chk-user-') ? item.id : nextUserChecklistId(),
            text: trimmed,
            provenance: 'builder',
            quote: undefined,
            editedFromItemId: item.editedFromItemId ?? item.id,
          }
        : item,
    ),
  };
}

export function addChecklistItem(
  analysis: BriefAnalysis,
  cardId: CardId,
  text: string,
): BriefAnalysis {
  const trimmed = text.trim();
  if (!trimmed) {
    return analysis;
  }

  const newItem: ChecklistItem = {
    id: nextUserChecklistId(),
    cardId,
    text: trimmed,
    checked: false,
    status: 'To be confirmed',
    provenance: 'builder',
  };

  return {
    ...analysis,
    checklist: [...analysis.checklist, newItem],
  };
}

export function removeChecklistItem(
  analysis: BriefAnalysis,
  checklistId: string,
): BriefAnalysis {
  return {
    ...analysis,
    checklist: analysis.checklist.filter((item) => item.id !== checklistId),
  };
}
