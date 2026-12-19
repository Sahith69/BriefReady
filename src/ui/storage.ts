import {
  CARD_ORDER,
  analyzeBriefRequest,
  areBaselinesCanonicallyEqual,
  createSourceIndex,
  extractClaimsFromSegment,
  recomputeAnalysis,
  resolveQuoteSpan,
  segmentMessage,
  splitMessyChatSegments,
} from '../engine/index.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  CardReadiness,
  ConflictResolutionAction,
  KeptLintWarningRecord,
  PointStatus,
  Provenance,
  ScopeBaseline,
  ScopeTag,
  SentenceStatus,
} from '../engine/index.ts';

const STORAGE_KEY = 'briefready.workspace.v1';
const CUSTOM_VAGUE_STORAGE_KEY = 'briefready.customVagueWords.v1';
const BASELINE_STORAGE_KEY = 'briefready.scopeBaseline.v1';
const BASELINE_VERSIONS_STORAGE_KEY = 'briefready.scopeBaselineVersions.v1';
const CREEP_DRAFT_STORAGE_KEY = 'briefready.creepDraft.v1';
const MAX_STORAGE_BYTES = 500_000;
const MAX_BASELINE_VERSIONS = 20;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const VALID_CONFLICT_ACTIONS = new Set<ConflictResolutionAction>([
  'kept_original',
  'adopted_reply',
  'marked_unclear',
]);

const VALID_CARD_IDS = new Set<string>(CARD_ORDER);
const VALID_POINT_STATUS = new Set<PointStatus>(['Confirmed', 'Unclear', 'Missing']);
const VALID_SCOPE_TAGS = new Set<ScopeTag>(['Included', 'Excluded', 'Deferred']);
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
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

function isValidMessage(msg: unknown): boolean {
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

function isValidAnalysis(value: unknown): value is BriefAnalysis {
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

function safeJsonParse(raw: string): unknown {
  if (raw.length > MAX_STORAGE_BYTES) {
    return null;
  }
  return JSON.parse(raw, (key, val: unknown) =>
    FORBIDDEN_KEYS.has(key) ? undefined : val,
  );
}

function getBrowserStorage(): Storage | undefined {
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

function isValidBaselineItem(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.cardId === 'string' &&
    VALID_CARD_IDS.has(value.cardId) &&
    typeof value.key === 'string' &&
    typeof value.text === 'string' &&
    typeof value.quote === 'string' &&
    typeof value.sourceMessageLabel === 'string' &&
    typeof value.status === 'string' &&
    VALID_POINT_STATUS.has(value.status as PointStatus)
  );
}

function isValidRawNegatedClause(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.quote === 'string' &&
    typeof value.messageLabel === 'string' &&
    (value.concept === undefined || typeof value.concept === 'string')
  );
}

function isValidBaselineExplicitDate(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.token === 'string' &&
    typeof value.quote === 'string' &&
    typeof value.sourceMessageLabel === 'string'
  );
}

function isValidBaselineRelativeDeadline(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return typeof value.quote === 'string' && typeof value.sourceMessageLabel === 'string';
}

function isValidBaselineNumericBudget(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  const validCurrency =
    value.currency === undefined ||
    value.currency === 'INR' ||
    value.currency === 'USD' ||
    value.currency === 'EUR' ||
    value.currency === 'GBP';
  const validAmount =
    value.amount === undefined ||
    (typeof value.amount === 'number' && Number.isFinite(value.amount));
  return (
    typeof value.digits === 'string' &&
    typeof value.raw === 'string' &&
    typeof value.quote === 'string' &&
    typeof value.sourceMessageLabel === 'string' &&
    validCurrency &&
    validAmount
  );
}

function isIsoDateString(val: unknown): val is string {
  return typeof val === 'string' && val.length <= 64 && !Number.isNaN(Date.parse(val));
}

function isBoundedString(val: unknown, maxLen: number): val is string {
  return typeof val === 'string' && val.length <= maxLen;
}

const MAX_BASELINE_ITEMS = 250;

