import {
  HINGLISH_UNVERIFIED_REASON,
  classifyHinglishPolarity,
  extractHinglishDeferralCue,
  hasAnyHinglishSignal,
  isHinglishClause,
} from '../hinglish.ts';
import type { PointStatus, ScopeTag } from '../types.ts';
import {
  CLAUSE_VERB_RE,
  extractLocalClause,
  extractNarrowAndClause,
} from './segment.ts';

export interface PolarityResult {
  status: PointStatus;
  scopeTag?: ScopeTag;
  reason?: string;
}

export const MONTH_PATTERN =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
export const WEEKDAY_PATTERN =
  '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)';

const FIRM_LIMIT_EXCEPTION =
  /\b(?:no\s+later\s+than|not\s+later\s+than|at\s+the\s+latest|no\s+more\s+than)\b/i;
const POSITIVE_INCLUSION_EXCEPTION = /\b(?:not\s+only|not\s+just)\b/i;
const POSITIVE_REMINDER_OR_IDIOM =
  /\b(?:(?:don't|do\s+not|never|make\s+sure\s+not\s+to)\s+(?:forget|miss|skip|omit|drop|exclude|leave\s+out)|no\s+(?:doubt|problem|worries|issue|question|matter\s+what)|not\s+a\s+problem|no\s*,?\s*wait\b(?=,?\s+(?:keep|include|add|we|i|actually|please|sorry)))\b/gi;

// When "without <something>" precedes an active requirement verb ("Without question we need a logo"),
// "without" modifies an introductory prepositional phrase rather than negating the object after the verb.
const WITHOUT_WITH_ACTIVE_VERB =
  /\bwithout\b[^.!?;,\n]{0,40}\b(?:(?:we|i|you|they|please)\s+(?:need|want|require|should|must|will|include|add)|(?:include|add)\s+(?:a|an|the)\b)/i;

const UNCERTAINTY_PATTERN = new RegExp(
  `\\b(?:maybe|perhaps|possibly|probably|might|unsure|not\\s+sure|don'?t\\s+know|do\\s+not\\s+know|(?:aren'?t|are\\s+not|not)\\s+(?:sure|certain|decided|finalized|confirmed|locked(?:\\s+yet)?)|(?:haven'?t|have\\s+not)\\s+(?:decided|been\\s+decided|chosen|finalized|confirmed)(?:\\s+yet)?|still\\s+checking|undecided|tentative|pending|depends\\s+on|up\\s+in\\s+the\\s+air|still\\s+deciding|whether\\s+(?:to|we)|unless|tbd|if\\s+possible|if\\s+budget\\s+allows|thinking\\s+about|optionally|roughly|approx(?:imately)?)\\b|\\bcould\\b(?!\\s+(?:you|we)\\b)|\\baround\\s+(?:(?:\\$|₹|€|£)\\s*)?(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|${WEEKDAY_PATTERN}|${MONTH_PATTERN}|next|this)\\b|\\beither\\b(?=[^.!?;,\\n]{1,50}\\bor\\b)|\\b\\d+\\s*(?:-|to|or)\\s*\\d+\\s+pages?\\b`,
  'i',
);

const ADVISORY_QUESTION_PATTERN =
  /\b(?:should\s+we|do\s+we\s+need|would\s+we\s+need|shall\s+we|is\s+(?:(?:a|an|the)\s+)?[a-z]+(?:\s+[a-z]+){0,3}\s+(?:needed|necessary|worth))\b/i;

const DEFERRAL_PATTERN =
  /\b(?:phase\s*(?:2|two)|v2|version\s*2|later\s+(?:stage|phase|on)|at\s+a\s+later(?:\s+(?:date|stage|time))?|save\s+[^.!?;,\n]{1,60}?\s+for\s+later|leave\s+[^.!?;,\n]{1,60}?\s+for\s+later|for\s+later|next\s+phase|in\s+(?:the\s+)?future|eventually|after\s+launch|post[\s-](?:launch|mvp|release|v1))\b/i;

const SEGMENT_LEADING_DEFERRAL = /^(?:phase\s*(?:2|two)|v2|version\s*2)\s*:/i;

const NEGATION_PATTERN =
  /\b(?:don'?t|do\s+not|doesn'?t|does\s+not|didn'?t|won'?t|will\s+not|can'?t|cannot|never|no\s+thanks\s+to|no\s+need(?:\s+for)?|not\s+(?:to\s+)?(?:need(?:ing)?|require[sd]?|include[sd]?|add|build)|not\s+(?:a|an|the|any|for)|instead\s+of|rather\s+than|forget\s+(?:about\s+)?(?:the|a|an|this|that)\b|never\s+mind(?:\s+about)?|without|skip(?:ping)?|exclude(?:d|ing)?|drop(?!\s+(?:in\b|[^.!?\n,;]{1,40}\binto\b))(?:ping)?|omit(?:ted|ting)?|leave\s+out|keep\b(?=\s+(?:a|an|the\s+)?[a-z0-9\s-]{1,40}\s+off\b))\b|\bnot\s*$/i;

const CONTEXTUAL_NO_NEGATION =
  /(?:^|\s|\b(?:with|have|want|need|and|or)\s+)\bno\s+(?:[a-z]+(?:\s+|\/)){0,3}(?:(?:or\b|\/|and\s+(?!(?:a|an|the)\b))\s*(?:[a-z]+(?:\s+|\/)){0,2})?$|\bno\s+(?:extra\s+)?(?:a|an|the)?\s*$/i;

const APPROXIMATE_WORDING_PATTERN = new RegExp(
  `\\b(?:roughly|approx(?:imately)?)\\b|\\baround\\s+(?:(?:\\$|₹|€|£)\\s*)?(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|${WEEKDAY_PATTERN}|${MONTH_PATTERN}|next|this)\\b|\\b\\d+\\s*(?:-|to|or)\\s*\\d+\\s+pages?\\b`,
  'i',
);

const POST_NEGATION_PATTERN =
  /\b(?:not\s+(?:needed|required|included|ready|wanted|in\s+scope|enabled|present|built|added)|excluded(?:\s+per\s+[a-z]+)?|out\s+of\s+scope|skipped|omitted|disabled|switched\s+off|turned\s+off|(?:is|are|was|were|be|stays?|remains?|kept)\s+(?:(?:both|all|still|also|completely|explicitly|strictly)\s+)?off)\b/i;

function maskSpansInSlice(
  text: string,
  sliceStart: number,
  spans: ReadonlyArray<{ start: number; end: number }>,
): string {
  if (spans.length === 0) {
    return text;
  }
  const chars = text.split('');
  for (const span of spans) {
    const relStart = Math.max(0, span.start - sliceStart);
    const relEnd = Math.min(text.length, span.end - sliceStart);
    for (let i = relStart; i < relEnd; i += 1) {
      chars[i] = ' ';
    }
  }
  return chars.join('');
}

/**
 * Classifies whether a matched phrase is Included, Excluded, Deferred, or Unclear.
 */
const HINGLISH_CLAUSE_VERB_RE =
  /\b(?:chahiye|chahie|chaiye|rakhna|rakho|daalna|daalo|banao|banana|banwana|banwani|karo|karna|karni|karne|hona|karenge|lenge|krte|karte|h|hai|hain|tha|hoga|hogi|milta)\b|[?]\s*$/i;

function resolveSharedCommaHinglishPolarity(
  segmentText: string,
  clause: string,
  clauseEnd: number,
): { polarity: ReturnType<typeof classifyHinglishPolarity>; strictSource: boolean } | null {
  if (
    clauseEnd >= segmentText.length ||
    segmentText[clauseEnd] !== ',' ||
    CLAUSE_VERB_RE.test(clause) ||
    HINGLISH_CLAUSE_VERB_RE.test(clause)
  ) {
    return null;
  }

  // Walk subsequent comma items until hitting a hard clause boundary or the first trailing SOV predicate
  const hardCut = /;|\s*[—–]+\s*|\b(?:but|however|although|whereas|lekin|magar|par)\b/i;
  let cursor = clauseEnd + 1;
  while (cursor < segmentText.length) {
    const nextComma = segmentText.indexOf(',', cursor);
    const chunkEnd = nextComma === -1 ? segmentText.length : nextComma;
    const chunk = segmentText.slice(cursor, chunkEnd).trim();
    const hardMatch = hardCut.exec(chunk);
    const bounded = hardMatch ? chunk.slice(0, hardMatch.index).trim() : chunk;

    if (bounded) {
      const strictSource = isHinglishClause(bounded);
      if (strictSource) {
        const pol = classifyHinglishPolarity(bounded);
        if (pol) {
          return { polarity: pol, strictSource: true };
        }
      }
      if (CLAUSE_VERB_RE.test(bounded) || HINGLISH_CLAUSE_VERB_RE.test(bounded)) {
        return null;
      }
    }

    if (hardMatch || nextComma === -1) {
      break;
    }
    cursor = nextComma + 1;
  }
  return null;
}

export function classifyPolarity(
  segmentText: string,
  matchStart: number,
  options?: { hinglishContext?: boolean },
): PolarityResult {
  const { clause, clauseStart, clauseEnd, additiveAsideSpans } = extractLocalClause(
    segmentText,
    matchStart,
  );
  const maskedClause = maskSpansInSlice(clause, clauseStart, additiveAsideSpans);
  const localMatchOffset = Math.max(0, matchStart - clauseStart);
  const { subClause, subClauseStart } = extractNarrowAndClause(maskedClause, localMatchOffset);
  const subOffset = Math.max(0, localMatchOffset - subClauseStart);
  const beforeMatch = subClause.slice(0, subOffset);
  const afterMatch = subClause.slice(subOffset);

  // Sub-clauses inherit their local clause's Hinglish flag (bounded by , ; but lekin magar par)
  // without leaking across explicit English conjunctions like "but add a contact form".
  // When only `relaxed` conversation-prior matched, it may resolve Excluded/Deferred or fail closed
  // to Unclear — it must never promote an ambiguous clause to Confirmed · Included.
  const strictClauseHinglish =
    isHinglishClause(subClause) || isHinglishClause(clause);
  const hasWeakSignalOnly =
    Boolean(options?.hinglishContext) &&
    hasAnyHinglishSignal(clause) &&
    !/\b(?:need|want|add|include|build|create|have|skip|exclude|omit|remove|no|without)\b/i.test(
      clause,
    );
  const relaxedOnlyHinglish =
    !strictClauseHinglish &&
    Boolean(
      options?.hinglishContext &&
        (isHinglishClause(clause, { relaxed: true }) || hasWeakSignalOnly),
    );

  const sharedComma =
    isHinglishClause(segmentText)
      ? resolveSharedCommaHinglishPolarity(segmentText, clause, clauseEnd)
      : null;

  if (strictClauseHinglish || relaxedOnlyHinglish || sharedComma) {
    const directLayerB = classifyHinglishPolarity(subClause) ?? classifyHinglishPolarity(clause);
    const layerB = directLayerB ?? sharedComma?.polarity ?? null;
    if (layerB) {
      if (relaxedOnlyHinglish && !directLayerB && !sharedComma?.strictSource && layerB.scopeTag === 'Included') {
        return {
          status: 'Unclear',
          reason: HINGLISH_UNVERIFIED_REASON,
        };
      }
      if (relaxedOnlyHinglish && layerB.scopeTag === 'Included' && !sharedComma?.strictSource) {
        return {
          status: 'Unclear',
          reason: HINGLISH_UNVERIFIED_REASON,
        };
      }
      return layerB;
    }
    const deferCue = extractHinglishDeferralCue(subClause) ?? extractHinglishDeferralCue(clause);
    return {
      status: 'Unclear',
      reason: deferCue
        ? `Deferred-pending-confirmation — client noted "${deferCue}" (confirm whether deferred or v1)`
        : HINGLISH_UNVERIFIED_REASON,
    };
  }

  if (
    UNCERTAINTY_PATTERN.test(subClause) ||
    (segmentText.trim().endsWith('?') && ADVISORY_QUESTION_PATTERN.test(subClause))
  ) {
    const isApproxOnly =
      APPROXIMATE_WORDING_PATTERN.test(subClause) &&
      !/\b(?:maybe|perhaps|possibly|probably|might|unsure|not\s+sure|tbd|if\s+possible|thinking\s+about|optionally)\b/i.test(
        subClause,
      );
    return {
      status: 'Unclear',
      reason: isApproxOnly
        ? 'Approximate wording (exact value to confirm)'
        : 'Tentative wording ("maybe" / "might" / "if possible")',
    };
  }

  if (POSITIVE_INCLUSION_EXCEPTION.test(beforeMatch)) {
    return {
      status: 'Confirmed',
      scopeTag: 'Included',
      reason: 'Explicitly included ("not only" / "not just")',
    };
  }

  let beforeClean = beforeMatch
    .replace(FIRM_LIMIT_EXCEPTION, '')
    .replace(POSITIVE_REMINDER_OR_IDIOM, '');

  if (WITHOUT_WITH_ACTIVE_VERB.test(beforeClean)) {
    beforeClean = beforeClean.replace(WITHOUT_WITH_ACTIVE_VERB, '');
  }

  const exceptMatch = /\bexcept(?:\s+for)?\b/i.exec(beforeClean);
  if (exceptMatch) {
    const beforeExcept = beforeClean.slice(0, exceptMatch.index);
    const hasPreNegation =
      /\b(?:no|none|nothing|neither|never|not|without|don't|do\s+not|won't|will\s+not|skip|exclude)\b/i.test(
        beforeExcept,
      );
    return hasPreNegation
      ? {
          status: 'Confirmed',
          scopeTag: 'Included',
          reason: 'Included exception ("no ... except")',
        }
      : {
          status: 'Confirmed',
          scopeTag: 'Excluded',
          reason: 'Explicitly excluded ("except ...")',
        };
  }

  const listExclusionIntroRe =
    /^\s*(?:excluded(?:\s+(?:features?|items?|pages?|modules?|scope))?\s*(?:include|are|:)|out\s+of\s+scope\s*(?:includes?|are|:)|exclusions?\s*:|do\s+not\s+include\s*:|not\s+included\s*:|skip\s*:)/i;
  const coordinatedExclusionIntroRe =
    /(?:^|[.;\n—–]\s*)(?:(?:please|also|explicitly|definitely)\s+)?(?:exclude|skip|omit|avoid|leave\s+out|do\s+not\s+(?:include|need|want|add|build)|don'?t\s+(?:include|need|want|add|build)|no\s+need\s+for)\s+/i;
  const listSwitchOrVerbRe =
    /[.;:]|\b(?:but|however|except|unless|need|needs|needed|want|wants|wanted|include|includes|included|including|add|adds|added|adding|build|builds|built|building|create|creates|created|creating|have|has|had|keep|keeps|kept|is|are|will|should|must|can|yes|prefer|instead)\b/i;
  const segmentPrefixBeforeSub = segmentText.slice(0, clauseStart + subClauseStart);
  const coordMatch = coordinatedExclusionIntroRe.exec(segmentPrefixBeforeSub);
  const hasCoordinatedListExclusion =
    coordMatch !== null &&
    !listSwitchOrVerbRe.test(segmentPrefixBeforeSub.slice(coordMatch.index + coordMatch[0].length));
  const hasListLevelExclusionIntro =
    (listExclusionIntroRe.test(segmentPrefixBeforeSub) &&
      !/\b(?:but|however|except)\b/i.test(segmentPrefixBeforeSub)) ||
    (listExclusionIntroRe.test(beforeClean) &&
      !/\b(?:but|however|except)\b/i.test(beforeClean)) ||
    hasCoordinatedListExclusion;

  if (
    hasListLevelExclusionIntro ||
    NEGATION_PATTERN.test(beforeClean) ||
    CONTEXTUAL_NO_NEGATION.test(beforeClean) ||
    POST_NEGATION_PATTERN.test(afterMatch) ||
    (/\bkeep\b/i.test(beforeClean) && /\boff\b/i.test(afterMatch))
  ) {
    return {
      status: 'Confirmed',
      scopeTag: 'Excluded',
      reason: 'Explicitly excluded by client',
    };
  }

  const subClauseWithoutLimit = subClause
    .replace(FIRM_LIMIT_EXCEPTION, '')
    .replace(POSITIVE_REMINDER_OR_IDIOM, '');

  if (
    DEFERRAL_PATTERN.test(subClauseWithoutLimit) ||
    (SEGMENT_LEADING_DEFERRAL.test(segmentText) && !/\bphase\s*1\b|\bnow\b/i.test(subClause))
  ) {
    return {
      status: 'Confirmed',
      scopeTag: 'Deferred',
      reason: 'Deferred to a later phase',
    };
  }

  return {
    status: 'Confirmed',
    scopeTag: 'Included',
  };
}

