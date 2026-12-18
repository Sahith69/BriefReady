import type { ClauseFlags } from './types.ts';

/**
 * Hinglish Layer A: fail-closed clause-level detector.
 * Identifies Hinglish / code-switched clauses using unambiguous function words,
 * markers, and Devanagari tokens so Hinglish negations never misclassify as
 * confirmed English inclusions.
 */

export const HINGLISH_UNVERIFIED_REASON =
  'Hinglish detected: confirm this one manually';

export interface HinglishPolarityResult {
  status: 'Confirmed';
  scopeTag: 'Included' | 'Excluded' | 'Deferred';
  reason?: string;
}

const HINGLISH_VARIANT_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/नहीं|नही/g, 'nahi'],
  [/चाहिए|चाहिये/g, 'chahiye'],
  [/मत/g, 'mat'],
  [/रखना/g, 'rakhna'],
  [/डालना/g, 'daalna'],
  [/बिल्कुल/g, 'bilkul'],
  [/और/g, 'aur'],
  [/या/g, 'ya'],
  [/अभी/g, 'abhi'],
  [/बाद/g, 'baad'],
  [/में/g, 'mein'],
  [/करो/g, 'karo'],
  [/बनाओ/g, 'banao'],
  [/\b(?:nahin|nai|nhi|nahee)\b/g, 'nahi'],
  [/\b(?:chahie|chaiye|chahiye|chaahiye)\b/g, 'chahiye'],
  [/\brakhnaa\b/g, 'rakhna'],
  [/\b(?:daalana|dalna)\b/g, 'daalna'],
  [/\b(?:daalo|dalo)\b/g, 'daalo'],
  [/\bbanaao\b/g, 'banao'],
  [/\bhumko\b/g, 'humein'],
];

// Regular Hindi verb families covered via patterns rather than listing every conjugation separately
// Note: 'banana' ("to make" / English fruit) is kept out of unique particles and handled in weak/grammar context.
const HINGLISH_VERB_FAMILY_PATTERNS: ReadonlyArray<RegExp> = [
  /^kar(?:na|ni|ne|o|ein|enge|ega|unga|ungi|oon)$/,
  /^rakh(?:na|ni|ne|o|ein|enge|unga|ungi)$/,
  /^daal(?:na|ni|ne|o|ein|enge|unga|ungi)$/,
  /^bana(?:o|enge|wa(?:na|ni|ne|o|yenge|ya|ye|yi))$/,
  /^lag(?:ana|ani|ane|ao|enge|ega)$/,
  /^bhej(?:na|ni|ne|o|enge|ega|a)$/,
];

// Weak Hinglish words that collide with English tokens ("me", "do", "ho", "hai", "to", "se", "banana"):
// counted only when paired with at least one non-colliding Hinglish token or structural pattern.
const COLLIDING_HINGLISH_WORDS = new Set(['me', 'do', 'ho', 'hai', 'to', 'se', 'banana']);

// Structural non-colliding Hinglish words scored when >= 2 appear (or >= 1 paired with a weak signal).
// Discourse marker `matlab` alone stays 1 point so English sentences with a single discourse word don't false-trigger.
const HINGLISH_FUNCTION_WORDS = new Set([
  'aur',
  'nahi',
  'chahiye',
  'hain',
  'ka',
  'ki',
  'ke',
  'ko',
  'mein',
  'bhi',
  'toh',
  'ya',
  'lekin',
  'magar',
  'abhi',
  'baad',
  'zarurat',
  'jaruri',
  'wala',
  'wali',
  'hum',
  'hume',
  'humein',
  'mujhe',
  'aap',
  'aapko',
  'bilkul',
  'sirf',
  'pehle',
  'fir',
  'phir',
  'thoda',
  'kuch',
  'sab',
  'matlab',
  'isse',
  'iske',
  'uske',
  'jaisa',
  'aisa',
  'zyada',
  'baaki',
  'chhota',
  'bhai',
  'yaar',
  'bas',
  'kyunki',
  'jisme',
  'uspe',
  'isme',
  'hona',
  'sakein',
  'chalu',
  'band',
  'pakka',
  'milte',
  'diya',
  'chahte',
  'andar',
]);

