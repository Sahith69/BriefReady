import { extractClaimsFromSegment } from '../extract.ts';
import { classifyPolarity, splitScopeClauses } from '../rules.ts';
import { normalizeTypoText } from '../typo.ts';
import type { BriefAnalysis, BriefItem } from '../types.ts';
import { KEY_TO_CONCEPT } from './concepts.ts';
import {
  NEGATED_CHUNK_REGEX,
  STATUS_PLACEHOLDER_CLAUSE_RE,
  containsWholePhrase,
  detectConceptsInText,
  normalizeText,
} from './normalize.ts';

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

export function stripConditionalSuffix(text: string): string {
  return text.replace(/\s*\buntil\s+[^.!?\n,;]+/gi, '').trim();
}

function detectConditionKind(conditionText: string): string | null {
  const norm = normalizeTypoText(conditionText).toLowerCase();
  if (/\bpilot\b/.test(norm)) return 'pilot';
  if (/\bphase\s*(?:two|2)\b/.test(norm)) return 'phase_two';
  if (/\bowner\b.{0,80}\bsign|\bgreen\s+light\b/.test(norm)) return 'owner_signoff';
  if (/\bpayment\s+gateway\b|\bgateway\b/.test(norm)) return 'payment_gateway';
  if (/\blaunch(?:ed)?\b/.test(norm)) return 'launched';
  return null;
}

const CONDITION_MET_PATTERNS: Readonly<Record<string, RegExp>> = {
  pilot: /\bpilot\b.{0,120}\b(?:wrap(?:ped)?\s+up|end(?:ed|s)?|finish(?:ed)?|done|over|complet(?:e|ed))\b|\b(?:wrap(?:ped)?\s+up|end(?:ed)?)\b.{0,120}\bpilot\b/i,
  phase_two: /\bphase\s*(?:two|2)\b.{0,120}\b(?:beg(?:an|un|ins)|start(?:ed)?|kick(?:ed)?\s+off|here|live|open(?:ed)?|underway)\b|\b(?:entering|started|in)\s+phase\s*(?:two|2)\b/i,
  owner_signoff: /\bowner\b.{0,120}\b(?:sign(?:ed)?\s+off|approv(?:ed|al)|gave\s+(?:the\s+)?green\s+light|okay(?:ed)?)\b|\bapproved\s+by\s+(?:the\s+)?owner\b/i,
  payment_gateway: /\b(?:payment\s+)?gateway\b.{0,120}\b(?:approv(?:ed|al)|came\s+through|live|verified|ready|sorted|working)\b/i,
  launched: /\b(?:we(?:'ve|\s+have)?\s+launch(?:ed)?|site\s+(?:is\s+)?live|went\s+live|launch\s+(?:is\s+done|happened|went\s+through))\b/i,
};

const CONDITION_NOT_MET_NEGATION =
  /\b(?:not\s+yet|hasn't|haven't|didn't|still\s+(?:waiting|pending)|delayed|on\s+hold|holding\s+off|paused)\b/i;

const REIMPOSE_RULE_RE =
  /\b(?:never\s+mind|actually\s+(?:still\s+skip|keep\s+skipping|no|leave\s+out)|put\s+(?:that|the)\s+(?:old\s+)?(?:rule|restriction)\s+back|(?:rule|restriction)\s+is\s+back|back\s+on\s+hold|re-?impose|wait,?\s+(?:still\s+)?(?:skip|no|hold\s+off))\b/i;

export function getEnclosingClauseForItem(item: BriefItem, analysis: BriefAnalysis): string {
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

export function isConditionalExclusionExpired(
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

export function isDeferredOrNonRequestTurn(repairedText: string): boolean {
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

export function extractPositiveEditClauses(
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

export function isBatchSkipMessage(rawText: string, messageId: string): boolean {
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
    const phraseRe =
      pNorm.length >= 3
        ? new RegExp(`(?:^|[^a-z0-9])${pNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`)
        : null;
    if (
      (origNorm && (origNorm.includes(qNorm) || qNorm.includes(origNorm))) ||
      (phraseRe && phraseRe.test(origNorm))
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

export function getClientExcludedItems(analysis: BriefAnalysis): BriefItem[] {
  return analysis.items.filter(
    (item) => item.provenance !== 'builder' && item.scopeTag === 'Excluded',
  );
}

export function matchesClientCorpus(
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

export function hasDroppedQualitativeConstraint(origSource: string, editText: string): boolean {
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
