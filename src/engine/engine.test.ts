import { describe, expect, it } from 'vitest';
import {
  LEXICON_FEATURE_DEFS,
  LEXICON_GOAL_DEFS,
  LEXICON_VAGUE_DEFS,
} from './lexicon.ts';
import {
  SAMPLE_REQUESTS,
  addChecklistItem,
  analyzeBriefRequest,
  applyClientReply,
  editChecklistItem,
  formatBriefForCopy,
  formatChecklistForCopy,
  formatQuestionsForCopy,
  removeChecklistItem,
  resolveAmbiguousMatch,
  resolveQuoteSpan,
  segmentMessage,
  setCardBuilderGuess,
  toggleChecklistItem,
  updateBriefItem,
} from './index.ts';

describe('BriefReady engine — core parsing, verification and blockers', () => {
  it('handles the worked example: vague terms, blog exclusion, Friday cap, blockers, and top question', () => {
    const input =
      "Build a modern website quickly. We don't need a blog. No later than Friday.";
    const analysis = analyzeBriefRequest(input);

    const blog = analysis.items.find((i) => i.key === 'blog');
    expect(blog?.status).toBe('Confirmed');
    expect(blog?.scopeTag).toBe('Excluded');
    expect(blog?.quote).toBe("We don't need a blog");

    const deadlineCap = analysis.items.find((i) => i.key === 'deadline_cap');
    expect(deadlineCap?.status).toBe('Confirmed');
    expect(deadlineCap?.scopeTag).toBe('Included');

    const deadlineDate = analysis.items.find((i) => i.key === 'deadline_date');
    expect(deadlineDate?.status).toBe('Unclear');

    const vagueModern = analysis.items.find((i) => i.key === 'vague:modern');
    const vagueQuickly = analysis.items.find((i) => i.key === 'vague:quickly');
    expect(vagueModern?.status).toBe('Unclear');
    expect(vagueQuickly?.status).toBe('Unclear');

    expect(analysis.cards.goal.readiness).toBe('Stated, not ready');
    expect(analysis.cards.goal.blockedBy).toEqual(['pages', 'features']);
    expect(analysis.cards.deadline.readiness).toBe('Stated, not ready');
    expect(analysis.cards.deadline.blockedBy).toEqual(['deadline', 'content']);
    expect(analysis.cards.features.readiness).toBe('Excluded');
    expect(analysis.cards.pages.readiness).toBe('Empty');
    expect(analysis.cards.content.readiness).toBe('Empty');
    expect(analysis.cards.done.readiness).toBe('Empty');

    // Content owner unlocks content + deadline + done (3 areas), so it ranks #1.
    expect(analysis.questions[0].cardId).toBe('content');
    expect(analysis.questions[0].unlocksCards.length).toBeGreaterThanOrEqual(3);
  });

  it('handles polarity traps: "not only a blog", "maybe", and "phase 2"', () => {
    const notOnly = analyzeBriefRequest('We want not only a blog, also a gallery.');
    const blogNotOnly = notOnly.items.find((i) => i.key === 'blog');
    const gallery = notOnly.items.find((i) => i.key === 'gallery');
    expect(blogNotOnly?.status).toBe('Confirmed');
    expect(blogNotOnly?.scopeTag).toBe('Included');
    expect(gallery?.status).toBe('Confirmed');
    expect(gallery?.scopeTag).toBe('Included');

    const tentative = analyzeBriefRequest('Maybe add a blog later.');
    const blogMaybe = tentative.items.find((i) => i.key === 'blog');
    expect(blogMaybe?.status).toBe('Unclear');

    const deferred = analyzeBriefRequest('Add a booking calendar in phase 2.');
    const booking = deferred.items.find((i) => i.key === 'booking');
    expect(booking?.status).toBe('Confirmed');
    expect(booking?.scopeTag).toBe('Deferred');
  });

  it('does not misread numbers like "phase 2" or "24/7" as page count or calendar date', () => {
    const input = 'Build an online store with 24/7 support and a blog in phase 2.';
    const analysis = analyzeBriefRequest(input);

    const pageCount = analysis.items.find((i) => i.key === 'page_count');
    expect(pageCount).toBeUndefined();
    expect(analysis.cards.pages.readiness).toBe('Empty');

    const deadlineDate = analysis.items.find((i) => i.key === 'deadline_date');
    expect(deadlineDate).toBeUndefined();
    expect(analysis.cards.deadline.readiness).toBe('Empty');

    const support = analysis.items.find((i) => i.key === 'support_24_7');
    expect(support?.status).toBe('Confirmed');
    expect(support?.scopeTag).toBe('Included');
  });

  it('catches buried constraints in later paragraphs and tracks bullet lists', () => {
    const sample = SAMPLE_REQUESTS[1].requestText;
    const segments = segmentMessage(sample);
    expect(segments.filter((s) => s.isBullet)).toHaveLength(3);

    const analysis = analyzeBriefRequest(sample);
    expect(analysis.coverage[0].status).toBe('No requirement found');

    const passiveLine = analysis.coverage.find((c) =>
      c.text.includes('Photos will be uploaded'),
    );
    expect(passiveLine?.status).toBe('Unmapped: Review');
    expect(passiveLine?.note).toBe('no owner stated');

    const unclearLogo = analysis.coverage.find((c) =>
      c.text.includes('Our logo might change later'),
    );
    expect(unclearLogo?.status).toBe('Unclear');

    // Buried final sentence sets target date and done criteria.
    const buriedDate = analysis.items.find((i) => i.key === 'deadline_date');
    expect(buriedDate?.status).toBe('Confirmed');
    expect(buriedDate?.text).toContain('June 10');

    const doneItem = analysis.items.find((i) => i.cardId === 'done' && i.status === 'Confirmed');
    expect(doneItem).toBeDefined();
  });

  it('holds repeated ambiguous phrases as Unclear until the user picks a match', () => {
    const text = 'Send draft by Friday and launch final site by Friday.';
    const analysis = analyzeBriefRequest(text);

    const deadlineCap = analysis.items.find((i) => i.key === 'deadline_cap');
    expect(deadlineCap?.status).toBe('Unclear');
    expect(deadlineCap?.ambiguousMatches).toHaveLength(2);

    const resolved = resolveAmbiguousMatch(analysis, deadlineCap!.id, 1);
    const updatedCap = resolved.items.find((i) => i.id === deadlineCap!.id);
    expect(updatedCap?.status).toBe('Confirmed');
    expect(updatedCap?.ambiguousMatches).toBeUndefined();
    expect(text.slice(updatedCap!.span!.start, updatedCap!.span!.end)).toBe('by Friday');
    expect(updatedCap!.span!.start).toBeGreaterThan(20);
  });

  it('normalizes curly quotes and whitespace when resolving quote spans', () => {
    const raw = 'We\u2019ll   send   the copy\nand\u00A0images.';
    const res = resolveQuoteSpan(raw, "We'll send the copy and images.", 'original');
    expect(res.matched).toBe(true);
    expect(res.span).toEqual({ start: 0, end: raw.length, sourceMessageId: 'original' });
  });
});

