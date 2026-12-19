import { isHinglishClause } from '../hinglish.ts';

export interface TextSegment {
  text: string;
  start: number;
  end: number;
  isBullet: boolean;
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
          pushWithNegatedDashSplit(segments, body, bodyBaseStart, segStart, endIdx + 1, isBullet);
          segStart = endIdx + 1;
          i = endIdx;
          continue;
        }
      }

      if (segStart < body.length) {
        pushWithNegatedDashSplit(segments, body, bodyBaseStart, segStart, body.length, isBullet);
      }
    }

    if (nlIdx === -1) {
      break;
    }
    lineStart = nlIdx + 1;
  }

  return segments;
}

function pushWithNegatedDashSplit(
  out: TextSegment[],
  source: string,
  baseOffset: number,
  from: number,
  to: number,
  isBullet: boolean,
): void {
  const piece = source.slice(from, to);
  const dashMatch =
    /\s*[—–]\s*|\s+-\s+|(?<=[a-z]{3})-(?=(?:people|users|customers|clients|we|they|our|because|since)\b)/i.exec(
      piece,
    );
  if (dashMatch && dashMatch.index !== undefined) {
    const leftPart = piece.slice(0, dashMatch.index).trim();
    const rightPart = piece.slice(dashMatch.index + dashMatch[0].length).trim();
    if (
      rightPart.length > 0 &&
      /^(?:no|not|without|skip|exclude|avoid)\b/i.test(leftPart) &&
      leftPart.split(/\s+/).length <= 12 &&
      !/\b(?:is|are|was|were|will|would|should|could|can|do|does|did|have|has|had|want|need)\b/i.test(
        leftPart,
      )
    ) {
      pushTrimmedSegment(out, source, baseOffset, from, from + dashMatch.index, isBullet);
      pushTrimmedSegment(
        out,
        source,
        baseOffset,
        from + dashMatch.index + dashMatch[0].length,
        to,
        isBullet,
      );
      return;
    }
  }
  pushTrimmedSegment(out, source, baseOffset, from, to, isBullet);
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
export function extractLocalClause(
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
    if (m[0] === ',') {
      const before = segmentText.slice(Math.max(0, m.index - 24), m.index);
      const after = segmentText.slice(m.index + 1, m.index + 8);
      if (/\d$/.test(before) && /^\d{3}(?!\d)/.test(after)) {
        continue;
      }
      if (
        /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?$/i.test(before) &&
        /^\s*\d{4}\b/.test(after)
      ) {
        continue;
      }
    }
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

export const CLAUSE_VERB_RE =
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

export function extractNarrowAndClause(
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

