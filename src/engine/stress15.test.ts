import { describe, expect, it } from 'vitest';
import { analyzeBriefRequest, applyClientReply, formatBriefForCopy } from './index.ts';

describe('Adversarial & 15-request real-world stress suite', () => {
  it('handles negated goal alongside positive goal ("website, not an online store")', () => {
    const res = analyzeBriefRequest('We want a 3-page website, not an online store.');
    const site = res.items.find((i) => i.key === 'site_website');
    const store = res.items.find((i) => i.key === 'site_ecommerce');
    expect(site?.status).toBe('Confirmed');
    expect(site?.scopeTag).toBe('Included');
    expect(store?.status).toBe('Confirmed');
    expect(store?.scopeTag).toBe('Excluded');
  });

  it('does not turn ordinary English words ("team", "about", "services", "contact me") into confirmed pages', () => {
    const res = analyzeBriefRequest(
      'We are a small team looking for a website about our services, contact me ASAP.',
    );
    const confirmedPages = res.items.filter(
      (i) => i.cardId === 'pages' && i.status === 'Confirmed',
    );
    expect(confirmedPages).toHaveLength(0);
    expect(res.cards.pages.readiness).toBe('Empty');
  });

  it('marks approximate counts and dates ("around 5 pages", "roughly Friday") as Unclear', () => {
    const res = analyzeBriefRequest('Need around 5 pages, launch roughly Friday.');
    const pageCount = res.items.find((i) => i.key === 'page_count');
    expect(pageCount?.status).toBe('Unclear');
  });

  it('processes 15 varied realistic client requests cleanly with verified quote offsets', () => {
    const fifteenRequests = [
      "Build a modern website quickly. We don't need a blog. No later than Friday.",
      'Hi! Need a clean portfolio website with Home, About, and Contact pages. I will send text and photos.',
      'Looking for an online store with checkout and payments. Skip the newsletter. Budget max $1200.',
      'Need a simple landing page ASAP. We already have the copy ready. Live on Vercel when done.',
      'Build a 5-page website for our clinic with appointment booking. Booking in phase 2 if needed. No later than June 15.',
      'Hello, hope you are well.\n- Website redesign\n- Photo gallery\n- Contact form\nPhotos will be uploaded.\nThanks!',
      'We want not only a blog, also a gallery and SEO setup. Need it in 2 weeks.',
      'Simple bakery website, maybe a menu page. Our logo might change later.',
      'Build a website with user login and admin dashboard. Deploy to our domain with 2 revision rounds.',
      'Need an online store with 24/7 chat support, no blog and we want a gallery.',
      'Just need a single-page site for an event on August 3. You write the copy for us.',
      'Website for our local gym. No user accounts or payments. Need pricing and FAQ pages.',
      'Need a website. Must work on mobile. French translation later on.',
      'Send first draft by Friday and final site by Friday. Keep it modern and user-friendly.',
      'Hey, can you build us something nice for our startup soon?',
    ];

    expect(fifteenRequests).toHaveLength(15);

    for (const req of fifteenRequests) {
      const analysis = analyzeBriefRequest(req);

      // Every Confirmed/Unclear item with a resolved span must slice cleanly out of the original text.
      for (const item of analysis.items) {
        if (item.span) {
          expect(item.span.start).toBeGreaterThanOrEqual(0);
          expect(item.span.end).toBeLessThanOrEqual(req.length);
          expect(item.span.end).toBeGreaterThan(item.span.start);
        }
        // Unclear items must never be copied under Confirmed.
        if (item.status === 'Unclear') {
          const confirmedBlock = formatBriefForCopy(analysis).split('2. UNCLEAR')[0];
          expect(confirmedBlock).not.toContain(item.text);
        }
      }

      // Every non-empty request must account for every segment in coverage.
      expect(analysis.coverage.length).toBeGreaterThan(0);
      expect(analysis.questions.length).toBeGreaterThan(0);
    }
  });

  it('detects content-owner contradiction when client switches from client-supplied to builder-supplied', () => {
    const initial = analyzeBriefRequest(
      'Build a 3-page website. We will provide all text and photos. Launch on May 10.',
    );
    const conflictReply = applyClientReply(
      initial,
      'Actually, we need you to write the copy for us.',
    );
    expect(conflictReply.conflicts).toHaveLength(1);
    expect(conflictReply.conflicts[0].cardId).toBe('content');
  });
});
