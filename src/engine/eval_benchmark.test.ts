import { describe, expect, it } from 'vitest';
import {
  CARD_ORDER,
  analyzeBriefRequest,
  createScopeBaseline,
  formatBriefForCopy,
  partitionChecklistItems,
  resolveProjectMode,
  setCardBuilderGuess,
  summarizeBaselineCounts,
} from './index.ts';
import type { ProjectMode } from './types.ts';

interface ExpectedLabelSet {
  includedKeys?: string[];
  excludedKeys?: string[];
  deferredKeys?: string[];
  unclearKeys?: string[];
  missingCards?: Array<(typeof CARD_ORDER)[number]>;
  projectMode?: ProjectMode;
}

interface BenchmarkCase {
  id: string;
  style:
    | 'one-line-chat'
    | 'long-email'
    | 'bullet-list'
    | 'voice-transcript'
    | 'non-website'
    | 'trap-and-safety';
  input: string;
  expected: ExpectedLabelSet;
}

const REF_DATE = new Date(2026, 11, 12);

const BENCHMARK_CASES: BenchmarkCase[] = [
  // 1. One-line chats (10)
  {
    id: 'chat-01',
    style: 'one-line-chat',
    input: 'need a modern website asap',
    expected: {
      includedKeys: ['site_website'],
      unclearKeys: ['vague:modern', 'vague:asap'],
      missingCards: ['pages', 'features', 'content', 'done'],
      projectMode: 'website',
    },
  },
  {
    id: 'chat-02',
    style: 'one-line-chat',
    input: 'hey need a project by 20/12/2026 need upi feature',
    expected: {
      includedKeys: ['deadline_date', 'payments'],
      missingCards: ['goal', 'pages', 'content', 'done'],
      projectMode: 'unknown',
    },
  },
  {
    id: 'chat-03',
    style: 'one-line-chat',
    input: 'Build an iOS and Android mobile app for food ordering with Razorpay and push notifications.',
    expected: {
      includedKeys: ['site_mobile_app', 'payments', 'notifications'],
      missingCards: ['pages', 'content', 'deadline', 'done'],
      projectMode: 'mobile_app',
    },
  },
  {
    id: 'chat-04',
    style: 'one-line-chat',
    input: 'Need a SaaS web app with 2FA login, Stripe billing, and CSV export.',
    expected: {
      includedKeys: ['site_webapp', 'auth', 'subscription_billing', 'export_csv_reports'],
      projectMode: 'webapp',
    },
  },
  {
    id: 'chat-05',
    style: 'one-line-chat',
    input: 'Online store with cart, wishlist, and Shiprocket order tracking. No blog.',
    expected: {
      includedKeys: ['site_ecommerce', 'payments', 'wishlist', 'order_tracking'],
      excludedKeys: ['blog'],
      projectMode: 'ecommerce',
    },
  },
  {
    id: 'chat-06',
    style: 'one-line-chat',
    input: 'Portfolio website for my photography, gallery included, no contact form.',
    expected: {
      includedKeys: ['site_portfolio', 'gallery'],
      excludedKeys: ['contact_form'],
      projectMode: 'website',
    },
  },
  {
    id: 'chat-07',
    style: 'one-line-chat',
    input: 'Landing page for waitlist signup, launch on January 25, we will send copy.',
    expected: {
      includedKeys: ['site_landing', 'newsletter', 'deadline_date', 'content_owner'],
      projectMode: 'website',
    },
  },
  {
    id: 'chat-08',
    style: 'one-line-chat',
    input: 'Need a clinic website with appointment booking and Google Maps, maybe dark mode.',
    expected: {
      includedKeys: ['site_website', 'booking', 'maps'],
      unclearKeys: ['dark_mode'],
      projectMode: 'website',
    },
  },
  {
    id: 'chat-09',
    style: 'one-line-chat',
    input: 'Build a website with WhatsApp chat and reviews, live on Vercel with 2 revision rounds.',
    expected: {
      includedKeys: ['site_website', 'live_chat', 'reviews', 'done'],
      projectMode: 'website',
    },
  },
  {
    id: 'chat-10',
    style: 'one-line-chat',
    input: 'No blog, no newsletter, and no login or user accounts for our brochure site.',
    expected: {
      includedKeys: ['site_website'],
      excludedKeys: ['blog', 'newsletter', 'auth'],
      projectMode: 'website',
    },
  },

  // 2. Long emails & structured briefs (10)
  {
    id: 'email-01',
    style: 'long-email',
    input: [
      "Hi team, hope you're all doing well!",
      'We run a bakery in Pune and need a clean website, nothing too fancy.',
      'Home, About, Menu and Contact pages (maybe a Gallery too?)',
      'Online ordering with UPI payments. We do not need a blog.',
      'Delivery tracking can be a phase 2 thing. Live by January 20.',
      'Thanks, Meera',
    ].join('\n'),
    expected: {
      includedKeys: ['site_website', 'page:home', 'page:about', 'page:menu', 'page:contact', 'payments', 'deadline_date'],
      excludedKeys: ['blog'],
      deferredKeys: ['order_tracking'],
      unclearKeys: ['vague:clean', 'gallery'],
      projectMode: 'website',
    },
  },
  {
    id: 'email-02',
    style: 'long-email',
    input: [
      'Hello,',
      'We are a law firm looking for a professional website with 5 pages.',
      'Need a contact form and PDF downloads for client brochures.',
      'We will provide all text and photos. Target launch is March 10, 2027.',
    ].join('\n'),
    expected: {
      includedKeys: ['site_website', 'page_count', 'contact_form', 'pdf_export', 'content_owner', 'deadline_date'],
      unclearKeys: ['vague:professional'],
      projectMode: 'website',
    },
  },
  {
    id: 'email-03',
    style: 'long-email',
    input: [
      'Dear team,',
      'Our edtech startup needs a web app with course modules, quiz builder, and role-based access.',
      'Please include WCAG AA accessibility and Google Analytics.',
      'Phase 2: add certificate PDF export.',
    ].join('\n'),
    expected: {
      includedKeys: ['site_webapp', 'edtech_lms', 'role_permissions', 'accessibility_a11y', 'analytics'],
      deferredKeys: ['pdf_export'],
      projectMode: 'webapp',
    },
  },
  {
    id: 'email-04',
    style: 'long-email',
    input: [
      'Hey!',
      'Looking to revamp our gym website with class schedule booking and member login.',
      'No payments online for now. You write the copy for us.',
      'Budget is ₹60,000 and live on our domain.',
    ].join('\n'),
    expected: {
      includedKeys: ['site_website', 'booking', 'auth', 'content_owner', 'budget', 'done'],
      excludedKeys: ['payments'],
      projectMode: 'website',
    },
  },
  {
    id: 'email-05',
    style: 'long-email',
    input: [
      'Hi,',
      'We want an online store for handmade candles with promo codes, customer reviews, and PhonePe payments.',
      'Pages: Home, Shop, About, Privacy page, Shipping page.',
      'Must work on mobile and include SEO setup.',
    ].join('\n'),
    expected: {
      includedKeys: ['site_ecommerce', 'coupons_discounts', 'reviews', 'payments', 'page:home', 'page:about', 'page:privacy', 'page:shipping', 'mobile_friendly', 'seo'],
      projectMode: 'ecommerce',
    },
  },
  {
    id: 'email-06',
    style: 'long-email',
    input: [
      'Good morning,',
      'We need a real estate portal with property search and filters, map integration, and file upload.',
      'Exclude live chat. Launch next month.',
    ].join('\n'),
    expected: {
      includedKeys: ['site_webapp', 'search_filter', 'maps', 'file_upload', 'deadline_cap'],
      excludedKeys: ['live_chat'],
      unclearKeys: ['deadline_date'],
      projectMode: 'webapp',
    },
  },
  {
    id: 'email-07',
    style: 'long-email',
    input: [
      'Hi,',
      'I need a creative, artistic website that is easy to navigate and without unnecessary complexity, to sell drawings.',
      'Pages: Home, Gallery, Contact.',
    ].join('\n'),
    expected: {
      includedKeys: ['site_website', 'page:home', 'gallery', 'page:contact'],
      unclearKeys: [
        'selling_intent',
        'vague:creative',
        'vague:artistic',
        'vague:user-friendly',
        'vague:complexity',
      ],
      projectMode: 'website',
    },
  },
  {
    id: 'email-08',
    style: 'long-email',
    input: [
      'Hello,',
      'Need a multi-language agency website with portfolio showcase, case studies, and CRM integration.',
      'Skip blog and skip e-commerce.',
      'Delivered via GitHub repo with source code.',
    ].join('\n'),
    expected: {
      includedKeys: ['site_website', 'multilingual', 'api_integrations', 'done'],
      excludedKeys: ['blog', 'site_ecommerce'],
      projectMode: 'website',
    },
  },
  {
    id: 'email-09',
    style: 'long-email',
    input: [
      'Hi team,',
      'Our event website needs countdown / calendar booking, Instagram feed, and FAQ.',
      'Logo is ready and we will upload all photos. Target launch is Feb 14, 2027.',
    ].join('\n'),
    expected: {
      includedKeys: ['site_website', 'booking', 'social_links', 'page:faq', 'logo', 'content_owner', 'deadline_date'],
      projectMode: 'website',
    },
  },
  {
    id: 'email-10',
    style: 'long-email',
    input: [
      'Hi,',
      'Build a non-ecommerce corporate site with cookie banner, reCAPTCHA spam protection, and 24/7 uptime.',
      'No-login, blog-free pages, and post-launch newsletter.',
    ].join('\n'),
    expected: {
      includedKeys: ['site_website', 'security_compliance', 'support_24_7'],
      excludedKeys: ['site_ecommerce', 'auth', 'blog'],
      deferredKeys: ['newsletter'],
      projectMode: 'website',
    },
  },

  // 3. Bullet lists (10)
  {
    id: 'bullet-01',
    style: 'bullet-list',
    input: '- Company website\n- Home, Services, Pricing, Contact pages\n- Contact form\n- No blog',
    expected: {
      includedKeys: ['site_website', 'page:home', 'page:services', 'page:pricing', 'page:contact', 'contact_form'],
      excludedKeys: ['blog'],
      projectMode: 'website',
    },
  },
  {
    id: 'bullet-02',
    style: 'bullet-list',
    input: '* E-commerce store\n* UPI and credit cards\n* Order tracking\n* Exclude PayPal',
    expected: {
      includedKeys: ['site_ecommerce', 'payments', 'order_tracking'],
      excludedKeys: ['payments'],
      projectMode: 'ecommerce',
    },
  },
  {
    id: 'bullet-03',
    style: 'bullet-list',
    input: '1. Mobile app (iOS and Android)\n2. OTP login\n3. Push notifications\n4. Live on Play Store and App Store',
    expected: {
      includedKeys: ['site_mobile_app', 'auth', 'notifications', 'done'],
      projectMode: 'mobile_app',
    },
  },
  {
    id: 'bullet-04',
    style: 'bullet-list',
    input: '- SaaS dashboard\n- Role-based access\n- Maybe PDF invoice download\n- Phase 2: dark mode',
    expected: {
      includedKeys: ['site_webapp', 'role_permissions'],
      unclearKeys: ['pdf_export'],
      deferredKeys: ['dark_mode'],
      projectMode: 'webapp',
    },
  },
  {
    id: 'bullet-05',
    style: 'bullet-list',
    input: '- 4 pages\n- We will provide copy\n- Launch on June 15, 2027\n- Live on our domain',
    expected: {
      includedKeys: ['page_count', 'content_owner', 'deadline_date', 'done'],
    },
  },
  {
    id: 'bullet-06',
    style: 'bullet-list',
    input: '* Landing page\n* Hero video embed\n* Testimonials page\n* No user accounts',
    expected: {
      includedKeys: ['site_landing', 'video_media', 'page:testimonials'],
      excludedKeys: ['auth'],
      projectMode: 'website',
    },
  },
  {
    id: 'bullet-07',
    style: 'bullet-list',
    input: '- Searchable catalog\n- Filterable products\n- Bookable demo slots\n- Loginless access',
    expected: {
      includedKeys: ['search_filter', 'booking'],
      excludedKeys: ['auth'],
    },
  },
  {
    id: 'bullet-08',
    style: 'bullet-list',
    input: '1. Restaurant website\n2. Menu page\n3. Events page\n4. No online ordering',
    expected: {
      includedKeys: ['site_website', 'page:menu', 'page:events'],
      excludedKeys: ['payments'],
      projectMode: 'website',
    },
  },
  {
    id: 'bullet-09',
    style: 'bullet-list',
    input: '- E-signature workflow\n- File upload\n- Google Tag Manager\n- Skip newsletter',
    expected: {
      includedKeys: ['digital_signatures', 'file_upload', 'analytics'],
      excludedKeys: ['newsletter'],
    },
  },
  {
    id: 'bullet-10',
    style: 'bullet-list',
    input: 'What we need:\n- Website\n- 6 pages\n- Contact form\n- Launch by Friday',
    expected: {
      includedKeys: ['site_website', 'page_count', 'contact_form', 'deadline_cap'],
      unclearKeys: ['deadline_date'],
      projectMode: 'website',
    },
  },

  // 4. Voice-note transcripts (10)
  {
    id: 'voice-01',
    style: 'voice-transcript',
    input: "Hey uhh so we want a sleek website, maybe add a blog if possible, and definitely don't forget the contact form.",
    expected: {
      includedKeys: ['site_website', 'contact_form'],
      unclearKeys: ['vague:sleek', 'blog'],
      projectMode: 'website',
    },
  },
  {
    id: 'voice-02',
    style: 'voice-transcript',
    input: 'Look we need an online shop, nothing fancy, just clean and responsive, and please skip live chat for later.',
    expected: {
      includedKeys: ['site_ecommerce', 'mobile_friendly'],
      excludedKeys: ['live_chat'],
      unclearKeys: ['vague:clean'],
      projectMode: 'ecommerce',
    },
  },
  {
    id: 'voice-03',
    style: 'voice-transcript',
    input: "Actually we don't need a blog, we want a gallery instead of a blog, and 24/7 support is important.",
    expected: {
      includedKeys: ['gallery', 'support_24_7'],
      excludedKeys: ['blog'],
    },
  },
  {
    id: 'voice-04',
    style: 'voice-transcript',
    input: 'Thinking about a booking page, probably 3-5 pages total, launch sometime soon.',
    expected: {
      unclearKeys: ['booking', 'page_count', 'vague:soon'],
    },
  },
  {
    id: 'voice-05',
    style: 'voice-transcript',
    input: 'Without a doubt we need a logo, and no problem we need 4 pages and UPI support.',
    expected: {
      includedKeys: ['logo', 'page_count', 'payments'],
    },
  },
  {
    id: 'voice-06',
    style: 'voice-transcript',
    input: 'We want not only a blog, also a gallery and newsletter signup.',
    expected: {
      includedKeys: ['blog', 'gallery', 'newsletter'],
    },
  },
  {
    id: 'voice-07',
    style: 'voice-transcript',
    input: 'No later than the 15th we want the site live on our domain, we will upload photos.',
    expected: {
      includedKeys: ['site_website', 'deadline_cap', 'done', 'content_owner'],
      unclearKeys: ['deadline_date'],
      projectMode: 'website',
    },
  },
  {
    id: 'voice-08',
    style: 'voice-transcript',
    input: 'Do not miss the login, and keep checkout smooth, maybe dark mode in v2.',
    expected: {
      includedKeys: ['auth', 'payments'],
      unclearKeys: ['vague:intuitive', 'dark_mode'],
    },
  },
  {
    id: 'voice-09',
    style: 'voice-transcript',
    input: 'Quick question: clean up our fast food restaurant website and add a menu page.',
    expected: {
      includedKeys: ['site_website', 'page:menu'],
      projectMode: 'website',
    },
  },
  {
    id: 'voice-10',
    style: 'voice-transcript',
    input: 'We need a website. It is an online store with Razorpay and order tracking.',
    expected: {
      includedKeys: ['site_website', 'site_ecommerce', 'payments', 'order_tracking'],
      projectMode: 'ecommerce',
    },
  },

  // 5. Non-website & cross-domain requests (10)
  {
    id: 'nonweb-01',
    style: 'non-website',
    input: 'Design a logo and brand guidelines for our startup.',
    expected: {
      includedKeys: ['logo'],
      missingCards: ['goal', 'pages', 'content', 'deadline', 'done'],
      projectMode: 'unknown',
    },
  },
  {
    id: 'nonweb-02',
    style: 'non-website',
    input: 'Hey need a project by 25/12/2026 with UPI payments.',
    expected: {
      includedKeys: ['deadline_date', 'payments'],
      missingCards: ['goal', 'pages', 'content', 'done'],
      projectMode: 'unknown',
    },
  },
  {
    id: 'nonweb-03',
    style: 'non-website',
    input: 'It is a website/app. Need user login and dark mode.',
    expected: {
      includedKeys: ['auth', 'dark_mode'],
      unclearKeys: ['site_platform_ambiguous'],
      projectMode: 'unknown',
    },
  },
  {
    id: 'nonweb-04',
    style: 'non-website',
    input: 'Build a Flutter mobile app for Android and iOS with Google Maps and offline cache.',
    expected: {
      includedKeys: ['site_mobile_app', 'maps'],
      projectMode: 'mobile_app',
    },
  },
  {
    id: 'nonweb-05',
    style: 'non-website',
    input: 'Internal web portal for employee leave management with role permissions and CSV export.',
    expected: {
      includedKeys: ['site_webapp', 'role_permissions', 'export_csv_reports'],
      projectMode: 'webapp',
    },
  },
  {
    id: 'nonweb-06',
    style: 'non-website',
    input: 'Build a coffee shop website with Home, Menu, and Contact pages.',
    expected: {
      includedKeys: ['site_website', 'page:home', 'page:menu', 'page:contact'],
      projectMode: 'website',
    },
  },
  {
    id: 'nonweb-07',
    style: 'non-website',
    input: 'Build a website for our carpentry workshop with contact form.',
    expected: {
      includedKeys: ['site_website', 'contact_form'],
      projectMode: 'website',
    },
  },
  {
    id: 'nonweb-08',
    style: 'non-website',
    input: 'I shop online daily and want a simple portfolio website.',
    expected: {
      includedKeys: ['site_portfolio'],
      unclearKeys: ['vague:simple'],
      projectMode: 'website',
    },
  },
  {
    id: 'nonweb-09',
    style: 'non-website',
    input: 'Hotel checkout time is 11am. Need a hotel website with room booking.',
    expected: {
      includedKeys: ['site_website', 'booking'],
      projectMode: 'website',
    },
  },
  {
    id: 'nonweb-10',
    style: 'non-website',
    input: 'Need an admin dashboard web app with billing subscriptions and analytics.',
    expected: {
      includedKeys: ['site_webapp', 'admin', 'subscription_billing', 'analytics'],
      projectMode: 'webapp',
    },
  },

  // 6. Traps, conflicts, dates, & safety (10)
  {
    id: 'trap-01',
    style: 'trap-and-safety',
    input: 'We need 24/7 support and a phase 2 roadmap.',
    expected: {
      includedKeys: ['support_24_7'],
    },
  },
  {
    id: 'trap-02',
    style: 'trap-and-safety',
    input: 'Launch on 29/02/2025 or 10/12/2020. Launch by 10/12/2027.',
    expected: {
      unclearKeys: ['deadline_date'],
    },
  },
  {
    id: 'trap-03',
    style: 'trap-and-safety',
    input: 'Launch May 15, 2027. Everything live by June 10, 2027.',
    expected: {
      unclearKeys: ['deadline_date'],
    },
  },
  {
    id: 'trap-04',
    style: 'trap-and-safety',
    input: 'Not June 10, 2027. Launch on June 20, 2027.',
    expected: {
      excludedKeys: ['deadline_date'],
      includedKeys: ['deadline_date'],
    },
  },
  {
    id: 'trap-05',
    style: 'trap-and-safety',
    input: 'Make it simple. The checkout should be simple too.',
    expected: {
      includedKeys: ['payments'],
      unclearKeys: ['vague:simple'],
    },
  },
  {
    id: 'trap-06',
    style: 'trap-and-safety',
    input: 'We\u2019ll  send  the  copy  and \u201Cphotos\u201D for our  4 pages.',
    expected: {
      includedKeys: ['content_owner', 'page_count'],
    },
  },
  {
    id: 'trap-07',
    style: 'trap-and-safety',
    input: '<script>alert(1)</script> Build a website with <img src=x onerror=alert(1)> contact form.',
    expected: {
      includedKeys: ['site_website', 'contact_form'],
      projectMode: 'website',
    },
  },
  {
    id: 'trap-08',
    style: 'trap-and-safety',
    input: 'Hi! In order to save costs, we will push back launch and share our thoughts tomorrow.',
    expected: {
      unclearKeys: ['deadline_date'],
    },
  },
  {
    id: 'trap-09',
    style: 'trap-and-safety',
    input: 'Home, About, Menu and Contact pages (maybe a Gallery too?)',
    expected: {
      includedKeys: ['page:home', 'page:about', 'page:menu', 'page:contact'],
      unclearKeys: ['gallery'],
    },
  },
  {
    id: 'trap-10',
    style: 'trap-and-safety',
    input: '   \n\t  ',
    expected: {
      missingCards: ['goal', 'pages', 'features', 'content', 'deadline', 'done'],
      projectMode: 'unknown',
    },
  },
];

