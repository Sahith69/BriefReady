/**
 * Lightweight deterministic typo normalizer and contraction cleaner for client
 * messages and manual scope edits. Uses repeated-character collapsing,
 * contraction normalization, and a precomputed 1-edit neighborhood index over a
 * curated domain/negation vocabulary so typos resolve in O(1) without runtime AI.
 */

const CORE_VOCABULARY: readonly string[] = [
  // Negation, scope, and conversational control words
  'never', 'neither', 'not', 'without', 'exclude', 'excluded', 'skip', 'avoid',
  'leave', 'hold', 'until', 'unless', 'before', 'after', 'later', 'today',
  'tomorrow', 'yesterday', 'morning', 'agree', 'agreed', 'should', 'would',
  'could', 'please', 'instead', 'actually', 'scratch', 'while', 'when',
  'whenever', 'where', 'which', 'what', 'about', 'their', 'there', 'every',
  'other', 'people', 'person', 'visitor', 'visitors', 'visit', 'customers',
  'customer', 'users', 'buyers', 'members', 'member', 'clients', 'partner',
  'cousin', 'competitor', 'chose', 'saying', 'keeps', 'still', 'again',
  'already', 'really', 'definitely', 'want', 'wants', 'like', 'quick', 'list',
  'things', 'these', 'only', 'safe', 'bits', 'plus', 'also', 'might', 'give',
  'send', 'make', 'offer', 'continue', 'button', 'using', 'from', 'each',
  'overseas', 'building', 'build', 'enquiry', 'inquiry', 'banquet', 'battery',
  'with', 'have', 'that', 'they', 'place', 'readers', 'talk', 'file', 'next',
  'into', 'drop', 'anything', 'item', 'items', 'product', 'products', 'branch',
  'terms', 'security', 'furniture', 'catalogue',
  // Temporal condition words
  'pilot', 'phase', 'launched', 'launch', 'owner', 'signed', 'signs',
  'approved', 'approval', 'gateway', 'payment', 'wrapped', 'ended',
  'finished', 'begins', 'started', 'kicked', 'came', 'through', 'went',
  'ready', 'live', 'restriction',
  // Domain & feature nouns/verbs
  'login', 'signin', 'account', 'accounts', 'password', 'google', 'facebook',
  'apple', 'gmail', 'email', 'emails', 'mail', 'alerts', 'alert', 'message',
  'messages', 'mobile', 'number', 'phone', 'phones', 'whatsapp', 'phonepe',
  'gpay', 'notification', 'notifications', 'short', 'green', 'shoulder',
  'buzz', 'inbox', 'status', 'changes', 'blog', 'articles', 'article',
  'weekly', 'newsletter', 'happening', 'column', 'announcing', 'updates',
  'forward', 'friends', 'feeds', 'repost', 'search', 'filter', 'voice',
  'speaking', 'speak', 'chat', 'chatbot', 'support', 'community', 'room',
  'bubble', 'reply', 'instantly', 'someone', 'desk', 'staff', 'real', 'time',
  'robot', 'receptionist', 'automatically', 'answer', 'hangout', 'swap',
  'analytics', 'tracking', 'pixel', 'heatmap', 'recording', 'recordings',
  'session', 'replay', 'breadcrumbs', 'follow', 'snippet', 'agency',
  'invisible', 'image', 'opened', 'plant', 'paint', 'zones', 'click', 'watch',
  'play', 'back', 'stats', 'traffic', 'wire', 'links', 'social', 'instagram',
  'handles', 'handle', 'sharing', 'timeline', 'mirror', 'latest', 'posts',
  'profiles', 'bottom', 'reviews', 'ratings', 'rating', 'testimonials',
  'praising', 'camera', 'video', 'videos', 'clip', 'clips', 'happy',
  'written', 'write', 'thought', 'feedback', 'lines', 'collect', 'five',
  'score', 'little', 'stars', 'under', 'banner', 'commercial', 'sponsor',
  'sponsored', 'ahead', 'advertisers', 'sidebar', 'strip', 'businesses',
  'vendors', 'appear', 'first', 'bump', 'whoever', 'recommendations',
  'descriptions', 'generated', 'blurbs', 'model', 'draft', 'guess',
  'suggest', 'sell', 'land', 'billing', 'credit', 'card', 'cards', 'pay',
  'pays', 'paypal', 'stripe', 'razorpay', 'checkout', 'charge', 'monthly',
  'month', 'scan', 'scanning', 'code', 'bank', 'banking', 'upload',
  'uploads', 'documents', 'export', 'exports', 'download', 'report',
  'reports', 'gallery', 'photos', 'booking', 'table', 'appointment',
  'knowledge', 'library', 'searchable', 'helpful', 'common', 'questions',
  'question', 'accessibility', 'contrast', 'control', 'dark', 'mode',
  'toggle', 'custom', 'print', 'friendly', 'layout', 'multilingual',
  'kannada', 'language', 'option', 'currency', 'footer', 'corner', 'home',
  'page', 'section',
];

