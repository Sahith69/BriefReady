import {
  KEY_TO_CONCEPT,
  detectConceptsInText,
  extractNormalizedBudget,
  extractNormalizedDateToken,
  getClientNegatedClauses,
  messageLabelFor,
  normalizeText,
} from './linter.ts';
import { analyzeBriefRequest } from './parser.ts';
import { isVagueAcknowledgementOnly } from './reply.ts';
import { classifyPolarity } from './rules.ts';
import type {
  BriefAnalysis,
  BriefItem,
  ScopeBaseline,
  ScopeBaselineItem,
  ScopeCreepDiffResult,
  ScopeCreepFinding,
} from './types.ts';

const RELATIVE_TIME_RE =
  /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|next\s+week|this\s+week|next\s+month|this\s+month|end\s+of\s+(?:week|month|quarter|year)|tomorrow|today|tonight|soon|asap|later|earlier|sometime)\b/i;

const APPROXIMATE_BUDGET_RE =
  /\b(?:around|approx(?:imately)?|roughly|about|maybe|stretch|flexible)\b/i;

const NEGATED_RAW_STRIP_RE =
  /^(?:no|not|without|never(?:\s+(?:add|include|allow|build|have))?|don't\s+add|do\s+not\s+add|dont\s+add|exclude|skip|hold\s+off\s+on|leave\s+out|don't\s+need|do\s+not\s+need|don't\s+want|do\s+not\s+want|avoid)\s+/i;

function toBaselineItem(
  item: BriefItem,
  analysis: BriefAnalysis,
): ScopeBaselineItem {
  const key = item.key ?? '';
  const concept = KEY_TO_CONCEPT.get(key.toLowerCase())?.concept;
  return {
    id: item.id,
    cardId: item.cardId,
    key,
    concept,
    text: item.text,
    quote: item.quote ?? item.text,
    sourceMessageLabel: messageLabelFor(analysis, item.sourceMessageId),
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
  const earlierRef = finding.earlierQuote
    ? `${finding.earlierSourceLabel ?? 'Original Request'}: "${finding.earlierQuote}"`
    : 'our locked scope';

  switch (finding.kind) {
    case 'rerequested_exclusion':
      return `Earlier you noted (${earlierRef}). Your latest message asks for "${finding.newItemText}". That is outside our locked scope — please confirm if you want to keep the locked scope or handle this as a separate change.`;
    case 'new_scope':
      return `Your latest message adds "${finding.newItemText}", which was not in our locked scope. Please confirm if you want to keep the locked scope or discuss this as a separate addition.`;
    case 'changed_date':
      return `Earlier you stated (${earlierRef}). Your latest message mentions "${finding.newItemText}". Please confirm which target date applies so we can align on the timeline.`;
    case 'changed_budget':
      return `Earlier you stated (${earlierRef}). Your latest message mentions "${finding.newItemText}". Please confirm which budget applies so we can keep the scope aligned.`;
    case 'unclear_shift':
      return `Earlier you noted (${earlierRef}). Your latest message mentions "${finding.newItemText}", which is still unclear. Please confirm an exact date or budget figure.`;
  }
}

/**
 * Freezes a client-grounded scope baseline snapshot from the current analysis,
 * excluding unconfirmed builder-only guesses.
 */
export function createScopeBaseline(
  analysis: BriefAnalysis,
  options?: { lockedAt?: string },
): ScopeBaseline {
  const clientItems = analysis.items.filter(
    (item) => item.provenance !== 'builder' && item.status !== 'Missing',
  );

  const included: ScopeBaselineItem[] = [];
  const excluded: ScopeBaselineItem[] = [];
  const deferred: ScopeBaselineItem[] = [];
  const unclear: ScopeBaselineItem[] = [];

  for (const item of clientItems) {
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
  for (const item of clientItems) {
    if (item.cardId !== 'deadline') continue;
    const source = `${item.quote ?? ''} ${item.text}`;
    const token = extractNormalizedDateToken(source);
    if (token && item.status === 'Confirmed') {
      explicitDate = {
        token,
        quote: item.quote ?? item.text,
        sourceMessageLabel: messageLabelFor(analysis, item.sourceMessageId),
      };
      break;
    }
    if (!relativeDeadline && (item.status === 'Unclear' || RELATIVE_TIME_RE.test(source))) {
      relativeDeadline = {
        quote: item.quote ?? item.text,
        sourceMessageLabel: messageLabelFor(analysis, item.sourceMessageId),
      };
    }
  }

  let numericBudget: ScopeBaseline['numericBudget'];
  for (const item of clientItems) {
    if (item.key !== 'budget') continue;
    const source = `${item.quote ?? ''} ${item.text}`;
    const parsed = extractNormalizedBudget(source);
    if (parsed) {
      numericBudget = {
        digits: parsed.digits,
        raw: parsed.raw,
        quote: item.quote ?? item.text,
        sourceMessageLabel: messageLabelFor(analysis, item.sourceMessageId),
      };
      break;
    }
  }

  const rawNegatedClauses = getClientNegatedClauses(analysis).map((neg) => ({
    quote: neg.quote,
    concept: detectConceptsInText(neg.quote)[0]?.concept,
    messageLabel: messageLabelFor(analysis, neg.messageId),
  }));

  return {
    id: `baseline-${Date.now()}`,
    lockedAt: options?.lockedAt ?? new Date().toISOString(),
    included,
    excluded,
    deferred,
    unclear,
    explicitDate,
    relativeDeadline,
    numericBudget,
    rawNegatedClauses,
    sourceMessages: analysis.messages.map((m) => ({ ...m })),
  };
}

/**
 * Exports a plain-language scope receipt suitable for sharing with a client,
 * strictly repeating recorded client quotes without inventing estimates.
 */
export function formatScopeReceipt(baseline: ScopeBaseline): string {
  const lines: string[] = [
    'LOCKED SCOPE RECEIPT',
    `Locked: ${baseline.lockedAt}`,
    '',
    'Included Scope:',
  ];

  if (baseline.included.length === 0) {
    lines.push('- (None confirmed yet)');
  } else {
    for (const item of baseline.included) {
      lines.push(`- ${item.text} (${item.sourceMessageLabel}: "${item.quote}")`);
    }
  }

  lines.push('', 'Explicitly Excluded:');
  if (baseline.excluded.length === 0) {
    lines.push('- (None stated)');
  } else {
    for (const item of baseline.excluded) {
      lines.push(`- ${item.text} (${item.sourceMessageLabel}: "${item.quote}")`);
    }
  }

  if (baseline.deferred.length > 0) {
    lines.push('', 'Deferred (Later Phase):');
    for (const item of baseline.deferred) {
      lines.push(`- ${item.text} (${item.sourceMessageLabel}: "${item.quote}")`);
    }
  }

  lines.push('', 'Timeline & Budget:');
  lines.push(
    baseline.explicitDate
      ? `- Target launch date: ${baseline.explicitDate.quote} (${baseline.explicitDate.sourceMessageLabel})`
      : baseline.relativeDeadline
        ? `- Target timeline (still unclear): "${baseline.relativeDeadline.quote}" (${baseline.relativeDeadline.sourceMessageLabel})`
        : '- Target launch date: Not confirmed',
  );
  lines.push(
    baseline.numericBudget
      ? `- Stated budget: ${baseline.numericBudget.quote} (${baseline.numericBudget.sourceMessageLabel})`
      : '- Stated budget: Not stated',
  );

  if (baseline.unclear.length > 0) {
    lines.push('', 'Open / Unclear Items:');
    for (const item of baseline.unclear) {
      lines.push(`- ${item.text} (${item.sourceMessageLabel}: "${item.quote}")`);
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
  options?: { customVagueWords?: string[] },
): ScopeCreepDiffResult {
  const trimmed = messageText.trim();
  if (!trimmed || isVagueAcknowledgementOnly(trimmed)) {
    return {
      messageText,
      findings: [],
      hasCreep: false,
      hasUnclearShift: false,
      combinedReply: '',
    };
  }

  const parsed = analyzeBriefRequest(trimmed, {
    customVagueWords: options?.customVagueWords,
  });

  const findings: ScopeCreepFinding[] = [];
  const baselineIncludedKeys = new Set(
    baseline.included.map((i) => i.key.toLowerCase()).filter(Boolean),
  );
  const baselineIncludedConcepts = new Set(
    baseline.included.map((i) => i.concept).filter((c): c is string => Boolean(c)),
  );
  const baselineExcludedByKey = new Map<string, ScopeBaselineItem>();
  const baselineExcludedByConcept = new Map<string, ScopeBaselineItem>();
  for (const ex of baseline.excluded) {
    if (ex.key) baselineExcludedByKey.set(ex.key.toLowerCase(), ex);
    if (ex.concept) baselineExcludedByConcept.set(ex.concept, ex);
  }

  const flaggedConcepts = new Set<string>();
  const flaggedKeys = new Set<string>();
  const positiveSegments = parsed.coverage
    .flatMap((seg) =>
      seg.text
        .split(/[,;]+/)
        .map((part) => part.trim())
        .filter(Boolean)
        .map((text) => ({ text })),
    )
    .filter(
      (seg) =>
        classifyPolarity(seg.text, seg.text.length).scopeTag !== 'Excluded' &&
        !/^(?:(?:still|also|yes|confirmed)\s+)?(?:no|not|skip|without|exclude|avoid|never|don't|do\s+not)\b/i.test(
          seg.text,
        ),
    );

  // 1. Re-requested exclusions (mapped items + positive concept hits + unmapped raw negated clauses)
  for (const seg of positiveSegments) {
    const conceptsInSeg = detectConceptsInText(seg.text);
    for (const c of conceptsInSeg) {
      const matchedEx = baselineExcludedByConcept.get(c.concept);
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
    const normSeg = normalizeText(seg.text);
    for (const neg of baseline.rawNegatedClauses) {
      const stripped = normalizeText(neg.quote.replace(NEGATED_RAW_STRIP_RE, ''));
      if (
        stripped.length >= 4 &&
        normSeg.includes(stripped) &&
        !flaggedKeys.has(`raw:${stripped}`)
      ) {
        const alreadyCaughtByConcept =
          neg.concept && flaggedConcepts.has(neg.concept);
        if (alreadyCaughtByConcept) continue;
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

  for (const item of parsed.items) {
    if (item.status === 'Missing' || item.scopeTag === 'Excluded') continue;
    const keyLower = (item.key ?? '').toLowerCase();
    const concept = conceptForItem(item);
    const matchedEx =
      baselineExcludedByKey.get(keyLower) ??
      (concept ? baselineExcludedByConcept.get(concept) : undefined);
    if (matchedEx && !flaggedKeys.has(keyLower) && !(concept && flaggedConcepts.has(concept))) {
      if (keyLower) flaggedKeys.add(keyLower);
      if (concept) flaggedConcepts.add(concept);
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: `creep-readd-item-${item.id}`,
        kind: 'rerequested_exclusion',
        severity: 'danger',
        label: 'Re-requested exclusion',
        newItemText: item.quote ?? item.text,
        earlierQuote: matchedEx.quote,
        earlierSourceLabel: matchedEx.sourceMessageLabel,
        details: `Re-requested excluded scope (${matchedEx.sourceMessageLabel}: "${matchedEx.quote}").`,
        status: 'Flagged',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    }
  }

  // 2. Date changes vs. relative/unclear timeline shifts
  const msgDateToken = extractNormalizedDateToken(trimmed);
  const msgHasRelativeTime = RELATIVE_TIME_RE.test(trimmed);
  if (baseline.explicitDate) {
    if (msgDateToken && msgDateToken !== baseline.explicitDate.token) {
      const dateItem = parsed.items.find((i) => i.cardId === 'deadline' && i.quote);
      const newDateQuote = dateItem?.quote ?? msgDateToken;
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: 'creep-changed-date',
        kind: 'changed_date',
        severity: 'warning',
        label: 'Changed launch date',
        newItemText: newDateQuote,
        earlierQuote: baseline.explicitDate.quote,
        earlierSourceLabel: baseline.explicitDate.sourceMessageLabel,
        details: `Target date differs from locked ${baseline.explicitDate.sourceMessageLabel} ("${baseline.explicitDate.quote}").`,
        status: 'Flagged',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    } else if (!msgDateToken && msgHasRelativeTime) {
      const relMatch = RELATIVE_TIME_RE.exec(trimmed);
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: 'creep-unclear-date-shift',
        kind: 'unclear_shift',
        severity: 'info',
        label: 'Unclear timeline shift',
        newItemText: relMatch?.[0] ?? trimmed,
        earlierQuote: baseline.explicitDate.quote,
        earlierSourceLabel: baseline.explicitDate.sourceMessageLabel,
        details: 'Relative timeline change stays Unclear until an exact calendar date is confirmed.',
        status: 'Unclear',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    }
  } else if (baseline.relativeDeadline && (msgHasRelativeTime || msgDateToken)) {
    const relMatch = RELATIVE_TIME_RE.exec(trimmed);
    const newText = msgDateToken ?? relMatch?.[0] ?? trimmed;
    if (normalizeText(newText) !== normalizeText(baseline.relativeDeadline.quote)) {
      const draft: Omit<ScopeCreepFinding, 'replyText'> = {
        id: 'creep-unclear-relative-shift',
        kind: 'unclear_shift',
        severity: 'info',
        label: 'Unclear timeline shift',
        newItemText: newText,
        earlierQuote: baseline.relativeDeadline.quote,
        earlierSourceLabel: baseline.relativeDeadline.sourceMessageLabel,
        details: 'Relative timeline shift stays Unclear.',
        status: 'Unclear',
      };
      findings.push({ ...draft, replyText: generateScopeCreepReply(draft) });
    }
  }

  // 3. Numeric budget changes vs. approximate/unclear shifts
  const msgBudget = extractNormalizedBudget(trimmed);
  if (baseline.numericBudget && msgBudget) {
    if (msgBudget.digits !== baseline.numericBudget.digits) {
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
  }

  // 4. New scope (confirmed included items or positive concepts not present in baseline)
  for (const item of parsed.items) {
    if (item.status !== 'Confirmed' || item.scopeTag !== 'Included') continue;
    if (item.cardId === 'deadline' || item.key === 'budget') continue;
    const keyLower = (item.key ?? '').toLowerCase();
    const concept = conceptForItem(item);

    // Ignore generic website mode restatement if baseline already includes a site_* goal
    if (
      keyLower.startsWith('site_') &&
      Array.from(baselineIncludedKeys).some((k) => k === keyLower || k.startsWith('site_'))
    ) {
      if (keyLower !== 'site_mobile_app') continue;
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

  const hasCreep = findings.some((f) => f.status === 'Flagged');
  const hasUnclearShift = findings.some((f) => f.status === 'Unclear');
  const combinedReply = findings.map((f) => f.replyText).join('\n\n');

  return {
    messageText,
    findings,
    hasCreep,
    hasUnclearShift,
    combinedReply,
  };
}
