import type { CardId, PointStatus, ScopeTag } from './types.ts';

export interface TokenWindow {
  matchStart: number;
  matchEnd: number;
  matched: string;
  prevChar: string;
  nextChar: string;
  prevWord: string;
  prevWord2: string;
  nextWord: string;
  nextWord2: string;
  compoundStart: number;
  compoundEnd: number;
  compoundToken: string;
}

export interface MorphologicalClaim {
  cardId: CardId;
  key: string;
  text: string;
  status: PointStatus;
  scopeTag?: ScopeTag;
  quote: string;
  reason?: string;
  resolvesKeys: string[];
  start: number;
  end: number;
}

const ASCII_WORD_CHAR = /[a-z0-9']/i;
const HYPHEN_TOKEN_CHAR = /[a-z0-9'-]/i;

const NEGATING_PREFIXES = new Set(['non', 'no', 'un', 'zero', 'anti']);
const NEGATING_SUFFIXES = new Set(['free', 'less']);
const DEFERRING_PREFIXES = new Set(['post', 'v2']);

const CLEAN_VERB_OR_NON_STYLE_NEXT = new Set([
  'up',
  'out',
  'off',
  'water',
  'air',
  'energy',
  'slate',
  'room',
  'plate',
]);

const FAST_COMPOUND_NEXT = new Set(['food', 'track', 'lane', 'forward']);
const QUICK_CONVERSATIONAL_NEXT = new Set([
  'question',
  'call',
  'chat',
  'note',
  'update',
  'fix',
  'hello',
  'check',
]);

const CHECKOUT_NON_ECOM_NEXT = new Set([
  'time',
  'times',
  'hour',
  'hours',
  'counter',
  'desk',
]);

const CART_NON_ECOM_PREV = new Set([
  'golf',
  'food',
  'tea',
  'coffee',
  'hotdog',
  'street',
  'hand',
  'mine',
]);

function readWordsBackward(text: string, fromIndex: number): [string, string] {
  const words: string[] = [];
  let cursor = fromIndex - 1;
  while (cursor >= 0 && words.length < 2) {
    while (cursor >= 0 && !ASCII_WORD_CHAR.test(text[cursor])) {
      cursor -= 1;
    }
    if (cursor < 0) {
      break;
    }
    const end = cursor + 1;
    while (cursor >= 0 && ASCII_WORD_CHAR.test(text[cursor])) {
      cursor -= 1;
    }
    words.push(text.slice(cursor + 1, end).toLowerCase());
  }
  return [words[0] ?? '', words[1] ?? ''];
}

function readWordsForward(text: string, fromIndex: number): [string, string] {
  const words: string[] = [];
  let cursor = fromIndex;
  while (cursor < text.length && words.length < 2) {
    while (cursor < text.length && !ASCII_WORD_CHAR.test(text[cursor])) {
      cursor += 1;
    }
    if (cursor >= text.length) {
      break;
    }
    const start = cursor;
    while (cursor < text.length && ASCII_WORD_CHAR.test(text[cursor])) {
      cursor += 1;
    }
    words.push(text.slice(start, cursor).toLowerCase());
  }
  return [words[0] ?? '', words[1] ?? ''];
}

/**
 * Checks whether `[start, end)` overlaps any already-claimed span.
 */
export function hasOverlappingSpan(
  spans: ReadonlyArray<{ start: number; end: number }>,
  start: number,
  end: number,
): boolean {
  return spans.some((s) => Math.max(s.start, start) < Math.min(s.end, end));
}

/**
 * Extracts immediate adjacent characters, two left/right words, and any enclosing
 * hyphenated compound token around `[matchStart, matchEnd)` for contextual disambiguation.
 */
export function extractTokenWindow(
  text: string,
  matchStart: number,
  matchEnd: number,
): TokenWindow {
  const [prevWord, prevWord2] = readWordsBackward(text, matchStart);
  const [nextWord, nextWord2] = readWordsForward(text, matchEnd);

  let compoundStart = matchStart;
  while (compoundStart > 0 && HYPHEN_TOKEN_CHAR.test(text[compoundStart - 1])) {
    compoundStart -= 1;
  }
  let compoundEnd = matchEnd;
  while (compoundEnd < text.length && HYPHEN_TOKEN_CHAR.test(text[compoundEnd])) {
    compoundEnd += 1;
  }

  const prevChar =
    matchStart >= 2 &&
    text[matchStart - 1] === '-' &&
    ASCII_WORD_CHAR.test(text[matchStart - 2])
      ? '-'
      : matchStart > 0
        ? text[matchStart - 1]
        : '';
  const nextChar =
    matchEnd + 1 < text.length &&
    text[matchEnd] === '-' &&
    ASCII_WORD_CHAR.test(text[matchEnd + 1])
      ? '-'
      : matchEnd < text.length
        ? text[matchEnd]
        : '';

  return {
    matchStart,
    matchEnd,
    matched: text.slice(matchStart, matchEnd),
    prevChar,
    nextChar,
    prevWord,
    prevWord2,
    nextWord,
    nextWord2,
    compoundStart,
    compoundEnd,
    compoundToken: text.slice(compoundStart, compoundEnd),
  };
}

/**
 * Checks whether a hyphenated prefix or suffix (`non-`, `no-`, `-free`, `-less`, `post-`)
 * directly flips a match into Excluded or Deferred within its own compound token.
 */
export function classifyAffixPolarity(
  win: TokenWindow,
): 'Excluded' | 'Deferred' | null {
  if (win.prevChar === '-' && NEGATING_PREFIXES.has(win.prevWord)) {
    return 'Excluded';
  }
  if (win.nextChar === '-' && NEGATING_SUFFIXES.has(win.nextWord)) {
    return 'Excluded';
  }
  if (win.prevChar === '-' && DEFERRING_PREFIXES.has(win.prevWord)) {
    return 'Deferred';
  }
  return null;
}

/**
 * Suppresses false-positive lexicon hits when adjacent prev/next words show a
 * conversational filler, phrasal verb, or non-software compound.
 */
const WHATSAPP_WIDGET_CONTEXT_RE =
  /\b(?:live\s+chat|chat\s+(?:widget|button|support|icon|box)|whatsapp\s+(?:chat|button|widget|icon|integration|plugin|support|bot)|floating\s+whatsapp)\b|\b(?:no|without|skip|exclude)\s+(?:live\s+chat|whatsapp(?:\s+chat)?)\b/i;

const WHATSAPP_CHANNEL_CONTEXT_RE =
  /\b(?:send|share|sharing|link|links|group|groups|grps?|redirect|forward|ping|updates?|transfer|bhej|pe|par|via|order\s+details|catalogue|catalog)\b/i;

export function shouldSkipLexiconMatch(
  kind: 'feature' | 'vague' | 'goal',
  key: string,
  win: TokenWindow,
  clauseContext?: string,
): boolean {
  const matchedLower = win.matched.toLowerCase();

  if (kind === 'vague') {
    if (classifyAffixPolarity(win) === 'Excluded') {
      return true;
    }
    if (key === 'vague:clean' && CLEAN_VERB_OR_NON_STYLE_NEXT.has(win.nextWord)) {
      return true;
    }
    if (
      key === 'vague:fast' &&
      (FAST_COMPOUND_NEXT.has(win.nextWord) || win.prevWord === 'break')
    ) {
      return true;
    }
    if (
      key === 'vague:quickly' &&
      QUICK_CONVERSATIONAL_NEXT.has(win.nextWord)
    ) {
      return true;
    }
  }

  if (kind === 'feature') {
    if (
      key === 'payments' &&
      matchedLower === 'checkout' &&
      CHECKOUT_NON_ECOM_NEXT.has(win.nextWord)
    ) {
      return true;
    }
    if (
      key === 'payments' &&
      matchedLower === 'cart' &&
      CART_NON_ECOM_PREV.has(win.prevWord)
    ) {
      return true;
    }
    if (
      key === 'social_links' &&
      matchedLower === 'social media' &&
      SOCIAL_MEDIA_TOOL_NEXT.has(win.nextWord)
    ) {
      return true;
    }
    if (
      key === 'auth' &&
      (matchedLower === 'accounts' || matchedLower === 'account') &&
      FINANCIAL_OR_NON_AUTH_ACCOUNT_PREV.has(win.prevWord)
    ) {
      return true;
    }
    if (
      key === 'live_chat' &&
      /^whatsapp\b/i.test(matchedLower) &&
      clauseContext &&
      !WHATSAPP_WIDGET_CONTEXT_RE.test(clauseContext) &&
      WHATSAPP_CHANNEL_CONTEXT_RE.test(clauseContext)
    ) {
      return true;
    }
    if (
      key === 'maps' &&
      (matchedLower === 'map' || matchedLower === 'maps') &&
      (MAP_NON_LOCATION_PREV.has(win.prevWord) ||
        MAP_VERB_OR_NON_UI_PREV.has(win.prevWord) ||
        MAP_VERB_OR_NON_UI_NEXT.has(win.nextWord))
    ) {
      return true;
    }
  }

  return false;
}

const FINANCIAL_OR_NON_AUTH_ACCOUNT_PREV = new Set([
  'bank',
  'savings',
  'checking',
  'investment',
  'brokerage',
  'merchant',
  'email',
  'social',
  'media',
  'ad',
  'ads',
  'advertising',
  'chart',
]);

const MAP_NON_LOCATION_PREV = new Set([
  'heat',
  'site',
  'road',
  'mind',
  'data',
  'field',
  'key',
  'hash',
  'memory',
  'object',
  'value',
  'type',
  'concept',
  'journey',
  'process',
  'empathy',
  'story',
  'color',
  'colour',
  'capability',
  'system',
  'career',
  'skill',
  'curriculum',
]);

const MAP_VERB_OR_NON_UI_PREV = new Set([
  'to',
  'will',
  'can',
  'should',
  'could',
  'must',
  'please',
  'we',
  'they',
  'you',
  'help',
  'automatically',
  'dynamically',
]);

const MAP_VERB_OR_NON_UI_NEXT = new Set([
  'out',
  'onto',
  'each',
  'every',
  'user',
  'users',
  'data',
  'field',
  'fields',
  'column',
  'columns',
  'role',
  'roles',
  'permission',
  'permissions',
]);

const SOCIAL_MEDIA_TOOL_NEXT = new Set([
  'management',
  'marketing',
  'tool',
  'tools',
  'platform',
  'platforms',
  'agency',
  'strategy',
  'campaign',
  'campaigns',
]);

const TRACKABLE_CONTEXT_WORDS = new Set([
  'order',
  'orders',
  'delivery',
  'deliveries',
  'shipment',
  'shipments',
  'parcel',
  'parcels',
  'package',
  'packages',
]);

const EXPORTABLE_CONTEXT_WORDS = new Set([
  'data',
  'csv',
  'excel',
  'pdf',
  'report',
  'reports',
  'analytics',
  'invoices',
]);

const UPLOAD_CONTEXT_WORDS = new Set([
  'file',
  'files',
  'document',
  'documents',
  'doc',
  'docs',
  'pdf',
  'pdfs',
  'image',
  'images',
  'photo',
  'photos',
  'picture',
  'pictures',
  'prescription',
  'prescriptions',
  'report',
  'reports',
  'resume',
  'resumes',
  'cv',
  'media',
  'video',
  'videos',
  'receipt',
  'receipts',
  'invoice',
  'invoices',
  'avatar',
  'csv',
]);

const SEARCH_CONTEXT_WORDS = new Set([
  'doctor',
  'doctors',
  'product',
  'products',
  'food',
  'item',
  'items',
  'job',
  'jobs',
  'listing',
  'listings',
  'directory',
  'member',
  'members',
  'course',
  'courses',
  'property',
  'properties',
  'recipe',
  'recipes',
  'catalog',
  'menu',
  'user',
  'users',
  'record',
  'records',
  'filter',
  'filters',
  'based',
]);

const AUTH_ROLE_CONTEXT_WORDS = new Set([
  'patient',
  'user',
  'users',
  'customer',
  'customers',
  'member',
  'members',
  'student',
  'students',
  'client',
  'clients',
  'seller',
  'sellers',
  'vendor',
  'vendors',
  'doctor',
  'doctors',
  'account',
  'accounts',
]);

const CONSULT_CONTEXT_WORDS = new Set([
  'video',
  'online',
  'virtual',
  'telehealth',
  'telemedicine',
  'doctor',
]);

interface StemRule {
  pattern: RegExp;
  key: string;
  text: string;
  status: PointStatus;
  scopeTag: ScopeTag;
  reason?: string;
  requiresNeighbor?: (win: TokenWindow) => boolean;
}

const MORPHOLOGICAL_FEATURE_RULES: readonly StemRule[] = [
  {
    pattern:
      /^(?:(?:login|signin|account|password|auth)(?:less)|unauthenticated)$/i,
    key: 'auth',
    text: 'User login / accounts',
    status: 'Confirmed',
    scopeTag: 'Excluded',
    reason: 'Excluded via negating prefix/suffix',
  },
  {
    pattern: /^blogless$/i,
    key: 'blog',
    text: 'Blog',
    status: 'Confirmed',
    scopeTag: 'Excluded',
    reason: 'Excluded via "-less" suffix',
  },
  {
    pattern: /^commentless$/i,
    key: 'community_social',
    text: 'Comments section',
    status: 'Confirmed',
    scopeTag: 'Excluded',
    reason: 'Excluded via "-less" suffix',
  },
  {
    pattern: /^newsletterless$/i,
    key: 'newsletter',
    text: 'Newsletter signup',
    status: 'Confirmed',
    scopeTag: 'Excluded',
    reason: 'Excluded via "-less" suffix',
  },
  {
    pattern: /^(?:search|filter)ab(?:le|ility)$/i,
    key: 'search_filter',
    text: 'Search & filtering',
    status: 'Confirmed',
    scopeTag: 'Included',
  },
  {
    pattern: /^(?:book|schedul|reserv)ab(?:le|ility)$/i,
    key: 'booking',
    text: 'Booking / appointment scheduling',
    status: 'Confirmed',
    scopeTag: 'Included',
  },
  {
    pattern: /^trackab(?:le|ility)$/i,
    key: 'order_tracking',
    text: 'Order tracking / history',
    status: 'Confirmed',
    scopeTag: 'Included',
    requiresNeighbor: (win) =>
      TRACKABLE_CONTEXT_WORDS.has(win.nextWord) ||
      TRACKABLE_CONTEXT_WORDS.has(win.prevWord),
  },
  {
    pattern: /^exportab(?:le|ility)$/i,
    key: 'export_csv_reports',
    text: 'CSV / Excel export & reports',
    status: 'Confirmed',
    scopeTag: 'Included',
    requiresNeighbor: (win) =>
      EXPORTABLE_CONTEXT_WORDS.has(win.nextWord) ||
      EXPORTABLE_CONTEXT_WORDS.has(win.prevWord),
  },
  {
    pattern: /^multi-?(?:lingual|language)$/i,
    key: 'multilingual',
    text: 'Multi-language / localization',
    status: 'Confirmed',
    scopeTag: 'Included',
  },
  {
    pattern: /^mobile-?(?:ready|first)$/i,
    key: 'mobile_friendly',
    text: 'Mobile-friendly / responsive layout',
    status: 'Confirmed',
    scopeTag: 'Included',
  },
  {
    pattern: /^seo-?(?:ready|friendly)$/i,
    key: 'seo',
    text: 'SEO setup',
    status: 'Confirmed',
    scopeTag: 'Included',
  },
  {
    pattern: /^uploads?$/i,
    key: 'file_upload',
    text: 'File / document upload',
    status: 'Confirmed',
    scopeTag: 'Included',
    requiresNeighbor: (win) =>
      UPLOAD_CONTEXT_WORDS.has(win.prevWord) ||
      (UPLOAD_CONTEXT_WORDS.has(win.nextWord) &&
        !(
          (win.prevWord === 'will' || win.prevWord === 'to' || win.prevWord === 'can') &&
          /^(?:photos?|images?|pictures?)$/i.test(win.nextWord)
        )),
  },
  {
    pattern: /^search(?:ing)?$/i,
    key: 'search_filter',
    text: 'Search & filtering',
    status: 'Confirmed',
    scopeTag: 'Included',
    requiresNeighbor: (win) =>
      SEARCH_CONTEXT_WORDS.has(win.prevWord) ||
      SEARCH_CONTEXT_WORDS.has(win.nextWord),
  },
  {
    pattern: /^registrations?$/i,
    key: 'auth',
    text: 'User login / accounts',
    status: 'Confirmed',
    scopeTag: 'Included',
    requiresNeighbor: (win) => AUTH_ROLE_CONTEXT_WORDS.has(win.prevWord),
  },
  {
    pattern: /^consultations?$/i,
    key: 'booking',
    text: 'Booking / appointment scheduling',
    status: 'Confirmed',
    scopeTag: 'Included',
    requiresNeighbor: (win) => CONSULT_CONTEXT_WORDS.has(win.prevWord),
  },
];

/**
 * Fallback morphological scanner catching productive English derivations (`-able`,
 * `-less`, `un-`, `multi-`) plus prev/next-word context for tokens not matched by exact lexicon rules.
 */
export function scanMorphologicalFeatures(
  segText: string,
  claimedSpans: ReadonlyArray<{ start: number; end: number }>,
  seenSignatures: Set<string>,
): MorphologicalClaim[] {
  const results: MorphologicalClaim[] = [];
  const tokenRe = /\b[a-z][a-z-]{3,32}\b/gi;

  for (const m of segText.matchAll(tokenRe)) {
    const start = m.index ?? 0;
    const rawToken = m[0];
    const end = start + rawToken.length;
    if (hasOverlappingSpan(claimedSpans, start, end)) {
      continue;
    }

    const win = extractTokenWindow(segText, start, end);
    for (const rule of MORPHOLOGICAL_FEATURE_RULES) {
      if (!rule.pattern.test(rawToken)) {
        continue;
      }
      if (rule.requiresNeighbor && !rule.requiresNeighbor(win)) {
        continue;
      }
      const sig = `${rule.key}|${rule.status}|${rule.scopeTag}`;
      if (seenSignatures.has(sig)) {
        break;
      }
      seenSignatures.add(sig);
      results.push({
        cardId: 'features',
        key: rule.key,
        text: rule.text,
        status: rule.status,
        scopeTag: rule.scopeTag,
        quote: rawToken,
        reason: rule.reason,
        resolvesKeys: ['features', rule.key],
        start,
        end,
      });
      break;
    }
  }

  // Guarded verb-object file upload patterns ("upload assignment PDFs", "upload their car with photos")
  const VERB_OBJECT_UPLOAD_RE =
    /\b(?:upload|attach|submit)\s+(?:(?:a|an|the|their|our|my|his|her|your|some|all|new|existing|user|student|customer|assignment|car|vehicle)\s+){0,2}(?:files?|pdfs?|resumes?|cvs?|documents?|docs?|assignments?|prescriptions?|receipts?|photos?|images?|pictures?)\b|\bupload\s+(?:their|our|your|a|an|the)\s+(?:car|vehicle|work|files?)\s+with\s+photos?\b/gi;
  const CLIENT_CONTENT_UPLOAD_GUARD_RE =
    /\b(?:we|i|our\s+team|the\s+client|client)(?:'ll|'re|\s+will|\s+can)?\s+upload\b/i;
  const NON_FEATURE_ATTACH_GUARD_RE =
    /\bto\s+(?:the\s+|an?\s+|your\s+|my\s+)?e?-?mail\b|\bupload\s+(?:speed|time|limit|size|bandwidth)\b/i;

  for (const um of segText.matchAll(VERB_OBJECT_UPLOAD_RE)) {
    const start = um.index ?? 0;
    const end = start + um[0].length;
    if (hasOverlappingSpan(claimedSpans, start, end)) {
      continue;
    }
    const leftCtx = segText.slice(Math.max(0, start - 24), end);
    const rightCtx = segText.slice(start, Math.min(segText.length, end + 28));
    if (
      CLIENT_CONTENT_UPLOAD_GUARD_RE.test(leftCtx) ||
      NON_FEATURE_ATTACH_GUARD_RE.test(rightCtx)
    ) {
      continue;
    }
    const sig = 'file_upload|Confirmed|Included';
    if (seenSignatures.has(sig)) {
      continue;
    }
    seenSignatures.add(sig);
    results.push({
      cardId: 'features',
      key: 'file_upload',
      text: 'File / document upload',
      status: 'Confirmed',
      scopeTag: 'Included',
      quote: um[0],
      resolvesKeys: ['features', 'file_upload'],
      start,
      end,
    });
  }

  // Hinglish/English view-photos ("photos dekh sake") -> gallery
  const VIEW_GALLERY_VERB_RE =
    /\b(?:photos?|pics?|images?|pictures?)\s+(?:dekh|dekhe|dekhen|dikha|dikhao|view|browse)\b/gi;
  for (const gm of segText.matchAll(VIEW_GALLERY_VERB_RE)) {
    const start = gm.index ?? 0;
    const end = start + gm[0].length;
    if (hasOverlappingSpan(claimedSpans, start, end)) {
      continue;
    }
    const sig = 'gallery|Confirmed|Included';
    if (seenSignatures.has(sig)) {
      continue;
    }
    seenSignatures.add(sig);
    results.push({
      cardId: 'features',
      key: 'gallery',
      text: 'Photo / work gallery',
      status: 'Confirmed',
      scopeTag: 'Included',
      quote: gm[0],
      resolvesKeys: ['features', 'gallery'],
      start,
      end,
    });
  }

  // Hinglish/English order placement verbs ("seedha order daal sake", "order rakhna") -> online_ordering
  const ORDER_VERB_RE =
    /\b(?:(?:seedha\s+)?orders?\s+(?:daal|de|dena|kar|karna|karni|place|submit)\b|orders?\s+rakhna)\b/gi;
  for (const om of segText.matchAll(ORDER_VERB_RE)) {
    const start = om.index ?? 0;
    const end = start + om[0].length;
    if (hasOverlappingSpan(claimedSpans, start, end)) {
      continue;
    }
    const sig = 'online_ordering|Confirmed|Included';
    if (seenSignatures.has(sig)) {
      continue;
    }
    seenSignatures.add(sig);
    results.push({
      cardId: 'features',
      key: 'online_ordering',
      text: 'Order placement / ordering flow',
      status: 'Confirmed',
      scopeTag: 'Included',
      quote: om[0],
      resolvesKeys: ['features', 'online_ordering'],
      start,
      end,
    });
  }

  return results;
}