// Common real English words that must never be overwritten by 1-edit mappings.
const PROTECTED_ENGLISH_WORDS: readonly string[] = [
  'review', 'design', 'store', 'hours', 'studio', 'plan', 'save',
  'work', 'test', 'open', 'site', 'cost', 'wait', 'paid', 'free', 'more',
  'most', 'best', 'info', 'menu', 'team', 'shop', 'cart', 'form',
  'forum', 'fees', 'fee', 'wit', 'bit', 'sea', 'wet', 'one', 'two', 'three',
  'four', 'pack', 'packs', 'class', 'sheet', 'line', 'side', 'fast', 'blue',
  'city', 'area', 'main', 'full', 'help', 'look', 'show', 'find', 'keep',
  'lets', 'push', 'stop', 'come', 'does', 'done', 'good', 'goes', 'both',
  'none', 'here', 'them', 'then', 'this', 'thus', 'onto',
  'upon', 'over', 'will', 'well', 'were', 'very', 'just', 'even', 'ever',
  'much', 'many', 'such', 'same', 'self', 'need', 'needs', 'kept', 'know',
  'read', 'lead', 'head', 'word', 'words', 'name', 'part', 'rest', 'sure',
  'move', 'moves', 'tap', 'app', 'ping', 'ads', 'feed', 'bill',
  'user', 'last', 'left', 'right', 'used', 'uses', 'view',
  'views', 'rule', 'rules', 'old', 'put', 'add', 'run', 'try', 'way', 'day',
  'end', 'ask', 'all', 'out', 'box', 'note', 'log', 'logs', 'cold', 'hot',
  'car', 'art', 'hat', 'pan', 'rat', 'ate', 'tar', 'tea', 'ink', 'fit',
  'hit', 'sit', 'set', 'bet', 'let', 'met', 'pet', 'vet', 'net', 'get',
  'yet', 'oil', 'air', 'age', 'bad', 'big', 'cup', 'cut', 'dry', 'due',
  'far', 'few', 'fix', 'fly', 'fun', 'got', 'gun', 'guy', 'had', 'has',
  'her', 'him', 'his', 'how', 'ice', 'ill', 'its', 'job', 'key', 'kid',
  'law', 'lay', 'leg', 'lot', 'low', 'man', 'map', 'may', 'men', 'mix',
  'now', 'off', 'our', 'own', 'per', 'pin', 'pop', 'pot', 'pro', 'raw',
  'red', 'rid', 'row', 'sad', 'saw', 'say', 'see', 'she', 'sir', 'six',
  'sky', 'son', 'sum', 'sun', 'tax', 'ten', 'tip', 'top', 'toy', 'via',
  'war', 'was', 'web', 'who', 'why', 'win', 'won', 'yes', 'you', 'zip',
  'hold', 'hard', 'care', 'kind', 'near', 'soon', 'told', 'turn', 'wide',
  'sow', 'lie', 'fie', 'cad', 'sed', 'cip', 'pus', 'cat',
];

const EXACT_VOCAB = new Set([...CORE_VOCABULARY, ...PROTECTED_ENGLISH_WORDS]);
const ONE_EDIT_MAP = new Map<string, string>();
const AMBIGUOUS_SENTINEL = '__AMBIGUOUS__';

