import { extractTokenWindow, shouldSkipLexiconMatch } from './context.ts';
import { extractClaimsFromSegment } from './extract.ts';
import {
  FEATURE_LEXICON_SCANNER,
  GOAL_LEXICON_SCANNER,
  VAGUE_LEXICON_SCANNER,
} from './lexicon.ts';
import { classifyPolarity } from './rules.ts';
import type {
  BriefAnalysis,
  BriefItem,
  CardId,
  ChecklistItem,
  EditLintWarning,
  PointStatus,
  ScopeTag,
} from './types.ts';

export interface LintEditOptions {
  targetCardId?: CardId;
  editingItemId?: string;
  isBuilderGuess?: boolean;
  targetStatus?: PointStatus;
  targetScopeTag?: ScopeTag;
}

export interface SupportedConceptGroup {
  concept: string;
  label: string;
  lexiconKeys: readonly string[];
  extraPhrases: readonly string[];
}

/**
 * Semantic concept groups used by the Live Edit Linter so paraphrases
 * (e.g., "Add 2FA member sign-in" after "no login") are caught reliably.
 */
export const SUPPORTED_LINT_CONCEPT_GROUPS: readonly SupportedConceptGroup[] = [
  {
    concept: 'auth',
    label: 'Login / User Accounts / Auth',
    lexiconKeys: ['feature_auth', 'feature_roles'],
    extraPhrases: [
      'login',
      'log in',
      'sign in',
      'signin',
      'sign-in',
      'signup',
      'sign up',
      '2fa',
      'two-factor',
      'mfa',
      'sso',
      'oauth',
      'user account',
      'user accounts',
      'member account',
      'member portal',
      'password',
      'authentication',
      'role-based access',
    ],
  },
  {
    concept: 'payments',
    label: 'Payments / Checkout',
    lexiconKeys: ['feature_payments', 'feature_cod'],
    extraPhrases: [
      'payment',
      'payments',
      'checkout',
      'paypal',
      'stripe',
      'razorpay',
      'upi',
      'credit card',
      'debit card',
      'cash on delivery',
      'cod',
      'billing',
      'subscription',
    ],
  },
  {
    concept: 'blog',
    label: 'Blog / Articles / News',
    lexiconKeys: ['feature_blog', 'page_blog'],
    extraPhrases: ['blog', 'blogging', 'articles', 'news section', 'journal', 'posts'],
  },
  {
    concept: 'cms',
    label: 'CMS / Admin Dashboard',
    lexiconKeys: ['feature_cms', 'feature_admin'],
    extraPhrases: ['cms', 'content management', 'admin panel', 'admin dashboard', 'backoffice'],
  },
  {
    concept: 'ecommerce',
    label: 'Store / Cart / Catalog',
    lexiconKeys: ['feature_cart', 'feature_catalog', 'goal_ecommerce'],
    extraPhrases: ['shopping cart', 'cart', 'add to cart', 'product catalog', 'online store', 'ecommerce'],
  },
  {
    concept: 'booking',
    label: 'Booking / Scheduling / Appointments',
    lexiconKeys: ['feature_booking'],
    extraPhrases: ['booking', 'appointment', 'appointments', 'calendar booking', 'reservation', 'scheduling'],
  },
  {
    concept: 'analytics',
    label: 'Analytics / Tracking',
    lexiconKeys: ['feature_analytics'],
    extraPhrases: ['analytics', 'google analytics', 'ga4', 'tracking pixel', 'telemetry'],
  },
  {
    concept: 'chat',
    label: 'Live Chat / Chatbot',
    lexiconKeys: ['feature_chat'],
    extraPhrases: ['live chat', 'chatbot', 'ai chat', 'support chat', 'messaging'],
  },
  {
    concept: 'search',
    label: 'Search / Filtering',
    lexiconKeys: ['feature_search'],
    extraPhrases: ['search bar', 'site search', 'voice search', 'filtering', 'facet filter'],
  },
  {
    concept: 'notifications',
    label: 'Notifications / Email / SMS Alerts',
    lexiconKeys: ['feature_notifications'],
    extraPhrases: ['sms notification', 'push notification', 'email alerts', 'whatsapp alerts'],
  },
  {
    concept: 'multilingual',
    label: 'Multi-language / Localization',
    lexiconKeys: ['feature_multilingual'],
    extraPhrases: ['multi-language', 'multilingual', 'localization', 'translation'],
  },
  {
    concept: 'mobile_app',
    label: 'Native Mobile App',
    lexiconKeys: ['goal_mobile_app'],
    extraPhrases: ['mobile app', 'ios app', 'android app', 'native app'],
  },
  {
    concept: 'contact_form',
    label: 'Contact / Enquiry Form',
    lexiconKeys: ['feature_contact_form', 'page_contact'],
    extraPhrases: ['contact form', 'enquiry form', 'inquiry form', 'lead form'],
  },
];

