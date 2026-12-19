import {
  CARD_ORDER,
  analyzeBriefRequest,
  createSourceIndex,
  extractClaimsFromSegment,
  recomputeAnalysis,
  resolveQuoteSpan,
  segmentMessage,
  splitMessyChatSegments,
} from '../../engine/index.ts';
import type { BriefAnalysis, BriefItem } from '../../engine/index.ts';
import {
  BASELINE_STORAGE_KEY,
  BASELINE_VERSIONS_STORAGE_KEY,
  CREEP_DRAFT_STORAGE_KEY,
  CUSTOM_VAGUE_STORAGE_KEY,
  FORBIDDEN_KEYS,
  MAX_STORAGE_BYTES,
  STORAGE_KEY,
  getBrowserStorage,
  isPlainRecord,
  isValidAnalysis,
  safeJsonParse,
} from './validators.ts';

export interface SavedWorkspace {
  rawText: string;
  analysis: BriefAnalysis;
}

export function loadSavedWorkspace(
  storage: (Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'removeItem'>>) | undefined =
    getBrowserStorage(),
): SavedWorkspace | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = safeJsonParse(raw);
    if (
      !isPlainRecord(parsed) ||
      typeof parsed.rawText !== 'string' ||
      !isValidAnalysis(parsed.analysis) ||
      parsed.rawText !== parsed.analysis.messages[0]?.text
    ) {
      storage.removeItem?.(STORAGE_KEY);
      return null;
    }
    return {
      rawText: parsed.rawText,
      analysis: parsed.analysis,
    };
  } catch {
    try {
      storage.removeItem?.(STORAGE_KEY);
    } catch {
      // Ignore storage removal errors gracefully.
    }
    return null;
  }
}

export function saveWorkspace(
  state: SavedWorkspace,
  storage: Pick<Storage, 'setItem'> | undefined = getBrowserStorage(),
): boolean {
  if (!storage) {
    return false;
  }
  try {
    const serialized = JSON.stringify(state);
    if (serialized.length > MAX_STORAGE_BYTES) {
      return false;
    }
    storage.setItem(STORAGE_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

export function clearSavedWorkspace(
  storage: Pick<Storage, 'removeItem'> | undefined = getBrowserStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(STORAGE_KEY);
    storage.removeItem(CUSTOM_VAGUE_STORAGE_KEY);
    storage.removeItem(BASELINE_STORAGE_KEY);
    storage.removeItem(BASELINE_VERSIONS_STORAGE_KEY);
    storage.removeItem(CREEP_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors gracefully.
  }
}

export function loadCustomVagueWords(
  storage: Pick<Storage, 'getItem'> | undefined = getBrowserStorage(),
): string[] {
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(CUSTOM_VAGUE_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = safeJsonParse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter((w): w is string => typeof w === 'string' && w.trim().length >= 2)
      .map((w) => w.trim().toLowerCase())
      .slice(0, 50);
  } catch {
    return [];
  }
}

export function saveCustomVagueWords(
  words: string[],
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = getBrowserStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    if (words.length === 0) {
      storage.removeItem(CUSTOM_VAGUE_STORAGE_KEY);
      return;
    }
    storage.setItem(CUSTOM_VAGUE_STORAGE_KEY, JSON.stringify(words.slice(0, 50)));
  } catch {
    // Ignore storage quota errors gracefully.
  }
}

export interface CreepDiffDraft {
  baselineId: string;
  creepInput: string;
  checked: boolean;
  replyDrafts: Record<string, string>;
}

export function loadCreepDiffDraft(
  storage: Pick<Storage, 'getItem'> | undefined = getBrowserStorage(),
): CreepDiffDraft | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(CREEP_DRAFT_STORAGE_KEY);
    if (!raw || raw.length > 100_000) {
      return null;
    }
    const parsed = safeJsonParse(raw);
    if (!isPlainRecord(parsed)) {
      return null;
    }
    if (
      typeof parsed.baselineId !== 'string' ||
      typeof parsed.creepInput !== 'string' ||
      typeof parsed.checked !== 'boolean' ||
      !isPlainRecord(parsed.replyDrafts)
    ) {
      return null;
    }
    const replyDrafts: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.replyDrafts)) {
      if (typeof v === 'string' && !FORBIDDEN_KEYS.has(k)) {
        replyDrafts[k] = v.slice(0, 5_000);
      }
    }
    return {
      baselineId: parsed.baselineId.slice(0, 128),
      creepInput: parsed.creepInput.slice(0, 20_000),
      checked: parsed.checked,
      replyDrafts,
    };
  } catch {
    return null;
  }
}

export function saveCreepDiffDraft(
  draft: CreepDiffDraft | null,
  storage: (Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'removeItem'>>) | undefined =
    getBrowserStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    if (!draft || (!draft.creepInput.trim() && Object.keys(draft.replyDrafts).length === 0)) {
      storage.removeItem?.(CREEP_DRAFT_STORAGE_KEY);
      return;
    }
    const serialized = JSON.stringify(draft);
    if (serialized.length <= MAX_STORAGE_BYTES) {
      storage.setItem(CREEP_DRAFT_STORAGE_KEY, serialized);
    }
  } catch {
    // Ignore storage quota errors gracefully.
  }
}

