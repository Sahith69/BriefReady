import { recomputeAnalysis } from './blockers.ts';
import { extractClaimsFromSegment } from './extract.ts';
import { createSourceIndex, normalizeWithMap, resolveQuoteSpan } from './quotes.ts';
import { VAGUE_PROMPT_BY_KEY } from './lexicon.ts';
import {
  EXPLICIT_DATE_PATTERN,
  VAGUE_TERMS,
  classifyPolarity,
  inspectExplicitDate,
  segmentMessage,
} from './rules.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  ChecklistItem,
  ConflictResolutionAction,
  ConflictResolutionRecord,
  EditLintKind,
  KeptLintWarningRecord,
  PointStatus,
  ScopeTag,
} from './types.ts';

export interface ItemPatch {
  text?: string;
  status?: PointStatus;
  scopeTag?: ScopeTag;
}

function nextUserChecklistId(checklist: ChecklistItem[]): string {
  let maxId = 0;
  for (const row of checklist) {
    const m = /^chk-user-(\d+)$/.exec(row.id);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (n > maxId) {
        maxId = n;
      }
    }
  }
  return `chk-user-${maxId + 1}`;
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
  const idRemap = new Map<string, string>();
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
        : undefined;
    const nextId =
      item.id.startsWith('missing-') && nextStatus !== 'Missing'
        ? `edited-${item.id}`
        : item.id;
    if (nextId !== item.id) {
      idRemap.set(item.id, nextId);
    }

    return {
      ...item,
      id: nextId,
      text: patch.text ?? item.text,
      status: nextStatus,
      scopeTag: nextScopeTag,
      provenance: 'builder',
      quote: undefined,
      span: undefined,
      ambiguousMatches: undefined,
    };
  });

  const coverage =
    idRemap.size > 0
      ? analysis.coverage.map((seg) => ({
          ...seg,
          linkedItemIds: seg.linkedItemIds.map((id) => idRemap.get(id) ?? id),
        }))
      : analysis.coverage;

  return recomputeAnalysis({ ...analysis, items, coverage });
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

    const msgText = analysis.messages.find(
      (m) => m.id === item.sourceMessageId,
    )?.text;
    const chosenQuote = msgText
      ? msgText.slice(chosen.start, chosen.end)
      : item.quote;

    const quoteUnclear =
      chosenQuote !== undefined &&
      classifyPolarity(chosenQuote, 0).status === 'Unclear';

    let chosenPolarityStatus: PointStatus = 'Confirmed';
    let chosenScopeTag: ScopeTag = item.scopeTag ?? 'Included';
    let chosenReason = 'User selected intended occurrence';

    if (msgText) {
      const normMap = normalizeWithMap(msgText, true);
      const chosenNormStart = Math.max(
        0,
        normMap.startMap.findIndex((rawIdx) => rawIdx >= chosen.start),
      );
      const segs = segmentMessage(normMap.normalized);
      const enclosingSeg = segs.find(
        (s) => chosenNormStart >= s.start && chosenNormStart < s.end,
      );
      if (enclosingSeg) {
        const rawLocalOffset = Math.max(0, chosenNormStart - enclosingSeg.start);
        const leadingNegMatch = /^(?:no|not|without|skip|exclude|omit|drop|never)\s+/i.exec(
          chosenQuote ?? '',
        );
        const localOffset = leadingNegMatch
          ? rawLocalOffset + leadingNegMatch[0].length
          : rawLocalOffset;
        const polarity = classifyPolarity(enclosingSeg.text, localOffset);
        chosenPolarityStatus = polarity.status;
        if (polarity.scopeTag) {
          chosenScopeTag = polarity.scopeTag;
        }
        if (polarity.status === 'Unclear' && polarity.reason) {
          chosenReason = polarity.reason;
        }
      }
    }

    const isVagueKey = Boolean(item.key?.startsWith('vague:'));
    const extractedDateToken =
      chosenQuote !== undefined ? EXPLICIT_DATE_PATTERN.exec(chosenQuote)?.[0] : undefined;
    const explicitCalendarDate = Boolean(extractedDateToken);
    const dateInspection =
      item.key === 'deadline_date' && extractedDateToken
        ? inspectExplicitDate(extractedDateToken)
        : undefined;
    const dateRejectedByValidation = Boolean(
      dateInspection &&
        (!dateInspection.isValid ||
          dateInspection.isPast ||
          dateInspection.isAmbiguousOrder),
    );
    if (dateRejectedByValidation && dateInspection?.reason) {
      chosenReason = dateInspection.reason;
    }
    const staysUnclear =
      isVagueKey ||
      (item.key === 'deadline_date' && !explicitCalendarDate) ||
      dateRejectedByValidation ||
      Boolean(item.reason?.startsWith('Tentative')) ||
      quoteUnclear ||
      chosenPolarityStatus === 'Unclear';

    const vaguePrompt = isVagueKey && item.key
      ? (VAGUE_PROMPT_BY_KEY.get(item.key.toLowerCase()) ??
          VAGUE_TERMS.find(
            (t) => `vague:${t.term.toLowerCase()}` === item.key?.toLowerCase(),
          )?.questionPrompt)
      : undefined;

    return {
      ...item,
      quote: chosenQuote,
      span: chosen,
      ambiguousMatches: undefined,
      status: staysUnclear ? 'Unclear' : 'Confirmed',
      scopeTag: staysUnclear ? undefined : chosenScopeTag,
      reason: staysUnclear
        ? (vaguePrompt ??
            (chosenPolarityStatus === 'Unclear'
              ? chosenReason
              : item.reason?.startsWith('Repeated phrase')
                ? undefined
                : item.reason))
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
  const hasContent = guessText.trim().length > 0;
  const cards = {
    ...analysis.cards,
    [cardId]: {
      ...analysis.cards[cardId],
      builderGuess: hasContent ? guessText : undefined,
    },
  };

  return recomputeAnalysis({ ...analysis, cards });
}

