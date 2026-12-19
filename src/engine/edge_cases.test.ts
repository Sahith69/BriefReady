import { describe, expect, it } from 'vitest';
import {
  analyzeBriefRequest,
  applyClientReply,
  editChecklistItem,
  lintScopeEdit,
  resolveScopeConflict,
  setCardBuilderGuess,
  updateBriefItem,
} from './index.ts';

describe('Deep edge-case & workflow perfection suite (TDD)', () => {
  it('excludes alternatives after "instead of" and "except" without blocking the main goal', () => {
    const insteadOf = analyzeBriefRequest('We want a website instead of an online store.');
    expect(insteadOf.items.find((i) => i.key === 'site_website')?.status).toBe('Confirmed');
    expect(insteadOf.items.find((i) => i.key === 'site_website')?.scopeTag).toBe('Included');
    expect(insteadOf.items.find((i) => i.key === 'site_ecommerce')?.scopeTag).toBe('Excluded');

    const exceptPricing = analyzeBriefRequest('Build Home, About, and Services pages except the pricing page.');
    expect(exceptPricing.items.find((i) => i.key === 'page:pricing')?.scopeTag).toBe('Excluded');
    expect(exceptPricing.items.find((i) => i.key === 'page:home')?.scopeTag).toBe('Included');

    const negativeExcept = analyzeBriefRequest('No extra features except a contact form.');
    expect(negativeExcept.items.find((i) => i.key === 'contact_form')?.scopeTag).toBe('Included');
  });

  it('keeps "don\'t know if", "haven\'t decided", and tentative questions Unclear rather than Excluded or Confirmed', () => {
    const unknown = analyzeBriefRequest("We don't know if we need a blog yet. Payments haven't been decided.");
    expect(unknown.items.find((i) => i.key === 'blog')?.status).toBe('Unclear');
    expect(unknown.items.find((i) => i.key === 'payments')?.status).toBe('Unclear');

    const q = analyzeBriefRequest('Should we include a blog? Do we need online payments? Is SEO necessary?');
    expect(q.items.find((i) => i.key === 'blog')?.status).toBe('Unclear');
    expect(q.items.find((i) => i.key === 'payments')?.status).toBe('Unclear');
    expect(q.items.find((i) => i.key === 'seo')?.status).toBe('Unclear');
  });

  it('captures "4 or 5 pages" ranges as Unclear and avoids negated vague words', () => {
    const rangeRes = analyzeBriefRequest('Need 4 or 5 pages, budget is around $500.');
    const pages = rangeRes.items.find((i) => i.key === 'page_count');
    expect(pages?.status).toBe('Unclear');
    expect(pages?.quote).toBe('4 or 5 pages');
    expect(rangeRes.items.find((i) => i.key === 'budget')?.status).toBe('Unclear');

    const notUrgent = analyzeBriefRequest("Build a 3-page website. Launch isn't urgent.");
    expect(notUrgent.items.find((i) => i.key === 'vague:urgent')).toBeUndefined();
  });

  it('propagates trailing uncertainty across "and" subjects ("Our logo and photos might change later")', () => {
    const res = analyzeBriefRequest('Our logo and photos might change later.');
    expect(res.items.find((i) => i.key === 'logo')?.status).toBe('Unclear');
    expect(res.items.find((i) => i.key === 'unclear_asset')?.status).toBe('Unclear');
    expect(res.cards.features.readiness).not.toBe('Settled');
  });

  it('excludes affirmative "forget the blog" while keeping "don\'t forget the blog" Included', () => {
    const excl = analyzeBriefRequest('Build a website. Forget the blog for this project.');
    expect(excl.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');

    const incl = analyzeBriefRequest("Build a website. Don't forget the blog.");
    expect(incl.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Included');
  });

  it('reconciles self-contradictory statements inside the initial message as Unclear instead of Settled', () => {
    const selfContra = analyzeBriefRequest('We want a blog. Actually forget the blog.');
    expect(selfContra.cards.features.readiness).toBe('Stated, not ready');
    expect(selfContra.items.some((i) => i.key === 'blog' && i.status === 'Unclear')).toBe(true);

    const dateContra = analyzeBriefRequest(
      'Build a website. We will send text and photos. Launch on May 10. Wait, launch on June 20.',
    );
    expect(dateContra.cards.deadline.readiness).toBe('Stated, not ready');
    expect(dateContra.items.some((i) => i.key === 'deadline_date' && i.status === 'Unclear')).toBe(true);
  });

  it('clears stale builderGuess when client reply confirms the card, formats conflict labels cleanly, and syncs adopted conflicts into checklist and missing gaps', () => {
    const guessed = setCardBuilderGuess(
      analyzeBriefRequest('Build a website. We don\'t need a blog.'),
      'pages',
      '5 pages',
    );
    const repliedPages = applyClientReply(guessed, 'We need 4 pages.');
    expect(repliedPages.cards.pages.readiness).toBe('Settled');
    expect(repliedPages.cards.pages.builderGuess).toBeUndefined();
    expect(
      repliedPages.questions.some((q) => q.cardId === 'pages' && q.source === 'builder_guess'),
    ).toBe(false);

    // Reply #1 adds blog conflict, Reply #2 or resolveScopeConflict cleans up missing gap & stale edited exclusion row.
    const orig = analyzeBriefRequest('Build a website. We don\'t need a blog.');
    const blogChk = orig.checklist.find((c) => c.text.includes('Blog'))!;
    const edited = editChecklistItem(orig, blogChk.id, 'Verify no blog module exists');
    const conflicted = applyClientReply(edited, 'Actually add a blog.');
    expect(conflicted.conflicts).toHaveLength(1);
    expect(conflicted.conflicts[0].summary).toContain('Original Request');

    const adopted = resolveScopeConflict(conflicted, conflicted.conflicts[0].id, 'adopted_reply');
    expect(adopted.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Included');
    expect(adopted.items.some((i) => i.id === 'missing-features')).toBe(false);
    expect(
      adopted.checklist.some((c) => c.text === 'Blog' && c.scopeTag === 'Included'),
    ).toBe(true);
    expect(
      adopted.checklist.some((c) => c.text === 'Verify no blog module exists'),
    ).toBe(false);

    // Direct manual confirmation on a Missing item converts its status and removes the TBC gap.
    const manualPage = updateBriefItem(
      orig,
      orig.items.find((i) => i.id === 'missing-pages')!.id,
      { status: 'Confirmed', text: '6 custom pages' },
    );
    expect(manualPage.items.some((i) => i.status === 'Missing' && i.cardId === 'pages')).toBe(
      false,
    );
    expect(manualPage.cards.pages.readiness).toBe('Settled');

    // Confirming an Unclear page-count item removes the separate `missing-pages` gap item automatically.
    const unclearPages = analyzeBriefRequest('Need 4 or 5 pages.');
    const resolvedPages = updateBriefItem(
      unclearPages,
      unclearPages.items.find((i) => i.key === 'page_count')!.id,
      { status: 'Confirmed', text: '5 pages' },
    );
    expect(resolvedPages.items.some((i) => i.id === 'missing-pages')).toBe(false);
  });

  it('handles Priority 2 guarded verb-object uploads, o-bullets/compounds, spoken budgets, and explicit reverse self-repair', () => {
    // 1. Verb-object upload with negative guards
    const uploadPos = analyzeBriefRequest('Website where learners upload assignment PDFs and attach receipt images.');
    expect(uploadPos.items.some((i) => i.key === 'file_upload' && i.scopeTag === 'Included')).toBe(true);

    const uploadNegSpeed = analyzeBriefRequest('Make sure upload speed is fast.');
    expect(uploadNegSpeed.items.some((i) => i.key === 'file_upload')).toBe(false);

    const uploadNegEmail = analyzeBriefRequest('Please attach the invoice to the email.');
    expect(uploadNegEmail.items.some((i) => i.key === 'file_upload')).toBe(false);

    // 2. "o " inline Word/Upwork bullets & spacing/bilingual compounds
    const oList = analyzeBriefRequest('o Customized WordPress o Multi Lingual o Dynamic Forms o Web Chat');
    expect(oList.items.some((i) => i.key === 'multilingual' && i.scopeTag === 'Included')).toBe(true);
    expect(oList.items.some((i) => i.key === 'contact_form' && i.scopeTag === 'Included')).toBe(true);
    expect(oList.items.some((i) => i.key === 'live_chat' && i.scopeTag === 'Included')).toBe(true);
    expect(oList.coverage.filter((s) => s.isBullet).length).toBeGreaterThanOrEqual(4);

    // 3. Spoken number-word budgets & ambiguity checks
    const spokenExact = analyzeBriefRequest('Portfolio website with gallery. Budget is two thousand dollars.');
    expect(spokenExact.items.find((i) => i.key === 'budget')?.status).toBe('Confirmed');
    expect(spokenExact.items.find((i) => i.key === 'budget')?.quote).toMatch(/two thousand dollars/i);

    const spokenAmbig = analyzeBriefRequest('Website. Budget is around two thousand dollars.');
    expect(spokenAmbig.items.find((i) => i.key === 'budget')?.status).toBe('Unclear');

    // 4. Reverse self-repair with explicit marker vs un-marked contradiction
    const repaired = analyzeBriefRequest(
      'Need a website. Actually skip the contact form? No wait keep the contact form.',
    );
    const cf = repaired.items.find((i) => i.key === 'contact_form');
    expect(cf?.status).toBe('Confirmed');
    expect(cf?.scopeTag).toBe('Included');

    const unmarkedContra = analyzeBriefRequest('Need a website. Include blog. Skip the blog.');
    expect(unmarkedContra.items.find((i) => i.key === 'blog')?.status).toBe('Unclear');
  });

  it('propagates exclusion verbs across coordinated non-verbal lists and slash pairs without leaking Included', () => {
    const excludePair = analyzeBriefRequest('Website needed. Exclude Stripe billing and public blog.');
    expect(excludePair.items.find((i) => i.key === 'subscription_billing')?.scopeTag).toBe('Excluded');
    expect(excludePair.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');

    const slashPair = analyzeBriefRequest('No client portal/login and no live chat.');
    expect(slashPair.items.find((i) => i.key === 'site_webapp')?.scopeTag).toBe('Excluded');
    expect(slashPair.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Excluded');
    expect(slashPair.items.find((i) => i.key === 'live_chat')?.scopeTag).toBe('Excluded');

    const noCompoundOr = analyzeBriefRequest(
      'No booking engine or ecommerce checkout—people wire transfer after calling.',
    );
    expect(
      noCompoundOr.items.filter((i) => i.status === 'Confirmed' && i.scopeTag === 'Included'),
    ).toHaveLength(0);

    // Positive article reset counter-case: "no accounts and a blog" must leave blog Included
    const positiveReset = analyzeBriefRequest('No accounts and a blog.');
    expect(positiveReset.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Excluded');
    expect(positiveReset.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Included');

    const excludeBar = analyzeBriefRequest('Exclude login and a gallery.');
    expect(excludeBar.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Excluded');
    expect(excludeBar.items.find((i) => i.key === 'gallery')?.scopeTag).toBe('Excluded');
  });

  it('catches dropped qualitative strict-scope qualifiers while leaving constraint-preserving rewrites clean', () => {
    const geo = analyzeBriefRequest(
      'Our landscaping site should attract residential clients strictly within Austin metro zip codes, and the full project must stay under $2,000.',
    );
    const goalItem = geo.items.find((i) => i.cardId === 'goal' && i.provenance !== 'builder');
    expect(goalItem).toBeDefined();

    // Dropping "strictly within Austin metro" warns drops_constraint
    const dropped = lintScopeEdit('Generate residential landscaping leads through the website', geo, {
      targetCardId: 'goal',
      editingItemId: goalItem?.id,
    });
    expect(dropped.some((w) => w.kind === 'drops_constraint')).toBe(true);

    // Preserving the Austin metro restriction stays clean
    const preserved = lintScopeEdit(
      'Generate residential landscaping leads within Austin metro zip codes',
      geo,
      {
        targetCardId: 'goal',
        editingItemId: goalItem?.id,
      },
    );
    expect(preserved.some((w) => w.kind === 'drops_constraint')).toBe(false);

    // Variant: audience/tier restriction
    const b2b = analyzeBriefRequest(
      'We need a portal website limited to enterprise hospital buyers.',
    );
    const b2bGoal = b2b.items.find((i) => i.cardId === 'goal' && i.provenance !== 'builder');
    expect(
      lintScopeEdit('Portal website for general public shoppers', b2b, {
        targetCardId: 'goal',
        editingItemId: b2bGoal?.id,
      }).some((w) => w.kind === 'drops_constraint'),
    ).toBe(true);
    expect(
      lintScopeEdit('Portal website for enterprise hospital buyers', b2b, {
        targetCardId: 'goal',
        editingItemId: b2bGoal?.id,
      }).some((w) => w.kind === 'drops_constraint'),
    ).toBe(false);
  });

  it('extracts budgets followed by m-starting words ("$3,000 max", "$2,500 monthly") and triggers implicit-commerce follow-up packs', () => {
    for (const phrase of [
      "We've got $3,000 max for this store.",
      'Budget is $2,500 monthly for maintenance.',
      'Limit ₹40,000 minimum budget.',
    ]) {
      const a = analyzeBriefRequest(phrase);
      const b = a.items.find((i) => i.key === 'budget');
      expect(b, `Expected budget in "${phrase}"`).toBeDefined();
      expect(b?.quote).not.toMatch(/\s+m$/i);
    }

    // Implicit selling ("to sell drawings") should ask about payment, fulfillment & artwork photography cleanly
    const art = analyzeBriefRequest('Need a website to sell drawings.');
    const sellQ = art.questions.find((q) => /pay and receive/i.test(q.prompt));
    expect(sellQ).toBeDefined();
    expect(sellQ?.prompt).toContain('printed & shipped vs. digital download');
    expect(sellQ?.prompt).toContain('photos');
    // Domain pack for confirmed portfolio
    const port = analyzeBriefRequest('Need a portfolio website.');
    expect(port.questions.some((q) => q.id === 'q-dp-port-count')).toBe(true);
  });

  it('gates deadline items on project intent and splits em-dash rationale after negated feature lists', () => {
    const inquiry = analyzeBriefRequest(
      "Are you free in Q1 2027 for some freelance consulting? Just checking your availability before my team figures out whether we're even doing a rebuild.",
    );
    expect(inquiry.items.some((i) => i.key === 'deadline_cap' || i.key === 'deadline_date')).toBe(false);

    const realProject = analyzeBriefRequest('Need a bakery site, launch Q1 2027.');
    expect(realProject.items.some((i) => i.key === 'deadline_cap' || i.key === 'deadline_date')).toBe(true);

    const negatedDash = analyzeBriefRequest(
      'No booking engine or ecommerce checkout—people wire transfer after calling.',
    );
    expect(negatedDash.items.filter((i) => i.scopeTag === 'Included')).toHaveLength(0);
    const dashClause = negatedDash.coverage.find((s) => /booking engine/i.test(s.text));
    expect(dashClause?.text).toBe('No booking engine or ecommerce checkout');
    expect(dashClause?.text).not.toMatch(/wire transfer/i);

    const positiveDash = analyzeBriefRequest('Need booking—people reserve online.');
    expect(positiveDash.items.find((i) => i.key === 'booking')?.scopeTag).toBe('Included');
  });

  it('keeps repeated consistent Included features confirmed and recognizes provide-you-with ownership', () => {
    const repeatedAuth = analyzeBriefRequest(
      'Create a web app where customers log in and see private data once they log in.',
    );
    expect(repeatedAuth.items.find((i) => i.key === 'auth')?.status).toBe('Confirmed');
    expect(repeatedAuth.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Included');

    const owner = analyzeBriefRequest(
      'Rebuild my website: I will provide you with domain, logo, and disclaimer.',
    );
    expect(owner.items.find((i) => i.key === 'content_owner')?.status).toBe('Confirmed');

    const features = analyzeBriefRequest(
      'Add an email marketing campaign, a search button, and live feeds of social networks.',
    );
    expect(features.items.find((i) => i.key === 'newsletter')?.scopeTag).toBe('Included');
    expect(features.items.find((i) => i.key === 'search_filter')?.scopeTag).toBe('Included');
    expect(features.items.find((i) => i.key === 'social_links')?.scopeTag).toBe('Included');
  });
});
