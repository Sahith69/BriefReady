export type CardId = 'goal' | 'pages' | 'features' | 'content' | 'deadline' | 'done';

export type ProjectMode = 'unknown' | 'website' | 'ecommerce' | 'webapp' | 'mobile_app';

export type PointStatus = 'Confirmed' | 'Unclear' | 'Missing';

export type ScopeTag = 'Included' | 'Excluded' | 'Deferred';

export type CardReadiness = 'Settled' | 'Stated, not ready' | 'Excluded' | 'Empty';

export type QuestionPriority = 'High' | 'Medium' | 'Low';

export type SentenceStatus =
  | 'Confirmed'
  | 'Confirmed + Unclear wording'
  | 'Excluded'
  | 'Deferred'
  | 'Unclear'
  | 'No requirement found'
  | 'Unmapped: Review';

export type Provenance = 'client' | 'reply' | 'builder';

export interface QuoteSpan {
  start: number;
  end: number;
  sourceMessageId: string;
}

export interface BriefItem {
  id: string;
  cardId: CardId;
  text: string;
  status: PointStatus;
  scopeTag?: ScopeTag;
  provenance: Provenance;
  quote?: string;
  span?: QuoteSpan;
  ambiguousMatches?: QuoteSpan[];
  reason?: string;
  key?: string;
  sourceMessageId: string;
}

export interface ScopeCard {
  id: CardId;
  title: string;
  readiness: CardReadiness;
  blockedBy: CardId[];
  blockerReasons: string[];
  items: BriefItem[];
  builderGuess?: string;
}

export interface ClauseFlags {
  hinglish: boolean;
  hinglishScore: number;
  hinglishMarkers: string[];
}

export interface SentenceCoverage {
  id: string;
  text: string;
  start: number;
  end: number;
  isBullet: boolean;
  isSplitClause?: boolean;
  uncertainSplit?: boolean;
  flags?: ClauseFlags;
  status: SentenceStatus;
  linkedItemIds: string[];
  note?: string;
}

export interface AnalyzedClause {
  id: string;
  text: string;
  start: number;
  end: number;
  flags: ClauseFlags;
  items: BriefItem[];
}

export type ChecklistItemKind = 'deliverable' | 'exclusion' | 'constraint';

export interface ChecklistItem {
  id: string;
  cardId: CardId;
  kind?: ChecklistItemKind;
  text: string;
  checked: boolean;
  status: 'Confirmed' | 'To be confirmed';
  scopeTag?: ScopeTag;
  provenance: Provenance;
  quote?: string;
  sourceMessageId?: string;
  editedFromItemId?: string;
}

export interface ClientQuestion {
  id: string;
  cardId: CardId;
  prompt: string;
  priority: QuestionPriority;
  unlocksCards: CardId[];
  options?: string[];
  source: 'gap' | 'unclear' | 'builder_guess' | 'ambiguous_quote';
  relatedItemId?: string;
}

export interface ClientMessage {
  id: string;
  label: string;
  text: string;
}

export type ConflictResolutionAction =
  | 'kept_original'
  | 'adopted_reply'
  | 'marked_unclear';

export interface ConflictResolutionRecord {
  action: ConflictResolutionAction;
  decidedAt: string;
}

export interface ScopeConflict {
  id: string;
  key: string;
  cardId: CardId;
  summary: string;
  originalItemId: string;
  originalQuote: string;
  originalMessageId: string;
  replyQuote: string;
  replyMessageId: string;
  resolvedAction?: ConflictResolutionAction;
  resolutionHistory?: ConflictResolutionRecord[];
  confirmationDraft?: string;
  clientInformed?: boolean;
  clientInformedAt?: string;
  originalItemSnapshot?: BriefItem;
}

export interface ReplyUpdateOutcome {
  replyMessage: ClientMessage;
  ignoredAsVague: boolean;
  ignoreReason?: string;
  resolvedItemIds: string[];
  addedConflicts: ScopeConflict[];
  unmatchedSegments: string[];
}

export type EditLintKind =
  | 'readds_excluded'
  | 'drops_constraint'
  | 'unquoted_scope'
  | 'adds_vague_wording';

export type EditLintSeverity = 'danger' | 'warning' | 'info';

