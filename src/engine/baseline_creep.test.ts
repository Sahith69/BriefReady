import { describe, expect, it } from 'vitest';
import {
  analyzeBriefRequest,
  applyClientReply,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  diffBaselineVersions,
  formatScopeReceipt,
  generateScopeCreepReply,
  resolveScopeConflict,
  setCardBuilderGuess,
  updateBriefItem,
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

  it('handles canonical date/budget equivalence, tentative/invalid dates, relative->explicit transitions, newly added date/budget, disjoint subchannels, compound clauses, site pivots, adopted exclusions, and sanitization', () => {
    // 1. Canonical date & budget equivalence + currency mismatch + tentative/ambiguous dates
    const usdBase = createScopeBaseline(
      analyzeBriefRequest(
        'Bakery website with \u202Eevil\u001b[31m contact form. Budget $5,000. Live 15 Jan 2027.',
      ),
    );
    expect(usdBase.sourceMessages.every((m) => m.text === '')).toBe(true);
    const receipt = formatScopeReceipt(usdBase);
    expect(receipt).not.toContain('\u202E');
    expect(receipt).not.toContain('\u001b');

    expect(
      diffAgainstScopeBaseline(usdBase, 'Confirming budget $5k and launch 2027-01-15.').findings,
    ).toHaveLength(0);
    expect(
      diffAgainstScopeBaseline(usdBase, 'Actually budget is ₹5,000.').findings.some(
        (f) => f.kind === 'changed_budget',
      ),
    ).toBe(true);
    expect(
      diffAgainstScopeBaseline(usdBase, 'Maybe launch on June 20?').findings.some(
        (f) => f.kind === 'unclear_shift' && f.status === 'Unclear',
      ),
    ).toBe(true);
    expect(
      diffAgainstScopeBaseline(usdBase, 'How about 03/04/2027?').findings.some(
        (f) => f.kind === 'unclear_shift' && f.status === 'Unclear',
      ),
    ).toBe(true);

    // 2. Non-deadline weekday/today phrases & compound excluded+included clauses & disjoint subchannels
    const notifBase = createScopeBaseline(
      analyzeBriefRequest("Bakery website. No email alerts. Don't need a blog. Live Friday."),
    );
    expect(notifBase.relativeDeadline).toBeDefined();

    // "Friday" -> explicit date flags changed_date, not unclear_shift
    const relToExplicit = diffAgainstScopeBaseline(notifBase, 'Launch on 25 Jan 2027.');
    expect(relToExplicit.findings.some((f) => f.kind === 'changed_date' && f.status === 'Flagged')).toBe(true);

    // Non-timeline weekday & today mentions must not false-fire
    const safeHours = diffAgainstScopeBaseline(notifBase, 'Add opening hours Monday-Friday and show today’s menu.');
    expect(safeHours.hasUnclearShift).toBe(false);

    // Disjoint subchannel ("No email alerts" -> "Add SMS alerts") is new_scope, not rerequested_exclusion
    const smsDiff = diffAgainstScopeBaseline(notifBase, 'Add SMS alerts.');
    expect(smsDiff.findings.some((f) => f.kind === 'new_scope')).toBe(true);
    expect(smsDiff.findings.some((f) => f.kind === 'rerequested_exclusion')).toBe(false);

    // Compound clause keeping blog excluded while adding gallery
    const compoundDiff = diffAgainstScopeBaseline(notifBase, 'Add photo gallery and still no blog.');
    expect(compoundDiff.findings.some((f) => f.kind === 'new_scope')).toBe(true);
    expect(compoundDiff.findings.some((f) => f.kind === 'rerequested_exclusion')).toBe(false);

    // 3. Adding date & budget when baseline had none + site mode pivot (website -> ecommerce)
    const bareAnalysis = analyzeBriefRequest('Bakery website.');
    const editedBare = updateBriefItem(
      bareAnalysis,
      bareAnalysis.items.find((i) => i.key === 'site_website')!.id,
      { text: 'Artisan bakery showcase site', status: 'Confirmed', scopeTag: 'Included' },
    );
    const bareBaseline = createScopeBaseline(editedBare);
    expect(bareBaseline.included.some((i) => i.text === 'Artisan bakery showcase site')).toBe(true);

    const addedConstraints = diffAgainstScopeBaseline(
      bareBaseline,
      'Convert this into an e-commerce store, budget $4,000, launch 20 Feb 2027.',
    );
    expect(addedConstraints.findings.filter((f) => f.kind === 'new_scope').length).toBeGreaterThanOrEqual(3);

    // 4. Adopted exclusion conflict does not haunt baseline as a rerequested exclusion
    const conflicted = applyClientReply(
      analyzeBriefRequest("Bakery website. We don't need a blog."),
      'Actually add a blog',
    );
    const adopted = resolveScopeConflict(conflicted, conflicted.conflicts[0].id, 'adopted_reply');
    const adoptedBase = createScopeBaseline(adopted);
    expect(
      diffAgainstScopeBaseline(adoptedBase, 'Confirmed: keep blog posts.').findings.some(
        (f) => f.kind === 'rerequested_exclusion',
      ),
    ).toBe(false);

    // 5. Caps multi-hundred-KB follow-up safely
    const hugeMsg = 'Add live chat. '.repeat(9000);
    expect(() => diffAgainstScopeBaseline(bareBaseline, hugeMsg)).not.toThrow();
  });

  it('supports versioned baselines (v1 -> v2), summarizes version diffs, and labels creep findings with baseline version', () => {
    const initial = analyzeBriefRequest(sampleBrief);
    const v1 = createScopeBaseline(initial, {
      lockedAt: '2026-12-18T10:00:00.000Z',
      version: 1,
    });
    expect(v1.version).toBe(1);
    expect(formatScopeReceipt(v1)).toContain('Version: v1');

    // Client agrees to add blog in v2 and shift launch to 28 Jan 2027
    let updated = applyClientReply(initial, 'Actually add a blog');
    updated = resolveScopeConflict(updated, updated.conflicts[0].id, 'adopted_reply');
    updated = applyClientReply(updated, 'Launch on 28 Jan 2027.');
    const dateConflict = updated.conflicts.find((c) => c.cardId === 'deadline')!;
    updated = resolveScopeConflict(updated, dateConflict.id, 'adopted_reply');

    const v2 = createScopeBaseline(updated, {
      lockedAt: '2026-12-19T10:00:00.000Z',
      version: 2,
      supersedesBaselineId: v1.id,
    });
    expect(v2.version).toBe(2);
    expect(v2.supersedesBaselineId).toBe(v1.id);
    expect(formatScopeReceipt(v2)).toContain('Version: v2 (updated agreed scope)');

    const delta = diffBaselineVersions(v1, v2);
    expect(delta.some((d) => /Moved from Excluded to Included/i.test(d))).toBe(true);
    expect(delta.some((d) => /Launch date updated/i.test(d))).toBe(true);

    // Repeating agreed v2 scope vs v1 still flags change since v1, while v2 shows 0 creep
    const diffVsV1 = diffAgainstScopeBaseline(v1, 'Confirmed: keep blog posts and launch on 28 Jan 2027.');
    expect(diffVsV1.baselineVersion).toBe(1);
    expect(diffVsV1.hasCreep).toBe(true);
    expect(diffVsV1.findings.every((f) => /since v1|baseline v1/i.test(f.details))).toBe(true);

    const diffVsV2 = diffAgainstScopeBaseline(v2, 'Confirmed: keep blog posts and launch on 28 Jan 2027.');
    expect(diffVsV2.baselineVersion).toBe(2);
    expect(diffVsV2.findings).toHaveLength(0);

    const newCreepVsV2 = diffAgainstScopeBaseline(v2, 'Also add a mobile app.');
    expect(newCreepVsV2.hasCreep).toBe(true);
    expect(newCreepVsV2.findings[0]?.details).toMatch(/changed since v2/i);
  });
});
