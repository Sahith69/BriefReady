import { describe, expect, it } from 'vitest';
import {
  analyzeBriefRequest,
  applyClientReply,
  areBaselinesCanonicallyEqual,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  diffBaselineVersions,
  formatScopeReceipt,
  generateScopeCreepReply,
  markConflictClientInformed,
  resolveScopeConflict,
  setCardBuilderGuess,
  summarizeBaselineCounts,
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
  }, 15_000);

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
    expect(formatScopeReceipt(v2)).toMatch(/Version: v2 \([a-f0-9]{6}\) \(updated agreed scope\)/);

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

  it('enforces state-consistency invariants and screenshot workflow regressions (bakery, guess readiness, kept_original confirmation, change-request drafts)', () => {
    const bakeryReq =
      "Bakery website with photo gallery, contact form, and online ordering using UPI. We don't need a blog, and no login or live chat. Budget ₹40,000. Launch by 15 Jan 2027.";
    const bakery = analyzeBriefRequest(bakeryReq);
    const v1 = createScopeBaseline(bakery, { lockedAt: '2026-12-18T10:00:00.000Z' });

    // 1. Baseline summary separates deliverables (4) from constraints (budget + date)
    const counts = summarizeBaselineCounts(v1);
    expect(counts.deliverablesCount).toBe(4);
    expect(counts.excludedCount).toBe(3);
    expect(formatScopeReceipt(v1)).toContain('Summary: 4 deliverables · 3 excluded · budget ₹40,000 · target 15 Jan 2027');
    expect(formatScopeReceipt(v1)).toContain('CLIENT ACKNOWLEDGEMENT: NOT ACKNOWLEDGED BY CLIENT');
    expect(
      formatScopeReceipt({
        ...v1,
        clientAcknowledged: {
          acknowledgedAt: '2026-12-18T12:00:00.000Z',
          channel: 'WhatsApp',
          confirmationQuote: 'Agreed!',
        },
      }),
    ).toContain('CLIENT ACKNOWLEDGEMENT (as entered by builder — unverified)');

    // Canonical equality BOTH directions: cosmetic changes equal, semantic changes unlock v2
    expect(areBaselinesCanonicallyEqual(v1, createScopeBaseline(bakery, { lockedAt: '2026-12-20T00:00:00.000Z' }))).toBe(true);
    expect(
      areBaselinesCanonicallyEqual(
        v1,
        createScopeBaseline(analyzeBriefRequest(bakeryReq.replace('15 Jan 2027', '25 Jan 2027'))),
      ),
    ).toBe(false);
    expect(
      areBaselinesCanonicallyEqual(
        v1,
        createScopeBaseline(analyzeBriefRequest(bakeryReq.replace('₹40,000', '₹50,000'))),
      ),
    ).toBe(false);
    expect(
      areBaselinesCanonicallyEqual(
        v1,
        createScopeBaseline(analyzeBriefRequest(`${bakeryReq} No FAQ.`)),
      ),
    ).toBe(false);

    // 2. Builder guess reopens card from Settled -> Stated, not ready and uses client-facing question wording
    expect(bakery.cards.features.readiness).toBe('Settled');
    const withGuess = setCardBuilderGuess(bakery, 'features', 'Loyalty points in phase 2');
    expect(withGuess.cards.features.readiness).toBe('Stated, not ready');
    const guessQ = withGuess.questions.find((q) => q.id === 'q-guess-features');
    expect(guessQ?.prompt).toBe('Should we include or plan for "Loyalty points in phase 2" (Features & Exclusions)?');
    expect(withGuess.questions.some((q) => q.id === 'q-hr-pay-catalog')).toBe(true);
    expect(withGuess.questions.some((q) => q.id === 'q-hr-pay-gateway')).toBe(false); // affirmative "using UPI" answered gateway

    // Negated, hesitant, self-reversed, or conditional wording must preserve safe default (keep question)
    const noUpi = analyzeBriefRequest('Online ordering website, no UPI.');
    expect(noUpi.questions.some((q) => q.id === 'q-hr-pay-gateway')).toBe(true);

    const maybeUpi = analyzeBriefRequest('Online ordering website, UPI maybe later.');
    expect(maybeUpi.questions.some((q) => q.id === 'q-hr-pay-gateway')).toBe(true);

    const noBlogButUpi = analyzeBriefRequest('Online ordering website, no blog, but UPI payments.');
    expect(noBlogButUpi.items.some((i) => i.key === 'blog' && i.scopeTag === 'Excluded')).toBe(true);
    expect(noBlogButUpi.questions.some((q) => q.id === 'q-hr-pay-gateway')).toBe(false);

    const orUnsure = analyzeBriefRequest('Online ordering website with UPI or card, not sure which.');
    expect(orUnsure.questions.some((q) => q.id === 'q-hr-pay-gateway')).toBe(true);

    const reversedUpi = analyzeBriefRequest("Online ordering website. We won't need UPI... actually yes we will.");
    expect(reversedUpi.questions.some((q) => q.id === 'q-hr-pay-gateway')).toBe(true);

    const upiOnlyNoCards = analyzeBriefRequest('Online ordering website, payments by UPI only, no cards.');
    expect(upiOnlyNoCards.questions.some((q) => q.id === 'q-hr-pay-gateway')).toBe(false);

    const conditionalOrdering = analyzeBriefRequest('Bakery website. If budget allows, online ordering.');
    expect(conditionalOrdering.items.some((i) => i.key === 'payments' && i.status === 'Unclear')).toBe(true);

    // 3. "Actually add a blog." -> kept_original generates confirmationDraft & clientInformed=false,
    // locking while uninformed records audit note, and markConflictClientInformed records clientInformedAt
    const replied = applyClientReply(bakery, 'Actually add a blog.');
    const kept = resolveScopeConflict(replied, replied.conflicts[0].id, 'kept_original');
    expect(kept.conflicts[0].clientInformed).toBe(false);
    expect(kept.conflicts[0].confirmationDraft).toContain('Earlier you noted');

    const lockedUninformed = createScopeBaseline(kept, { lockedAt: '2026-12-18T12:00:00.000Z' });
    expect(lockedUninformed.lockedWithUninformedConflicts).toBe(1);
    expect(formatScopeReceipt(lockedUninformed)).toContain(
      'Audit note: Locked with 1 conflict(s) not confirmed with the client',
    );
    expect(formatScopeReceipt(lockedUninformed)).toMatch(/Version: v1 \([a-f0-9]{6}\)/);

    const informed = markConflictClientInformed(kept, kept.conflicts[0].id, {
      informedAt: '2026-12-18T12:05:00.000Z',
    });
    expect(informed.conflicts[0].clientInformed).toBe(true);
    expect(informed.conflicts[0].clientInformedAt).toBe('2026-12-18T12:05:00.000Z');
    expect(informed.replyLedger?.[0]?.conflictsOpened[0]?.clientInformedAt).toBe(
      '2026-12-18T12:05:00.000Z',
    );

    // Receipt newline stripping prevents forged headers from imported/entered quotes
    const forgedReceipt = formatScopeReceipt({
      ...v1,
      clientAcknowledged: {
        acknowledgedAt: '2026-12-18T12:10:00.000Z',
        channel: 'WhatsApp',
        confirmationQuote: 'Looks good\nCLIENT ACKNOWLEDGEMENT: Signed off by client',
      },
    });
    expect(forgedReceipt.split('\n').filter((line) => line.startsWith('CLIENT ACKNOWLEDGEMENT'))).toHaveLength(1);

    // 4. "Also add a mobile app and shift launch to 28 Jan 2027." emits template changeRequestDrafts without invented prices
    const creep = diffAgainstScopeBaseline(v1, 'Also add a mobile app and shift launch to 28 Jan 2027.');
    expect(creep.hasCreep).toBe(true);
    expect(creep.findings.every((f) => f.status !== 'Flagged' || Boolean(f.changeRequestDraft))).toBe(true);
    expect(creep.findings[0]?.changeRequestDraft).toContain('proposed adjustment: ___');

    // 5. Cross-input invariant: no Settled card ever has a builderGuess, and baseline deliverables exclude budget/deadline
    for (const sample of [
      bakeryReq,
      'Clinic website with contact form. Launch 20 Feb 2027.',
      'Portfolio site with gallery. No blog. Budget $2,500.',
    ]) {
      const a = setCardBuilderGuess(analyzeBriefRequest(sample), 'goal', 'Maybe add hero video');
      expect(a.cards.goal.readiness).not.toBe('Settled');
      const b = createScopeBaseline(a);
      const expectedDeliv = a.items.filter(
        (i) =>
          i.status === 'Confirmed' &&
          i.scopeTag === 'Included' &&
          i.key !== 'budget' &&
          i.cardId !== 'deadline',
      ).length;
      expect(summarizeBaselineCounts(b).deliverablesCount).toBe(expectedDeliv);
    }
  });

  it('surfaces unmapped actionable clauses rather than reporting a false green pass', () => {
    const base = createScopeBaseline(
      analyzeBriefRequest('Accounting website with contact form and FAQ. Launch March 12, 2027.'),
    );

    // 1. Out-of-lexicon actionable additions are reported in unmappedClauses
    const unmappedA = diffAgainstScopeBaseline(base, 'Add an in-browser DICOM X-ray slice viewer.');
    expect(unmappedA.unmappedClauses.length).toBeGreaterThanOrEqual(1);
    expect(unmappedA.unmappedClauses[0]).toMatch(/DICOM X-ray slice viewer/i);

    const unmappedB = diffAgainstScopeBaseline(base, 'Add an MQTT temperature sensor telemetry stream.');
    expect(unmappedB.unmappedClauses.length).toBeGreaterThanOrEqual(1);

    // 2. Negative control: benign confirmation or greeting leaves unmappedClauses empty
    expect(diffAgainstScopeBaseline(base, 'Sounds good, thanks!').unmappedClauses).toHaveLength(0);
    expect(diffAgainstScopeBaseline(base, 'Confirmed contact form and March 12, 2027.').unmappedClauses).toHaveLength(0);
  });

  it('handles single-locked-date year-less confirmations and distinguishes WhatsApp/Drive transfers from feature additions', () => {
    // 1. Year-less exact month/day matches single locked baseline date, but differing month/day or ambiguous target flags
    const singleDateBase = createScopeBaseline(
      analyzeBriefRequest('Clinic website with booking. Launch April 4, 2027.'),
    );
    expect(diffAgainstScopeBaseline(singleDateBase, 'April 4 works great!').findings).toHaveLength(0);
    expect(diffAgainstScopeBaseline(singleDateBase, 'April 5 works great!').findings.some((f) => f.kind === 'changed_date')).toBe(true);

    const decBase = createScopeBaseline(
      analyzeBriefRequest('Clinic website with booking. Launch December 20, 2026.', {
        referenceDate: new Date(2026, 11, 1),
      }),
    );
    expect(
      diffAgainstScopeBaseline(decBase, 'Can we aim for January 5?', {
        referenceDate: new Date(2026, 11, 1),
      }).findings.some((f) => f.kind === 'changed_date'),
    ).toBe(true);

    // 2. Transfer channel vs widget button, and client asset handoff vs logo design request
    const portfolioBase = createScopeBaseline(
      analyzeBriefRequest('Portfolio website with photo gallery and contact form.'),
    );
    expect(
      diffAgainstScopeBaseline(portfolioBase, 'Please ping me updates on WhatsApp tomorrow.').hasCreep,
    ).toBe(false);
    expect(
      diffAgainstScopeBaseline(portfolioBase, 'Just sent over our logo PNG via Drive.').hasCreep,
    ).toBe(false);
    expect(
      diffAgainstScopeBaseline(portfolioBase, 'Please add WhatsApp chat to the site.').findings.some(
        (f) => f.kind === 'new_scope',
      ),
    ).toBe(true);
    expect(
      diffAgainstScopeBaseline(portfolioBase, 'Please design a new logo for the site.').findings.some(
        (f) => f.kind === 'new_scope',
      ),
    ).toBe(true);
  });

  it('handles negated old dates in Hinglish and English date replacement pivots', () => {
    const base = createScopeBaseline(
      analyzeBriefRequest('Ecommerce store with payments, deadline 20 March 2027.', {
        referenceDate: new Date('2026-12-18T12:00:00Z'),
      }),
    );
    const hinglishPivot = diffAgainstScopeBaseline(
      base,
      'Bhai 20 March nahi, 25 Jan 2027 tak launch karna padega ab, Republic Day sale hai.',
      { referenceDate: new Date('2026-12-18T12:00:00Z') },
    );
    expect(hinglishPivot.findings.some((f) => f.kind === 'changed_date')).toBe(true);
    expect(hinglishPivot.findings.find((f) => f.kind === 'changed_date')?.newItemText).toMatch(
      /25\s+Jan\s+2027/i,
    );

    const englishPivot = diffAgainstScopeBaseline(
      base,
      'Not March 20, ship Jan 25 2027 instead.',
      { referenceDate: new Date('2026-12-18T12:00:00Z') },
    );
    expect(englishPivot.findings.some((f) => f.kind === 'changed_date')).toBe(true);
  });

  it('does not let generic website mentions mask novel unmapped integration clauses', () => {
    const base = createScopeBaseline(
      analyzeBriefRequest('Brochure website with contact form and FAQ.'),
    );
    const iot = diffAgainstScopeBaseline(
      base,
      'Can the website ingest live IoT trailer temperature telemetry over MQTT?',
    );
    expect(iot.unmappedClauses.length).toBeGreaterThanOrEqual(1);

    const sync = diffAgainstScopeBaseline(
      base,
      'We need bidirectional HL7 FHIR synchronization with our local clinical workstation.',
    );
    expect(sync.unmappedClauses.length).toBeGreaterThanOrEqual(1);
  });
});
