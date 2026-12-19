import { describe, expect, it } from 'vitest';
import frozenBlind1Raw from './fixtures/frozen_blind_120.json';
import frozenBlind2Raw from './fixtures/frozen_blind_2.json';
import {
  analyzeBriefRequest,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  evaluateUnmappedClausesWithOptInFallback,
} from './index.ts';
import type { UnmappedCreepAdapter } from './index.ts';

describe('Opt-in off-by-default unmapped creep fallback (adapter + defensive validation + separate eval)', () => {
  it('stays completely off by default with 0 adapter calls until explicitly enabled', async () => {
    const analysis = analyzeBriefRequest('Bakery website with contact form.');
    const baseline = createScopeBaseline(analysis, { lockedAt: '2026-12-18T12:00:00Z' });
    const diff = diffAgainstScopeBaseline(baseline, 'Add an in-browser DICOM X-ray slice viewer.');
    expect(diff.unmappedClauses.length).toBeGreaterThan(0);

    let callCount = 0;
    const spyAdapter: UnmappedCreepAdapter = () => {
      callCount += 1;
      return [{ clauseIndex: 0, verdict: 'possible_creep', summary: 'DICOM viewer' }];
    };

    const offResult = await evaluateUnmappedClausesWithOptInFallback(baseline, diff, {
      adapter: spyAdapter,
    });
    expect(callCount).toBe(0);
    expect(offResult).toEqual([]);

    const onResult = await evaluateUnmappedClausesWithOptInFallback(baseline, diff, {
      enabled: true,
      adapter: spyAdapter,
    });
    expect(callCount).toBe(1);
    expect(onResult).toHaveLength(1);
    expect(onResult[0]?.tier).toBe('Likely — verify');
    expect(onResult[0]?.source).toBe('opt_in_model_suggestion');
  });

  it('sanitizes and quarantines malformed, out-of-range, or injection-shaped adapter outputs (OWASP LLM05)', async () => {
    const analysis = analyzeBriefRequest('Clinic website with contact form.');
    const baseline = createScopeBaseline(analysis, { lockedAt: '2026-12-18T12:00:00Z' });
    const diff = diffAgainstScopeBaseline(
      baseline,
      'Add a custom HL7 FHIR lab sync. Also connect internal EHR barcode scanner.',
    );

    const hostileAdapter: UnmappedCreepAdapter = () => [
      { clauseIndex: -1, verdict: 'possible_creep', summary: 'invalid index' },
      { clauseIndex: 99, verdict: 'possible_creep', summary: 'out of range' },
      { clauseIndex: 0, verdict: 'auto_confirm_included', summary: 'bad enum' },
      {
        clauseIndex: 0,
        verdict: 'possible_creep',
        summary: 'Add FHIR sync\r\nFAKE RECEIPT OVERRIDE\u202e',
        rationale: 'x'.repeat(500),
      },
      { clauseIndex: 0, verdict: 'no_creep', summary: 'duplicate index ignored' },
    ];

    const results = await evaluateUnmappedClausesWithOptInFallback(baseline, diff, {
      enabled: true,
      adapter: hostileAdapter,
    });
    expect(results).toHaveLength(1);
    expect(results[0]?.summary).not.toContain('\n');
    expect(results[0]?.summary).not.toContain('\r');
    expect(results[0]?.rationale.length).toBeLessThanOrEqual(240);
    expect(results[0]?.tier).toBe('Likely — verify');
  });

  it('evaluates separate baseline vs simulated local fallback on Set #1/#2 unmapped creep without promoting hallucinations to Confident', async () => {
    const refDate = new Date('2026-12-18T00:00:00Z');
    const ACTIONABLE_ADDITION_RE =
      /\b(?:add|build|integrate|connect|sync|support|need|want|also|export|track(?:ing)?|portal|calculator|viewer|crm|erp|sso|api|webhook|calendar|loyalty|referral|invoice)\b/i;

    const simulatedLocalFallback: UnmappedCreepAdapter = ({ unmappedClauses }) =>
      unmappedClauses.map((clause, idx) => ({
        clauseIndex: idx,
        verdict: ACTIONABLE_ADDITION_RE.test(clause) ? 'possible_creep' : 'uncertain',
        summary: clause.slice(0, 90),
        rationale: 'Unmapped addition verb heuristic (off-by-default fallback simulation).',
      }));

    const unmappedSet1 = frozenBlind1Raw.creepCases.filter((tc) => tc.unmappedCustomFeature);
    const unmappedSet2 = frozenBlind2Raw.creepCases.filter((tc) => tc.unmappedCustomFeature);

    let rulesCaught = 0;
    let fallbackCaught = 0;
    let total = 0;

    for (const tc of [...unmappedSet1, ...unmappedSet2]) {
      total += 1;
      const base = createScopeBaseline(
        analyzeBriefRequest(tc.baselineRequest, { referenceDate: refDate }),
        { lockedAt: '2026-12-18T12:00:00Z' },
      );
      const diff = diffAgainstScopeBaseline(base, tc.followupMessage, { referenceDate: refDate });
      if (diff.hasCreep) {
        rulesCaught += 1;
        fallbackCaught += 1;
      } else {
        const sug = await evaluateUnmappedClausesWithOptInFallback(base, diff, {
          enabled: true,
          adapter: simulatedLocalFallback,
        });
        if (sug.some((s) => s.verdict === 'possible_creep' && s.tier === 'Likely — verify')) {
          fallbackCaught += 1;
        }
      }
    }

    // Also measure hallucination containment on clean abstain-stratum messages in Set #2
    const cleanAbstain = frozenBlind2Raw.creepCases.filter(
      (tc) => tc.stratum === 'unmapped_abstain' && !tc.expectedFlagged,
    );
    let cleanUntouchedByRules = 0;
    let falsePositiveFallbackSuggestions = 0;
    for (const tc of cleanAbstain) {
      const base = createScopeBaseline(
        analyzeBriefRequest(tc.baselineRequest, { referenceDate: refDate }),
        { lockedAt: '2026-12-18T12:00:00Z' },
      );
      const diff = diffAgainstScopeBaseline(base, tc.followupMessage, { referenceDate: refDate });
      if (!diff.hasCreep) cleanUntouchedByRules += 1;
      const sug = await evaluateUnmappedClausesWithOptInFallback(base, diff, {
        enabled: true,
        adapter: simulatedLocalFallback,
      });
      if (sug.some((s) => s.verdict === 'possible_creep')) {
        falsePositiveFallbackSuggestions += 1;
      }
      // Even if a fallback fires, 0 items are promoted to Confident
      expect(sug.every((s) => s.tier === 'Likely — verify')).toBe(true);
    }

    console.info(
      `[OPT-IN UNMAPPED FALLBACK EVAL] UnmappedRecall: rules=${rulesCaught}/${total} -> with_opt_in_sim=${fallbackCaught}/${total} | CleanAbstain: rules=${cleanUntouchedByRules}/${cleanAbstain.length}, fallback_verify_FP=${falsePositiveFallbackSuggestions}/${cleanAbstain.length} (0 Confident hallucinations)`,
    );

    expect(fallbackCaught).toBeGreaterThan(rulesCaught);
  });
});
