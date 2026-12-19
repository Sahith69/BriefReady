import { describe, expect, it } from 'vitest';
import {
  HINGLISH_UNVERIFIED_REASON,
  analyzeBriefRequest,
  classifyHinglishPolarity,
  classifyPolarity,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  isHinglishClause,
  partitionChecklistItems,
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

  it('never turns conditional Hinglish clauses (agar/warna/jab/toh...warna) into Excluded or Included', () => {
    const conditionalCases = [
      'Agar ranking ke liye compulsory hai toh rakhte hain warna skip karo',
      'Agar blog zaruri hai toh add karo warna skip hi karo',
      'Jab volume badega tab delivery tracking add kar lenge',
      'Maybe 3-4 mahine baad online payment gateway and delivery tracking add kar lenge jab volume badega',
    ];
    for (const input of conditionalCases) {
      const res = analyzeBriefRequest(input);
      expect(res.clauses?.some((c) => c.flags.hinglish)).toBe(true);
      const confirmed = res.items.filter(
        (i) => i.status === 'Confirmed' && (i.scopeTag === 'Included' || i.scopeTag === 'Excluded'),
      );
      expect(confirmed).toHaveLength(0);
    }
  });

  it('handles realistic Hinglish WhatsApp briefs safely without false conflicts, channel hallucinations, or duplicate payment rows', () => {
    // 1. Bakery WhatsApp brief: heavy/slow site quality constraint + popup exclusion + deferred tracking/payments + redirect question
    const bakery = analyzeBriefRequest(
      'Hi bro, mera ek chota bakery hai Indiranagar side, mostly custom cakes & brownies. Mujhe ek simple website chahiye jaha log photos dekh sake aur seedha order daal sake (ya whatsapp pe redirect ho jaye order details k sath, jo bhi better ho). ek cheez bhai - mujhe bilkul b heavy/slow site ya popup vagera nhi chahiye, log irritate hoke band kar dete h. Abhi bas normal catalogue + order rakhna h, maybe 3-4 mahine baad online payment gateway and delivery tracking add kar lenge jab volume badega. Rates batao approx kitna padega?',
    );
    expect(bakery.clauses?.every((c) => c.flags.hinglish)).toBe(true);
    expect(bakery.items.find((i) => i.key === 'site_website')?.status).toBe('Confirmed');
    expect(bakery.items.find((i) => i.key === 'site_website')?.scopeTag).toBe('Included');
    expect(bakery.items.find((i) => i.key === 'popups')?.scopeTag).toBe('Excluded');
    expect(bakery.items.find((i) => i.key === 'performance_constraint')?.scopeTag).toBe('Included');
    const bakeryPartition = partitionChecklistItems(bakery.checklist);
    expect(bakeryPartition.constraints.some((c) => /Performance constraint/i.test(c.text))).toBe(true);
    expect(bakeryPartition.deliverables.some((d) => /Performance constraint/i.test(d.text))).toBe(false);
    expect(bakery.items.find((i) => i.key === 'gallery')?.scopeTag).toBe('Included');
    expect(bakery.items.find((i) => i.key === 'inventory_catalog')?.scopeTag).toBe('Included');
    expect(bakery.items.find((i) => i.key === 'order_tracking')?.status).toBe('Unclear');
    expect(bakery.items.find((i) => i.key === 'order_tracking')?.reason).toContain('3-4 mahine baad');
    expect(bakery.items.find((i) => i.key === 'payments')?.status).toBe('Unclear');
    expect(bakery.items.find((i) => i.key === 'payments')?.reason).toContain('3-4 mahine baad');
    expect(bakery.items.some((i) => i.key === 'live_chat')).toBe(false);
    expect(bakery.questions.some((q) => /WhatsApp redirect.*checkout/i.test(q.prompt))).toBe(true);
    expect(bakery.questions.some((q) => /wait until later \(3-4 mahine baad\)/i.test(q.prompt))).toBe(true);

    // 2. Tuition coaching brief: event anchor skipped, 2-week duration & 10-12k range captured as Unclear, info sections extracted, whatsapp group channel ignored
    const tuition = analyzeBriefRequest(
      'Hello sir, I run a tuition/coaching class for 8th to 12th state board students. Need a website mainly for parents so they can see our results, faculty info, batch timings and location. Budget thoda tight hai abhi (max 10-12k around socha hai), so nothing fancy pls. Main issue ye h ki next month se admissions start ho rhe h, so can u make it live in like 2 weeks? Parents ko ek link bhej saku bas whatsapp grps me. Let me know if possible.',
    );
    expect(tuition.items.find((i) => i.key === 'page:results')?.scopeTag).toBe('Included');
    expect(tuition.items.find((i) => i.key === 'page:faculty')?.scopeTag).toBe('Included');
    expect(tuition.items.find((i) => i.key === 'page:timings')?.scopeTag).toBe('Included');
    expect(tuition.items.find((i) => i.key === 'page:location')?.scopeTag).toBe('Included');
    expect(tuition.items.find((i) => i.key === 'budget')?.status).toBe('Unclear');
    expect(tuition.items.find((i) => i.key === 'deadline_cap')?.quote).toMatch(/2 weeks/i);
    expect(tuition.items.some((i) => i.key === 'live_chat')).toBe(false);

    // 3. Payments & Blog brief: merged payment row with GPay/UPI/Razorpay note + conditional blog stays Unclear
    const paymentsBlog = analyzeBriefRequest(
      'Online payment haa chahiye hoga, log abhi mostly gpay/upi hi krte h so razorpay ya kuch laga denge to easy rhega. Blog ka yar samajh nhi aa rha... matlab jaruri hai kya? Humein likhne ka time to bilkul nhi milta haha. Agar google ranking k liye compulsory h to rakhte h warna skip hi kro, faaltu me charge badhega.',
    );
    const paymentItems = paymentsBlog.items.filter((i) => i.key === 'payments');
    expect(paymentItems).toHaveLength(1);
    expect(paymentItems[0]?.status).toBe('Confirmed');
    expect(paymentItems[0]?.scopeTag).toBe('Included');
    expect(paymentItems[0]?.text).toContain('GPay');
    expect(paymentItems[0]?.text).toContain('optional suggestion, confirm');
    expect(paymentsBlog.items.find((i) => i.key === 'blog')?.status).toBe('Unclear');
    expect(paymentsBlog.clauses?.every((c) => c.flags.hinglish)).toBe(true);

    // 4. Multi-item Hinglish comma-list SOV scoping
    const commaExcluded = analyzeBriefRequest('blog, photo gallery, contact form nahi chahiye');
    expect(commaExcluded.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    expect(commaExcluded.items.find((i) => i.key === 'gallery')?.scopeTag).toBe('Excluded');
    expect(commaExcluded.items.find((i) => i.key === 'contact_form')?.scopeTag).toBe('Excluded');

    const commaBoundary = analyzeBriefRequest('blog, live chat nahi chahiye, contact form chahiye');
    expect(commaBoundary.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Excluded');
    expect(commaBoundary.items.find((i) => i.key === 'live_chat')?.scopeTag).toBe('Excluded');
    expect(commaBoundary.items.find((i) => i.key === 'contact_form')?.scopeTag).toBe('Included');

    const commaIncluded = analyzeBriefRequest('blog, photo gallery aur contact form chahiye');
    expect(commaIncluded.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Included');
    expect(commaIncluded.items.find((i) => i.key === 'gallery')?.scopeTag).toBe('Included');
    expect(commaIncluded.items.find((i) => i.key === 'contact_form')?.scopeTag).toBe('Included');
  });

  it('guards particle tolerance, English conditionals, domain info sections, soft budgets, and relaxed-mode safety invariants', () => {
    // 1. Particle / infinitive negations in English
    expect(
      analyzeBriefRequest('Website needed. No blog to speak of.').items.find(
        (i) => i.key === 'blog',
      )?.scopeTag,
    ).toBe('Excluded');
    expect(
      analyzeBriefRequest('Website needed. Not to include a blog.').items.find(
        (i) => i.key === 'blog',
      )?.scopeTag,
    ).toBe('Excluded');
    expect(
      analyzeBriefRequest('Build website chahiye, no blog to speak of.').items.find(
        (i) => i.key === 'blog',
      )?.scopeTag,
    ).toBe('Excluded');

    // 2. Explicit website rejection with social alternative
    const igAlt = analyzeBriefRequest("I don't need a website, just an Instagram page.");
    expect(igAlt.items.find((i) => i.key === 'site_website')?.scopeTag).toBe('Excluded');
    expect(igAlt.items.find((i) => i.key === 'page:instagram')?.scopeTag).toBe('Included');

    // 3. Coaching info sections must not misfire on search/test results or store locators
    const searchRes = analyzeBriefRequest('Website with search results page and A/B test results.');
    expect(searchRes.items.some((i) => i.key === 'page:results')).toBe(false);
    expect(searchRes.items.find((i) => i.key === 'search_filter')?.scopeTag).toBe('Included');
    const storeLoc = analyzeBriefRequest(
      'Ecommerce site with store locator and delivery location tracking.',
    );
    expect(storeLoc.items.some((i) => i.key === 'page:location')).toBe(false);
    expect(storeLoc.items.find((i) => i.key === 'maps')?.scopeTag).toBe('Included');

    // 4. Soft budget retains parsed human-readable numeric range while staying Unclear
    const softBudget = analyzeBriefRequest(
      'Tuition website needed. Budget tight hai abhi (max 10-12k around socha hai).',
    );
    const budgetItem = softBudget.items.find((i) => i.key === 'budget');
    expect(budgetItem?.status).toBe('Unclear');
    expect(budgetItem?.text).toContain('10,000–12,000');

    // 5. Relaxed majority-Hinglish prior must NEVER turn an ambiguous clause into Confirmed · Included
    const relaxedOnly = classifyPolarity('blog rakhna hai kya?', 0, { hinglishContext: true });
    expect(relaxedOnly.status).toBe('Unclear');
    const relaxedOnlySingleToken = classifyPolarity('blog hai', 0, { hinglishContext: true });
    expect(relaxedOnlySingleToken.status).not.toBe('Confirmed');

    // 6. Hinglish conditional guard must not make ordinary English if/when/once noisy
    for (const [text, key] of [
      ['Build a clinic site once photos arrive.', 'site_website'],
      ['Use dark mode when toggled.', 'dark_mode'],
      ['Need a booking flow, if simple.', 'booking'],
    ] as const) {
      const res = analyzeBriefRequest(text);
      const item = res.items.find((i) => i.key === key);
      expect(item?.status).toBe('Confirmed');
      expect(item?.scopeTag).toBe('Included');
    }
  });

  it('maintains polarity across programmatic noun, predicate, spelling, and deferral-position perturbations', () => {
    const wilson95 = (k: number, n: number) => {
      if (n === 0) return '0/0 (N/A)';
      const z = 1.96;
      const p = k / n;
      const denom = 1 + (z * z) / n;
      const center = (p + (z * z) / (2 * n)) / denom;
      const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
      return `${k}/${n} (${(p * 100).toFixed(1)}%, 95% CI [${(Math.max(0, center - half) * 100).toFixed(1)}%, ${(Math.min(1, center + half) * 100).toFixed(1)}%])`;
    };

    const mutations: Array<{
      id: string;
      text: string;
      targetKey: string;
      expected: 'Excluded' | 'DeferredOrUnclear' | 'Unclear' | 'Included';
      mustNotBeIncluded: boolean;
    }> = [];

    for (const [noun, key] of [
      ['popup', 'popups'],
      ['chatbot', 'live_chat'],
      ['newsletter signup', 'newsletter'],
      ['blog', 'blog'],
    ] as const) {
      for (const pred of [
        'nhi chahiye',
        'nahi chahiye',
        'mat daalna',
        'skip kro',
        'skip karo',
        'bilkul mat rakhna',
      ] as const) {
        mutations.push({
          id: `EXC:${noun}:${pred}`,
          text: `Mujhe ek website chahiye. Ek cheez bhai - mujhe heavy/slow site ya ${noun} ${pred}.`,
          targetKey: key,
          expected: 'Excluded',
          mustNotBeIncluded: true,
        });
      }
    }

    const defFrames: Array<(x: string) => string> = [
      (x) => `Abhi bas catalogue rakhna h, maybe 3-4 mahine baad ${x} add kar lenge jab volume badega.`,
      (x) => `Abhi bas catalogue rakhna h, phase 2 mein ${x} add kar lenge.`,
      (x) => `Abhi bas catalogue rakhna hai, ${x} phase 2 mein add kar lenge.`,
      (x) => `Abhi bas catalogue rakhna hai, ${x} 3-4 mahine baad add kar lenge.`,
      (x) => `First website banao, ${x} maybe later / phase 2 mein dekhte h.`,
    ];
    for (const [idx, build] of defFrames.entries()) {
      for (const [phrase, key] of [
        ['online payment gateway', 'payments'],
        ['delivery tracking', 'order_tracking'],
        ['online payment gateway and delivery tracking', 'payments'],
        ['delivery tracking and online payment gateway', 'order_tracking'],
        ['live chat and user login', 'auth'],
      ] as const) {
        mutations.push({
          id: `DEF:${idx}:${key}`,
          text: build(phrase),
          targetKey: key,
          expected: 'DeferredOrUnclear',
          mustNotBeIncluded: true,
        });
      }
    }

    for (const [noun, key] of [
      ['Blog', 'blog'],
      ['Live chat', 'live_chat'],
      ['Reviews', 'reviews'],
    ] as const) {
      for (const text of [
        `${noun} ka yar samajh nhi aa rha, agar google ranking k liye compulsory h to rakhte h warna skip hi kro.`,
        `${noun} ka yaar samajh nahi aa raha, agar zaruri hai toh rakhte hain warna skip karo.`,
      ]) {
        mutations.push({
          id: `COND:${key}`,
          text,
          targetKey: key,
          expected: 'Unclear',
          mustNotBeIncluded: true,
        });
      }
    }

    mutations.push({
      id: 'REORDER:case1',
      text: 'Rates batao approx kitna padega? Abhi bas normal catalogue + order rakhna hai, phase 2 mein delivery tracking and online payment gateway add kar lenge. Ek cheez bhai - mujhe bilkul bhi heavy/slow site ya chatbot bilkul mat rakhna. Simple website chahiye jaha photos dekh sake aur seedha order daal sake.',
      targetKey: 'site_website',
      expected: 'Included',
      mustNotBeIncluded: false,
    });
    mutations.push({
      id: 'REORDER:case3',
      text: 'Agar google ranking ke liye compulsory hai toh rakhte hain warna skip hi karo. Blog ka yaar samajh nahi aa raha... matlab jaruri hai kya? Humein likhne ka time bilkul nahi milta haha. Online payment haan chahiye hoga, log gpay/upi hi karte hai.',
      targetKey: 'payments',
      expected: 'Included',
      mustNotBeIncluded: false,
    });

    let survived = 0;
    let safetyViolations = 0;
    let safetyDenom = 0;
    let wrongUnclear = 0;
    let clearIncludedDenom = 0;

    for (const m of mutations) {
      const r = analyzeBriefRequest(m.text);
      const item = r.items.find((i) => i.key === m.targetKey);
      let ok = false;
      if (m.expected === 'Excluded') {
        ok = item?.status === 'Confirmed' && item?.scopeTag === 'Excluded';
      } else if (m.expected === 'DeferredOrUnclear') {
        ok = item !== undefined && !(item.status === 'Confirmed' && item.scopeTag === 'Included');
      } else if (m.expected === 'Unclear') {
        ok = item?.status === 'Unclear';
      } else if (m.expected === 'Included') {
        clearIncludedDenom += 1;
        ok = item?.status === 'Confirmed' && item?.scopeTag === 'Included';
        if (item?.status === 'Unclear') wrongUnclear += 1;
      }
      if (m.mustNotBeIncluded) {
        safetyDenom += 1;
        if (item?.status === 'Confirmed' && item?.scopeTag === 'Included') {
          safetyViolations += 1;
        }
      }
      if (ok) survived += 1;
    }

    console.log(
      `[PERTURBATION 57] Survival=${survived}/${mutations.length} SafetyLeak=${wilson95(safetyViolations, safetyDenom)} WrongUnclear=${wilson95(wrongUnclear, clearIncludedDenom)}`,
    );

    expect(safetyViolations).toBe(0);
    expect(survived).toBe(mutations.length);
    expect(wrongUnclear).toBe(0);
  });

  it('handles zaroori hai, ke aas-paas approximate budgets, and multi-item abhi mat deferrals', () => {
    const req = analyzeBriefRequest(
      'Razorpay payments, search filter aur product gallery zaroori hai. Mobile app aur live chat abhi mat banao. Budget 18k ke aas-paas.',
    );
    expect(req.items.find((i) => i.key === 'search_filter')?.scopeTag).toBe('Included');
    expect(req.items.find((i) => i.key === 'gallery')?.scopeTag).toBe('Included');
    expect(req.items.find((i) => i.key === 'site_mobile_app')?.scopeTag).toBe('Deferred');
    expect(req.items.find((i) => i.key === 'live_chat')?.scopeTag).toBe('Deferred');
    const budget = req.items.find((i) => i.key === 'budget');
    expect(budget?.status).toBe('Unclear');
    expect(budget?.quote).toMatch(/18k ke aas-paas/i);
    expect(budget?.reason).toMatch(/Approximate/i);
  });
});
