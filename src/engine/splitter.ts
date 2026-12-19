import type { TextSegment } from './rules.ts';

export interface SplitSegment extends TextSegment {
  isSplitClause: boolean;
  uncertainSplit: boolean;
  isChatNoise: boolean;
}

const CHAT_TIMESTAMP_PREFIX_RE =
  /^(?:\[\s*\d{1,4}[/-]\d{1,2}[/-]\d{1,4}(?:,\s*|\s+)\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?\s*\]|\[\s*\d{1,2}:\d{2}(?:\s*[AP]M)?,\s*\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\s*\]|\d{1,4}[/-]\d{1,2}[/-]\d{1,4}(?:,\s*|\s+)\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?\s*[-–])\s*(?:[^:\n]{1,40}:\s*)?/i;

const SECTION_OR_EXCLUSION_LABEL_RE =
  /^(?:goal|pages?|home\s*page|contact(?:\s+page)?|about(?:\s+us)?|pricing|services?|faq|portfolio|gallery|footer|header|hero|admin(?:\s+panel)?|mobile\s+app|features?|content|deadline|timeline|budget|scope|notes?|requirements?|deliverables?|summary|overview|excluded|exclusions?|out\s+of\s+scope|do\s+not\s+include|not\s+included|skip|phase\s*(?:\d|two)|v\d|version\s*\d)\s*:/i;

const CHAT_SENDER_PREFIX_RE =
  /^(?:[A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2}|[Cc]lient|[Cc]ustomer|[Uu]ser|[Mm]e|[Yy]ou|\+\d[\d\s-]{6,15})\s*:\s+/;

const CHAT_NOISE_RE =
  /^(?:[-=_*]{3,}|<media omitted>|image omitted|video omitted|audio omitted|messages and calls are end-to-end encrypted\.?)$/i;

const MAX_SPLITS_PER_SEGMENT = 200;

const CLAUSE_BOUNDARY_RE =
  /(?<=\s)(?=\S)(?=(?:no\b|without\b|exclude\b|avoid\b|don't\s+(?:need|want|add)|do\s+not\s+(?:need|want|add)|make\s+it\b|launch(?:ing)?(?:\s+(?:by|on|before))?|go\s+live(?:\s+(?:by|on|before))?|live\s+(?:by|no\s+later\s+than)|by\s+(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|next\s+week|end\s+of|\d)|before\s+\d|deadline\b|budget\b|max(?:imum)?\s+budget\b|under\s+(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)|phase\s*2\b|v2\b)|(?<!don't\s|do\s+not\s|never\s)skip\b)/gi;

