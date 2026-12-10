import type { CardId, PointStatus, ScopeTag } from './types.ts';

export interface TextSegment {
  text: string;
  start: number;
  end: number;
  isBullet: boolean;
}

export interface PolarityResult {
  status: PointStatus;
  scopeTag?: ScopeTag;
  reason?: string;
}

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
  options?: string[];
}

const ABBREVIATIONS_BEFORE_DOT = /\b(?:e\.g|i\.e|etc|vs|no|mr|mrs|ms|dr|inc|ltd|st|fig)$/i;

/**
 * Splits a raw request into sentence/line segments, preserving exact character
 * offsets and bullet flags while avoiding splits inside URLs, emails, decimals,
 * and common abbreviations.
 */
export function segmentMessage(rawText: string): TextSegment[] {
  const segments: TextSegment[] = [];
  if (!rawText.trim()) {
    return segments;
  }

  let lineStart = 0;
  while (lineStart <= rawText.length) {
    const nlIdx = rawText.indexOf('\n', lineStart);
    const lineEnd = nlIdx === -1 ? rawText.length : nlIdx;
    const rawLine = rawText.slice(lineStart, lineEnd);

    const bulletMatch = /^\s*(?:[-*•]+|\d+[.)])\s+/.exec(rawLine);
    const isBullet = bulletMatch !== null;
    const contentOffset = bulletMatch ? bulletMatch[0].length : 0;
    const body = rawLine.slice(contentOffset);
    const bodyBaseStart = lineStart + contentOffset;

    if (body.trim().length > 0) {
      let segStart = 0;
      for (let i = 0; i < body.length; i += 1) {
        const ch = body[i];
        const isTerminator = ch === '.' || ch === '!' || ch === '?' || ch === ';';
        if (!isTerminator) {
          continue;
        }

        const nextCh = body[i + 1];
        const prevCh = body[i - 1];
        const atEndOrSpace = nextCh === undefined || /\s/.test(nextCh);

        if (ch === '.') {
          // Skip decimals, emails, domains, and abbreviations like "e.g." or "No."
          if (/\d/.test(prevCh ?? '') && /\d/.test(nextCh ?? '')) {
            continue;
          }
          if (nextCh !== undefined && !/\s/.test(nextCh)) {
            continue;
          }
          const prefix = body.slice(segStart, i);
          if (ABBREVIATIONS_BEFORE_DOT.test(prefix)) {
            continue;
          }
        }

        if (atEndOrSpace) {
          pushTrimmedSegment(segments, body, bodyBaseStart, segStart, i + 1, isBullet);
          segStart = i + 1;
        }
      }

      if (segStart < body.length) {
        pushTrimmedSegment(segments, body, bodyBaseStart, segStart, body.length, isBullet);
      }
    }

    if (nlIdx === -1) {
      break;
    }
    lineStart = nlIdx + 1;
  }

  return segments;
}

function pushTrimmedSegment(
  out: TextSegment[],
  source: string,
  baseOffset: number,
  from: number,
  to: number,
  isBullet: boolean,
): void {
  let s = from;
  let e = to;
  while (s < e && /\s/.test(source[s])) {
    s += 1;
  }
  while (e > s && /\s/.test(source[e - 1])) {
    e -= 1;
  }
  if (e > s) {
    out.push({
      text: source.slice(s, e),
      start: baseOffset + s,
      end: baseOffset + e,
      isBullet,
    });
  }
}

