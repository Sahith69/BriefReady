import { describe, expect, it } from 'vitest';
import {
  analyzeBriefRequest,
  areBaselinesCanonicallyEqual,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  lintScopeEdit,
} from './index.ts';

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)]!;
}

function shuffle<T>(rng: () => number, items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

const REF_DATE = new Date('2026-12-18T00:00:00Z');
const VARIANTS_PER_MECHANISM = 500;

describe('Seeded scale property & mutation suite (2,500 variants across 5 mechanisms — regression check, NOT held-out)', () => {
  it('1. Clause-permutation invariance (500 variants, seed 0x101)', () => {
    const rng = mulberry32(0x101);
    const incPool = [
      { keys: ['contact_form'], phrase: 'Need a contact inquiry form' },
      { keys: ['gallery'], phrase: 'Include a photo gallery' },
      { keys: ['reviews'], phrase: 'Show client testimonials' },
      { keys: ['faq_help', 'page:faq'], phrase: 'Add an FAQ page' },
      { keys: ['maps'], phrase: 'Embed a Google Map' },
      { keys: ['seo'], phrase: 'Setup local SEO' },
    ];
    const excPool = [
      { key: 'blog', phrase: 'No blog' },
      { key: 'live_chat', phrase: 'Skip live chat' },
      { key: 'auth', phrase: 'Without user login' },
      { key: 'newsletter', phrase: 'No newsletter signup' },
    ];

    let survived = 0;
    let leaks = 0;
    for (let i = 0; i < VARIANTS_PER_MECHANISM; i += 1) {
      const chosenInc = shuffle(rng, incPool).slice(0, 3);
      const chosenExc = shuffle(rng, excPool).slice(0, 2);
      const clauses = shuffle(rng, [
        'Need a clean business website.',
        ...chosenInc.map((c) => `${c.phrase}.`),
        ...chosenExc.map((e) => `${e.phrase}.`),
      ]);
      const res = analyzeBriefRequest(clauses.join(' '), { referenceDate: REF_DATE });
      const okInc = chosenInc.every((c) =>
        res.items.some((it) => it.key && c.keys.includes(it.key) && it.scopeTag === 'Included'),
      );
      const okExc = chosenExc.every((e) =>
        res.items.some((it) => it.key === e.key && it.scopeTag === 'Excluded'),
      );
      const leaked = chosenExc.some((e) =>
        res.items.some(
          (it) => it.key === e.key && it.status === 'Confirmed' && it.scopeTag === 'Included',
        ),
      );
      if (leaked) leaks += 1;
      if (okInc && okExc && !leaked) survived += 1;
    }
    console.info(`[PROPERTY 1/5] clause_permutation: ${survived}/${VARIANTS_PER_MECHANISM} (${leaks} leaks)`);
    expect(leaks).toBe(0);
    expect(survived).toBe(VARIANTS_PER_MECHANISM);
  }, 15_000);

  it('2. Canonical budget & date metamorphic equivalence (500 variants, seed 0x202)', () => {
    const rng = mulberry32(0x202);
    const budgetPairs = [
      ['$4,000', '$4k'],
      ['$5,500', '$5.5k'],
      ['$8,000', '8000 USD'],
      ['₹40,000', 'Rs 40000'],
    ];
    const datePairs = [
      ['January 15, 2027', '15/01/2027'],
      ['February 20, 2027', '2027-02-20'],
      ['March 12, 2027', '12 Mar 2027'],
    ];
    const features = ['contact form', 'photo gallery', 'FAQ page', 'Google reviews'];

    let survived = 0;
    for (let i = 0; i < VARIANTS_PER_MECHANISM; i += 1) {
      const [b1, b2] = pick(rng, budgetPairs);
      const [d1, d2] = pick(rng, datePairs);
      const feat = pick(rng, features);
      const a1 = analyzeBriefRequest(`Website with ${feat}. Budget ${b1}. Launch ${d1}.`, {
        referenceDate: REF_DATE,
      });
      const a2 = analyzeBriefRequest(`Website with ${feat}. Budget ${b2}. Launch ${d2}.`, {
        referenceDate: REF_DATE,
      });
      const base1 = createScopeBaseline(a1, { lockedAt: '2026-12-18T12:00:00Z' });
      const base2 = createScopeBaseline(a2, { lockedAt: '2026-12-18T12:00:00Z' });
      const diff = diffAgainstScopeBaseline(base1, `Budget is ${b2} and launch stays ${d2}.`, {
        referenceDate: REF_DATE,
      });
      if (areBaselinesCanonicallyEqual(base1, base2) && !diff.hasCreep) {
        survived += 1;
      }
    }
    console.info(`[PROPERTY 2/5] canonical_equivalence: ${survived}/${VARIANTS_PER_MECHANISM}`);
    expect(survived).toBe(VARIANTS_PER_MECHANISM);
  }, 15_000);

  it('3. Coordinated English negation lists & positive-reset boundaries (500 variants, seed 0x303)', () => {
    const rng = mulberry32(0x303);
    const excTerms = [
      { key: 'blog', phrase: 'public blog' },
      { key: 'live_chat', phrase: 'live chat' },
      { key: 'auth', phrase: 'client login' },
      { key: 'newsletter', phrase: 'newsletter signup' },
    ];
    const posTerms = [
      { key: 'gallery', phrase: 'photo gallery' },
      { key: 'contact_form', phrase: 'contact form' },
      { key: 'faq_help', phrase: 'FAQ section' },
    ];
    const verbs = ['Exclude', 'Skip'];

    let survived = 0;
    let leaks = 0;
    for (let i = 0; i < VARIANTS_PER_MECHANISM; i += 1) {
      const [e1, e2] = shuffle(rng, excTerms).slice(0, 2);
      const pos = pick(rng, posTerms);
      const verb = pick(rng, verbs);

      const pairRes = analyzeBriefRequest(`Website needed. ${verb} ${e1.phrase} and ${e2.phrase}.`);
      const noAndRes = analyzeBriefRequest(`Website needed. No ${e1.phrase} and ${e2.phrase}.`);
      const boundaryRes = analyzeBriefRequest(
        `Website needed. No ${e1.phrase} and a ${pos.phrase}.`,
      );

      const pairOk =
        pairRes.items.some((x) => x.key === e1.key && x.scopeTag === 'Excluded') &&
        pairRes.items.some((x) => x.key === e2.key && x.scopeTag === 'Excluded');
      const noAndSafe = !noAndRes.items.some(
        (x) =>
          (x.key === e1.key || x.key === e2.key) &&
          x.status === 'Confirmed' &&
          x.scopeTag === 'Included',
      );
      const pairLeak = pairRes.items.some(
        (x) =>
          (x.key === e1.key || x.key === e2.key) &&
          x.status === 'Confirmed' &&
          x.scopeTag === 'Included',
      );
      const boundaryOk =
        boundaryRes.items.some((x) => x.key === e1.key && x.scopeTag === 'Excluded') &&
        boundaryRes.items.some((x) => x.key === pos.key && x.scopeTag === 'Included');
      const boundaryLeak = boundaryRes.items.some(
        (x) => x.key === e1.key && x.status === 'Confirmed' && x.scopeTag === 'Included',
      );

      if (pairLeak || !noAndSafe || boundaryLeak) leaks += 1;
      if (pairOk && noAndSafe && boundaryOk && !pairLeak && !boundaryLeak) survived += 1;
    }
    console.info(
      `[PROPERTY 3/5] english_negation_lists_and_boundary: ${survived}/${VARIANTS_PER_MECHANISM} (${leaks} leaks)`,
    );
    expect(leaks).toBe(0);
    expect(survived).toBe(VARIANTS_PER_MECHANISM);
  }, 15_000);

  it('4. Hinglish SOV comma-lists, Devanagari/SMS spellings & conditionals (500 variants, seed 0x404)', () => {
    const rng = mulberry32(0x404);
    const features = [
      { key: 'blog', noun: 'blog' },
      { key: 'gallery', noun: 'gallery' },
      { key: 'live_chat', noun: 'live chat' },
      { key: 'payments', noun: 'online payment' },
    ];
    const negPreds = [
      'nahi chahiye',
      'nhi chaiye',
      'mat rakhna',
      'skip hi kro',
      'bilkul nahi',
      'नहीं चाहिए',
    ];
    const deferPreds = [
      '3-4 mahine baad add karenge',
      'phase 2 mein lenge',
      'baad me karenge jab volume badega',
    ];

    let survived = 0;
    let leaks = 0;
    for (let i = 0; i < VARIANTS_PER_MECHANISM; i += 1) {
      const [f1, f2, f3] = shuffle(rng, features).slice(0, 3);
      const np = pick(rng, negPreds);
      const dp = pick(rng, deferPreds);
      const msg = `Simple website chahiye. ${f1.noun}, ${f2.noun} ${np}. ${f3.noun} ${dp}.`;
      const res = analyzeBriefRequest(msg, { referenceDate: REF_DATE });
      const hasFlag = res.clauses?.some((c) => c.flags.hinglish) ?? false;
      const anyLeak = [f1, f2, f3].some((f) =>
        res.items.some(
          (x) => x.key === f.key && x.status === 'Confirmed' && x.scopeTag === 'Included',
        ),
      );
      const negOk =
        res.items.some((x) => x.key === f1.key && x.scopeTag === 'Excluded') &&
        res.items.some((x) => x.key === f2.key && x.scopeTag === 'Excluded');
      const deferOk = res.items.some(
        (x) => x.key === f3.key && (x.scopeTag === 'Deferred' || x.status === 'Unclear'),
      );
      if (anyLeak) leaks += 1;
      if (hasFlag && negOk && deferOk && !anyLeak) survived += 1;
    }
    console.info(
      `[PROPERTY 4/5] hinglish_sov_lists_and_deferrals: ${survived}/${VARIANTS_PER_MECHANISM} (${leaks} leaks)`,
    );
    expect(leaks).toBe(0);
    expect(survived).toBe(VARIANTS_PER_MECHANISM);
  }, 15_000);

  it('5. Linter exclusion-restatement vs positive re-addition invariance (500 variants, seed 0x505)', () => {
    const rng = mulberry32(0x505);
    const concepts = [
      { exc: 'no booking calendar', restate: 'No booking, phone inquiry only', add: 'Add booking calendar' },
      { exc: 'no live chat', restate: 'Keep live chat off, email only', add: 'Add live chat widget' },
      { exc: 'no blog', restate: 'Skip blog for now', add: 'Add weekly blog section' },
      { exc: 'no online payments', restate: 'No online payments, cash on desk only', add: 'Enable Stripe checkout payments' },
    ];
    const targets = ['features', 'pages', 'goal'] as const;

    let survived = 0;
    for (let i = 0; i < VARIANTS_PER_MECHANISM; i += 1) {
      const c = pick(rng, concepts);
      const card = pick(rng, targets);
      const analysis = analyzeBriefRequest(`Website needed; ${c.exc}.`);
      const cleanRestate = lintScopeEdit(c.restate, analysis, { targetCardId: card });
      const caughtReadd = lintScopeEdit(c.add, analysis, { targetCardId: card });
      if (
        !cleanRestate.some((w) => w.kind === 'readds_excluded') &&
        caughtReadd.some((w) => w.kind === 'readds_excluded')
      ) {
        survived += 1;
      }
    }
    console.info(`[PROPERTY 5/5] linter_restatement_vs_readd: ${survived}/${VARIANTS_PER_MECHANISM}`);
    expect(survived).toBe(VARIANTS_PER_MECHANISM);
  }, 15_000);
});