function appendConflictResolution<
  T extends {
    resolvedAction?: ConflictResolutionAction;
    resolutionHistory?: ConflictResolutionRecord[];
  },
>(entry: T, action: ConflictResolutionAction, decidedAt: string): T {
  const existing =
    entry.resolutionHistory ??
    (entry.resolvedAction
      ? [{ action: entry.resolvedAction, decidedAt }]
      : []);
  const last = existing[existing.length - 1];
  const nextHistory =
    last?.action === action ? existing : [...existing, { action, decidedAt }];
  return {
    ...entry,
    resolvedAction: action,
    resolutionHistory: nextHistory,
  };
}

function syncLedgerConflictResolution(
  ledger: BriefAnalysis['replyLedger'],
  conflictId: string,
  action: ConflictResolutionAction,
  decidedAt: string,
): BriefAnalysis['replyLedger'] {
  if (!ledger || ledger.length === 0) {
    return ledger;
  }
  const clientInformed = action !== 'kept_original';
  return ledger.map((entry) => ({
    ...entry,
    conflictsOpened: entry.conflictsOpened.map((c) =>
      c.conflictId === conflictId
        ? {
            ...appendConflictResolution(c, action, decidedAt),
            clientInformed,
            ...(clientInformed ? { clientInformedAt: decidedAt } : { clientInformedAt: undefined }),
          }
        : c,
    ),
  }));
}

/**
 * Resolves a contradictory reply conflict explicitly chosen by the user while
 * preserving the chronological resolution audit trail.
 */
