import { recomputeAnalysis } from './blockers.ts';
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

/**
 * Edits or relabels a single brief item. Text edits mark provenance as 'builder'
 * so manual guesses cannot pass as verbatim client quotes.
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
    return {
      ...item,
      text: patch.text ?? item.text,
      status: patch.status ?? item.status,
      scopeTag: patch.scopeTag !== undefined ? patch.scopeTag : item.scopeTag,
      provenance: textChanged ? 'builder' : item.provenance,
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

    const staysUnclear =
      Boolean(item.key?.startsWith('vague:')) || item.key === 'deadline_date';

    return {
      ...item,
      span: chosen,
      ambiguousMatches: undefined,
      status: staysUnclear ? 'Unclear' : 'Confirmed',
      scopeTag: staysUnclear ? undefined : (item.scopeTag ?? 'Included'),
      reason: staysUnclear ? item.reason : 'User selected intended occurrence',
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
  const cards = {
    ...analysis.cards,
    [cardId]: {
      ...analysis.cards[cardId],
      builderGuess: guessText.trim() ? guessText : undefined,
    },
  };

  return recomputeAnalysis({ ...analysis, cards });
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
  return {
    ...analysis,
    checklist: analysis.checklist.map((item) =>
      item.id === checklistId
        ? { ...item, text, provenance: 'builder', quote: undefined }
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
    id: `chk-user-${Date.now()}-${analysis.checklist.length}`,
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
