import { sanitizeExportField } from './export.ts';
import { HINGLISH_UNVERIFIED_REASON } from './hinglish.ts';
import {
  KEY_TO_CONCEPT,
  detectConceptsInText,
  extractNormalizedBudget,
  extractNormalizedDateToken,
  getClientNegatedClauses,
  isDisjointSpecificSubchannel,
  messageLabelFor,
  normalizeText,
} from './linter.ts';
import { analyzeBriefRequest } from './parser.ts';
import { isVagueAcknowledgementOnly } from './reply.ts';
import { classifyPolarity, inspectExplicitDate, isGreetingOrFiller, splitScopeClauses } from './rules.ts';
import { normalizeTypoText } from './typo.ts';
import type {
  BriefAnalysis,
  BriefItem,
  ScopeBaseline,
  ScopeBaselineItem,
  ScopeCreepDiffResult,
  ScopeCreepFinding,
} from './types.ts';

const MAX_DIFF_CHARS = 100_000;

const MULTIWORD_RELATIVE_TIME_RE =
  /\b(?:next\s+week|this\s+week|next\s+month|this\s+month|next\s+quarter|this\s+quarter|end\s+of\s+(?:the\s+)?(?:week|month|quarter|year))\b/i;

const SINGLEWORD_RELATIVE_TIME_RE =
  /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|tonight|soon|asap|later|earlier|sometime)\b/i;

const RELATIVE_TIME_RE =
  /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|next\s+week|this\s+week|next\s+month|this\s+month|next\s+quarter|this\s+quarter|end\s+of\s+(?:the\s+)?(?:week|month|quarter|year)|tomorrow|today|tonight|soon|asap|later|earlier|sometime)\b/i;

