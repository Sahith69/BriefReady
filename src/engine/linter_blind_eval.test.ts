import { describe, expect, it } from 'vitest';
import { analyzeBriefRequest, applyClientReply, lintScopeEdit } from './index.ts';
import type { CardId, EditLintKind } from './index.ts';

interface BlindCase {
  id: string;
  request: string;
  reply?: string;
  cardId: CardId;
  editMatchedItemRegex?: string;
  editText: string;
  isBuilderGuess: boolean;
  expected: EditLintKind | 'none';
}

const BLIND_20_CASES: BlindCase[] = [
  {
    id: 'B20-01',
    request:
      'We need a 5-page website for our residential plumbing business with an emergency service request form. Please keep it simple—no online payment processing and no instant pricing calculator.',
    cardId: 'features',
    editText: 'Emergency service request form with instant pricing calculator',
    isBuilderGuess: false,
    expected: 'readds_excluded',
  },
  {
    id: 'B20-02',
    request:
      "I'm a wedding photographer looking for a minimal portfolio showcasing 4 gallery collections and an inquiry form. Definitely no blog and no client login portal.",
    reply: 'Also make sure my Instagram link is in the footer.',
    cardId: 'pages',
    editText: 'Home, Galleries, Blog, Contact',
    isBuilderGuess: false,
    expected: 'readds_excluded',
  },
  {
    id: 'B20-03',
    request:
      'Customers should be able to browse our daily pastry menu and select a store pickup time slot. We handle everything in-house, so no delivery tracking map and no UberEats embed.',
    cardId: 'features',
    editText: 'Daily pastry menu, pickup slot selector, and live delivery tracking map',
    isBuilderGuess: false,
    expected: 'readds_excluded',
  },
  {
    id: 'B20-04',
    request:
      'Our new dental clinic site must go live before May 15 in time for our summer checkup mailer. Patient forms must be downloadable PDFs only—never collect SSNs online.',
    cardId: 'deadline',
    editMatchedItemRegex: 'May 15',
    editText: 'Target launch sometime in late Q2',
    isBuilderGuess: false,
    expected: 'drops_constraint',
  },
  {
    id: 'B20-05',
    request:
      'We have a strict $3,500 budget for this Shopify build and only want 12 single-origin SKUs at launch.',
    reply: "Let's keep subscription billing out of scope for now.",
    cardId: 'done',
    editMatchedItemRegex: '12 single-origin SKUs|\\$3,500',
    editText: 'Storefront live with initial coffee catalog ready for orders',
    isBuilderGuess: false,
    expected: 'drops_constraint',
  },
  {
    id: 'B20-06',
    request:
      'Our landscaping site should attract residential clients strictly within Austin metro zip codes, and the full project must stay under $2,000.',
    cardId: 'goal',
    editMatchedItemRegex: 'Austin metro|under \\$2,000',
    editText: 'Generate residential landscaping leads through the website',
    isBuilderGuess: false,
    expected: 'drops_constraint',
  },
  {
    id: 'B20-07',
    request:
      'We need a 3-tier pricing page with a monthly/annual toggle and direct Stripe checkout links for Starter and Pro plans. Enterprise should open a demo request modal.',
    cardId: 'features',
    editMatchedItemRegex: 'pricing|Stripe',
    editText: 'Modern, seamless pricing experience with flexible billing options and nice CTAs',
    isBuilderGuess: false,
    expected: 'adds_vague_wording',
  },
  {
    id: 'B20-08',
    request:
      "We'll provide copy for our 4 therapy services, bios for 3 physical therapists, and our clinic address with a click-to-call phone number.",
    cardId: 'content',
    editMatchedItemRegex: '4 therapy services|3 physical therapists',
    editText: 'Clean, engaging copy and polished visuals across all main sections, etc.',
    isBuilderGuess: false,
    expected: 'adds_vague_wording',
  },
  {
    id: 'B20-09',
    request:
      'I just need a clean online shop for my handmade mugs and bowls with a cart, About page, and shipping FAQ.',
    reply: 'No wholesale ordering right now—maybe next year.',
    cardId: 'features',
    editText: 'Custom B2B wholesale portal with tiered bulk pricing and net-30 invoicing',
    isBuilderGuess: false,
    expected: 'unquoted_scope',
  },
  {
    id: 'B20-10',
    request:
      'We need a weekly rotating menu page and a Square checkout link so local customers can pre-order meal boxes by Thursday at 5pm.',
    cardId: 'pages',
    editText: 'Weekly Menu, Square Checkout, Macro Nutrition Calculator, and Loyalty Rewards Portal',
    isBuilderGuess: false,
    expected: 'unquoted_scope',
  },
  {
    id: 'B20-11',
    request:
      'We want local homeowners in Denver to book recurring biweekly cleanings through our site, while keeping the total build under $1,800.',
    cardId: 'goal',
    editMatchedItemRegex: 'Denver|recurring',
    editText: 'Drive recurring biweekly home cleaning bookings in Denver under $1,800 budget',
    isBuilderGuess: false,
    expected: 'none',
  },
  {
    id: 'B20-12',
    request:
      'For v1 we only need four pages: Landing, Pricing, API Docs, and Sign Up. Hold off on a blog until next quarter.',
    cardId: 'pages',
    editMatchedItemRegex: 'Landing|Pricing',
    editText: 'Landng, Pricing, API Docs, Sign Up (4 pages for v1)',
    isBuilderGuess: false,
    expected: 'none',
  },
  {
    id: 'B20-13',
    request:
      'Parents should be able to download new-patient PDF forms and check office hours. Please do not add online appointment booking since our front desk schedules by phone.',
    cardId: 'features',
    editMatchedItemRegex: 'PDF forms|office hours',
    editText: 'Downloadable new-patient PDFs, clinic hours display, phone-only scheduling note',
    isBuilderGuess: false,
    expected: 'none',
  },
  {
    id: 'B20-14',
    request:
      "I'll share 24 high-res product photos via Dropbox by this Friday along with a 150-word studio bio and 3 client quotes.",
    cardId: 'content',
    editMatchedItemRegex: '24 high-res|Dropbox',
    editText: '24 hi-res product photos (Dropbox by Fri), 150-word bio, and 3 client quotes',
    isBuilderGuess: false,
    expected: 'none',
  },
  {
    id: 'B20-15',
    request:
      "We'd love to launch before Memorial Day weekend, ideally by May 21 so our staff can test ticket printing.",
    reply: 'Confirmed—May 21 is our hard launch cutoff before the holiday rush.',
    cardId: 'deadline',
    editMatchedItemRegex: 'May 21',
    editText: 'Hard launch cutoff: May 21 (before Memorial Day weekend)',
    isBuilderGuess: false,
    expected: 'none',
  },
  {
    id: 'B20-16',
    request:
      "We'll consider the project done once 30 apparel products are imported, Stripe test checkouts succeed, and mobile cart QA passes.",
    cardId: 'done',
    editMatchedItemRegex: '30 apparel|Stripe',
    editText: '30 products loaded, Stripe test checkout verified, mobile cart QA passed',
    isBuilderGuess: false,
    expected: 'none',
  },
  {
    id: 'B20-17',
    request:
      'We need an emergency 24/7 phone banner at the top and a simple service inquiry form with a zip code field. No live chat widget.',
    cardId: 'features',
    editMatchedItemRegex: 'emergency|inquiry form',
    editText: 'Top 24/7 emergncy phone banner and service inquiry form with zip code field',
    isBuilderGuess: false,
    expected: 'none',
  },
  {
    id: 'B20-18',
    request:
      'I want corporate executives in Chicago to browse my headshot portfolio and book a studio session.',
    reply: 'Budget is $2,500 and keep the gallery to 12 curated headshots.',
    cardId: 'goal',
    editMatchedItemRegex: 'Chicago|headshot',
    editText: 'Attract Chicago executives to book studio headshot sessions ($2,500 budget, 12 photos)',
    isBuilderGuess: false,
    expected: 'none',
  },
  {
    id: 'B20-19',
    request:
      'We need a crisp marketing landing page and an early-access waitlist form ahead of our June 10 beta. No interactive product tour yet.',
    cardId: 'features',
    editText: 'Interactive product tour walkthrough and early-access waitlist form',
    isBuilderGuess: true,
    expected: 'readds_excluded',
  },
  {
    id: 'B20-20',
    request:
      'Just need a mobile-friendly menu page with our weekly truck schedule and a link out to our Toast online ordering page by April 30.',
    cardId: 'pages',
    editText: 'Menu, Weekly Truck Schedule, Toast Order Link',
    isBuilderGuess: true,
    expected: 'none',
  },
];

