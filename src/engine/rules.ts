import {
  HINGLISH_UNVERIFIED_REASON,
  classifyHinglishPolarity,
  extractHinglishDeferralCue,
  hasAnyHinglishSignal,
  isHinglishClause,
} from './hinglish.ts';
import type { CardId, PointStatus, ScopeTag } from './types.ts';

export interface TextSegment {
  text: string;
  start: number;
  end: number;
  isBullet: boolean;
}

export interface PolarityResult {
  status: PointStatus;
  scopeTag?: ScopeTag;
  reason?: string;
}

export interface FeatureDef {
  key: string;
  label: string;
  checklistText: string;
  cardId: CardId;
  pattern: RegExp;
}

export interface VagueTermDef {
  term: string;
  pattern: RegExp;
  questionPrompt: string;
  cardId: CardId;
}

export interface ExtractedPageMatch {
  label: string;
  quote: string;
  key: string;
  index: number;
}

export function trimPunctuation(text: string): string {
  const isTrimChar = (ch: string): boolean =>
    /\s/.test(ch) ||
    ch === '.' ||
    ch === ',' ||
    ch === ';' ||
    ch === ':' ||
    ch === '!' ||
    ch === '?' ||
    ch === '-';

  let start = 0;
  let end = text.length;
  while (start < end && isTrimChar(text[start])) {
    start += 1;
  }
  while (end > start && isTrimChar(text[end - 1])) {
    end -= 1;
  }
  return text.slice(start, end);
}

const ALWAYS_ABBREV_BEFORE_DOT = /\b(?:e\.g|i\.e|mr|mrs|ms|dr)$/i;
const NUMBER_LABEL_BEFORE_DOT = /\bno$/i;
const SOFT_ABBREV_BEFORE_DOT = /\b(?:etc|vs|st|inc|ltd|fig)$/i;
const CLOSING_PUNCT = new Set([')', '"', "'", '\u201D', '\u2019', ']']);

/**
 * Splits a raw request into sentence/line segments, preserving exact character
 * offsets and bullet flags while avoiding splits inside URLs, emails, decimals,
 * years ("2025. Plan"), and abbreviations.
 */
export function segmentMessage(rawText: string): TextSegment[] {
  const segments: TextSegment[] = [];
  if (!rawText.trim()) {
    return segments;
  }

  let lineStart = 0;
  while (lineStart <= rawText.length) {
    const nlIdx = rawText.indexOf('\n', lineStart);
    const lineEnd = nlIdx === -1 ? rawText.length : nlIdx;
    const rawLine = rawText.slice(lineStart, lineEnd);

    // Restrict numbered bullets to 1-2 digits so years like "2025. Launch" stay normal text.
    const bulletMatch = /^\s*(?:[-*•]+|\d{1,2}[.)]|o(?=\s+[A-Z]))\s+/.exec(rawLine);
    const isBullet = bulletMatch !== null;
    const contentOffset = bulletMatch ? bulletMatch[0].length : 0;
    const body = rawLine.slice(contentOffset);
    const bodyBaseStart = lineStart + contentOffset;

    if (body.trim().length > 0) {
      // Split inline copy-pasted Word/Upwork "o CapitalizedItem" bullets cleanly
      const inlineOBulletRe = /\s+o(?=\s+[A-Z])/g;
      const inlineOMatches = Array.from(body.matchAll(inlineOBulletRe));
      if (isBullet && inlineOMatches.length >= 1 || inlineOMatches.length >= 2) {
        let pos = 0;
        for (const om of inlineOMatches) {
          const splitAt = om.index ?? pos;
          if (splitAt > pos) {
            pushTrimmedSegment(segments, body, bodyBaseStart, pos, splitAt, true);
          }
          pos = splitAt + om[0].length;
          while (pos < body.length && /\s/.test(body[pos])) pos += 1;
        }
        if (pos < body.length) {
          pushTrimmedSegment(segments, body, bodyBaseStart, pos, body.length, true);
        }
        if (nlIdx === -1) break;
        lineStart = nlIdx + 1;
        continue;
      }

      let segStart = 0;
      for (let i = 0; i < body.length; i += 1) {
        const ch = body[i];
        if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== ';') {
          continue;
        }

        const prevCh = body[i - 1];
        let endIdx = i;
        while (endIdx + 1 < body.length && CLOSING_PUNCT.has(body[endIdx + 1])) {
          endIdx += 1;
        }
        const afterEnd = body[endIdx + 1];
        const atEndOrSpace = afterEnd === undefined || /\s/.test(afterEnd);

        if (ch === '.') {
          if (/\d/.test(prevCh ?? '') && /\d/.test(body[i + 1] ?? '')) {
            continue;
          }
          if (!atEndOrSpace) {
            continue;
          }
          const prefix = body.slice(segStart, i);
          if (ALWAYS_ABBREV_BEFORE_DOT.test(prefix)) {
            continue;
          }
          if (
            NUMBER_LABEL_BEFORE_DOT.test(prefix) &&
            /^\s*\d/.test(body.slice(endIdx + 1))
          ) {
            continue;
          }
          if (SOFT_ABBREV_BEFORE_DOT.test(prefix)) {
            const rest = body.slice(endIdx + 1).trimStart();
            if (rest.length > 0 && /^[a-z]/.test(rest)) {
              continue;
            }
          }
        }

        if (atEndOrSpace) {
          pushTrimmedSegment(segments, body, bodyBaseStart, segStart, endIdx + 1, isBullet);
          segStart = endIdx + 1;
          i = endIdx;
        }
      }

      if (segStart < body.length) {
        pushTrimmedSegment(segments, body, bodyBaseStart, segStart, body.length, isBullet);
      }
    }

    if (nlIdx === -1) {
      break;
    }
    lineStart = nlIdx + 1;
  }

  return segments;
}

function pushTrimmedSegment(
  out: TextSegment[],
  source: string,
  baseOffset: number,
  from: number,
  to: number,
  isBullet: boolean,
): void {
  let s = from;
  let e = to;
  while (s < e && /\s/.test(source[s])) {
    s += 1;
  }
  while (e > s && /\s/.test(source[e - 1])) {
    e -= 1;
  }
  if (e > s) {
    out.push({
      text: source.slice(s, e),
      start: baseOffset + s,
      end: baseOffset + e,
      isBullet,
    });
  }
}