export function resolveScopeConflict(
  analysis: BriefAnalysis,
  conflictId: string,
  action: ConflictResolutionAction,
  options?: { decidedAt?: string },
): BriefAnalysis {
  const conflict = analysis.conflicts.find((c) => c.id === conflictId);
  if (!conflict) {
    return analysis;
  }

  const decidedAt = options?.decidedAt ?? new Date().toISOString();
  const conflicts = analysis.conflicts.map((c) => {
    if (c.id !== conflictId) return c;
    const updated = appendConflictResolution(c, action, decidedAt);
    if (action === 'kept_original') {
      return {
        ...updated,
        confirmationDraft: `Earlier you noted "${c.originalQuote}". In your later message you said "${c.replyQuote}". Confirming we are keeping the original (${c.originalQuote})?`,
        clientInformed: false,
      };
    }
    return {
      ...updated,
      confirmationDraft: undefined,
      clientInformed: true,
    };
  });
  const replyLedger = syncLedgerConflictResolution(
    analysis.replyLedger,
    conflictId,
    action,
    decidedAt,
  );

  const checklistWithoutEditedOrigin = analysis.checklist.filter(
    (c) =>
      c.editedFromItemId !== `chk-${conflict.originalItemId}` &&
      c.editedFromItemId !== conflict.originalItemId,
  );

  if (action === 'kept_original') {
    const snapshot = conflict.originalItemSnapshot;
    const items = snapshot
      ? analysis.items.map((item) =>
          item.id === conflict.originalItemId ? { ...snapshot } : item,
        )
      : analysis.items;
    return recomputeAnalysis({
      ...analysis,
      items,
      checklist: checklistWithoutEditedOrigin,
      conflicts,
      replyLedger,
    });
  }

  const origMsgLabel =
    analysis.messages.find((m) => m.id === conflict.originalMessageId)?.label ??
    conflict.originalMessageId;
  const replyMsg = analysis.messages.find((m) => m.id === conflict.replyMessageId);
  const replyMsgLabel = replyMsg?.label ?? conflict.replyMessageId;

  if (action === 'marked_unclear') {
    const snapshot = conflict.originalItemSnapshot;
    const items: BriefItem[] = analysis.items.map((item) =>
      item.id === conflict.originalItemId
        ? {
            ...item,
            text: snapshot?.text ?? item.text,
            provenance: snapshot?.provenance ?? item.provenance,
            quote: snapshot?.quote ?? item.quote,
            span: snapshot?.span ?? item.span,
            sourceMessageId: conflict.originalMessageId,
            status: 'Unclear',
            scopeTag: undefined,
            reason: `Conflicting client statements (${origMsgLabel} vs. ${replyMsgLabel}) — clarify with client`,
          }
        : item,
    );
    return recomputeAnalysis({
      ...analysis,
      items,
      checklist: checklistWithoutEditedOrigin,
      conflicts,
      replyLedger,
    });
  }

  const replyRes = replyMsg
    ? resolveQuoteSpan(
        createSourceIndex(replyMsg.text, replyMsg.id),
        conflict.replyQuote,
        replyMsg.id,
        conflict.replyQuote,
      )
    : undefined;
  const exactReplyQuote =
    replyMsg && replyRes?.matched && replyRes.span
      ? replyMsg.text.slice(replyRes.span.start, replyRes.span.end)
      : conflict.replyQuote;
  const isAmbiguousReply = (replyRes?.ambiguousMatches?.length ?? 0) > 1;

  const extracted = extractClaimsFromSegment(conflict.replyQuote, {
    mode: 'reply',
    hasConfirmedExplicitDate: true,
  });
  let adoptedClaim =
    extracted.find((c) => c.key === conflict.key) ??
    extracted.find((c) => c.cardId === conflict.cardId);

  if (!adoptedClaim && conflict.key === 'content_owner') {
    if (
      /(?:^|[\s,;])(?:2\s*a(?=$|[\s,.;:!?])|1\s*a(?=$|[\s,.;:!?])|\(a\)|option\s*a\b|a\s*[-–:]\s*(?:we|client|i)\b)/i.test(
        conflict.replyQuote,
      )
    ) {
      adoptedClaim = {
        cardId: 'content',
        key: 'content_owner',
        text: 'Client provides copy/content or assets',
        status: 'Confirmed',
        scopeTag: 'Included',
        quote: exactReplyQuote,
        resolvesKeys: ['content_owner'],
      };
    } else if (
      /(?:^|[\s,;])(?:2\s*b(?=$|[\s,.;:!?])|1\s*b(?=$|[\s,.;:!?])|\(b\)|option\s*b\b|b\s*[-–:]\s*(?:you|builder)\b)/i.test(
        conflict.replyQuote,
      )
    ) {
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
      status: isAmbiguousReply ? 'Unclear' : 'Confirmed',
      scopeTag: isAmbiguousReply
        ? undefined
        : (adoptedClaim?.scopeTag ?? conflict.originalItemSnapshot?.scopeTag ?? item.scopeTag ?? 'Included'),
      provenance: 'reply',
      quote: exactReplyQuote,
      span: replyRes?.matched ? replyRes.span : undefined,
      ambiguousMatches: replyRes?.matched ? replyRes.ambiguousMatches : undefined,
      sourceMessageId: conflict.replyMessageId,
      reason: isAmbiguousReply
        ? `Repeated phrase "${exactReplyQuote}" in ${replyMsgLabel} — pick which one`
        : `Adopted from ${replyMsgLabel}`,
    };
  });

  const clearedDismissals = analysis.dismissedChecklistSourceIds
    ? analysis.dismissedChecklistSourceIds.filter(
        (id) =>
          id !== conflict.originalItemId &&
          id !== `chk-${conflict.originalItemId}` &&
          id !== `chk-tbc-${conflict.originalItemId}`,
      )
    : undefined;

  return recomputeAnalysis({
    ...analysis,
    items,
    checklist: checklistWithoutEditedOrigin,
    conflicts,
    replyLedger,
    ...(clearedDismissals !== undefined
      ? { dismissedChecklistSourceIds: clearedDismissals }
      : {}),
  });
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
            id: item.id.startsWith('chk-user-')
              ? item.id
              : nextUserChecklistId(analysis.checklist),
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
    id: nextUserChecklistId(analysis.checklist),
    cardId,
    kind: cardId === 'deadline' ? 'constraint' : 'deliverable',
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
  const target = analysis.checklist.find((item) => item.id === checklistId);
  const dismissalSourceId =
    target?.editedFromItemId ??
    (target && !target.id.startsWith('chk-user-') ? target.id : undefined);
  const dismissedChecklistSourceIds =
    dismissalSourceId &&
    !analysis.dismissedChecklistSourceIds?.includes(dismissalSourceId)
      ? [...(analysis.dismissedChecklistSourceIds ?? []), dismissalSourceId]
      : analysis.dismissedChecklistSourceIds;

  return {
    ...analysis,
    checklist: analysis.checklist.filter((item) => item.id !== checklistId),
    ...(dismissedChecklistSourceIds ? { dismissedChecklistSourceIds } : {}),
  };
}