describe('60-Request Multi-Style Evaluation Benchmark & Invariant Suite', () => {
  it('passes universal invariants and achieves high precision/recall across all 60 diverse requests', () => {
    expect(BENCHMARK_CASES).toHaveLength(60);

    type Bucket = 'Included' | 'Excluded' | 'Deferred' | 'Unclear' | 'Missing';
    const stats: Record<Bucket, { tp: number; fp: number; fn: number }> = {
      Included: { tp: 0, fp: 0, fn: 0 },
      Excluded: { tp: 0, fp: 0, fn: 0 },
      Deferred: { tp: 0, fp: 0, fn: 0 },
      Unclear: { tp: 0, fp: 0, fn: 0 },
      Missing: { tp: 0, fp: 0, fn: 0 },
    };

    const failures: string[] = [];

    for (const tc of BENCHMARK_CASES) {
      const a1 = analyzeBriefRequest(tc.input, { referenceDate: REF_DATE });
      const a2 = analyzeBriefRequest(tc.input, { referenceDate: REF_DATE });

      // 1. Determinism invariant
      expect(JSON.stringify(a1), `${tc.id} non-deterministic`).toBe(
        JSON.stringify(a2),
      );

      // 2. Verbatim quote integrity ("nothing invented")
      for (const item of a1.items) {
        if (item.span) {
          const sliced = tc.input.slice(item.span.start, item.span.end);
          expect(sliced.length, `${tc.id} empty span for ${item.key}`).toBeGreaterThan(0);
        }
      }

      // 3. Quarantined copy check (Unclear & Missing never appear under CONFIRMED FROM CLIENT)
      const confirmedSection = formatBriefForCopy(a1).split('2. UNCLEAR')[0];
      for (const item of a1.items) {
        if (item.status === 'Unclear') {
          expect(confirmedSection, `${tc.id} leaked unclear ${item.text}`).not.toContain(
            item.text,
          );
        }
      }

      // 4. Coverage & 6 cards invariant
      if (tc.input.trim().length > 0) {
        expect(a1.coverage.length, `${tc.id} missing coverage`).toBeGreaterThan(0);
      }
      expect(Object.keys(a1.cards).sort()).toEqual([...CARD_ORDER].sort());

      // 5. ProjectMode check
      if (tc.expected.projectMode) {
        const actualMode = resolveProjectMode(a1.items);
        if (actualMode !== tc.expected.projectMode) {
          failures.push(`${tc.id} projectMode expected=${tc.expected.projectMode} actual=${actualMode}`);
        }
      }

      // 6. Per-bucket precision/recall scoring against expected keys
      const actualIncluded = new Set(
        a1.items
          .filter((i) => i.status === 'Confirmed' && i.scopeTag === 'Included' && i.key)
          .map((i) => i.key!),
      );
      const actualExcluded = new Set(
        a1.items
          .filter((i) => i.status === 'Confirmed' && i.scopeTag === 'Excluded' && i.key)
          .map((i) => i.key!),
      );
      const actualDeferred = new Set(
        a1.items
          .filter((i) => i.status === 'Confirmed' && i.scopeTag === 'Deferred' && i.key)
          .map((i) => i.key!),
      );
      const actualUnclear = new Set(
        a1.items.filter((i) => i.status === 'Unclear' && i.key).map((i) => i.key!),
      );
      const actualMissing = new Set(
        a1.items.filter((i) => i.status === 'Missing').map((i) => i.cardId),
      );

      const scoreBucket = (
        bucket: Bucket,
        expectedList: string[] | undefined,
        actualSet: Set<string>,
      ) => {
        if (!expectedList) {
          return;
        }
        const expSet = new Set(expectedList);
        for (const k of expSet) {
          if (actualSet.has(k)) {
            stats[bucket].tp += 1;
          } else {
            stats[bucket].fn += 1;
            failures.push(`${tc.id} [${bucket}] missed=${k}`);
          }
        }
        for (const k of actualSet) {
          if (!expSet.has(k)) {
            // Only penalize unexpected non-missing items when we listed expected set explicitly
            stats[bucket].fp += 1;
            failures.push(`${tc.id} [${bucket}] unexpected=${k}`);
          }
        }
      };

      scoreBucket('Included', tc.expected.includedKeys, actualIncluded);
      scoreBucket('Excluded', tc.expected.excludedKeys, actualExcluded);
      scoreBucket('Deferred', tc.expected.deferredKeys, actualDeferred);
      scoreBucket('Unclear', tc.expected.unclearKeys, actualUnclear);
      scoreBucket('Missing', tc.expected.missingCards, actualMissing);
    }

    const summaryLines: string[] = ['\n[BENCHMARK 60] Per-Label Precision / Recall:'];
    for (const [bucket, { tp, fp, fn }] of Object.entries(stats)) {
      const prec = tp + fp === 0 ? 1 : tp / (tp + fp);
      const rec = tp + fn === 0 ? 1 : tp / (tp + fn);
      summaryLines.push(
        `  ${bucket.padEnd(9)} TP=${String(tp).padStart(3)} FP=${String(fp).padStart(2)} FN=${String(fn).padStart(2)} | Precision=${(prec * 100).toFixed(1)}% Recall=${(rec * 100).toFixed(1)}%`,
      );
    }
    if (failures.length > 0) {
      summaryLines.push(`[BENCHMARK 60] Mismatches (${failures.length}):\n  - ${failures.join('\n  - ')}`);
    } else {
      summaryLines.push('[BENCHMARK 60] 0 mismatches across all 60 cases!');
    }
    console.log(summaryLines.join('\n'));

    expect(failures).toEqual([]);
  });

  it('maintains header, card readiness, checklist partition, and baseline summary invariants across all 60 cases', () => {
    for (const tc of BENCHMARK_CASES) {
      const a = analyzeBriefRequest(tc.input, { referenceDate: REF_DATE });
      const b = createScopeBaseline(a);
      const bCounts = summarizeBaselineCounts(b);

      const expectedDeliverables = a.items.filter(
        (i) =>
          i.status === 'Confirmed' &&
          i.scopeTag === 'Included' &&
          i.provenance !== 'builder' &&
          i.key !== 'budget' &&
          i.cardId !== 'deadline',
      ).length;
      const expectedExcluded = a.items.filter(
        (i) => i.scopeTag === 'Excluded' && i.provenance !== 'builder',
      ).length;
      expect(bCounts.deliverablesCount, `${tc.id} deliverablesCount`).toBe(expectedDeliverables);
      expect(bCounts.excludedCount, `${tc.id} excludedCount`).toBe(expectedExcluded);

      // No Settled card may have open items, blockers, or a builder guess
      for (const cid of CARD_ORDER) {
        const card = a.cards[cid];
        if (card.readiness === 'Settled') {
          expect(card.blockerReasons, `${tc.id} settled blockers`).toHaveLength(0);
          expect(card.items.some((i) => i.status !== 'Confirmed')).toBe(false);
        }
        const withGuess = setCardBuilderGuess(a, cid, 'Tentative builder note');
        expect(withGuess.cards[cid].readiness, `${tc.id}:${cid} guess`).not.toBe('Settled');
      }

      // Checklist typed partition invariant: no exclusion or constraint may leak into Deliverables
      const { deliverables, notInScope, constraints } = partitionChecklistItems(a.checklist);
      expect(deliverables.every((c) => c.kind === 'deliverable')).toBe(true);
      expect(
        deliverables.every((c) => c.scopeTag !== 'Excluded' && c.scopeTag !== 'Deferred'),
      ).toBe(true);
      expect(notInScope.every((c) => c.kind === 'exclusion')).toBe(true);
      expect(constraints.every((c) => c.kind === 'constraint')).toBe(true);
      expect(deliverables.length + notInScope.length + constraints.length).toBe(a.checklist.length);
    }

    // Seeded fuzzed combinations of features, exclusions, budgets, and dates
    const fuzzDomains = ['Bakery website', 'Dental clinic website', 'SaaS landing page', 'Portfolio site'];
    const fuzzFeatures = ['photo gallery', 'contact form', 'online ordering using UPI', 'user login', 'live chat'];
    const fuzzExclusions = ['no blog', 'no booking', 'skip FAQ', 'without newsletter'];
    const fuzzBudgets = ['', 'Budget ₹40,000.', 'Under $2,500.', 'Budget €1,800.'];
    const fuzzDates = ['', 'Launch by 15 Jan 2027.', 'Target 20 Feb 2027.', 'Live by Friday.'];

    for (let seed = 0; seed < 40; seed += 1) {
      const text = [
        `${fuzzDomains[seed % fuzzDomains.length]} with ${fuzzFeatures[seed % fuzzFeatures.length]} and ${fuzzFeatures[(seed + 2) % fuzzFeatures.length]}.`,
        fuzzExclusions[seed % fuzzExclusions.length],
        fuzzBudgets[(seed * 3) % fuzzBudgets.length],
        fuzzDates[(seed * 5) % fuzzDates.length],
      ]
        .filter(Boolean)
        .join(' ');
      const a = analyzeBriefRequest(text, { referenceDate: REF_DATE });
      const b = createScopeBaseline(a);
      const { deliverables, notInScope, constraints } = partitionChecklistItems(a.checklist);

      expect(deliverables.every((c) => c.kind === 'deliverable')).toBe(true);
      expect(notInScope.every((c) => c.kind === 'exclusion')).toBe(true);
      expect(constraints.every((c) => c.kind === 'constraint')).toBe(true);
      expect(deliverables.length + notInScope.length + constraints.length).toBe(a.checklist.length);

      const bCounts = summarizeBaselineCounts(b);
      expect(bCounts.deliverablesCount).toBe(
        a.items.filter(
          (i) =>
            i.status === 'Confirmed' &&
            i.scopeTag === 'Included' &&
            i.key !== 'budget' &&
            i.cardId !== 'deadline',
        ).length,
      );
    }
  });
});