const NON_DEADLINE_TIME_NOISE_RE =
  /\b(?:monday|mon|tuesday|tue|wednesday|wed|thursday|thu|friday|fri|saturday|sat|sunday|sun)\s*(?:[-–]|to|through)\s*(?:monday|mon|tuesday|tue|wednesday|wed|thursday|thu|friday|fri|saturday|sat|sunday|sun)\b|\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+(?:hours?|schedule|shifts?|classes?|sessions?|availability)\b|\btoday['’]?s\s+(?:menu|specials?|news|deals?|offers?|prices?|hours?|schedule)\b|\b(?:later|earlier)\s+(?:in\s+(?:the\s+)?(?:page|footer|header|flow|phase|checkout)|on\s+(?:the\s+)?(?:page|site))\b/gi;

const TIMELINE_CONTEXT_RE =
  /\b(?:launch|deliver|delivery|live|go\s+live|ship|release|deadline|target|timeline|schedule|due|finish|complete|done|ready|push(?:\s+it)?|move(?:\s+it)?|need\s+(?:it|this|that|the\s+(?:site|website|project))|by|before|until)\b/i;

const TENTATIVE_DATE_RE =
  /\b(?:maybe|perhaps|possibly|roughly|approx(?:imately)?|around|tentative(?:ly)?|probably|unsure|not\s+sure)\b/i;

const APPROXIMATE_BUDGET_RE =
  /\b(?:around|approx(?:imately)?|roughly|about|maybe|stretch|flexible)\b/i;

const NEGATED_START_RE =
  /^(?:(?:still|also|yes|confirmed|confirming|keep|please)\s+)*(?:no|not|skip(?:ping)?|without|exclude(?:d|ing)?|avoid|never|omit(?:ting)?|leave\s+out|hold\s+off|don't|do\s+not)\b|\bstays?\s+excluded\b|\bout\s+of\s+scope\b/i;

const NEGATED_RAW_STRIP_RE =
  /^(?:no|not|without|never(?:\s+(?:add|include|allow|build|have))?|don't\s+add|do\s+not\s+add|dont\s+add|exclude|skip|hold\s+off\s+on|leave\s+out|don't\s+need|do\s+not\s+need|don't\s+want|do\s+not\s+want|avoid)\s+/i;

function extractRelativeTimelineMention(text: string): string | null {
  const cleaned = text.replace(NON_DEADLINE_TIME_NOISE_RE, ' ');
  const multi = MULTIWORD_RELATIVE_TIME_RE.exec(cleaned);
  if (multi) {
    return multi[0];
  }
  const single = SINGLEWORD_RELATIVE_TIME_RE.exec(cleaned);
  if (single && TIMELINE_CONTEXT_RE.test(cleaned)) {
    return single[0];
  }
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhraseOrPlural(haystack: string, phrase: string): boolean {
  const re = new RegExp(
    `(?:^|[^a-z0-9])${escapeRegExp(phrase)}(?:e?s)?(?:$|[^a-z0-9])`,
    'i',
  );
  return re.test(haystack);
}

const CHANNEL_TRANSFER_VERB_RE =
  /\b(?:send(?:ing)?|sent|share(?:d|ing)?|forward(?:ed|ing)?|emailed?|upload(?:ed|ing)?|drop(?:ped|ping)?|ping(?:ed|ing)?|messag(?:e|ed|ing)|text(?:ed|ing)?|whatsapp(?:ed|ing)?)\b/i;

const FEATURE_WIDGET_WORDS_RE =
  /\b(?:widget|button|chat(?:bot)?|plugin|integration|bubble|embed(?:ded)?|on\s+(?:the\s+)?(?:site|website|store|app|page)|to\s+(?:the\s+)?(?:site|website|store|app|page)|support\s+channel)\b/i;

const CLIENT_SUPPLIED_LOGO_RE =
  /\b(?:our|my|the\s+existing)\s+(?:existing\s+)?logo(?:\s+(?:png|svg|file|files|pack|assets?))?\b|\blogo\s+(?:png|svg|files?)\b/i;

const LOGO_DESIGN_REQUEST_RE =
  /\b(?:design|create|make|build|redesign|refresh|revamp|new\s+logo|need\s+(?:a|an)\s+logo|want\s+(?:a|an)\s+logo)\b/i;

function isChannelTransferMention(clauseText: string): boolean {
  return CHANNEL_TRANSFER_VERB_RE.test(clauseText) && !FEATURE_WIDGET_WORDS_RE.test(clauseText);
}

function isClientAssetLogoHandoff(clauseText: string): boolean {
  return (
    (CHANNEL_TRANSFER_VERB_RE.test(clauseText) || CLIENT_SUPPLIED_LOGO_RE.test(clauseText)) &&
    !LOGO_DESIGN_REQUEST_RE.test(clauseText)
  );
}

function areDatesCanonicalEqual(
  rawA: string,
  rawB: string,
  allowYearlessExactMonthDay = false,
): boolean {
  const a = inspectExplicitDate(rawA);
  const b = inspectExplicitDate(rawB);
  if (a.canonicalDate && b.canonicalDate) {
    if (a.canonicalDate === b.canonicalDate) {
      return true;
    }
    if (allowYearlessExactMonthDay) {
      const yA = a.canonicalDate.slice(0, 4);
      const yB = b.canonicalDate.slice(0, 4);
      const mdA = a.canonicalDate.slice(4);
      const mdB = b.canonicalDate.slice(4);
      if ((yA === '0000' && yB !== '0000') || (yB === '0000' && yA !== '0000')) {
        return mdA === mdB;
      }
    }
    return false;
  }
  return extractNormalizedDateToken(rawA) === extractNormalizedDateToken(rawB);
}

function toBaselineItem(
  item: BriefItem,
  analysis: BriefAnalysis,
): ScopeBaselineItem {
  const key = item.key ?? '';
  const concept = KEY_TO_CONCEPT.get(key.toLowerCase())?.concept;
  const sourceMessageLabel =
    item.provenance === 'builder'
      ? 'Builder edit'
      : messageLabelFor(analysis, item.sourceMessageId);
  return {
    id: item.id,
    cardId: item.cardId,
    key,
    concept,
    text: item.text,
    quote: item.quote ?? item.text,
    sourceMessageLabel,
    scopeTag: item.scopeTag,
    status: item.status,
  };
}

function conceptForItem(item: BriefItem): string | undefined {
  if (item.key) {
    const mapped = KEY_TO_CONCEPT.get(item.key.toLowerCase())?.concept;
    if (mapped) return mapped;
  }
  const detected = detectConceptsInText(`${item.text} ${item.quote ?? ''}`);
  return detected[0]?.concept;
}

/**
 * Generates a fixed-template client reply repeating only the client's earlier
 * quote and the newly requested or changed item, without inventing prices,
 * hours, or new deadlines.
 */
export function generateScopeCreepReply(
  finding: Pick<
    ScopeCreepFinding,
    'kind' | 'newItemText' | 'earlierQuote' | 'earlierSourceLabel'
  >,
): string {
  const safeNew = sanitizeExportField(finding.newItemText);
  const earlierRef = finding.earlierQuote
    ? `${sanitizeExportField(finding.earlierSourceLabel ?? 'Original Request')}: "${sanitizeExportField(finding.earlierQuote)}"`
    : 'our locked scope';

  switch (finding.kind) {
    case 'rerequested_exclusion':
      return `Earlier you noted (${earlierRef}). Your latest message asks for "${safeNew}". That is outside our locked scope — please confirm if you want to keep the locked scope or handle this as a separate change.`;
    case 'new_scope':
      return `Your latest message adds "${safeNew}", which was not in our locked scope. Please confirm if you want to keep the locked scope or discuss this as a separate addition.`;
    case 'changed_date':
      return `Earlier you stated (${earlierRef}). Your latest message mentions "${safeNew}". Please confirm which target date applies so we can align on the timeline.`;
    case 'changed_budget':
      return `Earlier you stated (${earlierRef}). Your latest message mentions "${safeNew}". Please confirm which budget applies so we can keep the scope aligned.`;
    case 'unclear_shift':
      return `Earlier you noted (${earlierRef}). Your latest message mentions "${safeNew}", which is still unclear. Please confirm an exact date or budget figure.`;
  }
}

function canonicalBaselineSignature(
  baseline: Pick<
    ScopeBaseline,
    'included' | 'excluded' | 'deferred' | 'explicitDate' | 'numericBudget'
  >,
): string {
  const budgetSig = baseline.numericBudget
    ? `${baseline.numericBudget.currency ?? ''}:${baseline.numericBudget.amount ?? baseline.numericBudget.digits}`
    : '';
  const dateSig = baseline.explicitDate
    ? (inspectExplicitDate(baseline.explicitDate.token).canonicalDate ??
      baseline.explicitDate.token)
    : '';
  const sig = (items: ScopeBaselineItem[]) =>
    items
      .map((i) => {
        if (i.key === 'budget' && budgetSig) {
          return `${i.key}|${budgetSig}`;
        }
        if (i.key === 'deadline_date') {
          const tok = extractNormalizedDateToken(i.text);
          const canon = tok ? inspectExplicitDate(tok).canonicalDate : dateSig || null;
          if (canon) {
            return `${i.key}|${canon}`;
          }
        }
        return `${i.key}|${normalizeText(i.text)}`;
      })
      .sort()
      .join(';;');
  return [
    sig(baseline.included),
    sig(baseline.excluded),
    sig(baseline.deferred),
    dateSig,
    budgetSig,
  ].join('||');
}

/** Computes a deterministic 6-hex content hash for unambiguous baseline receipts. */
export function computeBaselineContentHash(
  baseline: Pick<
    ScopeBaseline,
    'included' | 'excluded' | 'deferred' | 'explicitDate' | 'numericBudget'
  >,
): string {
  const input = canonicalBaselineSignature(baseline);
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

/**
 * Freezes a client-grounded scope baseline snapshot from the current analysis,
 * excluding unconfirmed builder-only guesses.
 */
export function createScopeBaseline(
  analysis: BriefAnalysis,
  options?: { lockedAt?: string; version?: number; supersedesBaselineId?: string },
): ScopeBaseline {
  // Include client/reply items and explicitly Confirmed builder-edited card items; exclude Missing gaps & unconfirmed builder notes
  const groundedItems = analysis.items.filter(
    (item) =>
      item.status !== 'Missing' &&
      (item.provenance !== 'builder' || item.status === 'Confirmed'),
  );

  const included: ScopeBaselineItem[] = [];
  const excluded: ScopeBaselineItem[] = [];
  const deferred: ScopeBaselineItem[] = [];
  const unclear: ScopeBaselineItem[] = [];

  for (const item of groundedItems) {
    const entry = toBaselineItem(item, analysis);
    if (item.scopeTag === 'Excluded') {
      excluded.push(entry);
    } else if (item.scopeTag === 'Deferred') {
      deferred.push(entry);
    } else if (item.status === 'Unclear') {
      unclear.push(entry);
    } else if (item.status === 'Confirmed' && item.scopeTag === 'Included') {
      included.push(entry);
    }
  }

  let explicitDate: ScopeBaseline['explicitDate'];
  let relativeDeadline: ScopeBaseline['relativeDeadline'];
  for (const item of groundedItems) {
    if (item.cardId !== 'deadline') continue;
    if (item.scopeTag === 'Excluded' || item.scopeTag === 'Deferred') continue;
    const source = `${item.quote ?? ''} ${item.text}`;
    const token = extractNormalizedDateToken(source);
    if (token && item.status === 'Confirmed' && item.scopeTag === 'Included') {
      explicitDate = {
        token,
        quote: item.quote ?? item.text,
        sourceMessageLabel:
          item.provenance === 'builder'
            ? 'Builder edit'
            : messageLabelFor(analysis, item.sourceMessageId),
      };
      break;
    }
    if (
      !relativeDeadline &&
      item.status === 'Unclear' &&
      !token &&
      RELATIVE_TIME_RE.test(source)
    ) {
      relativeDeadline = {
        quote: item.quote ?? item.text,
        sourceMessageLabel: messageLabelFor(analysis, item.sourceMessageId),
      };
    }
  }

  let numericBudget: ScopeBaseline['numericBudget'];
  for (const item of groundedItems) {
    if (item.key !== 'budget') continue;
    if (item.status !== 'Confirmed' || item.scopeTag !== 'Included') continue;
    const source = `${item.quote ?? ''} ${item.text}`;
    const parsed = extractNormalizedBudget(source);
    if (parsed) {
      numericBudget = {
        digits: parsed.digits,
        raw: parsed.raw,
        currency: parsed.currency,
        amount: parsed.amount,
        quote: item.quote ?? item.text,
        sourceMessageLabel:
          item.provenance === 'builder'
            ? 'Builder edit'
            : messageLabelFor(analysis, item.sourceMessageId),
      };
      break;
    }
  }

  const includedConceptSet = new Set(
    included.map((i) => i.concept).filter((c): c is string => Boolean(c)),
  );
  const excludedConceptSet = new Set(
    excluded.map((i) => i.concept).filter((c): c is string => Boolean(c)),
  );
  const rawNegatedClauses = getClientNegatedClauses(analysis)
    .map((neg) => ({
      quote: neg.quote,
      concept: detectConceptsInText(neg.quote)[0]?.concept,
      messageLabel: messageLabelFor(analysis, neg.messageId),
    }))
    .filter(
      (neg) =>
        !(
          neg.concept &&
          includedConceptSet.has(neg.concept) &&
          !excludedConceptSet.has(neg.concept)
        ),
    );

  const version = Math.max(1, options?.version ?? 1);
  const uninformedCount = analysis.conflicts.filter(
    (c) => !c.resolvedAction || c.clientInformed === false,
  ).length;
  const draftBaseline: ScopeBaseline = {
    id: `baseline-v${version}-${Date.now()}`,
    schemaVersion: 1,
    version,
    ...(options?.supersedesBaselineId
      ? { supersedesBaselineId: options.supersedesBaselineId }
      : {}),
    ...(uninformedCount > 0
      ? { lockedWithUninformedConflicts: uninformedCount }
      : {}),
    lockedAt: options?.lockedAt ?? new Date().toISOString(),
    included,
    excluded,
    deferred,
    unclear,
    explicitDate,
    relativeDeadline,
    numericBudget,
    rawNegatedClauses,
    sourceMessages: analysis.messages.map((m) => ({ id: m.id, label: m.label, text: '' })),
  };
  return {
    ...draftBaseline,
    contentHash: computeBaselineContentHash(draftBaseline),
  };
}

/**
 * Compares two baselines canonically (sorted items + normalized date/budget)
 * so trivial re-renders do not unlock Lock v2.
 */
export function areBaselinesCanonicallyEqual(
  a: ScopeBaseline,
  b: ScopeBaseline,
): boolean {
  return canonicalBaselineSignature(a) === canonicalBaselineSignature(b);
}

/**
 * Summarizes agreed scope changes between two locked baseline versions (e.g., v1 -> v2).
 */
export function diffBaselineVersions(
  previous: ScopeBaseline,
  current: ScopeBaseline,
): string[] {
  const changes: string[] = [];
  const prevIncluded = new Set(previous.included.map((i) => i.key || normalizeText(i.text)));
  const currIncluded = new Set(current.included.map((i) => i.key || normalizeText(i.text)));
  const prevExcluded = new Set(previous.excluded.map((i) => i.key || normalizeText(i.text)));

  for (const item of current.included) {
    const sig = item.key || normalizeText(item.text);
    if (!prevIncluded.has(sig)) {
      changes.push(
        prevExcluded.has(sig)
          ? `Moved from Excluded to Included: ${item.text}`
          : `Added to Included scope: ${item.text}`,
      );
    }
  }
  for (const item of previous.included) {
    const sig = item.key || normalizeText(item.text);
    if (!currIncluded.has(sig)) {
      changes.push(`Removed from Included scope: ${item.text}`);
    }
  }

  const prevDate = previous.explicitDate?.token ?? '';
  const currDate = current.explicitDate?.token ?? '';
  if (prevDate !== currDate) {
    changes.push(
      `Launch date updated: ${previous.explicitDate?.quote ?? 'None'} → ${current.explicitDate?.quote ?? 'None'}`,
    );
  }

  const prevBudget = previous.numericBudget
    ? `${previous.numericBudget.currency ?? ''}:${previous.numericBudget.amount ?? previous.numericBudget.digits}`
    : '';
  const currBudget = current.numericBudget
    ? `${current.numericBudget.currency ?? ''}:${current.numericBudget.amount ?? current.numericBudget.digits}`
    : '';
  if (prevBudget !== currBudget) {
    changes.push(
      `Budget updated: ${previous.numericBudget?.raw ?? 'None'} → ${current.numericBudget?.raw ?? 'None'}`,
    );
  }

  return changes;
}

/**
 * Returns deliverable vs. exclusion counts from a locked baseline, excluding
 * date/budget constraints from the deliverable count so summary matches cards.
 */
export function summarizeBaselineCounts(baseline: ScopeBaseline): {
  deliverablesCount: number;
  excludedCount: number;
  deferredCount: number;
  unclearCount: number;
} {
  const deliverablesCount = baseline.included.filter(
    (item) =>
      item.key !== 'budget' &&
      item.key !== 'performance_constraint' &&
      item.cardId !== 'deadline',
  ).length;
  return {
    deliverablesCount,
    excludedCount: baseline.excluded.length,
    deferredCount: baseline.deferred.length,
    unclearCount: baseline.unclear.length,
  };
}

/**
 * Exports a plain-language scope receipt suitable for sharing with a client,
 * strictly repeating recorded client quotes without inventing estimates.
 */
export function formatScopeReceipt(baseline: ScopeBaseline): string {
  const versionLabel = `v${baseline.version ?? 1}`;
  const counts = summarizeBaselineCounts(baseline);
  const summaryParts = [
    `${counts.deliverablesCount} ${counts.deliverablesCount === 1 ? 'deliverable' : 'deliverables'}`,
    `${counts.excludedCount} excluded`,
  ];
  if (baseline.numericBudget) {
    summaryParts.push(
      `budget ${sanitizeExportField(baseline.numericBudget.quote.replace(/^budget\s+/i, ''))}`,
    );
  }
  if (baseline.explicitDate) {
    summaryParts.push(`target ${sanitizeExportField(baseline.explicitDate.quote)}`);
  } else if (baseline.relativeDeadline) {
    summaryParts.push(`timeline (unclear) ${sanitizeExportField(baseline.relativeDeadline.quote)}`);
  }

  const hash = baseline.contentHash ?? computeBaselineContentHash(baseline);
  const importedNote = baseline.importedFromVersion
    ? ` [imported from v${baseline.importedFromVersion}]`
    : '';
  const lines: string[] = [
    'LOCKED SCOPE RECEIPT',
    `Version: ${versionLabel} (${sanitizeExportField(hash)})${baseline.supersedesBaselineId ? ' (updated agreed scope)' : ''}${importedNote}`,
    `Summary: ${summaryParts.join(' · ')}`,
    `Locked: ${sanitizeExportField(baseline.lockedAt)}`,
    baseline.clientAcknowledged
      ? `CLIENT ACKNOWLEDGEMENT (as entered by builder — unverified): Acknowledged via ${sanitizeExportField(baseline.clientAcknowledged.channel)} on ${sanitizeExportField(baseline.clientAcknowledged.acknowledgedAt)} ("${sanitizeExportField(baseline.clientAcknowledged.confirmationQuote)}")`
      : 'CLIENT ACKNOWLEDGEMENT: NOT ACKNOWLEDGED BY CLIENT (builder-only snapshot)',
    ...(baseline.lockedWithUninformedConflicts
      ? [
          `Audit note: Locked with ${baseline.lockedWithUninformedConflicts} conflict(s) not confirmed with the client`,
        ]
      : []),
    '',
    `Calibrated trust: ${baseline.included.length + baseline.excluded.length + baseline.deferred.length} Confident · ${baseline.unclear.length} Likely — verify`,
    '',
    'Included Scope [Confident]:',
  ];

  if (baseline.included.length === 0) {
    lines.push('- (None confirmed yet)');
  } else {
    for (const item of baseline.included) {
      lines.push(
        `- ${sanitizeExportField(item.text)} (${sanitizeExportField(item.sourceMessageLabel)}: "${sanitizeExportField(item.quote)}")`,
      );
    }
  }

  lines.push('', 'Explicitly Excluded:');
  if (baseline.excluded.length === 0) {
    lines.push('- (None stated)');
  } else {
    for (const item of baseline.excluded) {
      lines.push(
        `- ${sanitizeExportField(item.text)} (${sanitizeExportField(item.sourceMessageLabel)}: "${sanitizeExportField(item.quote)}")`,
      );
    }
  }

  if (baseline.deferred.length > 0) {
    lines.push('', 'Deferred (Later Phase):');
    for (const item of baseline.deferred) {
      lines.push(
        `- ${sanitizeExportField(item.text)} (${sanitizeExportField(item.sourceMessageLabel)}: "${sanitizeExportField(item.quote)}")`,
      );
    }
  }

  lines.push('', 'Timeline & Budget:');
  lines.push(
    baseline.explicitDate
      ? `- Target launch date: ${sanitizeExportField(baseline.explicitDate.quote)} (${sanitizeExportField(baseline.explicitDate.sourceMessageLabel)})`
      : baseline.relativeDeadline
        ? `- Target timeline (still unclear): "${sanitizeExportField(baseline.relativeDeadline.quote)}" (${sanitizeExportField(baseline.relativeDeadline.sourceMessageLabel)})`
        : '- Target launch date: Not confirmed',
  );
  lines.push(
    baseline.numericBudget
      ? `- Stated budget: ${sanitizeExportField(baseline.numericBudget.quote)} (${sanitizeExportField(baseline.numericBudget.sourceMessageLabel)})`
      : '- Stated budget: Not stated',
  );

  if (baseline.unclear.length > 0) {
    lines.push('', 'Open / Unclear Items [Likely — verify]:');
    for (const item of baseline.unclear) {
      lines.push(
        `- ${sanitizeExportField(item.text)} (${sanitizeExportField(item.sourceMessageLabel)}: "${sanitizeExportField(item.quote)}")`,
      );
    }
  }

  return lines.join('\n');
}

/**
 * Diffs a later client message against a frozen baseline to flag new scope,
 * re-requested exclusions, changed explicit dates/budgets, and unclear shifts.
 */
export function diffAgainstScopeBaseline(
  baseline: ScopeBaseline,
  messageText: string,
  options?: { customVagueWords?: string[]; referenceDate?: Date },
): ScopeCreepDiffResult {
  const trimmed = messageText.trim().slice(0, MAX_DIFF_CHARS);
  if (!trimmed || isVagueAcknowledgementOnly(trimmed)) {
    return {
      messageText,
      findings: [],
      unmappedClauses: [],
      hasCreep: false,
      hasUnclearShift: false,
      combinedReply: '',
    };
  }

  const parsed = analyzeBriefRequest(trimmed, {
    customVagueWords: options?.customVagueWords,
    referenceDate: options?.referenceDate,
  });

  const findings: ScopeCreepFinding[] = [];
  const baselineIncludedKeys = new Set(
    baseline.included.map((i) => i.key.toLowerCase()).filter(Boolean),
  );
  const baselineIncludedConcepts = new Set(
    baseline.included.map((i) => i.concept).filter((c): c is string => Boolean(c)),
  );
  const hasBaselineSiteGoal = Array.from(baselineIncludedKeys).some((k) =>
    k.startsWith('site_'),
  );
  const baselineExcludedByKey = new Map<string, ScopeBaselineItem[]>();
  const baselineExcludedByConcept = new Map<string, ScopeBaselineItem[]>();
  for (const ex of baseline.excluded) {
    if (ex.key) {
      const k = ex.key.toLowerCase();
      const list = baselineExcludedByKey.get(k) ?? [];
      list.push(ex);
      baselineExcludedByKey.set(k, list);
    }
    if (ex.concept) {
      const list = baselineExcludedByConcept.get(ex.concept) ?? [];
      list.push(ex);
      baselineExcludedByConcept.set(ex.concept, list);
    }
  }

  const flaggedConcepts = new Set<string>();
  const flaggedKeys = new Set<string>();
  const rawClauses = splitScopeClauses(trimmed);
  const clauseTexts = rawClauses.length > 0 ? rawClauses : [trimmed];
  const positiveSegments = clauseTexts
    .map((text) => ({ text, norm: normalizeTypoText(text) }))
    .filter((seg) => seg.text.length >= 2 && /[a-z0-9]/i.test(seg.text));

  // 1. Re-requested exclusions (mapped items + per-concept polarity checks + unmapped raw negated clauses)
  for (const seg of positiveSegments) {
    const conceptsInSeg = detectConceptsInText(seg.text);
    for (const c of conceptsInSeg) {
      const hitPolarity = classifyPolarity(seg.norm, c.index ?? seg.norm.length);
      if (hitPolarity.reason === HINGLISH_UNVERIFIED_REASON) {
        if (!flaggedConcepts.has(c.concept)) {
          flaggedConcepts.add(c.concept);
          const draft: Omit<ScopeCreepFinding, 'replyText'> = {
            id: `creep-hinglish-${c.concept}`,
            kind: 'unclear_shift',
            severity: 'info',
            label: `${HINGLISH_UNVERIFIED_REASON}`,
            newItemText: seg.text,
            details: `Clause contains Hinglish wording ("${seg.text}") affecting "${c.label}" — confirm manually with the client.`,
            status: 'Unclear',
          };
          findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
        }
        continue;
      }
      if (hitPolarity.scopeTag === 'Excluded' || hitPolarity.scopeTag === 'Deferred') {
        continue;
      }
      const candidates = baselineExcludedByConcept.get(c.concept);
      const matchedEx = candidates?.find(
        (ex) => !isDisjointSpecificSubchannel(c.concept, ex.quote, seg.text),
      );
      if (matchedEx && !flaggedConcepts.has(c.concept)) {
        flaggedConcepts.add(c.concept);
        const draft: Omit<ScopeCreepFinding, 'replyText'> = {
          id: `creep-readd-${c.concept}`,
          kind: 'rerequested_exclusion',
          severity: 'danger',
          label: 'Re-requested exclusion',
          newItemText: seg.text,
          earlierQuote: matchedEx.quote,
          earlierSourceLabel: matchedEx.sourceMessageLabel,
          details: `Re-requested excluded scope (${matchedEx.sourceMessageLabel}: "${matchedEx.quote}").`,
          status: 'Flagged',
        };
        findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
      }
    }

    // Check unmapped raw negated clauses from baseline
    if (!NEGATED_START_RE.test(seg.norm)) {
      const normSeg = normalizeText(seg.norm);
      for (const neg of baseline.rawNegatedClauses) {
        const stripped = normalizeText(neg.quote.replace(NEGATED_RAW_STRIP_RE, ''));
        if (
          stripped.length >= 4 &&
          containsWholePhraseOrPlural(normSeg, stripped) &&
          !flaggedKeys.has(`raw:${stripped}`)
        ) {
          const rawIdx = normSeg.indexOf(stripped);
          if (
            classifyPolarity(normSeg, rawIdx >= 0 ? rawIdx : 0).scopeTag === 'Excluded'
          ) {
            continue;
          }
          const overriddenByIncluded = Boolean(
            neg.concept &&
              baselineIncludedConcepts.has(neg.concept) &&
              !baselineExcludedByConcept.has(neg.concept),
          );
          const disjoint = Boolean(
            neg.concept && isDisjointSpecificSubchannel(neg.concept, neg.quote, seg.text),
          );
          if (
            overriddenByIncluded ||
            disjoint ||
            (neg.concept && flaggedConcepts.has(neg.concept))
          ) {
            continue;
          }
          flaggedKeys.add(`raw:${stripped}`);
          const draft: Omit<ScopeCreepFinding, 'replyText'> = {
            id: `creep-readd-raw-${flaggedKeys.size}`,
            kind: 'rerequested_exclusion',
            severity: 'danger',
            label: 'Re-requested exclusion',
            newItemText: seg.text,
            earlierQuote: neg.quote,
            earlierSourceLabel: neg.messageLabel,
            details: `Re-requested excluded scope (${neg.messageLabel}: "${neg.quote}").`,
            status: 'Flagged',
          };
          findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
        }
      }
    }
  }

  for (const item of parsed.items) {
    if (item.status === 'Missing' || item.scopeTag === 'Excluded') continue;
    const keyLower = (item.key ?? '').toLowerCase();
    const concept = conceptForItem(item);
    const candidateText = item.quote ?? item.text;
    const candidates =
      baselineExcludedByKey.get(keyLower) ??
      (concept ? baselineExcludedByConcept.get(concept) : undefined);
    const matchedEx = candidates?.find(
      (ex) => !(concept && isDisjointSpecificSubchannel(concept, ex.quote, candidateText)),
    );
    if (matchedEx && !flaggedKeys.has(keyLower) && !(concept && flaggedConcepts.has(concept))) {
      if (keyLower) flaggedKeys.add(keyLower);
      if (concept) flaggedConcepts.add(concept);
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: `creep-readd-item-${item.id}`,
        kind: 'rerequested_exclusion',
        severity: 'danger',
        label: 'Re-requested exclusion',
        newItemText: candidateText,
        earlierQuote: matchedEx.quote,
        earlierSourceLabel: matchedEx.sourceMessageLabel,
        details: `Re-requested excluded scope (${matchedEx.sourceMessageLabel}: "${matchedEx.quote}").`,
        status: 'Flagged',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    }
  }

  // 2. Date changes, new deadline constraints, and relative/unclear timeline shifts
  const nonExcludedDeadlineItems = parsed.items.filter(
    (i) => i.cardId === 'deadline' && i.scopeTag !== 'Excluded',
  );
  const msgDateToken = extractNormalizedDateToken(trimmed);
  const relMention = extractRelativeTimelineMention(trimmed);
  const msgDateInfo = msgDateToken
    ? inspectExplicitDate(msgDateToken, options?.referenceDate)
    : null;
  const isUnclearDate = Boolean(
    msgDateToken &&
      ((msgDateInfo && (!msgDateInfo.isValid || msgDateInfo.isAmbiguousOrder || msgDateInfo.isPast)) ||
        TENTATIVE_DATE_RE.test(trimmed)),
  );
  const dateItemQuote =
    nonExcludedDeadlineItems.find((i) => i.quote)?.quote ?? msgDateToken ?? '';
  const baselineUnclearDateTokens = baseline.unclear
    .map((u) => extractNormalizedDateToken(`${u.quote} ${u.text}`))
    .filter((t): t is string => Boolean(t));
  const repeatsBaselineUnclearDate = Boolean(
    msgDateToken &&
      baselineUnclearDateTokens.some((ut) => areDatesCanonicalEqual(msgDateToken, ut)),
  );

  if (baseline.explicitDate) {
    if (msgDateToken) {
      const lockedDateCount = new Set(
        baseline.included
          .filter((i) => i.key === 'deadline_date')
          .map((i) => extractNormalizedDateToken(`${i.quote} ${i.text}`))
          .filter((t): t is string => Boolean(t)),
      ).size;
      const sameDate = areDatesCanonicalEqual(
        msgDateToken,
        baseline.explicitDate.token,
        lockedDateCount === 1,
      );
      if (isUnclearDate) {
        const draft: Omit<ScopeCreepFinding, 'replyText'> = {
          id: 'creep-unclear-date-shift',
          kind: 'unclear_shift',
          severity: 'info',
          label: 'Unclear timeline shift',
          newItemText: dateItemQuote || msgDateToken,
          earlierQuote: baseline.explicitDate.quote,
          earlierSourceLabel: baseline.explicitDate.sourceMessageLabel,
          details: 'Tentative or ambiguous date stays Unclear until an exact calendar date is confirmed.',
          status: 'Unclear',
        };
        findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
      } else if (!sameDate) {
        const draft: Omit<ScopeCreepFinding, 'replyText'> = {
          id: 'creep-changed-date',
          kind: 'changed_date',
          severity: 'warning',
          label: 'Changed launch date',
          newItemText: dateItemQuote || msgDateToken,
          earlierQuote: baseline.explicitDate.quote,
          earlierSourceLabel: baseline.explicitDate.sourceMessageLabel,
          details: `Target date differs from locked ${baseline.explicitDate.sourceMessageLabel} ("${baseline.explicitDate.quote}").`,
          status: 'Flagged',
        };
        findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
      }
    } else if (relMention) {
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: 'creep-unclear-date-shift',
        kind: 'unclear_shift',
        severity: 'info',
        label: 'Unclear timeline shift',
        newItemText: relMention,
        earlierQuote: baseline.explicitDate.quote,
        earlierSourceLabel: baseline.explicitDate.sourceMessageLabel,
        details: 'Relative timeline change stays Unclear until an exact calendar date is confirmed.',
        status: 'Unclear',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    }
  } else if (baseline.relativeDeadline) {
    if (msgDateToken && !isUnclearDate) {
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: 'creep-specified-date',
        kind: 'changed_date',
        severity: 'warning',
        label: 'Target launch date specified',
        newItemText: dateItemQuote || msgDateToken,
        earlierQuote: baseline.relativeDeadline.quote,
        earlierSourceLabel: baseline.relativeDeadline.sourceMessageLabel,
        details: `New message proposes explicit target date against previously unclear timeline ("${baseline.relativeDeadline.quote}").`,
        status: 'Flagged',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    } else if (isUnclearDate || relMention) {
      const newText = dateItemQuote || relMention || trimmed;
      if (normalizeText(newText) !== normalizeText(baseline.relativeDeadline.quote)) {
        const draft: Omit<ScopeCreepFinding, 'replyText'> = {
          id: 'creep-unclear-relative-shift',
          kind: 'unclear_shift',
          severity: 'info',
          label: 'Unclear timeline shift',
          newItemText: newText,
          earlierQuote: baseline.relativeDeadline.quote,
          earlierSourceLabel: baseline.relativeDeadline.sourceMessageLabel,
          details: 'Relative or tentative timeline shift stays Unclear.',
          status: 'Unclear',
        };
        findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
      }
    }
  } else if (msgDateToken && nonExcludedDeadlineItems.length > 0 && !repeatsBaselineUnclearDate) {
    if (isUnclearDate) {
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: 'creep-unclear-new-date',
        kind: 'unclear_shift',
        severity: 'info',
        label: 'Unclear timeline addition',
        newItemText: dateItemQuote || msgDateToken,
        details: 'Tentative or ambiguous deadline stays Unclear until an exact calendar date is confirmed.',
        status: 'Unclear',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    } else {
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: 'creep-new-deadline',
        kind: 'new_scope',
        severity: 'warning',
        label: 'New target launch date',
        newItemText: dateItemQuote || msgDateToken,
        details: `New deadline ("${dateItemQuote || msgDateToken}") was not in the locked baseline scope.`,
        status: 'Flagged',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    }
  } else if (relMention && nonExcludedDeadlineItems.length > 0) {
    const draft: Omit<ScopeCreepFinding, 'replyText'> = {
      id: 'creep-unclear-new-relative',
      kind: 'unclear_shift',
      severity: 'info',
      label: 'Unclear timeline addition',
      newItemText: relMention,
      details: 'New relative timeline mention stays Unclear until an exact calendar date is confirmed.',
      status: 'Unclear',
    };
    findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
  }

  // 3. Numeric budget changes, additions, and approximate/unclear shifts
  const msgBudget = extractNormalizedBudget(trimmed);
  const nonExcludedBudgetItem = parsed.items.find(
    (i) => i.key === 'budget' && i.scopeTag !== 'Excluded',
  );
  if (baseline.numericBudget && msgBudget) {
    const parsedBaseBudget = extractNormalizedBudget(baseline.numericBudget.raw);
    const baseAmount = baseline.numericBudget.amount ?? parsedBaseBudget?.amount;
    const baseCurrency = baseline.numericBudget.currency ?? parsedBaseBudget?.currency;
    const sameBudget =
      baseAmount !== undefined && msgBudget.amount !== undefined
        ? baseAmount === msgBudget.amount &&
          (!baseCurrency || baseCurrency === msgBudget.currency)
        : msgBudget.digits === baseline.numericBudget.digits;
    if (!sameBudget) {
      if (APPROXIMATE_BUDGET_RE.test(trimmed)) {
        const draft: Omit<ScopeCreepFinding, 'replyText'> = {
          id: 'creep-unclear-budget-shift',
          kind: 'unclear_shift',
          severity: 'info',
          label: 'Unclear budget shift',
          newItemText: msgBudget.raw,
          earlierQuote: baseline.numericBudget.quote,
          earlierSourceLabel: baseline.numericBudget.sourceMessageLabel,
          details: 'Approximate budget shift stays Unclear until an exact figure is confirmed.',
          status: 'Unclear',
        };
        findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
      } else {
        const draft: Omit<ScopeCreepFinding, 'replyText'> = {
          id: 'creep-changed-budget',
          kind: 'changed_budget',
          severity: 'warning',
          label: 'Changed budget',
          newItemText: msgBudget.raw,
          earlierQuote: baseline.numericBudget.quote,
          earlierSourceLabel: baseline.numericBudget.sourceMessageLabel,
          details: `Budget figure differs from locked ${baseline.numericBudget.sourceMessageLabel} ("${baseline.numericBudget.quote}").`,
          status: 'Flagged',
        };
        findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
      }
    }
  } else if (!baseline.numericBudget && msgBudget && nonExcludedBudgetItem) {
    if (APPROXIMATE_BUDGET_RE.test(trimmed)) {
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: 'creep-unclear-new-budget',
        kind: 'unclear_shift',
        severity: 'info',
        label: 'Unclear budget addition',
        newItemText: msgBudget.raw,
        details: 'Approximate budget mention stays Unclear until an exact figure is confirmed.',
        status: 'Unclear',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    } else {
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: 'creep-new-budget',
        kind: 'new_scope',
        severity: 'warning',
        label: 'New budget constraint',
        newItemText: nonExcludedBudgetItem.quote ?? msgBudget.raw,
        details: `Budget ("${nonExcludedBudgetItem.quote ?? msgBudget.raw}") was not in the locked baseline scope.`,
        status: 'Flagged',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    }
  }

  // 4. New scope (confirmed included items or positive concepts not present in baseline)
  for (const item of parsed.items) {
    if (item.status !== 'Confirmed' || item.scopeTag !== 'Included') continue;
    if (item.cardId === 'deadline' || item.key === 'budget') continue;
    const keyLower = (item.key ?? '').toLowerCase();
    const concept = conceptForItem(item);

    // Ignore generic "site_website" mode restatement when baseline already includes a site_* goal,
    // while flagging pivots/upgrades (e.g. site_website -> site_ecommerce or site_webapp)
    if (keyLower === 'site_website' && hasBaselineSiteGoal) {
      continue;
    }

    // Channel transfer mentions ("send photos on WhatsApp") and client asset handoffs ("sent over our logo PNG")
    // do not count as new widget or design scope creep.
    const itemNorm = normalizeText(item.quote ?? item.text);
    const matchingClause =
      clauseTexts.find((c) => itemNorm && normalizeText(c).includes(itemNorm)) ?? trimmed;
    if (keyLower === 'live_chat' && isChannelTransferMention(matchingClause)) {
      continue;
    }
    if (keyLower === 'logo' && isClientAssetLogoHandoff(matchingClause)) {
      continue;
    }

    if (
      (keyLower && baselineIncludedKeys.has(keyLower)) ||
      (concept && baselineIncludedConcepts.has(concept)) ||
      (keyLower && flaggedKeys.has(keyLower)) ||
      (concept && flaggedConcepts.has(concept))
    ) {
      continue;
    }

    if (keyLower) flaggedKeys.add(keyLower);
    if (concept) flaggedConcepts.add(concept);

    const draft: Omit<ScopeCreepFinding, 'replyText'> = {
      id: `creep-new-${item.id}`,
      kind: 'new_scope',
      severity: 'warning',
      label: 'New scope',
      newItemText: item.quote ?? item.text,
      details: `"${item.quote ?? item.text}" was not in the locked baseline scope.`,
      status: 'Flagged',
    };
    findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
  }

  const unmappedClauses: string[] = [];
  const findingTextsNorm = findings.map((f) => normalizeText(f.newItemText));
  const UNMAPPED_ACTION_RE =
    /\b(?:add|integrate|connect|build|include|support|create|sync|stream|viewer|tool|webhook|export|dashboard|api|portal|module|migration|workflow|automation|scanner|ledger|telemetry|install|embed|implement|setup|set\s+up|feature)\b/i;
  const BENIGN_UPDATE_OR_DEFERRAL_RE =
    /\b(?:everything\s+else\s+stays|nothing\s+(?:else|new)|no\s+scope\s+changes?|got\s+your\s+invoice|processing\s+the\s+deposit|sent\s+over|emailed\s+(?:our|the)|sharing\s+sample|not\s+(?:for\s+now|asking\s+to\s+build)|abhi\s+nahi|just\s+(?:wondering|floating|checking))\b/i;

  for (const seg of positiveSegments) {
    if (isGreetingOrFiller(seg.text) || isVagueAcknowledgementOnly(seg.text)) {
      continue;
    }
    if (BENIGN_UPDATE_OR_DEFERRAL_RE.test(seg.norm) || NEGATED_START_RE.test(seg.norm)) {
      continue;
    }
    const segNorm = normalizeText(seg.norm);
    const coveredByFinding = findingTextsNorm.some(
      (ft) => ft && (ft.includes(segNorm) || segNorm.includes(ft)),
    );
    if (coveredByFinding) {
      continue;
    }
    const conceptsInSeg = detectConceptsInText(seg.text);
    const allConceptsAccounted =
      conceptsInSeg.length > 0 &&
      conceptsInSeg.every(
        (c) =>
          baselineIncludedConcepts.has(c.concept) ||
          baselineExcludedByConcept.has(c.concept) ||
          flaggedConcepts.has(c.concept),
      );
    if (allConceptsAccounted) {
      continue;
    }
    const segPolarity = classifyPolarity(seg.norm, seg.norm.length);
    if (segPolarity.scopeTag === 'Excluded' || segPolarity.scopeTag === 'Deferred') {
      continue;
    }
    const segHasDate = Boolean(extractNormalizedDateToken(seg.text) || extractRelativeTimelineMention(seg.text));
    const segHasBudget = Boolean(extractNormalizedBudget(seg.text));
    const segParsed = parsed.coverage.some(
      (cov) =>
        cov.linkedItemIds.length > 0 &&
        segNorm.length >= 4 &&
        normalizeText(cov.text).includes(segNorm),
    );
    if (segHasDate || segHasBudget || segParsed) {
      continue;
    }
    if (UNMAPPED_ACTION_RE.test(seg.norm)) {
      unmappedClauses.push(seg.text);
    }
  }

  const baselineVersion = baseline.version ?? 1;
  const versionLabel = `v${baselineVersion}`;
  const versionedFindings = findings.map((f) => ({
    ...f,
    details:
      f.status === 'Flagged'
        ? `${f.details.replace(/\.$/, '')} — changed since ${versionLabel}.`
        : `${f.details.replace(/\.$/, '')} (baseline ${versionLabel}).`,
    ...(f.status === 'Flagged'
      ? {
          changeRequestDraft: `Change request: "${sanitizeExportField(f.newItemText)}" affects ${
            baseline.numericBudget ? `budget (${sanitizeExportField(baseline.numericBudget.quote)})` : 'scope'
          }${baseline.explicitDate ? ` / timeline (${sanitizeExportField(baseline.explicitDate.quote)})` : ''}; proposed adjustment: ___.`,
        }
      : {}),
  }));

  const hasCreep = versionedFindings.some((f) => f.status === 'Flagged');
  const hasUnclearShift = versionedFindings.some((f) => f.status === 'Unclear');
  const combinedReply = versionedFindings.map((f) => f.replyText).join('\n\n');

  return {
    messageText,
    baselineVersion,
    findings: versionedFindings,
    unmappedClauses,
    hasCreep,
    hasUnclearShift,
    combinedReply,
  };
}