/**
 * Persists a user's explicit "Keep anyway" acknowledgment of lint warnings so
 * the decision survives edits/reloads, appears in audit trails, and exports cleanly.
 */
export function recordKeptLintWarning(
  analysis: BriefAnalysis,
  entry: {
    cardId: CardId;
    itemId?: string;
    sourceLabel?: string;
    editText: string;
    warningKinds: EditLintKind[];
    summary: string;
    keptAt?: string;
  },
): BriefAnalysis {
  const editText = entry.editText.trim();
  if (!editText || entry.warningKinds.length === 0) {
    return analysis;
  }

  const existing = analysis.keptLintWarnings ?? [];
  const keptAt = entry.keptAt ?? new Date().toISOString();
  const normalizedEdit = editText.toLowerCase();
  const kindsSignature = [...entry.warningKinds].sort().join(',');

  const existingIdx = existing.findIndex(
    (rec) =>
      rec.cardId === entry.cardId &&
      (rec.itemId ?? '') === (entry.itemId ?? '') &&
      rec.editText.toLowerCase() === normalizedEdit &&
      [...rec.warningKinds].sort().join(',') === kindsSignature,
  );

  if (existingIdx >= 0) {
    const next = existing.map((rec, idx) =>
      idx === existingIdx
        ? {
            ...rec,
            sourceLabel: entry.sourceLabel ?? rec.sourceLabel,
            summary: entry.summary,
            keptAt,
          }
        : rec,
    );
    return { ...analysis, keptLintWarnings: next };
  }

  let maxNum = 0;
  for (const rec of existing) {
    const m = /^kept-warn-(\d+)$/.exec(rec.id);
    if (m) {
      maxNum = Math.max(maxNum, Number.parseInt(m[1], 10));
    }
  }

  const record: KeptLintWarningRecord = {
    id: `kept-warn-${maxNum + 1}`,
    cardId: entry.cardId,
    ...(entry.itemId ? { itemId: entry.itemId } : {}),
    ...(entry.sourceLabel ? { sourceLabel: entry.sourceLabel } : {}),
    editText,
    warningKinds: [...entry.warningKinds],
    summary: entry.summary.trim(),
    keptAt,
  };

  return {
    ...analysis,
    keptLintWarnings: [...existing, record],
  };
}

