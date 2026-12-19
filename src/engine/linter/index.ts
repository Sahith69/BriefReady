import { extractTokenWindow, shouldSkipLexiconMatch } from '../context.ts';
import { VAGUE_LEXICON_SCANNER } from '../lexicon.ts';
import { classifyPolarity, inspectExplicitDate } from '../rules.ts';
import { normalizeTypoText } from '../typo.ts';
import type { BriefAnalysis, ChecklistItem, EditLintWarning } from '../types.ts';
import { KEY_TO_CONCEPT } from './concepts.ts';
import type { LintEditOptions, SupportedConceptGroup } from './concepts.ts';
import {
  APPROXIMATE_MODIFIER_REGEX,
  BUILDER_GUESS_PLACEHOLDER_VAGUE_REGEX,
  DURATION_CAP_REGEX,
  EXTRA_LINT_VAGUE_REGEX,
  containsWholePhrase,
  detectConceptsInText,
  escapeRegex,
  extractNormalizedBudget,
  extractNormalizedDateToken,
  messageLabelFor,
  normalizeText,
} from './normalize.ts';
import {
  extractPositiveEditClauses,
  getClientExcludedItems,
  getClientNegatedClauses,
  getEnclosingClauseForItem,
  hasDroppedQualitativeConstraint,
  isBatchSkipMessage,
  isConditionalExclusionExpired,
  isDeferredOrNonRequestTurn,
  isDisjointSpecificSubchannel,
  matchesClientCorpus,
  stripConditionalSuffix,
} from './negation.ts';

export { KEY_TO_CONCEPT, SUPPORTED_LINT_CONCEPT_GROUPS } from './concepts.ts';
export type { LintEditOptions, SupportedConceptGroup };
export {
  detectConceptsInText,
  extractNormalizedBudget,
  extractNormalizedDateToken,
  messageLabelFor,
  normalizeText,
} from './normalize.ts';
export type { NormalizedBudget } from './normalize.ts';
export { getClientNegatedClauses, isDisjointSpecificSubchannel } from './negation.ts';

