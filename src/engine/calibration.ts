import type {
  BriefAnalysis,
  BriefItem,
  CalibrationSummary,
  CalibrationTier,
  ScopeCreepDiffResult,
  ScopeCreepFinding,
  SentenceCoverage,
} from './types.ts';

const VERIFY_TEXT_CUE_RE = /\b(?:optional suggestion|confirm|verify|pending|tentative|soft cap|approx)\b/i;

/**
 * Classifies an extracted or edited BriefItem into one of three calibrated reliability tiers:
 * - "Confident": client-confirmed, unambiguous, verified polarity without tentative/builder flags.
 * - "Likely — verify": ambiguous spans, uncertain/Hinglish/soft/conditional cues, or builder edits.
 * - "Not analyzed": missing/unresolved placeholder slots with no mapped client statement.
 */
export function classifyItemCalibration(item: BriefItem): CalibrationTier {
  if (item.status === 'Missing') {
    return 'Not analyzed';
  }
  if (
    item.status === 'Unclear' ||
    item.provenance === 'builder' ||
    (item.ambiguousMatches?.length ?? 0) > 1 ||
    Boolean(item.reason) ||
    VERIFY_TEXT_CUE_RE.test(item.text)
  ) {
    return 'Likely — verify';
  }
  return 'Confident';
}

/**
 * Classifies a segmented SentenceCoverage entry into its calibrated reliability tier.
 */
export function classifyCoverageCalibration(cov: SentenceCoverage): CalibrationTier {
  if (cov.status === 'Unmapped: Review') {
    return 'Not analyzed';
  }
  if (
    cov.status === 'Unclear' ||
    cov.status === 'Confirmed + Unclear wording' ||
    Boolean(cov.uncertainSplit) ||
    Boolean(cov.note)
  ) {
    return 'Likely — verify';
  }
  return 'Confident';
}

/**
 * Classifies a ScopeCreep diff finding into its calibrated reliability tier.
 */
export function classifyCreepFindingCalibration(finding: ScopeCreepFinding): CalibrationTier {
  if (finding.kind === 'unclear_shift' || finding.status === 'Unclear') {
    return 'Likely — verify';
  }
  return 'Confident';
}

/**
 * Summarizes calibrated counts across non-builder items, unmapped clauses, and diff state.
 */
export function summarizeCalibration(
  analysis: BriefAnalysis,
  diffResult?: ScopeCreepDiffResult | null,
): CalibrationSummary {
  let confident = 0;
  let verify = 0;
  let notAnalyzed = 0;

  for (const item of analysis.items) {
    const tier = classifyItemCalibration(item);
    if (tier === 'Confident') {
      confident += 1;
    } else if (tier === 'Likely — verify') {
      verify += 1;
    } else {
      notAnalyzed += 1;
    }
  }

  for (const cov of analysis.coverage) {
    if (classifyCoverageCalibration(cov) === 'Not analyzed') {
      notAnalyzed += 1;
    }
  }

  if (diffResult) {
    notAnalyzed += diffResult.unmappedClauses.length;
  }

  return { confident, verify, notAnalyzed };
}