// Single unambiguous Hinglish tokens that do not collide with standard English prose
const UNIQUE_HINGLISH_PARTICLES = new Set([
  'nahi',
  'chahiye',
  'humein',
  'hume',
  'mujhe',
  'aapko',
  'bilkul',
  'zarurat',
  'jaruri',
  'mein',
  'kuch',
  'pehle',
  'sirf',
  'toh',
  'jisme',
  'uspe',
  'sakein',
]);

const STRONG_HINGLISH_MARKERS =
  /\bnahi\s+(?:chahiye|karna|karni|karne|banana|rakhna|daalna|lagana|chahte|hona)\b|\bmat\s+(?:rakhna|daalna|banao|karo|lagana|daalo|do)\b|\bbilkul\s+nahi\b|\b(?:hata|nikal)\s+do\b|\bskip\s+karo\b|\bzarurat\s+nahi\b|\bband\s+(?:karo|rakho|rakhna)\b|\babhi\s+(?:nahi|skip|mat)\b/i;

const STRUCTURAL_HINGLISH_GRAMMAR =
  /\b(?:ke\s+(?:andar|baad|liye|saath|bina)|(?:kar(?:na|ni|ne)|banana|rakhna|daalna|lagana|hona|banwana|banwani)\s+(?:hai|hain|tha|chahiye))\b/i;

