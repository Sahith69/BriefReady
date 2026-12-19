import { describe, expect, it } from 'vitest';
import frozenBlind2Raw from './fixtures/frozen_blind_2.json';
import {
  analyzeBriefRequest,
  classifyCoverageCalibration,
  classifyCreepFindingCalibration,
  classifyItemCalibration,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  formatBriefForCopy,
  formatScopeReceipt,
  summarizeCalibration,
  updateBriefItem,
} from './index.ts';

describe('Calibrated 3-tier trust states & WrongUnclear tracking', () => {
  it('separates Confident, Likely — verify, and Not analyzed across items, coverage, and exports', () => {
    const analysis = analyzeBriefRequest(
      'Need a website with contact form. Blog nahi chahiye. Also add custom HIPAA audit ledger. Budget around 10-12k.',
      { referenceDate: new Date('2026-12-18T00:00:00Z') },
    );

    const contactItem = analysis.items.find((i) => i.key === 'contact_form');
    const budgetItem = analysis.items.find((i) => i.key === 'budget');
    const missingDeadline = analysis.items.find(
      (i) => i.cardId === 'deadline' && i.status === 'Missing',
    );
    expect(contactItem).toBeDefined();
    expect(budgetItem).toBeDefined();
    expect(missingDeadline).toBeDefined();

    expect(classifyItemCalibration(contactItem!)).toBe('Confident');
    expect(classifyItemCalibration(budgetItem!)).toBe('Likely — verify');
    expect(classifyItemCalibration(missingDeadline!)).toBe('Not analyzed');

    // Manual builder edits stay quarantined under Likely — verify
    const edited = updateBriefItem(analysis, contactItem!.id, {
      text: 'Contact form with captcha',
      status: 'Confirmed',
      scopeTag: 'Included',
    });
    const editedContact = edited.items.find((i) => i.id === contactItem!.id);
    expect(classifyItemCalibration(editedContact!)).toBe('Likely — verify');

    const unmappedCov = analysis.coverage.find((c) => c.status === 'Unmapped: Review');
    expect(unmappedCov).toBeDefined();
    expect(classifyCoverageCalibration(unmappedCov!)).toBe('Not analyzed');

    const summary = summarizeCalibration(analysis);
    expect(summary.confident).toBeGreaterThanOrEqual(2);
    expect(summary.verify).toBeGreaterThanOrEqual(1);
    expect(summary.notAnalyzed).toBeGreaterThanOrEqual(1);

    const copiedBrief = formatBriefForCopy(analysis);
    expect(copiedBrief).toContain('Calibrated trust:');
    expect(copiedBrief).toContain('[Confident]');
    expect(copiedBrief).toContain('NOT ANALYZED (MANUAL CHECK REQUIRED)');

    const baseline = createScopeBaseline(analysis, { lockedAt: '2026-12-18T12:00:00.000Z' });
    const receipt = formatScopeReceipt(baseline);
    expect(receipt).toContain('Calibrated trust:');
    expect(receipt).toContain('Included Scope [Confident]:');

    const diff = diffAgainstScopeBaseline(baseline, 'Maybe add booking next month');
    expect(diff.findings.some((f) => classifyCreepFindingCalibration(f) === 'Likely — verify')).toBe(
      true,
    );
  });

  it('keeps English WrongUnclear below 3% and Confident tier leak-free on Blind Set #2', () => {
    const refDate = new Date('2026-12-18T00:00:00Z');
    const nonAbstain = frozenBlind2Raw.extractionCases.filter((tc) => tc.stratum !== 'abstain');

    let confidentMatched = 0;
    let confidentTotal = 0;
    let confidentSafetyLeaks = 0;
    let verifyExpectedMatchedOrUnclear = 0;
    let verifyTotal = 0;
    let englishExpectedIncluded = 0;
    let englishWrongUnclear = 0;

    for (const tc of nonAbstain) {
      const analysis = analyzeBriefRequest(tc.input, { referenceDate: refDate });
      const expectedInc = new Set(tc.expectIncludedAny);
      const expectedExc = new Set(tc.expectExcludedAny);

      for (const item of analysis.items) {
        if (item.status === 'Missing' || item.provenance === 'builder' || !item.key) continue;
        const tier = classifyItemCalibration(item);
        const matchesExpectedInc =
          expectedInc.has(item.key) ||
          (item.key === 'site_website' && expectedInc.has('website')) ||
          (item.key === 'live_chat' && expectedInc.has('chat')) ||
          (item.key === 'faq_help' && expectedInc.has('faq')) ||
          (item.key === 'maps' && expectedInc.has('maps_location')) ||
          (item.key === 'deadline_cap' && expectedInc.has('deadline_date')) ||
          (item.key === 'subscription_billing' && expectedInc.has('payments'));
        const matchesExpectedExc =
          expectedExc.has(item.key) ||
          (item.key === 'live_chat' && expectedExc.has('chat')) ||
          (item.key === 'faq_help' && expectedExc.has('faq')) ||
          (item.key === 'maps' && expectedExc.has('maps_location'));

        if (tier === 'Confident') {
          if (item.scopeTag === 'Included' && matchesExpectedExc) {
            confidentSafetyLeaks += 1;
          }
          if (item.scopeTag === 'Included' || item.scopeTag === 'Excluded') {
            confidentTotal += 1;
            if (
              (item.scopeTag === 'Included' && (matchesExpectedInc || !matchesExpectedExc)) ||
              (item.scopeTag === 'Excluded' && matchesExpectedExc)
            ) {
              confidentMatched += 1;
            }
          }
        } else if (tier === 'Likely — verify') {
          verifyTotal += 1;
          if (matchesExpectedInc || matchesExpectedExc) {
            verifyExpectedMatchedOrUnclear += 1;
          }
        }
      }

      if (tc.stratum !== 'hinglish') {
        for (const key of tc.expectIncludedAny) {
          englishExpectedIncluded += 1;
          const incHit = analysis.items.some(
            (i) =>
              (i.scopeTag === 'Included' || (!i.scopeTag && i.status === 'Confirmed')) &&
              (i.key === key ||
                (i.key === 'site_website' && key === 'website') ||
                (i.key === 'live_chat' && key === 'chat') ||
                (i.key === 'faq_help' && key === 'faq') ||
                (i.key === 'maps' && key === 'maps_location') ||
                (i.key === 'deadline_cap' && key === 'deadline_date') ||
                (i.key === 'subscription_billing' && key === 'payments')),
          );
          const uncHit = analysis.items.some(
            (i) =>
              i.status === 'Unclear' &&
              (i.key === key ||
                (i.key === 'site_website' && key === 'website') ||
                (i.key === 'live_chat' && key === 'chat') ||
                (i.key === 'faq_help' && key === 'faq') ||
                (i.key === 'maps' && key === 'maps_location') ||
                (i.key === 'deadline_cap' && key === 'deadline_date') ||
                (i.key === 'subscription_billing' && key === 'payments')),
          );
          if (!incHit && uncHit) {
            englishWrongUnclear += 1;
          }
        }
      }
    }

    const confidentAcc = confidentTotal > 0 ? confidentMatched / confidentTotal : 1;
    const verifyAcc = verifyTotal > 0 ? verifyExpectedMatchedOrUnclear / verifyTotal : 0;
    const englishWrongUnclearRate =
      englishExpectedIncluded > 0 ? englishWrongUnclear / englishExpectedIncluded : 0;

    console.info(
      `[CALIBRATION SET #2] Confident=${confidentMatched}/${confidentTotal} (${(confidentAcc * 100).toFixed(1)}%, leaks=${confidentSafetyLeaks}) | Likely-Verify=${verifyExpectedMatchedOrUnclear}/${verifyTotal} (${(verifyAcc * 100).toFixed(1)}%) | EnglishWrongUnclear=${englishWrongUnclear}/${englishExpectedIncluded} (${(englishWrongUnclearRate * 100).toFixed(1)}%)`,
    );

    expect(confidentSafetyLeaks).toBe(0);
    expect(confidentAcc).toBeGreaterThanOrEqual(0.95);
    expect(confidentAcc).toBeGreaterThan(verifyAcc);
    expect(englishWrongUnclearRate).toBeLessThan(0.03);
  });
});