describe('BriefReady engine — builder guesses, exports, and client answer loop', () => {
  it('quarantines builder guesses and keeps them separated in copied output', () => {
    const base = analyzeBriefRequest("Build a modern website quickly. We don't need a blog.");
    const withGuess = setCardBuilderGuess(base, 'pages', '4 pages (Home, About, Services, Contact)');

    // Guessing must NOT flip the card into Confirmed/Settled.
    expect(withGuess.cards.pages.readiness).toBe('Empty');
    expect(
      withGuess.questions.some(
        (q) => q.source === 'builder_guess' && q.prompt.includes('4 pages'),
      ),
    ).toBe(true);

    const exported = formatBriefForCopy(withGuess);
    const confirmedSection = exported.split('2. UNCLEAR')[0];
    const guessSection = exported.split('4. BUILDER GUESSES')[1];

    expect(confirmedSection).not.toContain('4 pages');
    expect(guessSection).toContain('Builder guess, not confirmed');
    expect(guessSection).toContain('4 pages (Home, About, Services, Contact)');

    // Manual edits on a brief item also get marked as builder edits, not client quotes.
    const websiteItem = withGuess.items.find((i) => i.key === 'site_website');
    const edited = updateBriefItem(withGuess, websiteItem!.id, {
      text: '5-page brochure website',
    });
    expect(formatBriefForCopy(edited)).toContain('[Builder edit]: 5-page brochure website');
  });

  it('rejects vague acknowledgements like "Sounds good" in the client answer loop', () => {
    const initial = analyzeBriefRequest("Build a modern website quickly. No later than Friday.");
    const afterVague = applyClientReply(initial, 'Sounds good, thanks!');

    expect(afterVague.lastReplyOutcome?.ignoredAsVague).toBe(true);
    expect(afterVague.lastReplyOutcome?.resolvedItemIds).toHaveLength(0);
    expect(afterVague.cards.pages.readiness).toBe('Empty');
    expect(afterVague.cards.content.readiness).toBe('Empty');
    expect(afterVague.cards.deadline.readiness).toBe('Stated, not ready');
  });

  it('resolves open gaps with reply quotes and flags scope contradictions without overwriting', () => {
    const initial = analyzeBriefRequest(SAMPLE_REQUESTS[0].requestText);
    const updated = applyClientReply(initial, SAMPLE_REQUESTS[0].suggestedReply!);

    expect(updated.lastReplyOutcome?.ignoredAsVague).toBe(false);
    expect(updated.cards.pages.readiness).toBe('Settled');
    expect(updated.cards.content.readiness).toBe('Settled');
    expect(updated.cards.deadline.readiness).toBe('Settled');

    const dateItem = updated.items.find(
      (i) => i.cardId === 'deadline' && i.key === 'deadline_date',
    );
    expect(dateItem?.status).toBe('Confirmed');
    expect(dateItem?.sourceMessageId).toBe('reply-1');
    expect(dateItem?.quote).toBe('May 22');

    // Original excluded blog must stay Excluded while generating a conflict record.
    const blogItem = updated.items.find((i) => i.key === 'blog');
    expect(blogItem?.scopeTag).toBe('Excluded');
    expect(updated.conflicts).toHaveLength(1);
    expect(updated.conflicts[0].originalQuote).toBe("We don't need a blog");
    expect(updated.conflicts[0].replyMessageId).toBe('reply-1');

    const briefCopy = formatBriefForCopy(updated);
    expect(briefCopy).toContain('UNRESOLVED CONFLICTS');
    expect(briefCopy).toContain('Quote [Reply #1]: "May 22"');

    const checklistCopy = formatChecklistForCopy(updated);
    expect(checklistCopy).toContain('Blog (Excluded — do not build)');
    expect(checklistCopy).toContain('To be confirmed');

    const questionsCopy = formatQuestionsForCopy(updated);
    expect(questionsCopy).toContain('What counts as "finished"');
  });

  it('keeps sibling positive clauses Included after "don\'t need X and we want Y"', () => {
    const res = analyzeBriefRequest(
      "We don't need a blog and we want a gallery. No newsletter or booking.",
    );
    expect(res.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    expect(res.items.find((i) => i.key === 'gallery')?.scopeTag).toBe('Included');
    expect(res.items.find((i) => i.key === 'newsletter')?.scopeTag).toBe('Excluded');
    expect(res.items.find((i) => i.key === 'booking')?.scopeTag).toBe('Excluded');
  });

  it('handles empty input, URLs/abbreviations, and duplicate vague terms cleanly', () => {
    const empty = analyzeBriefRequest('   \n  ');
    expect(empty.coverage).toHaveLength(0);
    expect(empty.items.every((i) => i.status === 'Missing')).toBe(true);
    expect(formatBriefForCopy(empty)).toContain('To be confirmed');

    const withUrls = segmentMessage(
      'Check https://example.com or email hi@example.com for e.g. Home and About.',
    );
    expect(withUrls).toHaveLength(1);

    const repeatedVague = analyzeBriefRequest('Simple layout and simple navigation.');
    const vagueSimple = repeatedVague.items.find((i) => i.key === 'vague:simple');
    expect(vagueSimple?.ambiguousMatches).toHaveLength(2);
    const picked = resolveAmbiguousMatch(repeatedVague, vagueSimple!.id, 0);
    expect(picked.items.find((i) => i.id === vagueSimple!.id)?.status).toBe('Unclear');
  });

  it('supports option A/B reply, targetItemId reply, date conflict detection, and checklist edits', () => {
    const base = analyzeBriefRequest('Build a website. Launch on June 10.');
    const afterOptionA = applyClientReply(base, '1A');
    expect(
      afterOptionA.items.find((i) => i.key === 'content_owner')?.text,
    ).toContain('Client provides');

    const afterDateChange = applyClientReply(afterOptionA, 'Actually move launch to June 20.');
    expect(afterDateChange.conflicts).toHaveLength(1);
    expect(afterDateChange.conflicts[0].originalQuote).toContain('June 10');
    expect(afterDateChange.conflicts[0].replyQuote).toBe('June 20');

    const missingDone = afterDateChange.items.find((i) => i.cardId === 'done' && i.status === 'Missing');
    const afterTargeted = applyClientReply(afterDateChange, 'Done when DNS switches over.', {
      targetItemId: missingDone!.id,
    });
    expect(afterTargeted.cards.done.readiness).toBe('Settled');

    const added = addChecklistItem(afterTargeted, 'done', 'Test mobile Safari');
    const custom = added.checklist.find((c) => c.text === 'Test mobile Safari')!;
    const toggled = toggleChecklistItem(added, custom.id);
    expect(toggled.checklist.find((c) => c.id === custom.id)?.checked).toBe(true);
    const edited = editChecklistItem(toggled, custom.id, 'Test Chrome and Safari');
    expect(edited.checklist.find((c) => c.id === custom.id)?.provenance).toBe('builder');
    expect(formatChecklistForCopy(edited)).toContain('Test Chrome and Safari');
    const removed = removeChecklistItem(edited, custom.id);
    expect(removed.checklist.find((c) => c.id === custom.id)).toBeUndefined();
  });

  it('keeps every lexicon phrase starting with an alphanumeric token so bucket indexing never drops entries', () => {
    const allGroups = [...LEXICON_GOAL_DEFS, ...LEXICON_FEATURE_DEFS, ...LEXICON_VAGUE_DEFS];
    const dropped: string[] = [];
    for (const group of allGroups) {
      for (const phrase of group.phrases) {
        const normalized = phrase.toLowerCase().replace(/\s+/g, ' ').trim();
        if (!normalized || !/^[a-z0-9]+/i.test(normalized)) {
          dropped.push(phrase);
        }
      }
    }
    expect(dropped).toEqual([]);
  });
});
