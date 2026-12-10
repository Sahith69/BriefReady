import type { QuoteSpan } from './types.ts';

interface NormalizedResult {
  normalized: string;
  /** Maps each character index in `normalized` back to its start index in `raw`. */
  startMap: number[];
  /** Maps each character index in `normalized` back to its exclusive end index in `raw`. */
  endMap: number[];
}

export interface SourceIndex {
  rawText: string;
  sourceMessageId: string;
  normalized: string;
  mapNormRangeToRaw: (normStart: number, normEnd: number) => QuoteSpan;
  findAll: (quote: string) => QuoteSpan[];
}

const CHAR_REPLACEMENTS: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u00A0': ' ',
};

function isHorizontalWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\u00A0';
}

function isAnyWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\u00A0' || ch === '\v' || ch === '\f';
}

/**
 * Normalizes quotes, dashes, and collapsed whitespace (optionally preserving
 * newlines or lowercasing per-character) while maintaining a strict 1-to-1
 * mapping back to exact character offsets in `raw`.
 */
export function normalizeWithMap(
  raw: string,
  preserveNewlines = false,
  lowercase = false,
): NormalizedResult {
  const chars: string[] = [];
  const startMap: number[] = [];
  const endMap: number[] = [];

  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (preserveNewlines && (ch === '\n' || ch === '\r')) {
      const nlStart = i;
      if (ch === '\r' && raw[i + 1] === '\n') {
        i += 2;
      } else {
        i += 1;
      }
      chars.push('\n');
      startMap.push(nlStart);
      endMap.push(i);
      continue;
    }

    const isWs = preserveNewlines ? isHorizontalWhitespace(ch) : isAnyWhitespace(ch);
    if (isWs) {
      const wsStart = i;
      while (
        i < raw.length &&
        (preserveNewlines ? isHorizontalWhitespace(raw[i]) : isAnyWhitespace(raw[i]))
      ) {
        i += 1;
      }
      if (chars.length > 0 && i < raw.length) {
        chars.push(' ');
        startMap.push(wsStart);
        endMap.push(i);
      }
      continue;
    }

    const mapped = CHAR_REPLACEMENTS[ch] ?? ch;
    const emitted = lowercase ? mapped.toLowerCase() : mapped;
    // Push per lowercased code unit so haystack.length === startMap.length holds
    // even for characters whose lowercase expands (e.g. U+0130 "İ" -> "i\u0307").
    for (let u = 0; u < emitted.length; u += 1) {
      chars.push(emitted[u]);
      startMap.push(i);
      endMap.push(i + 1);
    }
    i += 1;
  }

  return {
    normalized: chars.join(''),
    startMap,
    endMap,
  };
}

const WORD_CHAR_RE = /[\p{L}\p{M}\p{N}_]/u;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR_RE.test(ch);
}

/**
 * Pre-indexes and caches normalized text offsets for O(1) span mapping and
 * fast repeated quote searches even on large inputs (5,000+ words).
 */
