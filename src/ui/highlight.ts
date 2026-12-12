import type { BriefItem } from '../engine/index.ts';
import type { HighlightSlice } from './types.ts';

function variantForItem(
  item: BriefItem,
): Exclude<HighlightSlice['variant'], 'plain'> {
  if (item.status === 'Unclear') {
    return 'unclear';
  }
  if (item.scopeTag === 'Excluded') {
    return 'excluded';
  }
  if (item.scopeTag === 'Deferred') {
    return 'deferred';
  }
  return 'confirmed';
}

const VARIANT_PRIORITY: Record<Exclude<HighlightSlice['variant'], 'plain'>, number> = {
  excluded: 4,
  unclear: 3,
  deferred: 2,
  confirmed: 1,
};

interface RawRange {
  start: number;
  end: number;
  variant: Exclude<HighlightSlice['variant'], 'plain'>;
  label: string;
}

function subtractOccupiedIntervals(
  cand: RawRange,
  occupied: RawRange[],
): RawRange[] {
  let fragments: Array<{ start: number; end: number }> = [
    { start: cand.start, end: cand.end },
  ];

  for (const occ of occupied) {
    if (occ.end <= cand.start || occ.start >= cand.end) {
      continue;
    }
    const nextFragments: Array<{ start: number; end: number }> = [];
    for (const frag of fragments) {
      if (occ.end <= frag.start || occ.start >= frag.end) {
        nextFragments.push(frag);
        continue;
      }
      if (frag.start < occ.start) {
        nextFragments.push({ start: frag.start, end: occ.start });
      }
      if (occ.end < frag.end) {
        nextFragments.push({ start: occ.end, end: frag.end });
      }
    }
    fragments = nextFragments;
    if (fragments.length === 0) {
      break;
    }
  }

  return fragments
    .filter((f) => f.end > f.start)
    .map((f) => ({
      start: f.start,
      end: f.end,
      variant: cand.variant,
      label: cand.label,
    }));
}

/**
 * Splits `sourceText` into safe non-overlapping slices matching verified
 * quote spans and ambiguous phrase occurrences, preserving nested/sibling spans
 * by splitting lower-priority ranges around higher-priority spans.
 */
export function buildHighlightSlices(
  sourceText: string,
  items: BriefItem[],
  messageId: string,
): HighlightSlice[] {
  if (!sourceText) {
    return [];
  }

  const rawRanges: RawRange[] = [];

  for (const item of items) {
    if (item.sourceMessageId !== messageId) {
      continue;
    }
    if (item.span) {
      rawRanges.push({
        start: Math.max(0, Math.min(item.span.start, sourceText.length)),
        end: Math.max(0, Math.min(item.span.end, sourceText.length)),
        variant: variantForItem(item),
        label: item.reason ? `${item.text} — ${item.reason}` : item.text,
      });
    } else if (item.ambiguousMatches?.length) {
      for (const amb of item.ambiguousMatches) {
        rawRanges.push({
          start: Math.max(0, Math.min(amb.start, sourceText.length)),
          end: Math.max(0, Math.min(amb.end, sourceText.length)),
          variant: 'unclear',
          label: `Ambiguous match: ${item.text}`,
        });
      }
    }
  }

  const valid = rawRanges.filter((r) => r.end > r.start);
  if (valid.length === 0) {
    return [{ start: 0, end: sourceText.length, text: sourceText, variant: 'plain' }];
  }

  // Place highest-priority and tighter phrase spans first, then split outer spans around them.
  valid.sort((a, b) => {
    const prioDiff = VARIANT_PRIORITY[b.variant] - VARIANT_PRIORITY[a.variant];
    if (prioDiff !== 0) {
      return prioDiff;
    }
    const lenDiff = a.end - a.start - (b.end - b.start);
    if (lenDiff !== 0) {
      return lenDiff;
    }
    return a.start - b.start;
  });

  const accepted: RawRange[] = [];
  for (const cand of valid) {
    const pieces = subtractOccupiedIntervals(cand, accepted);
    for (const piece of pieces) {
      if (sourceText.slice(piece.start, piece.end).trim().length > 0) {
        accepted.push(piece);
      }
    }
  }

  accepted.sort((a, b) => a.start - b.start);

  const slices: HighlightSlice[] = [];
  let cursor = 0;
  for (const span of accepted) {
    if (span.start > cursor) {
      slices.push({
        start: cursor,
        end: span.start,
        text: sourceText.slice(cursor, span.start),
        variant: 'plain',
      });
    }
    slices.push({
      start: span.start,
      end: span.end,
      text: sourceText.slice(span.start, span.end),
      variant: span.variant,
      label: span.label,
    });
    cursor = span.end;
  }

  if (cursor < sourceText.length) {
    slices.push({
      start: cursor,
      end: sourceText.length,
      text: sourceText.slice(cursor),
      variant: 'plain',
    });
  }

  return slices;
}
