import { sanitizeExportField } from './export.ts';
import type { CalibrationTier, ScopeBaseline, ScopeCreepDiffResult } from './types.ts';

export type UnmappedFallbackVerdict = 'possible_creep' | 'no_creep' | 'uncertain';

export interface UnmappedFallbackInput {
  unmappedClauses: readonly string[];
  baselineSummary: {
    includedLabels: readonly string[];
    excludedLabels: readonly string[];
  };
}

export interface UnmappedFallbackRawResult {
  clauseIndex: number;
  verdict: unknown;
  summary?: unknown;
  rationale?: unknown;
}

export type UnmappedCreepAdapter = (
  input: UnmappedFallbackInput,
) => Promise<readonly UnmappedFallbackRawResult[]> | readonly UnmappedFallbackRawResult[];

export interface OptInUnmappedSuggestion {
  clauseIndex: number;
  clauseText: string;
  verdict: UnmappedFallbackVerdict;
  summary: string;
  rationale: string;
  tier: Extract<CalibrationTier, 'Likely — verify'>;
  source: 'opt_in_model_suggestion';
}

export interface RunUnmappedFallbackOptions {
  /** Off by default — never invokes any adapter unless explicitly opted in. */
  enabled?: boolean;
  adapter?: UnmappedCreepAdapter;
}

const VALID_VERDICTS = new Set<string>(['possible_creep', 'no_creep', 'uncertain']);

function clampCleanText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return sanitizeExportField(value).slice(0, maxLen).trim();
}

/**
 * Runs an optional, off-by-default classifier strictly on `diff.unmappedClauses`.
 * Validates every returned field defensively (OWASP LLM05), keeps all suggestions
 * quarantined as "Likely — verify", and returns [] with 0 calls when disabled.
 */
export async function evaluateUnmappedClausesWithOptInFallback(
  baseline: Pick<ScopeBaseline, 'included' | 'excluded'>,
  diff: Pick<ScopeCreepDiffResult, 'unmappedClauses'>,
  options?: RunUnmappedFallbackOptions,
): Promise<OptInUnmappedSuggestion[]> {
  if (!options?.enabled || !options.adapter || diff.unmappedClauses.length === 0) {
    return [];
  }

  const rawResults = await options.adapter({
    unmappedClauses: [...diff.unmappedClauses],
    baselineSummary: {
      includedLabels: baseline.included.map((i) => sanitizeExportField(i.text)),
      excludedLabels: baseline.excluded.map((e) => sanitizeExportField(e.text)),
    },
  });

  if (!Array.isArray(rawResults)) {
    return [];
  }

  const seenIndices = new Set<number>();
  const suggestions: OptInUnmappedSuggestion[] = [];

  for (const raw of rawResults) {
    if (!raw || typeof raw !== 'object') continue;
    const idx = raw.clauseIndex;
    if (
      typeof idx !== 'number' ||
      !Number.isSafeInteger(idx) ||
      idx < 0 ||
      idx >= diff.unmappedClauses.length ||
      seenIndices.has(idx)
    ) {
      continue;
    }
    if (typeof raw.verdict !== 'string' || !VALID_VERDICTS.has(raw.verdict)) {
      continue;
    }
    seenIndices.add(idx);

    const clauseText = diff.unmappedClauses[idx]!;
    const summary =
      clampCleanText(raw.summary, 160) || sanitizeExportField(clauseText).slice(0, 120);
    const rationale =
      clampCleanText(raw.rationale, 240) ||
      'Model suggestion only — confirm directly with the client.';

    suggestions.push({
      clauseIndex: idx,
      clauseText,
      verdict: raw.verdict as UnmappedFallbackVerdict,
      summary,
      rationale,
      tier: 'Likely — verify',
      source: 'opt_in_model_suggestion',
    });
  }

  return suggestions;
}
