import type { TextSegment } from './rules.ts';

export interface SplitSegment extends TextSegment {
  isSplitClause: boolean;
  uncertainSplit: boolean;
  isChatNoise: boolean;
}

const CHAT_TIMESTAMP_PREFIX_RE =
  /^(?:\[\s*\d{1,4}[/-]\d{1,2}[/-]\d{1,4}(?:,\s*|\s+)\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?\s*\]|\[\s*\d{1,2}:\d{2}(?:\s*[AP]M)?,\s*\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\s*\]|\d{1,4}[/-]\d{1,2}[/-]\d{1,4}(?:,\s*|\s+)\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?\s*[-–])\s*(?:[^:\n]{1,40}:\s*)?/i;

const CHAT_SENDER_PREFIX_RE =
  /^(?!goal|pages?|features?|content|deadline|timeline|budget|scope|notes?|requirements?|deliverables?|summary|overview|phase\s*\d)\s*([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2}|client|customer|user|me|you|\+\d[\d\s-]{6,15})\s*:\s+/i;

const CHAT_NOISE_RE =
  /^(?:[-=_*]{3,}|<media omitted>|image omitted|video omitted|audio omitted|messages and calls are end-to-end encrypted\.?)$/i;

const CLAUSE_BOUNDARY_RE =
  /\s+(?=(?:no\b|without\b|bina\b|exclude\b|avoid\b|don't\s+(?:need|want|add)|do\s+not\s+(?:need|want|add)|matlab\b|yaani\b|make\s+it\b|(?:and|aur)\s+(?:isse|ise|isko)\b|launch(?:ing)?(?:\s+(?:by|on|before))?|go\s+live(?:\s+(?:by|on|before))?|live\s+(?:by|no\s+later\s+than)|by\s+(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|next\s+week|end\s+of|\d)|before\s+\d|deadline\b|budget\b|max(?:imum)?\s+budget\b|under\s+(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)|phase\s*2\b|v2\b)|(?<!don't\s|do\s+not\s|never\s)skip\b)|(?<=\b(?:(?:nahi|nhi|nai|nahin)\s+(?:chahiye|chahie|chaiye)|mat\s+(?:daalna|dalna|lagana|rakhna)|(?:hata|nikal)\s+do))\s+/gi;

const HINGLISH_SUFFIX_BOUNDARY_RE =
  /\b(?:(?:live|online|photo|social|email|star|contact|ai|video|user|member)\s+)?[a-z]+\s+(?:(?:nahi|nhi|nai|nahin)\s+(?:chahiye|chahie|chaiye)|mat\s+(?:daalna|dalna|lagana|rakhna)|(?:hata|nikal)\s+do)\b/gi;

const NEGATED_PREFIX_RE =
  /^(?:no|skip|without|bina|exclude|avoid|don't\s+(?:need|want|add)|do\s+not\s+(?:need|want|add))\s+/i;

const NEGATION_TERMINATION_RE =
  /^((?:no|skip|without|bina|exclude|avoid)\s+(?:user\s+|member\s+)?(?:login|log-in|sign-in|signin|accounts?|auth|authentication|blog|news|articles?|chat|chatbot|live\s+chat|analytics|tracking|reviews?|ratings?|testimonials?|ads?|advertising|social\s+(?:media|links?)|search|filter|seo|cms|notifications?|alerts?|email\s+alerts?|sms|whatsapp))\s+(?!(?:or|and|with|for|on|in|to|from|plus|nor|nahi|nhi|nai|nahin|mat)\b)([a-z0-9₹$€£].+)$/i;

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
  const body = clauseText.replace(NEGATED_PREFIX_RE, '').trim();
  const conjMatch = /^(.+?)\s+(or|and)\s+(.+)$/i.exec(body);
  if (!conjMatch) {
    return false;
  }
  const left = conjMatch[1].trim();
  const right = conjMatch[3].trim();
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
  } else {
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
    const hasEndingOrInternalPunct = /[.;!?]/.test(body);
    const wordCount = body.trim().split(/\s+/).filter(Boolean).length;

    // Collect candidate split offsets within unpunctuated run-on `body`
    const splitPoints = new Set<number>();

    if (!hasEndingOrInternalPunct && wordCount >= 4) {
      CLAUSE_BOUNDARY_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = CLAUSE_BOUNDARY_RE.exec(body)) !== null) {
        const before = body.slice(0, m.index).trim();
        const after = body.slice(m.index + m[0].length).trim();
        // Do not split conditional clauses like "if budget allows" or "when we launch"
        if (/\b(?:if|when|once|unless|whether|don't|do\s+not|never|and|or|to|with|for|that|which)\s*$/i.test(before)) {
          continue;
        }
        // Do not split generic opener "hey need a project by <date>" when there is only 1 clause cue
        if (
          /^(?:hey|hi|hello)?\s*(?:i\s+)?(?:need|want)\s+(?:a|an)\s+project$/i.test(before) &&
          /^by\s+/i.test(after)
        ) {
          continue;
        }
        if (before.split(/\s+/).filter(Boolean).length >= 2 && after.length >= 2) {
          splitPoints.add(m.index + m[0].length);
        }
      }

      HINGLISH_SUFFIX_BOUNDARY_RE.lastIndex = 0;
      while ((m = HINGLISH_SUFFIX_BOUNDARY_RE.exec(body)) !== null) {
        const before = body.slice(0, m.index).trim();
        if (before.split(/\s+/).filter(Boolean).length >= 2) {
          splitPoints.add(m.index);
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
    const finalSlices: Array<{ text: string; start: number; end: number }> = [];
    for (const sl of initialSlices) {
      const termMatch = NEGATION_TERMINATION_RE.exec(sl.text);
      if (termMatch) {
        const negPart = termMatch[1];
        const posOffset = sl.text.indexOf(termMatch[2], negPart.length);
        if (posOffset > 0) {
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