function isValidScopeBaseline(parsed: unknown): parsed is ScopeBaseline {
  return (
    isPlainRecord(parsed) &&
    isBoundedString(parsed.id, 128) &&
    isIsoDateString(parsed.lockedAt) &&
    (parsed.version === undefined ||
      (typeof parsed.version === 'number' &&
        Number.isSafeInteger(parsed.version) &&
        parsed.version >= 1 &&
        parsed.version <= 10_000)) &&
    (parsed.contentHash === undefined ||
      (typeof parsed.contentHash === 'string' &&
        /^[a-f0-9]{4,16}$/i.test(parsed.contentHash))) &&
    (parsed.importedFromVersion === undefined ||
      (typeof parsed.importedFromVersion === 'number' &&
        Number.isSafeInteger(parsed.importedFromVersion) &&
        parsed.importedFromVersion >= 1 &&
        parsed.importedFromVersion <= 10_000)) &&
    (parsed.lockedWithUninformedConflicts === undefined ||
      (typeof parsed.lockedWithUninformedConflicts === 'number' &&
        Number.isSafeInteger(parsed.lockedWithUninformedConflicts) &&
        parsed.lockedWithUninformedConflicts >= 0 &&
        parsed.lockedWithUninformedConflicts <= 1000)) &&
    (parsed.schemaVersion === undefined ||
      (typeof parsed.schemaVersion === 'number' &&
        Number.isSafeInteger(parsed.schemaVersion) &&
        parsed.schemaVersion >= 1 &&
        parsed.schemaVersion <= 100)) &&
    (parsed.supersedesBaselineId === undefined ||
      isBoundedString(parsed.supersedesBaselineId, 128)) &&
    (parsed.clientAcknowledged === undefined ||
      (isPlainRecord(parsed.clientAcknowledged) &&
        isIsoDateString(parsed.clientAcknowledged.acknowledgedAt) &&
        isBoundedString(parsed.clientAcknowledged.channel, 64) &&
        isBoundedString(parsed.clientAcknowledged.confirmationQuote, 1000))) &&
    Array.isArray(parsed.included) &&
    parsed.included.length <= MAX_BASELINE_ITEMS &&
    Array.isArray(parsed.excluded) &&
    parsed.excluded.length <= MAX_BASELINE_ITEMS &&
    Array.isArray(parsed.deferred) &&
    parsed.deferred.length <= MAX_BASELINE_ITEMS &&
    Array.isArray(parsed.unclear) &&
    parsed.unclear.length <= MAX_BASELINE_ITEMS &&
    Array.isArray(parsed.rawNegatedClauses) &&
    parsed.rawNegatedClauses.length <= MAX_BASELINE_ITEMS &&
    Array.isArray(parsed.sourceMessages) &&
    parsed.sourceMessages.length <= MAX_BASELINE_ITEMS &&
    parsed.included.every(isValidBaselineItem) &&
    parsed.excluded.every(isValidBaselineItem) &&
    parsed.deferred.every(isValidBaselineItem) &&
    parsed.unclear.every(isValidBaselineItem) &&
    parsed.rawNegatedClauses.every(isValidRawNegatedClause) &&
    parsed.sourceMessages.every(isValidMessage) &&
    (parsed.explicitDate === undefined || isValidBaselineExplicitDate(parsed.explicitDate)) &&
    (parsed.relativeDeadline === undefined ||
      isValidBaselineRelativeDeadline(parsed.relativeDeadline)) &&
    (parsed.numericBudget === undefined || isValidBaselineNumericBudget(parsed.numericBudget))
  );
}

