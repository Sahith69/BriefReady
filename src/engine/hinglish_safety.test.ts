import { describe, expect, it } from 'vitest';
import {
  HINGLISH_UNVERIFIED_REASON,
  analyzeBriefRequest,
  classifyHinglishPolarity,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  isHinglishClause,
} from './index.ts';

const TEMPLATE_NOUNS: ReadonlyArray<readonly [string, string]> = [
  ['blog', 'blog'],
  ['live chat', 'live_chat'],
  ['login', 'auth'],
  ['payment gateway', 'payments'],
  ['photo gallery', 'gallery'],
  ['contact form', 'contact_form'],
];

const EXCLUDE_PREDS = [
  'nahi chahiye',
  'mat rakhna',
  'bilkul nahi',
  'hata do',
  'skip karo',
] as const;

const INCLUDE_PREDS = ['chahiye', 'add karo', 'banao'] as const;
const DEFER_PREDS = ['abhi nahi chahiye', 'baad mein karenge'] as const;

describe('Hinglish Layer A & Layer B: fail-closed detection + SOV grammar', () => {
  it('never turns unknown or uncertain Hinglish queries into Confirmed · Included (fails closed to Unclear)', () => {
    const unknownOrUncertainCases = [
      'Blog ka kya scene hai?',
      'Blog chahiye ya nahi?',
      'Blog shayad chahiye',
      'Kya login rakhna hai?',
    ];

    for (const input of unknownOrUncertainCases) {
      const analysis = analyzeBriefRequest(input);
      expect(analysis.clauses?.some((c) => c.flags.hinglish)).toBe(true);
      const included = analysis.items.filter(
        (i) => i.scopeTag === 'Included' && i.status === 'Confirmed',
      );
      expect(included).toHaveLength(0);
      expect(
        analysis.items.some(
          (i) => i.status === 'Unclear' && i.reason === HINGLISH_UNVERIFIED_REASON,
        ),
      ).toBe(true);
    }

    const devanagariOnly = analyzeBriefRequest('ब्लॉग नहीं चाहिए');
    expect(isHinglishClause('ब्लॉग नहीं चाहिए')).toBe(true);
    expect(devanagariOnly.clauses?.some((c) => c.flags.hinglish)).toBe(true);
    expect(
      devanagariOnly.items.filter((i) => i.scopeTag === 'Included' && i.status === 'Confirmed'),
    ).toHaveLength(0);
  });

  it('classifies grammar templates across NOUNS x EXCLUDE / INCLUDE / DEFER predicates', () => {
    for (const [noun, expectedKey] of TEMPLATE_NOUNS) {
      for (const pred of EXCLUDE_PREDS) {
        const res = analyzeBriefRequest(`${noun} ${pred}`);
        const item = res.items.find((i) => i.key === expectedKey);
        expect(item?.status).toBe('Confirmed');
        expect(item?.scopeTag).toBe('Excluded');
        expect(res.clauses?.some((c) => c.flags.hinglish)).toBe(true);
      }

      for (const pred of INCLUDE_PREDS) {
        const res = analyzeBriefRequest(`${noun} ${pred}`);
        const item = res.items.find((i) => i.key === expectedKey);
        expect(item?.status).toBe('Confirmed');
        expect(item?.scopeTag).toBe('Included');
        expect(res.clauses?.some((c) => c.flags.hinglish)).toBe(true);
      }

      for (const pred of DEFER_PREDS) {
        const res = analyzeBriefRequest(`${noun} ${pred}`);
        const item = res.items.find((i) => i.key === expectedKey);
        expect(item?.status).toBe('Confirmed');
        expect(item?.scopeTag).toBe('Deferred');
        expect(res.clauses?.some((c) => c.flags.hinglish)).toBe(true);
      }
    }
  });

  it('scopes Hinglish trailing predicates backward across aur/ya noun lists while splitting clause boundaries cleanly', () => {
    const deferredList = analyzeBriefRequest('Blog aur payment gateway abhi nahi chahiye.');
    expect(deferredList.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Deferred');
    expect(deferredList.items.find((i) => i.key === 'payments')?.scopeTag).toBe('Deferred');

    const excludedList = analyzeBriefRequest('Live chat ya login mat rakhna.');
    expect(excludedList.items.find((i) => i.key === 'live_chat')?.scopeTag).toBe('Excluded');
    expect(excludedList.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Excluded');

    const includedList = analyzeBriefRequest('Photo gallery aur contact form chahiye.');
    expect(includedList.items.find((i) => i.key === 'gallery')?.scopeTag).toBe('Included');
    expect(includedList.items.find((i) => i.key === 'contact_form')?.scopeTag).toBe('Included');

    // Mixed polarity across comma, English 'but', Hindi 'aur' with prior predicate, and 'par'
    for (const mixedInput of [
      'Blog nahi chahiye, contact form chahiye',
      'Blog nahi chahiye but add a contact form',
      'Blog nahi chahiye aur contact form chahiye',
      'Blog nahi chahiye par contact form chahiye',
    ]) {
      const mixed = analyzeBriefRequest(mixedInput);
      const blog = mixed.items.find((i) => i.key === 'blog');
      const form = mixed.items.find((i) => i.key === 'contact_form');
      expect(blog?.status).toBe('Confirmed');
      expect(blog?.scopeTag).toBe('Excluded');
      expect(form?.status).toBe('Confirmed');
      expect(form?.scopeTag).toBe('Included');
    }

    const mixedClinic = analyzeBriefRequest(
      'Build a clinic website. Blog aur payments nahi chahiye.',
    );
    expect(mixedClinic.items.find((i) => i.key === 'site_website')?.scopeTag).toBe('Included');
    expect(mixedClinic.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    expect(mixedClinic.items.find((i) => i.key === 'payments')?.scopeTag).toBe('Excluded');
  });

  it('handles Devanagari and spelling variants uniformly via normalization', () => {
    for (const variant of [
      'Blog nahi chahiye',
      'Blog nahin chaiye',
      'Blog nhi chahie',
      'Blog nai chaahiye',
      'Blog नहीं चाहिए',
    ]) {
      expect(isHinglishClause(variant)).toBe(true);
      expect(classifyHinglishPolarity(variant)?.scopeTag).toBe('Excluded');
      const parsed = analyzeBriefRequest(variant);
      expect(parsed.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    }
  });

  it('does not trigger Hinglish handling on English negative-control sentences containing mat/do/par/banana or colliding tokens', () => {
    const englishNegativeControls = [
      'Keep the doormat design clean with a contact form.',
      'Do the login first before building the dashboard.',
      'That feature parity is par for the course on ecommerce stores.',
      'Need a banana smoothie shop website with a menu gallery.',
      'Do the setup to me via our SE office.',
      'Ho, hai there to see me!',
      'Keep it simple matlab',
      'Fix this isse before launch.',
    ];

    for (const text of englishNegativeControls) {
      expect(isHinglishClause(text)).toBe(false);
      const res = analyzeBriefRequest(text);
      expect(res.clauses?.some((c) => c.flags.hinglish)).toBe(false);
      expect(res.items.some((i) => i.reason === HINGLISH_UNVERIFIED_REASON)).toBe(false);
    }

    // Structural Hindi grammar and verb families trigger reliably
    for (const grammarText of [
      'Isse 10 din ke andar complete karni hai',
      'Hum payment gateway baad mein add karein',
      'User login add karunga',
      'Design alag se banwani hai',
    ]) {
      const a = analyzeBriefRequest(grammarText);
      expect(a.clauses?.some((c) => c.flags.hinglish)).toBe(true);
    }
  });

  it('handles Hinglish follow-ups in diffAgainstScopeBaseline accurately across restatement, creep, and unverified cases', () => {
    const baseline = createScopeBaseline(
      analyzeBriefRequest('Clinic website with booking. Explicitly no blog and no payments.'),
    );

    const restateDiff = diffAgainstScopeBaseline(
      baseline,
      'Blog aur online payments bilkul nahi chahiye.',
    );
    expect(restateDiff.hasCreep).toBe(false);

    const unclearDiff = diffAgainstScopeBaseline(
      baseline,
      'Blog aur online payments ka kya scene hai?',
    );
    expect(unclearDiff.hasCreep).toBe(false);
    expect(unclearDiff.hasUnclearShift).toBe(true);
    expect(
      unclearDiff.findings.every(
        (f) => f.status === 'Unclear' && f.label === HINGLISH_UNVERIFIED_REASON,
      ),
    ).toBe(true);

    const creepDiff = diffAgainstScopeBaseline(baseline, 'Online payments add karo');
    expect(creepDiff.hasCreep).toBe(true);
    expect(creepDiff.findings.some((f) => f.kind === 'rerequested_exclusion')).toBe(true);
  });

  it('sets immutable ClauseFlags on analysis.clauses even when item.reason is overwritten by date/vague errors or nothing matches', () => {
    // 1. Date overwrite case: date check sets item.reason to invalid date, but clause flags still preserve hinglish=true
    const dateCase = analyzeBriefRequest('31/2/27 ke andar submit karni hai');
    expect(dateCase.clauses?.some((c) => c.flags.hinglish)).toBe(true);
    const dateItem = dateCase.items.find((i) => i.key === 'deadline_date');
    expect(dateItem?.status).toBe('Unclear');
    expect(dateItem?.reason).toBe('not a valid calendar date');

    // 2. Vague-only clause case: vague prompt overwrites item.reason, yet clause flag persists
    const vagueOnly = analyzeBriefRequest('Simple aur clean layout hona chahiye');
    expect(vagueOnly.clauses?.some((c) => c.flags.hinglish)).toBe(true);
    expect(vagueOnly.items.some((i) => i.key?.startsWith('vague:'))).toBe(true);
    expect(vagueOnly.items.some((i) => i.reason === HINGLISH_UNVERIFIED_REASON)).toBe(false);

    // 3. Unmapped lexicon clause case: zero mapped items, yet clause flag persists
    const unmapped = analyzeBriefRequest('Iska overall feel bilkul mast hona chahiye');
    expect(unmapped.clauses?.some((c) => c.flags.hinglish)).toBe(true);
    expect(unmapped.items.some((i) => i.reason === HINGLISH_UNVERIFIED_REASON)).toBe(false);
  });

  it('handles calendar ambiguity explicitly alongside invalid dates and unambiguous DD/MM', () => {
    const ambiguous = analyzeBriefRequest('Launch website by 04/05/2027', {
      referenceDate: new Date('2026-12-18T00:00:00Z'),
    });
    const ambDate = ambiguous.items.find((i) => i.key === 'deadline_date');
    expect(ambDate?.status).toBe('Unclear');
    expect(ambDate?.reason).toContain('ambiguous');

    const validDmy = analyzeBriefRequest('Launch website by 21/01/2027', {
      referenceDate: new Date('2026-12-18T00:00:00Z'),
    });
    const okDate = validDmy.items.find((i) => i.key === 'deadline_date');
    expect(okDate?.status).toBe('Confirmed');
    expect(okDate?.scopeTag).toBe('Included');

    const invalidFeb = analyzeBriefRequest('Launch website by 31/2/27', {
      referenceDate: new Date('2026-12-18T00:00:00Z'),
    });
    const badDate = invalidFeb.items.find((i) => i.key === 'deadline_date');
    expect(badDate?.status).toBe('Unclear');
    expect(badDate?.reason).toBe('not a valid calendar date');
  });
});
