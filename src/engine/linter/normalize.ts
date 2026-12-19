import { extractTokenWindow, shouldSkipLexiconMatch } from '../context.ts';
import { FEATURE_LEXICON_SCANNER, GOAL_LEXICON_SCANNER } from '../lexicon.ts';
import { normalizeTypoText } from '../typo.ts';
import type { BriefAnalysis } from '../types.ts';
import { KEY_TO_CONCEPT, SUPPORTED_LINT_CONCEPT_GROUPS } from './concepts.ts';

export const BUDGET_REGEX =
  /(₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*([\d,]+(?:\.\d+)?)(?:\s*([kKmM])\b)?|(?<![\d,])([\d,]+(?:\.\d+)?)(?:\s*([kKmM]))?\s*(rupees|dollars|euros|pounds|usd|inr|eur|gbp|rs\.?)\b/i;
export const DURATION_CAP_REGEX =
  /\b(?:within|no\s+later\s+than|not\s+later\s+than|in\s+under|inside|under|max(?:imum)?|by)\s+\d+(?:\s+(?:working|business|calendar))?\s*(?:day|days|week|weeks|month|months)\b/i;
export const EXTRA_LINT_VAGUE_REGEX = /\b(?:engaging|nice|polished|sleek|intuitive|seamless|minimalist|contemporary|tbd|still\s+open|budget\s+(?:is\s+)?flexible|timeline\s+(?:is\s+)?flexible|stuff|whatever(?:\s+else)?)\b/gi;
export const BUILDER_GUESS_PLACEHOLDER_VAGUE_REGEX =
  /\b(?:tbd|still\s+open|budget\s+(?:is\s+)?flexible|timeline\s+(?:is\s+)?flexible|stuff|whatever(?:\s+else)?)\b/gi;
export const STATUS_PLACEHOLDER_CLAUSE_RE =
  /^(?:(?:no\s+(?:launch\s+date|target\s+date|date|budget|timeline|features?|scope)\s+(?:confirmed|decided|set|finalized)\s*(?:yet)?)|(?:awaiting|waiting\s+(?:on|for)|pending)\s+(?:the\s+)?client(?:'s)?\s+(?:confirmation|input|feedback|approval|reply|decision|details?)|to\s+be\s+confirmed(?:\s+by\s+(?:the\s+)?client)?|client\s+to\s+confirm)$/i;
export const NEGATED_CHUNK_REGEX =
  /^(?:[a-z,'-]+\s+){0,6}?(?:no|not|without|never(?:\s+(?:add|include|allow|build|have))?|don't\s+add|do\s+not\s+add|dont\s+add|exclude|skip|drop|remove|hold\s+off\s+on|leave\s+out|won't\s+be\s+taking|don't\s+need|do\s+not\s+need|don't\s+want|do\s+not\s+want|rather\s+not(?:\s+have)?|won't\s+have|not\s+worried\s+about|avoid)\s+(.+)$/i;
export const EXPLICIT_DATE_IN_TEXT_REGEX =
  /(?:\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b|\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b)/i;

export const APPROXIMATE_MODIFIER_REGEX = /\b(?:around|approx(?:imately)?|roughly|about|maybe|est(?:imated)?)\b/i;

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

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const WHOLE_PHRASE_RE_CACHE = new Map<string, RegExp>();

export function containsWholePhrase(haystack: string, phrase: string): boolean {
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

export interface DetectedConcept {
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

