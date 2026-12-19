import type { CardId } from '../types.ts';
import { trimPunctuation } from './segment.ts';

export interface FeatureDef {
  key: string;
  label: string;
  checklistText: string;
  cardId: CardId;
  pattern: RegExp;
}

export interface VagueTermDef {
  term: string;
  pattern: RegExp;
  questionPrompt: string;
  cardId: CardId;
}

export interface ExtractedPageMatch {
  label: string;
  quote: string;
  key: string;
  index: number;
}

export const EXPLICIT_ECOMMERCE_PATTERN =
  /\b(?:e-?commerce(?:\s+(?:site|website|store|shop))?|online\s+(?:store|shop)|web\s+shop|shop(?:ping)?\s+site)\b/i;

const STANDALONE_STORE_ACTION_PATTERN =
  /\b(?:add|build|create|need|want|include|launch|open)\s+(?:(?:a|an|the)\s+)?(?:store|shop)\b/i;

export const SELLING_INTENT_PATTERN =
  /\b(?:to\s+sell(?:\s+(?:my|our|their|handmade|custom|digital|physical|used|vintage|art|original)?\s*[a-z]+)?|sell(?:ing)?\s+(?:my|our|their|handmade|custom|digital|physical|used|vintage|original)?\s*(?:drawings?|art(?:work)?|prints?|paintings?|crafts?|goods|products?|merch(?:andise)?|items?|courses?|ebooks?|templates?|presets?|tickets?|subscriptions?|memberships?|services?|clothes|apparel|jewelry|food|baked\s+goods|cakes?|anything|nothing)|(?:take|accept)\s+(?:online\s+)?orders?|(?:accept|collect)\s+donations?|raise\s+funds?|crowdfund(?:ing)?|monetize|charge\s+(?:users?|members?|visitors?|customers?)|rent\s+out|for\s+rent)\b/i;

const PHYSICAL_BUSINESS_MODIFIERS =
  /\b(?:coffee|pizza|bakery|flower|barber|cake|auto|repair|bike|book|gift|print|pet|ice\s+cream|tea|wine|shoe|candy|sweet|donut|sandwich|taco|burger|deli|hardware|thrift|local|corner|carpentry|repair|beauty|smoke|pawn|tailor|grocery)\s+(?:store|shop)\b|\bfor\s+(?:my|our|the|a)\s+(?:[a-z]+\s+){0,2}(?:store|shop)\b|\b(?:store|shop)\s+(?:website|site|page|hours|address|location|locations)\b|\b(?:i|we|you|they|people|customers|users)\s+shop\b/i;

/**
 * Finds an e-commerce goal match while distinguishing actual online store
 * deliverables from physical business names ("coffee shop website", "pizza shop")
 * and verbs ("I shop online daily").
 */
export function matchEcommerceGoal(segmentText: string): RegExpExecArray | null {
  const explicit = EXPLICIT_ECOMMERCE_PATTERN.exec(segmentText);
  if (explicit) {
    return explicit;
  }

  const standalone = STANDALONE_STORE_ACTION_PATTERN.exec(segmentText);
  if (standalone && !PHYSICAL_BUSINESS_MODIFIERS.test(segmentText)) {
    return standalone;
  }

  return null;
}