const GREETING_PATTERNS = [
  /^(?:hi|hello|hey|dear\s+\w+|good\s+(?:morning|afternoon|evening))[,.!\s]*(?:hope\s+you(?:'re|\s+are)\s+(?:doing\s+)?well|how\s+are\s+you)?[.!,\s]*$/i,
  /^(?:hope\s+you(?:'re|\s+are)\s+(?:doing\s+)?well|hope\s+this\s+finds\s+you\s+well)[.!,\s]*$/i,
  /^(?:thanks|thank\s+you|best|regards|cheers|warm\s+regards|sincerely)[,.!\s\w]*$/i,
  /^(?:let\s+me\s+know(?:\s+what\s+you\s+think|\s+if\s+you\s+have\s+questions)?|looking\s+forward\s+to\s+hearing\s+from\s+you)[.!,\s]*$/i,
];

export function isGreetingOrFiller(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) {
    return true;
  }
  return GREETING_PATTERNS.some((re) => re.test(cleaned));
}

/**
 * Extracts the narrowest local clause around `matchIndex` so negation or
 * deferral in one clause does not bleed into a sibling clause.
 */
function extractLocalClause(segmentText: string, matchIndex: number): string {
  const separators =
    /[,;]|\b(?:but|however|although|whereas)\b|\band\s+(?=(?:we|i|you|they|also|please|add|include|keep|make|skip|exclude|don't|do\s+not)\b)/gi;
  let clauseStart = 0;
  let clauseEnd = segmentText.length;

  let m: RegExpExecArray | null;
  while ((m = separators.exec(segmentText)) !== null) {
    const sepEnd = m.index + m[0].length;
    if (sepEnd <= matchIndex) {
      clauseStart = sepEnd;
    } else if (m.index > matchIndex) {
      clauseEnd = m.index;
      break;
    }
  }

  return segmentText.slice(clauseStart, clauseEnd);
}

function extractNarrowAndClause(clause: string, localMatchOffset: number): string {
  const andRe = /\band\b/gi;
  let start = 0;
  let end = clause.length;
  let m: RegExpExecArray | null;
  while ((m = andRe.exec(clause)) !== null) {
    const sepEnd = m.index + m[0].length;
    if (sepEnd <= localMatchOffset) {
      start = sepEnd;
    } else if (m.index > localMatchOffset) {
      end = m.index;
      break;
    }
  }
  return clause.slice(start, end);
}

const FIRM_LIMIT_EXCEPTION = /\b(?:no\s+later\s+than|not\s+later\s+than|at\s+the\s+latest|no\s+more\s+than)\b/i;
const POSITIVE_INCLUSION_EXCEPTION = /\b(?:not\s+only|not\s+just)\b/i;
const POSITIVE_REMINDER_OR_IDIOM =
  /\b(?:(?:don't|do\s+not|never|make\s+sure\s+not\s+to)\s+(?:forget|miss|skip|omit|drop|exclude|leave\s+out)|without\s+(?:a\s+)?doubt|no\s+(?:doubt|problem|worries|issue)|not\s+a\s+problem)\b/gi;
const UNCERTAINTY_PATTERN =
  /\b(?:maybe|perhaps|possibly|probably|might|could|unsure|not\s+sure|tbd|if\s+possible|if\s+budget\s+allows|thinking\s+about|optionally|around|roughly|approx(?:imately)?)\b|\b\d+\s*(?:-|to)\s*\d+\s+pages?\b/i;
const DEFERRAL_PATTERN = /\b(?:phase\s*(?:2|two)|v2|version\s*2|later\s+(?:stage|phase|on)|at\s+a\s+later(?:\s+(?:date|stage|time))?|save\s+.*\s+for\s+later|leave\s+.*\s+for\s+later|for\s+later|next\s+phase|in\s+(?:the\s+)?future|after\s+launch)\b/i;
const NEGATION_PATTERN = /\b(?:don't|do\s+not|doesn't|does\s+not|didn't|won't|will\s+not|no\s+need(?:\s+for)?|not\s+need(?:ing)?|not\s+require[sd]?|not\s+include[sd]?|not\s+(?:a|an|the|any|for)|without|skip(?:ping)?|exclude(?:d|ing)?|drop(?:ping)?|omit(?:ted|ting)?|no\s+(?:extra\s+)?)\b|\bnot\s*$/i;
const POST_NEGATION_PATTERN = /\b(?:not\s+needed|not\s+required|excluded|out\s+of\s+scope|skipped)\b/i;

/**
 * Classifies whether a matched phrase is Included, Excluded, Deferred, or Unclear.
 * Safely handles exceptions like "no later than Friday", "not only a blog",
 * "don't forget the contact form", "no problem", and "without a doubt".
 */
export function classifyPolarity(segmentText: string, matchStart: number): PolarityResult {
  const clause = extractLocalClause(segmentText, matchStart);
  const localMatchOffset = Math.max(0, matchStart - segmentText.indexOf(clause));
  const andSubClause = extractNarrowAndClause(clause, localMatchOffset);
  const beforeMatch = clause.slice(0, localMatchOffset);
  const afterMatch = clause.slice(localMatchOffset);

  if (UNCERTAINTY_PATTERN.test(andSubClause)) {
    return {
      status: 'Unclear',
      reason: 'Tentative wording ("maybe" / "might" / "if possible")',
    };
  }

  // Strip "no later than" and positive idioms like "don't forget" / "without a doubt"
  // so they never trigger deferral or false exclusion.
  const subClauseWithoutLimit = andSubClause
    .replace(FIRM_LIMIT_EXCEPTION, '')
    .replace(POSITIVE_REMINDER_OR_IDIOM, '');
  const beforeClean = beforeMatch
    .replace(FIRM_LIMIT_EXCEPTION, '')
    .replace(POSITIVE_REMINDER_OR_IDIOM, '');

  if (DEFERRAL_PATTERN.test(subClauseWithoutLimit)) {
    return {
      status: 'Confirmed',
      scopeTag: 'Deferred',
      reason: 'Deferred to a later phase',
    };
  }

  if (POSITIVE_INCLUSION_EXCEPTION.test(beforeMatch)) {
    return {
      status: 'Confirmed',
      scopeTag: 'Included',
      reason: 'Explicitly included ("not only" / "not just")',
    };
  }

  if (
    NEGATION_PATTERN.test(beforeClean) ||
    /\bno\s*$/i.test(beforeClean) ||
    POST_NEGATION_PATTERN.test(afterMatch)
  ) {
    return {
      status: 'Confirmed',
      scopeTag: 'Excluded',
      reason: 'Explicitly excluded by client',
    };
  }

  return {
    status: 'Confirmed',
    scopeTag: 'Included',
  };
}

export const SITE_GOAL_DEFS: FeatureDef[] = [
  {
    key: 'site_ecommerce',
    label: 'Online store / e-commerce website',
    checklistText: 'Set up core online store website structure',
    cardId: 'goal',
    pattern:
      /\b(?:e-?commerce(?:\s+(?:site|website|store|shop))?|online\s+(?:store|shop)|web\s+shop|shop(?:ping)?\s+site)\b|(?<!app\s|play\s)\b(?:shop|store)\b(?!\s+(?:hours|address|location|locations))\b/i,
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
    key: 'site_website',
    label: 'Website',
    checklistText: 'Build website structure',
    cardId: 'goal',
    pattern: /\b(?:web\s*site|site|web\s+app|portal)\b/i,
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
    pattern: /\b(?:payments?|checkout|stripe|razorpay|paypal|shopping\s+cart|cart)\b/i,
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
    pattern: /\b(?:multi[\s-]?lingual|spanish|french|german|hindi|kannada|arabic|translations?)\b/i,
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
];

export interface ExtractedPageMatch {
  label: string;
  quote: string;
  key: string;
  index: number;
}

const SINGLE_PAGE_WORDS =
  /\b(home\s*page|home|about\s+us|about|services?|pricing|contact(?:\s+us)?|faq|testimonials?|menu|catalog|products?|team|careers?)\b(?:\s+pages?)?/gi;

/**
 * Extracts page names only when context clearly indicates website pages
 * (explicit "page/pages" mention, "homepage", or capitalized multi-page list),
 * avoiding ordinary English phrases like "small team" or "about our services".
 */
export function extractNamedPages(segmentText: string): ExtractedPageMatch[] {
  const hasExplicitPagesContext = /\bpages?\b|\bhomepage\b/i.test(segmentText);
  const results: ExtractedPageMatch[] = [];
  const rawMatches: Array<{ raw: string; word: string; index: number; hasPageSuffix: boolean }> = [];

  SINGLE_PAGE_WORDS.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SINGLE_PAGE_WORDS.exec(segmentText)) !== null) {
    const raw = m[0].replace(/^[\s.,;:!?-]+|[\s.,;:!?-]+$/g, '');
    const word = m[1].trim();
    const after = segmentText.slice(m.index + m[0].length);
    const before = segmentText.slice(Math.max(0, m.index - 12), m.index);

    if (/^contact$/i.test(word) && /^\s+(?:form|me|us|you)\b/i.test(after)) {
      continue;
    }
    if (/^contact\s+us$/i.test(word) && /^\s+(?:at|on|by)\b/i.test(after)) {
      continue;
    }
    if (/^about$/i.test(word) && /^\s+(?:our|the|my|your|this|that|it|\d+)\b/i.test(after)) {
      continue;
    }
    if (/^team$/i.test(word) && /\b(?:our|my|the|small|a)\s+$/i.test(before)) {
      continue;
    }
    if (/^services?$/i.test(word) && /\b(?:our|your|their)\s+$/i.test(before) && !hasExplicitPagesContext) {
      continue;
    }

    rawMatches.push({
      raw,
      word,
      index: m.index,
      hasPageSuffix: /\bpages?$/i.test(raw) || /^home\s*page$/i.test(word),
    });
  }

  const capitalizedHits = rawMatches.filter((r) => /^[A-Z]/.test(r.word)).length;

  for (const hit of rawMatches) {
    const isExplicit =
      hit.hasPageSuffix ||
      hasExplicitPagesContext ||
      /^faq$/i.test(hit.word) ||
      /^about\s+us$/i.test(hit.word) ||
      (capitalizedHits >= 2 && /^[A-Z]/.test(hit.word));

    if (!isExplicit) {
      continue;
    }

    const cleanName = hit.word.replace(/\s+page$/i, '').trim();
    const label = `${cleanName[0].toUpperCase()}${cleanName.slice(1).toLowerCase()} page`;
    results.push({
      label,
      quote: hit.raw,
      key: `page:${cleanName.toLowerCase()}`,
      index: hit.index,
    });
  }

  return results;
}

export const PAGE_COUNT_PATTERN =
  /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|single)\s*(?:-|\s+to\s+\d+\s+)?pages?\b|\b(\d+)\s*-?\s*page\s+(?:site|website|app)\b|\b(?:single|one)[\s-]page\b/i;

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
    cardId: 'pages',
    questionPrompt: 'When you say "simple", how many pages and sections do you expect?',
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
];

export const EXPLICIT_DATE_PATTERN =
  /\b(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:,?\s+\d{4})?|\d{4}-\d{2}-\d{2}|(?:0?[1-9]|[12]\d|3[01])\/(?:0?[1-9]|1[0-2])\/\d{2,4})\b/i;

export const UNCLEAR_ASSET_PATTERN =
  /\b(?:logo|branding|brand\s+assets?|photos?|images?|copy|text|content)\b/i;

export const RELATIVE_DEADLINE_PATTERN =
  /\b(?:(?:no\s+later\s+than|not\s+later\s+than|by|before|on)\s+(?:(?:this|next)\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|(?:the\s+)?(?:[12]?\d|3[01])(?:st|nd|rd|th))|(?:this|next)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:no\s+later\s+than|within|in)\s+\d+\s+(?:days?|weeks?|months?)|end\s+of\s+(?:this\s+|next\s+)?(?:week|month)|next\s+week|this\s+week|tomorrow)\b/i;

export const WEEKDAY_ONLY_PATTERN =
  /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;

export const CLIENT_CONTENT_OWNER_PATTERN =
  /\b(?:(?:we|i)(?:'ll|\s+will|\s+can)?\s+(?:provide|send|supply|share|write|give)|client\s+(?:provides?|sends?|supplies|writes?)|we\s+(?:already\s+)?have\s+(?:the\s+)?(?:copy|text|content|photos|images|logo)|all\s+(?:text|copy|content|photos|images)\s+(?:are\s+)?ready)\b/i;

export const BUILDER_CONTENT_OWNER_PATTERN =
  /\b(?:you(?:'ll|\s+will)?\s+(?:write|create|provide|source)|need\s+you\s+to\s+(?:write|create|source)|write\s+(?:the\s+)?(?:copy|text|content)\s+for\s+us|use\s+stock\s+photos|copywriting\s+included)\b/i;

export const PASSIVE_MISSING_OWNER_PATTERN =
  /\b(?:photos?|images?|assets?|text|copy|content|logo|branding)\s+(?:will\s+be|need\s+to\s+be|needs\s+to\s+be|are\s+to\s+be|should\s+be)\s+(?:uploaded|added|provided|sent|written|updated|created|shared)\b/i;

export const DONE_CRITERIA_PATTERN =
  /\b(?:live\s+on\s+(?:our|your|the|client'?s?)?\s*(?:domain|server|host|hosting|vercel|netlify|github)|deployed(?:\s+to|\s+on)?|launch(?:ed)?\s+on\s+(?:our|your|the|client'?s?)?\s*(?:domain|server|host|hosting|vercel|netlify)|hand(?:off|over)|source\s+code|zip\s+file|figma\s+file|revision\s+rounds?|revisions?\s+included|acceptance\s+(?:criteria|testing)|final\s+sign[\s-]?off|definition\s+of\s+done|vercel|netlify|github\s+pages|our\s+domain)\b/i;

export const BUDGET_PATTERN =
  /(?:\$|₹|€|£)\s*\d[\d,]*(?:\.\d+)?(?:\s*[kKmM])?|\b\d[\d,]*(?:\.\d+)?\s*(?:usd|inr|eur|gbp|rs|rupees|dollars)\b|\bbudget(?:\s+is|\s+around|\s+of)?\s+(?:max\s+|under\s+)?(?:\$|₹|€|£)?\d[\d,]*/i;
