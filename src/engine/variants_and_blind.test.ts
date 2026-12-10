import { describe, expect, it } from 'vitest';
import { analyzeBriefRequest, formatBriefForCopy } from './index.ts';

describe('Variant generality & shop false-positive traps', () => {
  describe('Close variants of negation, idioms, and uncertainty', () => {
    it('does not falsely exclude "Do not forget the footer."', () => {
      const res = analyzeBriefRequest('Build a website. Do not forget the footer.');
      const excluded = res.items.filter((i) => i.scopeTag === 'Excluded');
      expect(excluded).toHaveLength(0);
    });

    it('includes contact form on "Don\'t miss the contact form."', () => {
      const res = analyzeBriefRequest("Don't miss the contact form.");
      const form = res.items.find((i) => i.key === 'contact_form');
      expect(form?.status).toBe('Confirmed');
      expect(form?.scopeTag).toBe('Included');
    });

    it('includes login on "Please don\'t skip the login."', () => {
      const res = analyzeBriefRequest("Please don't skip the login.");
      const auth = res.items.find((i) => i.key === 'auth');
      expect(auth?.status).toBe('Confirmed');
      expect(auth?.scopeTag).toBe('Included');
    });

    it('confirms 3 pages on "No worries, we need 3 pages."', () => {
      const res = analyzeBriefRequest('No worries, we need 3 pages.');
      const pages = res.items.find((i) => i.key === 'page_count');
      expect(pages?.status).toBe('Confirmed');
      expect(pages?.scopeTag).toBe('Included');
    });

    it('excludes blog on "No thanks to a blog."', () => {
      const res = analyzeBriefRequest('Build a website. No thanks to a blog.');
      const blog = res.items.find((i) => i.key === 'blog');
      expect(blog?.status).toBe('Confirmed');
      expect(blog?.scopeTag).toBe('Excluded');
    });

    it('includes logo on "Without question we need a logo."', () => {
      const res = analyzeBriefRequest('Without question we need a logo.');
      const logo = res.items.find((i) => i.key === 'logo');
      expect(logo?.status).toBe('Confirmed');
      expect(logo?.scopeTag).toBe('Included');
    });

    it('keeps "Maybe add a store." and "Maybe we need a booking page." as Unclear', () => {
      const storeRes = analyzeBriefRequest('Maybe add a store.');
      const storeItem = storeRes.items.find((i) => i.key === 'site_ecommerce');
      expect(storeItem?.status).toBe('Unclear');

      const bookingRes = analyzeBriefRequest('Maybe we need a booking page.');
      const bookingItem = bookingRes.items.find((i) => i.key === 'booking');
      expect(bookingItem?.status).toBe('Unclear');
    });

    it('treats "Not later than the 12th." as a firm Included deadline, not Excluded or Deferred', () => {
      const res = analyzeBriefRequest('Not later than the 12th.');
      const cap = res.items.find((i) => i.key === 'deadline_cap');
      expect(cap?.status).toBe('Confirmed');
      expect(cap?.scopeTag).toBe('Included');
    });
  });

  describe('"shop" over-trigger traps', () => {
    it('does not treat "workshop" as an e-commerce store', () => {
      const res = analyzeBriefRequest('Build a website for our carpentry workshop.');
      expect(res.items.find((i) => i.key === 'site_ecommerce')).toBeUndefined();
      expect(res.items.find((i) => i.key === 'site_website')?.status).toBe('Confirmed');
    });

    it('does not treat verb "I shop online daily" as an e-commerce store deliverable', () => {
      const res = analyzeBriefRequest(
        'I shop online daily and want a simple portfolio website.',
      );
      expect(res.items.find((i) => i.key === 'site_ecommerce')).toBeUndefined();
      expect(res.items.find((i) => i.key === 'site_portfolio')?.status).toBe('Confirmed');
    });

    it('treats "coffee shop website" as a business website, not an e-commerce store feature', () => {
      const res = analyzeBriefRequest(
        'Need a coffee shop website with menu page and opening hours.',
      );
      expect(res.items.find((i) => i.key === 'site_ecommerce')).toBeUndefined();
      expect(res.items.find((i) => i.key === 'site_website')?.status).toBe('Confirmed');
    });
  });
});

