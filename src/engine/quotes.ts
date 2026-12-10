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

/**
 * Normalizes quotes, dashes, and collapsed whitespace (preserving newlines so
 * line/bullet splitting still works) while retaining exact character offsets
 * back to the original unedited string.
 */
export function normalizeWithMap(raw: string, preserveNewlines = false): NormalizedResult {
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

    if (preserveNewlines ? /[ \t\u00A0]/.test(ch) : /\s/.test(ch)) {
      const wsStart = i;
      const wsPattern = preserveNewlines ? /[ \t\u00A0]/ : /\s/;
      while (i < raw.length && wsPattern.test(raw[i])) {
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
    chars.push(mapped);
    startMap.push(i);
    endMap.push(i + 1);
    i += 1;
  }

  return {
    normalized: chars.join(''),
    startMap,
    endMap,
  };
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[a-z0-9]/i.test(ch);
}

/**
 * Pre-indexes and caches normalized text offsets for O(1) span mapping and
 * fast repeated quote searches even on large inputs (5,000+ words).
 */
export function createSourceIndex(
  rawText: string,
  sourceMessageId: string,
): SourceIndex {
  const lineNorm = normalizeWithMap(rawText, true);
  const flatNorm = normalizeWithMap(rawText, false);
  const haystack = flatNorm.normalized.toLowerCase();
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

    const needle = normalizeWithMap(trimmed, false).normalized.toLowerCase();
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
          start: flatNorm.startMap[idx],
          end: flatNorm.endMap[idx + needle.length - 1],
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
    const insideSeg = allSpans.filter(
      (s) => s.start >= segmentRawSpan.start && s.end <= segmentRawSpan.end,
    );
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
      const insideContext = allSpans.filter(
        (s) => s.start >= ctx.start && s.end <= ctx.end,
      );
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
