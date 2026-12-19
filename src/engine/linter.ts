import { extractTokenWindow, shouldSkipLexiconMatch } from './context.ts';
import { extractClaimsFromSegment } from './extract.ts';
import {
  FEATURE_LEXICON_SCANNER,
  GOAL_LEXICON_SCANNER,
  VAGUE_LEXICON_SCANNER,
} from './lexicon.ts';
import { classifyPolarity, inspectExplicitDate, splitScopeClauses } from './rules.ts';
import { normalizeTypoText } from './typo.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  ChecklistItem,
  EditLintWarning,
  PointStatus,
  ScopeTag,
} from './types.ts';

export interface LintEditOptions {
  targetCardId?: CardId;
  editingItemId?: string;
  isBuilderGuess?: boolean;
  targetStatus?: PointStatus;
  targetScopeTag?: ScopeTag;
  customVagueWords?: string[];
}

export interface SupportedConceptGroup {
  concept: string;
  label: string;
  lexiconKeys: readonly string[];
  extraPhrases: readonly string[];
}

/**
 * Semantic concept groups used by the Live Edit Linter so paraphrases
 * (e.g., "Add 2FA member sign-in" after "no login") are caught reliably.
 */
export const SUPPORTED_LINT_CONCEPT_GROUPS: readonly SupportedConceptGroup[] = [
  {
    concept: 'auth',
    label: 'Login / User Accounts / Auth',
    lexiconKeys: ['auth', 'role_permissions'],
    extraPhrases: [
      'login',
      'logins',
      'log in',
      'sign in',
      'signin',
      'sign-in',
      'member sign-in',
      'third-party sign-in',
      'google sign-in',
      'apple sign-in',
      'facebook login',
      'continue with facebook',
      'log in using facebook',
      'log in with their gmail',
      'apple id',
      '2fa',
      'two-factor',
      'mfa',
      'sso',
      'oauth',
      'accounts',
      'user account',
      'user accounts',
      'member account',
      'member portal',
      'account page',
      'my account',
      'password',
      'authentication',
      'role-based access',
      'continue with google',
      'continue with apple',
      'log in with their gmail',
      'log in with gmail',
      'log in with their apple id',
      'log in with apple id',
    ],
  },
  {
    concept: 'payments',
    label: 'Payments / Checkout / Billing',
    lexiconKeys: ['payments', 'subscription_billing'],
    extraPhrases: [
      'online payments',
      'payment',
      'payments',
      'checkout',
      'paypal',
      'pay through paypal',
      'stripe',
      'razorpay',
      'upi',
      'phonepe',
      'gpay',
      'scan with phonepe',
      'scanning with gpay',
      'credit card',
      'debit card',
      'card on file',
      "charge customers' cards",
      'charge customers cards',
      'cash on delivery',
      'cod',
      'net banking',
      'bank login',
      "bank's site",
      'bank site',
      'billing',
      'subscription',
    ],
  },
  {
    concept: 'blog',
    label: 'Blog / Articles / Editorial Content',
    lexiconKeys: ['blog'],
    extraPhrases: [
      'editorial content',
      'blog',
      'blogging',
      'articles',
      'weekly articles',
      'long-form musings',
      'news section',
      'news posts',
      "what's happening column",
      "what's happening",
      'announcing our latest updates',
      'latest updates',
      'knowledge base',
      'self-help library',
      'searchable help articles',
      'journal',
      'posts',
    ],
  },
  {
    concept: 'cms',
    label: 'CMS / Admin Dashboard',
    lexiconKeys: ['cms', 'admin'],
    extraPhrases: ['cms', 'content management', 'admin panel', 'admin area', 'admin dashboard', 'backoffice'],
  },
  {
    concept: 'ecommerce',
    label: 'Store / Cart / Catalog',
    lexiconKeys: ['site_ecommerce', 'inventory_catalog'],
    extraPhrases: ['shopping cart', 'cart', 'add to cart', 'product catalog', 'online store', 'ecommerce'],
  },
  {
    concept: 'booking',
    label: 'Booking / Scheduling / Appointments',
    lexiconKeys: ['booking'],
    extraPhrases: [
      'booking',
      'appointment',
      'appointments',
      'calendar booking',
      'reservation',
      'reservations',
      'scheduling',
    ],
  },
  {
    concept: 'analytics',
    label: 'Analytics / Tracking / Heatmaps / Session Replay',
    lexiconKeys: ['analytics'],
    extraPhrases: [
      'analytics',
      'visitor tracking',
      'google analytics',
      "google's visitor stats",
      'visitor stats',
      'wire in ga',
      'see traffic',
      'ga4',
      'tracking pixel',
      'invisible 1x1',
      '1x1 image',
      'see who opened',
      'tracking',
      'telemetry',
      'heatmap recording',
      'heatmap',
      'hot and cold zones',
      'where people click most',
      'session replay',
      'session reply',
      'recordings of each visit',
      'play back what a visitor did',
      'watch recordings',
      'follow visitors',
      'follow people around',
      'breadcrumbs',
      'snippet our ad agency',
    ],
  },
  {
    concept: 'chat',
    label: 'Live Chat / Chatbot / Chat Features',
    lexiconKeys: ['live_chat'],
    extraPhrases: [
      'chat features',
      'live chat',
      'live support chat',
      'community chat room',
      'room to talk to each other',
      'talk to each other',
      'hangout where customers',
      'swap messages',
      'chat bubble',
      'reply instantly',
      'someone from the desk',
      'type to our staff',
      'in real time',
      'chatbot',
      'bot answer questions',
      'robot receptionist',
      'ai chat',
      'support chat',
      'messaging',
    ],
  },
  {
    concept: 'search',
    label: 'Search / Filtering',
    lexiconKeys: ['search_filter'],
    extraPhrases: ['search bar', 'site search', 'voice search', 'filtering', 'facet filter'],
  },
  {
    concept: 'notifications',
    label: 'Notifications / Email / SMS Alerts',
    lexiconKeys: ['notifications'],
    extraPhrases: [
      'outbound notifications',
      'sms notification',
      'push notification',
      'push notifications',
      'email alerts',
      'mail people whenever',
      'mail people',
      'whatsapp alerts',
      'send updates on whatsapp',
      'green chat app',
      'automated texts',
      'text message',
      'text messages',
      'text customers',
      'short message to their mobile',
      'keypad phones',
      'ping even the basic keypad',
      'buzz users',
      'tap people on the shoulder',
      'land in their inbox',
      'alerts',
    ],
  },
  {
    concept: 'multilingual',
    label: 'Multi-language / Localization',
    lexiconKeys: ['multilingual'],
    extraPhrases: ['multi-language', 'multilingual', 'localization', 'translation'],
  },
  {
    concept: 'mobile_app',
    label: 'Native Mobile App',
    lexiconKeys: ['site_mobile_app'],
    extraPhrases: ['mobile app', 'ios app', 'android app', 'native app'],
  },
  {
    concept: 'contact_form',
    label: 'Contact / Enquiry Form',
    lexiconKeys: ['contact_form'],
    extraPhrases: ['contact form', 'enquiry form', 'inquiry form', 'lead form'],
  },
  {
    concept: 'newsletter',
    label: 'Newsletter / Mailing List',
    lexiconKeys: ['newsletter'],
    extraPhrases: ['newsletter', 'mailing list', 'email campaign', 'email subscription', 'mailchimp'],
  },
  {
    concept: 'seo',
    label: 'SEO / Search Engine Optimization',
    lexiconKeys: ['seo'],
    extraPhrases: ['seo', 'meta tags', 'sitemap', 'search engine optimization', 'search engine optimisation'],
  },
  {
    concept: 'reviews',
    label: 'Reviews / Ratings / Testimonials',
    lexiconKeys: ['reviews'],
    extraPhrases: [
      'reviews',
      'user reviews',
      'written customer reviews',
      'write what they thought',
      'few lines of feedback',
      'feedback under each item',
      'video testimonials',
      'ratings',
      'star ratings',
      'row of little stars',
      'little stars',
      'score us out of five',
      'out of five',
      'praising us',
      'clips of happy customers',
      'testimonials',
    ],
  },
  {
    concept: 'maps',
    label: 'Maps / Store Locator',
    lexiconKeys: ['maps'],
    extraPhrases: ['google maps', 'map embed', 'store locator', 'on a map'],
  },
  {
    concept: 'social_links',
    label: 'Social Media Links / Sharing / Integrations',
    lexiconKeys: ['social_links', 'community_social'],
    extraPhrases: [
      'social integrations',
      'social links',
      'social icons',
      'social media',
      'social media icons',
      'social media links',
      'social sharing',
      'social sharing buttons',
      'embedded social feed',
      'social feed',
      'mirror our timeline',
      'repost a page',
      'forward an article',
      "friends' feeds",
      'in one tap',
      'where we hang out online',
      'instagram and facebook handles',
      'instagram handles',
      'facebook handles',
      'facebook link',
      'profiles from the bottom',
      'our profiles from the bottom',
      'latest instagram posts',
      'instagram',
    ],
  },
  {
    concept: 'dark_mode',
    label: 'Dark Mode / Theme Switcher',
    lexiconKeys: ['dark_mode'],
    extraPhrases: ['dark mode', 'dark theme', 'theme switcher'],
  },
  {
    concept: 'wishlist',
    label: 'Wishlist / Favorites',
    lexiconKeys: ['wishlist'],
    extraPhrases: ['wishlist', 'saved items', 'favorites'],
  },
  {
    concept: 'order_tracking',
    label: 'Order Tracking / Delivery Status',
    lexiconKeys: ['order_tracking'],
    extraPhrases: ['order tracking', 'shipment tracking', 'delivery tracking'],
  },
  {
    concept: 'coupons_discounts',
    label: 'Coupons / Promo Codes / Discounts',
    lexiconKeys: ['coupons_discounts'],
    extraPhrases: ['coupons', 'promo code', 'discount code', 'discount codes', 'voucher', 'voucher codes'],
  },
  {
    concept: 'integrations',
    label: 'API / Third-Party Integrations',
    lexiconKeys: ['api_integrations'],
    extraPhrases: [
      'api integration',
      'third-party integration',
      'third-party integrations',
      'integrations',
      'outside tools',
      'crm',
      'webhook',
      'webhooks',
      'crm sync',
      'zapier',
    ],
  },
  {
    concept: 'exports',
    label: 'PDF / CSV Exports & Reports',
    lexiconKeys: ['pdf_export', 'export_csv_reports'],
    extraPhrases: [
      'pdf export',
      'pdf exports',
      'csv export',
      'csv exports',
      'invoice pdf',
      'download report',
      'download reports',
      'report download',
      'downloadable reports',
      'export or download',
      'export',
    ],
  },
  {
    concept: 'ai_features',
    label: 'AI Features / Automation',
    lexiconKeys: [],
    extraPhrases: [
      'ai features',
      'ai recommendations',
      'ai-written descriptions',
      'ai written descriptions',
      'generated by ai',
      'model draft',
      'let a model draft',
      'product blurbs',
      'guess what each person would like',
      'suggest items to each visitor',
      'search by speaking',
      'voice assistant search',
      'ask out loud',
      'add a mic',
      'ai assistant',
      'ai chatbot',
      'bot answer questions',
      'robot receptionist',
    ],
  },
  {
    concept: 'advertising',
    label: 'Advertising / Banner Ads',
    lexiconKeys: [],
    extraPhrases: [
      'advertising',
      'banner ads',
      'video pre-roll ads',
      'short commercial',
      'ahead of each recording',
      'sponsor clip',
      'play a sponsor clip',
      'sell a strip at the top',
      'sidebar to advertisers',
      'box on the sidebar',
      'vendors pay to appear first',
      'pay to appear first',
      'bump up whoever pays',
      'pays us a fee',
      'sponsored listings',
      'ad banners',
      'google adsense',
    ],
  },
  {
    concept: 'gallery',
    label: 'Photo Gallery / Portfolio Grid',
    lexiconKeys: ['gallery'],
    extraPhrases: ['photo gallery', 'image gallery', 'portfolio gallery', 'portfolio section with photos'],
  },
  {
    concept: 'faq_help',
    label: 'FAQ / Help Center',
    lexiconKeys: ['faq_help'],
    extraPhrases: [
      'faq',
      'frequently asked questions',
      'help center',
      'help centre',
      'knowledge base',
      'self-help library',
      'searchable help articles',
      'common questions',
    ],
  },
  {
    concept: 'file_upload',
    label: 'File Uploads / Attachments',
    lexiconKeys: ['file_upload'],
    extraPhrases: ['file upload', 'document upload', 'uploading documents', 'prescription upload', 'upload files'],
  },
  {
    concept: 'video_media',
    label: 'Video / Audio Media',
    lexiconKeys: ['video_media'],
    extraPhrases: ['video player', 'video embed', 'promo video', 'video consultation', 'video consultations', 'audio player'],
  },
  {
    concept: 'security_compliance',
    label: 'Security / Compliance / GDPR / HIPAA',
    lexiconKeys: ['security_compliance'],
    extraPhrases: ['gdpr', 'hipaa', 'pci compliance', 'security audit', 'encryption'],
  },
  {
    concept: 'pricing_calculator',
    label: 'Pricing / Quote Calculator',
    lexiconKeys: ['pricing_calculator'],
    extraPhrases: ['pricing calculator', 'quote calculator', 'cost estimator'],
  },
  {
    concept: 'digital_signatures',
    label: 'Digital / E-Signatures',
    lexiconKeys: ['digital_signatures'],
    extraPhrases: ['e-signature', 'digital signature', 'docusign'],
  },
  {
    concept: 'edtech_lms',
    label: 'Courses / LMS / Quizzes',
    lexiconKeys: ['edtech_lms'],
    extraPhrases: ['lms', 'course module', 'online course', 'student quiz'],
  },
  {
    concept: 'performance_pwa',
    label: 'PWA / Offline Mode / Performance',
    lexiconKeys: ['performance_pwa'],
    extraPhrases: ['pwa', 'progressive web app', 'offline mode', 'service worker'],
  },
  {
    concept: 'accessibility_a11y',
    label: 'WCAG / Accessibility',
    lexiconKeys: ['accessibility_a11y'],
    extraPhrases: ['wcag', 'screen reader', 'accessibility audit', 'aria labels'],
  },
  {
    concept: 'mobile_friendly',
    label: 'Mobile-Responsive Design',
    lexiconKeys: ['mobile_friendly'],
    extraPhrases: ['mobile responsive', 'responsive design', 'mobile friendly'],
  },
  {
    concept: 'logo',
    label: 'Brand Logo / Identity',
    lexiconKeys: ['logo'],
    extraPhrases: ['company logo', 'brand logo', 'logo design'],
  },
  {
    concept: 'calculator',
    label: 'Calculator / Interactive Estimator',
    lexiconKeys: ['calculator'],
    extraPhrases: [
      'calculator',
      'cost calculator',
      'price calculator',
      'nutrition calculator',
      'mortgage calculator',
      'roi calculator',
      'estimator',
    ],
  },
  {
    concept: 'loyalty_rewards',
    label: 'Loyalty / Rewards Portal',
    lexiconKeys: ['loyalty_rewards'],
    extraPhrases: [
      'loyalty',
      'loyalty program',
      'loyalty portal',
      'rewards portal',
      'reward points',
      'rewards system',
    ],
  },
];

