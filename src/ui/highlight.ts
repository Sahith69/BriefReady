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

/**
 * Splits `sourceText` into safe non-overlapping slices matching verified
 * quote spans and ambiguous phrase occurrences for JSX rendering.
 */
export function buildHighlightSlices(
  sourceText: string,
  items: BriefItem[],
  messageId: string,
): HighlightSlice[] {
  if (!sourceText) {
    return [];
  }

  const rawRanges: Array<{
    start: number;
    end: number;
    variant: Exclude<HighlightSlice['variant'], 'plain'>;
    label: string;
  }> = [];

  for (const item of items) {
    if (item.sourceMessageId !== messageId) {
      continue;
    }
    if (item.span) {
      rawRanges.push({
        start: Math.max(0, Math.min(item.span.start, sourceText.length)),
        end: Math.max(0, Math.min(item.span.end, sourceText.length)),
        variant: variantForItem(item),
        label: item.text,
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

  valid.sort((a, b) => {
    if (a.start !== b.start) {
      return a.start - b.start;
    }
    return VARIANT_PRIORITY[b.variant] - VARIANT_PRIORITY[a.variant];
  });

  const nonOverlapping: typeof valid = [];
  for (const cand of valid) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (!prev || cand.start >= prev.end) {
      nonOverlapping.push(cand);
    }
  }

  const slices: HighlightSlice[] = [];
  let cursor = 0;
  for (const span of nonOverlapping) {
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