const UNCERTAIN_SPLIT_NEG_PREFIX_RE =
  /^(no|skip|without|exclude|avoid|don't\s+(?:need|want|add)|do\s+not\s+(?:need|want|add))\s+/i;

/**
 * Resolves an ambiguous negation split ("No X and Y" / "Skip X or Y") by
 * confirming it as one excluded clause, converting its uncertain_split placeholder
 * into Confirmed · Excluded items and updating coverage and blockers.
 */
export function resolveUncertainSplit(
  analysis: BriefAnalysis,
  targetId: string,
): BriefAnalysis {
  const segById = analysis.coverage.find((s) => s.id === targetId);
  const uncertainItem = analysis.items.find(
    (item) =>
      Boolean(item.key?.startsWith('uncertain_split:')) &&
      (item.id === targetId || (segById ? segById.linkedItemIds.includes(item.id) : false)),
  );

  if (!uncertainItem) {
    return analysis;
  }

  const sourceMsgId = uncertainItem.sourceMessageId ?? 'original';
  const sourceMsg = analysis.messages.find((m) => m.id === sourceMsgId);
  const rawQuote = uncertainItem.quote ?? segById?.text ?? uncertainItem.text;

  const prefixMatch = UNCERTAIN_SPLIT_NEG_PREFIX_RE.exec(rawQuote.trim());
  const negPrefix = prefixMatch ? prefixMatch[1] : 'no';
  const body = prefixMatch
    ? rawQuote.trim().slice(prefixMatch[0].length).trim()
    : rawQuote.trim();
  const conjParts = body
    .split(/\s+(?:or|and)\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const expandedText =
    conjParts.length >= 2
      ? conjParts.map((part) => `${negPrefix} ${part}`).join('. ')
      : `${negPrefix} ${body}`;

  const extracted = extractClaimsFromSegment(expandedText, {
    mode: 'initial',
    hasConfirmedExplicitDate: false,
  }).filter((claim) => !claim.key.startsWith('uncertain_split:'));

  const msgIndex = sourceMsg ? createSourceIndex(sourceMsg.text, sourceMsgId) : undefined;
  const fallbackSpan =
    uncertainItem.span ??
    (segById
      ? { start: segById.start, end: segById.end, sourceMessageId: sourceMsgId }
      : undefined);

  const replacementItems: BriefItem[] = [];
  const seenKeys = new Set<string>();

  const pushExcludedItem = (
    cardId: CardId,
    key: string,
    text: string,
    candidateQuote: string,
    idx: number,
  ): void => {
    const dedupeSig = `${key}|Excluded`;
    if (seenKeys.has(dedupeSig)) {
      return;
    }
    seenKeys.add(dedupeSig);

    const alreadyExcluded = analysis.items.some(
      (i) =>
        i.id !== uncertainItem.id &&
        i.key === key &&
        i.status === 'Confirmed' &&
        i.scopeTag === 'Excluded',
    );
    if (alreadyExcluded) {
      return;
    }

    let resolvedSpan = fallbackSpan;
    let resolvedQuote =
      sourceMsg && fallbackSpan
        ? sourceMsg.text.slice(fallbackSpan.start, fallbackSpan.end)
        : rawQuote;

    if (sourceMsg && msgIndex) {
      const barePhrase = candidateQuote.replace(UNCERTAIN_SPLIT_NEG_PREFIX_RE, '').trim();
      const searchCandidates = [candidateQuote, barePhrase].filter((s) => s.length >= 2);
      for (const cand of searchCandidates) {
        const res = resolveQuoteSpan(msgIndex, cand, sourceMsgId, rawQuote);
        if (res.matched && res.span) {
          resolvedSpan = res.span;
          resolvedQuote = sourceMsg.text.slice(res.span.start, res.span.end);
          break;
        }
      }
    }

    const displayText = /^excluded:/i.test(text) ? text : `Excluded: ${text}`;
    replacementItems.push({
      id: `resolved-split-${uncertainItem.id}-${idx}`,
      cardId,
      key,
      text: displayText,
      status: 'Confirmed',
      scopeTag: 'Excluded',
      provenance: 'client',
      quote: resolvedQuote,
      ...(resolvedSpan ? { span: resolvedSpan } : {}),
      sourceMessageId: sourceMsgId,
      reason: 'User confirmed: treated as one excluded clause',
    });
  };

  extracted.forEach((claim, idx) => {
    pushExcludedItem(claim.cardId, claim.key, claim.text, claim.quote, idx);
  });

  if (replacementItems.length === 0) {
    pushExcludedItem('features', `split_excluded:${uncertainItem.id}`, body || rawQuote, rawQuote, 0);
  }

  const nextItems: BriefItem[] = [];
  for (const item of analysis.items) {
    if (item.id === uncertainItem.id) {
      nextItems.push(...replacementItems);
    } else {
      nextItems.push(item);
    }
  }

  const replacementIds = replacementItems.map((r) => r.id);
  const nextCoverage = analysis.coverage.map((seg) => {
    if (!seg.linkedItemIds.includes(uncertainItem.id) && seg.id !== targetId) {
      return seg;
    }
    const updatedLinks = seg.linkedItemIds.flatMap((id) =>
      id === uncertainItem.id ? replacementIds : [id],
    );
    return {
      ...seg,
      uncertainSplit: false,
      linkedItemIds: updatedLinks.length > 0 ? updatedLinks : replacementIds,
      note: 'Confirmed as one excluded clause',
    };
  });

  return recomputeAnalysis({
    ...analysis,
    items: nextItems,
    coverage: nextCoverage,
  });
}

/**
 * Marks a `kept_original` conflict confirmation message as sent to the client
 * so the conflict transitions out of "Client not yet informed".
 */
export function markConflictClientInformed(
  analysis: BriefAnalysis,
  conflictId: string,
  options?: { informedAt?: string },
): BriefAnalysis {
  const hasMatch = analysis.conflicts.some((c) => c.id === conflictId);
  if (!hasMatch) {
    return analysis;
  }
  const informedAt = options?.informedAt ?? new Date().toISOString();
  const replyLedger = analysis.replyLedger?.map((entry) => ({
    ...entry,
    conflictsOpened: entry.conflictsOpened.map((c) =>
      c.conflictId === conflictId
        ? { ...c, clientInformed: true, clientInformedAt: informedAt }
        : c,
    ),
  }));
  return {
    ...analysis,
    conflicts: analysis.conflicts.map((c) =>
      c.id === conflictId
        ? { ...c, clientInformed: true, clientInformedAt: informedAt }
        : c,
    ),
    ...(replyLedger ? { replyLedger } : {}),
  };
}