export function lintScopeEdit(
  editText: string,
  analysis: BriefAnalysis,
  options?: LintEditOptions,
): EditLintWarning[] {
  const trimmed = editText.trim();
  if (!trimmed) {
    return [];
  }

  const collapsed = trimmed.replace(/\s+/g, ' ');
  const warnings: EditLintWarning[] = [];
  const repairedTrimmed = normalizeTypoText(collapsed);
  const {
    clauses: positiveClauses,
    isSelfCorrection,
    allExclusionSupporting,
  } = extractPositiveEditClauses(repairedTrimmed, analysis);
  const isCompoundWithPositive =
    positiveClauses.length > 0 &&
    (isSelfCorrection ||
      allExclusionSupporting === false &&
        /(?:;|and\s+(?:also|then)|,\s*then\b|oh\s+and|\bplus\b|,)/i.test(repairedTrimmed));
  const textForPolarity = isSelfCorrection ? positiveClauses.join('. ') : collapsed;
  const polarity = classifyPolarity(textForPolarity, textForPolarity.length);
  const effectiveExcluded =
    options?.targetScopeTag === 'Excluded' ||
    allExclusionSupporting ||
    (!isCompoundWithPositive && polarity.scopeTag === 'Excluded') ||
    isDeferredOrNonRequestTurn(repairedTrimmed);

  // 1. Check for re-adding client-excluded scope (runs even for Builder Guess notes)
  if (!effectiveExcluded) {
    const clausesToScan = positiveClauses;
    const excludedItems = getClientExcludedItems(analysis);
    const seenReaddKeys = new Set<string>();

    for (const clauseText of clausesToScan) {
      const clauseNorm = normalizeTypoText(clauseText);
      const editConcepts = detectConceptsInText(clauseText).filter(
        (ec) => classifyPolarity(clauseNorm, ec.index ?? clauseNorm.length).scopeTag !== 'Excluded',
      );

      for (const ex of excludedItems) {
        const exClause = getEnclosingClauseForItem(ex, analysis);
        const srcMsg = analysis.messages.find((m) => m.id === ex.sourceMessageId);
        // Ignore temporary "don't add X" batch-skip distractors inside compound requests
        if (
          srcMsg &&
          isBatchSkipMessage(srcMsg.text, srcMsg.id) &&
          /\b(?:don't|do\s+not|dont)\s+add\b/i.test(normalizeTypoText(exClause))
        ) {
          continue;
        }
        // Ignore items whose matched span sits inside an "until <condition>" suffix (not the excluded feature itself)
        if (srcMsg && ex.span && ex.span.sourceMessageId === ex.sourceMessageId) {
          let clauseStart = ex.span.start;
          while (clauseStart > 0 && !/[.!?\n,;]/.test(srcMsg.text[clauseStart - 1])) clauseStart -= 1;
          while (clauseStart < ex.span.start && /\s/.test(srcMsg.text[clauseStart])) clauseStart += 1;
          const untilOffset = exClause.toLowerCase().search(/\buntil\b/);
          if (untilOffset >= 0 && ex.span.start - clauseStart >= untilOffset) {
            continue;
          }
        }
        // Strip conditional suffix & use the client's actual phrasing (not canonical card labels like "Email / push / SMS notifications")
        const exFeatureText = stripConditionalSuffix(exClause || ex.quote || ex.text);
        if (isConditionalExclusionExpired(exClause, ex.sourceMessageId, exFeatureText, analysis)) {
          continue;
        }
        const exConcepts = [...detectConceptsInText(exFeatureText)];
        if (ex.key && (!/\buntil\s+/i.test(exClause) || exConcepts.length === 0)) {
          const byKey = KEY_TO_CONCEPT.get(ex.key.toLowerCase());
          if (byKey && !exConcepts.some((c) => c.concept === byKey.concept)) {
            exConcepts.push({ concept: byKey.concept, label: byKey.label, matchedPhrase: ex.key });
          }
        }
        const matchedConcept = editConcepts.find((ec) =>
          exConcepts.some((xc) => xc.concept === ec.concept),
        );

        if (
          matchedConcept &&
          !isDisjointSpecificSubchannel(matchedConcept.concept, exFeatureText, clauseText)
        ) {
          const dedupeKey = `${matchedConcept.concept}:${ex.id}`;
          if (seenReaddKeys.has(dedupeKey)) {
            continue;
          }
          seenReaddKeys.add(dedupeKey);
          const quote = ex.quote ?? ex.text;
          const msgLabel = messageLabelFor(analysis, ex.sourceMessageId);
          warnings.push({
            id: `lint-readd-${matchedConcept.concept}-${ex.id}`,
            kind: 'readds_excluded',
            severity: 'danger',
            title: 'Re-adds excluded scope',
            message: `Client excluded ${matchedConcept.label} (${msgLabel}: "${quote}").`,
            matchedKey: ex.key,
            matchedConcept: matchedConcept.concept,
            clientQuote: quote,
            sourceMessageLabel: msgLabel,
          });
          continue;
        }

        // Direct quote/key fallback when excluded item doesn't map to a concept group
        const exClean = normalizeText(ex.text.replace(/^excluded:\s*/i, ''));
        if (exClean.length >= 4 && containsWholePhrase(normalizeText(clauseText), exClean)) {
          const normEdit = normalizeText(clauseText);
          const hitIdx = normEdit.indexOf(exClean);
          if (classifyPolarity(normEdit, hitIdx >= 0 ? hitIdx : 0).scopeTag === 'Excluded') {
            continue;
          }
          const quote = ex.quote ?? ex.text;
          const msgLabel = messageLabelFor(analysis, ex.sourceMessageId);
          warnings.push({
            id: `lint-readd-raw-${ex.id}`,
            kind: 'readds_excluded',
            severity: 'danger',
            title: 'Re-adds excluded scope',
            message: `Client excluded "${exClean}" (${msgLabel}: "${quote}").`,
            matchedKey: ex.key,
            clientQuote: quote,
            sourceMessageLabel: msgLabel,
          });
        }
      }

      // Also scan explicit negated clauses in client messages in case a phrase wasn't mapped to an item
      if (warnings.every((w) => w.kind !== 'readds_excluded')) {
        const normEditText = normalizeText(clauseText);
        for (const neg of getClientNegatedClauses(analysis)) {
          const negFeatureText = stripConditionalSuffix(neg.quote);
          if (isConditionalExclusionExpired(neg.quote, neg.messageId, negFeatureText, analysis)) {
            continue;
          }
          if (editConcepts.length > 0) {
            const negConcepts = detectConceptsInText(negFeatureText);
            const matchedConcept = editConcepts.find((ec) =>
              negConcepts.some((nc) => nc.concept === ec.concept),
            );
            if (
              matchedConcept &&
              !isDisjointSpecificSubchannel(matchedConcept.concept, negFeatureText, clauseText)
            ) {
              const msgLabel = messageLabelFor(analysis, neg.messageId);
              warnings.push({
                id: `lint-readd-clause-${matchedConcept.concept}`,
                kind: 'readds_excluded',
                severity: 'danger',
                title: 'Re-adds excluded scope',
                message: `Client excluded ${matchedConcept.label} (${msgLabel}: "${neg.quote}").`,
                matchedConcept: matchedConcept.concept,
                clientQuote: neg.quote,
                sourceMessageLabel: msgLabel,
              });
              break;
            }
          }
          const negClean = normalizeText(neg.phrase);
          if (negClean.length >= 5 && containsWholePhrase(normEditText, negClean)) {
            const hitIdx = normEditText.indexOf(negClean);
            if (classifyPolarity(normEditText, hitIdx >= 0 ? hitIdx : 0).scopeTag === 'Excluded') {
              continue;
            }
            const msgLabel = messageLabelFor(analysis, neg.messageId);
            warnings.push({
              id: `lint-readd-clause-raw-${negClean.slice(0, 20)}`,
              kind: 'readds_excluded',
              severity: 'danger',
              title: 'Re-adds excluded scope',
              message: `Client excluded "${neg.phrase}" (${msgLabel}: "${neg.quote}").`,
              clientQuote: neg.quote,
              sourceMessageLabel: msgLabel,
            });
            break;
          }
        }
      }
      if (warnings.some((w) => w.kind === 'readds_excluded')) {
        break;
      }
    }
  }

  // 2. Check for dropping or weakening a stated client constraint when editing an existing item
  if (options?.editingItemId && !options.isBuilderGuess) {
    const originalItem = analysis.items.find((i) => i.id === options.editingItemId);
    if (originalItem && originalItem.provenance !== 'builder') {
      const origSource = `${originalItem.text} ${originalItem.quote ?? ''}`;
      const origDateToken = extractNormalizedDateToken(origSource);
      const editDateToken = extractNormalizedDateToken(trimmed);
      const origHasDurationCap = DURATION_CAP_REGEX.test(origSource);
      const editHasDurationCap = DURATION_CAP_REGEX.test(trimmed);
      const origBudget = extractNormalizedBudget(origSource);
      const editBudget = extractNormalizedBudget(trimmed);
      const origExcluded = originalItem.scopeTag === 'Excluded';

      const origDateInfo = origDateToken ? inspectExplicitDate(origDateToken) : null;
      const editDateInfo = editDateToken ? inspectExplicitDate(editDateToken) : null;
      const sameCanonicalDate = Boolean(
        origDateToken &&
          editDateToken &&
          (origDateToken === editDateToken ||
            (origDateInfo?.canonicalDate &&
              editDateInfo?.canonicalDate &&
              origDateInfo.canonicalDate === editDateInfo.canonicalDate)),
      );
      const droppedDate = Boolean(origDateToken && !sameCanonicalDate);
      const droppedCap = origHasDurationCap && !editHasDurationCap;
      const droppedBudget = Boolean(
        origBudget &&
          (!editBudget ||
            editBudget.amount !== origBudget.amount ||
            editBudget.currency !== origBudget.currency ||
            (!APPROXIMATE_MODIFIER_REGEX.test(origSource) &&
              APPROXIMATE_MODIFIER_REGEX.test(trimmed))),
      );
      const origLinkedClause = analysis.coverage
        .filter((cov) => cov.linkedItemIds.includes(originalItem.id))
        .map((cov) => cov.text)
        .join(' ');
      const droppedExclusion = origExcluded && !effectiveExcluded;
      const droppedQualitative =
        !droppedDate &&
        !droppedCap &&
        !droppedBudget &&
        !droppedExclusion &&
        hasDroppedQualitativeConstraint(`${origSource} ${origLinkedClause}`, trimmed);
      const weakenedToMissing =
        originalItem.status === 'Confirmed' && options.targetStatus === 'Missing';

      if (
        droppedDate ||
        droppedCap ||
        droppedBudget ||
        droppedExclusion ||
        droppedQualitative ||
        weakenedToMissing
      ) {
        const reason = droppedDate
          ? 'explicit launch date'
          : droppedCap
            ? 'deadline cap'
            : droppedBudget
              ? 'stated budget figure'
              : droppedExclusion
                ? 'client exclusion'
                : droppedQualitative
                  ? 'strict scope qualifier'
                  : 'confirmed requirement status';
        const quote = originalItem.quote ?? originalItem.text;
        const msgLabel = messageLabelFor(analysis, originalItem.sourceMessageId);
        warnings.push({
          id: `lint-drop-${originalItem.id}`,
          kind: 'drops_constraint',
          severity: 'warning',
          title: 'Drops stated constraint',
          message: `This edit removes or weakens the ${reason} from ${msgLabel} ("${quote}").`,
          matchedKey: originalItem.key,
          clientQuote: quote,
          sourceMessageLabel: msgLabel,
        });
      }
    }
  } else if (
    options?.targetCardId === 'goal' &&
    !options.isBuilderGuess &&
    options.targetScopeTag !== 'Excluded' &&
    options.targetStatus !== 'Missing'
  ) {
    const goalItems = analysis.items.filter(
      (i) => i.cardId === 'goal' && i.provenance !== 'builder',
    );
    for (const goalItem of goalItems) {
      const linkedClause = analysis.coverage
        .filter((cov) => cov.linkedItemIds.includes(goalItem.id))
        .map((cov) => cov.text)
        .join(' ');
      const goalSource = `${goalItem.text} ${goalItem.quote ?? ''} ${linkedClause}`;
      if (hasDroppedQualitativeConstraint(goalSource, trimmed)) {
        const quote = linkedClause || goalItem.quote || goalItem.text;
        const msgLabel = messageLabelFor(analysis, goalItem.sourceMessageId);
        warnings.push({
          id: `lint-drop-qual-${goalItem.id}`,
          kind: 'drops_constraint',
          severity: 'warning',
          title: 'Drops stated constraint',
          message: `This edit removes or weakens the strict scope qualifier from ${msgLabel} ("${quote}").`,
          matchedKey: goalItem.key,
          clientQuote: quote,
          sourceMessageLabel: msgLabel,
        });
        break;
      }
    }
  } else if (
    options?.targetStatus === 'Missing' &&
    !options.isBuilderGuess &&
    /\b(?:must-have|non-negotiable|definitely\s+need)\b/i.test(
      analysis.messages.map((m) => m.text).join('\n'),
    )
  ) {
    warnings.push({
      id: 'lint-drop-must-have',
      kind: 'drops_constraint',
      severity: 'warning',
      title: 'Drops stated constraint',
      message: 'This edit weakens a client must-have requirement to Missing.',
    });
  }

  // 3. Check for vague wording added in non-Excluded edits
  // Builder Guess quarantine only flags empty/unresolved placeholders (TBD/stuff/whatever) + custom vague words
  if (!effectiveExcluded && options?.targetStatus !== 'Missing') {
    let addedVague = false;
    if (!options?.isBuilderGuess) {
      for (const vm of VAGUE_LEXICON_SCANNER.scan(collapsed)) {
        const win = extractTokenWindow(collapsed, vm.index, vm.end);
        if (
          shouldSkipLexiconMatch('vague', `vague:${vm.meta.term}`, win) ||
          win.prevWord === 'no' ||
          win.prevWord === 'not' ||
          win.prevWord === 'without' ||
          win.prevWord2 === 'not'
        ) {
          continue;
        }
        warnings.push({
          id: `lint-vague-${vm.meta.term}`,
          kind: 'adds_vague_wording',
          severity: 'warning',
          title: 'Adds vague wording',
          message: `Uses unspecific wording "${vm.matched}" — clarify measurable criteria or keep as Builder guess.`,
          matchedKey: `vague:${vm.meta.term}`,
        });
        addedVague = true;
        break;
      }
    }
    if (!addedVague && polarity.scopeTag !== 'Excluded') {
      const findUnnegatedMatch = (re: RegExp): string | null => {
        re.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = re.exec(collapsed)) !== null) {
          const win = extractTokenWindow(
            collapsed,
            match.index,
            match.index + match[0].length,
          );
          const isNegated =
            win.prevWord === 'no' ||
            win.prevWord === 'not' ||
            win.prevWord === 'without' ||
            win.prevWord2 === 'not';
          if (!isNegated) {
            return match[0];
          }
          if (match[0].length === 0) {
            re.lastIndex += 1;
          }
        }
        return null;
      };

      const extraMatched = findUnnegatedMatch(
        options?.isBuilderGuess ? BUILDER_GUESS_PLACEHOLDER_VAGUE_REGEX : EXTRA_LINT_VAGUE_REGEX,
      );
      if (extraMatched) {
        const term = extraMatched.toLowerCase();
        warnings.push({
          id: `lint-vague-${term}`,
          kind: 'adds_vague_wording',
          severity: 'warning',
          title: 'Adds vague wording',
          message: `Uses unspecific wording "${extraMatched}" — clarify measurable criteria or keep as Builder guess.`,
          matchedKey: `vague:${term}`,
        });
        addedVague = true;
      }

      if (!addedVague && options?.customVagueWords?.length) {
        for (const rawWord of options.customVagueWords) {
          const word = rawWord.trim();
          if (word.length < 2) {
            continue;
          }
          const startBoundary = /[a-z0-9]/i.test(word[0]) ? '(?<![a-z0-9])' : '';
          const endBoundary = /[a-z0-9]/i.test(word[word.length - 1])
            ? '(?![a-z0-9])'
            : '';
          const customRe = new RegExp(
            `${startBoundary}${escapeRegex(word)}${endBoundary}`,
            'gi',
          );
          const customMatched = findUnnegatedMatch(customRe);
          if (customMatched) {
            const term = word.toLowerCase();
            warnings.push({
              id: `lint-vague-custom-${term}`,
              kind: 'adds_vague_wording',
              severity: 'warning',
              title: 'Adds vague wording',
              message: `Uses unspecific wording "${customMatched}" — clarify measurable criteria or keep as Builder guess.`,
              matchedKey: `vague:custom:${term}`,
            });
            addedVague = true;
            break;
          }
        }
      }
    }
  }

  // 4. Check for unquoted scope (client never mentioned this in any message)
  if (
    !options?.isBuilderGuess &&
    !effectiveExcluded &&
    options?.targetStatus !== 'Missing' &&
    warnings.every(
      (w) => w.kind !== 'readds_excluded' && w.kind !== 'drops_constraint',
    )
  ) {
    const hasClientMessages = analysis.messages.some((m) => m.text.trim().length > 0);
    const positiveList =
      positiveClauses.length > 0 && positiveClauses.join(', ').length < repairedTrimmed.length
        ? positiveClauses
        : [collapsed];
    const allMatched = positiveList.every((cl) => matchesClientCorpus(cl, analysis));
    if (hasClientMessages && !allMatched) {
      warnings.push({
        id: `lint-unquoted-${normalizeText(trimmed).slice(0, 24)}`,
        kind: 'unquoted_scope',
        severity: 'warning',
        title: 'Unquoted scope',
        message: `"${trimmed}" was not quoted by the client. Move to Builder guess or confirm with the client.`,
      });
    }
  }

  return warnings;
}