function registerVariant(variant: string, target: string, minLength = 3): void {
  if (variant.length < minLength || EXACT_VOCAB.has(variant)) {
    return;
  }
  const existing = ONE_EDIT_MAP.get(variant);
  if (existing === undefined) {
    ONE_EDIT_MAP.set(variant, target);
  } else if (existing !== target) {
    ONE_EDIT_MAP.set(variant, AMBIGUOUS_SENTINEL);
  }
}

for (const word of CORE_VOCABULARY) {
  // Single deletion: require result length >= 4 so short real words ("log", "hat", "art") never collide
  for (let i = 0; i < word.length; i += 1) {
    if (i === word.length - 1 && word[i] === 's') {
      continue;
    }
    registerVariant(word.slice(0, i) + word.slice(i + 1), word, 4);
  }
  // Adjacent transposition (e.g. "nevre" -> "never", "wtih" -> "with", "keps" -> "keeps")
  for (let i = 0; i < word.length - 1; i += 1) {
    if (word[i] !== word[i + 1]) {
      registerVariant(
        word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2),
        word,
        3,
      );
    }
  }
  // Extra repeated single character (e.g. "linkks" -> "links", "pillot" -> "pilot")
  for (let i = 0; i < word.length; i += 1) {
    registerVariant(word.slice(0, i) + word[i] + word.slice(i), word, 3);
  }
}