export const SITE_GOAL_DEFS: FeatureDef[] = [
  {
    key: 'site_ecommerce',
    label: 'Online store / e-commerce website',
    checklistText: 'Set up core online store website structure',
    cardId: 'goal',
    pattern: EXPLICIT_ECOMMERCE_PATTERN,
  },
  {
    key: 'site_portfolio',
    label: 'Portfolio website',
    checklistText: 'Set up portfolio website structure',
    cardId: 'goal',
    pattern: /\bportfolio\s+(?:site|website|page)\b/i,
  },
  {
    key: 'site_landing',
    label: 'Landing page',
    checklistText: 'Build landing page',
    cardId: 'goal',
    pattern: /\blanding\s+page\b/i,
  },
  {
    key: 'site_platform_ambiguous',
    label: 'Website or app (platform unclear)',
    checklistText: 'Confirm target platform (website, web app, or mobile app)',
    cardId: 'goal',
    pattern:
      /\b(?:web\s*sites?|sites?)\s*\/\s*(?:mobile\s+)?apps?\b|\bapps?\s*\/\s*(?:web\s*sites?|sites?)\b/i,
  },
  {
    key: 'site_mobile_app',
    label: 'Mobile app (iOS / Android)',
    checklistText: 'Build mobile application',
    cardId: 'goal',
    pattern:
      /\b(?:mobile\s+apps?|android\s+apps?|ios\s+apps?|ios\s*(?:and|\/)\s*android\s+apps?|android\s*(?:and|\/)\s*ios\s+(?:mobile\s+)?apps?)\b/i,
  },
  {
    key: 'site_webapp',
    label: 'Web application / SaaS platform',
    checklistText: 'Set up web application architecture',
    cardId: 'goal',
    pattern: /\b(?:web\s+app(?:lication)?s?|saas(?:\s+(?:app|platform|product|site))?)\b/i,
  },
  {
    key: 'site_website',
    label: 'Website',
    checklistText: 'Build website structure',
    cardId: 'goal',
    pattern: /\b(?:web\s*sites?|sites?|portals?)\b/i,
  },
];

