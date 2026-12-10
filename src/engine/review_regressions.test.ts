import { describe, expect, it } from 'vitest';
import {
  addChecklistItem,
  analyzeBriefRequest,
  applyClientReply,
  editChecklistItem,
  formatBriefForCopy,
  formatChecklistForCopy,
  resolveAmbiguousMatch,
  updateBriefItem,
} from './index.ts';

describe('Code-review & security regressions', () => {
  it('does not discard real requirements after "Thanks," or "Best"', () => {
    const res1 = analyzeBriefRequest('Thanks, we need a 5 page website.');
    expect(res1.items.find((i) => i.key === 'page_count')?.status).toBe('Confirmed');
    expect(res1.coverage[0].status).not.toBe('No requirement found');

    const res2 = analyzeBriefRequest('Best website for a bakery.');
    expect(res2.items.find((i) => i.key === 'site_website')?.status).toBe('Confirmed');
  });

  it('does not settle content_owner on non-content verbs like "We provide plumbing services"', () => {
    const res = analyzeBriefRequest(
      'We provide plumbing services and need a 3-page website.',
    );
    expect(res.items.find((i) => i.key === 'content_owner')?.status).toBe('Missing');
    expect(res.cards.content.readiness).toBe('Empty');
  });

  it('does not drop page count or date when a passive photo line shares the same sentence', () => {
    const res = analyzeBriefRequest(
      'Build a 4-page website and photos will be uploaded by June 10.',
    );
    expect(res.items.find((i) => i.key === 'page_count')?.status).toBe('Confirmed');
    expect(res.items.find((i) => i.key === 'deadline_date')?.status).toBe('Confirmed');
  });

  it('keeps clause polarity accurate with duplicate clauses and sibling "and" verbs', () => {
    const res = analyzeBriefRequest(
      "We don't need a blog and want a gallery. A gallery is included and payments are not needed.",
    );
    expect(res.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    expect(res.items.find((i) => i.key === 'gallery')?.scopeTag).toBe('Included');
    expect(res.items.find((i) => i.key === 'payments')?.scopeTag).toBe('Excluded');
  });

  it('preserves full hyphenated page range in quote and text ("3-5 pages")', () => {
    const res = analyzeBriefRequest('Need 3-5 pages for a company site.');
    const pages = res.items.find((i) => i.key === 'page_count');
    expect(pages?.quote).toBe('3-5 pages');
    expect(pages?.status).toBe('Unclear');
  });

  it('handles "(A)" replies, preserves targetItemId across unrelated claims, and respects reply polarity', () => {
    const base = analyzeBriefRequest('Build a website. Launch on June 10.');
    const afterParenA = applyClientReply(base, '(A)');
    expect(
      afterParenA.items.find((i) => i.key === 'content_owner')?.text,
    ).toContain('Client provides');

    const missingDone = afterParenA.items.find((i) => i.cardId === 'done' && i.status === 'Missing')!;
    const afterMixedTarget = applyClientReply(afterParenA, 'Add a blog.', {
      targetItemId: missingDone.id,
    });
    expect(
      afterMixedTarget.items.some((i) => i.cardId === 'done' && i.status === 'Missing'),
    ).toBe(true);

    const afterNegatedDate = applyClientReply(base, 'Not June 20.');
    expect(afterNegatedDate.conflicts).toHaveLength(0);
  });

  it('persists checklist edits across subsequent recomputes and separates builder edits cleanly on copy', () => {
    const base = analyzeBriefRequest("Build a website. We don't need a blog.");
    const blogChk = base.checklist.find((c) => c.text.includes('Blog'))!;
    const editedChk = editChecklistItem(base, blogChk.id, 'Custom builder checklist note');

    const websiteItem = editedChk.items.find((i) => i.key === 'site_website')!;
    const afterRecompute = updateBriefItem(editedChk, websiteItem.id, {
      status: 'Unclear',
    });

    expect(
      afterRecompute.checklist.some((c) => c.text === 'Custom builder checklist note'),
    ).toBe(true);

    const briefCopy = formatBriefForCopy(afterRecompute);
    const unclearSection = briefCopy.split('2. UNCLEAR')[1].split('3. MISSING')[0];
    const builderSection = briefCopy.split('4. BUILDER GUESSES')[1];
    expect(unclearSection).not.toContain('Website');
    expect(builderSection).toContain('[Builder edit]');

    const added = addChecklistItem(afterRecompute, 'done', 'Verify mobile layout');
    const checklistCopy = formatChecklistForCopy(added);
    const tbcBlock = checklistCopy.split('TO BE CONFIRMED')[1].split('BUILDER-ADDED')[0];
    expect(tbcBlock).not.toContain('Verify mobile layout');
    expect(checklistCopy).toContain('BUILDER-ADDED TASKS');
  });

  it('handles Unicode case-expansion characters ("İ"), polite "Could you", and ReDoS inputs quickly', () => {
    const unicodeText = 'İstanbul website. We\u2019ll send the copy and photos.';
    const res = analyzeBriefRequest(unicodeText);
    const owner = res.items.find((i) => i.key === 'content_owner');
    expect(owner?.status).toBe('Confirmed');
    expect(unicodeText.slice(owner!.span!.start, owner!.span!.end)).toBe('We\u2019ll send');

    const polite = analyzeBriefRequest('Could you build a website for our French bakery?');
    expect(polite.items.find((i) => i.key === 'site_website')?.status).toBe('Confirmed');
    expect(polite.items.find((i) => i.key === 'multilingual')).toBeUndefined();

    const redosInput = `Hi${' '.repeat(30_000)}save ${'x '.repeat(500)}budget${' '.repeat(20_000)}x`;
    const t0 = performance.now();
    analyzeBriefRequest(redosInput);
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it('keeps tentative repeated matches Unclear after picking one occurrence', () => {
    const res = analyzeBriefRequest('Maybe add a blog or maybe skip the blog.');
    const maybeBlog = res.items.find((i) => i.key === 'blog');
    if (maybeBlog?.ambiguousMatches && maybeBlog.ambiguousMatches.length > 1) {
      const picked = resolveAmbiguousMatch(res, maybeBlog.id, 0);
      expect(picked.items.find((i) => i.id === maybeBlog.id)?.status).toBe('Unclear');
    }
  });
});