/**
 * Checks whether dismissing/removing a deliverable checklist row drops a
 * client-quoted requirement.
 */
export function lintChecklistDismissal(
  checklistItem: ChecklistItem,
  analysis: BriefAnalysis,
): EditLintWarning | null {
  let quote = checklistItem.quote ?? checklistItem.text;
  let sourceMessageId = checklistItem.sourceMessageId;

  if (checklistItem.provenance === 'builder') {
    if (!checklistItem.editedFromItemId || checklistItem.editedFromItemId.startsWith('chk-user-')) {
      return null;
    }
    const stripped = checklistItem.editedFromItemId.startsWith('chk-')
      ? checklistItem.editedFromItemId.slice(4)
      : checklistItem.editedFromItemId;
    const itemId = stripped.startsWith('tbc-') ? stripped.slice(4) : stripped;
    const originItem = analysis.items.find((i) => i.id === itemId);
    if (!originItem || originItem.provenance === 'builder') {
      return null;
    }
    quote = originItem.quote ?? originItem.text;
    sourceMessageId = originItem.sourceMessageId;
  }

  const msgLabel = sourceMessageId
    ? messageLabelFor(analysis, sourceMessageId)
    : 'Client Request';

  return {
    id: `lint-dismiss-${checklistItem.id}`,
    kind: 'drops_constraint',
    severity: 'warning',
    title: 'Drops client-quoted deliverable',
    message: `Removing "${checklistItem.text}" drops a client-quoted item from ${msgLabel} ("${quote}").`,
    clientQuote: quote,
    sourceMessageLabel: msgLabel,
  };
}