export const FEATURE_DEFS: FeatureDef[] = [
  {
    key: 'blog',
    label: 'Blog',
    checklistText: 'Build blog section',
    cardId: 'features',
    pattern: /\bblogs?\b/i,
  },
  {
    key: 'contact_form',
    label: 'Contact form',
    checklistText: 'Build contact / inquiry form',
    cardId: 'features',
    pattern: /\b(?:contact\s+forms?|inquiry\s+forms?|enquiry\s+forms?)\b/i,
  },
  {
    key: 'gallery',
    label: 'Photo / work gallery',
    checklistText: 'Build photo gallery section',
    cardId: 'features',
    pattern: /\bgaller(?:y|ies)\b/i,
  },
  {
    key: 'auth',
    label: 'User login / accounts',
    checklistText: 'Implement user accounts & login',
    cardId: 'features',
    pattern: /\b(?:user\s+accounts?|login|sign[\s-]?up|auth(?:entication)?|member\s+area)\b/i,
  },
  {
    key: 'payments',
    label: 'Online payments / checkout',
    checklistText: 'Integrate checkout & payment flow',
    cardId: 'features',
    pattern:
      /\b(?:payments?|checkout|online\s+ordering|upi(?:\s+(?:payments?|support))?|gpay|google\s+pay|phonepe|paytm|net\s*banking|cashfree|instamojo|stripe|razorpay|paypal|credit\s*(?:or|\/)?\s*debit\s+cards?|debit\s+cards?|credit\s+cards?|shopping\s+cart|cart)\b/i,
  },
  {
    key: 'booking',
    label: 'Booking / appointment scheduling',
    checklistText: 'Build appointment booking flow',
    cardId: 'features',
    pattern: /\b(?:booking|appointments?|schedul(?:ing|e)|calendar\s+booking)\b/i,
  },
  {
    key: 'admin',
    label: 'Admin dashboard',
    checklistText: 'Build admin dashboard',
    cardId: 'features',
    pattern: /\badmin\s+(?:panel|dashboard|portal)\b/i,
  },
  {
    key: 'cms',
    label: 'Editable content (CMS)',
    checklistText: 'Set up CMS for self-editing content',
    cardId: 'features',
    pattern: /\b(?:cms|wordpress|webflow|shopify|self[\s-]?edit(?:able)?)\b/i,
  },
  {
    key: 'newsletter',
    label: 'Newsletter / email signup',
    checklistText: 'Add newsletter signup form',
    cardId: 'features',
    pattern: /\b(?:newsletter|mailing\s+list|email\s+signup)\b/i,
  },
  {
    key: 'seo',
    label: 'SEO setup',
    checklistText: 'Configure basic on-page SEO metadata',
    cardId: 'features',
    pattern: /\bseo\b/i,
  },
  {
    key: 'multilingual',
    label: 'Multi-language support',
    checklistText: 'Add multi-language page support',
    cardId: 'features',
    pattern:
      /\b(?:multi[\s-]?lingual|translations?|in\s+(?:spanish|french|german|hindi|kannada|arabic)|(?:spanish|french|german|hindi|kannada|arabic)\s+(?:version|language|site|support|pages?))\b/i,
  },
  {
    key: 'mobile_friendly',
    label: 'Mobile-friendly / responsive layout',
    checklistText: 'Verify responsive mobile layout',
    cardId: 'features',
    pattern: /\b(?:mobile[\s-]?friendly|responsive|works?\s+on\s+(?:mobile|phones?))\b/i,
  },
  {
    key: 'support_24_7',
    label: '24/7 support / uptime requirement',
    checklistText: 'Clarify 24/7 chat or support expectation',
    cardId: 'features',
    pattern: /\b24\s*\/\s*7(?:\s+(?:support|chat|uptime|availability))?\b/i,
  },
  {
    key: 'logo',
    label: 'Logo / brand mark',
    checklistText: 'Include logo / brand identity',
    cardId: 'features',
    pattern: /\blogos?\b/i,
  },
  {
    key: 'live_chat',
    label: 'Live chat / WhatsApp integration',
    checklistText: 'Add live chat or WhatsApp support widget',
    cardId: 'features',
    pattern:
      /\b(?:whatsapp(?:\s+(?:chat|button|ordering|support|integration))?|live\s+chat|chat\s*bots?|chat\s+widgets?)\b/i,
  },
  {
    key: 'maps',
    label: 'Google Maps / location map',
    checklistText: 'Embed interactive map / store locator',
    cardId: 'features',
    pattern:
      /\b(?:google\s+maps?|location\s+maps?|interactive\s+maps?|map\s+embeds?|store\s+locators?)\b/i,
  },
  {
    key: 'reviews',
    label: 'Customer reviews / ratings',
    checklistText: 'Add customer reviews & ratings section',
    cardId: 'features',
    pattern:
      /\b(?:(?:customer|client|google|user)\s+(?:reviews?|testimonials?)|reviews?|star\s+ratings?|ratings?\s+&\s+reviews?)\b/i,
  },
  {
    key: 'analytics',
    label: 'Analytics / visitor tracking',
    checklistText: 'Configure analytics & event tracking',
    cardId: 'features',
    pattern:
      /\b(?:google\s+analytics|ga4|analytics|meta\s+pixel|facebook\s+pixel|tracking\s+pixels?)\b/i,
  },
  {
    key: 'search_filter',
    label: 'Search & filtering',
    checklistText: 'Implement search and category filters',
    cardId: 'features',
    pattern:
      /\b(?:search\s+(?:bar|box|feature|functionality|filters?)|(?:product|site|catalog|advanced)\s+search|(?:product|category|search)\s+filters?|filter(?:ing)?\s+by)\b/i,
  },
  {
    key: 'social_links',
    label: 'Social media links / feeds',
    checklistText: 'Connect social media links and feeds',
    cardId: 'features',
    pattern:
      /\b(?:social\s+media(?:\s+(?:links?|icons?|buttons?|feeds?|integration))?|social\s+links?|instagram(?:\s+(?:feed|link|integration))?|youtube(?:\s+(?:embed|video|integration))?|facebook\s+(?:link|feed|integration))\b/i,
  },
  {
    key: 'dark_mode',
    label: 'Dark mode / theme switcher',
    checklistText: 'Add dark mode / theme toggle',
    cardId: 'features',
    pattern:
      /\b(?:dark\s+mode|dark\s+theme|theme\s+(?:toggle|switcher)|light\s*\/\s*dark\s+mode)\b/i,
  },
  {
    key: 'notifications',
    label: 'Email / push / SMS notifications',
    checklistText: 'Set up email, SMS, or push notifications',
    cardId: 'features',
    pattern:
      /\b(?:(?:email|sms|push|whatsapp)\s+(?:notifications?|alerts?|reminders?)|push\s+notifications?)\b/i,
  },
  {
    key: 'pdf_export',
    label: 'PDF download / invoice generation',
    checklistText: 'Add PDF download / invoice export',
    cardId: 'features',
    pattern:
      /\b(?:pdf\s+(?:export|downloads?|invoices?|receipts?)|(?:pdf\s+)?invoice\s+(?:download|generation)|downloadable\s+(?:pdf|brochures?))\b/i,
  },
  {
    key: 'wishlist',
    label: 'Wishlist / saved items',
    checklistText: 'Add wishlist / saved items feature',
    cardId: 'features',
    pattern: /\b(?:wish\s*lists?|saved\s+items?|favorites?)\b/i,
  },
  {
    key: 'security_compliance',
    label: 'SSL / GDPR cookie consent',
    checklistText: 'Add SSL and cookie consent compliance',
    cardId: 'features',
    pattern: /\b(?:cookie\s+(?:banner|consent|popup)|gdpr|ssl(?:\s+certificate)?)\b/i,
  },
  {
    key: 'api_integrations',
    label: 'Third-party / CRM / API integration',
    checklistText: 'Connect CRM, webhook, or API integrations',
    cardId: 'features',
    pattern:
      /\b(?:(?:api|crm|webhook|zapier|hubspot|zoho|salesforce|mailchimp|google\s+sheets?)\s+integration|connect(?:s|ing)?\s+(?:to|with)\s+(?:our\s+)?(?:crm|api|erp|webhook)|webhooks?)\b/i,
  },
  {
    key: 'file_upload',
    label: 'File / media upload',
    checklistText: 'Support file / document uploads',
    cardId: 'features',
    pattern: /\b(?:file|image|photo|document|resume|cv)\s+uploads?\b/i,
  },
  {
    key: 'video_media',
    label: 'Video / media embed',
    checklistText: 'Integrate video / media player',
    cardId: 'features',
    pattern: /\b(?:video|audio)\s+(?:embed|player|streaming|gallery)\b/i,
  },
  {
    key: 'role_permissions',
    label: 'User roles & permissions',
    checklistText: 'Implement role-based access & permissions',
    cardId: 'features',
    pattern: /\b(?:role[\s-]?based(?:\s+access)?|rbac|user\s+roles?|permissions?|team\s+access)\b/i,
  },
  {
    key: 'inventory_catalog',
    label: 'Product catalog / inventory management',
    checklistText: 'Build product catalog & inventory tracking',
    cardId: 'features',
    pattern:
      /\b(?:(?:product\s+)?catalog\s+management|inventory(?:\s+(?:tracking|management))?|stock\s+(?:tracking|management))\b/i,
  },
  {
    key: 'order_tracking',
    label: 'Order tracking / history',
    checklistText: 'Add order tracking & history view',
    cardId: 'features',
    pattern: /\b(?:order\s+(?:tracking|history|status)|track\s+(?:orders?|delivery))\b/i,
  },
  {
    key: 'coupons_discounts',
    label: 'Promo codes / discounts',
    checklistText: 'Support promo codes & discount rules',
    cardId: 'features',
    pattern: /\b(?:promo\s+codes?|coupon(?:\s+codes?|s)|discount\s+codes?)\b/i,
  },
  {
    key: 'online_ordering',
    label: 'Order placement / ordering flow',
    checklistText: 'Implement order placement & request flow',
    cardId: 'features',
    pattern: /\bonline\s+ordering\b/i,
  },
  {
    key: 'popups',
    label: 'Popups / overlay modals',
    checklistText: 'Implement popup / modal overlay controls',
    cardId: 'features',
    pattern: /\bpop[\s-]?ups?\b/i,
  },
  {
    key: 'subscription_billing',
    label: 'Subscriptions / recurring billing',
    checklistText: 'Implement subscription & recurring billing flow',
    cardId: 'features',
    pattern:
      /\b(?:subscriptions?|recurring\s+(?:billing|payments?)|monthly\s+plans?|pricing\s+tiers?)\b/i,
  },
  {
    key: 'export_csv_reports',
    label: 'CSV / Excel export & reports',
    checklistText: 'Build CSV / Excel report export',
    cardId: 'features',
    pattern:
      /\b(?:(?:csv|excel)\s+export|export\s+(?:to\s+)?(?:csv|excel|reports?)|(?:sales|analytics)\s+reports?)\b/i,
  },
];