export function createSourceIndex(
  rawText: string,
  sourceMessageId: string,
): SourceIndex {
  const lineNorm = normalizeWithMap(rawText, true, false);
  const flatLower = normalizeWithMap(rawText, false, true);
  const haystack = flatLower.normalized;
  const cache = new Map<string, QuoteSpan[]>();

  const mapNormRangeToRaw = (normStart: number, normEnd: number): QuoteSpan => {
    if (lineNorm.normalized.length === 0 || normEnd <= normStart) {
      return { start: 0, end: 0, sourceMessageId };
    }
    const clampedStart = Math.max(0, Math.min(normStart, lineNorm.startMap.length - 1));
    const clampedEndIdx = Math.max(
      clampedStart,
      Math.min(normEnd - 1, lineNorm.endMap.length - 1),
    );
    return {
      start: lineNorm.startMap[clampedStart],
      end: lineNorm.endMap[clampedEndIdx],
      sourceMessageId,
    };
  };

  const findAll = (quote: string): QuoteSpan[] => {
    const trimmed = quote.trim();
    if (!trimmed || !rawText) {
      return [];
    }

    const needle = normalizeWithMap(trimmed, false, true).normalized;
    if (!needle) {
      return [];
    }

    const cached = cache.get(needle);
    if (cached) {
      return cached;
    }

    const spans: QuoteSpan[] = [];
    const checkLeftBoundary = isWordChar(needle[0]);
    const checkRightBoundary = isWordChar(needle[needle.length - 1]);

    let searchFrom = 0;
    while (searchFrom <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, searchFrom);
      if (idx === -1) {
        break;
      }

      const beforeOk = !checkLeftBoundary || !isWordChar(haystack[idx - 1]);
      const afterOk = !checkRightBoundary || !isWordChar(haystack[idx + needle.length]);

      if (beforeOk && afterOk) {
        spans.push({
          start: flatLower.startMap[idx],
          end: flatLower.endMap[idx + needle.length - 1],
          sourceMessageId,
        });
      }

      searchFrom = idx + 1;
    }

    cache.set(needle, spans);
    return spans;
  };

  return {
    rawText,
    sourceMessageId,
    normalized: lineNorm.normalized,
    mapNormRangeToRaw,
    findAll,
  };
}

/**
 * Finds all verbatim occurrences of `quote` inside `sourceText`, returning
 * exact `[start, end]` character offsets against `sourceText`.
 */
export function findAllQuoteSpans(
  sourceText: string,
  quote: string,
  sourceMessageId: string,
): QuoteSpan[] {
  return createSourceIndex(sourceText, sourceMessageId).findAll(quote);
}

/**
 * Returns spans inside `segmentRawSpan` in O(log S + k) using binary search
 * on ascending-sorted spans.
 */
function findSpansInRange(
  sortedSpans: QuoteSpan[],
  rangeStart: number,
  rangeEnd: number,
): QuoteSpan[] {
  let lo = 0;
  let hi = sortedSpans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedSpans[mid].start < rangeStart) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const inside: QuoteSpan[] = [];
  for (let i = lo; i < sortedSpans.length && sortedSpans[i].start < rangeEnd; i += 1) {
    if (sortedSpans[i].end <= rangeEnd) {
      inside.push(sortedSpans[i]);
    }
  }
  return inside;
}

export interface QuoteResolution {
  matched: boolean;
  span?: QuoteSpan;
  ambiguousMatches?: QuoteSpan[];
}

/**
 * Resolves a quote string against `sourceText` or an existing `SourceIndex`.
 * When `quote` occurs multiple times and neither `segmentRawSpan` nor
 * `contextHint` isolates one occurrence, returns `ambiguousMatches` so the
 * item stays Unclear until the user picks one.
 */
export function resolveQuoteSpan(
  sourceOrIndex: string | SourceIndex,
  quote: string,
  sourceMessageId: string,
  contextHint?: string,
  segmentRawSpan?: { start: number; end: number },
): QuoteResolution {
  const index =
    typeof sourceOrIndex === 'string'
      ? createSourceIndex(sourceOrIndex, sourceMessageId)
      : sourceOrIndex;

  const allSpans = index.findAll(quote);
  if (allSpans.length === 0) {
    return { matched: false };
  }

  if (allSpans.length === 1) {
    return { matched: true, span: allSpans[0] };
  }

  if (segmentRawSpan) {
    const insideSeg = findSpansInRange(allSpans, segmentRawSpan.start, segmentRawSpan.end);
    if (insideSeg.length === 1) {
      return { matched: true, span: insideSeg[0] };
    }
    if (insideSeg.length > 1) {
      return { matched: true, ambiguousMatches: insideSeg };
    }
  }

  if (contextHint) {
    const contextSpans = index.findAll(contextHint);
    if (contextSpans.length === 1) {
      const ctx = contextSpans[0];
      const insideContext = findSpansInRange(allSpans, ctx.start, ctx.end);
      if (insideContext.length === 1) {
        return { matched: true, span: insideContext[0] };
      }
    }
  }

  return {
    matched: true,
    ambiguousMatches: allSpans,
  };
}
