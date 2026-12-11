import { describe, expect, it } from 'vitest';
import {
  SAMPLE_REQUESTS,
  analyzeBriefRequest,
  applyClientReply,
  formatBriefForCopy,
  setCardBuilderGuess,
} from './index.ts';

describe('Independent Spec Audit Suite (locked expectations)', () => {
  describe('1. Core examples', () => {
    it('handles "Build a modern website quickly. We don\'t need a blog. No later than Friday."', () => {
      const res = analyzeBriefRequest(
        "Build a modern website quickly. We don't need a blog. No later than Friday.",
      );
      const site = res.items.find((i) => i.key === 'site_website');
      expect(site?.status).toBe('Confirmed');
      expect(site?.scopeTag).toBe('Included');

      expect(res.items.find((i) => i.key === 'vague:modern')?.status).toBe('Unclear');
      expect(res.items.find((i) => i.key === 'vague:quickly')?.status).toBe('Unclear');
      expect(res.coverage[0].status).toBe('Confirmed + Unclear wording');

      const blog = res.items.find((i) => i.key === 'blog');
      expect(blog?.status).toBe('Confirmed');
      expect(blog?.scopeTag).toBe('Excluded');

      const cap = res.items.find((i) => i.key === 'deadline_cap');
      expect(cap?.status).toBe('Confirmed');
      expect(cap?.scopeTag).not.toBe('Deferred');
      expect(res.items.find((i) => i.key === 'deadline_date')?.status).toBe('Unclear');
      expect(res.questions.some((q) => q.cardId === 'deadline')).toBe(true);
    });

    it('includes blog for "We want a gallery, not only a blog."', () => {
      const res = analyzeBriefRequest('We want a gallery, not only a blog.');
      const blog = res.items.find((i) => i.key === 'blog');
      expect(blog?.status).toBe('Confirmed');
      expect(blog?.scopeTag).toBe('Included');
    });

    it('marks payments as Deferred for "Phase 2: add payments."', () => {
      const res = analyzeBriefRequest('Phase 2: add payments.');
      const payments = res.items.find((i) => i.key === 'payments');
      expect(payments?.status).toBe('Confirmed');
      expect(payments?.scopeTag).toBe('Deferred');
    });

    it('marks shop as Unclear for "Maybe add a shop."', () => {
      const res = analyzeBriefRequest('Maybe add a shop.');
      const shop = res.items.find(
        (i) => i.cardId === 'goal' || i.cardId === 'features',
      );
      expect(shop).toBeDefined();
      expect(shop?.status).toBe('Unclear');
      expect(shop?.quote?.toLowerCase()).toContain('shop');
    });

    it('does not read "24/7" or "phase 2" as a date or page count in "We need 24/7 support, and a phase 2."', () => {
      const res = analyzeBriefRequest('We need 24/7 support, and a phase 2.');
      expect(res.items.find((i) => i.key === 'page_count')).toBeUndefined();
      expect(res.items.find((i) => i.key === 'deadline_date')).toBeUndefined();
      expect(res.items.find((i) => i.key === 'deadline_cap')).toBeUndefined();
    });
  });

  describe('2. Negation traps', () => {
    it('treats "Don\'t forget the contact form." as Included, not Excluded', () => {
      const res = analyzeBriefRequest("Don't forget the contact form.");
      const form = res.items.find((i) => i.key === 'contact_form');
      expect(form?.status).toBe('Confirmed');
      expect(form?.scopeTag).toBe('Included');
    });

    it('treats "No problem, we need 4 pages." as Confirmed 4 pages, not Excluded', () => {
      const res = analyzeBriefRequest('No problem, we need 4 pages.');
      const pages = res.items.find((i) => i.key === 'page_count');
      expect(pages?.status).toBe('Confirmed');
      expect(pages?.scopeTag).toBe('Included');
    });

    it('treats "We don\'t need a blog, but we want a gallery." as Blog Excluded, Gallery Included', () => {
      const res = analyzeBriefRequest("We don't need a blog, but we want a gallery.");
      const blog = res.items.find((i) => i.key === 'blog');
      const gallery = res.items.find((i) => i.key === 'gallery');
      expect(blog?.status).toBe('Confirmed');
      expect(blog?.scopeTag).toBe('Excluded');
      expect(gallery?.status).toBe('Confirmed');
      expect(gallery?.scopeTag).toBe('Included');
    });

    it('treats "Without a doubt we need a logo." as Logo Included, not Excluded', () => {
      const res = analyzeBriefRequest('Without a doubt we need a logo.');
      const logo = res.items.find(
        (i) => i.quote?.toLowerCase().includes('logo') || i.text.toLowerCase().includes('logo'),
      );
      expect(logo?.status).toBe('Confirmed');
      expect(logo?.scopeTag).toBe('Included');
    });

    it('treats "No later than the 5th." as a firm deadline, not Excluded or Deferred', () => {
      const res = analyzeBriefRequest('No later than the 5th.');
      const cap = res.items.find((i) => i.key === 'deadline_cap' || i.key === 'deadline_date');
      expect(cap?.status).toBe('Confirmed');
      expect(cap?.scopeTag).toBe('Included');
    });
  });

  describe('3. Nothing invented check', () => {
    it('verifies every quote in every sample exists verbatim (ignoring case/curly-whitespace) in source text', () => {
      const allTexts = [
        ...SAMPLE_REQUESTS.map((s) => s.requestText),
        "Build a modern website quickly. We don't need a blog. No later than Friday.",
        'We want a gallery, not only a blog.',
        'Phase 2: add payments.',
        "Don't forget the contact form.",
        'Without a doubt we need a logo.',
      ];

      for (const text of allTexts) {
        const res = analyzeBriefRequest(text);
        for (const item of res.items) {
          if (item.status === 'Missing') {
            continue;
          }
          expect(item.quote).toBeTruthy();
          if (item.span) {
            const slice = text.slice(item.span.start, item.span.end);
            expect(slice.length).toBeGreaterThan(0);
            expect(slice.toLowerCase().replace(/\s+/g, ' ').replace(/\u2019/g, "'")).toBe(
              item.quote!.toLowerCase().replace(/\s+/g, ' ').replace(/\u2019/g, "'"),
            );
          } else {
            expect(item.status).toBe('Unclear');
            expect((item.ambiguousMatches?.length ?? 0) > 1).toBe(true);
          }
        }
      }
    });
  });

  describe('4. Coverage and structure', () => {
    it('shows "Hi, hope you\'re well!" as No requirement found', () => {
      const res = analyzeBriefRequest("Hi, hope you're well!\nBuild a website.");
      expect(res.coverage[0].status).toBe('No requirement found');
    });

    it('shows "No payments" in paragraph 3 of a 3-paragraph message as Excluded', () => {
      const msg = [
        'Hi, we are opening a bakery next month.',
        '',
        'We want a clean showcase website with Home and Menu pages.',
        '',
        'No payments needed.',
      ].join('\n');
      const res = analyzeBriefRequest(msg);
      const payments = res.items.find((i) => i.key === 'payments');
      expect(payments?.status).toBe('Confirmed');
      expect(payments?.scopeTag).toBe('Excluded');
      expect(res.coverage.find((c) => c.text.includes('No payments'))?.status).toBe('Excluded');
    });

    it('handles -, *, and 1. bullets each as their own line', () => {
      const msg = '- Home page\n* Contact form\n1. No blog';
      const res = analyzeBriefRequest(msg);
      expect(res.coverage).toHaveLength(3);
      expect(res.coverage.every((c) => c.isBullet)).toBe(true);
    });

    it('holds repeated "simple" in "Make it simple. The checkout should be simple too." as Unclear with multiple matches', () => {
      const res = analyzeBriefRequest('Make it simple. The checkout should be simple too.');
      const simpleItems = res.items.filter((i) => i.key === 'vague:simple');
      expect(simpleItems.length).toBeGreaterThanOrEqual(1);
      expect(simpleItems.every((i) => i.status === 'Unclear')).toBe(true);
      expect(
        simpleItems.some((i) => (i.ambiguousMatches?.length ?? 0) === 2 && !i.span),
      ).toBe(true);
    });

    it('highlights exact text despite curly quotes and double spaces', () => {
      const msg = 'We\u2019ll  send  the  copy  and \u201Cphotos\u201D.';
      const res = analyzeBriefRequest(msg);
      const owner = res.items.find((i) => i.key === 'content_owner');
      expect(owner?.status).toBe('Confirmed');
      expect(owner?.span).toBeDefined();
      expect(msg.slice(owner!.span!.start, owner!.span!.end)).toContain('We\u2019ll  send');
    });
  });

  describe('5. Replies', () => {
    it('changes nothing for "Sounds good, thanks!"', () => {
      const base = analyzeBriefRequest('Build a modern website quickly.');
      const after = applyClientReply(base, 'Sounds good, thanks!');
      expect(after.lastReplyOutcome?.ignoredAsVague).toBe(true);
      expect(after.lastReplyOutcome?.resolvedItemIds).toHaveLength(0);
    });

    it('does not reject "Sounds good, but add a blog." and extracts blog', () => {
      const base = analyzeBriefRequest('Build a website.');
      const after = applyClientReply(base, 'Sounds good, but add a blog.');
      expect(after.lastReplyOutcome?.ignoredAsVague).toBe(false);
      const blog = after.items.find((i) => i.key === 'blog');
      expect(blog?.status).toBe('Confirmed');
      expect(blog?.scopeTag).toBe('Included');
      expect(blog?.sourceMessageId).toBe('reply-1');
    });

    it('resolves open items with quotes on "1A, 4 pages, Friday 22 May"', () => {
      const base = analyzeBriefRequest('Build a modern website quickly.');
      const after = applyClientReply(base, '1A, 4 pages, Friday 22 May');
      expect(after.cards.content.readiness).toBe('Settled');
      expect(after.cards.pages.readiness).toBe('Settled');
      const date = after.items.find((i) => i.key === 'deadline_date');
      expect(date?.status).toBe('Confirmed');
      expect(date?.quote).toContain('22 May');
      expect(date?.sourceMessageId).toBe('reply-1');
    });

    it('logs a conflict with a full phrase quote and does not overwrite on "Actually add a blog" after "We don\'t need a blog."', () => {
      const base = analyzeBriefRequest("Build a website. We don't need a blog.");
      const after = applyClientReply(base, 'Actually add a blog.');
      expect(after.conflicts).toHaveLength(1);
      expect(after.conflicts[0].replyQuote).toBe('Actually add a blog');
      expect(after.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    });

    it('never puts a builder guess under confirmed facts in copied output', () => {
      const base = analyzeBriefRequest('Build a website.');
      const guessed = setCardBuilderGuess(base, 'pages', '5 pages');
      const copied = formatBriefForCopy(guessed);
      const confirmedPart = copied.split('2. UNCLEAR')[0];
      expect(confirmedPart).not.toContain('5 pages');
      expect(copied).toContain('5 pages');
    });
  });

  describe('6. Stress and safety', () => {
    it('survives empty input, spaces only, one word, and a ~5,000-word message and reports timing', () => {
      expect(() => analyzeBriefRequest('')).not.toThrow();
      expect(() => analyzeBriefRequest('     \n  \t  ')).not.toThrow();
      expect(() => analyzeBriefRequest('Website')).not.toThrow();

      const sentence =
        'Build a modern website with Home and About pages, no blog, and contact form by Friday. ';
      const longMsg = sentence.repeat(320); // ~5,120 words
      const wordCount = longMsg.trim().split(/\s+/).length;
      expect(wordCount).toBeGreaterThanOrEqual(5000);

      const t0 = performance.now();
      const longRes = analyzeBriefRequest(longMsg);
      const elapsedMs = performance.now() - t0;

      expect(longRes.coverage.length).toBe(320);
      expect(elapsedMs).toBeGreaterThanOrEqual(0);
      console.info(`[PERF] 5,000+ word request (${wordCount} words) analyzed in ${elapsedMs.toFixed(2)} ms`);
    });

    it('keeps "<script>alert(1)</script>" as plain text', () => {
      const xss = '<script>alert(1)</script> Build a website.';
      const res = analyzeBriefRequest(xss);
      expect(res.messages[0].text).toContain('<script>alert(1)</script>');
      expect(res.coverage[0].text).toContain('<script>alert(1)</script>');
    });

    it('handles non-website requests like "Design a logo" without crashing', () => {
      const res = analyzeBriefRequest('Design a logo');
      expect(res.cards.goal.readiness).toBe('Empty');
      expect(res.coverage).toHaveLength(1);
    });

    it('produces identical output for identical input twice (deterministic)', () => {
      const msg = "Build a modern website quickly. We don't need a blog. No later than Friday.";
      const a = analyzeBriefRequest(msg);
      const b = analyzeBriefRequest(msg);
      expect(a).toEqual(b);
    });
  });
});
