export {
  areBaselinesCanonicallyEqual,
  computeBaselineContentHash,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  diffBaselineVersions,
  formatScopeReceipt,
  generateScopeCreepReply,
  summarizeBaselineCounts,
} from './baseline.ts';
export {
  CARD_ORDER,
  CARD_TITLES,
  areConflictingRequirements,
  buildChecklist,
  buildQuestions,
  buildScopeCards,
  getCardNextActionHints,
  getChecklistItemKind,
  inferChecklistItemKind,
  partitionChecklistItems,
  recomputeAnalysis,
  recomputeCoverage,
  resolveProjectMode,
  syncMissingDecisions,
} from './blockers.ts';
export {
  classifyCoverageCalibration,
  classifyCreepFindingCalibration,
  classifyItemCalibration,
  summarizeCalibration,
} from './calibration.ts';
export { evaluateUnmappedClausesWithOptInFallback } from './unmappedFallback.ts';
export type {
  OptInUnmappedSuggestion,
  RunUnmappedFallbackOptions,
  UnmappedCreepAdapter,
  UnmappedFallbackInput,
  UnmappedFallbackRawResult,
  UnmappedFallbackVerdict,
} from './unmappedFallback.ts';
export {
  classifyAffixPolarity,
  extractTokenWindow,
  scanMorphologicalFeatures,
  shouldSkipLexiconMatch,
} from './context.ts';
export type { MorphologicalClaim, TokenWindow } from './context.ts';
export {
  DEFAULT_QUESTION_EXPORT_LIMIT,
  formatBriefForCopy,
  formatChecklistForCopy,
  formatQuestionsForCopy,
  sanitizeExportField,
} from './export.ts';
export type { FormatQuestionsOptions } from './export.ts';
export { extractClaimsFromSegment } from './extract.ts';
export type { ExtractOptions, ExtractedClaim } from './extract.ts';
export {
  FEATURE_LEXICON_SCANNER,
  GOAL_LEXICON_SCANNER,
  LEXICON_FEATURE_DEFS,
  LEXICON_GOAL_DEFS,
  LEXICON_VAGUE_DEFS,
  VAGUE_LEXICON_SCANNER,
  getLexiconStats,
} from './lexicon.ts';
export {
  SUPPORTED_LINT_CONCEPT_GROUPS,
  extractNormalizedBudget,
  lintChecklistDismissal,
  lintScopeEdit,
} from './linter.ts';
export type { LintEditOptions, SupportedConceptGroup } from './linter.ts';
export { analyzeBriefRequest } from './parser.ts';
export type { AnalyzeBriefOptions } from './parser.ts';
export {
  createSourceIndex,
  findAllQuoteSpans,
  normalizeWithMap,
  resolveQuoteSpan,
} from './quotes.ts';
export {
  HINGLISH_UNVERIFIED_REASON,
  classifyHinglishPolarity,
  hinglishScore,
  inspectHinglishClause,
  isHinglishClause,
  normalizeHinglishClause,
} from './hinglish.ts';
export { applyClientReply, isVagueAcknowledgementOnly } from './reply.ts';
export type { ApplyReplyOptions } from './reply.ts';
export {
  classifyPolarity,
  extractNamedPages,
  inspectExplicitDate,
  isGreetingOrFiller,
  isSectionHeading,
  matchEcommerceGoal,
  segmentMessage,
  trimPunctuation,
} from './rules.ts';
export type { ExplicitDateInspection } from './rules.ts';
export { splitMessyChatSegments, stripChatFormatting } from './splitter.ts';
export type { SplitSegment } from './splitter.ts';
export { SAMPLE_REQUESTS } from './samples.ts';
export type { SampleRequest } from './samples.ts';
export {
  addChecklistItem,
  editChecklistItem,
  markConflictClientInformed,
  recordKeptLintWarning,
  removeChecklistItem,
  resolveAmbiguousMatch,
  resolveScopeConflict,
  resolveUncertainSplit,
  setCardBuilderGuess,
  toggleChecklistItem,
  updateBriefItem,
} from './state.ts';
export type { ItemPatch } from './state.ts';
export type {
  AnalyzedClause,
  BriefAnalysis,
  BriefItem,
  CalibrationSummary,
  CalibrationTier,
  CardId,
  CardReadiness,
  ChecklistItem,
  ChecklistItemKind,
  ClauseFlags,
  ClientMessage,
  ClientQuestion,
  ConflictResolutionAction,
  ConflictResolutionRecord,
  EditLintKind,
  EditLintSeverity,
  EditLintWarning,
  KeptLintWarningRecord,
  PointStatus,
  ProjectMode,
  Provenance,
  QuestionPriority,
  QuoteSpan,
  ReplyLedgerConflict,
  ReplyLedgerEntry,
  ReplyLedgerSettledItem,
  ReplyUpdateOutcome,
  ScopeBaseline,
  ScopeBaselineItem,
  ScopeCard,
  ScopeConflict,
  ScopeCreepDiffResult,
  ScopeCreepFinding,
  ScopeCreepFlagKind,
  ScopeTag,
  SentenceCoverage,
  SentenceStatus,
} from './types.ts';