const KEY_TO_CONCEPT = new Map<string, SupportedConceptGroup>();
for (const group of SUPPORTED_LINT_CONCEPT_GROUPS) {
  for (const key of group.lexiconKeys) {
    KEY_TO_CONCEPT.set(key.toLowerCase(), group);
  }
}

const BUDGET_REGEX = /(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*[\d,]+(?:\s*[kKmM])?|[\d,]+\s*(?:rupees|dollars|euros)/i;
const DURATION_CAP_REGEX = /\b(?:within|no later than|under|max(?:imum)?|by)\s+\d+\s*(?:day|days|week|weeks|month|months)\b/i;
const EXPLICIT_DATE_IN_TEXT_REGEX =
  /(?:\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b|\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b)/i;

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(haystack: string, phrase: string): boolean {
  const escaped = escapeRegex(phrase.toLowerCase());
  const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
  return re.test(haystack);
}

interface DetectedConcept {
  concept: string;
  label: string;
  matchedPhrase: string;
}

function detectConceptsInText(text: string): DetectedConcept[] {
  const found = new Map<string, DetectedConcept>();
  const normalized = normalizeText(text);
  if (!normalized) {
    return [];
  }

  // 1. Scan via curated lexicon scanners (skipping negated/non-software matches)
  for (const m of FEATURE_LEXICON_SCANNER.scan(text)) {
    const win = extractTokenWindow(text, m.index, m.end);
    if (shouldSkipLexiconMatch('feature', m.meta.key, win)) {
      continue;
    }
    const group = KEY_TO_CONCEPT.get(m.meta.key.toLowerCase());
    if (group && !found.has(group.concept)) {
      found.set(group.concept, {
        concept: group.concept,
        label: group.label,
        matchedPhrase: m.matched,
      });
    }
  }

  for (const m of GOAL_LEXICON_SCANNER.scan(text)) {
    const win = extractTokenWindow(text, m.index, m.end);
    if (shouldSkipLexiconMatch('goal', m.meta.key, win)) {
      continue;
    }
    const group = KEY_TO_CONCEPT.get(m.meta.key.toLowerCase());
    if (group && !found.has(group.concept)) {
      found.set(group.concept, {
        concept: group.concept,
        label: group.label,
        matchedPhrase: m.matched,
      });
    }
  }

  // 2. Scan concept-group extra phrases (e.g. 2FA, SSO, Razorpay)
  for (const group of SUPPORTED_LINT_CONCEPT_GROUPS) {
    if (found.has(group.concept)) {
      continue;
    }
    for (const phrase of group.extraPhrases) {
      if (containsWholePhrase(normalized, phrase)) {
        found.set(group.concept, {
          concept: group.concept,
          label: group.label,
          matchedPhrase: phrase,
        });
        break;
      }
    }
  }

  return Array.from(found.values());
}

function messageLabelFor(analysis: BriefAnalysis, messageId: string): string {
  return (
    analysis.messages.find((m) => m.id === messageId)?.label ??
    (messageId === 'original' ? 'Original Request' : messageId)
  );
}

function getClientExcludedItems(analysis: BriefAnalysis): BriefItem[] {
  return analysis.items.filter(
    (item) => item.provenance !== 'builder' && item.scopeTag === 'Excluded',
  );
}

function matchesClientCorpus(
  text: string,
  analysis: BriefAnalysis,
): boolean {
  const clientCorpus = analysis.messages.map((m) => m.text).join('\n');
  const normCorpus = normalizeText(clientCorpus);
  const normEdit = normalizeText(text);

  if (normEdit.length >= 4 && normCorpus.includes(normEdit)) {
    return true;
  }

  // Check if all extracted claims or concepts in the edit already exist in client items/messages
  const editConcepts = detectConceptsInText(text);
  if (editConcepts.length > 0) {
    const corpusConcepts = new Set(
      detectConceptsInText(clientCorpus).map((c) => c.concept),
    );
    for (const item of analysis.items) {
      if (item.provenance !== 'builder') {
        for (const c of detectConceptsInText(`${item.text} ${item.quote ?? ''}`)) {
          corpusConcepts.add(c.concept);
        }
      }
    }
    if (editConcepts.every((c) => corpusConcepts.has(c.concept))) {
      return true;
    }
  }

  const editClaims = extractClaimsFromSegment(text, {
    mode: 'reply',
    hasConfirmedExplicitDate: true,
  });
  if (editClaims.length > 0) {
    const clientKeys = new Set(
      analysis.items
        .filter((i) => i.provenance !== 'builder' && i.key)
        .map((i) => i.key as string),
    );
    if (editClaims.every((c) => clientKeys.has(c.key))) {
      return true;
    }
  }

  // Fallback token overlap against client quotes/text (e.g. edited wording of an existing client item)
  const stop = new Set([
    'add', 'page', 'pages', 'feature', 'features', 'with', 'and', 'for', 'the',
    'site', 'website', 'need', 'needs', 'want', 'should', 'have', 'include', 'without',
  ]);
  const tokens = normEdit
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stop.has(t));
  if (tokens.length > 0 && tokens.every((t) => normCorpus.includes(t))) {
    return true;
  }

  return false;
}

