import { CARD_ORDER } from '../../engine/index.ts';
import type {
  BriefAnalysis,
  CardId,
  CardReadiness,
  ConflictResolutionAction,
  KeptLintWarningRecord,
  PointStatus,
  Provenance,
  ScopeTag,
  SentenceStatus,
} from '../../engine/index.ts';

export const STORAGE_KEY = 'briefready.workspace.v1';
export const CUSTOM_VAGUE_STORAGE_KEY = 'briefready.customVagueWords.v1';
export const BASELINE_STORAGE_KEY = 'briefready.scopeBaseline.v1';
export const BASELINE_VERSIONS_STORAGE_KEY = 'briefready.scopeBaselineVersions.v1';
export const CREEP_DRAFT_STORAGE_KEY = 'briefready.creepDraft.v1';
export const MAX_STORAGE_BYTES = 500_000;
export const MAX_BASELINE_VERSIONS = 20;
export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const VALID_CONFLICT_ACTIONS = new Set<ConflictResolutionAction>([
  'kept_original',
  'adopted_reply',
  'marked_unclear',
]);

export const VALID_CARD_IDS = new Set<string>(CARD_ORDER);
export const VALID_POINT_STATUS = new Set<PointStatus>(['Confirmed', 'Unclear', 'Missing']);
export const VALID_SCOPE_TAGS = new Set<ScopeTag>(['Included', 'Excluded', 'Deferred']);
const VALID_PROVENANCE = new Set<Provenance>(['client', 'reply', 'builder']);
const VALID_READINESS = new Set<CardReadiness>([
  'Settled',
  'Stated, not ready',
  'Excluded',
  'Empty',
]);
const VALID_SENTENCE_STATUS = new Set<SentenceStatus>([
  'Confirmed',
  'Confirmed + Unclear wording',
  'Excluded',
  'Deferred',
  'Unclear',
  'No requirement found',
  'Unmapped: Review',
]);

