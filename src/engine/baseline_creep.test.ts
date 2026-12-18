import { describe, expect, it } from 'vitest';
import {
  analyzeBriefRequest,
  applyClientReply,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  formatScopeReceipt,
  generateScopeCreepReply,
  setCardBuilderGuess,
} from './index.ts';

describe('Improvement 3: Locked Scope Baseline & ScopeCreep Diff', () => {
  const sampleBrief =
    "Bakery website with online ordering using UPI. We don't need a blog, and no login. Budget ₹40,000. Live no later than 15 Jan 2027.";

  it('freezes a baseline snapshot from client-grounded scope and ignores builder guesses', () => {
    const base = analyzeBriefRequest(sampleBrief);
    const withGuess = setCardBuilderGuess(base, 'features', 'Maybe add loyalty points later');
    const baseline = createScopeBaseline(withGuess, { lockedAt: '2026-12-18T10:00:00.000Z' });

    expect(baseline.lockedAt).toBe('2026-12-18T10:00:00.000Z');
    expect(baseline.included.some((i) => i.key === 'site_website')).toBe(true);
    expect(baseline.included.some((i) => i.key === 'payments')).toBe(true);
    expect(baseline.excluded.some((i) => i.key === 'blog' && /don't need a blog/i.test(i.quote))).toBe(true);
    expect(baseline.excluded.some((i) => i.key === 'auth' && /no login/i.test(i.quote))).toBe(true);
    expect(baseline.explicitDate?.token).toBe('15 jan 2027');
    expect(baseline.numericBudget?.digits).toBe('40000');
    expect(baseline.included.some((i) => /loyalty/i.test(i.text))).toBe(false);
  });

  it('exports a plain-language scope receipt citing client quotes without inventing estimates', () => {
    const base = analyzeBriefRequest(sampleBrief);
    const baseline = createScopeBaseline(base, { lockedAt: '2026-12-18T10:00:00.000Z' });
    const receipt = formatScopeReceipt(baseline);

    expect(receipt).toContain('LOCKED SCOPE RECEIPT');
    expect(receipt).toContain('Included Scope');
    expect(receipt).toContain('Explicitly Excluded');
    expect(receipt).toContain("We don't need a blog");
    expect(receipt).toContain('15 Jan 2027');
    expect(receipt).toContain('40,000');
    expect(receipt).not.toMatch(/\b\d+\s*(?:hours?|hrs?)\b/i);
  });

  it('flags "Actually add a blog" as a re-requested exclusion citing "We don\'t need a blog"', () => {
    const base = analyzeBriefRequest(sampleBrief);
    const baseline = createScopeBaseline(base);
    const diff = diffAgainstScopeBaseline(baseline, 'Actually add a blog');

    expect(diff.hasCreep).toBe(true);
    const finding = diff.findings.find((f) => f.kind === 'rerequested_exclusion');
    expect(finding).toBeDefined();
    expect(finding?.label).toBe('Re-requested exclusion');
    expect(finding?.earlierQuote).toMatch(/don't need a blog/i);
    expect(finding?.newItemText).toMatch(/actually add a blog/i);
  });

  it('catches unmapped re-requested exclusions from raw negated clauses', () => {
    const base = analyzeBriefRequest('Build a clinic website. No certificate.');
    const baseline = createScopeBaseline(base);
    const diff = diffAgainstScopeBaseline(baseline, 'Actually add a certificate');

    expect(diff.hasCreep).toBe(true);
    const finding = diff.findings.find((f) => f.kind === 'rerequested_exclusion');
    expect(finding).toBeDefined();
    expect(finding?.earlierQuote).toMatch(/no certificate/i);
  });

  it('flags new unquoted scope added in a later client message', () => {
    const base = analyzeBriefRequest(sampleBrief);
    const baseline = createScopeBaseline(base);
    const diff = diffAgainstScopeBaseline(baseline, 'Also add a newsletter signup and live chat.');

    expect(diff.hasCreep).toBe(true);
    const newFindings = diff.findings.filter((f) => f.kind === 'new_scope');
    expect(newFindings.length).toBeGreaterThanOrEqual(2);
    expect(newFindings.some((f) => /newsletter/i.test(f.newItemText))).toBe(true);
    expect(newFindings.some((f) => /live chat|chat/i.test(f.newItemText))).toBe(true);
  });

  it('flags changed explicit date and changed numeric budget, while keeping relative shifts Unclear', () => {
    const explicitBase = createScopeBaseline(analyzeBriefRequest(sampleBrief));

    const dateDiff = diffAgainstScopeBaseline(explicitBase, 'Can we launch on 25 Jan 2027 instead?');
    expect(dateDiff.hasCreep).toBe(true);
    expect(dateDiff.findings.some((f) => f.kind === 'changed_date' && /15 Jan 2027/i.test(f.earlierQuote ?? ''))).toBe(true);

    const budgetDiff = diffAgainstScopeBaseline(explicitBase, 'Actually budget is ₹30,000 now.');
    expect(budgetDiff.hasCreep).toBe(true);
    expect(budgetDiff.findings.some((f) => f.kind === 'changed_budget' && /40,000/i.test(f.earlierQuote ?? ''))).toBe(true);

    // Relative shift against explicit date -> Unclear
    const relFromExplicit = diffAgainstScopeBaseline(explicitBase, 'Let us push it to next week.');
    expect(relFromExplicit.hasUnclearShift).toBe(true);
    expect(relFromExplicit.findings.some((f) => f.kind === 'unclear_shift' && f.status === 'Unclear')).toBe(true);

    // Relative shift "Friday" vs "next week" -> Unclear
    const relativeBase = createScopeBaseline(analyzeBriefRequest('Bakery website. Launch by Friday.'));
    const relToRel = diffAgainstScopeBaseline(relativeBase, 'Actually launch next week.');
    expect(relToRel.hasUnclearShift).toBe(true);
    expect(relToRel.findings.some((f) => f.kind === 'unclear_shift' && f.status === 'Unclear')).toBe(true);
    expect(relToRel.findings.some((f) => f.kind === 'changed_date')).toBe(false);
  });

  it('does not flag confirmations, empty messages, or restatements of existing scope', () => {
    const baseline = createScopeBaseline(analyzeBriefRequest(sampleBrief));

    expect(diffAgainstScopeBaseline(baseline, '').findings).toHaveLength(0);
    expect(diffAgainstScopeBaseline(baseline, 'Sounds good, thanks!').findings).toHaveLength(0);
    expect(diffAgainstScopeBaseline(baseline, 'Still no blog, please proceed.').findings).toHaveLength(0);
    expect(
      diffAgainstScopeBaseline(baseline, 'Confirmed: online ordering with UPI, no blog, budget ₹40,000, live 15 Jan 2027.')
        .findings,
    ).toHaveLength(0);
  });

  it('generates a fixed-template reply repeating only the earlier quote and new item without inventing prices, hours, or deadlines', () => {
    const replied = applyClientReply(analyzeBriefRequest(sampleBrief), 'Still skip the blog and login.');
    const baseline = createScopeBaseline(replied);
    const diff = diffAgainstScopeBaseline(baseline, 'Actually add a blog');
    const finding = diff.findings[0]!;
    const reply = generateScopeCreepReply(finding);

    expect(reply).toMatch(/don't need a blog/i);
    expect(reply).toMatch(/actually add a blog/i);
    // Must not invent prices, hours, or new deadlines
    expect(reply).not.toMatch(/[$₹€£]\s*\d/);
    expect(reply).not.toMatch(/\b\d+\s*(?:hours?|hrs?|days?|weeks?|months?)\b/i);
    expect(reply).not.toMatch(/\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i);
  });
});