const SINGLE_PAGE_WORDS =
  /\b(home\s*page|home|about\s+us|about|services?|pricing|contact(?:\s+us)?|faq|testimonials?|events?|menu|catalog|products?|team|careers?)\b(?:\s+pages?)?/gi;

const NON_TOPIC_PAGE_MODIFIERS = new Set([
  'this',
  'that',
  'these',
  'those',
  'each',
  'every',
  'other',
  'another',
  'next',
  'previous',
  'last',
  'first',
  'second',
  'third',
  'new',
  'old',
  'web',
  'site',
  'landing',
  'booking',
  'single',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'more',
  'extra',
  'many',
  'few',
  'several',
  'all',
  'any',
  'no',
  'some',
  'such',
  'same',
  'full',
  'whole',
  'entire',
  'blank',
  'white',
  'our',
  'your',
  'their',
  'his',
  'her',
  'its',
  'my',
  'own',
  'separate',
  'dedicated',
  'individual',
  'specific',
  'main',
  'custom',
  'modern',
  'simple',
  'clean',
  'basic',
  'static',
  'dynamic',
  'fast',
  'mobile',
  'responsive',
  'front',
  'back',
  'title',
  'cover',
  'following',
  'a',
  'an',
  'the',
  'like',
  'such',
  'as',
  'for',
  'with',
  'per',
  'on',
  'in',
  'at',
  'to',
  'of',
  'from',
  'by',
  'for',
  'of',
  'with',
  'to',
  'on',
  'in',
  'at',
  'by',
  'from',
  'or',
  'and',
  'blog-free',
  'free',
]);

