import { sanitizeExportField } from '../export.ts';
import {
  KEY_TO_CONCEPT,
  detectConceptsInText,
  extractNormalizedBudget,
  extractNormalizedDateToken,
  getClientNegatedClauses,
  messageLabelFor,
  normalizeText,
} from '../linter.ts';
import { inspectExplicitDate } from '../rules.ts';
import type { BriefAnalysis, BriefItem, ScopeBaseline, ScopeBaselineItem } from '../types.ts';

export const MAX_DIFF_CHARS = 100_000;

export const MULTIWORD_RELATIVE_TIME_RE =
  /\b(?:next\s+week|this\s+week|next\s+month|this\s+month|next\s+quarter|this\s+quarter|end\s+of\s+(?:the\s+)?(?:week|month|quarter|year))\b/i;

export const SINGLEWORD_RELATIVE_TIME_RE =
  /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|tonight|soon|asap|later|earlier|sometime)\b/i;

export const RELATIVE_TIME_RE =
  /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|next\s+week|this\s+week|next\s+month|this\s+month|next\s+quarter|this\s+quarter|end\s+of\s+(?:the\s+)?(?:week|month|quarter|year)|tomorrow|today|tonight|soon|asap|later|earlier|sometime)\b/i;

export const NON_DEADLINE_TIME_NOISE_RE =
  /\b(?:monday|mon|tuesday|tue|wednesday|wed|thursday|thu|friday|fri|saturday|sat|sunday|sun)\s*(?:[-–]|to|through)\s*(?:monday|mon|tuesday|tue|wednesday|wed|thursday|thu|friday|fri|saturday|sat|sunday|sun)\b|\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+(?:hours?|schedule|shifts?|classes?|sessions?|availability)\b|\btoday['’]?s\s+(?:menu|specials?|news|deals?|offers?|prices?|hours?|schedule)\b|\b(?:later|earlier)\s+(?:in\s+(?:the\s+)?(?:page|footer|header|flow|phase|checkout)|on\s+(?:the\s+)?(?:page|site))\b/gi;

export const TIMELINE_CONTEXT_RE =
  /\b(?:launch|deliver|delivery|live|go\s+live|ship|release|deadline|target|timeline|schedule|due|finish|complete|done|ready|push(?:\s+it)?|move(?:\s+it)?|need\s+(?:it|this|that|the\s+(?:site|website|project))|by|before|until)\b/i;

export const TENTATIVE_DATE_RE =
  /\b(?:maybe|perhaps|possibly|roughly|approx(?:imately)?|around|tentative(?:ly)?|probably|unsure|not\s+sure)\b/i;

export const APPROXIMATE_BUDGET_RE =
  /\b(?:around|approx(?:imately)?|roughly|about|maybe|stretch|flexible)\b/i;

export const NEGATED_START_RE =
  /^(?:(?:still|also|yes|confirmed|confirming|keep|please)\s+)*(?:no|not|skip(?:ping)?|without|exclude(?:d|ing)?|avoid|never|omit(?:ting)?|leave\s+out|hold\s+off|don't|do\s+not)\b|\bstays?\s+excluded\b|\bout\s+of\s+scope\b/i;

export const NEGATED_RAW_STRIP_RE =
  /^(?:no|not|without|never(?:\s+(?:add|include|allow|build|have))?|don't\s+add|do\s+not\s+add|dont\s+add|exclude|skip|hold\s+off\s+on|leave\s+out|don't\s+need|do\s+not\s+need|don't\s+want|do\s+not\s+want|avoid)\s+/i;

const DATE_MONTH_WORD =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NEGATED_DATE_ATOM = [
  '\\d{4}-\\d{1,2}-\\d{1,2}',
  '\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?',
  `\\d{1,2}\\s+${DATE_MONTH_WORD}(?:\\s+\\d{4})?`,
  `${DATE_MONTH_WORD}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?`,
].join('|');
const NEGATED_HINGLISH_DATE_RE = new RegExp(`\\b(?:${NEGATED_DATE_ATOM})\\s+nahi(?:n)?\\b`, 'gi');
const NEGATED_ENGLISH_DATE_RE = new RegExp(`\\b(?:not|instead\\s+of|skip(?:ping)?|don'?t\\s+(?:launch|ship|go\\s+live|deliver)\\s+on)\\s+(?:${NEGATED_DATE_ATOM})\\b`, 'gi');
const FROM_OLD_TO_NEW_DATE_RE = new RegExp(`\\bfrom\\s+(?:${NEGATED_DATE_ATOM})(?=\\s+(?:to|until|til)\\s+(?:${NEGATED_DATE_ATOM}))`, 'gi');

/** Removes explicitly negated or replaced old dates ("20 March nahi", "not March 20", "skip May 20", "from June 15 to June 30") before picking a replacement target date. */
export function stripNegatedDates(text: string): string {
  return text
    .replace(NEGATED_HINGLISH_DATE_RE, ' ')
    .replace(NEGATED_ENGLISH_DATE_RE, ' ')
    .replace(FROM_OLD_TO_NEW_DATE_RE, ' ');
}

export function extractRelativeTimelineMention(text: string): string | null {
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

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function containsWholePhraseOrPlural(haystack: string, phrase: string): boolean {
  const re = new RegExp(
    `(?:^|[^a-z0-9])${escapeRegExp(phrase)}(?:e?s)?(?:$|[^a-z0-9])`,
    'i',
  );
  return re.test(haystack);
}

export const CHANNEL_TRANSFER_VERB_RE =
  /\b(?:send(?:ing)?|sent|share(?:d|ing)?|forward(?:ed|ing)?|emailed?|upload(?:ed|ing)?|drop(?:ped|ping)?|ping(?:ed|ing)?|messag(?:e|ed|ing)|text(?:ed|ing)?|whatsapp(?:ed|ing)?)\b/i;

export const FEATURE_WIDGET_WORDS_RE =
  /\b(?:widget|button|chat(?:bot)?|plugin|integration|bubble|embed(?:ded)?|on\s+(?:the\s+)?(?:site|website|store|app|page)|to\s+(?:the\s+)?(?:site|website|store|app|page)|support\s+channel)\b/i;

export const CLIENT_SUPPLIED_LOGO_RE =
  /\b(?:our|my|the\s+existing)\s+(?:existing\s+)?logo(?:\s+(?:png|svg|file|files|pack|assets?))?\b|\blogo\s+(?:png|svg|files?)\b/i;

export const LOGO_DESIGN_REQUEST_RE =
  /\b(?:design|create|make|build|redesign|refresh|revamp|new\s+logo|need\s+(?:a|an)\s+logo|want\s+(?:a|an)\s+logo)\b/i;

export function isChannelTransferMention(clauseText: string): boolean {
  return CHANNEL_TRANSFER_VERB_RE.test(clauseText) && !FEATURE_WIDGET_WORDS_RE.test(clauseText);
}

export function isClientAssetLogoHandoff(clauseText: string): boolean {
  return (
    (CHANNEL_TRANSFER_VERB_RE.test(clauseText) || CLIENT_SUPPLIED_LOGO_RE.test(clauseText)) &&
    !LOGO_DESIGN_REQUEST_RE.test(clauseText)
  );
}

export function areDatesCanonicalEqual(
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

export function toBaselineItem(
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

export function conceptForItem(item: BriefItem): string | undefined {
  if (item.key) {
    const mapped = KEY_TO_CONCEPT.get(item.key.toLowerCase())?.concept;
    if (mapped) return mapped;
  }
  const detected = detectConceptsInText(`${item.text} ${item.quote ?? ''}`);
  return detected[0]?.concept;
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