export function normalizeHinglishClause(input: string): string {
  let out = input.toLowerCase().replace(/(.)\1{2,}/g, '$1$1');
  for (const [pattern, replacement] of HINGLISH_VARIANT_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inspectHinglishClause(clause: string): ClauseFlags {
  const norm = normalizeHinglishClause(clause);
  if (!norm) {
    return {
      hinglish: false,
      hinglishScore: 0,
      hinglishMarkers: [],
    };
  }
  const tokens = norm.split(' ');
  const matchedMarkers = new Set<string>();
  const strongMatch = STRONG_HINGLISH_MARKERS.exec(norm);
  if (strongMatch) {
    matchedMarkers.add(strongMatch[0]);
  }
  const grammarMatch = STRUCTURAL_HINGLISH_GRAMMAR.exec(norm);
  if (grammarMatch) {
    matchedMarkers.add(grammarMatch[0]);
  }

  let strongTokenCount = 0;
  let weakTokenCount = 0;
  let hasUniqueParticle = false;

  for (const tok of tokens) {
    const isVerbFamily = HINGLISH_VERB_FAMILY_PATTERNS.some((re) => re.test(tok));
    if (UNIQUE_HINGLISH_PARTICLES.has(tok) || isVerbFamily) {
      hasUniqueParticle = true;
      strongTokenCount += 1;
      matchedMarkers.add(tok);
      continue;
    }
    if (HINGLISH_FUNCTION_WORDS.has(tok)) {
      strongTokenCount += 1;
      matchedMarkers.add(tok);
      continue;
    }
    if (COLLIDING_HINGLISH_WORDS.has(tok)) {
      weakTokenCount += 1;
      matchedMarkers.add(tok);
    }
  }

  const hinglish =
    Boolean(strongMatch) ||
    Boolean(grammarMatch) ||
    hasUniqueParticle ||
    strongTokenCount >= 2 ||
    (strongTokenCount >= 1 && weakTokenCount >= 1);

  const rawScore = strongTokenCount + (strongTokenCount >= 1 || strongMatch || grammarMatch ? weakTokenCount : 0);
  const hinglishScore = hinglish ? Math.max(2, rawScore) : strongTokenCount;

  return {
    hinglish,
    hinglishScore,
    hinglishMarkers: Array.from(matchedMarkers),
  };
}

export function hinglishScore(clause: string): number {
  return inspectHinglishClause(clause).hinglishScore;
}

/**
 * Returns true if the clause contains unambiguous Hinglish grammar or >= 2
 * Hinglish function words (at clause scope so adjacent English remains intact).
 */
export function isHinglishClause(clause: string): boolean {
  return inspectHinglishClause(clause).hinglish;
}

const HINGLISH_UNCERTAIN_GUARD =
  /\b(?:shayad|shaayad|pata\s+nahi|ya\s+nahi|maybe|perhaps|possibly|probably|might|unsure|not\s+sure|tbd|if\s+possible)\b/i;

const HINGLISH_DEFER_PREDS: ReadonlyArray<RegExp> = [
  /\babhi\s+(?:nahi|skip|mat|rehne\s+do|chhod\s+do)\b/i,
  /\b(?:baad|later)\s+(?:mein|me)\b/i,
  /\bphase\s*2\s*(?:mein|me|ke\s+liye)\b/i,
  /\bnext\s+(?:phase|version)\s*(?:mein|me)\b/i,
];

const HINGLISH_EXCLUDE_PREDS: ReadonlyArray<RegExp> = [
  /\bnahi\s+(?:chahiye|karna|karni|karne|banana|banwana|rakhna|daalna|lagana|chahte|hona)\b/i,
  /\bmat\s+(?:rakhna|daalna|banao|banana|karo|karna|lagana|daalo|do)\b/i,
  /\bbilkul\s+nahi\b/i,
  /\b(?:hata|nikal|rehne|chhod)\s+do\b/i,
  /\bskip\s+kar(?:o|na|ni|ne|enge)?\b/i,
  /\bzarurat\s+nahi\b/i,
  /\bband\s+(?:karo|karna|rakho|rakhna)\b/i,
  /\bnahi\s*$/i,
  /^(?:no|without|exclude|avoid)\b/i,
];

const HINGLISH_INCLUDE_PREDS: ReadonlyArray<RegExp> = [
  /\bchahiye\b/i,
  /\b(?:add|include|enable|build|make)\s+kar(?:o|na|ni|ne|ein|enge|unga|ungi|oon)?\b/i,
  /\b(?:add|include|daal|bana|laga)\s+(?:hi\s+)?do\b/i,
  /\b(?:banao|banana|banani|banwana|banwani|rakhna|rakho|daalna|daalo|lagana|lagao)\b/i,
  /\b(?:chalu|on)\s+kar(?:o|na|ni|ne)\b/i,
];

/**
 * Hinglish Layer B: parses clear SOV deferral, exclusion, and inclusion predicates
 * on verified Hinglish clauses. Returns null when uncertain/unknown so Layer A
 * fails closed to `Unclear`.
 */
export function classifyHinglishPolarity(clause: string): HinglishPolarityResult | null {
  const rawTrimmed = clause.trim();
  const c = normalizeHinglishClause(rawTrimmed);
  if (!c) {
    return null;
  }

  // Uncertain phrasing or open question ("Blog ka kya scene hai?", "Blog shayad chahiye")
  // must stay Unclear rather than getting forced to Included or Excluded.
  if (/[?]\s*$/.test(rawTrimmed) || HINGLISH_UNCERTAIN_GUARD.test(c)) {
    return null;
  }

  // Order matters: Deferral > Exclusion > Inclusion
  if (HINGLISH_DEFER_PREDS.some((re) => re.test(c))) {
    return {
      status: 'Confirmed',
      scopeTag: 'Deferred',
      reason: 'Deferred to a later phase',
    };
  }
  if (HINGLISH_EXCLUDE_PREDS.some((re) => re.test(c))) {
    return {
      status: 'Confirmed',
      scopeTag: 'Excluded',
      reason: 'Explicitly excluded by client',
    };
  }
  if (HINGLISH_INCLUDE_PREDS.some((re) => re.test(c))) {
    return {
      status: 'Confirmed',
      scopeTag: 'Included',
    };
  }

  return null;
}