export function hasWorkspaceContent(rawText: string, analysis: BriefAnalysis): boolean {
  return (
    rawText.trim().length > 0 ||
    analysis.messages.length > 1 ||
    analysis.items.some((i) => i.provenance === 'builder') ||
    CARD_ORDER.some((id) => Boolean(analysis.cards[id].builderGuess?.trim())) ||
    analysis.checklist.some((c) => c.provenance === 'builder')
  );
}

function isPureInitialDraft(analysis: BriefAnalysis): boolean {
  return (
    analysis.messages.length === 1 &&
    analysis.conflicts.length === 0 &&
    !analysis.replyLedger?.length &&
    !analysis.dismissedChecklistSourceIds?.length &&
    !analysis.keptLintWarnings?.length &&
    !analysis.items.some(
      (i) =>
        i.provenance === 'builder' ||
        i.reason === 'User selected intended occurrence' ||
        i.reason === 'User confirmed: treated as one excluded clause',
    ) &&
    !CARD_ORDER.some((id) => Boolean(analysis.cards[id].builderGuess?.trim())) &&
    !analysis.checklist.some((c) => c.provenance === 'builder' || c.checked)
  );
}

/**
 * Re-evaluates unedited single-message saved drafts against current engine rules
 * on load so cached pre-fix snapshots do not resurface stale classifications.
 */
export function resolveInitialWorkspace(
  saved: SavedWorkspace | null,
  customVagueWords?: string[],
): SavedWorkspace {
  if (saved && hasWorkspaceContent(saved.rawText, saved.analysis)) {
    if (isPureInitialDraft(saved.analysis)) {
      return {
        rawText: saved.rawText,
        analysis: analyzeBriefRequest(saved.rawText, { customVagueWords }),
      };
    }
    return saved;
  }
  return {
    rawText: '',
    analysis: analyzeBriefRequest('', { customVagueWords }),
  };
}

/**
 * Updates `vague:custom:*` detections across every client message in an active
 * analysis without discarding replies, builder edits, conflicts, or checklist state.
 */
export function reapplyCustomVagueWords(
  analysis: BriefAnalysis,
  customVagueWords: string[],
): BriefAnalysis {
  const cleanWords = Array.from(
    new Set(
      customVagueWords
        .map((w) => w.trim().toLowerCase())
        .filter((w) => w.length >= 2),
    ),
  ).slice(0, 50);

  const preservedItems = analysis.items.filter(
    (item) => !(item.provenance !== 'builder' && item.key?.startsWith('vague:custom:')),
  );

  if (cleanWords.length === 0) {
    return recomputeAnalysis({
      ...analysis,
      items: preservedItems,
    });
  }

  const nextItems: BriefItem[] = [...preservedItems];
  const existingKeysByMsg = new Map<string, Set<string>>();
  for (const item of preservedItems) {
    let set = existingKeysByMsg.get(item.sourceMessageId);
    if (!set) {
      set = new Set<string>();
      existingKeysByMsg.set(item.sourceMessageId, set);
    }
    if (item.key) {
      set.add(item.key.toLowerCase());
    }
    if (item.quote) {
      set.add(`quote:${item.quote.trim().toLowerCase()}`);
    }
  }

  let seq = 0;
  for (const msg of analysis.messages) {
    if (!msg.text.trim()) {
      continue;
    }
    const sourceIndex = createSourceIndex(msg.text, msg.id);
    const segments = splitMessyChatSegments(segmentMessage(sourceIndex.normalized));
    const msgSeen = existingKeysByMsg.get(msg.id) ?? new Set<string>();
    const mode = msg.id === 'original' ? 'initial' : 'reply';

    for (const seg of segments) {
      if (seg.isChatNoise) {
        continue;
      }
      const rawSegSpan = sourceIndex.mapNormRangeToRaw(seg.start, seg.end);
      const claims = extractClaimsFromSegment(seg.text, {
        mode,
        hasConfirmedExplicitDate: true,
        customVagueWords: cleanWords,
      });
      for (const claim of claims) {
        if (!claim.key.startsWith('vague:custom:')) {
          continue;
        }
        const word = claim.key.slice('vague:custom:'.length);
        if (
          msgSeen.has(claim.key) ||
          msgSeen.has(`vague:${word}`) ||
          msgSeen.has(`quote:${word}`)
        ) {
          continue;
        }
        const spanRes = resolveQuoteSpan(
          sourceIndex,
          claim.quote,
          msg.id,
          seg.text,
          rawSegSpan,
        );
        if (!spanRes.matched) {
          continue;
        }
        msgSeen.add(claim.key);
        msgSeen.add(`quote:${word}`);
        seq += 1;
        const exactQuote = spanRes.span
          ? msg.text.slice(spanRes.span.start, spanRes.span.end)
          : claim.quote;
        nextItems.push({
          id: `item-custom-vague-${msg.id}-${seq}-${word.replace(/[^a-z0-9]+/g, '-')}`,
          cardId: 'goal',
          key: claim.key,
          text: claim.text,
          status: 'Unclear',
          provenance: msg.id === 'original' ? 'client' : 'reply',
          quote: exactQuote,
          span: spanRes.span,
          ambiguousMatches: spanRes.ambiguousMatches,
          reason: claim.reason,
          sourceMessageId: msg.id,
        });
      }
    }
  }

  return recomputeAnalysis({
    ...analysis,
    items: nextItems,
  });
}