const GREETING_PATTERNS = [
  /^(?:hi|hello|hey|dear\s+[a-z]{1,25}|good\s+(?:morning|afternoon|evening))(?:[,.!\s]+(?:team|there|all|hope\s+you(?:'re|\s+are)\s+(?:all\s+)?(?:doing\s+)?well|how\s+are\s+you)){1,3}[,.!\s]*$/i,
  /^(?:hi|hello|hey|dear\s+[a-z]{1,25}|good\s+(?:morning|afternoon|evening))[,.!\s]*$/i,
  /^(?:hope\s+you(?:'re|\s+are)\s+(?:all\s+)?(?:doing\s+)?well|hope\s+this\s+finds\s+you\s+well)[.!,\s]*$/i,
  /^(?:thanks|thank\s+you|best|regards|cheers|warm\s+regards|sincerely)(?:\s+(?:again|all|so\s+much|in\s+advance))?(?:[,.!\s]+[a-z]{1,20})?[.!\s]*$/i,
  /^(?:let\s+me\s+know(?:\s+(?:what\s+you\s+think|if\s+you\s+have\s+questions))?|looking\s+forward\s+to\s+hearing\s+from\s+you)[.!,\s]*$/i,
];

const REQUIREMENT_HINT_GUARD =
  /\b(?:need|want|build|create|make|website|site|page|pages|blog|shop|store|form|logo|payment|login|deadline|friday|monday|tuesday|wednesday|thursday|saturday|sunday|asap|quickly|modern|simple|bakery|portfolio)\b/i;

const SECTION_HEADING_PATTERN =
  /^(?:what\s+we\s+(?:need|want)|(?:project\s+)?requirements|(?:key\s+)?features|pages(?:\s+(?:we\s+)?needed?)?|overview|summary|timeline|budget|notes|details|deliverables|goals?)\s*:\s*$/i;

export function isSectionHeading(text: string): boolean {
  return SECTION_HEADING_PATTERN.test(text.trim());
}

export function isGreetingOrFiller(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) {
    return true;
  }
  if (isSectionHeading(cleaned)) {
    return true;
  }
  if (REQUIREMENT_HINT_GUARD.test(cleaned)) {
    return false;
  }
  return GREETING_PATTERNS.some((re) => re.test(cleaned));
}

/**
 * Extracts the narrowest local clause around `matchIndex` along with its exact
 * start index in `segmentText` so offset math never breaks on repeated clauses.
 */
function extractLocalClause(
  segmentText: string,
  matchIndex: number,
): {
  clause: string;
  clauseStart: number;
  clauseEnd: number;
  additiveAsideSpans: Array<{ start: number; end: number }>;
} {
  const separators =
    /[,;]|\s*[—–]+\s*|\b(?:but|however|although|whereas|lekin|magar|par|aur)\b|\bwith\s+(?=no\b|without\b)|\band\s+(?=(?:we|i|you|they|it|there|also|please|want|need|include|add|keep|make|skip|exclude|omit|drop|save|leave|have|has|are|is|will|won'?t|don'?t|do\s+not|doesn'?t|[a-z]+\s+(?:are|is|will|won'?t|don'?t|should|must|can|might|may))\b)/gi;
  let clauseStart = 0;
  let clauseEnd = segmentText.length;
  let chunkHasVerb = false;
  let scannedUpTo = 0;
  const segIsHinglish = isHinglishClause(segmentText);

  let m: RegExpExecArray | null;
  while ((m = separators.exec(segmentText)) !== null) {
    if (/^par\b/i.test(m[0])) {
      const rightSide = segmentText.slice(m.index + m[0].length);
      if (!segIsHinglish || /^\s*(?:for|value|excellence|with)\b/i.test(rightSide)) {
        continue;
      }
    }
    if (/^aur\b/i.test(m[0])) {
      const leftPrefix = segmentText.slice(clauseStart, m.index).trim();
      const leftHasHinglishPredicate =
        /\b(?:chahiye|chahie|chaiye|rakhna|rakho|daalna|daalo|banao|banana|banwani|karo|karna|karni|karne|hona|karenge|karni\s+hai|nahi|mat|do|hai)\s*$/i.test(
          leftPrefix,
        );
      if (!leftHasHinglishPredicate) {
        continue;
      }
    }
    if (/^and\b/i.test(m[0])) {
      if (scannedUpTo < clauseStart) {
        chunkHasVerb = false;
        scannedUpTo = clauseStart;
      }
      if (!chunkHasVerb) {
        chunkHasVerb = CLAUSE_VERB_RE.test(segmentText.slice(scannedUpTo, m.index));
      }
      scannedUpTo = m.index;
      if (!chunkHasVerb) {
        continue;
      }
    }
    const sepEnd = m.index + m[0].length;
    if (
      m[0] === ',' &&
      sepEnd <= matchIndex &&
      /^(?:if|unless|provided\s+that|assuming)\b/i.test(
        segmentText.slice(clauseStart, m.index).trim(),
      )
    ) {
      continue;
    }
    if (sepEnd <= matchIndex) {
      clauseStart = sepEnd;
      chunkHasVerb = false;
      scannedUpTo = sepEnd;
    } else if (m.index > matchIndex) {
      clauseEnd = m.index;
      break;
    }
  }

  const parensRe = /\(([^()]{1,120})\)/g;
  const additiveAsideSpans: Array<{ start: number; end: number }> = [];
  let pm: RegExpExecArray | null;
  while ((pm = parensRe.exec(segmentText)) !== null) {
    const pStart = pm.index;
    const pEnd = pStart + pm[0].length;
    const inner = pm[1];
    if (matchIndex > pStart && matchIndex < pEnd) {
      clauseStart = Math.max(clauseStart, pStart + 1);
      clauseEnd = Math.min(clauseEnd, pEnd - 1);
      additiveAsideSpans.length = 0;
      break;
    }
    if (
      pStart >= clauseStart &&
      pEnd <= clauseEnd &&
      (/\b(?:too|also)\b/i.test(inner) ||
        /^\s*(?:maybe|perhaps|or|also|plus|and)\s+(?:a|an|the)\b/i.test(inner))
    ) {
      additiveAsideSpans.push({ start: pStart, end: pEnd });
    }
  }

  return {
    clause: segmentText.slice(clauseStart, clauseEnd),
    clauseStart,
    clauseEnd,
    additiveAsideSpans,
  };
}

const CLAUSE_VERB_RE =
  /\b(?:need|want|have|has|had|add|include|build|create|make|skip|exclude|omit|drop|save|leave|is|are|was|were|will|won'?t|don'?t|doesn'?t|can|should|must|get|set)\b/i;

const CLAUSE_LEAD_MARKER_RE =
  /\b(?:no|without|never|forget|skip|exclude|omit|drop|not)\b/i;

const INDEPENDENT_AND_RIGHT_RE =
  /^\s*(?:no|not|never|don'?t|do\s+not|won'?t|will\s+not|without|skip|exclude|omit|drop|forget|we|i|you|they|also|maybe|perhaps|possibly|probably|might|please|want|need|include|add|keep|make|leave|save)\b/i;

const RIGHT_SIDE_PREDICATE_HINT_RE =
  /\b(?:phase\s*(?:2|two)|v2|version\s*2|for\s+later|after\s+launch|in\s+(?:the\s+)?future|not\s+(?:needed|required|included|ready)|excluded|out\s+of\s+scope|maybe|perhaps|if\s+(?:possible|needed|budget\s+allows))\b/i;

/**
 * Splits a multi-clause message or manual scope edit into independent atomic
 * clauses (preserving URLs/decimals, extracting parenthetical clauses, and
 * isolating negated/offline-fallback clauses across punctuation and dashes).
 */
export function splitScopeClauses(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }

  // Extract inline parenthetical notes (e.g. "(no blog)") as standalone clauses too
  const parensExtracted: string[] = [];
  const withoutParens = trimmed.replace(/\(([^()]{1,120})\)/g, (_m, inner: string) => {
    const cleanInner = inner.trim();
    if (cleanInner) {
      parensExtracted.push(cleanInner);
    }
    return ' ; ';
  });

  const baseSegments = segmentMessage(withoutParens).map((s) => s.text);
  const out: string[] = [];

  for (const seg of [...baseSegments, ...parensExtracted]) {
    const primaryParts = seg
      .split(
        /\s*[—–]+\s*|\s+\bwith\s+(?=(?:no|without)\b)|,?\s+(?:oh\s+)?and\s+(?:also|then)\s+|\s+and\s+(?:also|then)\s+|,\s+then\s+|\s+\bplus\b\s+|,\s+(?=(?:no|none|not|without|never|skip(?:ping)?|exclude(?:d|ing)?|omit(?:ting)?|drop(?:ping)?|avoid(?:ing)?|don'?t|do\s+not|won'?t|will\s+not|hold\s+off|leave\s+out|keep\s+[^,.;!?]{1,35}\boff|phone[- ]only|email[- ]only|offline[- ]only|confirm(?:ing)?|verify(?:ing)?|make\s+sure)\b)|\s+\b(?:and|but|however|while)\b\s+(?=(?:no|none|not|never|skip(?:ping)?|without|avoid(?:ing)?|exclude(?:d|ing)?|omit(?:ting)?|leave\s+out|hold\s+off|don'?t|do\s+not|won'?t|will\s+not|still\s+(?:no|skip|without|exclude)|keep\s+[^,.;!?]{1,35}\boff|add|include|enable|build|make|we\s+(?:want|need)|also\s+(?:add|include|no|skip))\b)/i,
      )
      .map((p) =>
        p
          .replace(/^(?:and\s+)?while\s+we(?:'re|\s+are)\s+at\s+it,?\s+/i, '')
          .replace(/^(?:oh\s+and|and\s+also|and\s+then|then|and|or|but|while|however)\s+/i, '')
          .trim(),
      )
      .filter((p) => p.length > 0 && /[a-z0-9]/i.test(p));

    for (const part of primaryParts) {
      out.push(part);
    }
  }

  return out;
}

function extractNarrowAndClause(
  clause: string,
  localMatchOffset: number,
): { subClause: string; subClauseStart: number } {
  const andRe = /\band\b/gi;
  const hinglishPredTailRe =
    /\b(?:chahiye|chahie|chaiye|rakhna|rakho|daalna|daalo|banao|banana|banwani|karo|karna|karni|karne|hona|karenge|nahi|do|hai)\s*$/i;
  const temporalOrUncertainFrameRe =
    /\b(?:maybe|perhaps|possibly|probably|might|baad|later|phase\s*(?:2|two)|v2|after\s+launch|\d+(?:\s*-\s*\d+)?\s+(?:mahine|hafte|weeks?|months?|days?)\s+(?:baad|later))\b/i;
  let start = 0;
  let end = clause.length;
  let m: RegExpExecArray | null;
  while ((m = andRe.exec(clause)) !== null) {
    const sepEnd = m.index + m[0].length;
    const leftPrefix = clause.slice(start, m.index).trim();
    const leftHasHinglishPred = hinglishPredTailRe.test(leftPrefix);
    const leftHasVerbOrNeg =
      CLAUSE_VERB_RE.test(leftPrefix) ||
      CLAUSE_LEAD_MARKER_RE.test(leftPrefix) ||
      leftHasHinglishPred;
    // Preserve leading temporal/uncertainty frames (e.g. "maybe 3-4 mahine baad X and Y")
    // across coordinated nouns when the left side has no independent closing verb.
    const leftCarriesSharedDeferral =
      temporalOrUncertainFrameRe.test(leftPrefix) && !leftHasVerbOrNeg;

    const rightSide = clause.slice(sepEnd);
    const rightStartsPositiveArticle =
      /\b(?:no|without|exclude|skip|omit|avoid)\b/i.test(leftPrefix) &&
      /^\s*(?:a|an|the)\s+/i.test(rightSide);
    if (sepEnd <= localMatchOffset) {
      if (
        rightStartsPositiveArticle ||
        (!leftCarriesSharedDeferral &&
          (INDEPENDENT_AND_RIGHT_RE.test(rightSide) ||
            (leftHasVerbOrNeg && CLAUSE_VERB_RE.test(rightSide)) ||
            leftHasHinglishPred))
      ) {
        start = sepEnd;
      }
    } else if (m.index > localMatchOffset) {
      if (
        rightStartsPositiveArticle ||
        (!leftCarriesSharedDeferral &&
          (leftHasHinglishPred ||
            ((CLAUSE_VERB_RE.test(leftPrefix) || CLAUSE_LEAD_MARKER_RE.test(leftPrefix)) &&
              (INDEPENDENT_AND_RIGHT_RE.test(rightSide) || RIGHT_SIDE_PREDICATE_HINT_RE.test(rightSide)))))
      ) {
        end = m.index;
      }
      break;
    }
  }
  return {
    subClause: clause.slice(start, end),
    subClauseStart: start,
  };
}

/**
 * Returns the narrow punctuation/conjunction-bounded clause around a character
 * index in a segment, trimmed of surrounding whitespace and punctuation.
 */
export function extractContextualClause(
  segmentText: string,
  matchStart: number,
): string {
  const { clause, clauseStart } = extractLocalClause(segmentText, matchStart);
  const localOffset = Math.max(0, matchStart - clauseStart);
  const { subClause } = extractNarrowAndClause(clause, localOffset);
  return trimPunctuation(subClause);
}

const MONTH_PATTERN =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAY_PATTERN =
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

export const EXPLICIT_ECOMMERCE_PATTERN =
  /\b(?:e-?commerce(?:\s+(?:site|website|store|shop))?|online\s+(?:store|shop)|web\s+shop|shop(?:ping)?\s+site)\b/i;

const STANDALONE_STORE_ACTION_PATTERN =
  /\b(?:add|build|create|need|want|include|launch|open)\s+(?:(?:a|an|the)\s+)?(?:store|shop)\b/i;

export const SELLING_INTENT_PATTERN =
  /\b(?:to\s+sell(?:\s+(?:my|our|their|handmade|custom|digital|physical|used|vintage|art|original)?\s*[a-z]+)?|sell(?:ing)?\s+(?:my|our|their|handmade|custom|digital|physical|used|vintage|original)?\s*(?:drawings?|art(?:work)?|prints?|paintings?|crafts?|goods|products?|merch(?:andise)?|items?|courses?|ebooks?|templates?|presets?|tickets?|subscriptions?|memberships?|services?|clothes|apparel|jewelry|food|baked\s+goods|cakes?|anything|nothing)|(?:take|accept)\s+(?:online\s+)?orders?|(?:accept|collect)\s+donations?|raise\s+funds?|crowdfund(?:ing)?|monetize|charge\s+(?:users?|members?|visitors?|customers?)|rent\s+out|for\s+rent)\b/i;

const PHYSICAL_BUSINESS_MODIFIERS =
  /\b(?:coffee|pizza|bakery|flower|barber|cake|auto|repair|bike|book|gift|print|pet|ice\s+cream|tea|wine|shoe|candy|sweet|donut|sandwich|taco|burger|deli|hardware|thrift|local|corner|carpentry|repair|beauty|smoke|pawn|tailor|grocery)\s+(?:store|shop)\b|\bfor\s+(?:my|our|the|a)\s+(?:[a-z]+\s+){0,2}(?:store|shop)\b|\b(?:store|shop)\s+(?:website|site|page|hours|address|location|locations)\b|\b(?:i|we|you|they|people|customers|users)\s+shop\b/i;

/**
 * Finds an e-commerce goal match while distinguishing actual online store
 * deliverables from physical business names ("coffee shop website", "pizza shop")
 * and verbs ("I shop online daily").
 */
export function matchEcommerceGoal(segmentText: string): RegExpExecArray | null {
  const explicit = EXPLICIT_ECOMMERCE_PATTERN.exec(segmentText);
  if (explicit) {
    return explicit;
  }

  const standalone = STANDALONE_STORE_ACTION_PATTERN.exec(segmentText);
  if (standalone && !PHYSICAL_BUSINESS_MODIFIERS.test(segmentText)) {
    return standalone;
  }

  return null;
}

export const SITE_GOAL_DEFS: FeatureDef[] = [
  {
    key: 'site_ecommerce',
    label: 'Online store / e-commerce website',
    checklistText: 'Set up core online store website structure',
    cardId: 'goal',
    pattern: EXPLICIT_ECOMMERCE_PATTERN,
  },
  {
    key: 'site_portfolio',
    label: 'Portfolio website',
    checklistText: 'Set up portfolio website structure',
    cardId: 'goal',
    pattern: /\bportfolio\s+(?:site|website|page)\b/i,
  },
  {
    key: 'site_landing',
    label: 'Landing page',
    checklistText: 'Build landing page',
    cardId: 'goal',
    pattern: /\blanding\s+page\b/i,
  },
  {
    key: 'site_platform_ambiguous',
    label: 'Website or app (platform unclear)',
    checklistText: 'Confirm target platform (website, web app, or mobile app)',
    cardId: 'goal',
    pattern:
      /\b(?:web\s*sites?|sites?)\s*\/\s*(?:mobile\s+)?apps?\b|\bapps?\s*\/\s*(?:web\s*sites?|sites?)\b/i,
  },
  {
    key: 'site_mobile_app',
    label: 'Mobile app (iOS / Android)',
    checklistText: 'Build mobile application',
    cardId: 'goal',
    pattern:
      /\b(?:mobile\s+apps?|android\s+apps?|ios\s+apps?|ios\s*(?:and|\/)\s*android\s+apps?|android\s*(?:and|\/)\s*ios\s+(?:mobile\s+)?apps?)\b/i,
  },
  {
    key: 'site_webapp',
    label: 'Web application / SaaS platform',
    checklistText: 'Set up web application architecture',
    cardId: 'goal',
    pattern: /\b(?:web\s+app(?:lication)?s?|saas(?:\s+(?:app|platform|product|site))?)\b/i,
  },
  {
    key: 'site_website',
    label: 'Website',
    checklistText: 'Build website structure',
    cardId: 'goal',
    pattern: /\b(?:web\s*sites?|sites?|portals?)\b/i,
  },
];

export const FEATURE_DEFS: FeatureDef[] = [
  {
    key: 'blog',
    label: 'Blog',
    checklistText: 'Build blog section',
    cardId: 'features',
    pattern: /\bblogs?\b/i,
  },
  {
    key: 'contact_form',
    label: 'Contact form',
    checklistText: 'Build contact / inquiry form',
    cardId: 'features',
    pattern: /\b(?:contact\s+forms?|inquiry\s+forms?|enquiry\s+forms?)\b/i,
  },
  {
    key: 'gallery',
    label: 'Photo / work gallery',
    checklistText: 'Build photo gallery section',
    cardId: 'features',
    pattern: /\bgaller(?:y|ies)\b/i,
  },
  {
    key: 'auth',
    label: 'User login / accounts',
    checklistText: 'Implement user accounts & login',
    cardId: 'features',
    pattern: /\b(?:user\s+accounts?|login|sign[\s-]?up|auth(?:entication)?|member\s+area)\b/i,
  },
  {
    key: 'payments',
    label: 'Online payments / checkout',
    checklistText: 'Integrate checkout & payment flow',
    cardId: 'features',
    pattern:
      /\b(?:payments?|checkout|online\s+ordering|upi(?:\s+(?:payments?|support))?|gpay|google\s+pay|phonepe|paytm|net\s*banking|cashfree|instamojo|stripe|razorpay|paypal|credit\s*(?:or|\/)?\s*debit\s+cards?|debit\s+cards?|credit\s+cards?|shopping\s+cart|cart)\b/i,
  },
  {
    key: 'booking',
    label: 'Booking / appointment scheduling',
    checklistText: 'Build appointment booking flow',
    cardId: 'features',
    pattern: /\b(?:booking|appointments?|schedul(?:ing|e)|calendar\s+booking)\b/i,
  },
  {
    key: 'admin',
    label: 'Admin dashboard',
    checklistText: 'Build admin dashboard',
    cardId: 'features',
    pattern: /\badmin\s+(?:panel|dashboard|portal)\b/i,
  },
  {
    key: 'cms',
    label: 'Editable content (CMS)',
    checklistText: 'Set up CMS for self-editing content',
    cardId: 'features',
    pattern: /\b(?:cms|wordpress|webflow|shopify|self[\s-]?edit(?:able)?)\b/i,
  },
  {
    key: 'newsletter',
    label: 'Newsletter / email signup',
    checklistText: 'Add newsletter signup form',
    cardId: 'features',
    pattern: /\b(?:newsletter|mailing\s+list|email\s+signup)\b/i,
  },
  {
    key: 'seo',
    label: 'SEO setup',
    checklistText: 'Configure basic on-page SEO metadata',
    cardId: 'features',
    pattern: /\bseo\b/i,
  },
  {
    key: 'multilingual',
    label: 'Multi-language support',
    checklistText: 'Add multi-language page support',
    cardId: 'features',
    pattern:
      /\b(?:multi[\s-]?lingual|translations?|in\s+(?:spanish|french|german|hindi|kannada|arabic)|(?:spanish|french|german|hindi|kannada|arabic)\s+(?:version|language|site|support|pages?))\b/i,
  },
  {
    key: 'mobile_friendly',
    label: 'Mobile-friendly / responsive layout',
    checklistText: 'Verify responsive mobile layout',
    cardId: 'features',
    pattern: /\b(?:mobile[\s-]?friendly|responsive|works?\s+on\s+(?:mobile|phones?))\b/i,
  },
  {
    key: 'support_24_7',
    label: '24/7 support / uptime requirement',
    checklistText: 'Clarify 24/7 chat or support expectation',
    cardId: 'features',
    pattern: /\b24\s*\/\s*7(?:\s+(?:support|chat|uptime|availability))?\b/i,
  },
  {
    key: 'logo',
    label: 'Logo / brand mark',
    checklistText: 'Include logo / brand identity',
    cardId: 'features',
    pattern: /\blogos?\b/i,
  },
  {
    key: 'live_chat',
    label: 'Live chat / WhatsApp integration',
    checklistText: 'Add live chat or WhatsApp support widget',
    cardId: 'features',
    pattern:
      /\b(?:whatsapp(?:\s+(?:chat|button|ordering|support|integration))?|live\s+chat|chat\s*bots?|chat\s+widgets?)\b/i,
  },
  {
    key: 'maps',
    label: 'Google Maps / location map',
    checklistText: 'Embed interactive map / store locator',
    cardId: 'features',
    pattern:
      /\b(?:google\s+maps?|location\s+maps?|interactive\s+maps?|map\s+embeds?|store\s+locators?)\b/i,
  },
  {
    key: 'reviews',
    label: 'Customer reviews / ratings',
    checklistText: 'Add customer reviews & ratings section',
    cardId: 'features',
    pattern:
      /\b(?:(?:customer|client|google|user)\s+(?:reviews?|testimonials?)|reviews?|star\s+ratings?|ratings?\s+&\s+reviews?)\b/i,
  },
  {
    key: 'analytics',
    label: 'Analytics / visitor tracking',
    checklistText: 'Configure analytics & event tracking',
    cardId: 'features',
    pattern:
      /\b(?:google\s+analytics|ga4|analytics|meta\s+pixel|facebook\s+pixel|tracking\s+pixels?)\b/i,
  },
  {
    key: 'search_filter',
    label: 'Search & filtering',
    checklistText: 'Implement search and category filters',
    cardId: 'features',
    pattern:
      /\b(?:search\s+(?:bar|box|feature|functionality|filters?)|(?:product|site|catalog|advanced)\s+search|(?:product|category|search)\s+filters?|filter(?:ing)?\s+by)\b/i,
  },
  {
    key: 'social_links',
    label: 'Social media links / feeds',
    checklistText: 'Connect social media links and feeds',
    cardId: 'features',
    pattern:
      /\b(?:social\s+media(?:\s+(?:links?|icons?|buttons?|feeds?|integration))?|social\s+links?|instagram(?:\s+(?:feed|link|integration))?|youtube(?:\s+(?:embed|video|integration))?|facebook\s+(?:link|feed|integration))\b/i,
  },
  {
    key: 'dark_mode',
    label: 'Dark mode / theme switcher',
    checklistText: 'Add dark mode / theme toggle',
    cardId: 'features',
    pattern:
      /\b(?:dark\s+mode|dark\s+theme|theme\s+(?:toggle|switcher)|light\s*\/\s*dark\s+mode)\b/i,
  },
  {
    key: 'notifications',
    label: 'Email / push / SMS notifications',
    checklistText: 'Set up email, SMS, or push notifications',
    cardId: 'features',
    pattern:
      /\b(?:(?:email|sms|push|whatsapp)\s+(?:notifications?|alerts?|reminders?)|push\s+notifications?)\b/i,
  },
  {
    key: 'pdf_export',
    label: 'PDF download / invoice generation',
    checklistText: 'Add PDF download / invoice export',
    cardId: 'features',
    pattern:
      /\b(?:pdf\s+(?:export|downloads?|invoices?|receipts?)|(?:pdf\s+)?invoice\s+(?:download|generation)|downloadable\s+(?:pdf|brochures?))\b/i,
  },
  {
    key: 'wishlist',
    label: 'Wishlist / saved items',
    checklistText: 'Add wishlist / saved items feature',
    cardId: 'features',
    pattern: /\b(?:wish\s*lists?|saved\s+items?|favorites?)\b/i,
  },
  {
    key: 'security_compliance',
    label: 'SSL / GDPR cookie consent',
    checklistText: 'Add SSL and cookie consent compliance',
    cardId: 'features',
    pattern: /\b(?:cookie\s+(?:banner|consent|popup)|gdpr|ssl(?:\s+certificate)?)\b/i,
  },
  {
    key: 'api_integrations',
    label: 'Third-party / CRM / API integration',
    checklistText: 'Connect CRM, webhook, or API integrations',
    cardId: 'features',
    pattern:
      /\b(?:(?:api|crm|webhook|zapier|hubspot|zoho|salesforce|mailchimp|google\s+sheets?)\s+integration|connect(?:s|ing)?\s+(?:to|with)\s+(?:our\s+)?(?:crm|api|erp|webhook)|webhooks?)\b/i,
  },
  {
    key: 'file_upload',
    label: 'File / media upload',
    checklistText: 'Support file / document uploads',
    cardId: 'features',
    pattern: /\b(?:file|image|photo|document|resume|cv)\s+uploads?\b/i,
  },
  {
    key: 'video_media',
    label: 'Video / media embed',
    checklistText: 'Integrate video / media player',
    cardId: 'features',
    pattern: /\b(?:video|audio)\s+(?:embed|player|streaming|gallery)\b/i,
  },
  {
    key: 'role_permissions',
    label: 'User roles & permissions',
    checklistText: 'Implement role-based access & permissions',
    cardId: 'features',
    pattern: /\b(?:role[\s-]?based(?:\s+access)?|rbac|user\s+roles?|permissions?|team\s+access)\b/i,
  },
  {
    key: 'inventory_catalog',
    label: 'Product catalog / inventory management',
    checklistText: 'Build product catalog & inventory tracking',
    cardId: 'features',
    pattern:
      /\b(?:(?:product\s+)?catalog\s+management|inventory(?:\s+(?:tracking|management))?|stock\s+(?:tracking|management))\b/i,
  },
  {
    key: 'order_tracking',
    label: 'Order tracking / history',
    checklistText: 'Add order tracking & history view',
    cardId: 'features',
    pattern: /\b(?:order\s+(?:tracking|history|status)|track\s+(?:orders?|delivery))\b/i,
  },
  {
    key: 'coupons_discounts',
    label: 'Promo codes / discounts',
    checklistText: 'Support promo codes & discount rules',
    cardId: 'features',
    pattern: /\b(?:promo\s+codes?|coupon(?:\s+codes?|s)|discount\s+codes?)\b/i,
  },
  {
    key: 'online_ordering',
    label: 'Order placement / ordering flow',
    checklistText: 'Implement order placement & request flow',
    cardId: 'features',
    pattern: /\bonline\s+ordering\b/i,
  },
  {
    key: 'popups',
    label: 'Popups / overlay modals',
    checklistText: 'Implement popup / modal overlay controls',
    cardId: 'features',
    pattern: /\bpop[\s-]?ups?\b/i,
  },
  {
    key: 'subscription_billing',
    label: 'Subscriptions / recurring billing',
    checklistText: 'Implement subscription & recurring billing flow',
    cardId: 'features',
    pattern:
      /\b(?:subscriptions?|recurring\s+(?:billing|payments?)|monthly\s+plans?|pricing\s+tiers?)\b/i,
  },
  {
    key: 'export_csv_reports',
    label: 'CSV / Excel export & reports',
    checklistText: 'Build CSV / Excel report export',
    cardId: 'features',
    pattern:
      /\b(?:(?:csv|excel)\s+export|export\s+(?:to\s+)?(?:csv|excel|reports?)|(?:sales|analytics)\s+reports?)\b/i,
  },
];

const SINGLE_PAGE_WORDS =
  /\b(home\s*page|home|about\s+us|about|services?|pricing|contact(?:\s+us)?|faq|testimonials?|events?|menu|catalog|products?|team|careers?)\b(?:\s+pages?)?/gi;

const NON_TOPIC_PAGE_MODIFIERS = new Set([
  'this',
  'that',
  'these',
  'those',
  'each',
  'every',
  'other',
  'another',
  'next',
  'previous',
  'last',
  'first',
  'second',
  'third',
  'new',
  'old',
  'web',
  'site',
  'landing',
  'booking',
  'single',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'more',
  'extra',
  'many',
  'few',
  'several',
  'all',
  'any',
  'no',
  'some',
  'such',
  'same',
  'full',
  'whole',
  'entire',
  'blank',
  'white',
  'our',
  'your',
  'their',
  'his',
  'her',
  'its',
  'my',
  'own',
  'separate',
  'dedicated',
  'individual',
  'specific',
  'main',
  'custom',
  'modern',
  'simple',
  'clean',
  'basic',
  'static',
  'dynamic',
  'fast',
  'mobile',
  'responsive',
  'front',
  'back',
  'title',
  'cover',
  'following',
  'a',
  'an',
  'the',
  'like',
  'such',
  'as',
  'for',
  'with',
  'per',
  'on',
  'in',
  'at',
  'to',
  'of',
  'from',
  'by',
  'for',
  'of',
  'with',
  'to',
  'on',
  'in',
  'at',
  'by',
  'from',
  'or',
  'and',
  'blog-free',
  'free',
]);

const TOPIC_PAGE_SUFFIX_PATTERN = /\b([a-z][a-z-]{2,20})\s+(pages?)\b/gi;

/**
 * Extracts page names when context clearly indicates website pages
 * (known page words, capitalized multi-page lists, or `<Topic> page` prev/next context).
 */
export function extractNamedPages(
  segmentText: string,
  inPagesSection = false,
): ExtractedPageMatch[] {
  const hasListPageContext = inPagesSection || /\bpages\b|\bpages?\s*:/i.test(segmentText);
  const results: ExtractedPageMatch[] = [];
  const rawMatches: Array<{ raw: string; word: string; index: number; hasPageSuffix: boolean }> = [];

  for (const m of segmentText.matchAll(SINGLE_PAGE_WORDS)) {
    const matchIndex = m.index ?? 0;
    const raw = trimPunctuation(m[0]);
    const word = m[1].trim();
    const after = segmentText.slice(matchIndex + m[0].length);
    const before = segmentText.slice(Math.max(0, matchIndex - 12), matchIndex);

    if (/^contact$/i.test(word) && /^\s+(?:form|me|us|you)\b/i.test(after)) {
      continue;
    }
    if (/^contact\s+us$/i.test(word) && /^\s+(?:at|on|by)\b/i.test(after)) {
      continue;
    }
    if (/^about$/i.test(word) && /^\s+(?:a|an|our|the|my|your|this|that|it|some|any|\d+)\b/i.test(after)) {
      continue;
    }
    if (/^team$/i.test(word) && /\b(?:our|my|the|small|a)\s+$/i.test(before)) {
      continue;
    }
    if (/^services?$/i.test(word) && /\b(?:our|your|their)\s+$/i.test(before) && !hasListPageContext) {
      continue;
    }

    rawMatches.push({
      raw,
      word,
      index: matchIndex,
      hasPageSuffix: /\bpages?$/i.test(raw) || /^home\s*page$/i.test(word),
    });
  }

  const capitalizedHits = rawMatches.filter((r) => /^[A-Z]/.test(r.word)).length;
  const seenKeys = new Set<string>();

  for (const hit of rawMatches) {
    const isExplicit =
      hit.hasPageSuffix ||
      hasListPageContext ||
      /^faq$/i.test(hit.word) ||
      /^about\s+us$/i.test(hit.word) ||
      (capitalizedHits >= 2 && /^[A-Z]/.test(hit.word));

    if (!isExplicit) {
      continue;
    }

    let cleanName = hit.word.replace(/\s*page$/i, '').trim();
    if (/^home$/i.test(cleanName)) {
      cleanName = 'home';
    }
    const key = `page:${cleanName.toLowerCase()}`;
    seenKeys.add(key);
    const label = /^faq$/i.test(cleanName)
      ? 'FAQ page'
      : `${cleanName[0].toUpperCase()}${cleanName.slice(1).toLowerCase()} page`;
    results.push({
      label,
      quote: hit.raw,
      key,
      index: hit.index,
    });
  }

  for (const tm of segmentText.matchAll(TOPIC_PAGE_SUFFIX_PATTERN)) {
    const topicWord = tm[1].trim();
    const topicLower = topicWord.toLowerCase();
    const beforeTopic = segmentText.slice(Math.max(0, (tm.index ?? 0) - 18), tm.index ?? 0);
    if (
      NON_TOPIC_PAGE_MODIFIERS.has(topicLower) ||
      topicLower.endsWith('-free') ||
      topicLower.endsWith('less') ||
      /^(?:non|no|un)-/i.test(topicLower) ||
      (topicLower === 'results' && /\b(?:search|test|a\/b|lab|blood)\s*$/i.test(beforeTopic))
    ) {
      continue;
    }
    const key = `page:${topicLower}`;
    if (seenKeys.has(key)) {
      continue;
    }
    seenKeys.add(key);
    results.push({
      label: `${topicWord[0].toUpperCase()}${topicLower.slice(1)} page`,
      quote: trimPunctuation(tm[0]),
      key,
      index: tm.index ?? 0,
    });
  }

  const INFO_SECTION_PATTERNS: ReadonlyArray<{
    key: string;
    label: string;
    pattern: RegExp;
  }> = [
    {
      key: 'page:results',
      label: 'Student / exam results section',
      pattern:
        /\b(?:our|student|exam|board|academic|topper)\s+results?\b|\bresults?(?=\s*,\s*faculty\b)/gi,
    },
    {
      key: 'page:faculty',
      label: 'Faculty / teachers info section',
      pattern:
        /\bfaculty(?:\s+(?:info|profiles?|members?|details|list))?\b|\b(?:teachers?|doctors?|instructors?)\s+(?:info|profiles?)\b/gi,
    },
    {
      key: 'page:timings',
      label: 'Batch / class / clinic timings section',
      pattern:
        /\b(?:batch|class(?:es)?|clinic|opd)\s+timings?\b|\b(?:clinic|opd|visiting)\s+hours\b/gi,
    },
    {
      key: 'page:location',
      label: 'Location / address details section',
      pattern:
        /\b(?:campus|center|centre|clinic|office|coaching|tuition|branch)\s+location\b|(?<=\b(?:batch\s+timings?|timings|faculty|results|hours)\s+(?:and|&)\s+)\blocation\b/gi,
    },
  ];

  for (const sec of INFO_SECTION_PATTERNS) {
    if (seenKeys.has(sec.key)) {
      continue;
    }
    const sm = sec.pattern.exec(segmentText);
    sec.pattern.lastIndex = 0;
    if (sm) {
      seenKeys.add(sec.key);
      results.push({
        label: sec.label,
        quote: trimPunctuation(sm[0]),
        key: sec.key,
        index: sm.index,
      });
    }
  }

  return results.sort((a, b) => a.index - b.index);
}

export const PAGE_COUNT_PATTERN =
  /\b((?:\d+(?:\s*(?:-|to|or)\s*\d+)?)|one|two|three|four|five|six|seven|eight|nine|ten|single)(?:\s*-\s*|\s+)pages?\b|\b((?:\d+(?:\s*(?:-|to|or)\s*\d+)?))\s*-?\s*page\s+(?:site|website|app)\b|\b(?:single|one)[\s-]page\b/i;

export const VAGUE_TERMS: VagueTermDef[] = [
  {
    term: 'modern',
    pattern: /\bmodern\b/i,
    cardId: 'goal',
    questionPrompt: 'What does "modern" look like to you — can you share 1–2 example websites you like?',
  },
  {
    term: 'simple',
    pattern: /\bsimple\b/i,
    cardId: 'goal',
    questionPrompt: 'What does "simple" mean for this project (layout/visual style, fewer features, or a smaller scope)?',
  },
  {
    term: 'clean',
    pattern: /\bclean\b/i,
    cardId: 'goal',
    questionPrompt: 'Do you have brand colors, fonts, or reference sites for the "clean" style?',
  },
  {
    term: 'sleek',
    pattern: /\bsleek\b/i,
    cardId: 'goal',
    questionPrompt: 'Can you share 1–2 reference sites that match the "sleek" style you want?',
  },
  {
    term: 'quickly',
    pattern: /\bquickly\b/i,
    cardId: 'deadline',
    questionPrompt: 'What exact calendar date do you mean by "quickly"?',
  },
  {
    term: 'ASAP',
    pattern: /\basap\b/i,
    cardId: 'deadline',
    questionPrompt: 'What is your hard launch date instead of "ASAP"?',
  },
  {
    term: 'soon',
    pattern: /\bsoon\b/i,
    cardId: 'deadline',
    questionPrompt: 'Which specific calendar date are you targeting for "soon"?',
  },
  {
    term: 'urgent',
    pattern: /\burgent(?:ly)?\b/i,
    cardId: 'deadline',
    questionPrompt: 'What exact date is required for this urgent timeline?',
  },
  {
    term: 'fast',
    pattern: /\bfast\b/i,
    cardId: 'deadline',
    questionPrompt: 'Does "fast" refer to delivery date, page load speed, or both?',
  },
  {
    term: 'basic',
    pattern: /\bbasic\b/i,
    cardId: 'features',
    questionPrompt: 'Which exact features must be included vs. left out of a "basic" version?',
  },
  {
    term: 'user-friendly',
    pattern: /\buser[\s-]?friendly\b/i,
    cardId: 'features',
    questionPrompt: 'Which specific user actions need to be easiest on the site?',
  },
  {
    term: 'intuitive',
    pattern: /\bintuitive\b/i,
    cardId: 'features',
    questionPrompt: 'Are there specific flows you want simplified so users don’t get stuck?',
  },
  {
    term: 'professional',
    pattern: /\bprofessional\b/i,
    cardId: 'goal',
    questionPrompt: 'Do you have existing brand guidelines or reference websites for a "professional" look?',
  },
  {
    term: 'flexible',
    pattern: /\bflexible\b/i,
    cardId: 'deadline',
    questionPrompt: 'What is the earliest and latest acceptable launch date for your "flexible" schedule?',
  },
  {
    term: 'scalable',
    pattern: /\bscalable\b/i,
    cardId: 'features',
    questionPrompt: 'What expected traffic, user count, or future pages should "scalable" cover?',
  },
  {
    term: 'minimal',
    pattern: /\bminimal(?:ist)?\b/i,
    cardId: 'goal',
    questionPrompt: 'Can you share 1–2 reference websites showing the minimal aesthetic you expect?',
  },
  {
    term: 'premium',
    pattern: /\b(?:premium|luxury)\b/i,
    cardId: 'goal',
    questionPrompt: 'What design cues or reference websites represent that premium look to you?',
  },
  {
    term: 'fancy',
    pattern: /\bfancy\b/i,
    cardId: 'goal',
    questionPrompt: 'What specific visual or interactive elements count as "fancy" here?',
  },
  {
    term: 'attractive',
    pattern: /\b(?:attractive|eye[\s-]?catching)\b/i,
    cardId: 'goal',
    questionPrompt: 'Can you share 1–2 visual references showing the style you consider attractive?',
  },
  {
    term: 'seamless',
    pattern: /\b(?:seamless|smooth)\b/i,
    cardId: 'features',
    questionPrompt: 'Which specific user workflow or transition must feel smooth?',
  },
  {
    term: 'lightweight',
    pattern: /\blightweight\b/i,
    cardId: 'features',
    questionPrompt: 'Does "lightweight" mean fewer features, smaller app size, or faster page load speed?',
  },
  {
    term: 'robust',
    pattern: /\brobust\b/i,
    cardId: 'features',
    questionPrompt: 'Which specific concurrency, uptime, or failure cases should "robust" cover?',
  },
];

export const EXPLICIT_DATE_PATTERN = new RegExp(
  `\\b(?:${MONTH_PATTERN}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|\\d{1,2}(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MONTH_PATTERN}(?:,?\\s+\\d{4})?|\\d{4}-\\d{2}-\\d{2})\\b|(?<![\\d/])\\b\\d{1,2}/\\d{1,2}/(?:(?:19|20)\\d{2}|\\d{2})\\b(?![\\d/])`,
  'i',
);

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const MONTH_INDEX_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const ISO_DATE_EXACT = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLASH_DATE_EXACT = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;
const MONTH_FIRST_EXACT = new RegExp(
  `^(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?$`,
  'i',
);
const DAY_FIRST_EXACT = new RegExp(
  `^(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+(${MONTH_PATTERN})(?:,?\\s+(\\d{4}))?$`,
  'i',
);

export interface ExplicitDateInspection {
  isValid: boolean;
  isAmbiguousOrder: boolean;
  isPast: boolean;
  reason?: string;
  canonicalDate?: string;
}

function toCanonicalIsoDate(year: number | undefined, month: number, day: number): string {
  return `${String(year ?? 0).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDays = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= maxDays;
}

function isStrictlyPastDate(
  year: number,
  month: number,
  day: number,
  today: { year: number; month: number; day: number },
): boolean {
  if (year !== today.year) {
    return year < today.year;
  }
  if (month !== today.month) {
    return month < today.month;
  }
  return day < today.day;
}

function resolveTwoDigitYear(yy: number, currentYear: number): number {
  const pivot = (currentYear % 100) + 20;
  return yy <= pivot ? 2000 + yy : 1900 + yy;
}

function formatDmyDate(year: number, month: number, day: number): string {
  return `${day} ${SHORT_MONTH_NAMES[month - 1]} ${year}`;
}

function formatMdyDate(year: number, month: number, day: number): string {
  return `${SHORT_MONTH_NAMES[month - 1]} ${day}, ${year}`;
}

/**
 * Validates calendar legality, DD/MM vs MM/DD ambiguity, and whether an explicit
 * year resolves to a date strictly in the past relative to `referenceDate`.
 */
export function inspectExplicitDate(
  dateText: string,
  referenceDate: Date = new Date(),
): ExplicitDateInspection {
  const trimmed = dateText.trim();
  const today = {
    year: referenceDate.getFullYear(),
    month: referenceDate.getMonth() + 1,
    day: referenceDate.getDate(),
  };

  const isoMatch = ISO_DATE_EXACT.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return {
        isValid: false,
        isAmbiguousOrder: false,
        isPast: false,
        reason: 'not a valid calendar date',
      };
    }
    const canonicalDate = toCanonicalIsoDate(year, month, day);
    if (isStrictlyPastDate(year, month, day, today)) {
      return {
        isValid: true,
        isAmbiguousOrder: false,
        isPast: true,
        reason: `${formatMdyDate(year, month, day)} is in the past`,
        canonicalDate,
      };
    }
    return { isValid: true, isAmbiguousOrder: false, isPast: false, canonicalDate };
  }

  const slashMatch = SLASH_DATE_EXACT.exec(trimmed);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const year =
      slashMatch[3].length === 4
        ? Number(slashMatch[3])
        : resolveTwoDigitYear(Number(slashMatch[3]), today.year);

    const dmyValid = isValidCalendarDate(year, b, a);
    const mdyValid = isValidCalendarDate(year, a, b);

    if (!dmyValid && !mdyValid) {
      return {
        isValid: false,
        isAmbiguousOrder: false,
        isPast: false,
        reason: 'not a valid calendar date',
      };
    }

    if (dmyValid && mdyValid && a !== b) {
      const dmyLabel = formatDmyDate(year, b, a);
      const mdyLabel = formatMdyDate(year, a, b);
      const isPast =
        isStrictlyPastDate(year, b, a, today) &&
        isStrictlyPastDate(year, a, b, today);
      return {
        isValid: true,
        isAmbiguousOrder: true,
        isPast,
        reason: isPast
          ? `in the past: ${dmyLabel} or ${mdyLabel}, and DD/MM vs MM/DD format is ambiguous`
          : `DD/MM vs MM/DD format is ambiguous: ${dmyLabel} vs ${mdyLabel}`,
      };
    }

    const [month, day] = dmyValid ? [b, a] : [a, b];
    const isPast = isStrictlyPastDate(year, month, day, today);
    const canonicalDate = toCanonicalIsoDate(year, month, day);
    return {
      isValid: true,
      isAmbiguousOrder: false,
      isPast,
      reason: isPast ? `${formatMdyDate(year, month, day)} is in the past` : undefined,
      canonicalDate,
    };
  }

  const monthFirstMatch = MONTH_FIRST_EXACT.exec(trimmed);
  const dayFirstMatch = monthFirstMatch ? null : DAY_FIRST_EXACT.exec(trimmed);
  if (monthFirstMatch || dayFirstMatch) {
    const rawMonth = monthFirstMatch ? monthFirstMatch[1] : dayFirstMatch![2];
    const rawDay = monthFirstMatch ? monthFirstMatch[2] : dayFirstMatch![1];
    const rawYear = monthFirstMatch ? monthFirstMatch[3] : dayFirstMatch![3];
    const month = MONTH_INDEX_MAP[rawMonth.slice(0, 3).toLowerCase()];
    const day = Number(rawDay);
    const explicitYear = rawYear ? Number(rawYear) : undefined;

    if (!month || !isValidCalendarDate(explicitYear ?? 2024, month, day)) {
      return {
        isValid: false,
        isAmbiguousOrder: false,
        isPast: false,
        reason: 'not a valid calendar date',
      };
    }

    const canonicalDate = toCanonicalIsoDate(explicitYear, month, day);
    if (
      explicitYear !== undefined &&
      isStrictlyPastDate(explicitYear, month, day, today)
    ) {
      return {
        isValid: true,
        isAmbiguousOrder: false,
        isPast: true,
        reason: `${formatMdyDate(explicitYear, month, day)} is in the past`,
        canonicalDate,
      };
    }

    return { isValid: true, isAmbiguousOrder: false, isPast: false, canonicalDate };
  }

  return { isValid: true, isAmbiguousOrder: false, isPast: false };
}

export const RELATIVE_DEADLINE_PATTERN = new RegExp(
  `\\b(?:(?:no\\s+later\\s+than|not\\s+later\\s+than|by|before|on)\\s+(?:(?:this|next)\\s+)?(?:${WEEKDAY_PATTERN}|(?:the\\s+)?(?:[12]?\\d|3[01])(?:st|nd|rd|th))|(?:this|next)\\s+${WEEKDAY_PATTERN}|(?:no\\s+later\\s+than|within|in\\s+under|inside|in|under|over\\s+(?:the\\s+)?next|(?:timeline|deadline|turnaround|launch)\\s+(?:of|is|within|in))\\s+(?:(?:like|about|around|approx(?:imately)?|roughly)\\s+)?(?:\\*\\*|__|\\*)?\\d+(?:\\s+(?:working|business|calendar))?\\s+(?:days?|weeks?|months?)(?:\\*\\*|__|\\*)?|\\d+-(?:day|week|month)\\s+(?:timeline|deadline|turnaround|window)|end\\s+of\\s+(?:(?:this|next|the)\\s+)?(?:week|month|quarter)|(?:next|this)\\s+(?:week|month|quarter)|(?:early|mid|late)\\s+(?:spring|summer|fall|autumn|winter|next\\s+(?:year|month|quarter))|Q[1-4]\\s+(?:20\\d{2}|next\\s+year)|tomorrow)\\b`,
  'i',
);

export const WEEKDAY_ONLY_PATTERN = new RegExp(`\\b${WEEKDAY_PATTERN}\\b`, 'i');

const CONTENT_OBJECT_PATTERN =
  '(?:copy(?:writing)?|text|content|wording|descriptions?|photos?|photographs?|images?|pictures?|logos?|assets?|branding(?:\\s+materials?)?|materials?|media|files?|brand\\s+(?:colou?rs?|story|info(?:rmation)?))';

const CLIENT_PROVIDE_VERB =
  '(?:be\\s+responsible\\s+for\\s+(?:providing|sending|supplying|sharing|writing|uploading|preparing)|responsible\\s+for\\s+(?:providing|sending|supplying|sharing|writing|uploading|preparing)|(?:providing|sending|supplying|sharing|writing|giving|uploading|preparing)|(?:provide|send|supply|share|write|give|upload|prepare|handle))';

export const CLIENT_CONTENT_OWNER_PATTERN = new RegExp(
  `\\b(?:(?:we|i)(?:'ll|'m|'re|\\s+(?:will|can|am|are))?\\s+${CLIENT_PROVIDE_VERB}(?=\\s*:|\\s+(?:(?:all|the|our|some|my|existing|required)\\s+)*(?:[a-z]+\\s+){0,3}${CONTENT_OBJECT_PATTERN}\\b)|${CONTENT_OBJECT_PATTERN}\\b[^.!?;\\n]{0,60}?\\b(?:will\\s+be|are)\\s+(?:provided|sent|supplied|uploaded|shared)\\s+by\\s+(?:us|me|the\\s+client)|client\\s+(?:provides?|sends?|supplies|writes?|uploads?|is\\s+responsible\\s+for\\s+(?:providing|content|assets))|we\\s+(?:already\\s+)?have\\s+(?:the\\s+)?(?:[a-z]+\\s+){0,2}${CONTENT_OBJECT_PATTERN}|all\\s+(?:[a-z]+\\s+){0,2}${CONTENT_OBJECT_PATTERN}\\s+(?:are\\s+)?ready)\\b`,
  'i',
);

export const BUILDER_CONTENT_OWNER_PATTERN = new RegExp(
  `\\b(?:(?:you(?:'ll|\\s+will)?|(?:your|the)\\s+team(?:\\s+will)?)\\s+(?:write|create|provide|source|handle)\\s+(?:(?:all|the|our)\\s+)?${CONTENT_OBJECT_PATTERN}|(?:need|want|expect)\\s+(?:you|your\\s+team)\\s+to\\s+(?:write|create|source|provide|handle)\\s+(?:(?:all|the|our)\\s+)?${CONTENT_OBJECT_PATTERN}|write\\s+(?:the\\s+)?(?:copy|text|content)\\s+for\\s+us|use\\s+stock\\s+photos|copywriting\\s+included)\\b`,
  'i',
);

export const UNCLEAR_ASSET_PATTERN =
  /\b(?:branding|brand\s+assets?|photos?|images?|copy|text|content)\b/i;

export const PASSIVE_MISSING_OWNER_PATTERN =
  /\b(?:photos?|images?|assets?|text|copy|content|logo|branding)\s+(?:will\s+be|need\s+to\s+be|needs\s+to\s+be|are\s+to\s+be|should\s+be)\s+(?:uploaded|added|provided|sent|written|updated|created|shared)\b|\b(?:photos?|images?|assets?|text|copy|content|logo|branding)\s+(?:is|are)\s+not\s+ready\b/i;

export const DONE_CRITERIA_PATTERN =
  /\b(?:live\s+on\s+(?:(?:our|your|the|client'?s?)\s+)?(?:domain|server|host|hosting|vercel|netlify|github|aws)|go[\s-]?live\s+on|deployed(?:\s+(?:to|on))?|launch(?:ed)?\s+on\s+(?:(?:our|your|the|client'?s?)\s+)?(?:domain|server|host|hosting|vercel|netlify|aws)|staging\s+(?:link|site|url)|play\s+store|app\s+store|hand(?:off|over)|source\s+code|zip\s+file|figma\s+file|revision\s+rounds?|revisions?\s+included|acceptance\s+(?:criteria|testing)|final\s+sign[\s-]?off|definition\s+of\s+done|vercel|netlify|github\s+(?:pages|repo)|our\s+domain)\b/i;

export const BUDGET_PATTERN =
  /\bbudget(?:\s+(?:is|around|of))?(?:\s+(?:max|under))?\s+(?:\$|₹|€|£|rs\.?\s+|inr\s+|usd\s+)?(?<![\d,])\d+(?:,\d+)*(?:\.\d+)?(?:\s*-\s*\d+(?:,\d+)*(?:\.\d+)?)?(?:\s*[kKmM])?(?:\s*(?:usd|inr|eur|gbp|rs\.?|rupees|dollars)\b)?|(?:\$|₹|€|£)\s*(?<![\d,])\d+(?:,\d+)*(?:\.\d+)?(?:\s*-\s*\d+(?:,\d+)*(?:\.\d+)?)?(?:\s*[kKmM])?|(?<![\d,])\b\d+(?:,\d+)*(?:\.\d+)?\s*(?:usd|inr|eur|gbp|rs|rupees|dollars)\b|\b(?:max(?:imum)?|around|approx(?:imately)?|under|upto|up\s+to)\s+(?:\$|₹|€|£)?(?<![\d,])\d+(?:,\d+)*(?:\.\d+)?(?:\s*-\s*\d+(?:,\d+)*(?:\.\d+)?)?\s*[kKmM](?:\s+(?:around|approx(?:imately)?))?\b|(?:\$|₹|€|£)?(?<![\d,])\d+(?:,\d+)*(?:\.\d+)?\s*-\s*\d+(?:,\d+)*(?:\.\d+)?\s*[kKmM](?:\s+(?:around|approx(?:imately)?|max))?\b/i;

const SPOKEN_UNITS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const SPOKEN_TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SPOKEN_WORD_LIST =
  '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakh|lakhs|lac|lacs)';
const SPOKEN_BUDGET_RE = new RegExp(
  `\\b(${SPOKEN_WORD_LIST}(?:[\\s-]+${SPOKEN_WORD_LIST}){0,5})\\s+(dollars?|usd|rupees?|inr|euros?|eur|pounds?|gbp)\\b`,
  'i',
);

export function extractSpokenBudget(
  text: string,
): { quote: string; amount: number; currency: string; ambiguous: boolean } | null {
  const m = SPOKEN_BUDGET_RE.exec(text);
  if (!m) {
    return null;
  }
  const numPhrase = m[1].toLowerCase().trim();
  const tokens = numPhrase.split(/[\s-]+/).filter(Boolean);
  let total = 0;
  let current = 0;
  for (const tok of tokens) {
    if (tok in SPOKEN_UNITS) {
      current += SPOKEN_UNITS[tok];
    } else if (tok in SPOKEN_TENS) {
      current += SPOKEN_TENS[tok];
    } else if (tok === 'hundred') {
      current = (current || 1) * 100;
    } else if (tok === 'thousand') {
      total += (current || 1) * 1000;
      current = 0;
    } else if (tok === 'lakh' || tok === 'lakhs' || tok === 'lac' || tok === 'lacs') {
      total += (current || 1) * 100_000;
      current = 0;
    }
  }
  total += current;
  if (total <= 0) {
    return null;
  }
  const leftWindow = text.slice(Math.max(0, m.index - 24), m.index);
  const ambiguous = /\b(?:around|roughly|approx(?:imately)?|maybe|few|several|between|or)\b/i.test(
    leftWindow,
  );
  return {
    quote: m[0],
    amount: total,
    currency: m[2].toUpperCase(),
    ambiguous,
  };
}