export interface SavedWorkspace {
  rawText: string;
  analysis: BriefAnalysis;
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isValidQuoteSpan(span: unknown): boolean {
  if (!isPlainRecord(span)) {
    return false;
  }
  return (
    typeof span.start === 'number' &&
    typeof span.end === 'number' &&
    Number.isSafeInteger(span.start) &&
    Number.isSafeInteger(span.end) &&
    span.start >= 0 &&
    span.end >= span.start &&
    typeof span.sourceMessageId === 'string'
  );
}

function isValidBriefItem(item: unknown): boolean {
  if (!isPlainRecord(item)) {
    return false;
  }
  if (
    typeof item.id !== 'string' ||
    typeof item.cardId !== 'string' ||
    !VALID_CARD_IDS.has(item.cardId) ||
    typeof item.text !== 'string' ||
    typeof item.status !== 'string' ||
    !VALID_POINT_STATUS.has(item.status as PointStatus) ||
    typeof item.provenance !== 'string' ||
    !VALID_PROVENANCE.has(item.provenance as Provenance) ||
    typeof item.sourceMessageId !== 'string'
  ) {
    return false;
  }
  if (item.quote !== undefined && typeof item.quote !== 'string') {
    return false;
  }
  if (item.reason !== undefined && typeof item.reason !== 'string') {
    return false;
  }
  if (item.key !== undefined && typeof item.key !== 'string') {
    return false;
  }
  if (item.scopeTag !== undefined && !VALID_SCOPE_TAGS.has(item.scopeTag as ScopeTag)) {
    return false;
  }
  if (item.span !== undefined && !isValidQuoteSpan(item.span)) {
    return false;
  }
  if (
    item.ambiguousMatches !== undefined &&
    (!Array.isArray(item.ambiguousMatches) ||
      !item.ambiguousMatches.every(isValidQuoteSpan))
  ) {
    return false;
  }
  if (item.provenance === 'builder' && (item.quote !== undefined || item.span !== undefined)) {
    return false;
  }
  return true;
}

export function isValidMessage(msg: unknown): boolean {
  return (
    isPlainRecord(msg) &&
    typeof msg.id === 'string' &&
    typeof msg.label === 'string' &&
    typeof msg.text === 'string'
  );
}

function isValidCard(card: unknown, expectedId: CardId): boolean {
  if (!isPlainRecord(card)) {
    return false;
  }
  return (
    card.id === expectedId &&
    typeof card.title === 'string' &&
    typeof card.readiness === 'string' &&
    VALID_READINESS.has(card.readiness as CardReadiness) &&
    Array.isArray(card.blockedBy) &&
    card.blockedBy.every((id) => typeof id === 'string' && VALID_CARD_IDS.has(id)) &&
    Array.isArray(card.blockerReasons) &&
    card.blockerReasons.every((r) => typeof r === 'string') &&
    Array.isArray(card.items) &&
    card.items.every((item) => isValidBriefItem(item) && (item as { cardId: string }).cardId === expectedId) &&
    (card.builderGuess === undefined || typeof card.builderGuess === 'string')
  );
}

function isValidClauseFlags(flags: unknown): boolean {
  if (flags === undefined) {
    return true;
  }
  if (!isPlainRecord(flags)) {
    return false;
  }
  return (
    typeof flags.hinglish === 'boolean' &&
    typeof flags.hinglishScore === 'number' &&
    Number.isFinite(flags.hinglishScore) &&
    Array.isArray(flags.hinglishMarkers) &&
    flags.hinglishMarkers.every((m) => typeof m === 'string')
  );
}

function isValidCoverage(seg: unknown): boolean {
  if (!isPlainRecord(seg)) {
    return false;
  }
  return (
    typeof seg.id === 'string' &&
    typeof seg.text === 'string' &&
    typeof seg.start === 'number' &&
    typeof seg.end === 'number' &&
    Number.isSafeInteger(seg.start) &&
    Number.isSafeInteger(seg.end) &&
    seg.start >= 0 &&
    seg.end >= seg.start &&
    typeof seg.isBullet === 'boolean' &&
    (seg.isSplitClause === undefined || typeof seg.isSplitClause === 'boolean') &&
    (seg.uncertainSplit === undefined || typeof seg.uncertainSplit === 'boolean') &&
    isValidClauseFlags(seg.flags) &&
    typeof seg.status === 'string' &&
    VALID_SENTENCE_STATUS.has(seg.status as SentenceStatus) &&
    (seg.note === undefined || typeof seg.note === 'string') &&
    Array.isArray(seg.linkedItemIds) &&
    seg.linkedItemIds.every((id) => typeof id === 'string')
  );
}

function isValidAnalyzedClause(clause: unknown): boolean {
  if (!isPlainRecord(clause)) {
    return false;
  }
  return (
    typeof clause.id === 'string' &&
    typeof clause.text === 'string' &&
    typeof clause.start === 'number' &&
    typeof clause.end === 'number' &&
    Number.isSafeInteger(clause.start) &&
    Number.isSafeInteger(clause.end) &&
    clause.start >= 0 &&
    clause.end >= clause.start &&
    isValidClauseFlags(clause.flags) &&
    Array.isArray(clause.items) &&
    clause.items.every(isValidBriefItem)
  );
}

function isValidChecklistRow(row: unknown): boolean {
  if (!isPlainRecord(row)) {
    return false;
  }
  return (
    typeof row.id === 'string' &&
    typeof row.cardId === 'string' &&
    VALID_CARD_IDS.has(row.cardId) &&
    (row.kind === undefined ||
      row.kind === 'deliverable' ||
      row.kind === 'exclusion' ||
      row.kind === 'constraint') &&
    typeof row.text === 'string' &&
    typeof row.checked === 'boolean' &&
    (row.status === 'Confirmed' || row.status === 'To be confirmed') &&
    (row.scopeTag === undefined || VALID_SCOPE_TAGS.has(row.scopeTag as ScopeTag)) &&
    (row.quote === undefined || typeof row.quote === 'string') &&
    (row.sourceMessageId === undefined || typeof row.sourceMessageId === 'string') &&
    (row.editedFromItemId === undefined || typeof row.editedFromItemId === 'string') &&
    typeof row.provenance === 'string' &&
    VALID_PROVENANCE.has(row.provenance as Provenance)
  );
}

function isValidQuestion(q: unknown): boolean {
  if (!isPlainRecord(q)) {
    return false;
  }
  return (
    typeof q.id === 'string' &&
    typeof q.cardId === 'string' &&
    VALID_CARD_IDS.has(q.cardId) &&
    typeof q.prompt === 'string' &&
    (q.priority === 'High' || q.priority === 'Medium' || q.priority === 'Low') &&
    Array.isArray(q.unlocksCards) &&
    q.unlocksCards.every((id) => typeof id === 'string' && VALID_CARD_IDS.has(id)) &&
    (q.options === undefined ||
      (Array.isArray(q.options) && q.options.every((opt) => typeof opt === 'string'))) &&
    (q.relatedItemId === undefined || typeof q.relatedItemId === 'string')
  );
}

function isValidResolutionHistory(history: unknown): boolean {
  if (history === undefined) {
    return true;
  }
  if (!Array.isArray(history)) {
    return false;
  }
  return history.every(
    (rec) =>
      isPlainRecord(rec) &&
      typeof rec.action === 'string' &&
      VALID_CONFLICT_ACTIONS.has(rec.action as ConflictResolutionAction) &&
      typeof rec.decidedAt === 'string',
  );
}

function isValidKeptLintWarning(record: unknown): record is KeptLintWarningRecord {
  if (!isPlainRecord(record)) {
    return false;
  }
  return (
    typeof record.id === 'string' &&
    typeof record.cardId === 'string' &&
    VALID_CARD_IDS.has(record.cardId) &&
    (record.itemId === undefined || typeof record.itemId === 'string') &&
    (record.sourceLabel === undefined || typeof record.sourceLabel === 'string') &&
    typeof record.editText === 'string' &&
    Array.isArray(record.warningKinds) &&
    record.warningKinds.every((k) => typeof k === 'string') &&
    typeof record.summary === 'string' &&
    typeof record.keptAt === 'string'
  );
}

function isValidConflict(conflict: unknown): boolean {
  if (!isPlainRecord(conflict)) {
    return false;
  }
  return (
    typeof conflict.id === 'string' &&
    typeof conflict.key === 'string' &&
    typeof conflict.cardId === 'string' &&
    VALID_CARD_IDS.has(conflict.cardId) &&
    typeof conflict.summary === 'string' &&
    typeof conflict.originalItemId === 'string' &&
    typeof conflict.originalQuote === 'string' &&
    typeof conflict.originalMessageId === 'string' &&
    typeof conflict.replyQuote === 'string' &&
    typeof conflict.replyMessageId === 'string' &&
    (conflict.originalItemSnapshot === undefined ||
      isValidBriefItem(conflict.originalItemSnapshot)) &&
    (conflict.resolvedAction === undefined ||
      VALID_CONFLICT_ACTIONS.has(conflict.resolvedAction as ConflictResolutionAction)) &&
    (conflict.confirmationDraft === undefined ||
      typeof conflict.confirmationDraft === 'string') &&
    (conflict.clientInformed === undefined ||
      typeof conflict.clientInformed === 'boolean') &&
    (conflict.clientInformedAt === undefined ||
      typeof conflict.clientInformedAt === 'string') &&
    isValidResolutionHistory(conflict.resolutionHistory)
  );
}

function isValidReplyLedgerEntry(entry: unknown): boolean {
  if (!isPlainRecord(entry)) {
    return false;
  }
  if (
    typeof entry.id !== 'string' ||
    typeof entry.replyNumber !== 'number' ||
    !Number.isSafeInteger(entry.replyNumber) ||
    entry.replyNumber < 1 ||
    typeof entry.messageId !== 'string' ||
    typeof entry.label !== 'string' ||
    typeof entry.quoteSnippet !== 'string' ||
    typeof entry.ignoredAsVague !== 'boolean' ||
    (entry.ignoreReason !== undefined && typeof entry.ignoreReason !== 'string') ||
    !Array.isArray(entry.settledItems) ||
    !Array.isArray(entry.conflictsOpened)
  ) {
    return false;
  }
  const settledValid = entry.settledItems.every(
    (s) =>
      isPlainRecord(s) &&
      typeof s.itemId === 'string' &&
      typeof s.text === 'string' &&
      typeof s.cardId === 'string' &&
      VALID_CARD_IDS.has(s.cardId) &&
      (s.scopeTag === undefined || VALID_SCOPE_TAGS.has(s.scopeTag as ScopeTag)) &&
      (s.quote === undefined || typeof s.quote === 'string'),
  );
  const conflictsValid = entry.conflictsOpened.every(
    (c) =>
      isPlainRecord(c) &&
      typeof c.conflictId === 'string' &&
      typeof c.summary === 'string' &&
      (c.resolvedAction === undefined ||
        VALID_CONFLICT_ACTIONS.has(c.resolvedAction as ConflictResolutionAction)) &&
      isValidResolutionHistory(c.resolutionHistory),
  );
  return settledValid && conflictsValid;
}

export function isValidAnalysis(value: unknown): value is BriefAnalysis {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !Array.isArray(value.messages) ||
    value.messages.length === 0 ||
    !value.messages.every(isValidMessage) ||
    (value.messages[0] as { id: string }).id !== 'original' ||
    !Array.isArray(value.items) ||
    !value.items.every(isValidBriefItem) ||
    !Array.isArray(value.coverage) ||
    !value.coverage.every(isValidCoverage) ||
    !Array.isArray(value.checklist) ||
    !value.checklist.every(isValidChecklistRow) ||
    !Array.isArray(value.questions) ||
    !value.questions.every(isValidQuestion) ||
    !Array.isArray(value.conflicts) ||
    !value.conflicts.every(isValidConflict) ||
    !isPlainRecord(value.cards)
  ) {
    return false;
  }

