import { describe, expect, it } from 'vitest';
import {
  addChecklistItem,
  analyzeBriefRequest,
  applyClientReply,
  editChecklistItem,
  formatBriefForCopy,
  formatQuestionsForCopy,
  getLexiconStats,
  removeChecklistItem,
  resolveAmbiguousMatch,
  resolveProjectMode,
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

  it('extracts UPI and digital payments under Features, flags "website/app" as Unclear, and deduplicates follow-up "the site"', () => {
    const dec11 = new Date(2026, 11, 11);
    const screenshotInput = [
      'Hey need a project by 20/12/2026',
      'it is a website/app.',
      'the site should enable need upi support too.',
    ].join('\n');

    const res = analyzeBriefRequest(screenshotInput, { referenceDate: dec11 });

    // "upi support" must extract under Features & Exclusions (not ignored behind "site" in Goal)
    const upiFeature = res.items.find((i) => i.key === 'payments' && i.cardId === 'features');
    expect(upiFeature?.status).toBe('Confirmed');
    expect(upiFeature?.scopeTag).toBe('Included');
    expect(upiFeature?.quote).toBe('upi support');
    expect(res.cards.features.readiness).toBe('Settled');

    // "website/app" stays Unclear under Goal, and follow-up "the site" does not duplicate/override Goal
    const goalItems = res.items.filter((i) => i.cardId === 'goal');
    expect(goalItems).toHaveLength(1);
    expect(goalItems[0].status).toBe('Unclear');
    expect(goalItems[0].quote).toBe('website/app');

    // Deduplicates repeated Website goals across sentences ("website" + "the site")
    const twoLineSite = analyzeBriefRequest(
      'It is a website.\nThe site should support upi, gpay, or phonepe.',
    );
    expect(twoLineSite.items.filter((i) => i.cardId === 'goal')).toHaveLength(1);
    expect(twoLineSite.items.find((i) => i.key === 'payments')?.cardId).toBe('features');

    // Exclusion & standalone single-sentence site + feature work consistently
    const noUpi = analyzeBriefRequest("We don't need upi.");
    expect(noUpi.items.find((i) => i.key === 'payments')?.scopeTag).toBe('Excluded');

    const singleSiteFeature = analyzeBriefRequest('The site needs a contact form.');
    expect(singleSiteFeature.items.find((i) => i.key === 'site_website')?.status).toBe('Confirmed');
    expect(singleSiteFeature.items.find((i) => i.key === 'contact_form')?.status).toBe('Confirmed');
  });

  it('extracts common web and app features (WhatsApp chat, maps, reviews, analytics, search, dark mode, notifications, CRM, PDF, wishlist, mobile app)', () => {
    const mobileApp = analyzeBriefRequest(
      'Build an Android and iOS mobile app with push notifications, Google Maps, and UPI payments.',
    );
    expect(mobileApp.items.find((i) => i.key === 'site_mobile_app')?.status).toBe('Confirmed');
    expect(mobileApp.items.find((i) => i.key === 'notifications')?.status).toBe('Confirmed');
    expect(mobileApp.items.find((i) => i.key === 'maps')?.status).toBe('Confirmed');
    expect(mobileApp.items.find((i) => i.key === 'payments')?.status).toBe('Confirmed');

    const richStore = analyzeBriefRequest(
      'E-commerce store with WhatsApp chat, customer reviews, dark mode, product search, Google Analytics, Instagram feed, wishlist, cookie banner, CRM integration, file upload, and PDF invoice download. No live video embed.',
    );
    for (const featureKey of [
      'live_chat',
      'reviews',
      'dark_mode',
      'search_filter',
      'analytics',
      'social_links',
      'wishlist',
      'security_compliance',
      'api_integrations',
      'file_upload',
      'pdf_export',
    ]) {
      const item = richStore.items.find((i) => i.key === featureKey);
      expect(item?.cardId, `missing feature cardId for ${featureKey}`).toBe('features');
      expect(item?.status, `expected Confirmed for ${featureKey}`).toBe('Confirmed');
      expect(item?.scopeTag).toBe('Included');
    }
    const excludedVideo = richStore.items.find((i) => i.key === 'video_media');
    expect(excludedVideo?.scopeTag).toBe('Excluded');

    // "Testimonials page" stays a Page, not misclassified as a review feature
    const pagesOnly = analyzeBriefRequest('Pages: Home, Testimonials, Contact.');
    expect(pagesOnly.items.some((i) => i.cardId === 'pages' && i.text === 'Testimonials page')).toBe(true);
    expect(pagesOnly.items.some((i) => i.key === 'reviews')).toBe(false);
  });

  it('extracts SaaS/B2B features, extended vague terms, upload content ownership, and mobile/cloud launch done criteria', () => {
    const req = analyzeBriefRequest(
      'Build a SaaS platform with role-based access, subscription billing, inventory tracking, order tracking, promo codes, and CSV export. Make it minimal and premium. Launch next month, we will upload all photos, deployed on AWS and Play Store.',
    );

    expect(req.items.find((i) => i.key === 'site_webapp')?.status).toBe('Confirmed');
    for (const key of [
      'role_permissions',
      'subscription_billing',
      'inventory_catalog',
      'order_tracking',
      'coupons_discounts',
      'export_csv_reports',
    ]) {
      expect(req.items.find((i) => i.key === key)?.status, `missing ${key}`).toBe('Confirmed');
    }

    expect(req.items.find((i) => i.key === 'vague:minimal')?.status).toBe('Unclear');
    expect(req.items.find((i) => i.key === 'vague:premium')?.status).toBe('Unclear');
    expect(req.items.find((i) => i.key === 'content_owner')?.status).toBe('Confirmed');
    expect(req.items.find((i) => i.key === 'deadline_cap')?.status).toBe('Confirmed');
    expect(req.items.find((i) => i.key === 'deadline_date')?.status).toBe('Unclear');
    expect(req.cards.done.readiness).toBe('Settled');
  });

  it('ships 1,000+ curated lexicon phrases covering niche web, e-commerce, auth, logistics, compliance, and vague wording without false positives', () => {
    const stats = getLexiconStats();
    expect(stats.totalPhrases).toBeGreaterThanOrEqual(1000);

    const industryBrief = analyzeBriefRequest(
      [
        'Need a progressive web app for our D2C brand.',
        'Support mobile OTP login, 2FA, Shiprocket delivery tracking, GST invoice PDF, BHIM UPI, Razorpay, Google Tag Manager, reCAPTCHA, Shiprocket sync, and WCAG AA accessibility.',
        'Also add course modules and quiz builder with e-signature, plus eye-catching and future-proof design, rush job.',
        'In order to launch cleanly, do not push back testing or ship broken links — exclude PayPal.',
      ].join(' '),
    );

    expect(industryBrief.items.find((i) => i.key === 'site_webapp')?.status).toBe('Confirmed');
    expect(industryBrief.items.find((i) => i.key === 'auth')?.status).toBe('Confirmed');
    expect(industryBrief.items.find((i) => i.key === 'order_tracking')?.status).toBe('Confirmed');
    expect(industryBrief.items.find((i) => i.key === 'pdf_export')?.status).toBe('Confirmed');
    expect(industryBrief.items.find((i) => i.key === 'analytics')?.status).toBe('Confirmed');
    expect(industryBrief.items.find((i) => i.key === 'security_compliance')?.status).toBe('Confirmed');
    expect(industryBrief.items.find((i) => i.key === 'accessibility_a11y')?.status).toBe('Confirmed');
    expect(industryBrief.items.find((i) => i.key === 'edtech_lms')?.status).toBe('Confirmed');
    expect(industryBrief.items.find((i) => i.key === 'digital_signatures')?.status).toBe('Confirmed');
    expect(industryBrief.items.find((i) => i.key === 'vague:attractive')?.status).toBe('Unclear');
    expect(industryBrief.items.find((i) => i.key === 'vague:scalable')?.status).toBe('Unclear');
    expect(industryBrief.items.find((i) => i.key === 'vague:urgent')?.status).toBe('Unclear');
    expect(industryBrief.items.some((i) => i.key === 'payments' && i.scopeTag === 'Included')).toBe(true);
    expect(industryBrief.items.some((i) => i.key === 'payments' && i.scopeTag === 'Excluded')).toBe(true);

    // Everyday English words ("in order to", "push back", "share our goals") must not over-trigger features
    const plainEnglish = analyzeBriefRequest(
      'Hi! In order to save costs, we will push back launch and share our thoughts tomorrow.',
    );
    expect(plainEnglish.items.some((i) => i.cardId === 'features' && i.status === 'Confirmed')).toBe(false);
  });

  it('keeps questions and gaps platform-neutral and prioritizes Goal #1 when project type is unspecified', () => {
    const dec11 = new Date(2026, 11, 11);
    const analysis = analyzeBriefRequest(
      'hey need a project  by 13/12/2026 need upi feature',
      { referenceDate: dec11 },
    );

    expect(analysis.questions[0].cardId).toBe('goal');
    expect(analysis.questions[0].unlocksCards.length).toBeGreaterThanOrEqual(4);
    expect(analysis.questions[0].options).toEqual([
      '(A) Website / marketing site',
      '(B) Web app / SaaS',
      '(C) Mobile app (iOS / Android)',
      '(D) Something else / not decided yet',
    ]);

    const allQuestionText = analysis.questions.map((q) => q.prompt).join('\n');
    expect(allQuestionText).not.toContain('main goal of the website');
    expect(allQuestionText).not.toContain('Home, About, Contact');
    expect(allQuestionText).not.toContain('live on your domain');

    const missingGoal = analysis.items.find((i) => i.id === 'missing-goal')!;
    expect(missingGoal.text).toContain('Project type');

    // Replying (C) specifically for missing-goal resolves Mobile app without hijacking Content Owner
    const afterMobileChoice = applyClientReply(analysis, '(C)', {
      targetItemId: missingGoal.id,
      referenceDate: dec11,
    });
    expect(afterMobileChoice.items.find((i) => i.key === 'site_mobile_app')?.status).toBe('Confirmed');
    expect(afterMobileChoice.items.find((i) => i.key === 'content_owner')?.status).toBe('Missing');
    const mobilePagesGap = afterMobileChoice.items.find((i) => i.id === 'missing-pages');
    expect(mobilePagesGap?.text.toLowerCase()).toContain('screens');
    const mobileDoneQ = afterMobileChoice.questions.find((q) => q.cardId === 'done');
    expect(mobileDoneQ?.prompt).toContain('App Store / Play Store');

    // Auto-match "1B, 2A" settles Goal (Web app) AND Content Owner without cross-hijacking
    const afterCombo = applyClientReply(analysis, '1B, 2A', { referenceDate: dec11 });
    expect(afterCombo.items.find((i) => i.key === 'site_webapp')?.status).toBe('Confirmed');
    expect(afterCombo.items.find((i) => i.key === 'content_owner')?.text).toContain('Client provides');
  });

  it('tailors questions, options, and blocker hints across website/app, mobile app, and web app briefs', () => {
    const ambiguous = analyzeBriefRequest('it is a website/app. need upi.');
    expect(ambiguous.questions[0].cardId).toBe('goal');
    expect(ambiguous.questions[0].prompt).toContain('website/app');
    expect(ambiguous.questions[0].options?.length).toBe(4);
    expect(ambiguous.cards.goal.blockerReasons).toContain('confirm platform type');

    // Auto-match (D) cleanly replaces site_platform_ambiguous without duplicating Goal items
    const afterOptD = applyClientReply(ambiguous, '(D)');
    expect(afterOptD.items.filter((i) => i.cardId === 'goal')).toHaveLength(1);
    expect(afterOptD.items.find((i) => i.cardId === 'goal')?.status).toBe('Unclear');

    // Repeated ambiguous "website/app" still ranks Goal #1
    const repeatedAmbiguous = analyzeBriefRequest('it is a website/app. confirm website/app.');
    expect(repeatedAmbiguous.questions[0].cardId).toBe('goal');

    const mobile = analyzeBriefRequest('Build an iOS and Android mobile app with UPI.');
    expect(mobile.cards.goal.blockerReasons).toContain('needs screens');
    expect(mobile.questions.find((q) => q.cardId === 'pages')?.prompt.toLowerCase()).toContain('screens');
    expect(mobile.questions.find((q) => q.cardId === 'done')?.prompt).toContain('App Store / Play Store');
    expect(mobile.questions.map((q) => q.prompt).join('\n')).not.toContain('main goal of the website');

    const webapp = analyzeBriefRequest('Build a SaaS web app with login.');
    expect(webapp.questions.find((q) => q.cardId === 'pages')?.prompt.toLowerCase()).toContain('views');
    expect(webapp.questions.find((q) => q.cardId === 'done')?.prompt).toContain('deployed app');
  });

  it('handles team greetings, negated vague adverbs, trailing parentheticals, shared "no X or Y" exclusions, events page, and "work on mobile"', () => {
    const res = analyzeBriefRequest(
      [
        "Hi team, hope you're all doing well!",
        'What we need:',
        'Need a modern website, nothing too fancy.',
        'Home, About, Menu and Contact pages (maybe a Gallery too?)',
        "We don't need a blog, and no login or user accounts",
        'Not only a menu page, we also want an events page',
        "We're launching on 20 January, so everything has to be live no later than 15 January.",
        'Our budget is around ₹40,000.',
        'Also, the site must work on mobile.',
      ].join('\n'),
    );

    expect(res.coverage[0].status).toBe('No requirement found');
    expect(res.coverage[1].status).toBe('No requirement found');
    expect(res.items.some((i) => i.key === 'vague:fancy')).toBe(false);
    expect(res.items.find((i) => i.key === 'vague:modern')?.status).toBe('Unclear');

    expect(res.items.find((i) => i.key === 'page:menu')?.status).toBe('Confirmed');
    expect(res.items.find((i) => i.key === 'page:contact')?.status).toBe('Confirmed');
    expect(res.items.find((i) => i.key === 'page:events')?.status).toBe('Confirmed');
    expect(res.items.find((i) => i.key === 'page:events')?.span).toBeDefined();
    expect(res.items.find((i) => i.key === 'gallery')?.status).toBe('Unclear');

    const authItems = res.items.filter((i) => i.key === 'auth');
    expect(authItems).toHaveLength(1);
    expect(authItems[0].status).toBe('Confirmed');
    expect(authItems[0].scopeTag).toBe('Excluded');

    expect(res.cards.deadline.blockerReasons).toContain('two different dates stated');
    const dateItems = res.items.filter((i) => i.key === 'deadline_date');
    expect(dateItems).toHaveLength(2);
    expect(dateItems.every((d) => d.reason?.includes('Two different dates stated'))).toBe(true);

    expect(res.items.find((i) => i.key === 'mobile_friendly')?.status).toBe('Confirmed');

    const budgetItem = res.items.find((i) => i.key === 'budget');
    expect(budgetItem?.status).toBe('Unclear');
    expect(budgetItem?.reason).not.toContain('"maybe" / "might"');
  });

  it('uses prefix/suffix morphology and prev/next word context to avoid false triggers and handle unseen word forms', () => {
    // 1. Negating/deferring prefixes & suffixes
    const affixes = analyzeBriefRequest(
      'Build a non-urgent non-ecommerce website with no-login, login-free checkout, blog-free pages, and post-launch newsletter.',
    );
    expect(affixes.items.some((i) => i.key === 'vague:urgent')).toBe(false);
    expect(affixes.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Excluded');
    expect(affixes.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    expect(affixes.items.find((i) => i.key === 'newsletter')?.scopeTag).toBe('Deferred');
    expect(affixes.items.find((i) => i.key === 'site_ecommerce')?.scopeTag).toBe('Excluded');

    // 2. Productive morphological suffixes (-less, -able) + prev/next neighbor nouns
    const derived = analyzeBriefRequest(
      'Make a searchable catalog, filterable menu, bookable appointments, trackable deliveries, and loginless access.',
    );
    expect(derived.items.find((i) => i.key === 'search_filter')?.status).toBe('Confirmed');
    expect(derived.items.find((i) => i.key === 'booking')?.status).toBe('Confirmed');
    expect(derived.items.find((i) => i.key === 'order_tracking')?.status).toBe('Confirmed');
    expect(derived.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Excluded');

    // 3. Prev/next word phrasal/idiom suppression (clean up, quick question, fast food, checkout time)
    const contextFalsePos = analyzeBriefRequest(
      'Quick question: clean up our fast food restaurant website. Hotel checkout time is 11am. Do not add a coffee cart.',
    );
    expect(contextFalsePos.items.some((i) => i.key === 'vague:quickly')).toBe(false);
    expect(contextFalsePos.items.some((i) => i.key === 'vague:clean')).toBe(false);
    expect(contextFalsePos.items.some((i) => i.key === 'vague:fast')).toBe(false);
    expect(contextFalsePos.items.some((i) => i.key === 'payments')).toBe(false);

    // 4. Context-driven "<Topic> page" extraction without manual whitelist bloat
    const dynamicPages = analyzeBriefRequest(
      'We also need a Privacy page, Shipping page, and Returns page (ignore this page note).',
    );
    expect(dynamicPages.items.find((i) => i.key === 'page:privacy')?.status).toBe('Confirmed');
    expect(dynamicPages.items.find((i) => i.key === 'page:shipping')?.status).toBe('Confirmed');
    expect(dynamicPages.items.find((i) => i.key === 'page:returns')?.status).toBe('Confirmed');
    expect(dynamicPages.items.some((i) => i.key === 'page:this')).toBe(false);
  });

  it('preserves quotes across mid-clause parens, morphological polarity, curly resolveAmbiguousMatch, and deadline contradictions', () => {
    // 1. Mid-clause parenthetical isolation preserves outer Excluded quote
    const midParen = analyzeBriefRequest(
      "Don't need a blog (maybe a gallery too) right now.",
    );
    const blogExcl = midParen.items.find((i) => i.key === 'blog');
    expect(blogExcl?.status).toBe('Confirmed');
    expect(blogExcl?.scopeTag).toBe('Excluded');
    expect(blogExcl?.span).toBeDefined();
    expect(midParen.items.find((i) => i.key === 'gallery')?.status).toBe('Unclear');

    // 2. Morphological polarity & comma-separated trackable quote + commentless/hyphen-space guards
    const morphCases = analyzeBriefRequest(
      "We don't need a searchable catalog. Maybe seo-ready later. Make orders trackable, please. Keep it commentless.",
    );
    expect(morphCases.items.find((i) => i.key === 'search_filter')?.scopeTag).toBe('Excluded');
    expect(morphCases.items.find((i) => i.key === 'seo')?.status).toBe('Unclear');
    expect(morphCases.items.find((i) => i.key === 'order_tracking')?.status).toBe('Confirmed');
    expect(morphCases.items.find((i) => i.key === 'community_social')?.scopeTag).toBe('Excluded');

    const spaceHyphenAndStopwords = analyzeBriefRequest(
      'Show blog- free samples on our page and updates on the non-blog page.',
    );
    expect(
      spaceHyphenAndStopwords.items.some(
        (i) => i.key === 'blog' && i.quote === 'blog- free',
      ),
    ).toBe(false);
    expect(
      spaceHyphenAndStopwords.items.some(
        (i) => i.key === 'page:our' || i.key === 'page:non-blog',
      ),
    ).toBe(false);

    // 3. resolveAmbiguousMatch rejects past repeated dates & respects curly apostrophes
    const pastDup = analyzeBriefRequest('Launch 2020-01-01 and update 2020-01-01.');
    const pastItem = pastDup.items.find((i) => i.key === 'deadline_date')!;
    const pickedPast = resolveAmbiguousMatch(pastDup, pastItem.id, 0);
    expect(pickedPast.items.find((i) => i.id === pastItem.id)?.status).toBe('Unclear');

    const curlyDup = analyzeBriefRequest('We don\u2019t target Friday. Maybe by Friday.');
    const curlyItem = curlyDup.items.find((i) => i.key === 'deadline_date')!;
    const pickedCurly = resolveAmbiguousMatch(curlyDup, curlyItem.id, 0);
    expect(pickedCurly.items.find((i) => i.id === curlyItem.id)?.scopeTag).toBe('Excluded');

    // 4. Conflicting initial dates + deadline cap keeps "two different dates stated" & single consolidated question
    const twoDatesWithCap = analyzeBriefRequest(
      'Launch May 15. Launch June 10. No later than Friday.',
      { referenceDate: new Date(2026, 3, 1) },
    );
    expect(twoDatesWithCap.cards.deadline.blockerReasons).toContain('two different dates stated');
    const conflictQs = twoDatesWithCap.questions.filter((q) =>
      q.prompt.includes('Two different dates stated'),
    );
    expect(conflictQs).toHaveLength(1);

    // 5. Project mode specificity + reply multi-option guard + intra-reply dedupe + full content options
    const multiGoal = analyzeBriefRequest('We need a website. It is an online store.');
    expect(resolveProjectMode(multiGoal.items)).toBe('ecommerce');

    const openProject = analyzeBriefRequest('hey need a project by 13/12/2026');
    const ambReply = applyClientReply(openProject, 'Option A or Option B');
    expect(ambReply.lastReplyOutcome?.resolvedItemIds).toHaveLength(0);

    const optD = applyClientReply(openProject, '(D)');
    expect(optD.questions[0].options?.length).toBe(4);

    const optCContent = applyClientReply(openProject, '(C) Not decided yet');
    expect(optCContent.items.find((i) => i.key === 'content_owner')?.status).toBe('Unclear');
    expect(optCContent.items.find((i) => i.key === 'site_mobile_app')).toBeUndefined();

    const optBContent = applyClientReply(openProject, '(B) Builder writes/sources content');
    expect(optBContent.items.find((i) => i.key === 'content_owner')?.text).toContain('Builder writes');

    const dupBlogReply = applyClientReply(multiGoal, 'Add a blog. Also we need a blog.');
    expect(dupBlogReply.items.filter((i) => i.key === 'blog')).toHaveLength(1);

    // 6. C1 + implicit bidi marks stripped from exported brief
    const dirtyExport = analyzeBriefRequest('Build a website.\u009b\u200f');
    const exported = formatBriefForCopy(dirtyExport);
    expect(exported).not.toMatch(/[\u009b\u200e\u200f\u061c]/);
  });

  it('flags creative, artistic, easy to navigate, and without unnecessary complexity without turning simple into a Pages statement', () => {
    const brief = analyzeBriefRequest(
      'I need a simple and clean, creative, artistic website that is easy to navigate and without unnecessary complexity, to sell drawings.',
    );

    for (const vagueKey of [
      'vague:simple',
      'vague:clean',
      'vague:creative',
      'vague:artistic',
      'vague:user-friendly',
      'vague:complexity',
    ]) {
      const item = brief.items.find((i) => i.key === vagueKey);
      expect(item?.status, `missing vague item ${vagueKey}`).toBe('Unclear');
    }

    expect(brief.cards.pages.readiness).toBe('Empty');

    const simpleItem = brief.items.find((i) => i.key === 'vague:simple');
    expect(simpleItem?.cardId).toBe('goal');

    const pageQuestions = brief.questions.filter((q) =>
      /\bhow many pages\b|\bpages and sections\b/i.test(q.prompt),
    );
    expect(pageQuestions).toHaveLength(1);
    expect(pageQuestions[0].cardId).toBe('pages');

    // Clean, creative, and artistic consolidate into one style-reference question
    const styleQuestions = brief.questions.filter((q) =>
      q.cardId === 'goal' && /whose look you like|reference|example websites/i.test(q.prompt),
    );
    expect(styleQuestions).toHaveLength(1);
    expect(styleQuestions[0].prompt).toContain('"clean"');
    expect(styleQuestions[0].prompt).toContain('"creative"');
    expect(styleQuestions[0].prompt).toContain('"artistic"');

    // Overlapping feature/complexity/usability questions merge with missing-features into one question
    const featureQuestions = brief.questions.filter((q) => q.cardId === 'features');
    expect(featureQuestions).toHaveLength(1);
    expect(featureQuestions[0].prompt).toContain('easy to navigate');
    expect(featureQuestions[0].prompt).toContain('without unnecessary complexity');
    expect(featureQuestions[0].prompt).toContain('pay and receive');
    expect(featureQuestions[0].prompt).toContain('left out');
    expect(featureQuestions[0].prompt.toLowerCase()).not.toContain('pages');

    expect(brief.questions.length).toBeLessThanOrEqual(7);

    // Copy Questions defaults to top 5 priority items, while limit: null returns all
    const topFiveCopy = formatQuestionsForCopy(brief);
    expect(topFiveCopy).toContain('5. ');
    expect(topFiveCopy).not.toContain('6. ');

    const allCopy = formatQuestionsForCopy(brief, { limit: null });
    expect(allCopy).toContain(`${brief.questions.length}. `);

    const waCopy = formatQuestionsForCopy(brief, { format: 'whatsapp' });
    expect(waCopy).toContain('*1.* ');
    expect(waCopy).not.toContain('[High]');

    // Clicking "(C) Leave out" on a tentative feature excludes it cleanly
    const blogBrief = analyzeBriefRequest('Build a website. Maybe a blog.');
    const blogItem = blogBrief.items.find((i) => i.key === 'blog');
    const afterLeaveOut = applyClientReply(blogBrief, '(C) Leave out', {
      targetItemId: blogItem?.id,
    });
    const updatedBlog = afterLeaveOut.items.find((i) => i.key === 'blog');
    expect(updatedBlog?.status).toBe('Confirmed');
    expect(updatedBlog?.scopeTag).toBe('Excluded');
  });

  it('flags implied selling/monetization verbs as Unclear unless payments or online store are Confirmed · Included', () => {
    const sellBrief = analyzeBriefRequest(
      'I need a website to sell drawings. It should have a creative, artistic look while keeping the design simple, clean, and easy to navigate without unnecessary complexity. no paypal',
    );
    const sellItem = sellBrief.items.find((i) => i.key === 'selling_intent');
    expect(sellItem?.status).toBe('Unclear');
    expect(sellItem?.quote?.toLowerCase()).toContain('sell drawings');
    expect(sellBrief.items.find((i) => i.key === 'payments')?.scopeTag).toBe('Excluded');

    const donations = analyzeBriefRequest('Build a charity website to accept donations.');
    expect(donations.items.find((i) => i.key === 'selling_intent')?.status).toBe('Unclear');

    const orders = analyzeBriefRequest('Build a bakery website to take online orders.');
    expect(orders.items.find((i) => i.key === 'selling_intent')?.status).toBe('Unclear');

    const negatedSell = analyzeBriefRequest("Build a brochure website. We don't sell anything online.");
    expect(negatedSell.items.find((i) => i.key === 'selling_intent')?.scopeTag).toBe('Excluded');

    const confirmedStore = analyzeBriefRequest('Build a website to sell drawings with UPI payments.');
    expect(confirmedStore.items.some((i) => i.key === 'selling_intent')).toBe(false);
    expect(confirmedStore.items.find((i) => i.key === 'payments')?.scopeTag).toBe('Included');
  });

  it('extracts markdown-bold and business-day relative deadline windows like "within **35 days**"', () => {
    const markdownWindow = analyzeBriefRequest(
      'I would prefer the complete website to be developed and launched within **35 days** from the official project commencement date.',
    );
    const cap = markdownWindow.items.find((i) => i.key === 'deadline_cap');
    expect(cap?.status).toBe('Confirmed');
    expect(cap?.scopeTag).toBe('Included');
    expect(cap?.quote).toContain('35 days');
    expect(markdownWindow.cards.deadline.readiness).toBe('Stated, not ready');
    expect(markdownWindow.questions.some((q) => q.cardId === 'deadline')).toBe(true);

    for (const phrase of [
      'Launch within 30 business days.',
      'Timeline of 6 weeks from kickoff.',
      'Need a 4-week turnaround for the website.',
      'Completed over the next 21 days.',
    ]) {
      const res = analyzeBriefRequest(phrase);
      expect(res.items.find((i) => i.key === 'deadline_cap')?.scopeTag, phrase).toBe('Included');
    }
  });

  it('recognizes formal Content & Asset Owner statements ("responsible for providing:", passive, and team-handled)', () => {
    const formalContent = analyzeBriefRequest(
      [
        '4. Content & Asset Owner',
        'Regarding the content and materials required for the website, I will be responsible for providing:',
        'Our official company logo.',
        'Product photographs and images.',
        'Product names, descriptions, and prices.',
        'I would expect your team to handle the website layout, UI/UX design, frontend and backend development.',
      ].join('\n'),
    );
    const owner = formalContent.items.find((i) => i.key === 'content_owner');
    expect(owner?.status).toBe('Confirmed');
    expect(owner?.scopeTag).toBe('Included');
    expect(formalContent.cards.content.readiness).toBe('Settled');

    for (const phrase of [
      'We are responsible for supplying all product photographs and descriptions.',
      'All branding materials and photos will be provided by us.',
      'I will send: logo, photos, and copy.',
      'We expect your team to write the copy and source stock photos.',
    ]) {
      const res = analyzeBriefRequest(phrase);
      expect(res.items.find((i) => i.key === 'content_owner')?.scopeTag, phrase).toBe('Included');
    }

    const nonContentEmail = analyzeBriefRequest('Build a website. I will send an email tomorrow.');
    expect(nonContentEmail.items.find((i) => i.key === 'content_owner')?.status).toBe('Missing');
  });

  it('handles FreshBite-style list exclusions ("Excluded features include ... and AI chatbot") and restaurant logo content ownership', () => {
    const freshBite = analyzeBriefRequest(
      [
        'Excluded features include a mobile application, multi-restaurant marketplace, and AI chatbot.',
        'I will provide the restaurant logo, food photographs, menu details, pricing, business information, and contact details.',
        'I expect the project to be completed within 40 days.',
      ].join('\n'),
    );
    expect(freshBite.items.find((i) => i.key === 'site_mobile_app')?.scopeTag).toBe('Excluded');
    expect(freshBite.items.find((i) => i.key === 'live_chat')?.scopeTag).toBe('Excluded');
    expect(freshBite.items.find((i) => i.key === 'content_owner')?.scopeTag).toBe('Included');
    expect(freshBite.cards.content.readiness).toBe('Settled');
    expect(freshBite.items.find((i) => i.key === 'deadline_cap')?.scopeTag).toBe('Included');
  });

  it('generalizes multi-line Pages headings, role registration, domain search, noun uploads, and "without logging in"', () => {
    const mediBridge = analyzeBriefRequest(
      [
        '### 2. Pages & Structure',
        '- Home Page',
        '- About Us',
        '- Contact Us',
        '### 3. Features',
        '1. Patient registration using mobile number or email.',
        '2. Doctor search based on specialization and location.',
        '5. Prescription uploads.',
        'We also want patients to access their medical records without logging in.',
        'We would also like to add video consultations in the future.',
      ].join('\n'),
    );
    expect(mediBridge.items.find((i) => i.key === 'page:home')?.scopeTag).toBe('Included');
    expect(mediBridge.items.find((i) => i.key === 'page:about us')?.scopeTag).toBe('Included');
    expect(mediBridge.items.find((i) => i.key === 'page:contact us')?.scopeTag).toBe('Included');
    // "Patient registration" (Included) vs "without logging in" (Excluded) triggers contradiction Unclear
    expect(mediBridge.items.some((i) => i.key === 'auth' && i.status === 'Unclear')).toBe(true);
    expect(mediBridge.items.find((i) => i.key === 'search_filter')?.scopeTag).toBe('Included');
    expect(mediBridge.items.find((i) => i.key === 'file_upload')?.scopeTag).toBe('Included');
    expect(mediBridge.items.find((i) => i.key === 'booking')?.scopeTag).toBe('Deferred');

    const regOnly = analyzeBriefRequest('1. Patient registration using mobile number or email.');
    expect(regOnly.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Included');
    const noLoginOnly = analyzeBriefRequest('Access records without logging in.');
    expect(noLoginOnly.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Excluded');
  });

  it('asks start-date clarification for duration windows, flags tight budget feasibility, and clarifies generic payments, order tracking, and catalog size', () => {
    const tightStore = analyzeBriefRequest(
      'Need an online store with login, search, cart, online payments, order tracking, and admin panel within 10 days. Budget is ₹5,000.',
    );
    const prompts = tightStore.questions.map((q) => q.prompt).join('\n');
    expect(prompts).toContain('When does "within 10 days" start');
    expect(prompts).toContain('Feasibility review:');
    expect(prompts).toContain('₹5,000');
    expect(prompts).toContain('Which payment methods do you need');
    expect(prompts).toContain('simple status updates');
    expect(prompts).toContain('how many products and categories');
  });
});