/**
 * Lints a manual edit to a scope card item, checklist item, or Builder Guess
 * against all client messages (original request + every reply).
 * Never blocks saving — returns actionable warnings for the UI.
 */
export function lintScopeEdit(
  editText: string,
  analysis: BriefAnalysis,
  options?: LintEditOptions,
): EditLintWarning[] {
  const trimmed = editText.trim();
  if (!trimmed) {
    return [];
  }

  const warnings: EditLintWarning[] = [];
  const polarity = classifyPolarity(trimmed, trimmed.length);
  const effectiveExcluded =
    options?.targetScopeTag === 'Excluded' || polarity.scopeTag === 'Excluded';

  // 1. Check for re-adding client-excluded scope (runs even for Builder Guess notes)
  if (!effectiveExcluded) {
    const editConcepts = detectConceptsInText(trimmed);
    const excludedItems = getClientExcludedItems(analysis);

    for (const ex of excludedItems) {
      if (
        options?.editingItemId &&
        ex.id === options.editingItemId &&
        options.targetScopeTag !== 'Included'
      ) {
        continue;
      }
      const exSource = `${ex.text} ${ex.quote ?? ''}`;
      const exConcepts = detectConceptsInText(exSource);
      const matchedConcept = editConcepts.find((ec) =>
        exConcepts.some((xc) => xc.concept === ec.concept),
      );

      if (matchedConcept) {
        const quote = ex.quote ?? ex.text;
        const msgLabel = messageLabelFor(analysis, ex.sourceMessageId);
        warnings.push({
          id: `lint-readd-${matchedConcept.concept}-${ex.id}`,
          kind: 'readds_excluded',
          severity: 'danger',
          title: 'Re-adds excluded scope',
          message: `Client excluded ${matchedConcept.label} (${msgLabel}: "${quote}").`,
          matchedKey: ex.key,
          matchedConcept: matchedConcept.concept,
          clientQuote: quote,
          sourceMessageLabel: msgLabel,
        });
        continue;
      }

      // Direct quote/key fallback when excluded item doesn't map to a concept group
      const exClean = normalizeText(ex.text.replace(/^excluded:\s*/i, ''));
      if (exClean.length >= 4 && containsWholePhrase(normalizeText(trimmed), exClean)) {
        const quote = ex.quote ?? ex.text;
        const msgLabel = messageLabelFor(analysis, ex.sourceMessageId);
        warnings.push({
          id: `lint-readd-raw-${ex.id}`,
          kind: 'readds_excluded',
          severity: 'danger',
          title: 'Re-adds excluded scope',
          message: `Client excluded "${exClean}" (${msgLabel}: "${quote}").`,
          matchedKey: ex.key,
          clientQuote: quote,
          sourceMessageLabel: msgLabel,
        });
      }
    }
  }

  // 2. Check for dropping or weakening a stated client constraint when editing an existing item
  if (options?.editingItemId && !options.isBuilderGuess) {
    const originalItem = analysis.items.find((i) => i.id === options.editingItemId);
    if (originalItem && originalItem.provenance !== 'builder') {
      const origSource = `${originalItem.text} ${originalItem.quote ?? ''}`;
      const origHasDate = EXPLICIT_DATE_IN_TEXT_REGEX.test(origSource);
      const editHasDate = EXPLICIT_DATE_IN_TEXT_REGEX.test(trimmed);
      const origHasDurationCap = DURATION_CAP_REGEX.test(origSource);
      const editHasDurationCap = DURATION_CAP_REGEX.test(trimmed);
      const origHasBudget = BUDGET_REGEX.test(origSource);
      const editHasBudget = BUDGET_REGEX.test(trimmed);
      const origExcluded = originalItem.scopeTag === 'Excluded';

      const droppedDate = origHasDate && !editHasDate;
      const droppedCap = origHasDurationCap && !editHasDurationCap;
      const droppedBudget = origHasBudget && !editHasBudget;
      const droppedExclusion = origExcluded && !effectiveExcluded;
      const weakenedToMissing =
        originalItem.status === 'Confirmed' && options.targetStatus === 'Missing';

      if (droppedDate || droppedCap || droppedBudget || droppedExclusion || weakenedToMissing) {
        const reason = droppedDate
          ? 'explicit launch date'
          : droppedCap
            ? 'deadline cap'
            : droppedBudget
              ? 'stated budget figure'
              : droppedExclusion
                ? 'client exclusion'
                : 'confirmed requirement status';
        const quote = originalItem.quote ?? originalItem.text;
        const msgLabel = messageLabelFor(analysis, originalItem.sourceMessageId);
        warnings.push({
          id: `lint-drop-${originalItem.id}`,
          kind: 'drops_constraint',
          severity: 'warning',
          title: 'Drops stated constraint',
          message: `This edit removes or weakens the ${reason} from ${msgLabel} ("${quote}").`,
          matchedKey: originalItem.key,
          clientQuote: quote,
          sourceMessageLabel: msgLabel,
        });
      }
    }
  }

  // 3. Check for vague wording added in non-Excluded edits
  if (!effectiveExcluded && options?.targetStatus !== 'Missing') {
    for (const vm of VAGUE_LEXICON_SCANNER.scan(trimmed)) {
      const win = extractTokenWindow(trimmed, vm.index, vm.end);
      if (
        shouldSkipLexiconMatch('vague', `vague:${vm.meta.term}`, win) ||
        win.prevWord === 'no' ||
        win.prevWord === 'not' ||
        win.prevWord === 'without' ||
        win.prevWord2 === 'not'
      ) {
        continue;
      }
      warnings.push({
        id: `lint-vague-${vm.meta.term}`,
        kind: 'adds_vague_wording',
        severity: 'warning',
        title: 'Adds vague wording',
        message: `Uses unspecific wording "${vm.matched}" — clarify measurable criteria or keep as Builder guess.`,
        matchedKey: `vague:${vm.meta.term}`,
      });
      break;
    }
  }

  // 4. Check for unquoted scope (client never mentioned this in any message)
  if (
    !options?.isBuilderGuess &&
    !effectiveExcluded &&
    options?.targetStatus !== 'Missing' &&
    warnings.every((w) => w.kind !== 'readds_excluded')
  ) {
    const hasClientMessages = analysis.messages.some((m) => m.text.trim().length > 0);
    if (hasClientMessages && !matchesClientCorpus(trimmed, analysis)) {
      warnings.push({
        id: `lint-unquoted-${normalizeText(trimmed).slice(0, 24)}`,
        kind: 'unquoted_scope',
        severity: 'warning',
        title: 'Unquoted scope',
        message: `"${trimmed}" was not quoted by the client. Move to Builder guess or confirm with the client.`,
      });
    }
  }

  return warnings;
}

/**
 * Checks whether dismissing/removing a deliverable checklist row drops a
 * client-quoted requirement.
 */
export function lintChecklistDismissal(
  checklistItem: ChecklistItem,
  analysis: BriefAnalysis,
): EditLintWarning | null {
  if (checklistItem.provenance === 'builder') {
    return null;
  }
  const quote = checklistItem.quote ?? checklistItem.text;
  const msgLabel = checklistItem.sourceMessageId
    ? messageLabelFor(analysis, checklistItem.sourceMessageId)
    : 'Client Request';

  return {
    id: `lint-dismiss-${checklistItem.id}`,
    kind: 'drops_constraint',
    severity: 'warning',
    title: 'Drops client-quoted deliverable',
    message: `Removing "${checklistItem.text}" drops a client-quoted item from ${msgLabel} ("${quote}").`,
    clientQuote: quote,
    sourceMessageLabel: msgLabel,
  };
}