const TOPIC_PAGE_SUFFIX_PATTERN = /\b([a-z][a-z-]{2,20})\s+(pages?)\b/gi;

/**
 * Extracts page names when context clearly indicates website pages
 * (known page words, capitalized multi-page lists, or `<Topic> page` prev/next context).
 */
export function extractNamedPages(
  segmentText: string,
  inPagesSection = false,
): ExtractedPageMatch[] {
  const hasListPageContext = inPagesSection || /\bpages\b|\bpages?\s*:/i.test(segmentText);
  const results: ExtractedPageMatch[] = [];
  const rawMatches: Array<{ raw: string; word: string; index: number; hasPageSuffix: boolean }> = [];

  for (const m of segmentText.matchAll(SINGLE_PAGE_WORDS)) {
    const matchIndex = m.index ?? 0;
    const raw = trimPunctuation(m[0]);
    const word = m[1].trim();
    const after = segmentText.slice(matchIndex + m[0].length);
    const before = segmentText.slice(Math.max(0, matchIndex - 12), matchIndex);

    if (/^contact$/i.test(word) && /^\s+(?:form|me|us|you)\b/i.test(after)) {
      continue;
    }
    if (/^contact\s+us$/i.test(word) && /^\s+(?:at|on|by)\b/i.test(after)) {
      continue;
    }
    if (/^about$/i.test(word) && /^\s+(?:a|an|our|the|my|your|this|that|it|some|any|\d+)\b/i.test(after)) {
      continue;
    }
    if (/^team$/i.test(word) && /\b(?:our|my|the|small|a)\s+$/i.test(before)) {
      continue;
    }
    if (/^services?$/i.test(word) && /\b(?:our|your|their)\s+$/i.test(before) && !hasListPageContext) {
      continue;
    }

    rawMatches.push({
      raw,
      word,
      index: matchIndex,
      hasPageSuffix: /\bpages?$/i.test(raw) || /^home\s*page$/i.test(word),
    });
  }

  const capitalizedHits = rawMatches.filter((r) => /^[A-Z]/.test(r.word)).length;
  const seenKeys = new Set<string>();

  for (const hit of rawMatches) {
    const isExplicit =
      hit.hasPageSuffix ||
      hasListPageContext ||
      /^faq$/i.test(hit.word) ||
      /^about\s+us$/i.test(hit.word) ||
      (capitalizedHits >= 2 && /^[A-Z]/.test(hit.word));

    if (!isExplicit) {
      continue;
    }

    let cleanName = hit.word.replace(/\s*page$/i, '').trim();
    if (/^home$/i.test(cleanName)) {
      cleanName = 'home';
    }
    const key = `page:${cleanName.toLowerCase()}`;
    seenKeys.add(key);
    const label = /^faq$/i.test(cleanName)
      ? 'FAQ page'
      : `${cleanName[0].toUpperCase()}${cleanName.slice(1).toLowerCase()} page`;
    results.push({
      label,
      quote: hit.raw,
      key,
      index: hit.index,
    });
  }

  for (const tm of segmentText.matchAll(TOPIC_PAGE_SUFFIX_PATTERN)) {
    const topicWord = tm[1].trim();
    const topicLower = topicWord.toLowerCase();
    const beforeTopic = segmentText.slice(Math.max(0, (tm.index ?? 0) - 18), tm.index ?? 0);
    if (
      NON_TOPIC_PAGE_MODIFIERS.has(topicLower) ||
      topicLower.endsWith('-free') ||
      topicLower.endsWith('less') ||
      /^(?:non|no|un)-/i.test(topicLower) ||
      (topicLower === 'results' && /\b(?:search|test|a\/b|lab|blood)\s*$/i.test(beforeTopic))
    ) {
      continue;
    }
    const key = `page:${topicLower}`;
    if (seenKeys.has(key)) {
      continue;
    }
    seenKeys.add(key);
    results.push({
      label: `${topicWord[0].toUpperCase()}${topicLower.slice(1)} page`,
      quote: trimPunctuation(tm[0]),
      key,
      index: tm.index ?? 0,
    });
  }

  const INFO_SECTION_PATTERNS: ReadonlyArray<{
    key: string;
    label: string;
    pattern: RegExp;
  }> = [
    {
      key: 'page:results',
      label: 'Student / exam results section',
      pattern:
        /\b(?:our|student|exam|board|academic|topper)\s+results?\b|\bresults?(?=\s*,\s*faculty\b)/gi,
    },
    {
      key: 'page:faculty',
      label: 'Faculty / teachers info section',
      pattern:
        /\bfaculty(?:\s+(?:info|profiles?|members?|details|list))?\b|\b(?:teachers?|doctors?|instructors?)\s+(?:info|profiles?)\b/gi,
    },
    {
      key: 'page:timings',
      label: 'Batch / class / clinic timings section',
      pattern:
        /\b(?:batch|class(?:es)?|clinic|opd)\s+timings?\b|\b(?:clinic|opd|visiting)\s+hours\b/gi,
    },
    {
      key: 'page:location',
      label: 'Location / address details section',
      pattern:
        /\b(?:campus|center|centre|clinic|office|coaching|tuition|branch)\s+location\b|(?<=\b(?:batch\s+timings?|timings|faculty|results|hours)\s+(?:and|&)\s+)\blocation\b/gi,
    },
  ];

  for (const sec of INFO_SECTION_PATTERNS) {
    if (seenKeys.has(sec.key)) {
      continue;
    }
    const sm = sec.pattern.exec(segmentText);
    sec.pattern.lastIndex = 0;
    if (sm) {
      seenKeys.add(sec.key);
      results.push({
        label: sec.label,
        quote: trimPunctuation(sm[0]),
        key: sec.key,
        index: sm.index,
      });
    }
  }

  return results.sort((a, b) => a.index - b.index);
}

