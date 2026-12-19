import { sanitizeExportField } from '../export.ts';
import { HINGLISH_UNVERIFIED_REASON } from '../hinglish.ts';
import { detectConceptsInText, extractNormalizedBudget, extractNormalizedDateToken, isDisjointSpecificSubchannel, normalizeText } from '../linter.ts';
import { analyzeBriefRequest } from '../parser.ts';
import { isVagueAcknowledgementOnly } from '../reply.ts';
import { classifyPolarity, inspectExplicitDate, isGreetingOrFiller, splitScopeClauses } from '../rules.ts';
import { normalizeTypoText } from '../typo.ts';
import type {
  ScopeBaseline,
  ScopeBaselineItem,
  ScopeCreepDiffResult,
  ScopeCreepFinding,
} from '../types.ts';
import {
  APPROXIMATE_BUDGET_RE,
  MAX_DIFF_CHARS,
  NEGATED_RAW_STRIP_RE,
  NEGATED_START_RE,
  TENTATIVE_DATE_RE,
  areDatesCanonicalEqual,
  conceptForItem,
  containsWholePhraseOrPlural,
  extractRelativeTimelineMention,
  isChannelTransferMention,
  isClientAssetLogoHandoff,
  stripNegatedDates,
} from './snapshot.ts';

/** Action verbs/nouns indicating an actionable scope addition not covered by the lexicon. */
const UNMAPPED_ACTION_RE =
  /\b(?:add|integrate|connect|build|include|support|create|sync|synchroniz(?:e|ation|ing)|ingest|bidirectional|stream|viewer|tool|webhook|export|dashboard|api|portal|module|migration|workflow|automation|scanner|ledger|telemetry|install|embed|implement|setup|set\s+up|feature)\b/i;

/** Benign updates, acknowledgements, or deferrals that should not populate unmappedClauses. */
const BENIGN_UPDATE_OR_DEFERRAL_RE =
  /\b(?:everything\s+else\s+stays|nothing\s+(?:else|new)|no\s+scope\s+changes?|got\s+your\s+invoice|processing\s+the\s+deposit|sent\s+over|emailed\s+(?:our|the)|sharing\s+sample|not\s+(?:for\s+now|asking\s+to\s+build)|abhi\s+nahi|just\s+(?:wondering|floating|checking))\b/i;

/** Generic site-level concepts that should not mask novel feature integrations inside the same clause. */
const GENERIC_SITE_CONCEPTS = new Set(['site_goal', 'website']);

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
  const strippedDatesText = stripNegatedDates(trimmed);
  const msgDateToken = extractNormalizedDateToken(strippedDatesText);
  const relMention = extractRelativeTimelineMention(trimmed);
  const msgDateInfo = msgDateToken
    ? inspectExplicitDate(msgDateToken, options?.referenceDate)
    : null;
  const dateClause = (() => {
    if (!msgDateToken) return '';
    const idx = strippedDatesText.toLowerCase().indexOf(msgDateToken.toLowerCase());
    if (idx < 0) return strippedDatesText;
    const before = strippedDatesText.slice(0, idx);
    const after = strippedDatesText.slice(idx + msgDateToken.length);
    const cStart = Math.max(before.lastIndexOf('.'), before.lastIndexOf('!'), before.lastIndexOf('?'), before.lastIndexOf(';'), before.lastIndexOf('\n')) + 1;
    const nextStops = [after.indexOf('.'), after.indexOf('!'), after.indexOf('?'), after.indexOf(';'), after.indexOf('\n')].filter((n) => n >= 0);
    const cEnd = nextStops.length > 0 ? idx + msgDateToken.length + Math.min(...nextStops) : strippedDatesText.length;
    return strippedDatesText.slice(cStart, cEnd);
  })();
  const isUnclearDate = Boolean(
    msgDateToken &&
      ((msgDateInfo && (!msgDateInfo.isValid || msgDateInfo.isAmbiguousOrder || msgDateInfo.isPast)) ||
        TENTATIVE_DATE_RE.test(dateClause)),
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
  const strippedBudgetText = trimmed.replace(
    /\bfrom\s+(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*[\d,]+(?:\.\d+)?(?:\s*[kKmM])?(?=\s+to\s+(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*[\d,])/gi,
    ' ',
  );
  const msgBudget = extractNormalizedBudget(strippedBudgetText);
  const budgetClause = (() => {
    if (!msgBudget) return '';
    const idx = strippedBudgetText.toLowerCase().indexOf(msgBudget.raw.toLowerCase());
    if (idx < 0) return strippedBudgetText;
    const before = strippedBudgetText.slice(0, idx);
    const after = strippedBudgetText.slice(idx + msgBudget.raw.length);
    const cStart = Math.max(before.lastIndexOf('.'), before.lastIndexOf('!'), before.lastIndexOf('?'), before.lastIndexOf(';'), before.lastIndexOf(','), before.lastIndexOf('\n')) + 1;
    const nextStops = [after.indexOf('.'), after.indexOf('!'), after.indexOf('?'), after.indexOf(';'), after.indexOf('\n')].filter((n) => n >= 0);
    const cEnd = nextStops.length > 0 ? idx + msgBudget.raw.length + Math.min(...nextStops) : strippedBudgetText.length;
    return strippedBudgetText.slice(cStart, cEnd);
  })();
  const isApproxBudget = Boolean(msgBudget && APPROXIMATE_BUDGET_RE.test(budgetClause));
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
      if (isApproxBudget) {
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
    if (isApproxBudget) {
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
  const parsedItemsById = new Map(parsed.items.map((item) => [item.id, item]));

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
    const nonGenericConceptsInSeg = detectConceptsInText(seg.text).filter(
      (c) => !GENERIC_SITE_CONCEPTS.has(c.concept),
    );
    const allConceptsAccounted =
      nonGenericConceptsInSeg.length > 0 &&
      nonGenericConceptsInSeg.every(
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
    const segParsed = parsed.coverage.some((cov) => {
      if (cov.linkedItemIds.length === 0 || segNorm.length < 4) {
        return false;
      }
      if (!normalizeText(cov.text).includes(segNorm)) {
        return false;
      }
      // Do not treat a generic "site_website" mention alone as covering a novel action clause.
      return cov.linkedItemIds.some((id) => parsedItemsById.get(id)?.key !== 'site_website');
    });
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