const NEGATED_PREFIX_RE =
  /^(?:no|skip|without|exclude|avoid|don't\s+(?:need|want|add)|do\s+not\s+(?:need|want|add))\s+/i;

const NEGATION_TERMINATION_RE =
  /^((?:no|skip|without|exclude|avoid|don't\s+(?:need|want|add)|do\s+not\s+(?:need|want|add))\s+(?:user\s+|member\s+)?(?:login|log-in|sign-in|signin|accounts?|auth|authentication|blog|news|articles?|chat|chatbot|live\s+chat|analytics|tracking|reviews?|ratings?|testimonials?|ads?|advertising|social\s+(?:media|links?)|search|filter|seo|cms|notifications?|alerts?|email\s+alerts?|sms|whatsapp|payment\s+gateway|online\s+payments?|payments?|online\s+ordering|booking|appointments?|contact\s+form|faq|newsletter|portfolio|gallery|mobile\s+app))\s+(?!(?:or|and|with|for|on|in|to|from|plus|nor)\b)([a-z0-9₹$€£].+)$/i;

const CONCEPT_GROUPS: ReadonlyArray<readonly [string, RegExp]> = [
  ['auth', /\b(?:login|log-in|sign-in|signin|accounts?|auth|authentication|2fa|sso)\b/i],
  ['blog', /\b(?:blog|articles?|news\s+posts?|editorial)\b/i],
  ['payments', /\b(?:online\s+ordering|online\s+payments?|payment\s+gateway|upi|stripe|razorpay|paypal|checkout|cart|ecommerce|e-commerce|store|shop)\b/i],
  ['notifications', /\b(?:notifications?|alerts?|sms|whatsapp|push|email\s+alerts?)\b/i],
  ['reviews', /\b(?:reviews?|star\s+ratings?|ratings?|testimonials?)\b/i],
  ['analytics', /\b(?:analytics|tracking|pixel|ga4|heatmap|session\s+replay)\b/i],
  ['chat', /\b(?:live\s+chat|chatbot|chat\s+widget)\b/i],
  ['social', /\b(?:social\s+(?:media|links?|icons?|sharing))\b/i],
  ['gallery', /\b(?:gallery|photo\s+gallery|portfolio)\b/i],
  ['booking', /\b(?:booking|appointments?|reservations?|scheduling)\b/i],
  ['contact', /\b(?:contact\s+form|enquiry\s+form|inquiry\s+form)\b/i],
  ['ads', /\b(?:ads|advertising|banners?|sponsored)\b/i],
];

function detectConceptGroup(text: string): string | null {
  for (const [group, re] of CONCEPT_GROUPS) {
    if (re.test(text)) {
      return group;
    }
  }
  return null;
}

function isAmbiguousNegationClause(clauseText: string): boolean {
  if (!NEGATED_PREFIX_RE.test(clauseText) || /[,;]/.test(clauseText)) {
    return false;
  }
  const prefixMatch = NEGATED_PREFIX_RE.exec(clauseText);
  if (prefixMatch && /^(?:exclude|skip|omit|avoid)\b/i.test(prefixMatch[0].trim())) {
    return false;
  }
  const body = clauseText.replace(NEGATED_PREFIX_RE, '').trim();
  const conjMatch = /^(.+?)\s+(or|and)\s+(.+)$/i.exec(body);
  if (!conjMatch) {
    return false;
  }
  const left = conjMatch[1].trim();
  const conj = conjMatch[2].toLowerCase();
  const right = conjMatch[3].trim();
  if (conj === 'and' && /^(?:a|an|the)\b/i.test(right)) {
    return false;
  }
  // Explicit repeated negation ("skip blog and skip e-commerce") or explicit positive verb ("without blog and add gallery") is unambiguous
  if (
    /^(?:no|not|skip|without|exclude|avoid|never|don't|do\s+not)\b/i.test(right) ||
    /^(?:add|include|build|create|put|enable|make|keep|want|need|with|have|maybe|perhaps|possibly|probably)\b/i.test(right)
  ) {
    return false;
  }
  const leftConcept = detectConceptGroup(left);
  const rightConcept = detectConceptGroup(right);
  if (leftConcept && rightConcept && leftConcept !== rightConcept) {
    return true;
  }
  return false;
}

/**
 * Strips WhatsApp/chat timestamps, sender prefixes, and separator noise from a
 * normalized segment while preserving exact character offsets into `sourceIndex.normalized`.
 */
export function stripChatFormatting(seg: TextSegment): {
  text: string;
  start: number;
  end: number;
  isChatNoise: boolean;
} {
  let offset = 0;
  let working = seg.text;

  if (CHAT_NOISE_RE.test(working.trim())) {
    return { text: working, start: seg.start, end: seg.end, isChatNoise: true };
  }

  const tsMatch = CHAT_TIMESTAMP_PREFIX_RE.exec(working);
  if (tsMatch) {
    offset += tsMatch[0].length;
    working = working.slice(tsMatch[0].length);
  } else if (!SECTION_OR_EXCLUSION_LABEL_RE.test(working)) {
    const senderMatch = CHAT_SENDER_PREFIX_RE.exec(working);
    if (senderMatch) {
      offset += senderMatch[0].length;
      working = working.slice(senderMatch[0].length);
    }
  }

  if (!working.trim() || CHAT_NOISE_RE.test(working.trim())) {
    return {
      text: working.trim(),
      start: seg.start + offset,
      end: seg.end,
      isChatNoise: true,
    };
  }

  return {
    text: working,
    start: seg.start + offset,
    end: seg.end,
    isChatNoise: false,
  };
}

/**
 * Splits unpunctuated run-on chat messages into high-confidence clauses while
 * keeping exact character offsets and sending ambiguous negation splits to Unclear.
 */
export function splitMessyChatSegments(segments: TextSegment[]): SplitSegment[] {
  const out: SplitSegment[] = [];

  for (const seg of segments) {
    const stripped = stripChatFormatting(seg);
    if (stripped.isChatNoise) {
      out.push({
        text: stripped.text,
        start: stripped.start,
        end: stripped.end,
        isBullet: seg.isBullet,
        isSplitClause: false,
        uncertainSplit: false,
        isChatNoise: true,
      });
      continue;
    }

    const body = stripped.text;
    const baseStart = stripped.start;
    const hasPunct = /[.;!?]/.test(body);
    const hasFourWords = hasAtLeastWords(body, 4);

    // Collect candidate split offsets within unpunctuated run-on `body` in O(N) time
    const splitPoints = new Set<number>();

    if (!hasPunct && hasFourWords) {
      CLAUSE_BOUNDARY_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = CLAUSE_BOUNDARY_RE.exec(body)) !== null) {
        if (m[0].length === 0) {
          CLAUSE_BOUNDARY_RE.lastIndex = m.index + 1;
        }
        if (splitPoints.size >= MAX_SPLITS_PER_SEGMENT) {
          break;
        }
        // Check bounded 32-char context window instead of slicing/splitting entire prefix/suffix
        const tailBefore = body.slice(Math.max(0, m.index - 32), m.index).trimEnd();
        const afterStart = m.index + m[0].length;
        const headAfter = body.slice(afterStart, Math.min(body.length, afterStart + 32)).trimStart();
        // Do not split conditional clauses like "if budget allows" or "when we launch"
        if (/\b(?:if|when|once|unless|whether|don't|do\s+not|never|and|or|to|with|for|that|which)\s*$/i.test(tailBefore)) {
          continue;
        }
        // Do not split "launch by <date>" / "go live by <date>" into two fragments
        if (/\b(?:launch(?:ing)?|go\s+live|live)\s*$/i.test(tailBefore) && /^(?:by|on|before)\b/i.test(headAfter)) {
          continue;
        }
        // Do not split "<feature> in phase 2" / "<feature> as a v2" or Hinglish "<feature> phase 2 mein"
        if (
          /^(?:phase\s*2|v2)\b/i.test(headAfter) &&
          (/\b(?:in|for|as|as\s+a|can\s+be\s+a|be\s+a|during)\s*$/i.test(tailBefore) ||
            /^(?:phase\s*2|v2)\s+(?:mein|me|ke\s+liye)\b/i.test(headAfter))
        ) {
          continue;
        }
        // Do not split Hinglish SOV trailing verbs like "live chat skip karo"
        if (/^skip\s+(?:kar(?:o|na|ni|ne|enge|unga|ungi|oon)|mat|nahi)\b/i.test(headAfter)) {
          continue;
        }
        // Do not split generic opener "hey need a project by <date>" when there is only 1 clause cue
        if (
          m.index <= 40 &&
          /^(?:hey|hi|hello)?\s*(?:i\s+)?(?:need|want)\s+(?:a|an)\s+project$/i.test(tailBefore.trim()) &&
          /^by\s+/i.test(headAfter)
        ) {
          continue;
        }
        if (hasTwoWordsBefore(body, m.index) && headAfter.length >= 2) {
          splitPoints.add(afterStart);
        }
      }
    }

    const sortedPoints = [0, ...[...splitPoints].sort((a, b) => a - b), body.length];
    const initialSlices: Array<{ text: string; start: number; end: number }> = [];
    for (let i = 0; i < sortedPoints.length - 1; i += 1) {
      let s = sortedPoints[i];
      let e = sortedPoints[i + 1];
      while (s < e && /\s/.test(body[s])) s += 1;
      while (e > s && /\s/.test(body[e - 1])) e -= 1;
      if (e > s) {
        initialSlices.push({
          text: body.slice(s, e),
          start: baseStart + s,
          end: baseStart + e,
        });
      }
    }

    // Second pass: terminate negation scope when a negated concept is immediately followed by a positive clause
    // unless the remainder starts with a compound head noun (e.g. "No booking engine or ecommerce...")
    // or continues a non-verbal "X or Y" / "X/Y" list.
    const finalSlices: Array<{ text: string; start: number; end: number }> = [];
    for (const sl of initialSlices) {
      const termMatch = NEGATION_TERMINATION_RE.exec(sl.text);
      if (termMatch) {
        const negPart = termMatch[1];
        const rightRest = termMatch[2].trim();
        const continuesCompoundOrList =
          /^\/|^(?:engines?|systems?|modules?|tools?|flows?|forms?|widgets?|gateways?|portals?|services?|sections?|features?|options?|banners?|sign-?ups?|opt-?ins?|subscriptions?|pages?|calendars?|posts?|comments?|links?|icons?|buttons?|feeds?|lists?|bars?|popups?|modals?|track(?:ers?|ing)?)\b/i.test(
            rightRest,
          ) || /^(?:[a-z]+\s+){1,2}(?:or|\/|nor)\b/i.test(rightRest);
        const posOffset = sl.text.indexOf(termMatch[2], negPart.length);
        if (posOffset > 0 && !continuesCompoundOrList) {
          finalSlices.push({
            text: negPart.trim(),
            start: sl.start,
            end: sl.start + negPart.trim().length,
          });
          finalSlices.push({
            text: sl.text.slice(posOffset).trim(),
            start: sl.start + posOffset,
            end: sl.end,
          });
          continue;
        }
      }
      finalSlices.push(sl);
    }

    const didSplit = finalSlices.length > 1;
    for (const sl of finalSlices) {
      const uncertainSplit = isAmbiguousNegationClause(sl.text);
      out.push({
        text: sl.text,
        start: sl.start,
        end: sl.end,
        isBullet: seg.isBullet,
        isSplitClause: didSplit,
        uncertainSplit,
        isChatNoise: false,
      });
    }
  }

  return out;
}

function hasAtLeastWords(text: string, minWords: number): boolean {
  let words = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    const isSpace = ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12 || (ch >= 0x2000 && ch <= 0x200b) || ch === 0xa0;
    if (isSpace) {
      inWord = false;
    } else if (!inWord) {
      inWord = true;
      words += 1;
      if (words >= minWords) {
        return true;
      }
    }
  }
  return false;
}

function hasTwoWordsBefore(text: string, endIndex: number): boolean {
  let i = endIndex - 1;
  while (i >= 0 && /\s/.test(text[i])) i -= 1;
  if (i < 0) return false;
  while (i >= 0 && !/\s/.test(text[i])) i -= 1;
  while (i >= 0 && /\s/.test(text[i])) i -= 1;
  return i >= 0;
}
