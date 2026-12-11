import { describe, expect, it } from 'vitest';
import {
  addChecklistItem,
  analyzeBriefRequest,
  applyClientReply,
  editChecklistItem,
  formatBriefForCopy,
  removeChecklistItem,
  resolveAmbiguousMatch,
  resolveScopeConflict,
  segmentMessage,
  setCardBuilderGuess,
  updateBriefItem,
} from './index.ts';

describe('Audit Bug Reproduction Suite (RED -> GREEN)', () => {
  it('preserves trailing spaces when typing builderGuess and trims on export', () => {
    const base = analyzeBriefRequest('Build a website.');
    const typing = setCardBuilderGuess(base, 'pages', '4 ');
    expect(typing.cards.pages.builderGuess).toBe('4 ');
    expect(formatBriefForCopy(typing)).toContain('[Builder guess, not confirmed]: 4');

    const cleared = setCardBuilderGuess(typing, 'pages', '   ');
    expect(cleared.cards.pages.builderGuess).toBeUndefined();
  });

  it('never collides checklist chk-user-* IDs after reloading persisted state', () => {
    const base = analyzeBriefRequest('Build a website.');
    const reloaded = {
      ...base,
      checklist: [
        ...base.checklist,
        {
          id: 'chk-user-1',
          cardId: 'done' as const,
          text: 'Persisted custom task 1',
          checked: false,
          status: 'To be confirmed' as const,
          provenance: 'builder' as const,
        },
        {
          id: 'chk-user-2',
          cardId: 'done' as const,
          text: 'Persisted custom task 2',
          checked: false,
          status: 'To be confirmed' as const,
          provenance: 'builder' as const,
        },
      ],
    };
    const withAnother = addChecklistItem(reloaded, 'done', 'Added after reload');
    const customIds = withAnother.checklist
      .filter((c) => c.id.startsWith('chk-user-'))
      .map((c) => c.id);
    expect(new Set(customIds).size).toBe(3);
  });

  it('normalizes deadline_date & deadline_cap prefixes so same-date replies do not conflict and excluded-date overrides do', () => {
    const base = analyzeBriefRequest('Build a website. Launch on June 10.');
    const sameDate = applyClientReply(base, 'Confirming June 10.');
    expect(sameDate.conflicts).toHaveLength(0);

    const exclBase = analyzeBriefRequest('Build a website. Not June 20.');
    const overrideExcl = applyClientReply(exclBase, 'Actually launch on June 20.');
    expect(overrideExcl.conflicts).toHaveLength(1);
    expect(overrideExcl.conflicts[0].key).toBe('deadline_date');
  });

  it('keeps deadline card Stated, not ready when a reply gives only a relative deadline like "No later than Friday"', () => {
    const base = analyzeBriefRequest('Build a website. We will send text and photos.');
    const replied = applyClientReply(base, 'No later than Friday.');
    expect(replied.cards.deadline.readiness).toBe('Stated, not ready');
    expect(replied.items.some((i) => i.key === 'deadline_date' && i.status === 'Unclear')).toBe(
      true,
    );

    const excludedAndRel = analyzeBriefRequest(
      'Build a website. We will send text. Not June 20. By Friday.',
    );
    expect(excludedAndRel.cards.deadline.readiness).toBe('Stated, not ready');
  });

  it('does not claim verified client quotes when settled only via builder edits and lets client replies replace builder edits cleanly', () => {
    const base = analyzeBriefRequest('Build a website.');
    const editedPages = updateBriefItem(
      base,
      base.items.find((i) => i.id === 'missing-pages')!.id,
      { status: 'Confirmed', text: '6 custom pages' },
    );
    const repliedPages = applyClientReply(editedPages, 'We actually need 4 pages.');
    expect(repliedPages.conflicts).toHaveLength(0);
    const pageItem = repliedPages.items.find((i) => i.key === 'page_count');
    expect(pageItem?.provenance).toBe('reply');
    expect(pageItem?.quote).toBe('4 pages');
    expect(repliedPages.items.some((i) => i.provenance === 'builder' && i.cardId === 'pages')).toBe(
      false,
    );
  });

  it('supports switching conflict resolution back to kept_original and keeps Original Request sentence accurate on adoption', () => {
    const base = analyzeBriefRequest("Build a website. We don't need a blog.");
    const conflicted = applyClientReply(base, 'Actually add a blog.');

    const adopted = resolveScopeConflict(conflicted, conflicted.conflicts[0].id, 'adopted_reply');
    expect(adopted.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Included');
    // Original sentence "We don't need a blog." must not masquerade as Confirmed
    const origBlogLine = adopted.coverage.find((c) => c.text.includes("We don't need a blog"));
    expect(origBlogLine?.status).not.toBe('Confirmed');

    const reverted = resolveScopeConflict(adopted, adopted.conflicts[0].id, 'kept_original');
    expect(reverted.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    expect(reverted.items.find((i) => i.key === 'blog')?.quote).toBe("We don't need a blog");
  });

  it('clears stale scopeTag & ambiguousMatches on updateBriefItem and prevents duplicate missing-* IDs', () => {
    const base = analyzeBriefRequest('Build a website. Simple layout and simple navigation.');
    const website = base.items.find((i) => i.key === 'site_website')!;
    const demoted = updateBriefItem(base, website.id, { status: 'Unclear' });
    expect(demoted.items.find((i) => i.id === website.id)?.scopeTag).toBeUndefined();

    const simple = base.items.find((i) => i.key === 'vague:simple')!;
    const editedSimple = updateBriefItem(base, simple.id, { text: 'Clarified layout' });
    expect(editedSimple.items.find((i) => i.id === simple.id)?.ambiguousMatches).toBeUndefined();

    const missingPages = base.items.find((i) => i.id === 'missing-pages')!;
    const unclearPages = updateBriefItem(base, missingPages.id, { status: 'Unclear' });
    const ids = unclearPages.items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('settles repeated explicit calendar dates on resolveAmbiguousMatch and preserves vague question prompt', () => {
    const repeatedDate = analyzeBriefRequest('Launch on June 10 and send invoice June 10.');
    const dateItem = repeatedDate.items.find((i) => i.key === 'deadline_date')!;
    expect(dateItem.ambiguousMatches).toHaveLength(2);
    const resolvedDate = resolveAmbiguousMatch(repeatedDate, dateItem.id, 0);
    const afterDate = resolvedDate.items.find((i) => i.id === dateItem.id)!;
    expect(afterDate.status).toBe('Confirmed');
    expect(afterDate.scopeTag).toBe('Included');

    const repeatedVague = analyzeBriefRequest('Simple layout and simple navigation.');
    const simple = repeatedVague.items.find((i) => i.key === 'vague:simple')!;
    const resolvedSimple = resolveAmbiguousMatch(repeatedVague, simple.id, 0);
    const simpleQ = resolvedSimple.questions.find((q) => q.relatedItemId === simple.id)!;
    expect(simpleQ.prompt).not.toContain('Repeated phrase');
    expect(simpleQ.prompt.toLowerCase()).toContain('simple');
  });

  it('prevents negation leakage across "and" clauses and deferral beating negation', () => {
    const res1 = analyzeBriefRequest('Without a blog and add a gallery.');
    expect(res1.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    expect(res1.items.find((i) => i.key === 'gallery')?.scopeTag).toBe('Included');

    const res2 = analyzeBriefRequest('We need a blog and our booking calendar is not needed.');
    expect(res2.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Included');
    expect(res2.items.find((i) => i.key === 'booking')?.scopeTag).toBe('Excluded');

    const res3 = analyzeBriefRequest('No blog and maybe a gallery.');
    expect(res3.items.find((i) => i.key === 'blog')?.status).toBe('Confirmed');
    expect(res3.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    expect(res3.items.find((i) => i.key === 'gallery')?.status).toBe('Unclear');

    const negDefer = analyzeBriefRequest('Skip booking for later.');
    expect(negDefer.items.find((i) => i.key === 'booking')?.scopeTag).toBe('Excluded');
  });

  it('isolates excluded clause quotes and fixes "No." sentence break, multi-date extraction, and repeated page dedupe', () => {
    const mixed = "We don't need a blog and we want a gallery.";
    const mixedRes = analyzeBriefRequest(mixed);
    expect(mixedRes.items.find((i) => i.key === 'blog')?.quote).toBe("We don't need a blog");
    expect(mixedRes.items.find((i) => i.key === 'gallery')?.quote).toBe('gallery');

    const noBreak = segmentMessage('Do we need a blog? No. Build a contact form.');
    expect(noBreak.length).toBeGreaterThanOrEqual(3);

    const twoDates = analyzeBriefRequest('Not June 10, launch on June 20.');
    expect(twoDates.items.some((i) => i.key === 'deadline_date' && i.scopeTag === 'Excluded')).toBe(
      true,
    );
    expect(twoDates.items.some((i) => i.key === 'deadline_date' && i.scopeTag === 'Included')).toBe(
      true,
    );

    const dupPages = analyzeBriefRequest('Home page and home page.');
    expect(dupPages.items.filter((i) => i.key === 'page:home')).toHaveLength(1);
  });

  it('handles reply option C, avoids hijacking list (a)/(b), merges reply duplicates, and resolves checklist removal', () => {
    const base = analyzeBriefRequest('Build a website.');
    const optC = applyClientReply(base, '(C)');
    expect(optC.items.find((i) => i.key === 'content_owner')?.status).toBe('Unclear');

    const listReply = applyClientReply(base, 'Pages: (a) Home page, (b) Contact page.');
    expect(listReply.items.find((i) => i.key === 'content_owner')?.status).toBe('Missing');

    const negTarget = applyClientReply(base, 'Not sure yet.', {
      targetItemId: base.items.find((i) => i.id === 'missing-done')!.id,
    });
    expect(negTarget.items.find((i) => i.cardId === 'done' && i.status === 'Unclear')).toBeDefined();

    // Non-included reply claim must not clear an unrelated unclear Friday item
    const friBase = analyzeBriefRequest('Build a website. No later than Friday.');
    const notMay = applyClientReply(friBase, 'Not May 22.');
    expect(notMay.items.some((i) => i.key === 'deadline_date' && i.status === 'Unclear')).toBe(true);

    // Same-reply contradiction labels both with Reply #1 (not raw 'reply-1')
    const sameReplyContra = applyClientReply(base, 'Add a blog. Actually skip the blog.');
    expect(sameReplyContra.conflicts[0]?.summary).not.toContain('reply-1');

    // Repeated ambiguous phrases inside a reply merge into ambiguousMatches
    const dupReply = applyClientReply(base, 'Draft by Friday. Final site by Friday.');
    expect(dupReply.items.filter((i) => i.key === 'deadline_cap' && i.ambiguousMatches?.length === 2)).toHaveLength(1);

    // Removing a builder-edited generated checklist item must not resurrect it on next recompute
    const withBlog = analyzeBriefRequest("Build a website. We don't need a blog.");
    const blogChk = withBlog.checklist.find((c) => c.text.includes('Blog'))!;
    const editedChk = editChecklistItem(withBlog, blogChk.id, 'Edited blog row');
    const removedChk = removeChecklistItem(editedChk, editedChk.checklist.find((c) => c.text === 'Edited blog row')!.id);
    const updatedOther = updateBriefItem(
      removedChk,
      removedChk.items.find((i) => i.key === 'site_website')!.id,
      { text: 'Company website' },
    );
    expect(updatedOther.checklist.some((c) => c.text.includes('Blog'))).toBe(false);
  });

  it('sanitizes control/bidi chars in export and runs ReDoS inputs rapidly', () => {
    const malicious = 'Build a website with \u202Eevil\u001b[31m contact form.';
    const res = analyzeBriefRequest(malicious);
    const exported = formatBriefForCopy(res);
    expect(exported).not.toContain('\u202E');
    expect(exported).not.toContain('\u001b');

    const redosBudget = `0,${'0,'.repeat(8000)} nothing here`;
    const redosQuestion = `is a ${'x\u2003'.repeat(4000)} test?`;
    const t0 = performance.now();
    analyzeBriefRequest(redosBudget);
    analyzeBriefRequest(redosQuestion);
    expect(performance.now() - t0).toBeLessThan(250);
  });

  it('flags past, invalid, and ambiguous slash dates such as "10/12/20" as Unclear instead of Confirmed', () => {
    const exactBug = analyzeBriefRequest('hey need a project  by 10/12/20');
    const bugDate = exactBug.items.find((i) => i.key === 'deadline_date');
    expect(bugDate?.status).toBe('Unclear');
    expect(bugDate?.reason).toContain('in the past');
    expect(bugDate?.reason).toContain('ambiguous');
    expect(exactBug.coverage[0].status).toBe('Unclear');
    expect(exactBug.cards.deadline.readiness).toBe('Stated, not ready');
    expect(exactBug.questions.some((q) => q.cardId === 'deadline' && q.prompt.includes('in the past'))).toBe(true);

    // Ambiguous DD/MM vs MM/DD slash date even in the future must stay Unclear
    const ambFuture = analyzeBriefRequest('Need a website by 10/12/2027.');
    expect(ambFuture.items.find((i) => i.key === 'deadline_date')?.status).toBe('Unclear');
    expect(ambFuture.items.find((i) => i.key === 'deadline_date')?.reason).toContain('ambiguous');

    // Invalid calendar dates must never be Confirmed
    for (const invalidInput of [
      'Need a website by 31/02/2027.',
      'Need a website by 2026-02-29.',
      'Need a website by Feb 30.',
      'Need a website by 2026-13-01.',
      'Need a website by 32/12/2027.',
    ]) {
      const res = analyzeBriefRequest(invalidInput);
      const item = res.items.find((i) => i.key === 'deadline_date');
      expect(item?.status).toBe('Unclear');
      expect(item?.reason).toContain('not a valid calendar date');
    }

    // Explicitly past dates (ISO, named month with year, or yesterday in 2-digit slash format) must stay Unclear
    const dec11 = new Date(2026, 11, 11);
    for (const pastInput of [
      'Need a website by 2020-12-10.',
      'Need a website by June 10, 2020.',
      'Need a website by 10/12/26.',
      'Need a website by 20/12/20.',
    ]) {
      const res = analyzeBriefRequest(pastInput, { referenceDate: dec11 });
      const item = res.items.find((i) => i.key === 'deadline_date');
      expect(item?.status).toBe('Unclear');
      expect(item?.reason).toContain('in the past');
    }

    // Unambiguous valid future slash dates stay Confirmed
    const futureDmy = analyzeBriefRequest('Need a website by 20/12/26.', { referenceDate: dec11 });
    expect(futureDmy.items.find((i) => i.key === 'deadline_date')?.status).toBe('Confirmed');

    const futureMdy = analyzeBriefRequest('Need a website by 12/20/2026.', { referenceDate: dec11 });
    expect(futureMdy.items.find((i) => i.key === 'deadline_date')?.status).toBe('Confirmed');

    // Excluding a past date while specifying a valid future date keeps exclusion Excluded and target Confirmed
    const exclPast = analyzeBriefRequest('Not 10/12/20, launch on 20/12/2026.', { referenceDate: dec11 });
    expect(exclPast.items.some((i) => i.key === 'deadline_date' && i.scopeTag === 'Excluded')).toBe(true);
    expect(exclPast.items.some((i) => i.key === 'deadline_date' && i.scopeTag === 'Included' && i.status === 'Confirmed')).toBe(true);

    // Valid future unambiguous reply resolves an unclear date cleanly
    const fixedReply = applyClientReply(exactBug, 'Sorry, launch on December 20, 2027.', { referenceDate: dec11 });
    const fixedDate = fixedReply.items.find((i) => i.key === 'deadline_date');
    expect(fixedDate?.status).toBe('Confirmed');
    expect(fixedDate?.quote).toBe('December 20, 2027');
  });
});
