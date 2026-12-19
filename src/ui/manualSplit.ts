export interface ManualSplitBoundary {
  splitIndexInSeg: number;
  afterWord: string;
}

/**
 * Computes safe internal word boundaries inside a multi-word clause (>= 5 tokens)
 * so the user can manually split an unsplit run-on sentence.
 */
export function findManualSplitBoundaries(segText: string): ManualSplitBoundary[] {
  const tokenMatches = Array.from(segText.matchAll(/\S+/g));
  if (tokenMatches.length < 5) {
    return [];
  }
  const boundaries: ManualSplitBoundary[] = [];
  for (let i = 1; i < tokenMatches.length - 2; i += 1) {
    const tok = tokenMatches[i];
    const endIdx = (tok.index ?? 0) + tok[0].length;
    boundaries.push({
      splitIndexInSeg: endIdx,
      afterWord: tok[0].replace(/[,:;]+$/, '') || tok[0],
    });
  }
  return boundaries;
}

/**
 * Inserts a newline clause break into `rawText` at a chosen word boundary inside a segment.
 */
export function splitRawTextAtSegmentBoundary(
  rawText: string,
  segStart: number,
  splitIndexInSeg: number,
): string {
  const absSplit = segStart + splitIndexInSeg;
  const before = rawText.slice(0, absSplit).replace(/[ \t]+$/, '');
  const after = rawText.slice(absSplit).replace(/^[ \t]+/, '');
  return `${before}\n${after}`;
}