export const KEY_TO_CONCEPT = new Map<string, SupportedConceptGroup>();
for (const group of SUPPORTED_LINT_CONCEPT_GROUPS) {
  for (const key of group.lexiconKeys) {
    KEY_TO_CONCEPT.set(key.toLowerCase(), group);
  }
}

const BUDGET_REGEX =
  /(₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*([\d,]+(?:\.\d+)?)(?:\s*([kKmM])\b)?|([\d,]+(?:\.\d+)?)(?:\s*([kKmM]))?\s*(rupees|dollars|euros|pounds|usd|inr|eur|gbp|rs\.?)\b/i;
const DURATION_CAP_REGEX =
  /\b(?:within|no\s+later\s+than|not\s+later\s+than|in\s+under|inside|under|max(?:imum)?|by)\s+\d+(?:\s+(?:working|business|calendar))?\s*(?:day|days|week|weeks|month|months)\b/i;
const EXTRA_LINT_VAGUE_REGEX = /\b(?:engaging|nice|polished|sleek|intuitive|seamless|minimalist|contemporary|tbd|still\s+open|budget\s+(?:is\s+)?flexible|timeline\s+(?:is\s+)?flexible|stuff|whatever(?:\s+else)?)\b/gi;
const BUILDER_GUESS_PLACEHOLDER_VAGUE_REGEX =
  /\b(?:tbd|still\s+open|budget\s+(?:is\s+)?flexible|timeline\s+(?:is\s+)?flexible|stuff|whatever(?:\s+else)?)\b/gi;
const STATUS_PLACEHOLDER_CLAUSE_RE =
  /^(?:(?:no\s+(?:launch\s+date|target\s+date|date|budget|timeline|features?|scope)\s+(?:confirmed|decided|set|finalized)\s*(?:yet)?)|(?:awaiting|waiting\s+(?:on|for)|pending)\s+(?:the\s+)?client(?:'s)?\s+(?:confirmation|input|feedback|approval|reply|decision|details?)|to\s+be\s+confirmed(?:\s+by\s+(?:the\s+)?client)?|client\s+to\s+confirm)$/i;
const NEGATED_CHUNK_REGEX =
  /^(?:[a-z,'-]+\s+){0,6}?(?:no|not|without|never(?:\s+(?:add|include|allow|build|have))?|don't\s+add|do\s+not\s+add|dont\s+add|exclude|skip|drop|remove|hold\s+off\s+on|leave\s+out|won't\s+be\s+taking|don't\s+need|do\s+not\s+need|don't\s+want|do\s+not\s+want|rather\s+not(?:\s+have)?|won't\s+have|not\s+worried\s+about|avoid)\s+(.+)$/i;
const EXPLICIT_DATE_IN_TEXT_REGEX =
  /(?:\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b|\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b)/i;

const APPROXIMATE_MODIFIER_REGEX = /\b(?:around|approx(?:imately)?|roughly|about|maybe|est(?:imated)?)\b/i;

export function extractNormalizedDateToken(text: string): string | null {
  const m = EXPLICIT_DATE_IN_TEXT_REGEX.exec(text);
  return m ? normalizeText(m[0]) : null;
}

function canonicalCurrency(token: string): 'INR' | 'USD' | 'EUR' | 'GBP' {
  const clean = token.trim().toLowerCase().replace(/\.$/, '');
  if (clean === '₹' || clean === 'rs' || clean === 'inr' || clean === 'rupees') return 'INR';
  if (clean === '$' || clean === 'usd' || clean === 'dollars') return 'USD';
  if (clean === '€' || clean === 'eur' || clean === 'euros') return 'EUR';
  return 'GBP';
}

export interface NormalizedBudget {
  raw: string;
  digits: string;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  amount: number;
}

export function extractNormalizedBudget(text: string): NormalizedBudget | null {
  const m = BUDGET_REGEX.exec(text);
  if (!m) {
    return null;
  }
  const raw = normalizeText(m[0]);
  const currencyToken = m[1] ?? m[6] ?? '';
  const numStr = (m[2] ?? m[4] ?? '').replace(/,/g, '');
  const multToken = (m[3] ?? m[5] ?? '').trim().toLowerCase();
  const parsed = Number.parseFloat(numStr);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  const multiplier = multToken === 'k' ? 1_000 : multToken === 'm' ? 1_000_000 : 1;
  const amount = Math.round(parsed * multiplier * 100) / 100;
  const digits = String(Math.round(amount));
  return digits ? { raw, digits, currency: canonicalCurrency(currencyToken), amount } : null;
}

export function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const WHOLE_PHRASE_RE_CACHE = new Map<string, RegExp>();

function containsWholePhrase(haystack: string, phrase: string): boolean {
  const key = phrase.toLowerCase();
  let re = WHOLE_PHRASE_RE_CACHE.get(key);
  if (!re) {
    const escaped = escapeRegex(key);
    re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
    if (WHOLE_PHRASE_RE_CACHE.size < 4096) {
      WHOLE_PHRASE_RE_CACHE.set(key, re);
    }
  }
  return re.test(haystack);
}

interface DetectedConcept {
  concept: string;
  label: string;
  matchedPhrase: string;
  index?: number;
  end?: number;
}

const CONCEPT_SEMANTIC_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  [
    'booking',
    /\b(?:to\s+book\b|book\s+(?:a|an|the|recurring|appointment|appointments|session|sessions|class|classes|table|slot|slots|online))\b/i,
  ],
  [
    'auth',
    /\bthird[- ]?party\s+(?:login|log[- ]?in|sign[- ]?in|auth)\b|\b(?:google|gmail|facebook|fb|apple(?:\s+id)?)\b.{0,24}\b(?:sign[- ]?in|log[- ]?in|login|signin|oauth|auth|sso)\b|\b(?:sign[- ]?in|log[- ]?in|login|signin|authenticate|continue)\b.{0,24}\b(?:google|gmail|facebook|fb|apple(?:\s+id)?)\b|\bapple\s+id\b|\bsocial\s+(?:login|log[- ]?in|sign[- ]?in)\b|\bpasswordless\b|\bmagic\s+link\b|\bsingle\s+sign[- ]?on\b/i,
  ],
  [
    'payments',
    /\bonline\s+payments?\b|\bpayment\s+(?:gateway|processing|method|methods|options?|portal)\b|\baccept(?:ing)?\s+(?:online\s+)?(?:payments?|cards?)\b|\bpay\s+(?:online|through\s+paypal|with\s+(?:paypal|card|cards|upi|stripe|razorpay|phonepe|gpay|paytm|bhim)|by\s+scanning)\b|\brecurring\s+(?:billing|charge|charges|payments?)\b|\b(?:credit|debit|visa|mastercard|rupay)\s+cards?\b|\bbank'?s?\s+(?:site|login|portal|transfer)\b|\b(?:net|internet|online)[- ]?banking\b|\b(?:bank|wire)\s+transfer\b|\bdirect\s+debit\b|\bqr\s+(?:code|payment|scan)\b|\b(?:save|store)\s+(?:their\s+|customers'?\s+)?card\b|\bcard\s+(?:on\s+file|details)\b|\bcharge\s+(?:their|customers'?)\s+cards?\b|\bbill\s+(?:their|customers'?)\s+cards?\b/i,
  ],
  [
    'notifications',
    /\b(?:outbound|email|sms|push|whatsapp|browser|desktop|app|mobile)\s+(?:alerts?|notifications?|messages?|updates?|pings?)\b|\b(?:mail|email)\s+(?:people|customers|users|buyers|clients)\b|\b(?:notify|alert|ping|message)\s+(?:people|customers|users|buyers|clients|them)\s+(?:by|via|on|over)\s+(?:email|mail|sms|text|whatsapp|phone)\b|\b(?:text|sms)\s+(?:customers|users|people|clients)\b|\bsend\s+(?:updates?|alerts?|notifications?|a\s+short\s+message|a\s+text)\s+(?:on|to|via|by)\s+(?:whatsapp|sms|their\s+mobile|mobile|phone|email)\b|\bbuzz\s+(?:users|phones)\b|\btap\s+people\s+on\s+the\s+shoulder\b|\bgreen\s+chat\s+app\b|\binbox\b/i,
  ],
  [
    'analytics',
    /\b(?:visitor|user|traffic)\s+(?:tracking|stats?|metrics?|counter|dashboard)\b|\btrack(?:ing)?\s+(?:visitors?|users?|clicks?|sessions?|scrolls?|pageviews?)\b|\b(?:heat|click|scroll|attention)\s*maps?\b|\bhot\s+and\s+cold\s+(?:zones|spots|areas)\b|\bwhere\s+(?:people|users|visitors)\s+(?:click|tap|scroll)\b|\bsession\s+(?:repl(?:ay|y)|recordings?)\b|\brecordings?\s+of\s+(?:each|every|user|visitor)\s+(?:visit|session)\b|\bplay(?:ing)?\s*back\s+(?:what\s+)?(?:each|every|a)?\s*visitors?\s+(?:did|visits?|sessions?)\b|\bwatch\s+(?:visitor|user|screen)?\s*recordings?\b|\bscreen\s+(?:recording|capture)\b|\b(?:tracking|meta|facebook|retargeting|conversion)\s+(?:pixel|tag|beacon)\b|\bweb\s+beacon\b|\b(?:invisible\s+)?1x1\b|\bsee\s+(?:traffic|who\s+opened)\b|\bga4\b|\bwire\s+in\s+ga\b|\bfollow\s+visitors?\b/i,
  ],
  [
    'advertising',
    /\badvertising\b|\badvertisers?\b|\b(?:banner|display|sidebar|header|footer|pre[- ]?roll|skippable|bumper)\s+ads?\b|\bad\s+(?:banners?|slots?|spaces?|units?|strips?|network)\b|\bvideo\s+(?:pre[- ]?roll\s+)?ads?\b|\bpre[- ]?roll\b|\bsponsor\s+(?:clip|spot)\b|\bshort\s+commercial\b|\bsponsored\s+(?:listings?|results?|posts?|spots?)\b|\bpaid\s+(?:placement|listings?|spots?)\b|\b(?:vendors?|businesses?)\s+pay\s+to\s+(?:appear|rank)\b|\bbump\s+up\s+whoever\s+pays\b|\b(?:sell|rent)\s+(?:a\s+strip|ad\s+space|slots?|box)\b|\bgoogle\s+adsense\b/i,
  ],
  [
    'reviews',
    /\b(?:customer|user|client|written)\s+(?:reviews?|ratings?|testimonials?)\b|\bstar\s+ratings?\b|\bfive[- ]?star\b|\b5[- ]?star\b|\bout\s+of\s+(?:5|five)\b|\bscore\s+us\b|\brate\s+us\b|\bthumbs\s+up\b|\brow\s+of\s+little\s+stars\b|\bvideo\s+(?:testimonials?|reviews?)\b|\bon\s+camera\s+(?:praising|speaking)\b|\bclips?\s+of\s+happy\s+(?:customers?|clients?)\b|\bwrite\s+what\s+they\s+thought\b|\blines\s+of\s+feedback\b|\bleave\s+(?:a\s+)?(?:written\s+)?(?:review|feedback)\b/i,
  ],
  [
    'blog',
    /\beditorial\s+(?:content|columns?|posts?|articles?)\b|\b(?:weekly|publish|post|regular)\s+(?:articles?|essays?)\b|\blong[- ]?form(?:\s+musings)?\b|\bnews\s+(?:posts?|section|updates?|feed|column|bulletin)\b|\bwhat's\s+(?:new|happening)\b|\bannouncing\s+(?:our\s+)?latest\s+updates?\b|\bknowledge\s+base\b|\bself[- ]?help\s+(?:library|articles?|docs?|guides?|hub|portal)\b|\bsearchable\s+(?:help|guides?|docs?|articles?)\b|\bhelp\s+(?:articles?|docs?|library)\b/i,
  ],
  [
    'social_links',
    /\bsocial\s+(?:integrations?|sharing|media\s+(?:links?|icons?|buttons?)|links?|icons?|feed)\b|\b(?:share|repost|forward)\s+(?:buttons?|icons?|a\s+page|an?\s+(?:article|post))\b|\bfriends'?\s+feeds?\b|\bin\s+one\s+tap\b|\binstagram\s+(?:feed|posts?|handles?|links?)\b|\bfacebook\s+(?:feed|handles?|links?|profiles?)\b|\bhandles?\s+in\s+(?:the\s+)?footer\b|\bmirror\s+(?:our\s+)?timeline\b|\bprofiles?\s+(?:in\s+the\s+footer|from\s+the\s+bottom)\b/i,
  ],
  [
    'chat',
    /\bchat\s+(?:features?|bubble|widget|room|lounge|channel)\b|\blive\s+(?:support\s+)?chat\b|\bcommunity\s+chat(?:\s+room)?\b|\b(?:ai\s+)?chatbot\b|\btype\s+to\s+(?:our\s+)?staff\b|\bsomeone\s+from\s+the\s+desk\b|\breply\s+instantly\b|\btalk\s+to\s+(?:an?\s+)?agent\b|\bhangout\s+where\s+customers\b|\bswap\s+messages\b|\bbot\s+answer\s+questions\b|\brobot\s+receptionist\b/i,
  ],
  [
    'ai_features',
    /\bai\s+(?:features?|recommendations?|chatbot|assistant|generated|written|powered)\b|\bai[- ]?(?:written|generated|drafted)\b|\b(?:generated|written|drafted)\s+by\s+(?:ai|a\s+model)\b|\bmodel\s+draft\b|\bproduct\s+blurbs?\b|\bsmart\s+recommendations?\b|\bpersonalized\s+picks?\b|\bvoice\s+(?:assistant\s+)?(?:search|input|command)\b|\b(?:search|ask)\s+(?:by\s+)?(?:speaking|out\s+loud)\b|\badd\s+a\s+mic\b|\bmicrophone\s+(?:search|button)\b|\bguess\s+what\s+each\s+person\s+would\s+like\b|\bsuggest\s+items\s+to\s+each\s+visitor\b|\bbot\s+answer\s+questions\b|\brobot\s+receptionist\b/i,
  ],
];

const CONCEPT_BY_NAME = new Map(
  SUPPORTED_LINT_CONCEPT_GROUPS.map((g) => [g.concept, g]),
);

function registerLexiconConceptHits(
  scanner: typeof FEATURE_LEXICON_SCANNER | typeof GOAL_LEXICON_SCANNER,
  kind: 'feature' | 'goal',
  text: string,
  normalized: string,
  found: Map<string, DetectedConcept>,
): void {
  for (const m of scanner.scan(text)) {
    const win = extractTokenWindow(text, m.index, m.end);
    if (shouldSkipLexiconMatch(kind, m.meta.key, win)) {
      continue;
    }
    if (m.meta.key === 'auth' && win.prevWord === 'bank') {
      continue;
    }
    if (m.meta.key === 'api_integrations' && win.prevWord === 'social') {
      continue;
    }
    if (
      m.meta.key === 'subscription_billing' &&
      /\b(?:membership|pricing)\b/i.test(m.matched) &&
      !/\b(?:pay(?:ment|ing|s)?|bill(?:ing)?|charge|checkout|credit|card|stripe|paypal|recurring)\b/i.test(
        normalized,
      )
    ) {
      continue;
    }
    if (
      m.meta.key === 'auth' &&
      /^sign[- ]?up$/i.test(m.matched.trim()) &&
      !/\b(?:user|member|customer|owner|account)\s+sign[- ]?up\b|\bsign[- ]?up\s+(?:for\s+(?:an?\s+)?account|login|portal)\b/i.test(
        normalized,
      )
    ) {
      continue;
    }
    if (
      m.meta.key === 'logo' &&
      /\blogo\s+(?:colou?rs?|palette|size|placement|spacing|font)\b/i.test(
        normalized,
      )
    ) {
      continue;
    }
    const group = KEY_TO_CONCEPT.get(m.meta.key.toLowerCase());
    if (group && !found.has(group.concept)) {
      found.set(group.concept, {
        concept: group.concept,
        label: group.label,
        matchedPhrase: m.matched,
        index: m.index,
        end: m.end,
      });
    }
  }
}

export function detectConceptsInText(rawText: string): DetectedConcept[] {
  const found = new Map<string, DetectedConcept>();
  const text = normalizeTypoText(rawText);
  const normalized = normalizeText(text);
  if (!normalized) {
    return [];
  }

  // 1. Scan via curated lexicon scanners (skipping negated/non-software/bank-login matches)
  registerLexiconConceptHits(FEATURE_LEXICON_SCANNER, 'feature', text, normalized, found);
  registerLexiconConceptHits(GOAL_LEXICON_SCANNER, 'goal', text, normalized, found);

  // 2. Scan concept-group semantic regexes and extra phrases
  for (const [conceptName, pattern] of CONCEPT_SEMANTIC_PATTERNS) {
    if (!found.has(conceptName)) {
      const m = pattern.exec(text);
      const group = CONCEPT_BY_NAME.get(conceptName);
      if (m && group) {
        found.set(conceptName, {
          concept: group.concept,
          label: group.label,
          matchedPhrase: m[0],
          index: m.index,
          end: m.index + m[0].length,
        });
      }
    }
  }

  for (const group of SUPPORTED_LINT_CONCEPT_GROUPS) {
    if (found.has(group.concept)) {
      continue;
    }
    const signupMatch = /\b(?:user|member|customer|owner|account)\s+sign[- ]?up\b|\bsign[- ]?up\s+(?:for\s+(?:an?\s+)?account|login|portal)\b/i.exec(
      text,
    );
    if (group.concept === 'auth' && signupMatch) {
      found.set(group.concept, {
        concept: group.concept,
        label: group.label,
        matchedPhrase: 'account sign-up',
        index: signupMatch.index,
        end: signupMatch.index + signupMatch[0].length,
      });
      continue;
    }
    for (const phrase of group.extraPhrases) {
      if (
        group.concept === 'auth' &&
        (phrase === 'login' || phrase === 'log in') &&
        /\bbank\s+log\s*in\b/i.test(normalized) &&
        !/\b(?:user|member|google|facebook|apple|account|social)\b/i.test(normalized)
      ) {
        continue;
      }
      if (
        group.concept === 'integrations' &&
        phrase === 'integrations' &&
        /\bsocial\s+integrations?\b/i.test(normalized) &&
        !/\b(?:api|third[- ]?party|crm|webhook|zapier|outside\s+tools)\b/i.test(normalized)
      ) {
        continue;
      }
      if (containsWholePhrase(normalized, phrase)) {
        const hitIdx = text.toLowerCase().indexOf(phrase.toLowerCase());
        found.set(group.concept, {
          concept: group.concept,
          label: group.label,
          matchedPhrase: phrase,
          index: hitIdx >= 0 ? hitIdx : 0,
          end: (hitIdx >= 0 ? hitIdx : 0) + phrase.length,
        });
        break;
      }
    }
  }

  if (
    found.has('booking') &&
    /\b(?:phone[- ]only|by\s+phone|via\s+phone|call[- ]only|offline|manual|front\s+desk\s+schedules?)\s+(?:scheduling|booking|appointments?)|\b(?:scheduling|booking)\s+(?:by|via)\s+phone\b/i.test(
      text,
    ) &&
    !/\bonline\s+(?:booking|scheduling|appointments?)\b/i.test(text)
  ) {
    found.delete('booking');
  }

  return Array.from(found.values());
}

export function messageLabelFor(analysis: BriefAnalysis, messageId: string): string {
  return (
    analysis.messages.find((m) => m.id === messageId)?.label ??
    (messageId === 'original' ? 'Original Request' : messageId)
  );
}

const SPECIFIC_SUBCHANNELS_BY_CONCEPT: Readonly<Record<string, readonly (readonly [string, RegExp])[]>> = {
  auth: [
    [
      'google',
      /\bgoogle\s+(?:sign[- ]?in|log[- ]?in|oauth|account|auth)\b|\bgmail\s+account\b|\bcontinue\s+with\s+google\b|\b(?:log|sign)(?:ging)?\s+in\s+(?:with|via|using)\s+(?:a\s+|their\s+)?(?:google|gmail)\b/i,
    ],
    [
      'facebook',
      /\bfacebook\s+(?:sign[- ]?in|log[- ]?in|oauth|account|auth)\b|\bcontinue\s+with\s+facebook\b|\b(?:log|sign)(?:ging)?\s+in\s+(?:with|via|using)\s+(?:their\s+)?facebook\b/i,
    ],
    [
      'apple',
      /\bapple\s+(?:sign[- ]?in|log[- ]?in|oauth|account|auth)\b|\bapple\s+id\b|\bcontinue\s+with\s+apple\b|\b(?:log|sign)(?:ging)?\s+in\s+(?:with|via|using)\s+(?:their\s+)?apple\b/i,
    ],
    ['email_password', /\bemail\s*\/\s*password\b|\bpassword\s+login\b/i],
  ],
  payments: [
    ['paypal', /\bpaypal\b/i],
    ['stripe', /\bstripe\b/i],
    ['razorpay', /\brazorpay\b/i],
    ['upi', /\bupi\b|\bphonepe\b|\bgpay\b|\bgoogle\s+pay\b|\bpaytm\b|\bbhim\b|\bscan(?:ning)?\s+(?:with|to\s+pay|code)\b|\bqr\s+(?:code|payment|scan)\b/i],
    ['cod', /\b(?:cash\s+on\s+delivery|cod)\b/i],
    ['net_banking', /\bnet[- ]?banking\b|\bbank\s+(?:login|transfer|portal|account)\b|\bbank'?s?\s+site\b/i],
    ['card', /\b(?:credit|debit|visa|mastercard)\s+card\b|\bcard\s+(?:payments?|billing|on\s+file|details)\b|\bcharge\s+(?:their|customers'?)\s+cards?\b|\bbill\s+(?:their|customers'?)\s+cards?\b/i],
  ],
  notifications: [
    ['email_alerts', /\bemail\s+(?:alerts?|notifications?|updates?)\b|\binbox\b|\bmail\s+(?:people|customers|users)\b|\bautomated\s+emails?\b/i],
    ['sms_alerts', /\bsms\b|\bkeypad\s+phones?\b|\bshort\s+message\b|\btext\s+(?:customers|users|alerts?|messages?|notifications?)\b|\bautomated\s+texts?\b/i],
    ['whatsapp_alerts', /\bwhatsapp\b|\bgreen\s+chat\s+app\b/i],
    ['push_alerts', /\bpush\s+(?:alerts?|notifications?|messages?)\b|\bbuzz\s+(?:users|phones)\b|\btap\s+people\s+on\s+the\s+shoulder\b|\bphone\s+notifications?\b|\bapp\s+notifications?\b|\bbrowser\s+notifications?\b/i],
  ],
  chat: [
    [
      'support_chat',
      /\bai\s+chatbot\b|\bchatbot\b|\bbot\s+answer\s+questions\b|\brobot\s+receptionist\b|\blive\s+(?:support\s+)?chat\b|\bchat\s+bubble\b|\btype\s+to\s+(?:our\s+)?staff\b|\bin\s+real\s+time\b|\breply\s+instantly\b|\bsomeone\s+from\s+the\s+desk\b|\btalk\s+to\s+(?:an\s+)?agent\b|\bsupport\s+widget\b/i,
    ],
    [
      'community_chat',
      /\bcommunity\s+chat(?:\s+room)?\b|\broom\s+to\s+talk\b|\btalk\s+to\s+each\s+other\b|\bhangout\s+where\s+customers\b|\bswap\s+messages\b|\bmember\s+chat\b|\bgroup\s+chat\b|\bdiscussion\s+room\b/i,
    ],
    ['whatsapp', /\bwhatsapp\b|\bgreen\s+chat\s+app\b/i],
  ],
  reviews: [
    ['video_testimonials', /\bvideo\s+testimonials?\b|\bon\s+camera\s+(?:praising|speaking)\b|\bclips?\s+of\s+happy\s+customers?\b/i],
    ['written_reviews', /\bwritten\s+(?:customer\s+)?reviews?\b|\bwrite\s+what\s+they\s+thought\b|\bfew\s+lines\s+of\s+feedback\b|\bleave\s+(?:a\s+)?(?:written\s+)?review\b/i],
    ['star_ratings', /\bstar\s+ratings?\b|\bout\s+of\s+(?:5|five)\b|\bscore\s+us\b|\brow\s+of\s+(?:little\s+)?stars\b|\b5[- ]?star\b|\bfive[- ]?star\b/i],
  ],
  social_links: [
    ['social_sharing', /\bsocial\s+sharing(?:\s+buttons?)?\b|\bshare\s+buttons?\b|\brepost\s+(?:a\s+)?(?:page|post|article)\b|\bforward\s+(?:an?\s+)?(?:article|post)\b|\bfriends'?\s+feeds?\b/i],
    ['social_links', /\bsocial\s+(?:media\s+)?(?:links?|icons?|profiles?)\b|\bwhere\s+we\s+hang\s+out\s+online\b|\bhandles?\s+in\s+the\s+footer\b|\bprofiles?\s+(?:in\s+the\s+footer|from\s+the\s+bottom)\b/i],
    ['social_feed', /\bsocial\s+feed\b|\bmirror\s+our\s+timeline\b|\blatest\s+instagram\s+posts?\b|\b(?:instagram|facebook)\s+feed\b/i],
  ],
  analytics: [
    ['tracking_pixel', /\btracking\s+pixel\b|\bfollow\s+visitors?\b|\bbreadcrumbs\b|\b(?:invisible\s+)?1x1\b|\bsee\s+who\s+opened\b|\bsnippet\s+our\s+ad\s+agency\b|\bretargeting\s+pixel\b|\bmeta\s+pixel\b/i],
    ['heatmap', /\bheat\s*maps?\b|\bhot\s+and\s+cold\s+zones\b|\bclick\s+maps?\b|\bwhere\s+(?:people|users|visitors)\s+click(?:\s+most)?\b/i],
    ['session_replay', /\bsession\s+repl(?:ay|y)\b|\brecordings?\s+of\s+(?:each|every|user|visitor)\s+visit\b|\bplay(?:ing)?\s+back\s+what\s+(?:a\s+)?visitors?\s+did\b|\bwatch\s+(?:visitor\s+)?recordings?\b|\bscreen\s+recording\b/i],
    ['google_analytics', /\bgoogle\s+analytics\b|\bgoogle(?:'s)?\s+visitor\s+stats?\b|\bvisitor\s+stats?\b|\bga4\b|\bwire\s+in\s+ga\b|\bsee\s+traffic\b/i],
  ],
  advertising: [
    ['banner_ads', /\bbanner\s+ads?\b|\bad\s+banners?\b|\bdisplay\s+ads?\b|\bstrip\s+at\s+the\s+top\b|\bsidebar\s+to\s+advertisers\b|\bbox\s+on\s+the\s+sidebar\b/i],
    ['pre_roll', /\bpre[- ]?roll\b|\bsponsor\s+clip\b|\bshort\s+commercial\b|\bahead\s+of\s+each\s+(?:recording|video)\b|\bad\s+before\s+(?:each|every)\b/i],
    ['sponsored', /\bsponsored\b|\bvendors\s+pay\b|\bbump\s+up\s+whoever\s+pays\b|\bpays\s+us\s+a\s+fee\b|\bpaid\s+(?:placement|listings?)\b/i],
  ],
  ai_features: [
    ['ai_recommendations', /\bai\s+recommendations?\b|\bguess\s+what\s+each\s+person\s+would\s+like\b|\bsuggest\s+items\s+to\s+each\s+visitor\b|\bsmart\s+recommendations?\b/i],
    ['ai_descriptions', /\bai[- ]written(?:\s+descriptions?)?\b|\bai[- ]generated\b|\bdescriptions?\s+generated\s+by\s+ai\b|\bmodel\s+draft\b|\bproduct\s+blurbs?\b/i],
    ['voice_search', /\bvoice\s+(?:assistant\s+)?search\b|\bsearch\s+by\s+speaking\b|\bask\s+out\s+loud\b|\badd\s+a\s+mic\b|\bmicrophone\s+search\b/i],
    ['ai_chatbot', /\bai\s+chatbot\b|\bchatbot\b|\bbot\s+answer\s+questions\b|\brobot\s+receptionist\b|\bvirtual\s+assistant\b/i],
  ],
  blog: [
    ['blog', /\bblog(?:ging|s)?\b|\bweekly\s+articles?\b|\blong-?form(?:\s+musings)?\b/i],
    ['news_posts', /\bnews\s+(?:posts?|section|updates?|feed|column)\b|\bwhat's\s+happening\b|\bannouncing\s+(?:our\s+)?latest\s+updates?\b/i],
    ['knowledge_base', /\bknowledge\s+base\b|\bself-?help\s+(?:library|articles?|portal|docs?)\b|\bsearchable\s+help\s+articles?\b|\bhelp\s+articles?\b/i],
  ],
  faq_help: [
    ['faq_section', /\bfaq\b|\bfrequently\s+asked\s+questions\b|\bcommon\s+questions\b/i],
    ['knowledge_base', /\bknowledge\s+base\b|\bself-?help\s+(?:library|articles?)\b|\bsearchable\s+help\s+articles?\b|\bhelp\s+cent(?:er|re)\b/i],
  ],
  search: [
    ['voice_search', /\bvoice\s+(?:assistant\s+)?search\b|\bsearch\s+by\s+speaking\b|\bask\s+out\s+loud\b|\badd\s+a\s+mic\b/i],
    ['site_search', /\bsite\s+search(?:\s+box)?\b|\bsearch\s+bar\b|\bsearch\s+box\b|\bfilter(?:ing)?\b|\bfacet\b/i],
  ],
};

function stripConditionalSuffix(text: string): string {
  return text.replace(/\s*\buntil\s+[^.!?\n,;]+/gi, '').trim();
}

function detectConditionKind(conditionText: string): string | null {
  const norm = normalizeTypoText(conditionText).toLowerCase();
  if (/\bpilot\b/.test(norm)) return 'pilot';
  if (/\bphase\s*(?:two|2)\b/.test(norm)) return 'phase_two';
  if (/\bowner\b.+\bsign|\bgreen\s+light\b/.test(norm)) return 'owner_signoff';
  if (/\bpayment\s+gateway\b|\bgateway\b/.test(norm)) return 'payment_gateway';
  if (/\blaunch(?:ed)?\b/.test(norm)) return 'launched';
  return null;
}

const CONDITION_MET_PATTERNS: Readonly<Record<string, RegExp>> = {
  pilot: /\bpilot\b.+\b(?:wrap(?:ped)?\s+up|end(?:ed|s)?|finish(?:ed)?|done|over|complet(?:e|ed))\b|\b(?:wrap(?:ped)?\s+up|end(?:ed)?)\b.+\bpilot\b/i,
  phase_two: /\bphase\s*(?:two|2)\b.+\b(?:beg(?:an|un|ins)|start(?:ed)?|kick(?:ed)?\s+off|here|live|open(?:ed)?|underway)\b|\b(?:entering|started|in)\s+phase\s*(?:two|2)\b/i,
  owner_signoff: /\bowner\b.+\b(?:sign(?:ed)?\s+off|approv(?:ed|al)|gave\s+(?:the\s+)?green\s+light|okay(?:ed)?)\b|\bapproved\s+by\s+(?:the\s+)?owner\b/i,
  payment_gateway: /\b(?:payment\s+)?gateway\b.+\b(?:approv(?:ed|al)|came\s+through|live|verified|ready|sorted|working)\b/i,
  launched: /\b(?:we(?:'ve|\s+have)?\s+launch(?:ed)?|site\s+(?:is\s+)?live|went\s+live|launch\s+(?:is\s+done|happened|went\s+through))\b/i,
};

const CONDITION_NOT_MET_NEGATION =
  /\b(?:not\s+yet|hasn't|haven't|didn't|still\s+(?:waiting|pending)|delayed|on\s+hold|holding\s+off|paused)\b/i;

const REIMPOSE_RULE_RE =
  /\b(?:never\s+mind|actually\s+(?:still\s+skip|keep\s+skipping|no|leave\s+out)|put\s+(?:that|the)\s+(?:old\s+)?(?:rule|restriction)\s+back|(?:rule|restriction)\s+is\s+back|back\s+on\s+hold|re-?impose|wait,?\s+(?:still\s+)?(?:skip|no|hold\s+off))\b/i;

function getEnclosingClauseForItem(item: BriefItem, analysis: BriefAnalysis): string {
  const msgIdx = analysis.messages.findIndex((m) => m.id === item.sourceMessageId);
  if (msgIdx < 0) {
    return `${item.text} ${item.quote ?? ''}`;
  }
  const text = analysis.messages[msgIdx].text;
  if (item.span && item.span.sourceMessageId === item.sourceMessageId) {
    let start = item.span.start;
    let end = item.span.end;
    while (start > 0 && !/[.!?\n,;]/.test(text[start - 1])) start -= 1;
    while (end < text.length && !/[.!?\n,;]/.test(text[end])) end += 1;
    return text.slice(start, end).trim();
  }
  return `${item.text} ${item.quote ?? ''}`;
}

function isConditionalExclusionExpired(
  clauseText: string,
  sourceMessageId: string,
  conceptOrPhrase: string,
  analysis: BriefAnalysis,
): boolean {
  const normClause = normalizeTypoText(clauseText);
  const untilMatch = /\buntil\s+([^.!?\n,;]+)/i.exec(normClause);
  if (!untilMatch) {
    return false;
  }
  const condKind = detectConditionKind(untilMatch[1]);
  if (!condKind) {
    return false;
  }
  const condPattern = CONDITION_MET_PATTERNS[condKind];
  if (!condPattern) {
    return false;
  }

  const startIdx = analysis.messages.findIndex((m) => m.id === sourceMessageId);
  if (startIdx < 0) {
    return false;
  }

  let expired = false;
  const featureConcepts = detectConceptsInText(conceptOrPhrase).map((c) => c.concept);
  for (let i = startIdx + 1; i < analysis.messages.length; i += 1) {
    const msgNorm = normalizeTypoText(analysis.messages[i].text);
    if (
      !isDeferredOrNonRequestTurn(msgNorm) &&
      !/^\s*(?:once|if|when|until)\b/i.test(msgNorm) &&
      condPattern.test(msgNorm) &&
      !CONDITION_NOT_MET_NEGATION.test(msgNorm)
    ) {
      expired = true;
      continue;
    }
    if (expired && REIMPOSE_RULE_RE.test(msgNorm)) {
      const msgConcepts = detectConceptsInText(msgNorm).map((c) => c.concept);
      if (
        msgConcepts.length === 0 ||
        featureConcepts.some((fc) => msgConcepts.includes(fc)) ||
        detectConditionKind(msgNorm) === condKind
      ) {
        expired = false;
      }
    }
  }
  return expired;
}

const SELF_CORRECTION_RE =
  /(?:actually\s*,?\s*no\s*,?\s*scratch\s+that|no\s*,?\s*scratch\s+that|scratch\s+that)[,:\s]+([\s\S]+)$/i;

function isDeferredOrNonRequestTurn(repairedText: string): boolean {
  const lower = normalizeText(repairedText);
  if (/\bnot\s+today\s*[.!]?\s*$/i.test(lower)) {
    return true;
  }
  if (/^(?:once|one\s+(?:the\s+|phase\s+|we\s+))[^,]+,\s+we\s+(?:might|may|could)\b/i.test(lower) && !/\badd\s+now\b/i.test(lower)) {
    return true;
  }
  if (
    /\b(?:i\s+)?(?:still\s+)?(?:don't|do\s+not|didn't)\s+(?:agree|want\s+(?:that|it)|need\s+(?:that|it)|like\s+(?:that|it))\b/i.test(
      lower,
    ) ||
    /\bleave\s+the\s+rule\s+as\s+it\s+is\b/i.test(lower) ||
    /\bkeep\s+(?:my|the)\s+(?:original\s+)?rule\b/i.test(lower)
  ) {
    return true;
  }
  return false;
}

const LOCAL_NEGATION_CLAUSE_RE =
  /^(?:rule\s+still\s*:\s*|keep\s+excluded\s*:\s*)?(?:no|none|not|without|never|skip|exclude|omit|drop|avoid|disable[sd]?|do\s+not|don't|dont|won't|will\s+not|no\s+longer)\b/i;

const NON_EXCLUSION_NEGATED_IDIOM_RE = /^(?:no\s+(?:problem|worries|rush)|not\s+sure)\b/i;

const OFFLINE_MANUAL_CHANNEL_RE =
  /\b(?:phone[- ]only|only\s+(?:by|via|on|over)\s+phone|(?:booking|scheduling|appointments?|chat|support|orders?)\s+(?:handled|managed|done|taken|answered|supported|only)?\s*(?:only\s+)?(?:by|via|over)\s+(?:phone|telephone|email|e-mail|in\s+person)|(?:handled|done|managed|scheduled|booked|taken|answered|supported|contacted)\s+(?:only\s+)?(?:by|via|over)\s+(?:phone|telephone|email|e-mail|in\s+person|walk[- ]?in)|(?:by|via|over)\s+(?:phone|email)\s+only|email[- ]only|only\s+(?:by|via)\s+email|offline[- ]only|offline\s+(?:[a-z]+\s+){0,2}(?:billing|invoic(?:e|es|ing)|payments?)|manual(?:ly)?\s+only|front\s+desk\s+(?:schedules|books|handles)\s+by\s+phone|no\s+online\s+(?:booking|scheduling|appointments?|chat|support|payments?))\b/i;

const POSITIVE_DIGITAL_FEATURE_RE =
  /\b(?:online\s+(?:booking|scheduling|appointments?|checkout|ordering)|live\s+chat\s+(?:widget|tool|plugin)|chat\s*bot|automated\s+(?:booking|scheduling|chat)|self[- ]service\s+(?:booking|portal|scheduling))\b/i;

const OFFLINE_ALTERNATIVE_CONCEPTS = new Set([
  'booking',
  'chat',
  'contact_form',
  'ecommerce',
  'payments',
]);

/**
 * Splits a comma-separated segment when an exclusion or offline-fallback
 * boundary sits at a comma (e.g. "no booking, phone only" or "a, phone-only note"),
 * while keeping shared negated lists ("no blog, chat, or forum") intact.
 */
function splitCommaExclusionBoundaries(segment: string): string[] {
  const parts = segment
    .split(
      /,\s+(?=(?:no|none|not|without|never|skip|exclude|omit|drop|avoid|don't|do\s+not|dont|phone[- ]only|email[- ]only|offline[- ]only)\b|(?:[a-z]+\s+){0,2}(?:handled|managed|done|scheduled|booked)\s+(?:only\s+)?(?:by|via|over)\s+(?:phone|email)\b)/i,
    )
    .flatMap((part) => {
      const idx = part.indexOf(', ');
      if (idx <= 0) {
        return [part];
      }
      const left = part.slice(0, idx).trim();
      const right = part.slice(idx + 2).trim();
      if (
        isLocallyNegatedClause(left) &&
        (OFFLINE_MANUAL_CHANNEL_RE.test(normalizeTypoText(right)) ||
          isLocallyNegatedClause(right) ||
          /^(?:add|include|enable|allow|build|have|show|display|create|keep|make|set|use|just|only|do|provide|need|want|support)\b/i.test(
            right,
          ))
      ) {
        return [left, ...splitCommaExclusionBoundaries(right)];
      }
      return [part];
    });
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Returns true if a single edit clause expresses an exclusion rather than adding scope. */
function isLocallyNegatedClause(clause: string): boolean {
  const norm = normalizeTypoText(clause);
  if (!norm || NON_EXCLUSION_NEGATED_IDIOM_RE.test(norm)) {
    return false;
  }
  if (LOCAL_NEGATION_CLAUSE_RE.test(norm)) {
    return true;
  }
  const concepts = detectConceptsInText(norm);
  if (concepts.length > 0) {
    return concepts.every(
      (c) => classifyPolarity(norm, c.index ?? norm.length).scopeTag === 'Excluded',
    );
  }
  return classifyPolarity(norm, norm.length).scopeTag === 'Excluded';
}

/**
 * Returns true when an edit clause only describes an offline/manual fallback
 * (e.g. "phone only", "booking handled by phone", "email only") that supports
 * a companion exclusion or client-excluded online concept.
 */
function isOfflineFallbackClause(
  clause: string,
  analysis: BriefAnalysis,
  hasPeerNegation: boolean,
): boolean {
  const norm = normalizeTypoText(clause);
  if (!norm || !OFFLINE_MANUAL_CHANNEL_RE.test(norm)) {
    return false;
  }
  if (!isLocallyNegatedClause(norm) && POSITIVE_DIGITAL_FEATURE_RE.test(norm)) {
    return false;
  }
  if (hasPeerNegation || clientExcludedAnyConcept(analysis, OFFLINE_ALTERNATIVE_CONCEPTS)) {
    return true;
  }
  return false;
}

function clientExcludedAnyConcept(
  analysis: BriefAnalysis,
  targetConcepts: ReadonlySet<string>,
): boolean {
  for (const ex of getClientExcludedItems(analysis)) {
    const exText = stripConditionalSuffix(getEnclosingClauseForItem(ex, analysis));
    if (detectConceptsInText(exText).some((c) => targetConcepts.has(c.concept))) {
      return true;
    }
    if (ex.key) {
      const byKey = KEY_TO_CONCEPT.get(ex.key.toLowerCase());
      if (byKey && targetConcepts.has(byKey.concept)) {
        return true;
      }
    }
  }
  for (const neg of getClientNegatedClauses(analysis)) {
    const negText = stripConditionalSuffix(neg.quote);
    if (detectConceptsInText(negText).some((c) => targetConcepts.has(c.concept))) {
      return true;
    }
  }
  return false;
}

interface ExtractedEditClauses {
  clauses: string[];
  allClauses: string[];
  isSelfCorrection: boolean;
  hasNegatedClause: boolean;
  allExclusionSupporting: boolean;
}

function extractPositiveEditClauses(
  repairedText: string,
  analysis?: BriefAnalysis,
): ExtractedEditClauses {
  const selfCorrectionMatch = SELF_CORRECTION_RE.exec(repairedText);
  const working = selfCorrectionMatch
    ? selfCorrectionMatch[1].replace(/,?\s*\binstead\b[.?!]*$/i, '').trim()
    : repairedText;

  const cleaned = working
    .replace(
      /^(?:quick\s+list\s+for\s+today|two\s+things|three\s+things|can\s+you\s+do\s+these)[:,\s]+/i,
      '',
    )
    .replace(/,?\s+\b(?:thanks|thank\s+you|please)\b[.?!]*$/i, '')
    .replace(/\?+$/, '')
    .trim();

  const rawClauses = splitScopeClauses(cleaned)
    .flatMap(splitCommaExclusionBoundaries)
    .map((c) =>
      c
        .replace(/^(?:and\s+)?while\s+we(?:'re|\s+are)\s+at\s+it,?\s+/i, '')
        .replace(/^(?:oh\s+and|and\s+also|and\s+then|then|and|also)\s+/i, '')
        .trim(),
    )
    .filter(Boolean);

  const hasNegatedClause = rawClauses.some((c) => isLocallyNegatedClause(c));
  const isDeferredOrNegated = (clause: string): boolean => {
    if (/\bnot\s+today\b/i.test(clause)) {
      return true;
    }
    if (isLocallyNegatedClause(clause)) {
      return true;
    }
    if (analysis && isOfflineFallbackClause(clause, analysis, hasNegatedClause)) {
      return true;
    }
    return false;
  };

  const positiveClauses = rawClauses.filter((clause) => !isDeferredOrNegated(clause));
  const allExclusionSupporting =
    rawClauses.length > 0 &&
    positiveClauses.length === 0 &&
    rawClauses.some((c) => isDeferredOrNegated(c));

  return {
    clauses: positiveClauses,
    allClauses: rawClauses,
    isSelfCorrection: Boolean(selfCorrectionMatch),
    hasNegatedClause,
    allExclusionSupporting,
  };
}

export function isDisjointSpecificSubchannel(
  concept: string,
  exclusionText: string,
  editText: string,
): boolean {
  const subs = SPECIFIC_SUBCHANNELS_BY_CONCEPT[concept];
  if (!subs) {
    return false;
  }
  const normEx = normalizeTypoText(exclusionText);
  const normEd = normalizeTypoText(editText);
  const exMatched = subs.filter(([, re]) => re.test(normEx)).map(([id]) => id);
  const editMatched = subs.filter(([, re]) => re.test(normEd)).map(([id]) => id);
  if (exMatched.length === 0 || editMatched.length === 0) {
    return false;
  }
  return !editMatched.some((id) => exMatched.includes(id));
}

function isBatchSkipMessage(rawText: string, messageId: string): boolean {
  if (messageId === 'original') {
    return false;
  }
  const norm = normalizeTypoText(rawText);
  const { clauses } = extractPositiveEditClauses(norm);
  const hasPositiveClause = clauses.some(
    (c) => !/^(?:don't|do\s+not|dont|never|skip|without|exclude|no)\b/i.test(c),
  );
  if (!hasPositiveClause) {
    return false;
  }
  return (
    /^(?:quick\s+list\s+for\s+today|two\s+things|three\s+things|can\s+you\s+do\s+these)\s*:/i.test(
      norm,
    ) ||
    (/(?:,\s*then\s+|and\s+then\s+|,\s*oh\s+and\s+|\s+plus\s+|;)/i.test(norm) &&
      /\b(?:don't|do\s+not|dont)\s+add\b/i.test(norm))
  );
}

interface ClientCorpusCache {
  normCorpus: string;
  corpusConcepts: Set<string>;
  corpusTextConcepts?: Set<string>;
  clientKeys: Set<string>;
  negatedClauses?: Array<{ quote: string; phrase: string; messageId: string }>;
}

const ANALYSIS_LINT_CACHE = new WeakMap<BriefAnalysis, ClientCorpusCache>();

function getAnalysisLintCache(analysis: BriefAnalysis): ClientCorpusCache {
  const cached = ANALYSIS_LINT_CACHE.get(analysis);
  if (cached) {
    return cached;
  }
  const clientCorpus = analysis.messages.map((m) => m.text).join('\n');
  const normCorpus = normalizeText(clientCorpus);
  const corpusConcepts = new Set<string>();
  const clientKeys = new Set<string>();

  for (const item of analysis.items) {
    if (item.provenance !== 'builder' && item.scopeTag !== 'Excluded') {
      for (const c of detectConceptsInText(`${item.text} ${item.quote ?? ''}`)) {
        corpusConcepts.add(c.concept);
      }
      if (item.key) {
        clientKeys.add(item.key);
      }
    }
  }

  const entry: ClientCorpusCache = { normCorpus, corpusConcepts, clientKeys };
  ANALYSIS_LINT_CACHE.set(analysis, entry);
  return entry;
}

function isSupersededByAdoptedReply(
  analysis: BriefAnalysis,
  messageId: string,
  quote: string,
  phrase: string,
): boolean {
  const adopted = analysis.conflicts.filter(
    (c) => c.resolvedAction === 'adopted_reply' && c.originalMessageId === messageId,
  );
  if (adopted.length === 0) {
    return false;
  }
  const qNorm = normalizeText(quote);
  const pNorm = normalizeText(phrase);
  const clauseConcepts = detectConceptsInText(stripConditionalSuffix(quote)).map(
    (c) => c.concept,
  );
  for (const conflict of adopted) {
    const origNorm = normalizeText(conflict.originalQuote);
    if (
      (origNorm && (origNorm.includes(qNorm) || qNorm.includes(origNorm))) ||
      (pNorm.length >= 3 && origNorm.includes(pNorm))
    ) {
      return true;
    }
    const conflictConcept = KEY_TO_CONCEPT.get(conflict.key.toLowerCase())?.concept;
    if (
      conflictConcept &&
      clauseConcepts.includes(conflictConcept) &&
      !isDisjointSpecificSubchannel(conflictConcept, quote, conflict.originalQuote)
    ) {
      return true;
    }
  }
  return false;
}

export function getClientNegatedClauses(analysis: BriefAnalysis): Array<{
  quote: string;
  phrase: string;
  messageId: string;
}> {
  const cache = getAnalysisLintCache(analysis);
  if (cache.negatedClauses) {
    return cache.negatedClauses;
  }
  const results: Array<{ quote: string; phrase: string; messageId: string }> = [];
  for (const msg of analysis.messages) {
    // Strip retracted "Actually no, scratch that," self-corrections and split conjoined / compound clauses
    const normMsg = normalizeTypoText(msg.text);
    const batchMessage = isBatchSkipMessage(normMsg, msg.id);
    const sentences = normMsg
      .split(/[.!?\n]+/)
      .map((s) =>
        s.replace(
          /^[^.!?\n]*?(?:actually\s*,?\s*no\s*,?\s*scratch\s+that|no\s*,?\s*scratch\s+that|scratch\s+that)[,:\s]+/i,
          '',
        ),
      )
      .join('. ');
    const repairedMsg = sentences.replace(
      /,?\s+(?:oh\s+and|and\s+(?:also|then))\s+|,\s*then\s+|(?:\s+plus\s+)|,\s+(?:and\s+)?(?=(?:skip|never|no|not|without|avoid|hold\s+off|leave\s+out|exclude|don't|do\s+not)\b)/gi,
      '; ',
    );

    const chunks = repairedMsg.split(/[.!?\n,;:]+/);
    for (const rawChunk of chunks) {
      const chunk = rawChunk.trim();
      if (!chunk) {
        continue;
      }
      const m = NEGATED_CHUNK_REGEX.exec(chunk);
      if (!m) {
        continue;
      }
      const quote = chunk;
      // Ignore temporary "don't add X" distractors inside multi-item batch turns (not standing project rules)
      if (batchMessage && /^(?:don't|do\s+not|dont)\s+add\b/i.test(quote)) {
        continue;
      }
      const phrase = (m[1] ?? '')
        .replace(/\buntil\s+[^.!?\n,;]+$/i, '')
        .replace(/\b(?:please|for\s+now|at\s+all|yet|right\s+now|anyway|instead)\b/gi, '')
        .replace(/^(?:add|include|allow|build|have|enable)\s+/i, '')
        .replace(/^(?:a|an|the|any)\s+/i, '')
        .trim();
      if (!phrase || /^later\s+than\b/i.test(phrase) || /^(?:today|agree|want\s+(?:that|it))$/i.test(phrase)) {
        continue;
      }
      if (isSupersededByAdoptedReply(analysis, msg.id, quote, phrase)) {
        continue;
      }
      // If a strictly later client message explicitly re-includes the same concept/phrase
      // (without a kept_original lock on that conflict), latest turn wins.
      const msgIdx = analysis.messages.findIndex((m) => m.id === msg.id);
      const negFeatureText = stripConditionalSuffix(quote);
      const negConcepts = detectConceptsInText(negFeatureText);
      const laterKeptOriginalLocked = analysis.conflicts.some(
        (c) =>
          c.resolvedAction === 'kept_original' &&
          c.originalMessageId === msg.id &&
          negConcepts.some((nc) => nc.concept === KEY_TO_CONCEPT.get(c.key.toLowerCase())?.concept),
      );
      let reIncludedInLaterTurn = false;
      if (!laterKeptOriginalLocked && msgIdx >= 0) {
        for (let j = msgIdx + 1; j < analysis.messages.length; j += 1) {
          const laterText = normalizeTypoText(analysis.messages[j].text);
          if (isBatchSkipMessage(laterText, analysis.messages[j].id)) {
            continue;
          }
          for (const clause of splitScopeClauses(laterText)) {
            const cNorm = normalizeTypoText(clause);
            const hits = detectConceptsInText(cNorm);
            for (const h of hits) {
              const pol = classifyPolarity(cNorm, h.index ?? cNorm.length);
              if (
                pol.status === 'Confirmed' &&
                pol.scopeTag === 'Included' &&
                negConcepts.some(
                  (nc) =>
                    nc.concept === h.concept &&
                    !isDisjointSpecificSubchannel(nc.concept, quote, clause),
                )
              ) {
                reIncludedInLaterTurn = true;
              } else if (
                pol.scopeTag === 'Excluded' &&
                negConcepts.some((nc) => nc.concept === h.concept)
              ) {
                reIncludedInLaterTurn = false;
              }
            }
          }
        }
      }
      if (reIncludedInLaterTurn) {
        continue;
      }
      results.push({ quote, phrase, messageId: msg.id });
    }
  }
  cache.negatedClauses = results;
  return results;
}

function getClientExcludedItems(analysis: BriefAnalysis): BriefItem[] {
  return analysis.items.filter(
    (item) => item.provenance !== 'builder' && item.scopeTag === 'Excluded',
  );
}

function matchesClientCorpus(
  text: string,
  analysis: BriefAnalysis,
): boolean {
  const cache = getAnalysisLintCache(analysis);
  const { normCorpus, corpusConcepts, clientKeys } = cache;
  const normEdit = normalizeText(text);

  if (normEdit.length >= 4 && normCorpus.includes(normEdit)) {
    return true;
  }

  const stop = new Set([
    'add', 'page', 'pages', 'feature', 'features', 'with', 'and', 'for', 'the',
    'site', 'website', 'need', 'needs', 'want', 'should', 'have', 'include', 'without',
    'client', 'clients', 'supplied', 'provided', 'provide', 'will', 'confirm', 'exact',
    'date', 'launch', 'before', 'test', 'flow', 'build', 'make', 'create', 'setup',
    'yes', 'still', 'please', 'keep', 'confirming', 'included', 'our', 'stay', 'stays',
    'aiming', 'deadline', 'agreed', 'deliver', 'total', 'under', 'within', 'budget',
    'timeline', 'display', 'note', 'only',
  ]);
  const tokens = normEdit
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stop.has(t));

  // Check if all extracted concepts in the edit already exist in non-excluded client items or client text
  const editConcepts = detectConceptsInText(text);
  if (!cache.corpusTextConcepts) {
    const excludedConcepts = new Set<string>();
    for (const item of analysis.items) {
      if (item.scopeTag === 'Excluded' && item.key) {
        const mapped = KEY_TO_CONCEPT.get(item.key.toLowerCase())?.concept;
        if (mapped) {
          excludedConcepts.add(mapped);
        }
      }
    }
    cache.corpusTextConcepts = new Set(
      detectConceptsInText(normCorpus)
        .filter((c) => !excludedConcepts.has(c.concept))
        .map((c) => c.concept),
    );
  }
  const corpusTextConcepts = cache.corpusTextConcepts;
  if (
    editConcepts.length > 0 &&
    editConcepts.every((c) => corpusConcepts.has(c.concept) || corpusTextConcepts.has(c.concept))
  ) {
    return true;
  }

  const editClaims = extractClaimsFromSegment(text, {
    mode: 'reply',
    hasConfirmedExplicitDate: true,
  });
  if (editClaims.length > 0 && editClaims.every((c) => clientKeys.has(c.key))) {
    return true;
  }

  if (tokens.length === 0 && /^(?:confirm|clarify|verify|check)\b/i.test(normEdit)) {
    return true;
  }
  if (STATUS_PLACEHOLDER_CLAUSE_RE.test(normEdit.replace(/[.;!?]+$/, '').trim())) {
    return true;
  }
  const tokenInCorpus = (t: string): boolean => {
    if (normCorpus.includes(t)) return true;
    const stem = t.replace(/(?:able|ings?|s)$/, '');
    if (stem.length >= 4 && normCorpus.includes(stem)) return true;
    if (t.endsWith('s') && stem.length >= 3 && containsWholePhrase(normCorpus, stem)) {
      return true;
    }
    if (t === 'clinic' && normEdit.includes('clinic hours') && normCorpus.includes('office hours')) {
      return true;
    }
    if (t === 'office' && normEdit.includes('office hours') && normCorpus.includes('clinic hours')) {
      return true;
    }
    return false;
  };
  if (tokens.length > 0 && tokens.every(tokenInCorpus)) {
    return true;
  }

  return false;
}

function hasDroppedQualitativeConstraint(origSource: string, editText: string): boolean {
  const SCOPE_QUALIFIER_RE =
    /\b(?:strictly\s+(?:within|in|for|under|to)|exclusively\s+(?:for|in|within)|limited\s+to|restricted\s+to|only\s+(?:within|in|for|accept(?:ing)?|serv(?:e|ing)|ship(?:ping)?\s+to)|local\s+to)\s+([a-z0-9][a-z0-9\s-]{2,45}?)(?=[,;.]|\band\b|\bbut\b|\bor\b|$)/gi;
  const STOPWORDS = new Set([
    'the',
    'our',
    'your',
    'all',
    'for',
    'within',
    'under',
    'zip',
    'code',
    'codes',
    'area',
    'areas',
    'client',
    'clients',
    'user',
    'users',
    'customer',
    'customers',
    'patient',
    'patients',
    'buyer',
    'buyers',
    'only',
  ]);
  const singularize = (tok: string): string =>
    tok.length > 4 && tok.endsWith('s') && !tok.endsWith('ss') ? tok.slice(0, -1) : tok;
  const editTokens = new Set(
    normalizeText(editText)
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .flatMap((t) => [t, singularize(t)]),
  );

  SCOPE_QUALIFIER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SCOPE_QUALIFIER_RE.exec(origSource)) !== null) {
    const anchorTokens = normalizeText(match[1])
      .split(/\s+/)
      .map(singularize)
      .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
    if (anchorTokens.length === 0) {
      continue;
    }
    const preserved = anchorTokens.filter((t) => editTokens.has(t));
    if (preserved.length === 0 || preserved.length < Math.ceil(anchorTokens.length / 2)) {
      return true;
    }
  }
  return false;
}

/**
 * Lints a manual edit to a scope card item, checklist item, or Builder Guess
 * against all client messages (original request + every reply).
 * Never blocks saving — returns actionable warnings for the UI.
 */
export function lintScopeEdit(
  editText: string,
  analysis: BriefAnalysis,
  options?: LintEditOptions,
): EditLintWarning[] {
  const trimmed = editText.trim();
  if (!trimmed) {
    return [];
  }

  const collapsed = trimmed.replace(/\s+/g, ' ');
  const warnings: EditLintWarning[] = [];
  const repairedTrimmed = normalizeTypoText(collapsed);
  const {
    clauses: positiveClauses,
    isSelfCorrection,
    allExclusionSupporting,
  } = extractPositiveEditClauses(repairedTrimmed, analysis);
  const isCompoundWithPositive =
    positiveClauses.length > 0 &&
    (isSelfCorrection ||
      allExclusionSupporting === false &&
        /(?:;|and\s+(?:also|then)|,\s*then\b|oh\s+and|\bplus\b|,)/i.test(repairedTrimmed));
  const textForPolarity = isSelfCorrection ? positiveClauses.join('. ') : collapsed;
  const polarity = classifyPolarity(textForPolarity, textForPolarity.length);
  const effectiveExcluded =
    options?.targetScopeTag === 'Excluded' ||
    allExclusionSupporting ||
    (!isCompoundWithPositive && polarity.scopeTag === 'Excluded') ||
    isDeferredOrNonRequestTurn(repairedTrimmed);

  // 1. Check for re-adding client-excluded scope (runs even for Builder Guess notes)
  if (!effectiveExcluded) {
    const clausesToScan = positiveClauses;
    const excludedItems = getClientExcludedItems(analysis);
    const seenReaddKeys = new Set<string>();

    for (const clauseText of clausesToScan) {
      const clauseNorm = normalizeTypoText(clauseText);
      const editConcepts = detectConceptsInText(clauseText).filter(
        (ec) => classifyPolarity(clauseNorm, ec.index ?? clauseNorm.length).scopeTag !== 'Excluded',
      );

      for (const ex of excludedItems) {
        const exClause = getEnclosingClauseForItem(ex, analysis);
        const srcMsg = analysis.messages.find((m) => m.id === ex.sourceMessageId);
        // Ignore temporary "don't add X" batch-skip distractors inside compound requests
        if (
          srcMsg &&
          isBatchSkipMessage(srcMsg.text, srcMsg.id) &&
          /\b(?:don't|do\s+not|dont)\s+add\b/i.test(normalizeTypoText(exClause))
        ) {
          continue;
        }
        // Ignore items whose matched span sits inside an "until <condition>" suffix (not the excluded feature itself)
        if (srcMsg && ex.span && ex.span.sourceMessageId === ex.sourceMessageId) {
          let clauseStart = ex.span.start;
          while (clauseStart > 0 && !/[.!?\n,;]/.test(srcMsg.text[clauseStart - 1])) clauseStart -= 1;
          while (clauseStart < ex.span.start && /\s/.test(srcMsg.text[clauseStart])) clauseStart += 1;
          const untilOffset = exClause.toLowerCase().search(/\buntil\b/);
          if (untilOffset >= 0 && ex.span.start - clauseStart >= untilOffset) {
            continue;
          }
        }
        // Strip conditional suffix & use the client's actual phrasing (not canonical card labels like "Email / push / SMS notifications")
        const exFeatureText = stripConditionalSuffix(exClause || ex.quote || ex.text);
        if (isConditionalExclusionExpired(exClause, ex.sourceMessageId, exFeatureText, analysis)) {
          continue;
        }
        const exConcepts = [...detectConceptsInText(exFeatureText)];
        if (ex.key && (!/\buntil\s+/i.test(exClause) || exConcepts.length === 0)) {
          const byKey = KEY_TO_CONCEPT.get(ex.key.toLowerCase());
          if (byKey && !exConcepts.some((c) => c.concept === byKey.concept)) {
            exConcepts.push({ concept: byKey.concept, label: byKey.label, matchedPhrase: ex.key });
          }
        }
        const matchedConcept = editConcepts.find((ec) =>
          exConcepts.some((xc) => xc.concept === ec.concept),
        );

        if (
          matchedConcept &&
          !isDisjointSpecificSubchannel(matchedConcept.concept, exFeatureText, clauseText)
        ) {
          const dedupeKey = `${matchedConcept.concept}:${ex.id}`;
          if (seenReaddKeys.has(dedupeKey)) {
            continue;
          }
          seenReaddKeys.add(dedupeKey);
          const quote = ex.quote ?? ex.text;
          const msgLabel = messageLabelFor(analysis, ex.sourceMessageId);
          warnings.push({
            id: `lint-readd-${matchedConcept.concept}-${ex.id}`,
            kind: 'readds_excluded',
            severity: 'danger',
            title: 'Re-adds excluded scope',
            message: `Client excluded ${matchedConcept.label} (${msgLabel}: "${quote}").`,
            matchedKey: ex.key,
            matchedConcept: matchedConcept.concept,
            clientQuote: quote,
            sourceMessageLabel: msgLabel,
          });
          continue;
        }

        // Direct quote/key fallback when excluded item doesn't map to a concept group
        const exClean = normalizeText(ex.text.replace(/^excluded:\s*/i, ''));
        if (exClean.length >= 4 && containsWholePhrase(normalizeText(clauseText), exClean)) {
          const normEdit = normalizeText(clauseText);
          const hitIdx = normEdit.indexOf(exClean);
          if (classifyPolarity(normEdit, hitIdx >= 0 ? hitIdx : 0).scopeTag === 'Excluded') {
            continue;
          }
          const quote = ex.quote ?? ex.text;
          const msgLabel = messageLabelFor(analysis, ex.sourceMessageId);
          warnings.push({
            id: `lint-readd-raw-${ex.id}`,
            kind: 'readds_excluded',
            severity: 'danger',
            title: 'Re-adds excluded scope',
            message: `Client excluded "${exClean}" (${msgLabel}: "${quote}").`,
            matchedKey: ex.key,
            clientQuote: quote,
            sourceMessageLabel: msgLabel,
          });
        }
      }

      // Also scan explicit negated clauses in client messages in case a phrase wasn't mapped to an item
      if (warnings.every((w) => w.kind !== 'readds_excluded')) {
        const normEditText = normalizeText(clauseText);
        for (const neg of getClientNegatedClauses(analysis)) {
          const negFeatureText = stripConditionalSuffix(neg.quote);
          if (isConditionalExclusionExpired(neg.quote, neg.messageId, negFeatureText, analysis)) {
            continue;
          }
          if (editConcepts.length > 0) {
            const negConcepts = detectConceptsInText(negFeatureText);
            const matchedConcept = editConcepts.find((ec) =>
              negConcepts.some((nc) => nc.concept === ec.concept),
            );
            if (
              matchedConcept &&
              !isDisjointSpecificSubchannel(matchedConcept.concept, negFeatureText, clauseText)
            ) {
              const msgLabel = messageLabelFor(analysis, neg.messageId);
              warnings.push({
                id: `lint-readd-clause-${matchedConcept.concept}`,
                kind: 'readds_excluded',
                severity: 'danger',
                title: 'Re-adds excluded scope',
                message: `Client excluded ${matchedConcept.label} (${msgLabel}: "${neg.quote}").`,
                matchedConcept: matchedConcept.concept,
                clientQuote: neg.quote,
                sourceMessageLabel: msgLabel,
              });
              break;
            }
          }
          const negClean = normalizeText(neg.phrase);
          if (negClean.length >= 5 && containsWholePhrase(normEditText, negClean)) {
            const hitIdx = normEditText.indexOf(negClean);
            if (classifyPolarity(normEditText, hitIdx >= 0 ? hitIdx : 0).scopeTag === 'Excluded') {
              continue;
            }
            const msgLabel = messageLabelFor(analysis, neg.messageId);
            warnings.push({
              id: `lint-readd-clause-raw-${negClean.slice(0, 20)}`,
              kind: 'readds_excluded',
              severity: 'danger',
              title: 'Re-adds excluded scope',
              message: `Client excluded "${neg.phrase}" (${msgLabel}: "${neg.quote}").`,
              clientQuote: neg.quote,
              sourceMessageLabel: msgLabel,
            });
            break;
          }
        }
      }
      if (warnings.some((w) => w.kind === 'readds_excluded')) {
        break;
      }
    }
  }

  // 2. Check for dropping or weakening a stated client constraint when editing an existing item
  if (options?.editingItemId && !options.isBuilderGuess) {
    const originalItem = analysis.items.find((i) => i.id === options.editingItemId);
    if (originalItem && originalItem.provenance !== 'builder') {
      const origSource = `${originalItem.text} ${originalItem.quote ?? ''}`;
      const origDateToken = extractNormalizedDateToken(origSource);
      const editDateToken = extractNormalizedDateToken(trimmed);
      const origHasDurationCap = DURATION_CAP_REGEX.test(origSource);
      const editHasDurationCap = DURATION_CAP_REGEX.test(trimmed);
      const origBudget = extractNormalizedBudget(origSource);
      const editBudget = extractNormalizedBudget(trimmed);
      const origExcluded = originalItem.scopeTag === 'Excluded';

      const origDateInfo = origDateToken ? inspectExplicitDate(origDateToken) : null;
      const editDateInfo = editDateToken ? inspectExplicitDate(editDateToken) : null;
      const sameCanonicalDate = Boolean(
        origDateToken &&
          editDateToken &&
          (origDateToken === editDateToken ||
            (origDateInfo?.canonicalDate &&
              editDateInfo?.canonicalDate &&
              origDateInfo.canonicalDate === editDateInfo.canonicalDate)),
      );
      const droppedDate = Boolean(origDateToken && !sameCanonicalDate);
      const droppedCap = origHasDurationCap && !editHasDurationCap;
      const droppedBudget = Boolean(
        origBudget &&
          (!editBudget ||
            editBudget.amount !== origBudget.amount ||
            editBudget.currency !== origBudget.currency ||
            (!APPROXIMATE_MODIFIER_REGEX.test(origSource) &&
              APPROXIMATE_MODIFIER_REGEX.test(trimmed))),
      );
      const origLinkedClause = analysis.coverage
        .filter((cov) => cov.linkedItemIds.includes(originalItem.id))
        .map((cov) => cov.text)
        .join(' ');
      const droppedExclusion = origExcluded && !effectiveExcluded;
      const droppedQualitative =
        !droppedDate &&
        !droppedCap &&
        !droppedBudget &&
        !droppedExclusion &&
        hasDroppedQualitativeConstraint(`${origSource} ${origLinkedClause}`, trimmed);
      const weakenedToMissing =
        originalItem.status === 'Confirmed' && options.targetStatus === 'Missing';

      if (
        droppedDate ||
        droppedCap ||
        droppedBudget ||
        droppedExclusion ||
        droppedQualitative ||
        weakenedToMissing
      ) {
        const reason = droppedDate
          ? 'explicit launch date'
          : droppedCap
            ? 'deadline cap'
            : droppedBudget
              ? 'stated budget figure'
              : droppedExclusion
                ? 'client exclusion'
                : droppedQualitative
                  ? 'strict scope qualifier'
                  : 'confirmed requirement status';
        const quote = originalItem.quote ?? originalItem.text;
        const msgLabel = messageLabelFor(analysis, originalItem.sourceMessageId);
        warnings.push({
          id: `lint-drop-${originalItem.id}`,
          kind: 'drops_constraint',
          severity: 'warning',
          title: 'Drops stated constraint',
          message: `This edit removes or weakens the ${reason} from ${msgLabel} ("${quote}").`,
          matchedKey: originalItem.key,
          clientQuote: quote,
          sourceMessageLabel: msgLabel,
        });
      }
    }
  } else if (
    options?.targetCardId === 'goal' &&
    !options.isBuilderGuess &&
    options.targetScopeTag !== 'Excluded' &&
    options.targetStatus !== 'Missing'
  ) {
    const goalItems = analysis.items.filter(
      (i) => i.cardId === 'goal' && i.provenance !== 'builder',
    );
    for (const goalItem of goalItems) {
      const linkedClause = analysis.coverage
        .filter((cov) => cov.linkedItemIds.includes(goalItem.id))
        .map((cov) => cov.text)
        .join(' ');
      const goalSource = `${goalItem.text} ${goalItem.quote ?? ''} ${linkedClause}`;
      if (hasDroppedQualitativeConstraint(goalSource, trimmed)) {
        const quote = linkedClause || goalItem.quote || goalItem.text;
        const msgLabel = messageLabelFor(analysis, goalItem.sourceMessageId);
        warnings.push({
          id: `lint-drop-qual-${goalItem.id}`,
          kind: 'drops_constraint',
          severity: 'warning',
          title: 'Drops stated constraint',
          message: `This edit removes or weakens the strict scope qualifier from ${msgLabel} ("${quote}").`,
          matchedKey: goalItem.key,
          clientQuote: quote,
          sourceMessageLabel: msgLabel,
        });
        break;
      }
    }
  } else if (
    options?.targetStatus === 'Missing' &&
    !options.isBuilderGuess &&
    /\b(?:must-have|non-negotiable|definitely\s+need)\b/i.test(
      analysis.messages.map((m) => m.text).join('\n'),
    )
  ) {
    warnings.push({
      id: 'lint-drop-must-have',
      kind: 'drops_constraint',
      severity: 'warning',
      title: 'Drops stated constraint',
      message: 'This edit weakens a client must-have requirement to Missing.',
    });
  }

  // 3. Check for vague wording added in non-Excluded edits
  // Builder Guess quarantine only flags empty/unresolved placeholders (TBD/stuff/whatever) + custom vague words
  if (!effectiveExcluded && options?.targetStatus !== 'Missing') {
    let addedVague = false;
    if (!options?.isBuilderGuess) {
      for (const vm of VAGUE_LEXICON_SCANNER.scan(collapsed)) {
        const win = extractTokenWindow(collapsed, vm.index, vm.end);
        if (
          shouldSkipLexiconMatch('vague', `vague:${vm.meta.term}`, win) ||
          win.prevWord === 'no' ||
          win.prevWord === 'not' ||
          win.prevWord === 'without' ||
          win.prevWord2 === 'not'
        ) {
          continue;
        }
        warnings.push({
          id: `lint-vague-${vm.meta.term}`,
          kind: 'adds_vague_wording',
          severity: 'warning',
          title: 'Adds vague wording',
          message: `Uses unspecific wording "${vm.matched}" — clarify measurable criteria or keep as Builder guess.`,
          matchedKey: `vague:${vm.meta.term}`,
        });
        addedVague = true;
        break;
      }
    }
    if (!addedVague && polarity.scopeTag !== 'Excluded') {
      const findUnnegatedMatch = (re: RegExp): string | null => {
        re.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = re.exec(collapsed)) !== null) {
          const win = extractTokenWindow(
            collapsed,
            match.index,
            match.index + match[0].length,
          );
          const isNegated =
            win.prevWord === 'no' ||
            win.prevWord === 'not' ||
            win.prevWord === 'without' ||
            win.prevWord2 === 'not';
          if (!isNegated) {
            return match[0];
          }
          if (match[0].length === 0) {
            re.lastIndex += 1;
          }
        }
        return null;
      };

      const extraMatched = findUnnegatedMatch(
        options?.isBuilderGuess ? BUILDER_GUESS_PLACEHOLDER_VAGUE_REGEX : EXTRA_LINT_VAGUE_REGEX,
      );
      if (extraMatched) {
        const term = extraMatched.toLowerCase();
        warnings.push({
          id: `lint-vague-${term}`,
          kind: 'adds_vague_wording',
          severity: 'warning',
          title: 'Adds vague wording',
          message: `Uses unspecific wording "${extraMatched}" — clarify measurable criteria or keep as Builder guess.`,
          matchedKey: `vague:${term}`,
        });
        addedVague = true;
      }

      if (!addedVague && options?.customVagueWords?.length) {
        for (const rawWord of options.customVagueWords) {
          const word = rawWord.trim();
          if (word.length < 2) {
            continue;
          }
          const startBoundary = /[a-z0-9]/i.test(word[0]) ? '(?<![a-z0-9])' : '';
          const endBoundary = /[a-z0-9]/i.test(word[word.length - 1])
            ? '(?![a-z0-9])'
            : '';
          const customRe = new RegExp(
            `${startBoundary}${escapeRegex(word)}${endBoundary}`,
            'gi',
          );
          const customMatched = findUnnegatedMatch(customRe);
          if (customMatched) {
            const term = word.toLowerCase();
            warnings.push({
              id: `lint-vague-custom-${term}`,
              kind: 'adds_vague_wording',
              severity: 'warning',
              title: 'Adds vague wording',
              message: `Uses unspecific wording "${customMatched}" — clarify measurable criteria or keep as Builder guess.`,
              matchedKey: `vague:custom:${term}`,
            });
            addedVague = true;
            break;
          }
        }
      }
    }
  }

  // 4. Check for unquoted scope (client never mentioned this in any message)
  if (
    !options?.isBuilderGuess &&
    !effectiveExcluded &&
    options?.targetStatus !== 'Missing' &&
    warnings.every(
      (w) => w.kind !== 'readds_excluded' && w.kind !== 'drops_constraint',
    )
  ) {
    const hasClientMessages = analysis.messages.some((m) => m.text.trim().length > 0);
    const positiveList =
      positiveClauses.length > 0 && positiveClauses.join(', ').length < repairedTrimmed.length
        ? positiveClauses
        : [collapsed];
    const allMatched = positiveList.every((cl) => matchesClientCorpus(cl, analysis));
    if (hasClientMessages && !allMatched) {
      warnings.push({
        id: `lint-unquoted-${normalizeText(trimmed).slice(0, 24)}`,
        kind: 'unquoted_scope',
        severity: 'warning',
        title: 'Unquoted scope',
        message: `"${trimmed}" was not quoted by the client. Move to Builder guess or confirm with the client.`,
      });
    }
  }

  return warnings;
}

/**
 * Checks whether dismissing/removing a deliverable checklist row drops a
 * client-quoted requirement.
 */
export function lintChecklistDismissal(
  checklistItem: ChecklistItem,
  analysis: BriefAnalysis,
): EditLintWarning | null {
  let quote = checklistItem.quote ?? checklistItem.text;
  let sourceMessageId = checklistItem.sourceMessageId;

  if (checklistItem.provenance === 'builder') {
    if (!checklistItem.editedFromItemId || checklistItem.editedFromItemId.startsWith('chk-user-')) {
      return null;
    }
    const stripped = checklistItem.editedFromItemId.startsWith('chk-')
      ? checklistItem.editedFromItemId.slice(4)
      : checklistItem.editedFromItemId;
    const itemId = stripped.startsWith('tbc-') ? stripped.slice(4) : stripped;
    const originItem = analysis.items.find((i) => i.id === itemId);
    if (!originItem || originItem.provenance === 'builder') {
      return null;
    }
    quote = originItem.quote ?? originItem.text;
    sourceMessageId = originItem.sourceMessageId;
  }

  const msgLabel = sourceMessageId
    ? messageLabelFor(analysis, sourceMessageId)
    : 'Client Request';

  return {
    id: `lint-dismiss-${checklistItem.id}`,
    kind: 'drops_constraint',
    severity: 'warning',
    title: 'Drops client-quoted deliverable',
    message: `Removing "${checklistItem.text}" drops a client-quoted item from ${msgLabel} ("${quote}").`,
    clientQuote: quote,
    sourceMessageLabel: msgLabel,
  };
}