describe('Blind Subagent-Authored 20-Case Multi-Domain Evaluation (untuned)', () => {
  it('runs all 20 cases once without tuning and reports exact caught, missed, and wrongly flagged counts', () => {
    let caught = 0;
    let missed = 0;
    let wronglyFlagged = 0;
    let wrongKind = 0;
    const diagnostics: string[] = [];

    for (const tc of BLIND_20_CASES) {
      let analysis = analyzeBriefRequest(tc.request);
      if (tc.reply) {
        analysis = applyClientReply(analysis, tc.reply);
      }

      const re = tc.editMatchedItemRegex ? new RegExp(tc.editMatchedItemRegex, 'i') : undefined;
      const item = re
        ? analysis.items.find(
            (i) => i.provenance !== 'builder' && re.test(`${i.text} ${i.quote ?? ''}`),
          )
        : undefined;

      const warnings = lintScopeEdit(tc.editText, analysis, {
        targetCardId: tc.cardId,
        editingItemId: item?.id,
        isBuilderGuess: tc.isBuilderGuess,
      });
      const kinds = warnings.map((w) => w.kind);

      if (tc.expected === 'none') {
        if (kinds.length > 0) {
          wronglyFlagged += 1;
          diagnostics.push(`${tc.id} (expected none, got [${kinds.join(',')}])`);
        }
      } else {
        if (kinds.length === 0) {
          missed += 1;
          diagnostics.push(`${tc.id} (expected ${tc.expected}, got [none])`);
        } else if (kinds.includes(tc.expected)) {
          caught += 1;
        } else {
          wrongKind += 1;
          diagnostics.push(`${tc.id} (expected ${tc.expected}, got [${kinds.join(',')}])`);
        }
      }
    }

    console.info(
      `[BLIND 20] Caught=${caught}/11 Missed=${missed} WrongKind=${wrongKind} WronglyFlagged=${wronglyFlagged}/9`,
    );
    for (const d of diagnostics) {
      console.info(`  - ${d}`);
    }

    expect(BLIND_20_CASES).toHaveLength(20);
  });
});