  for (const id of CARD_ORDER) {
    if (!Object.hasOwn(value.cards, id) || !isValidCard(value.cards[id], id)) {
      return false;
    }
  }
  if (
    value.clauses !== undefined &&
    (!Array.isArray(value.clauses) || !value.clauses.every(isValidAnalyzedClause))
  ) {
    return false;
  }
  if (
    value.dismissedChecklistSourceIds !== undefined &&
    (!Array.isArray(value.dismissedChecklistSourceIds) ||
      !value.dismissedChecklistSourceIds.every((id) => typeof id === 'string'))
  ) {
    return false;
  }
  if (value.lastReplyOutcome !== undefined) {
    const out = value.lastReplyOutcome;
    if (
      !isPlainRecord(out) ||
      !isValidMessage(out.replyMessage) ||
      typeof out.ignoredAsVague !== 'boolean' ||
      (out.ignoreReason !== undefined && typeof out.ignoreReason !== 'string') ||
      !Array.isArray(out.resolvedItemIds) ||
      !out.resolvedItemIds.every((id) => typeof id === 'string') ||
      !Array.isArray(out.addedConflicts) ||
      !out.addedConflicts.every(isValidConflict) ||
      !Array.isArray(out.unmatchedSegments) ||
      !out.unmatchedSegments.every((seg) => typeof seg === 'string')
    ) {
      return false;
    }
  }
  if (
    value.replyLedger !== undefined &&
    (!Array.isArray(value.replyLedger) ||
      !value.replyLedger.every(isValidReplyLedgerEntry))
  ) {
    return false;
  }
  if (
    value.keptLintWarnings !== undefined &&
    (!Array.isArray(value.keptLintWarnings) ||
      !value.keptLintWarnings.every(isValidKeptLintWarning))
  ) {
    return false;
  }
  return true;
}

export function safeJsonParse(raw: string): unknown {
  if (raw.length > MAX_STORAGE_BYTES) {
    return null;
  }
  return JSON.parse(raw, (key, val: unknown) =>
    FORBIDDEN_KEYS.has(key) ? undefined : val,
  );
}

export function getBrowserStorage(): Storage | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Loads the persisted browser-local workspace draft after strict plain-object
 * and enum validation, self-healing corrupted entries cleanly.
 */