describe('Blind batch: 12 unseen realistic client requests', () => {
  const blindRequests = [
    {
      id: 'b1-cafe-casual',
      text: 'Hey! Need a website for my pizza shop. Nothing fancy, just Home and Menu pages. Exclude online ordering.',
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'site_ecommerce')).toBeUndefined();
        expect(res.items.find((i) => i.key === 'site_website')?.status).toBe('Confirmed');
      },
    },
    {
      id: 'b2-not-ready-content',
      text: 'Can you build a 4-page site by next Monday? Our copy is not ready yet so photos will be shared later.',
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'page_count')?.status).toBe('Confirmed');
        expect(res.cards.content.readiness).not.toBe('Settled');
        expect(res.cards.deadline.readiness).toBe('Stated, not ready');
      },
    },
    {
      id: 'b3-no-accounts-only-form',
      text: "We won't need user accounts or a CMS, just a clean contact form and SEO.",
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Excluded');
        expect(res.items.find((i) => i.key === 'cms')?.scopeTag).toBe('Excluded');
        expect(res.items.find((i) => i.key === 'contact_form')?.scopeTag).toBe('Included');
        expect(res.items.find((i) => i.key === 'seo')?.scopeTag).toBe('Included');
      },
    },
    {
      id: 'b4-either-or-unclear',
      text: 'Looking for an online store, either Shopify or custom build, budget around $800.',
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'site_ecommerce')?.status).toBe('Confirmed');
        expect(res.items.find((i) => i.key === 'budget')?.status).toBe('Unclear');
      },
    },
    {
      id: 'b5-no-sooner-negative-idiom',
      text: "Please don't omit the gallery. Also no need for newsletter signup.",
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'gallery')?.scopeTag).toBe('Included');
        expect(res.items.find((i) => i.key === 'newsletter')?.scopeTag).toBe('Excluded');
      },
    },
    {
      id: 'b6-unconfirmed-domain-revisions',
      text: 'Build a landing page. Two rounds of revisions included. Live on our domain when approved.',
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'site_landing')?.status).toBe('Confirmed');
        expect(res.cards.done.readiness).toBe('Settled');
      },
    },
    {
      id: 'b7-deferred-later-word',
      text: 'Start with Home and Services pages. Leave payments for later and save user login for v2.',
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'payments')?.scopeTag).toBe('Deferred');
        expect(res.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Deferred');
      },
    },
    {
      id: 'b8-hard-date-month-first',
      text: 'Website for dental clinic. Need booking by July 4. Client provides all text and images.',
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'deadline_date')?.status).toBe('Confirmed');
        expect(res.items.find((i) => i.key === 'content_owner')?.status).toBe('Confirmed');
        expect(res.cards.deadline.readiness).toBe('Settled');
      },
    },
    {
      id: 'b9-no-extra-features-phrase',
      text: 'Single-page portfolio site. No extra features, just crisp layout and contact form.',
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'page_count')?.status).toBe('Confirmed');
        expect(res.items.find((i) => i.key === 'contact_form')?.scopeTag).toBe('Included');
      },
    },
    {
      id: 'b10-unclear-if-budget-allows',
      text: 'Need a 6-page company site. Add Spanish translation if budget allows.',
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'page_count')?.status).toBe('Confirmed');
        expect(res.items.find((i) => i.key === 'multilingual')?.status).toBe('Unclear');
      },
    },
    {
      id: 'b11-mixed-bullets-real',
      text: [
        'Hi team,',
        'Need an e-commerce store quickly:',
        '- Online payments',
        '- Admin dashboard',
        '- No blog please',
        'Finish before the 20th.',
      ].join('\n'),
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'site_ecommerce')?.scopeTag).toBe('Included');
        expect(res.items.find((i) => i.key === 'payments')?.scopeTag).toBe('Included');
        expect(res.items.find((i) => i.key === 'admin')?.scopeTag).toBe('Included');
        expect(res.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
        expect(res.items.find((i) => i.key === 'deadline_cap')?.scopeTag).toBe('Included');
      },
    },
    {
      id: 'b12-nothing-stated-chat',
      text: 'Hey bro need something super sleek and user-friendly for my new startup asap thanks',
      check: (res: ReturnType<typeof analyzeBriefRequest>) => {
        expect(res.items.find((i) => i.key === 'vague:sleek')?.status).toBe('Unclear');
        expect(res.items.find((i) => i.key === 'vague:user-friendly')?.status).toBe('Unclear');
        expect(res.items.find((i) => i.key === 'vague:asap')?.status).toBe('Unclear');
        expect(res.cards.pages.readiness).toBe('Empty');
      },
    },
  ];

  for (const sample of blindRequests) {
    it(`handles blind case ${sample.id} and proves zero invented quotes`, () => {
      const res = analyzeBriefRequest(sample.text);
      sample.check(res);

      // Permanent "nothing invented" invariant across every blind request:
      for (const item of res.items) {
        if (item.status === 'Missing') {
          continue;
        }
        expect(item.quote).toBeTruthy();
        if (item.span) {
          const slice = sample.text.slice(item.span.start, item.span.end);
          expect(slice.toLowerCase().replace(/\s+/g, ' ')).toBe(
            item.quote!.toLowerCase().replace(/\s+/g, ' '),
          );
        }
      }
      expect(formatBriefForCopy(res)).toContain('To be confirmed');
    });
  }
});