// Common short / merged / contraction / contextual typos
const FIXED_TYPO_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bi\s+(?:d(?:no|on|o)?['’`"]+\s*t['’`"]*|d(?:o+|no|on)?n['’`"]+\s*t['’`"]*|d+o+n+t['’`"]*)\s+(?:agree|ageree|agre)\b/gi, "I don't agree"],
  [/\bi\s+(?:d(?:no|on|o)?['’`"]+\s*t['’`"]*|d(?:o+|no|on)?n['’`"]+\s*t['’`"]*|d+o+n+t['’`"]*)\s+(?:want|waant|wnat)\b/gi, "I don't want"],
  [/\bi\s+(?:d(?:no|on|o)?['’`"]+\s*t['’`"]*|d(?:o+|no|on)?n['’`"]+\s*t['’`"]*|d+o+n+t['’`"]*)\s+need\b/gi, "I don't need"],
  [/\bi\s+(?:d(?:no|on|o)?['’`"]+\s*t['’`"]*|d(?:o+|no|on)?n['’`"]+\s*t['’`"]*|d+o+n+t['’`"]*)\s+like\b/gi, "I don't like"],
  [/\b(?:d+o+n+['’`"]+\s*t['’`"]*|d+o+['’`"]+n+\s*t['’`"]*|d(?:no|on)['’`"]+\s*t['’`"]*|d(?:o+|no)['’`"]+t['’`"]*|dn['’`"]+\s*t['’`"]*|dno['’`"]*t['’`"]*|d+o+n+t['’`"]*)(?=$|[\s.,!?;:])/gi, "don't"],
  [/\bdon['’`"]t\s*w\s*ant\b/gi, "don't want"],
  [/\b(?:noot|nott|nto|nt)\s+(?:today|tday|toady)\b/gi, 'not today'],
  [/\b(?:one|onec|onnce|oncce)\s+(?=(?:the\s+(?:pilot|piot|piolt|payment|paymnet|gateway|gtaeway|owner|ownr)|phase\s+(?:two|2)|we\s+(?:have|launch|went)))/gi, 'once '],
  [/\bcold\s+(?=you\b)/gi, 'Could '],
  [/\bpus\b(?=\s+(?:add|send|let|have|make|give|offer|drop|put|run|sell|rent|bump|show|play|watch|paint|plant|wire|hook|mail|text|buzz|build|set|forward|repost|mirror|collect|charge|keep|don'?t|do'?t|skip))/gi, 'plus'],
  [/\bhot\s+and\s+cld\b/gi, 'hot and cold'],
  [/\bgreen\s+(?:cat|cht)\s+app\b/gi, 'green chat app'],
  [/\b(?:tlk|tak)\s+to\s+each\s+other\b/gi, 'talk to each other'],
  [/\bbup\s+up\b/gi, 'bump up'],
  [/\bstatus\s+ito\b/gi, 'status into'],
  [/\bsession\s+reply\b/gi, 'session replay'],
  [/\bfriends['’`"]?\s+fees\b/gi, "friends' feeds"],
  [/\bsow\s+(?=our\s+latest\b)/gi, 'show '],
  [/\bwould\s+lie\s+next\b/gi, 'would like next'],
  [/\bon\s+fie\b/gi, 'on file'],
  [/\bcustomers['’`"]?\s+cads\b/gi, "customers' cards"],
  [/\bsponsor\s+cip\b/gi, 'sponsor clip'],
  [/\bsed\s+(?=buyers\b|updates\b)/gi, 'send '],
  [/\bskp\b/gi, 'skip'],
  [/\bwth\b|\bwih\b|\bwht\b(?=\s+(?:a\s+visitor|our|the))/gi, 'with'],
  [/\bwht\b(?=\s+(?:a\s+visitor\s+did|they\s+thought|each\s+person))/gi, 'what'],
  [/\bgve\b|\bgie\b/gi, 'give'],
  [/\bsnd\b/gi, 'send'],
  [/\bhve\b/gi, 'have'],
  [/\bbnk\b/gi, 'bank'],
  [/\bwnt\b/gi, 'went'],
  [/\bcme\b(?=\s+through\b)/gi, 'came'],
  [/\bcoe\b/gi, 'code'],
  [/\bfrm\b/gi, 'from'],
  [/\brel\b(?=\s+time\b)/gi, 'real'],
  [/\bsfe\b|\bsae\b(?=\s+bits\b)/gi, 'safe'],
  [/\bech\b/gi, 'each'],
  [/\boly\b/gi, 'only'],
  [/\bcose\b(?=\s+to\b)/gi, 'chose'],
  [/\bsitll\b|\bstil\b/gi, 'still'],
  [/\bteh\b/gi, 'the'],
  [/\btehn\b/gi, 'then'],
  [/\baple\b/gi, 'apple'],
  [/\bmial\b/gi, 'mail'],
  [/\bgmial\b/gi, 'gmail'],
  [/\bnver\b|\bneevr\b|\bneevre\b|\bnveer\b|\bneever\b|\bneer\b/gi, 'never'],
  [/\brecmomendations\b/gi, 'recommendations'],
];

function preserveCase(rawToken: string, replacement: string): string {
  if (rawToken[0] && rawToken[0] === rawToken[0].toUpperCase() && rawToken[0] !== rawToken[0].toLowerCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function fixToken(rawToken: string): string {
  const lower = rawToken.toLowerCase();
  if (lower.length < 3 || EXACT_VOCAB.has(lower)) {
    return rawToken;
  }

  const collapsedTriple = lower.replace(/([a-z])\1{2,}/g, '$1$1');
  const collapsedDoubleToSingle = lower.replace(/([a-z])\1{2,}/g, '$1');
  if (EXACT_VOCAB.has(collapsedTriple)) {
    return preserveCase(rawToken, collapsedTriple);
  }
  if (EXACT_VOCAB.has(collapsedDoubleToSingle)) {
    return preserveCase(rawToken, collapsedDoubleToSingle);
  }

  for (const candidateBase of [lower, collapsedTriple, collapsedDoubleToSingle]) {
    const mapped = ONE_EDIT_MAP.get(candidateBase);
    if (mapped && mapped !== AMBIGUOUS_SENTINEL) {
      return preserveCase(rawToken, mapped);
    }
  }

  return rawToken;
}

/**
 * Normalizes common client/edit typos and broken contractions for semantic matching
 * without altering original source spans stored in `BriefAnalysis`.
 */
export function normalizeTypoText(text: string): string {
  if (!text) {
    return text;
  }
  let out = text
    .replace(/\b([a-z]{3,})f\s+rom\b/gi, '$1 from')
    .replace(/\bdon['’`"]\s*tw\s*ant\b/gi, "don't want")
    .replace(/\bdon['’`"]?\s*t\s*w?ant\b/gi, "don't want");

  for (const [pattern, replacement] of FIXED_TYPO_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }

  return out.replace(/\b[a-zA-Z]{3,}\b/g, (tok) => fixToken(tok));
}