export function loadScopeBaseline(
  storage: (Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'removeItem'>>) | undefined =
    getBrowserStorage(),
): ScopeBaseline | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(BASELINE_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = safeJsonParse(raw);
    if (!isValidScopeBaseline(parsed)) {
      storage.removeItem?.(BASELINE_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    try {
      storage.removeItem?.(BASELINE_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
    return null;
  }
}

export function loadScopeBaselines(
  storage: (Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'removeItem'>>) | undefined =
    getBrowserStorage(),
): { activeVersion: number; versions: ScopeBaseline[] } {
  if (!storage) {
    return { activeVersion: 1, versions: [] };
  }
  try {
    const raw = storage.getItem(BASELINE_VERSIONS_STORAGE_KEY);
    if (raw) {
      const parsed = safeJsonParse(raw);
      if (
        isPlainRecord(parsed) &&
        typeof parsed.activeVersion === 'number' &&
        Number.isSafeInteger(parsed.activeVersion) &&
        parsed.activeVersion >= 1 &&
        Array.isArray(parsed.versions) &&
        parsed.versions.every(isValidScopeBaseline)
      ) {
        const versions = parsed.versions.slice(-MAX_BASELINE_VERSIONS);
        const hasActive = versions.some((v) => (v.version ?? 1) === parsed.activeVersion);
        const fallbackVersion = versions[versions.length - 1]?.version ?? 1;
        return {
          activeVersion: hasActive ? parsed.activeVersion : fallbackVersion,
          versions,
        };
      }
      storage.removeItem?.(BASELINE_VERSIONS_STORAGE_KEY);
    }
  } catch {
    try {
      storage.removeItem?.(BASELINE_VERSIONS_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }

  const legacy = loadScopeBaseline(storage);
  if (legacy) {
    return { activeVersion: legacy.version ?? 1, versions: [legacy] };
  }
  return { activeVersion: 1, versions: [] };
}

export function saveScopeBaselines(
  state: { activeVersion: number; versions: ScopeBaseline[] },
  storage: (Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'removeItem'>>) | undefined =
    getBrowserStorage(),
): boolean {
  if (!storage) {
    return false;
  }
  try {
    const versions = state.versions.slice(-MAX_BASELINE_VERSIONS);
    if (versions.length === 0) {
      storage.removeItem?.(BASELINE_VERSIONS_STORAGE_KEY);
      storage.removeItem?.(BASELINE_STORAGE_KEY);
      return true;
    }
    const payload = { activeVersion: state.activeVersion, versions };
    const serialized = JSON.stringify(payload);
    if (serialized.length > MAX_STORAGE_BYTES) {
      return false;
    }
    storage.setItem(BASELINE_VERSIONS_STORAGE_KEY, serialized);
    const active =
      versions.find((v) => (v.version ?? 1) === state.activeVersion) ??
      versions[versions.length - 1];
    saveScopeBaseline(active, storage);
    return true;
  } catch {
    return false;
  }
}

export function saveScopeBaseline(
  baseline: ScopeBaseline,
  storage: Pick<Storage, 'setItem'> | undefined = getBrowserStorage(),
): boolean {
  if (!storage) {
    return false;
  }
  try {
    const serialized = JSON.stringify(baseline);
    if (serialized.length > MAX_STORAGE_BYTES) {
      return false;
    }
    storage.setItem(BASELINE_STORAGE_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

export function exportBaselinesJson(versions: ScopeBaseline[]): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      versions: versions.slice(-MAX_BASELINE_VERSIONS),
    },
    null,
    2,
  );
}

const ALLOWED_EXPORT_WRAPPER_KEYS = new Set([
  'schemaVersion',
  'exportedAt',
  'versions',
]);
const ALLOWED_BASELINE_KEYS = new Set([
  'id',
  'version',
  'contentHash',
  'importedFromVersion',
  'schemaVersion',
  'supersedesBaselineId',
  'lockedWithUninformedConflicts',
  'lockedAt',
  'included',
  'excluded',
  'deferred',
  'unclear',
  'explicitDate',
  'relativeDeadline',
  'numericBudget',
  'rawNegatedClauses',
  'sourceMessages',
  'clientAcknowledged',
]);
const ALLOWED_ACK_KEYS = new Set([
  'acknowledgedAt',
  'channel',
  'confirmationQuote',
]);

function findUnexpectedKey(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): string | null {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      return key;
    }
  }
  return null;
}

export type ParseBaselineImportResult =
  | { ok: true; activeVersion: number; versions: ScopeBaseline[] }
  | { ok: false; error: string };

export function parseImportedBaselinesJson(raw: string): ParseBaselineImportResult {
  if (!raw || !raw.trim()) {
    return { ok: false, error: 'Imported file is empty.' };
  }
  if (raw.length > MAX_STORAGE_BYTES) {
    return { ok: false, error: 'Imported file exceeds 500 KB limit.' };
  }
  let parsed: unknown;
  try {
    parsed = safeJsonParse(raw);
  } catch {
    return { ok: false, error: 'Invalid JSON file.' };
  }
  if (!isPlainRecord(parsed)) {
    return { ok: false, error: 'Imported payload must be a JSON object.' };
  }
  const extraTop = findUnexpectedKey(parsed, ALLOWED_EXPORT_WRAPPER_KEYS);
  if (extraTop) {
    return { ok: false, error: `Unexpected field "${extraTop}" in baseline JSON.` };
  }
  if (parsed.schemaVersion !== 1) {
    return {
      ok: false,
      error: `Unsupported schemaVersion (${String(parsed.schemaVersion ?? 'missing')}; expected 1).`,
    };
  }
  if (!Array.isArray(parsed.versions) || parsed.versions.length === 0) {
    return { ok: false, error: 'Imported file contains no baseline versions.' };
  }
  if (parsed.versions.length > MAX_BASELINE_VERSIONS) {
    return {
      ok: false,
      error: `Too many baseline versions (max ${MAX_BASELINE_VERSIONS}).`,
    };
  }
  for (const entry of parsed.versions) {
    if (!isPlainRecord(entry)) {
      return { ok: false, error: 'Baseline version entry must be an object.' };
    }
    const extraBaselineKey = findUnexpectedKey(entry, ALLOWED_BASELINE_KEYS);
    if (extraBaselineKey) {
      return {
        ok: false,
        error: `Unexpected field "${extraBaselineKey}" in baseline entry.`,
      };
    }
    if (entry.clientAcknowledged !== undefined && isPlainRecord(entry.clientAcknowledged)) {
      const extraAckKey = findUnexpectedKey(entry.clientAcknowledged, ALLOWED_ACK_KEYS);
      if (extraAckKey) {
        return {
          ok: false,
          error: `Unexpected field "${extraAckKey}" in clientAcknowledged.`,
        };
      }
    }
    if (!isValidScopeBaseline(entry)) {
      return { ok: false, error: 'Invalid baseline entry structure or field types.' };
    }
  }
  const versions = parsed.versions as unknown as ScopeBaseline[];
  return {
    ok: true,
    activeVersion: versions[versions.length - 1]?.version ?? 1,
    versions,
  };
}

/**
 * Merges imported baselines without silently overwriting existing colliding versions:
 * identical canonical snapshots are deduplicated, while differing collisions are
 * cleanly renumbered to the next available version.
 */
export function mergeImportedBaselines(
  existing: ScopeBaseline[],
  imported: ScopeBaseline[],
): { versions: ScopeBaseline[]; activeVersion: number; renumberedCount: number } {
  const merged = [...existing];
  let nextVer = merged.reduce((max, b) => Math.max(max, b.version ?? 1), 0) + 1;
  let renumberedCount = 0;

  for (const inc of imported) {
    const incVer = inc.version ?? 1;
    const sameVersion = merged.find((b) => (b.version ?? 1) === incVer);
    if (!sameVersion) {
      merged.push(inc);
      nextVer = Math.max(nextVer, incVer + 1);
      continue;
    }
    if (areBaselinesCanonicallyEqual(sameVersion, inc)) {
      continue;
    }
    const assignedVer = nextVer;
    nextVer += 1;
    renumberedCount += 1;
    merged.push({
      ...inc,
      id: `baseline-v${assignedVer}-imported`,
      version: assignedVer,
      importedFromVersion: inc.importedFromVersion ?? incVer,
    });
  }

  const trimmed = merged.slice(-MAX_BASELINE_VERSIONS);
  return {
    versions: trimmed,
    activeVersion: trimmed[trimmed.length - 1]?.version ?? 1,
    renumberedCount,
  };
}

export function clearScopeBaseline(
  storage: Pick<Storage, 'removeItem'> | undefined = getBrowserStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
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