export interface EditLintWarning {
  id: string;
  kind: EditLintKind;
  severity: EditLintSeverity;
  title: string;
  message: string;
  matchedKey?: string;
  matchedConcept?: string;
  clientQuote?: string;
  sourceMessageLabel?: string;
}

export interface ReplyLedgerSettledItem {
  itemId: string;
  text: string;
  cardId: CardId;
  scopeTag?: ScopeTag;
  quote?: string;
}

export interface ReplyLedgerConflict {
  conflictId: string;
  summary: string;
  resolvedAction?: ConflictResolutionAction;
  resolutionHistory?: ConflictResolutionRecord[];
  clientInformed?: boolean;
  clientInformedAt?: string;
}

export interface KeptLintWarningRecord {
  id: string;
  cardId: CardId;
  itemId?: string;
  sourceLabel?: string;
  editText: string;
  warningKinds: EditLintKind[];
  summary: string;
  keptAt: string;
}

export interface ReplyLedgerEntry {
  id: string;
  replyNumber: number;
  messageId: string;
  label: string;
  quoteSnippet: string;
  ignoredAsVague: boolean;
  ignoreReason?: string;
  settledItems: ReplyLedgerSettledItem[];
  conflictsOpened: ReplyLedgerConflict[];
}

export interface BriefAnalysis {
  messages: ClientMessage[];
  cards: Record<CardId, ScopeCard>;
  items: BriefItem[];
  coverage: SentenceCoverage[];
  clauses?: AnalyzedClause[];
  checklist: ChecklistItem[];
  questions: ClientQuestion[];
  conflicts: ScopeConflict[];
  lastReplyOutcome?: ReplyUpdateOutcome;
  dismissedChecklistSourceIds?: string[];
  replyLedger?: ReplyLedgerEntry[];
  keptLintWarnings?: KeptLintWarningRecord[];
}

export interface ScopeBaselineItem {
  id: string;
  cardId: CardId;
  key: string;
  concept?: string;
  text: string;
  quote: string;
  sourceMessageLabel: string;
  scopeTag?: ScopeTag;
  status: PointStatus;
}

export interface ScopeBaseline {
  id: string;
  version?: number;
  contentHash?: string;
  importedFromVersion?: number;
  supersedesBaselineId?: string;
  lockedWithUninformedConflicts?: number;
  lockedAt: string;
  included: ScopeBaselineItem[];
  excluded: ScopeBaselineItem[];
  deferred: ScopeBaselineItem[];
  unclear: ScopeBaselineItem[];
  explicitDate?: {
    token: string;
    quote: string;
    sourceMessageLabel: string;
  };
  relativeDeadline?: {
    quote: string;
    sourceMessageLabel: string;
  };
  numericBudget?: {
    digits: string;
    raw: string;
    currency?: 'INR' | 'USD' | 'EUR' | 'GBP';
    amount?: number;
    quote: string;
    sourceMessageLabel: string;
  };
  rawNegatedClauses: Array<{
    quote: string;
    concept?: string;
    messageLabel: string;
  }>;
  sourceMessages: ClientMessage[];
  schemaVersion?: number;
  clientAcknowledged?: {
    acknowledgedAt: string;
    channel: string;
    confirmationQuote: string;
  };
}

export type ScopeCreepFlagKind =
  | 'rerequested_exclusion'
  | 'new_scope'
  | 'changed_date'
  | 'changed_budget'
  | 'unclear_shift';

export interface ScopeCreepFinding {
  id: string;
  kind: ScopeCreepFlagKind;
  severity: 'danger' | 'warning' | 'info';
  label: string;
  newItemText: string;
  earlierQuote?: string;
  earlierSourceLabel?: string;
  details: string;
  status: 'Flagged' | 'Unclear';
  replyText: string;
  changeRequestDraft?: string;
}

export type CalibrationTier = 'Confident' | 'Likely — verify' | 'Not analyzed';

export interface CalibrationSummary {
  confident: number;
  verify: number;
  notAnalyzed: number;
}

export interface ScopeCreepDiffResult {
  messageText: string;
  baselineVersion?: number;
  findings: ScopeCreepFinding[];
  unmappedClauses: string[];
  hasCreep: boolean;
  hasUnclearShift: boolean;
  combinedReply: string;
}
