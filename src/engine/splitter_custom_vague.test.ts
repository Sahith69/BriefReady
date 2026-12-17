import { describe, expect, it } from 'vitest';
import { analyzeBriefRequest, applyClientReply } from './index.ts';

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

  it('handles Hinglish exclusions, vague terms, and vague acknowledgements without bleeding negation', () => {
    const raw = '[17/12/2026, 8:15 PM] Rohan: need bakery website blog nahi chahiye upi chahiye mast look';
    const res = analyzeBriefRequest(raw);

    const blog = res.items.find((i) => i.key === 'blog');
    const upi = res.items.find((i) => i.key === 'payments');
    const mast = res.items.find((i) => i.status === 'Unclear' && /mast/i.test(i.quote ?? i.text));

    expect(blog?.scopeTag).toBe('Excluded');
    expect(upi?.status).toBe('Confirmed');
    expect(upi?.scopeTag).toBe('Included');
    expect(mast).toBeDefined();

    // Respects negation on Hinglish vague terms ("not mast")
    const negRes = analyzeBriefRequest('need bakery website not mast with upi');
    expect(negRes.items.some((i) => /mast/i.test(i.quote ?? i.text))).toBe(false);

    // Ignores Hinglish vague reply acknowledgements
    const r1 = applyClientReply(res, 'theek hai');
    expect(r1.lastReplyOutcome?.ignoredAsVague).toBe(true);
  });
});
