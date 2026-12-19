import { describe, expect, it } from 'vitest';
import {
  analyzeBriefRequest,
  applyClientReply,
  resolveUncertainSplit,
} from './index.ts';

describe('Improvement 2: Messy-Chat Clause Splitter & Custom Vague Words', () => {
  it('strips WhatsApp timestamps and sender names while keeping exact raw quote spans', () => {
    const raw =
      '[12/12/2026, 9:41 PM] Rohan: need modern bakery site no blog launch friday\n12/12/26, 21:42 - Rohan: budget ₹40,000';
    const res = analyzeBriefRequest(raw);

    // Raw text in messages[0] must remain untouched and every span must slice verbatim from raw
    expect(res.messages[0].text).toBe(raw);
    for (const item of res.items) {
      if (item.span && item.quote) {
        expect(raw.slice(item.span.start, item.span.end)).toBe(item.quote);
      }
    }

    expect(
      res.items.some((i) => /blog/i.test(i.text) && i.scopeTag === 'Excluded'),
    ).toBe(true);
    expect(
      res.items.some((i) => i.key === 'budget' && i.status === 'Confirmed'),
    ).toBe(true);
  });

  it('splits run-on unpunctuated chat and marks split clauses visibly', () => {
    const raw = 'need modern bakery site no blog launch friday';
    const res = analyzeBriefRequest(raw);

    expect(res.coverage.length).toBeGreaterThanOrEqual(3);
    expect(res.coverage.some((c) => c.isSplitClause)).toBe(true);
    expect(
      res.items.some((i) => /blog/i.test(i.text) && i.scopeTag === 'Excluded'),
    ).toBe(true);
    expect(
      res.items.some((i) => /modern/i.test(i.text) && i.status === 'Unclear'),
    ).toBe(true);
    expect(
      res.items.some((i) => i.cardId === 'deadline' && /friday/i.test(i.quote ?? i.text)),
    ).toBe(true);
  });

  it('stops negation scope after a complete negated concept so "no login online ordering with upi" keeps UPI Included', () => {
    const raw = 'no login online ordering with upi';
    const res = analyzeBriefRequest(raw);

    const loginItem = res.items.find((i) => /login|account/i.test(i.text));
    const upiItem = res.items.find((i) => /upi|payment/i.test(i.text));

    expect(loginItem?.scopeTag).toBe('Excluded');
    expect(upiItem?.status).toBe('Confirmed');
    expect(upiItem?.scopeTag).toBe('Included');
  });

  it('keeps ambiguous cross-concept negations ("no login or online ordering", "no blog and upi") Unclear instead of guessing, while keeping same-concept pairs Excluded', () => {
    const ambig1 = analyzeBriefRequest('no login or online ordering');
    expect(ambig1.items.some((i) => i.status === 'Unclear')).toBe(true);
    expect(
      ambig1.items.some((i) => /online ordering/i.test(i.text) && i.scopeTag === 'Included'),
    ).toBe(false);

    const ambig2 = analyzeBriefRequest('no blog and upi');
    expect(ambig2.items.some((i) => i.status === 'Unclear')).toBe(true);
    expect(
      ambig2.items.some((i) => /upi/i.test(i.text) && i.scopeTag === 'Included'),
    ).toBe(false);

    const sameConcept = analyzeBriefRequest('no reviews or star ratings');
    expect(
      sameConcept.items.some((i) => i.status === 'Confirmed' && i.scopeTag === 'Excluded'),
    ).toBe(true);
  });

  it('flags custom vague words as Unclear with verbatim spans and respects negation ("not flashy")', () => {
    const raw = 'We want a flashy boutique website, not kitschy.';
    const res = analyzeBriefRequest(raw, {
      customVagueWords: ['flashy', 'kitschy'],
    });

    const flashyItem = res.items.find(
      (i) => i.status === 'Unclear' && /flashy/i.test(i.quote ?? i.text),
    );
    expect(flashyItem).toBeDefined();
    expect(flashyItem?.span).toBeDefined();
    expect(raw.slice(flashyItem!.span!.start, flashyItem!.span!.end).toLowerCase()).toBe(
      'flashy',
    );
    expect(
      res.items.some((i) => /kitschy/i.test(i.quote ?? i.text)),
    ).toBe(false);

    // Also works on client replies
    const replied = applyClientReply(res, 'Make the hero section punchy.', {
      customVagueWords: ['flashy', 'punchy'],
    });
    expect(
      replied.items.some((i) => i.status === 'Unclear' && /punchy/i.test(i.quote ?? i.text)),
    ).toBe(true);
  });

  it('keeps ambiguous cross-concept negation in a client reply as Unclear', () => {
    const base = analyzeBriefRequest('Build a bakery website.');
    const ambigReply = applyClientReply(base, 'no login or online ordering');
    expect(ambigReply.items.some((i) => i.status === 'Unclear')).toBe(true);
    expect(
      ambigReply.items.some((i) => /online ordering/i.test(i.text) && i.scopeTag === 'Included'),
    ).toBe(false);
  });

  it('evaluates 40 messy-chat messages (25 tuning + 15 held-out) across timestamps, run-ons, and negations', () => {
    interface MessyCase {
      id: string;
      split: 'tuning' | 'heldout';
      text: string;
      expectExcluded?: RegExp;
      expectIncluded?: RegExp;
      expectUnclear?: boolean;
      expectSplitClause?: boolean;
    }

    const cases: MessyCase[] = [
      // 25 tuning cases
      { id: 'MC-01', split: 'tuning', text: 'need modern bakery site no blog launch friday', expectExcluded: /blog/i, expectUnclear: true, expectSplitClause: true },
      { id: 'MC-02', split: 'tuning', text: 'no login online ordering with upi', expectExcluded: /login|account/i, expectIncluded: /upi|payment/i, expectSplitClause: true },
      { id: 'MC-03', split: 'tuning', text: '[12/12/2026, 9:41 PM] Rohan: salon site no blog booking form', expectExcluded: /blog/i, expectIncluded: /booking/i, expectSplitClause: true },
      { id: 'MC-04', split: 'tuning', text: '12/12/26, 21:42 - Client: dental clinic site budget ₹40,000', expectIncluded: /40,000/i },
      { id: 'MC-05', split: 'tuning', text: 'no login or online ordering', expectUnclear: true },
      { id: 'MC-06', split: 'tuning', text: 'no blog and upi', expectUnclear: true },
      { id: 'MC-07', split: 'tuning', text: 'no reviews or star ratings', expectExcluded: /review|rating/i },
      { id: 'MC-08', split: 'tuning', text: 'need bakery website skip blog online ordering with upi', expectExcluded: /blog/i, expectIncluded: /upi|payment/i, expectSplitClause: true },
      { id: 'MC-09', split: 'tuning', text: 'photography portfolio no analytics photo gallery launch 15 Jan 2027', expectExcluded: /analytics/i, expectIncluded: /gallery/i, expectSplitClause: true },
      { id: 'MC-10', split: 'tuning', text: 'saas landing page skip live chat contact form', expectExcluded: /chat/i, expectIncluded: /contact/i, expectSplitClause: true },
      { id: 'MC-11', split: 'tuning', text: 'tutoring website without login contact form', expectExcluded: /login|account/i, expectIncluded: /contact/i, expectSplitClause: true },
      { id: 'MC-12', split: 'tuning', text: 'online store no ads payment gateway phase 2 blog', expectExcluded: /ad/i, expectIncluded: /payment/i, expectSplitClause: true },
      { id: 'MC-13', split: 'tuning', text: 'cafe website sleek look no reviews', expectExcluded: /review/i, expectUnclear: true, expectSplitClause: true },
      { id: 'MC-14', split: 'tuning', text: 'gym site without analytics online booking', expectExcluded: /analytics/i, expectIncluded: /booking/i, expectSplitClause: true },
      { id: 'MC-15', split: 'tuning', text: 'need clinic site launch soon', expectUnclear: true },
      { id: 'MC-16', split: 'tuning', text: '2026-12-17 10:00 - Priya: law firm site contact form no blog', expectExcluded: /blog/i, expectIncluded: /contact/i, expectSplitClause: true },
      { id: 'MC-17', split: 'tuning', text: 'florist shop site skip social media photo gallery', expectExcluded: /social/i, expectIncluded: /gallery/i, expectSplitClause: true },
      { id: 'MC-18', split: 'tuning', text: 'need auto repair site no live chat appointment booking', expectExcluded: /chat/i, expectIncluded: /booking/i, expectSplitClause: true },
      { id: 'MC-19', split: 'tuning', text: 'real estate website photo gallery no login', expectExcluded: /login|account/i, expectIncluded: /gallery/i, expectSplitClause: true },
      { id: 'MC-20', split: 'tuning', text: 'no analytics or payment gateway', expectUnclear: true },
      { id: 'MC-21', split: 'tuning', text: 'bakery site simple design', expectUnclear: true },
      { id: 'MC-22', split: 'tuning', text: 'vet clinic site no chatbot appointment booking budget ₹30,000', expectExcluded: /chat/i, expectIncluded: /booking/i, expectSplitClause: true },
      { id: 'MC-23', split: 'tuning', text: 'architecture portfolio without blog contact form', expectExcluded: /blog/i, expectIncluded: /contact/i, expectSplitClause: true },
      { id: 'MC-24', split: 'tuning', text: 'nonprofit website no ads online payments', expectExcluded: /ad/i, expectIncluded: /payment/i, expectSplitClause: true },
      { id: 'MC-25', split: 'tuning', text: 'bakery site skip reviews online ordering with upi', expectExcluded: /review/i, expectIncluded: /upi|payment/i, expectSplitClause: true },

      // 15 held-out cases
      { id: 'MC-H01', split: 'heldout', text: '[18/12/2026, 11:05 AM] Kabir: yoga studio site no login booking form launch 20 Feb 2027', expectExcluded: /login|account/i, expectIncluded: /booking/i, expectSplitClause: true },
      { id: 'MC-H02', split: 'heldout', text: 'music school website skip blog contact form', expectExcluded: /blog/i, expectIncluded: /contact/i, expectSplitClause: true },
      { id: 'MC-H03', split: 'heldout', text: 'no analytics photo gallery with contact form', expectExcluded: /analytics/i, expectIncluded: /gallery/i, expectSplitClause: true },
      { id: 'MC-H04', split: 'heldout', text: 'no reviews or booking', expectUnclear: true },
      { id: 'MC-H05', split: 'heldout', text: '18/12/26, 09:30 - Meera: jewellery store site no blog online ordering with upi', expectExcluded: /blog/i, expectIncluded: /upi|payment/i, expectSplitClause: true },
      { id: 'MC-H06', split: 'heldout', text: 'coaching centre website skip analytics contact form', expectExcluded: /analytics/i, expectIncluded: /contact/i, expectSplitClause: true },
      { id: 'MC-H07', split: 'heldout', text: 'pet grooming site modern look', expectUnclear: true },
      { id: 'MC-H08', split: 'heldout', text: 'restaurant site no live chat menu page', expectExcluded: /chat/i, expectSplitClause: true },
      { id: 'MC-H09', split: 'heldout', text: 'no chatbot online ordering with upi', expectExcluded: /chat/i, expectIncluded: /upi|payment/i, expectSplitClause: true },
      { id: 'MC-H10', split: 'heldout', text: 'boutique store without reviews photo gallery', expectExcluded: /review/i, expectIncluded: /gallery/i, expectSplitClause: true },
      { id: 'MC-H11', split: 'heldout', text: 'no social media or contact form', expectUnclear: true },
      { id: 'MC-H12', split: 'heldout', text: 'dental clinic site asap launch', expectUnclear: true },
      { id: 'MC-H13', split: 'heldout', text: 'travel agency website no ads booking system budget ₹50,000', expectExcluded: /ad/i, expectIncluded: /booking/i, expectSplitClause: true },
      { id: 'MC-H14', split: 'heldout', text: 'interior design portfolio no blog photo gallery', expectExcluded: /blog/i, expectIncluded: /gallery/i, expectSplitClause: true },
      { id: 'MC-H15', split: 'heldout', text: 'craft shop website skip analytics online payments', expectExcluded: /analytics/i, expectIncluded: /payment/i, expectSplitClause: true },
    ];

    let tuningPassed = 0;
    let heldoutPassed = 0;
    const failures: string[] = [];

    for (const c of cases) {
      const res = analyzeBriefRequest(c.text);
      let ok = true;
      if (c.expectExcluded && !res.items.some((i) => i.scopeTag === 'Excluded' && c.expectExcluded!.test(i.text))) {
        ok = false;
      }
      if (c.expectIncluded && !res.items.some((i) => i.status === 'Confirmed' && i.scopeTag === 'Included' && c.expectIncluded!.test(i.text))) {
        ok = false;
      }
      if (c.expectUnclear && !res.items.some((i) => i.status === 'Unclear')) {
        ok = false;
      }
      if (c.expectSplitClause && !res.coverage.some((seg) => seg.isSplitClause)) {
        ok = false;
      }
      if (ok) {
        if (c.split === 'tuning') tuningPassed += 1;
        else heldoutPassed += 1;
      } else {
        failures.push(c.id);
      }
    }

    console.info(
      `[MESSY-CHAT 40] Tuning=${tuningPassed}/25 Heldout=${heldoutPassed}/15 Failures=[${failures.join(',')}]`,
    );
    expect(tuningPassed).toBe(25);
    expect(heldoutPassed).toBe(15);
  });

  it('splits "make it" boundaries cleanly without splitting inside "not" and keeps invalid dates Unclear', () => {
    const input =
      "Need a website to sell drawings make it creative as it's for art or keep it simple launch by 31/2/27";
    const res = analyzeBriefRequest(input);
    const texts = res.coverage.map((c) => c.text);

    expect(texts).toEqual([
      'Need a website to sell drawings',
      "make it creative as it's for art or keep it simple",
      'launch by 31/2/27',
    ]);
    expect(res.items.some((i) => i.cardId === 'deadline' && i.status === 'Unclear' && i.quote === '31/2/27')).toBe(true);

    // Ensure "no\b" does not split inside words starting with "no" like "now" or "not"
    const notSplit = analyzeBriefRequest('Build a clinic site not too expensive');
    expect(notSplit.coverage.map((s) => s.text)).toEqual(['Build a clinic site not too expensive']);
  });

  it('preserves section/exclusion labels, handles extended negation termination, deduplicates overlapping custom vague words, auto-resolves uncertain_split replies, and avoids O(N^2) slowdown on repeated clauses', () => {
    // 1. Section & exclusion prefixes must not be stripped as chat sender names
    const labelled = analyzeBriefRequest(
      'Excluded: blog\nOut of scope: login\nPhase two: booking calendar',
    );
    expect(labelled.items.some((i) => i.key === 'blog' && i.scopeTag === 'Excluded')).toBe(true);
    expect(labelled.items.some((i) => i.key === 'auth' && i.scopeTag === 'Excluded')).toBe(true);
    expect(labelled.items.some((i) => i.key === 'booking' && i.scopeTag === 'Deferred')).toBe(true);

    // 2. Extended negation termination nouns & verbs
    const term = analyzeBriefRequest("don't want booking online ordering");
    expect(term.items.some((i) => i.key === 'booking' && i.scopeTag === 'Excluded')).toBe(true);
    expect(term.items.some((i) => i.key === 'payments' && i.scopeTag === 'Included')).toBe(true);

    // 3. Built-in vague term "flashy" + custom "flashy" emits no duplicate, and "not punchy, keep it punchy" catches 2nd occurrence
    const vagueRes = analyzeBriefRequest('Make it flashy and not punchy, keep it punchy', {
      customVagueWords: ['flashy', 'punchy'],
    });
    expect(vagueRes.items.filter((i) => /flashy/i.test(i.quote ?? i.text))).toHaveLength(1);
    expect(vagueRes.items.some((i) => /punchy/i.test(i.quote ?? i.text) && i.status === 'Unclear')).toBe(true);

    // 4. Uncertain split auto-resolves once a reply answers all split features; chat-noise reply lines are ignored
    const splitBase = analyzeBriefRequest('Website. No login and online ordering');
    expect(splitBase.items.some((i) => i.key?.startsWith('uncertain_split:'))).toBe(true);
    const clarified = applyClientReply(
      splitBase,
      '<Media omitted>\nNo login, include online ordering',
    );
    expect(clarified.items.some((i) => i.key?.startsWith('uncertain_split:'))).toBe(false);
    expect(clarified.items.some((i) => i.key === 'auth' && i.scopeTag === 'Excluded')).toBe(true);
    expect(clarified.items.some((i) => i.key === 'payments' && i.scopeTag === 'Included')).toBe(true);

    // 5. P7 repeated-clause linear-time scaling guard (compare N vs 4N ratio, immune to CPU speed)
    const buildRunon = (n: number) => `${'no login '.repeat(n)}${'and '.repeat(Math.floor(n / 2))}contact form`;
    // Warm up JIT
    analyzeBriefRequest(buildRunon(200));
    const tSmall = performance.now();
    analyzeBriefRequest(buildRunon(500));
    const smallMs = Math.max(performance.now() - tSmall, 1);
    const tLarge = performance.now();
    const hugeRes = analyzeBriefRequest(buildRunon(2000));
    const largeMs = performance.now() - tLarge;
    expect(hugeRes.items.some((i) => i.key === 'auth' && i.scopeTag === 'Excluded')).toBe(true);
    // O(N) grows ~4x when input grows 4x; O(N^2) grows ~16x+
    expect(largeMs / smallMs).toBeLessThan(9);
  });

  it('resolves an uncertain negation split when the user clicks "Treat as one clause"', () => {
    const splitBase = analyzeBriefRequest('Bakery website. No login and online ordering');
    const uncertainSeg = splitBase.coverage.find((s) => s.uncertainSplit);
    expect(uncertainSeg).toBeDefined();

    const resolved = resolveUncertainSplit(splitBase, uncertainSeg!.id);
    expect(resolved.items.some((i) => i.key?.startsWith('uncertain_split:'))).toBe(false);
    expect(resolved.items.some((i) => i.key === 'auth' && i.scopeTag === 'Excluded')).toBe(true);
    expect(resolved.items.some((i) => i.key === 'payments' && i.scopeTag === 'Excluded')).toBe(true);
    const resolvedSeg = resolved.coverage.find((s) => s.id === uncertainSeg!.id);
    expect(resolvedSeg?.uncertainSplit).toBe(false);
    expect(resolvedSeg?.status).toBe('Excluded');
    expect(
      resolved.questions.some((q) => /ambiguous negation scope/i.test(q.prompt)),
    ).toBe(false);
  });
});