export const PAGE_COUNT_PATTERN =
  /\b((?:\d+(?:\s*(?:-|to|or)\s*\d+)?)|one|two|three|four|five|six|seven|eight|nine|ten|single)(?:\s*-\s*|\s+)pages?\b|\b((?:\d+(?:\s*(?:-|to|or)\s*\d+)?))\s*-?\s*page\s+(?:site|website|app)\b|\b(?:single|one)[\s-]page\b/i;

export const VAGUE_TERMS: VagueTermDef[] = [
  {
    term: 'modern',
    pattern: /\bmodern\b/i,
    cardId: 'goal',
    questionPrompt: 'What does "modern" look like to you — can you share 1–2 example websites you like?',
  },
  {
    term: 'simple',
    pattern: /\bsimple\b/i,
    cardId: 'goal',
    questionPrompt: 'What does "simple" mean for this project (layout/visual style, fewer features, or a smaller scope)?',
  },
  {
    term: 'clean',
    pattern: /\bclean\b/i,
    cardId: 'goal',
    questionPrompt: 'Do you have brand colors, fonts, or reference sites for the "clean" style?',
  },
  {
    term: 'sleek',
    pattern: /\bsleek\b/i,
    cardId: 'goal',
    questionPrompt: 'Can you share 1–2 reference sites that match the "sleek" style you want?',
  },
  {
    term: 'quickly',
    pattern: /\bquickly\b/i,
    cardId: 'deadline',
    questionPrompt: 'What exact calendar date do you mean by "quickly"?',
  },
  {
    term: 'ASAP',
    pattern: /\basap\b/i,
    cardId: 'deadline',
    questionPrompt: 'What is your hard launch date instead of "ASAP"?',
  },
  {
    term: 'soon',
    pattern: /\bsoon\b/i,
    cardId: 'deadline',
    questionPrompt: 'Which specific calendar date are you targeting for "soon"?',
  },
  {
    term: 'urgent',
    pattern: /\burgent(?:ly)?\b/i,
    cardId: 'deadline',
    questionPrompt: 'What exact date is required for this urgent timeline?',
  },
  {
    term: 'fast',
    pattern: /\bfast\b/i,
    cardId: 'deadline',
    questionPrompt: 'Does "fast" refer to delivery date, page load speed, or both?',
  },
  {
    term: 'basic',
    pattern: /\bbasic\b/i,
    cardId: 'features',
    questionPrompt: 'Which exact features must be included vs. left out of a "basic" version?',
  },
  {
    term: 'user-friendly',
    pattern: /\buser[\s-]?friendly\b/i,
    cardId: 'features',
    questionPrompt: 'Which specific user actions need to be easiest on the site?',
  },
  {
    term: 'intuitive',
    pattern: /\bintuitive\b/i,
    cardId: 'features',
    questionPrompt: 'Are there specific flows you want simplified so users don’t get stuck?',
  },
  {
    term: 'professional',
    pattern: /\bprofessional\b/i,
    cardId: 'goal',
    questionPrompt: 'Do you have existing brand guidelines or reference websites for a "professional" look?',
  },
  {
    term: 'flexible',
    pattern: /\bflexible\b/i,
    cardId: 'deadline',
    questionPrompt: 'What is the earliest and latest acceptable launch date for your "flexible" schedule?',
  },
  {
    term: 'scalable',
    pattern: /\bscalable\b/i,
    cardId: 'features',
    questionPrompt: 'What expected traffic, user count, or future pages should "scalable" cover?',
  },
  {
    term: 'minimal',
    pattern: /\bminimal(?:ist)?\b/i,
    cardId: 'goal',
    questionPrompt: 'Can you share 1–2 reference websites showing the minimal aesthetic you expect?',
  },
  {
    term: 'premium',
    pattern: /\b(?:premium|luxury)\b/i,
    cardId: 'goal',
    questionPrompt: 'What design cues or reference websites represent that premium look to you?',
  },
  {
    term: 'fancy',
    pattern: /\bfancy\b/i,
    cardId: 'goal',
    questionPrompt: 'What specific visual or interactive elements count as "fancy" here?',
  },
  {
    term: 'attractive',
    pattern: /\b(?:attractive|eye[\s-]?catching)\b/i,
    cardId: 'goal',
    questionPrompt: 'Can you share 1–2 visual references showing the style you consider attractive?',
  },
  {
    term: 'seamless',
    pattern: /\b(?:seamless|smooth)\b/i,
    cardId: 'features',
    questionPrompt: 'Which specific user workflow or transition must feel smooth?',
  },
  {
    term: 'lightweight',
    pattern: /\blightweight\b/i,
    cardId: 'features',
    questionPrompt: 'Does "lightweight" mean fewer features, smaller app size, or faster page load speed?',
  },
  {
    term: 'robust',
    pattern: /\brobust\b/i,
    cardId: 'features',
    questionPrompt: 'Which specific concurrency, uptime, or failure cases should "robust" cover?',
  },
];

