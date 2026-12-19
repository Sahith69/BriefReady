import { MONTH_PATTERN, WEEKDAY_PATTERN } from './polarity.ts';

export const EXPLICIT_DATE_PATTERN = new RegExp(
  `\\b(?:${MONTH_PATTERN}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|\\d{1,2}(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MONTH_PATTERN}(?:,?\\s+\\d{4})?|\\d{4}-\\d{2}-\\d{2})\\b|(?<![\\d/])\\b\\d{1,2}/\\d{1,2}/(?:(?:19|20)\\d{2}|\\d{2})\\b(?![\\d/])`,
  'i',
);

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const MONTH_INDEX_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const ISO_DATE_EXACT = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLASH_DATE_EXACT = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;
const MONTH_FIRST_EXACT = new RegExp(
  `^(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?$`,
  'i',
);
const DAY_FIRST_EXACT = new RegExp(
  `^(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+(${MONTH_PATTERN})(?:,?\\s+(\\d{4}))?$`,
  'i',
);

export interface ExplicitDateInspection {
  isValid: boolean;
  isAmbiguousOrder: boolean;
  isPast: boolean;
  reason?: string;
  canonicalDate?: string;
}

function toCanonicalIsoDate(year: number | undefined, month: number, day: number): string {
  return `${String(year ?? 0).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDays = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= maxDays;
}

function isStrictlyPastDate(
  year: number,
  month: number,
  day: number,
  today: { year: number; month: number; day: number },
): boolean {
  if (year !== today.year) {
    return year < today.year;
  }
  if (month !== today.month) {
    return month < today.month;
  }
  return day < today.day;
}

function resolveTwoDigitYear(yy: number, currentYear: number): number {
  const pivot = (currentYear % 100) + 20;
  return yy <= pivot ? 2000 + yy : 1900 + yy;
}

function formatDmyDate(year: number, month: number, day: number): string {
  return `${day} ${SHORT_MONTH_NAMES[month - 1]} ${year}`;
}

function formatMdyDate(year: number, month: number, day: number): string {
  return `${SHORT_MONTH_NAMES[month - 1]} ${day}, ${year}`;
}

/**
 * Validates calendar legality, DD/MM vs MM/DD ambiguity, and whether an explicit
 * year resolves to a date strictly in the past relative to `referenceDate`.
 */
export function inspectExplicitDate(
  dateText: string,
  referenceDate: Date = new Date(),
): ExplicitDateInspection {
  const trimmed = dateText.trim();
  const today = {
    year: referenceDate.getFullYear(),
    month: referenceDate.getMonth() + 1,
    day: referenceDate.getDate(),
  };

  const isoMatch = ISO_DATE_EXACT.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return {
        isValid: false,
        isAmbiguousOrder: false,
        isPast: false,
        reason: 'not a valid calendar date',
      };
    }
    const canonicalDate = toCanonicalIsoDate(year, month, day);
    if (isStrictlyPastDate(year, month, day, today)) {
      return {
        isValid: true,
        isAmbiguousOrder: false,
        isPast: true,
        reason: `${formatMdyDate(year, month, day)} is in the past`,
        canonicalDate,
      };
    }
    return { isValid: true, isAmbiguousOrder: false, isPast: false, canonicalDate };
  }

  const slashMatch = SLASH_DATE_EXACT.exec(trimmed);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const year =
      slashMatch[3].length === 4
        ? Number(slashMatch[3])
        : resolveTwoDigitYear(Number(slashMatch[3]), today.year);

    const dmyValid = isValidCalendarDate(year, b, a);
    const mdyValid = isValidCalendarDate(year, a, b);

    if (!dmyValid && !mdyValid) {
      return {
        isValid: false,
        isAmbiguousOrder: false,
        isPast: false,
        reason: 'not a valid calendar date',
      };
    }

    if (dmyValid && mdyValid && a !== b) {
      const dmyLabel = formatDmyDate(year, b, a);
      const mdyLabel = formatMdyDate(year, a, b);
      const isPast =
        isStrictlyPastDate(year, b, a, today) &&
        isStrictlyPastDate(year, a, b, today);
      return {
        isValid: true,
        isAmbiguousOrder: true,
        isPast,
        reason: isPast
          ? `in the past: ${dmyLabel} or ${mdyLabel}, and DD/MM vs MM/DD format is ambiguous`
          : `DD/MM vs MM/DD format is ambiguous: ${dmyLabel} vs ${mdyLabel}`,
      };
    }

    const [month, day] = dmyValid ? [b, a] : [a, b];
    const isPast = isStrictlyPastDate(year, month, day, today);
    const canonicalDate = toCanonicalIsoDate(year, month, day);
    return {
      isValid: true,
      isAmbiguousOrder: false,
      isPast,
      reason: isPast ? `${formatMdyDate(year, month, day)} is in the past` : undefined,
      canonicalDate,
    };
  }

  const monthFirstMatch = MONTH_FIRST_EXACT.exec(trimmed);
  const dayFirstMatch = monthFirstMatch ? null : DAY_FIRST_EXACT.exec(trimmed);
  if (monthFirstMatch || dayFirstMatch) {
    const rawMonth = monthFirstMatch ? monthFirstMatch[1] : dayFirstMatch![2];
    const rawDay = monthFirstMatch ? monthFirstMatch[2] : dayFirstMatch![1];
    const rawYear = monthFirstMatch ? monthFirstMatch[3] : dayFirstMatch![3];
    const month = MONTH_INDEX_MAP[rawMonth.slice(0, 3).toLowerCase()];
    const day = Number(rawDay);
    const explicitYear = rawYear ? Number(rawYear) : undefined;

    if (!month || !isValidCalendarDate(explicitYear ?? 2024, month, day)) {
      return {
        isValid: false,
        isAmbiguousOrder: false,
        isPast: false,
        reason: 'not a valid calendar date',
      };
    }

    const canonicalDate = toCanonicalIsoDate(explicitYear, month, day);
    if (
      explicitYear !== undefined &&
      isStrictlyPastDate(explicitYear, month, day, today)
    ) {
      return {
        isValid: true,
        isAmbiguousOrder: false,
        isPast: true,
        reason: `${formatMdyDate(explicitYear, month, day)} is in the past`,
        canonicalDate,
      };
    }

    return { isValid: true, isAmbiguousOrder: false, isPast: false, canonicalDate };
  }

  return { isValid: true, isAmbiguousOrder: false, isPast: false };
}

// --- Relative deadlines ---
const DEADLINE_BY_DAY_OR_ORDINAL =
  `(?:no\\s+later\\s+than|not\\s+later\\s+than|by|before|on)\\s+(?:(?:this|next)\\s+)?(?:${WEEKDAY_PATTERN}|(?:the\\s+)?(?:[12]?\\d|3[01])(?:st|nd|rd|th))`;
const DEADLINE_THIS_NEXT_WEEKDAY = `(?:this|next)\\s+${WEEKDAY_PATTERN}`;
const DEADLINE_DURATION =
  '(?:no\\s+later\\s+than|within|in\\s+under|inside|in|under|over\\s+(?:the\\s+)?next|(?:timeline|deadline|turnaround|launch)\\s+(?:of|is|within|in))\\s+(?:(?:like|about|around|approx(?:imately)?|roughly)\\s+)?(?:\\*\\*|__|\\*)?\\d+(?:\\s+(?:working|business|calendar))?\\s+(?:days?|weeks?|months?)(?:\\*\\*|__|\\*)?';
const DEADLINE_HYPHEN_WINDOW = '\\d+-(?:day|week|month)\\s+(?:timeline|deadline|turnaround|window)';
const DEADLINE_PERIOD =
  '(?:end\\s+of\\s+(?:(?:this|next|the)\\s+)?(?:week|month|quarter)|(?:next|this)\\s+(?:week|month|quarter)|(?:early|mid|late)\\s+(?:spring|summer|fall|autumn|winter|next\\s+(?:year|month|quarter))|Q[1-4]\\s+(?:20\\d{2}|next\\s+year)|tomorrow)';

export const RELATIVE_DEADLINE_PATTERN = new RegExp(
  `\\b(?:${[
    DEADLINE_BY_DAY_OR_ORDINAL,
    DEADLINE_THIS_NEXT_WEEKDAY,
    DEADLINE_DURATION,
    DEADLINE_HYPHEN_WINDOW,
    DEADLINE_PERIOD,
  ].join('|')})\\b`,
  'i',
);

export const WEEKDAY_ONLY_PATTERN = new RegExp(`\\b${WEEKDAY_PATTERN}\\b`, 'i');

// --- Content & asset ownership ---
const CONTENT_OBJECT_PATTERN =
  '(?:copy(?:writing)?|text|content|wording|descriptions?|photos?|photographs?|images?|pictures?|logos?|assets?|branding(?:\\s+materials?)?|materials?|media|files?|brand\\s+(?:colou?rs?|story|info(?:rmation)?))';

const CLIENT_PROVIDE_VERB = [
  'be\\s+responsible\\s+for\\s+(?:providing|sending|supplying|sharing|writing|uploading|preparing)',
  'responsible\\s+for\\s+(?:providing|sending|supplying|sharing|writing|uploading|preparing)',
  '(?:providing|sending|supplying|sharing|writing|giving|uploading|preparing)',
  '(?:provide|send|supply|share|write|give|upload|prepare|handle)',
].join('|');

const CLIENT_ACTIVE_PROVIDE =
  `(?:we|i)(?:'ll|'m|'re|\\s+(?:will|can|am|are))?\\s+(?:${CLIENT_PROVIDE_VERB})(?:\\s+(?:you|us)\\s+with)?(?=\\s*:|\\s+(?:(?:all|the|our|some|my|existing|required)\\s+)*(?:[a-z,]+\\s+){0,3}${CONTENT_OBJECT_PATTERN}\\b)`;
const CLIENT_PASSIVE_PROVIDE =
  `${CONTENT_OBJECT_PATTERN}\\b[^.!?;\\n]{0,60}?\\b(?:will\\s+be|are)\\s+(?:provided|sent|supplied|uploaded|shared)\\s+by\\s+(?:us|me|the\\s+client)`;
const CLIENT_EXPLICIT_LABEL =
  'client\\s+(?:provides?|sends?|supplies|writes?|uploads?|is\\s+responsible\\s+for\\s+(?:providing|content|assets))';
const CLIENT_ALREADY_HAS =
  `we\\s+(?:already\\s+)?have\\s+(?:the\\s+)?(?:[a-z]+\\s+){0,2}${CONTENT_OBJECT_PATTERN}|all\\s+(?:[a-z]+\\s+){0,2}${CONTENT_OBJECT_PATTERN}\\s+(?:are\\s+)?ready`;

export const CLIENT_CONTENT_OWNER_PATTERN = new RegExp(
  `\\b(?:${[
    CLIENT_ACTIVE_PROVIDE,
    CLIENT_PASSIVE_PROVIDE,
    CLIENT_EXPLICIT_LABEL,
    CLIENT_ALREADY_HAS,
  ].join('|')})\\b`,
  'i',
);

const BUILDER_WILL_PROVIDE =
  `(?:you(?:'ll|\\s+will)?|(?:your|the)\\s+team(?:\\s+will)?)\\s+(?:write|create|provide|source|handle)\\s+(?:(?:all|the|our)\\s+)?${CONTENT_OBJECT_PATTERN}`;
const BUILDER_REQUESTED_TO_PROVIDE =
  `(?:need|want|expect)\\s+(?:you|your\\s+team)\\s+to\\s+(?:write|create|source|provide|handle)\\s+(?:(?:all|the|our)\\s+)?${CONTENT_OBJECT_PATTERN}`;
const BUILDER_COPY_PHRASES =
  'write\\s+(?:the\\s+)?(?:copy|text|content)\\s+for\\s+us|use\\s+stock\\s+photos|copywriting\\s+included';

export const BUILDER_CONTENT_OWNER_PATTERN = new RegExp(
  `\\b(?:${[BUILDER_WILL_PROVIDE, BUILDER_REQUESTED_TO_PROVIDE, BUILDER_COPY_PHRASES].join('|')})\\b`,
  'i',
);

export const UNCLEAR_ASSET_PATTERN =
  /\b(?:branding|brand\s+assets?|photos?|images?|copy|text|content)\b/i;

export const PASSIVE_MISSING_OWNER_PATTERN =
  /\b(?:photos?|images?|assets?|text|copy|content|logo|branding)\s+(?:will\s+be|need\s+to\s+be|needs\s+to\s+be|are\s+to\s+be|should\s+be)\s+(?:uploaded|added|provided|sent|written|updated|created|shared)\b|\b(?:photos?|images?|assets?|text|copy|content|logo|branding)\s+(?:is|are)\s+not\s+ready\b/i;

// --- Definition of done ---
const HOST_TARGETS = '(?:domain|server|host|hosting|vercel|netlify|github|aws)';
const DONE_CRITERIA_PARTS = [
  `live\\s+on\\s+(?:(?:our|your|the|client'?s?)\\s+)?${HOST_TARGETS}`,
  'go[\\s-]?live\\s+on',
  'deployed(?:\\s+(?:to|on))?',
  `launch(?:ed)?\\s+on\\s+(?:(?:our|your|the|client'?s?)\\s+)?${HOST_TARGETS}`,
  'staging\\s+(?:link|site|url)',
  'play\\s+store|app\\s+store',
  'hand(?:off|over)|source\\s+code|zip\\s+file|figma\\s+file',
  'revision\\s+rounds?|revisions?\\s+included',
  'acceptance\\s+(?:criteria|testing)|final\\s+sign[\\s-]?off|definition\\s+of\\s+done',
  'vercel|netlify|github\\s+(?:pages|repo)|our\\s+domain',
];
export const DONE_CRITERIA_PATTERN = new RegExp(`\\b(?:${DONE_CRITERIA_PARTS.join('|')})\\b`, 'i');

// --- Budget extraction (composed from readable fragments) ---
const BUDGET_SYMBOL = '(?:\\$|₹|€|£)';
const BUDGET_WORD_CURRENCY = '(?:usd|inr|eur|gbp|rs\\.?|rupees|dollars)';
const BUDGET_NUMBER_OR_RANGE = '(?<![\\d,])\\d+(?:,\\d+)*(?:\\.\\d+)?(?:\\s*-\\s*\\d+(?:,\\d+)*(?:\\.\\d+)?)?';
const BUDGET_MAGNITUDE = '(?:\\s*[kKmM]\\b)?';
const BUDGET_APPROX_QUAL = '(?:around|approx(?:imately)?|roughly)';
const BUDGET_HINGLISH_APPROX = '(?:\\s+ke\\s+aas[- ]?paas)?';

const BUDGET_PARTS = [
  // "budget (is/around/of/roughly/approx) (max/under) ₹40,000 / 18k ke aas-paas"
  `\\bbudget(?:\\s+(?:is|of|${BUDGET_APPROX_QUAL}))?(?:\\s+(?:max|under))?\\s+(?:${BUDGET_SYMBOL}|rs\\.?\\s+|inr\\s+|usd\\s+)?${BUDGET_NUMBER_OR_RANGE}${BUDGET_MAGNITUDE}(?:\\s*${BUDGET_WORD_CURRENCY}\\b)?${BUDGET_HINGLISH_APPROX}`,
  // "₹40,000 / $3,000 max / €10-12k ke aas-paas"
  `${BUDGET_SYMBOL}\\s*${BUDGET_NUMBER_OR_RANGE}${BUDGET_MAGNITUDE}${BUDGET_HINGLISH_APPROX}`,
  // "35,000 rupees / 30000 INR"
  `(?<![\\d,])\\b\\d+(?:,\\d+)*(?:\\.\\d+)?\\s*(?:usd|inr|eur|gbp|rs|rupees|dollars)\\b${BUDGET_HINGLISH_APPROX}`,
  // "max/around/roughly/under 10-12k (around/roughly) (ke aas-paas)"
  `\\b(?:max(?:imum)?|${BUDGET_APPROX_QUAL}|under|upto|up\\s+to)\\s+${BUDGET_SYMBOL}?${BUDGET_NUMBER_OR_RANGE}\\s*[kKmM]\\b(?:\\s+${BUDGET_APPROX_QUAL})?${BUDGET_HINGLISH_APPROX}`,
  // Bare range with magnitude: "10-12k (around/roughly/max)" — reject non-currency counts (50k visitors, 2M views)
  `${BUDGET_SYMBOL}?${BUDGET_NUMBER_OR_RANGE}\\s*[kKmM]\\b(?!\\s+(?:monthly\\s+|daily\\s+|annual\\s+|active\\s+|total\\s+|new\\s+)?(?:visitors?|users?|subscribers?|followers?|views?|items?|products?|pages?|skus?|rows?|records?|orders?|downloads?|emails?|messages?|requests?|hits?|leads?|members?|customers?|clicks?|impressions?))\\b(?:\\s+(?:${BUDGET_APPROX_QUAL}|max))?`,
];
export const BUDGET_PATTERN = new RegExp(BUDGET_PARTS.join('|'), 'i');

const SPOKEN_UNITS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const SPOKEN_TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SPOKEN_WORD_LIST =
  '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakh|lakhs|lac|lacs)';
const SPOKEN_BUDGET_RE = new RegExp(
  `\\b(${SPOKEN_WORD_LIST}(?:[\\s-]+${SPOKEN_WORD_LIST}){0,5})\\s+(dollars?|usd|rupees?|inr|euros?|eur|pounds?|gbp)\\b`,
  'i',
);

export function extractSpokenBudget(
  text: string,
): { quote: string; amount: number; currency: string; ambiguous: boolean } | null {
  const m = SPOKEN_BUDGET_RE.exec(text);
  if (!m) {
    return null;
  }
  const numPhrase = m[1].toLowerCase().trim();
  const tokens = numPhrase.split(/[\s-]+/).filter(Boolean);
  let total = 0;
  let current = 0;
  for (const tok of tokens) {
    if (tok in SPOKEN_UNITS) {
      current += SPOKEN_UNITS[tok];
    } else if (tok in SPOKEN_TENS) {
      current += SPOKEN_TENS[tok];
    } else if (tok === 'hundred') {
      current = (current || 1) * 100;
    } else if (tok === 'thousand') {
      total += (current || 1) * 1000;
      current = 0;
    } else if (tok === 'lakh' || tok === 'lakhs' || tok === 'lac' || tok === 'lacs') {
      total += (current || 1) * 100_000;
      current = 0;
    }
  }
  total += current;
  if (total <= 0) {
    return null;
  }
  const leftWindow = text.slice(Math.max(0, m.index - 24), m.index);
  const ambiguous = /\b(?:around|roughly|approx(?:imately)?|maybe|few|several|between|or)\b/i.test(
    leftWindow,
  );
  return {
    quote: m[0],
    amount: total,
    currency: m[2].toUpperCase(),
    ambiguous,
  };
}

