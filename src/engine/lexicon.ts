import { LEXICON_FEATURE_DEFS } from './lexiconData/features.ts';
import { LEXICON_GOAL_DEFS } from './lexiconData/goals.ts';
import { LEXICON_VAGUE_DEFS } from './lexiconData/vague.ts';

export { LEXICON_FEATURE_DEFS, LEXICON_GOAL_DEFS, LEXICON_VAGUE_DEFS };

import type { CardId } from './types.ts';

export interface LexiconGoalDef {
  key: string;
  label: string;
  checklistText: string;
  cardId: 'goal';
  phrases: string[];
}

export interface LexiconFeatureDef {
  key: string;
  label: string;
  checklistText: string;
  cardId: 'features';
  phrases: string[];
}

export interface LexiconVagueDef {
  term: string;
  cardId: CardId;
  questionPrompt: string;
  phrases: string[];
}

export interface PhraseMatch<T> {
  meta: T;
  matched: string;
  index: number;
  end: number;
}

export interface CompiledPhraseScanner<T> {
  scan: (segmentText: string) => PhraseMatch<T>[];
  phraseCount: number;
}

function escapeLiteralPhrase(phrase: string): string {
  return phrase
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+');
}

function normalizeMatchedPhrase(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

const NON_INFLECTING_TOKENS = new Set([
  'sms', 'css', 'saas', 'ios', 'rss', 'pos', 'gps', 'lms', 'cms', 'tls', 'dns',
  'aws', 'xss', 'seo', 'api', 'analytics', 'news', 'less', 'plus', 'this',
  'thus', 'has', 'was', 'does', 'goes', 'yes', 'ads', 'access', 'status',
  'progress', 'express', 'business', 'address', 'compass', 'class', 'pass',
]);

const NON_NOUN_ADJECTIVE_ENDINGS = /(?:ing|ed|ly|able|ible|ful|less|ous|ive|ic|al|ize|ise|ify|tion|sion|ment|ness)$/i;

function expandWordInflections(head: string, allowPluralStem: boolean): string[] {
  const out = new Set<string>([head]);
  if (!/^[a-z]{3,}$/.test(head) || NON_INFLECTING_TOKENS.has(head)) {
    return [head];
  }

  if (head.endsWith('ies') && head.length >= 5) {
    out.add(`${head.slice(0, -3)}y`);
  } else if (
    allowPluralStem &&
    /(?:ches|shes|xes|zes|ses)$/.test(head) &&
    head.length >= 5
  ) {
    out.add(head.slice(0, -2));
  } else if (
    allowPluralStem &&
    head.endsWith('s') &&
    !/(?:ss|us|is)$/.test(head) &&
    head.length >= 4
  ) {
    const stem = head.slice(0, -1);
    if (!NON_INFLECTING_TOKENS.has(stem)) {
      out.add(stem);
    }
  } else if (
    allowPluralStem &&
    !head.endsWith('s') &&
    !NON_NOUN_ADJECTIVE_ENDINGS.test(head) &&
    head.length >= 4 &&
    head !== 'email'
  ) {
    if (/[^aeiou]y$/.test(head)) {
      out.add(`${head.slice(0, -1)}ies`);
    } else if (/(?:ch|sh|x|z)$/.test(head)) {
      out.add(`${head}es`);
    } else {
      out.add(`${head}s`);
    }
  }

  return Array.from(out);
}

function expandPhraseVariants(normalized: string): string[] {
  const conjVariants = new Set<string>([normalized]);
  if (normalized.includes(' and ')) {
    conjVariants.add(normalized.replace(/\band\b/g, '&'));
  }
  if (normalized.includes(' & ')) {
    conjVariants.add(normalized.replace(/\s&\s/g, ' and '));
  }

  const out = new Set<string>();
  for (const variant of conjVariants) {
    out.add(variant);
    const words = variant.split(' ');
    const lastWord = words[words.length - 1];
    // Inflect multi-word head nouns ("google maps" <-> "google map", "search & filters" <-> "search & filter")
    // while avoiding ambiguous singular verb homographs like "reviews" -> "review" on 1-word entries
    if (words.length >= 2 || (lastWord.endsWith('ies') && lastWord.length >= 5)) {
      for (const inflected of expandWordInflections(lastWord, words.length >= 2)) {
        out.add([...words.slice(0, -1), inflected].join(' '));
      }
    }
  }
  return Array.from(out);
}

function compilePhraseScanner<T>(
  groups: ReadonlyArray<{ meta: T; phrases: readonly string[] }>,
  options?: { expandInflections?: boolean },
): CompiledPhraseScanner<T> {
  const basePhraseCountSet = new Set<string>();
  const phraseMap = new Map<string, T>();
  const expand = options?.expandInflections !== false;

  for (const group of groups) {
    for (const rawPhrase of group.phrases) {
      const normalized = normalizeMatchedPhrase(rawPhrase);
      if (!normalized) {
        continue;
      }
      basePhraseCountSet.add(normalized);
      const variants = expand ? expandPhraseVariants(normalized) : [normalized];
      for (const v of variants) {
        if (!phraseMap.has(v)) {
          phraseMap.set(v, group.meta);
        }
      }
    }
  }

  const sortedPhrases = Array.from(phraseMap.keys()).sort((a, b) => b.length - a.length);
  const buckets = new Map<string, string[]>();
  for (const phrase of sortedPhrases) {
    const first = phrase.match(/^[a-z0-9]+/i)?.[0];
    if (!first) {
      continue;
    }
    const existing = buckets.get(first);
    if (existing) {
      existing.push(phrase);
    } else {
      buckets.set(first, [phrase]);
    }
  }
  const bucketMatchers = new Map<string, RegExp>();
  for (const [first, list] of buckets) {
    bucketMatchers.set(
      first,
      new RegExp(`(?:${list.map(escapeLiteralPhrase).join('|')})\\b`, 'iy'),
    );
  }
  const TOKEN_START_RE = /\b[a-z0-9]+/gi;

  return {
    phraseCount: basePhraseCountSet.size,
    scan(segmentText: string): PhraseMatch<T>[] {
      if (bucketMatchers.size === 0 || segmentText.length < 2) {
        return [];
      }
      const results: PhraseMatch<T>[] = [];
      let scanFloor = 0;
      TOKEN_START_RE.lastIndex = 0;
      let tokMatch: RegExpExecArray | null;
      while ((tokMatch = TOKEN_START_RE.exec(segmentText)) !== null) {
        const index = tokMatch.index;
        if (index < scanFloor) {
          continue;
        }
        const bucketRe = bucketMatchers.get(tokMatch[0].toLowerCase());
        if (!bucketRe) {
          continue;
        }
        bucketRe.lastIndex = index;
        const hit = bucketRe.exec(segmentText);
        if (!hit) {
          continue;
        }
        const matched = hit[0];
        const meta = phraseMap.get(normalizeMatchedPhrase(matched));
        if (!meta) {
          continue;
        }
        const end = index + matched.length;
        results.push({
          meta,
          matched,
          index,
          end,
        });
        scanFloor = end;
      }
      return results;
    },
  };
}

export const FEATURE_LEXICON_SCANNER = compilePhraseScanner(
  LEXICON_FEATURE_DEFS.map((meta) => ({ meta, phrases: meta.phrases })),
);

export const VAGUE_LEXICON_SCANNER = compilePhraseScanner(
  LEXICON_VAGUE_DEFS.map((meta) => ({ meta, phrases: meta.phrases })),
);

export const GOAL_LEXICON_SCANNER = compilePhraseScanner(
  LEXICON_GOAL_DEFS.map((meta) => ({ meta, phrases: meta.phrases })),
);

export const VAGUE_PROMPT_BY_KEY = new Map<string, string>(
  LEXICON_VAGUE_DEFS.map((v) => [`vague:${v.term.toLowerCase()}`, v.questionPrompt]),
);

export function getLexiconStats(): {
  goalGroups: number;
  featureGroups: number;
  vagueGroups: number;
  goalPhrases: number;
  featurePhrases: number;
  vaguePhrases: number;
  totalPhrases: number;
} {
  return {
    goalGroups: LEXICON_GOAL_DEFS.length,
    featureGroups: LEXICON_FEATURE_DEFS.length,
    vagueGroups: LEXICON_VAGUE_DEFS.length,
    goalPhrases: GOAL_LEXICON_SCANNER.phraseCount,
    featurePhrases: FEATURE_LEXICON_SCANNER.phraseCount,
    vaguePhrases: VAGUE_LEXICON_SCANNER.phraseCount,
    totalPhrases:
      GOAL_LEXICON_SCANNER.phraseCount +
      FEATURE_LEXICON_SCANNER.phraseCount +
      VAGUE_LEXICON_SCANNER.phraseCount,
  };
}

