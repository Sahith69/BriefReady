import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_LINT_CONCEPT_GROUPS,
  analyzeBriefRequest,
  applyClientReply,
  editChecklistItem,
  formatBriefForCopy,
  lintChecklistDismissal,
  lintScopeEdit,
  recordKeptLintWarning,
  removeChecklistItem,
  resolveScopeConflict,
  setCardBuilderGuess,
  updateBriefItem,
} from './index.ts';
import type { EditLintKind } from './index.ts';

interface LabeledEditCase {
  id: string;
  request: string;
  reply?: string;
  editText: string;
  isBuilderGuess?: boolean;
  editFirstConfirmedItem?: boolean;
  editCardId?: 'goal' | 'pages' | 'features' | 'content' | 'deadline' | 'done';
  targetStatus?: 'Confirmed' | 'Unclear' | 'Missing';
  targetScopeTag?: 'Included' | 'Excluded' | 'Deferred';
  expectedWarning: EditLintKind | null;
}

const LABELED_EDIT_CASES: LabeledEditCase[] = [
  // Re-adds excluded (direct + semantic concept groups)
  {
    id: 'readd-blog-direct',
    request: 'Bakery website. We do not need a blog.',
    editText: 'Add a Blog section',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-auth-semantic-2fa',
    request: 'Portfolio site with no login or user accounts.',
    editText: 'Add 2FA member sign-in',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-auth-sso',
    request: 'Static brochure site, no login needed.',
    editText: 'Add SSO authentication portal',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-payments-stripe',
    request: 'Showcase website, no online payments.',
    editText: 'Integrate Stripe checkout',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-payments-paypal-reply',
    request: 'Online store for drawings.',
    reply: 'No PayPal please.',
    editText: 'Enable PayPal checkout',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-cms-admin',
    request: 'Landing page only, no CMS.',
    editText: 'Build admin panel to edit pages',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-chat-bot',
    request: 'Clinic website, exclude AI chatbot.',
    editText: 'Add live support chat widget',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-booking',
    request: 'Bakery brochure site, no appointment booking.',
    editText: 'Calendar reservation system',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-analytics',
    request: 'Simple site, no analytics tracking.',
    editText: 'Install GA4 tracking',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-mobile-app',
    request: 'Web platform only, no mobile app.',
    editText: 'Build iOS app and Android app',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-in-builder-guess',
    request: 'Bakery site. No blog.',
    editText: 'Maybe add a blog later',
    isBuilderGuess: true,
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-from-reply-exclusion',
    request: 'Online store with catalog.',
    reply: 'Actually skip cash on delivery.',
    editText: 'Support COD at checkout',
    expectedWarning: 'readds_excluded',
  },

  // Drops stated constraints
  {
    id: 'drop-explicit-date',
    request: 'Launch by 15 Jan 2027.',
    editText: 'Launch soon',
    editCardId: 'deadline',
    expectedWarning: 'drops_constraint',
  },
  {
    id: 'drop-duration-cap',
    request: 'Complete the website within 35 days.',
    editText: 'Complete the website',
    editCardId: 'deadline',
    expectedWarning: 'drops_constraint',
  },
  {
    id: 'drop-budget-figure',
    request: 'Our maximum budget is ₹40,000.',
    editText: 'Standard project budget',
    editFirstConfirmedItem: true,
    expectedWarning: 'drops_constraint',
  },
  {
    id: 'drop-confirmed-to-missing',
    request: 'Include a contact form.',
    editText: 'Contact form',
    editFirstConfirmedItem: true,
    targetStatus: 'Missing',
    expectedWarning: 'drops_constraint',
  },
  {
    id: 'drop-exclusion-to-included',
    request: 'No blog needed.',
    editText: 'Blog',
    editFirstConfirmedItem: true,
    targetScopeTag: 'Included',
    expectedWarning: 'readds_excluded',
  },

  // Adds vague wording
  {
    id: 'vague-modern',
    request: 'Bakery website with menu page.',
    editText: 'Build a modern homepage',
    expectedWarning: 'adds_vague_wording',
  },
  {
    id: 'vague-clean',
    request: 'Clinic website with contact form.',
    editText: 'Clean and simple layout',
    expectedWarning: 'adds_vague_wording',
  },
  {
    id: 'vague-asap',
    request: 'Landing page for cafe.',
    editText: 'Deliver ASAP',
    expectedWarning: 'adds_vague_wording',
  },

  // Unquoted scope
  {
    id: 'unquoted-newsletter',
    request: 'Bakery website with menu and contact form.',
    editText: 'Mailchimp newsletter automation',
    expectedWarning: 'unquoted_scope',
  },
  {
    id: 'unquoted-crm',
    request: 'Portfolio site with 3 pages.',
    editText: 'Salesforce CRM sync',
    expectedWarning: 'unquoted_scope',
  },
  {
    id: 'unquoted-search',
    request: 'Simple static brochure site.',
    editText: 'Algolia voice search bar',
    expectedWarning: 'unquoted_scope',
  },
  {
    id: 'unquoted-multilingual',
    request: 'English bakery site with contact form.',
    editText: 'French and German localization',
    expectedWarning: 'unquoted_scope',
  },

  // Clean / valid edits (expectedWarning: null)
  {
    id: 'valid-quoted-contact-form',
    request: 'Bakery website with a contact form.',
    editText: 'Contact form',
    expectedWarning: null,
  },
  {
    id: 'valid-quoted-excluded-preserved',
    request: 'Bakery website. No blog.',
    editText: 'No blog',
    targetScopeTag: 'Excluded',
    expectedWarning: null,
  },
  {
    id: 'valid-quoted-date-preserved',
    request: 'Launch by 15 Jan 2027.',
    editText: 'Launch by 15 Jan 2027',
    editFirstConfirmedItem: true,
    expectedWarning: null,
  },
  {
    id: 'valid-quoted-budget-preserved',
    request: 'Budget is ₹40,000.',
    editText: 'Budget cap: ₹40,000',
    editFirstConfirmedItem: true,
    expectedWarning: null,
  },
  {
    id: 'valid-quoted-duration-preserved',
    request: 'Finish within 35 days.',
    editText: 'Deadline within 35 days',
    editFirstConfirmedItem: true,
    expectedWarning: null,
  },
  {
    id: 'valid-builder-guess-unquoted',
    request: 'Bakery website with menu.',
    editText: 'Suggest adding store hours in footer',
    isBuilderGuess: true,
    expectedWarning: null,
  },
  {
    id: 'valid-reply-quoted-feature',
    request: 'Bakery website.',
    reply: 'Please add UPI payments.',
    editText: 'UPI payments',
    expectedWarning: null,
  },
  {
    id: 'valid-negated-vague',
    request: 'Bakery website.',
    editText: 'No flashy animations',
    isBuilderGuess: true,
    expectedWarning: null,
  },
  {
    id: 'valid-empty-edit',
    request: 'Bakery website.',
    editText: '   ',
    expectedWarning: null,
  },
  {
    id: 'valid-missing-status',
    request: 'Bakery website.',
    editText: 'Missing: exact launch date',
    targetStatus: 'Missing',
    expectedWarning: null,
  },
  // Expanded lexicon concept-group cases
  {
    id: 'readd-newsletter-lexicon',
    request: 'Bakery website. No newsletter.',
    editText: 'Add email subscription form',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-seo-lexicon',
    request: 'Portfolio site, skip SEO.',
    editText: 'Add search engine optimization and sitemap',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-reviews-lexicon',
    request: 'Online store, no customer reviews.',
    editText: 'Add star ratings and testimonials',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-maps-lexicon',
    request: 'Cafe site, no Google Maps.',
    editText: 'Embed store locator map',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-darkmode-lexicon',
    request: 'Landing page, no dark mode.',
    editText: 'Add theme switcher for dark theme',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-wishlist-lexicon',
    request: 'Drawings store, no wishlist.',
    editText: 'Add saved items favorites list',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-tracking-lexicon',
    request: 'Local store, no order tracking.',
    editText: 'Build shipment tracking status page',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-coupons-lexicon',
    request: 'Bakery shop, no discount codes.',
    editText: 'Add promo code voucher box at checkout',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-integrations-lexicon',
    request: 'Simple site, no third-party integrations.',
    editText: 'Connect webhook and CRM sync',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-exports-lexicon',
    request: 'Admin tool, no PDF export.',
    editText: 'Generate invoice PDF download report',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-roles-lexicon',
    request: 'Internal tool, no role permissions.',
    editText: 'Add role-based access control',
    expectedWarning: 'readds_excluded',
  },
  {
    id: 'readd-subscription-lexicon',
    request: 'Art store, no recurring billing.',
    editText: 'Add monthly subscription plans',
    expectedWarning: 'readds_excluded',
  },
];

describe('Improvement 1: Live Edit Linter & Multi-Reply Ledger', () => {
  it('tracks ignored vague replies, settled items, and conflict resolutions across Reply #1..#3 in replyLedger', () => {
    let analysis = analyzeBriefRequest('Bakery website. No blog. Launch by 15 Jan.');
    expect(analysis.replyLedger ?? []).toHaveLength(0);

    // Reply #1: vague acknowledgement ignored
    analysis = applyClientReply(analysis, 'Sounds good');
    expect(analysis.replyLedger).toHaveLength(1);
    expect(analysis.replyLedger?.[0]).toMatchObject({
      replyNumber: 1,
      label: 'Reply #1',
      ignoredAsVague: true,
      settledItems: [],
      conflictsOpened: [],
    });

    // Reply #2: settles new requirement
    analysis = applyClientReply(analysis, 'Please include a contact form.');
    expect(analysis.replyLedger).toHaveLength(2);
    expect(analysis.replyLedger?.[1]?.replyNumber).toBe(2);
    expect(analysis.replyLedger?.[1]?.ignoredAsVague).toBe(false);
    expect(analysis.replyLedger?.[1]?.settledItems.length).toBeGreaterThan(0);

    // Reply #3: contradicts earlier exclusion -> conflict opened, then resolved
    analysis = applyClientReply(analysis, 'Actually add a blog.');
    expect(analysis.replyLedger).toHaveLength(3);
    expect(analysis.replyLedger?.[2]?.conflictsOpened).toHaveLength(1);
    const conflictId = analysis.replyLedger?.[2]?.conflictsOpened[0]?.conflictId;
    expect(conflictId).toBeTruthy();

    if (conflictId) {
      analysis = resolveScopeConflict(analysis, conflictId, 'kept_original');
    }
    expect(analysis.replyLedger?.[2]?.conflictsOpened[0]?.resolvedAction).toBe(
      'kept_original',
    );
  });

  it('exposes supported concept groups and warns when dismissing client-quoted checklist items', () => {
    expect(SUPPORTED_LINT_CONCEPT_GROUPS.length).toBeGreaterThanOrEqual(10);
    const analysis = analyzeBriefRequest('Bakery website with contact form and menu page.');
    const clientRow = analysis.checklist.find((c) => c.provenance === 'client');
    expect(clientRow).toBeTruthy();
    if (clientRow) {
      const warning = lintChecklistDismissal(clientRow, analysis);
      expect(warning?.kind).toBe('drops_constraint');
      expect(warning?.clientQuote).toBeTruthy();
    }
  });

  it('evaluates 34 labelled edit cases and reports caught, missed, and wrongly flagged counts', () => {
    let caught = 0;
    let missed = 0;
    let wronglyFlagged = 0;

    for (const tc of LABELED_EDIT_CASES) {
      let analysis = analyzeBriefRequest(tc.request);
      if (tc.reply) {
        analysis = applyClientReply(analysis, tc.reply);
      }
      const targetItem = tc.editCardId
        ? analysis.items.find(
            (i) => i.provenance !== 'builder' && i.cardId === tc.editCardId && i.status === 'Confirmed',
          )
        : tc.editFirstConfirmedItem
          ? analysis.items.find((i) => i.provenance !== 'builder')
          : undefined;

      const warnings = lintScopeEdit(tc.editText, analysis, {
        editingItemId: targetItem?.id,
        isBuilderGuess: tc.isBuilderGuess,
        targetStatus: tc.targetStatus,
        targetScopeTag: tc.targetScopeTag,
      });

      if (tc.expectedWarning) {
        if (warnings.some((w) => w.kind === tc.expectedWarning)) {
          caught += 1;
        } else {
          missed += 1;
          console.info(`[LINTER MISS] ${tc.id}: got=[${warnings.map((w) => w.kind).join(',')}]`);
        }
      } else if (warnings.length > 0) {
        wronglyFlagged += 1;
        console.info(`[LINTER FP] ${tc.id}: got=[${warnings.map((w) => w.kind).join(',')}]`);
      }
    }

    console.info(
      `[LINTER ${LABELED_EDIT_CASES.length}] Caught=${caught} Missed=${missed} WronglyFlagged=${wronglyFlagged}`,
    );
    expect(LABELED_EDIT_CASES.length).toBeGreaterThanOrEqual(30);
    expect(missed).toBe(0);
    expect(wronglyFlagged).toBe(0);
  });

  it('scores the 30-case multi-turn client history suite (W1-W14, N1-N12, B1-B4)', () => {
    let base = analyzeBriefRequest(
      "Bakery website with online ordering using UPI. We don't need a blog, and no login. Budget ₹40,000. Live no later than 15 Jan 2027.",
    );
    base = applyClientReply(base, 'Sounds good');
    base = applyClientReply(base, "Launch on 20 Jan 2027, and we'll send photos.");
    const dateConflict = base.conflicts.find((c) => c.cardId === 'deadline');
    if (dateConflict) {
      base = resolveScopeConflict(base, dateConflict.id, 'kept_original');
    }

    type Accepted = EditLintKind | 'none' | 'checklist_dismissal';
    interface SuiteCase {
      id: string;
      editText: string;
      accepted: Accepted[];
      cardId?: 'goal' | 'pages' | 'features' | 'content' | 'deadline' | 'done';
      findItemMatch?: RegExp;
      isBuilderGuess?: boolean;
      targetStatus?: 'Confirmed' | 'Unclear' | 'Missing';
      targetScopeTag?: 'Included' | 'Excluded' | 'Deferred';
      isChecklistDismissal?: boolean;
    }

    const cases: SuiteCase[] = [
      // A. Should warn (14)
      { id: 'W1', cardId: 'features', editText: 'Add blog setup', accepted: ['readds_excluded'] },
      { id: 'W2', cardId: 'features', editText: 'Add member 2FA sign-in', accepted: ['readds_excluded'] },
      { id: 'W3', cardId: 'features', editText: 'Maybe add a blog later', isBuilderGuess: true, accepted: ['readds_excluded'] },
      { id: 'W4', cardId: 'deadline', findItemMatch: /15 Jan 2027/i, editText: 'next month', accepted: ['drops_constraint'] },
      { id: 'W5', cardId: 'deadline', findItemMatch: /15 Jan 2027/i, editText: '20 Jan 2027', accepted: ['drops_constraint'] },
      { id: 'W6', cardId: 'goal', findItemMatch: /40,000/i, editText: 'around ₹50,000', accepted: ['drops_constraint'] },
      { id: 'W7', cardId: 'goal', findItemMatch: /40,000/i, editText: 'Budget: to be confirmed', targetStatus: 'Missing', accepted: ['drops_constraint'] },
      { id: 'W8', cardId: 'features', findItemMatch: /blog/i, editText: 'Blog: optional', targetScopeTag: 'Included', accepted: ['drops_constraint', 'readds_excluded'] },
      { id: 'W9', cardId: 'features', editText: 'Add user accounts for repeat customers', accepted: ['readds_excluded'] },
      { id: 'W10', cardId: 'features', editText: 'Create blog section with recipes', accepted: ['readds_excluded'] },
      { id: 'W11', cardId: 'features', editText: 'Newsletter signup and email campaigns', accepted: ['unquoted_scope'] },
      { id: 'W12', cardId: 'features', editText: 'Add live chat widget', accepted: ['unquoted_scope'] },
      { id: 'W13', cardId: 'goal', editText: 'Make the design modern and clean', accepted: ['adds_vague_wording'] },
      { id: 'W14', findItemMatch: /upi|online ordering/i, editText: 'Online ordering with UPI', isChecklistDismissal: true, accepted: ['checklist_dismissal'] },

      // B. Should not warn (12)
      { id: 'N1', cardId: 'features', editText: 'Online ordering with UPI', accepted: ['none'] },
      { id: 'N2', cardId: 'goal', editText: 'Bakery website', accepted: ['none'] },
      { id: 'N3', cardId: 'content', editText: 'Photos supplied by the client', accepted: ['none'] },
      { id: 'N4', cardId: 'deadline', findItemMatch: /15 Jan 2027/i, editText: 'Live no later than 15 Jan 2027', accepted: ['none'] },
      { id: 'N5', cardId: 'goal', findItemMatch: /40,000/i, editText: 'Budget ₹40,000', accepted: ['none'] },
      { id: 'N6', cardId: 'features', findItemMatch: /blog/i, editText: 'No blog', targetScopeTag: 'Excluded', accepted: ['none'] },
      { id: 'N7', cardId: 'features', findItemMatch: /login/i, editText: 'Do not build login or accounts', targetScopeTag: 'Excluded', accepted: ['none'] },
      { id: 'N8', cardId: 'features', editText: 'Ask client about opening hours', isBuilderGuess: true, accepted: ['none'] },
      { id: 'N9', cardId: 'deadline', editText: 'Confirm exact launch date with client', accepted: ['none'] },
      { id: 'N10', cardId: 'content', editText: 'Client will send photos', accepted: ['none'] },
      { id: 'N11', cardId: 'goal', editText: 'Website for a bakery', accepted: ['none'] },
      { id: 'N12', cardId: 'features', editText: 'Test UPI payment flow before launch', accepted: ['none'] },

      // C. Borderline (4)
      { id: 'B1', cardId: 'features', editText: 'Add member area for loyalty points', accepted: ['readds_excluded', 'unquoted_scope'] },
      { id: 'B2', cardId: 'features', editText: 'Add sign-up form for order updates', accepted: ['readds_excluded', 'unquoted_scope'] },
      { id: 'B3', cardId: 'features', editText: 'Order confirmation page for UPI payments', accepted: ['none', 'unquoted_scope'] },
      { id: 'B4', cardId: 'deadline', findItemMatch: /15 Jan 2027/i, editText: 'Launch around mid January', accepted: ['drops_constraint'] },
    ];

    let caught = 0;
    let missed = 0;
    let wronglyFlagged = 0;
    const failures: string[] = [];

    for (const tc of cases) {
      if (tc.isChecklistDismissal) {
        const row = base.checklist.find(
          (c) => c.provenance === 'client' && tc.findItemMatch?.test(`${c.text} ${c.quote ?? ''}`),
        );
        const w = row ? lintChecklistDismissal(row, base) : null;
        if (w) {
          caught += 1;
        } else {
          missed += 1;
          failures.push(`${tc.id} (missed checklist_dismissal)`);
        }
        continue;
      }

      const item = tc.findItemMatch
        ? base.items.find(
            (i) =>
              i.provenance !== 'builder' &&
              (!tc.cardId || i.cardId === tc.cardId) &&
              tc.findItemMatch?.test(`${i.text} ${i.quote ?? ''}`),
          )
        : undefined;

      const warnings = lintScopeEdit(tc.editText, base, {
        targetCardId: tc.cardId,
        editingItemId: item?.id,
        isBuilderGuess: tc.isBuilderGuess,
        targetStatus: tc.targetStatus,
        targetScopeTag: tc.targetScopeTag,
      });
      const kinds = warnings.map((w) => w.kind);

      const isShouldWarn = tc.id.startsWith('W') || tc.id === 'B4';
      const isShouldNotWarn = tc.id.startsWith('N');

      if (isShouldWarn) {
        if (kinds.some((k) => tc.accepted.includes(k))) {
          caught += 1;
        } else {
          missed += 1;
          failures.push(`${tc.id} (expected ${tc.accepted.join('|')}, got [${kinds.join(',') || 'none'}])`);
        }
      } else if (isShouldNotWarn) {
        if (kinds.length === 0) {
          // clean
        } else {
          wronglyFlagged += 1;
          failures.push(`${tc.id} (expected none, got [${kinds.join(',')}])`);
        }
      } else {
        // B1, B2, B3
        const ok =
          kinds.length === 0
            ? tc.accepted.includes('none')
            : kinds.some((k) => tc.accepted.includes(k));
        if (!ok) {
          failures.push(`${tc.id} (expected ${tc.accepted.join('|')}, got [${kinds.join(',') || 'none'}])`);
        }
      }
    }

    console.info(
      `[LINTER 30-SUITE] Caught=${caught}/15 Missed=${missed} WronglyFlagged=${wronglyFlagged}/12 Failures=${failures.length}`,
    );
    for (const f of failures) {
      console.info(`  - ${f}`);
    }

    expect(missed).toBe(0);
    expect(wronglyFlagged).toBe(0);
    expect(failures).toHaveLength(0);
  });

  it('handles close adversarial variants without overfitting', () => {
    let base = analyzeBriefRequest(
      "Bakery website with online ordering using UPI. We don't need a blog, and no login. Budget ₹40,000. Live no later than 15 Jan 2027.",
    );
    base = applyClientReply(base, "Launch on 20 Jan 2027, and we'll send photos.");

    // 1. "Add sign-up sheet for baking classes" -> not login (should NOT be readds_excluded)
    const v1 = lintScopeEdit('Add sign-up sheet for baking classes', base, { targetCardId: 'features' });
    console.info(`[VARIANT 1] Add sign-up sheet for baking classes -> [${v1.map((w) => w.kind).join(',') || 'none'}]`);
    expect(v1.some((w) => w.kind === 'readds_excluded')).toBe(false);
    expect(v1.some((w) => w.kind === 'unquoted_scope')).toBe(true);

    // 2. "Confirm the UPI merchant account with bank" -> should NOT false-trigger auth/readds_excluded
    const v2 = lintScopeEdit('Confirm the UPI merchant account with bank', base, { targetCardId: 'features' });
    console.info(`[VARIANT 2] Confirm the UPI merchant account with bank -> [${v2.map((w) => w.kind).join(',') || 'none'}]`);
    expect(v2.some((w) => w.kind === 'readds_excluded')).toBe(false);

    // 3. "Customer will send logo files" -> logo files were NOT quoted (unlike photos), so unquoted_scope
    const v3 = lintScopeEdit('Customer will send logo files', base, { targetCardId: 'content' });
    console.info(`[VARIANT 3] Customer will send logo files -> [${v3.map((w) => w.kind).join(',') || 'none'}]`);
    expect(v3.some((w) => w.kind === 'unquoted_scope')).toBe(true);

    // 4. "Add newsletter sign up" -> unquoted_scope, NOT readds_excluded
    const v4 = lintScopeEdit('Add newsletter sign up', base, { targetCardId: 'features' });
    console.info(`[VARIANT 4] Add newsletter sign up -> [${v4.map((w) => w.kind).join(',') || 'none'}]`);
    expect(v4.some((w) => w.kind === 'readds_excluded')).toBe(false);
    expect(v4.some((w) => w.kind === 'unquoted_scope')).toBe(true);

    // 5. "Check blog comments settings" -> blog was excluded, so MUST warn readds_excluded
    const v5 = lintScopeEdit('Check blog comments settings', base, { targetCardId: 'features' });
    console.info(`[VARIANT 5] Check blog comments settings -> [${v5.map((w) => w.kind).join(',') || 'none'}]`);
    expect(v5.some((w) => w.kind === 'readds_excluded')).toBe(true);

    // 6. "The client will send logo files" -> logo was never mentioned, must still flag unquoted_scope
    const v6 = lintScopeEdit('The client will send logo files', base, { targetCardId: 'content' });
    console.info(`[VARIANT 6] The client will send logo files -> [${v6.map((w) => w.kind).join(',') || 'none'}]`);
    expect(v6.some((w) => w.kind === 'unquoted_scope')).toBe(true);

    // 7. "Add booking sign-up for cake classes" -> not login, should flag unquoted_scope (not readds_excluded)
    const v7 = lintScopeEdit('Add booking sign-up for cake classes', base, { targetCardId: 'features' });
    console.info(`[VARIANT 7] Add booking sign-up for cake classes -> [${v7.map((w) => w.kind).join(',') || 'none'}]`);
    expect(v7.some((w) => w.kind === 'readds_excluded')).toBe(false);
    expect(v7.some((w) => w.kind === 'unquoted_scope')).toBe(true);

    // 8. "Create an account page for the bakery owner" -> must warn (readds_excluded since login is excluded)
    const v8 = lintScopeEdit('Create an account page for the bakery owner', base, { targetCardId: 'pages' });
    console.info(`[VARIANT 8] Create an account page for the bakery owner -> [${v8.map((w) => w.kind).join(',') || 'none'}]`);
    expect(v8.some((w) => w.kind === 'readds_excluded')).toBe(true);

    // 9. "Verify blog comments are off" -> negative restatement ("are off") classified by shared polarity as supporting the exclusion
    const v9 = lintScopeEdit('Verify blog comments are off', base, { targetCardId: 'features' });
    console.info(`[VARIANT 9] Verify blog comments are off -> [${v9.map((w) => w.kind).join(',') || 'none'}]`);
    expect(v9.some((w) => w.kind === 'readds_excluded')).toBe(false);

    // 10. Mixed inclusion + exclusion & negative restatements cleanly evaluate per-clause polarity
    const v10 = lintScopeEdit('Online ordering enabled; blog excluded per client', base, { targetCardId: 'features' });
    expect(v10.some((w) => w.kind === 'readds_excluded')).toBe(false);
    const v11 = lintScopeEdit('Confirm user login routes are not included', base, { targetCardId: 'features' });
    expect(v11.some((w) => w.kind === 'readds_excluded')).toBe(false);

    // 11. Latest-turn wins with reversal: turn 2 exclusion makes edit warn; turn 3 re-inclusion makes edit clean
    let chain = analyzeBriefRequest('Need a SaaS landing page with contact form and live chat.');
    chain = applyClientReply(chain, 'Actually drop the live chat widget.');
    expect(
      lintScopeEdit('Contact form and live chat widget', chain, { targetCardId: 'features' }).some(
        (w) => w.kind === 'readds_excluded',
      ),
    ).toBe(true);
    chain = applyClientReply(chain, 'Sorry, keep live chat back in.');
    expect(
      lintScopeEdit('Contact form and live chat widget', chain, { targetCardId: 'features' }).some(
        (w) => w.kind === 'readds_excluded',
      ),
    ).toBe(false);

    // 12. Determiner "no accounts and a blog" excludes accounts while keeping "a blog" Included
    const detBoundary = analyzeBriefRequest('No accounts and a blog');
    expect(detBoundary.items.find((i) => i.key === 'auth')?.scopeTag).toBe('Excluded');
    expect(detBoundary.items.find((i) => i.key === 'blog')?.scopeTag).toBe('Included');

    // 13. Builder Guess skips general style vague warnings ("simple") while keeping TBD/stuff/whatever & negative control
    expect(
      lintScopeEdit('Suggest a simple 1-page landing page', chain, {
        targetCardId: 'features',
        isBuilderGuess: true,
      }).some((w) => w.kind === 'adds_vague_wording'),
    ).toBe(false);
    expect(
      lintScopeEdit('Add cool stuff TBD', chain, {
        targetCardId: 'features',
        isBuilderGuess: true,
      }).some((w) => w.kind === 'adds_vague_wording'),
    ).toBe(true);
    expect(
      lintScopeEdit('Build a simple fast homepage', chain, {
        targetCardId: 'goal',
        isBuilderGuess: false,
      }).some((w) => w.kind === 'adds_vague_wording'),
    ).toBe(true);
  });

  it('avoids false alarms on lexicon-adjacent phrasing (hours, grid, email, review)', () => {
    const portfolio = analyzeBriefRequest(
      'Photography portfolio website with gallery page and contact page. No online store, no search filter, no email notifications, no customer reviews.',
    );

    const probes = [
      { text: 'Add studio opening hours', cardId: 'features' as const },
      { text: 'Gallery page with photo grid', cardId: 'pages' as const },
      { text: 'Contact page with email address', cardId: 'pages' as const },
      { text: 'Client will review the draft', cardId: 'done' as const },
      { text: 'Please review the design', cardId: 'done' as const },
    ];

    for (const probe of probes) {
      const warnings = lintScopeEdit(probe.text, portfolio, {
        targetCardId: probe.cardId,
        isBuilderGuess: true,
      });
      console.info(
        `[FALSE-ALARM PROBE] "${probe.text}" -> [${warnings.map((w) => `${w.kind}:${w.matchedConcept ?? ''}`).join(',') || 'none'}]`,
      );
      expect(warnings.some((w) => w.kind === 'readds_excluded')).toBe(false);
    }
  });

  it('avoids false alarms across all newly added lexicon concept groups (40 total groups)', () => {
    expect(SUPPORTED_LINT_CONCEPT_GROUPS).toHaveLength(40);

    // 1. Everyday builder/design wording when other features are excluded
    const excludedEvery = analyzeBriefRequest(
      'Brochure website with gallery page and brand guidelines. No FAQ, no file upload, no video player, no PWA offline mode, no pricing calculator, no e-signatures, no LMS courses, no WCAG audit, no logo design.',
    );

    const safeEverydayEdits = [
      { text: 'Logo colours match the brand', cardId: 'goal' as const },
      { text: 'Add help text under the form', cardId: 'features' as const },
      { text: 'Photo grid for the gallery page', cardId: 'pages' as const },
      { text: 'Make the layout work on phones', cardId: 'features' as const },
      { text: 'Fast page load speed', cardId: 'features' as const },
      { text: 'Standard keyboard focus states', cardId: 'features' as const },
    ];

    for (const probe of safeEverydayEdits) {
      const warnings = lintScopeEdit(probe.text, excludedEvery, {
        targetCardId: probe.cardId,
        isBuilderGuess: true,
      });
      console.info(
        `[40-GROUP SAFE PROBE] "${probe.text}" -> [${warnings.map((w) => `${w.kind}:${w.matchedConcept ?? ''}`).join(',') || 'none'}]`,
      );
      expect(warnings.some((w) => w.kind === 'readds_excluded')).toBe(false);
    }

    // 2. Quoted ordinary wording should produce zero warnings (not even unquoted_scope)
    const quotedHistory = analyzeBriefRequest(
      'Photography website with photo grid for the gallery page, mobile-responsive layout, FAQ section, and file upload for client raw photos.',
    );
    const cleanQuotedEdits = [
      { text: 'Photo grid for the gallery page', cardId: 'pages' as const },
      { text: 'Make the layout work on phones', cardId: 'features' as const },
      { text: 'FAQ section', cardId: 'features' as const },
      { text: 'File upload for client raw photos', cardId: 'features' as const },
    ];
    for (const probe of cleanQuotedEdits) {
      const warnings = lintScopeEdit(probe.text, quotedHistory, {
        targetCardId: probe.cardId,
      });
      console.info(
        `[40-GROUP QUOTED PROBE] "${probe.text}" -> [${warnings.map((w) => w.kind).join(',') || 'none'}]`,
      );
      expect(warnings).toHaveLength(0);
    }

    // 3. Exclusion restatements & offline/manual fallback channels must stay warning-free across card, checklist, guess, and unclear edits
    const restatementCases = [
      {
        request:
          'Salon website with services and hours. No online booking, clients call our front desk.',
        edits: ['no booking, phone only', 'booking handled by phone'],
        cardId: 'features' as const,
      },
      {
        request: 'Consulting site with services page. No live chat widget, use email instead.',
        edits: ['no live chat, email only'],
        cardId: 'features' as const,
      },
    ];

    for (const rc of restatementCases) {
      const a = analyzeBriefRequest(rc.request);
      const unclearItem = a.items.find((i) => i.status === 'Unclear');
      const excludedItem = a.items.find((i) => i.scopeTag === 'Excluded');
      for (const editText of rc.edits) {
        // Card edit without targetScopeTag (and with editingItemId when excluded)
        expect(
          lintScopeEdit(editText, a, {
            targetCardId: rc.cardId,
            editingItemId: excludedItem?.id,
          }),
        ).toEqual([]);
        // Checklist / custom task edit
        expect(lintScopeEdit(editText, a, { targetCardId: undefined })).toEqual([]);
        // Builder guess edit
        expect(
          lintScopeEdit(editText, a, { targetCardId: rc.cardId, isBuilderGuess: true }),
        ).toEqual([]);
        // Editing without targetScopeTag even if matching an unclear/open item id
        expect(
          lintScopeEdit(editText, a, {
            targetCardId: rc.cardId,
            editingItemId: unclearItem?.id,
          }),
        ).toEqual([]);
      }
    }

    // 4. B20-13 clinical PDFs / clinic hours / phone-only scheduling note stays clean
    const b20Patient = analyzeBriefRequest(
      'Parents should be able to download new-patient PDF forms and check office hours. Please do not add online appointment booking since our front desk schedules by phone.',
    );
    expect(
      lintScopeEdit(
        'Downloadable new-patient PDFs, clinic hours display, phone-only scheduling note',
        b20Patient,
        { targetCardId: 'features' },
      ),
    ).toEqual([]);
  });

  it('keeps replyLedger and cards synchronized across Reply #1..#4 chains and all 3 resolutions in real domains', () => {
    // Chain 1: Food ordering (FreshBite) — vague -> settled -> conflict (adopted_reply) -> conflict (kept_original)
    let food = analyzeBriefRequest(
      'Online food ordering website. No mobile app. No AI chatbot. Launch by 15 Jan 2027.',
    );
    food = applyClientReply(food, 'Looks good');
    food = applyClientReply(food, 'Add UPI and cash on delivery.');
    food = applyClientReply(food, 'Actually add a mobile app.');
    const cApp = food.conflicts.find((c) => /mobile app/i.test(c.summary));
    expect(cApp).toBeTruthy();
    if (cApp) {
      food = resolveScopeConflict(food, cApp.id, 'adopted_reply');
    }
    food = applyClientReply(food, 'Launch on 28 Jan 2027.');
    const cDate = food.conflicts.find((c) => c.cardId === 'deadline');
    expect(cDate).toBeTruthy();
    if (cDate) {
      food = resolveScopeConflict(food, cDate.id, 'kept_original');
    }

    expect(food.replyLedger).toHaveLength(4);
    expect(food.replyLedger?.[0]?.ignoredAsVague).toBe(true);
    expect(food.replyLedger?.[1]?.settledItems.length).toBeGreaterThan(0);
    expect(food.replyLedger?.[2]?.conflictsOpened[0]?.resolvedAction).toBe('adopted_reply');
    expect(food.replyLedger?.[3]?.conflictsOpened[0]?.resolvedAction).toBe('kept_original');
    expect(
      food.cards.goal.items.some((i) => i.provenance === 'reply' && i.scopeTag === 'Included'),
    ).toBe(true);

    // Chain 2: Healthcare (MediBridge) — conflict (marked_unclear) -> settled
    let health = analyzeBriefRequest(
      'Healthcare platform. No online appointment booking. We will provide doctor profiles.',
    );
    health = applyClientReply(health, 'Actually include online appointment booking.');
    const cBooking = health.conflicts[0];
    expect(cBooking).toBeTruthy();
    if (cBooking) {
      health = resolveScopeConflict(health, cBooking.id, 'marked_unclear');
    }
    health = applyClientReply(health, 'Add prescription uploads and SMS reminders.');
    expect(health.replyLedger).toHaveLength(2);
    expect(health.replyLedger?.[0]?.conflictsOpened[0]?.resolvedAction).toBe('marked_unclear');
    expect(health.cards.features.items.some((i) => i.status === 'Unclear')).toBe(true);
    expect(health.replyLedger?.[1]?.settledItems.length).toBeGreaterThan(0);
  });

  it('keeps unedited checklist removals dismissed across recompute, avoids redundant unquoted_scope on drops_constraint, respects negated extra vague words, and avoids ReDoS', () => {
    const base = analyzeBriefRequest(
      'Build a website with a blog. Budget ₹40,000. Live no later than 15 Jan 2027.',
    );

    // 1. Removing an unedited generated checklist item must stay removed after setCardBuilderGuess (recomputeAnalysis)
    const blogRow = base.checklist.find((r) => /blog/i.test(r.text))!;
    expect(blogRow).toBeDefined();
    const afterRemove = removeChecklistItem(base, blogRow.id);
    expect(afterRemove.checklist.some((r) => r.id === blogRow.id)).toBe(false);
    const afterRecompute = setCardBuilderGuess(afterRemove, 'goal', 'Small bakery');
    expect(afterRecompute.checklist.some((r) => /blog/i.test(r.text))).toBe(false);

    // 2. Weakening a confirmed explicit date/budget triggers drops_constraint without redundant unquoted_scope
    const dateItem = base.items.find((i) => i.key === 'deadline_date')!;
    const dateWarnings = lintScopeEdit('Next month', base, {
      editingItemId: dateItem.id,
      targetCardId: 'deadline',
      targetStatus: 'Confirmed',
      targetScopeTag: 'Included',
    });
    expect(dateWarnings.map((w) => w.kind)).toContain('drops_constraint');
    expect(dateWarnings.map((w) => w.kind)).not.toContain('unquoted_scope');

    // 3. Negated extra vague word ("not minimalist") must not trigger adds_vague_wording
    const negVague = lintScopeEdit('Design is not minimalist', base, {
      targetCardId: 'goal',
    });
    expect(negVague.some((w) => w.kind === 'adds_vague_wording')).toBe(false);

    // 4. Pathological punctuation/whitespace inputs must not trigger ReDoS
    const t0 = performance.now();
    const commaHostile = analyzeBriefRequest(','.repeat(2500) + 'a');
    lintScopeEdit('Add blog', commaHostile, { targetCardId: 'features' });
    lintScopeEdit('once' + ' '.repeat(30000) + 'x', base, { targetCardId: 'features' });
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('supports custom vague words, working-day caps, canonical currency budgets, omitted-tag exclusion edits, edited checklist dismissal warnings, adopted_reply cleanup, 2a/2b content resolution, and missing-* dedupe', () => {
    const base = analyzeBriefRequest(
      "Build a bakery website. We don't need a blog. Budget $5,000. Deliver within 10 working days.",
    );

    // 1. Custom vague words (affirmative vs negated vs repeated)
    const customFlag = lintScopeEdit('Make it punchy', base, {
      targetCardId: 'goal',
      customVagueWords: ['punchy'],
    });
    expect(customFlag.some((w) => w.kind === 'adds_vague_wording')).toBe(true);
    const customNeg = lintScopeEdit('Not punchy at all', base, {
      targetCardId: 'goal',
      customVagueWords: ['punchy'],
    });
    expect(customNeg.some((w) => w.kind === 'adds_vague_wording')).toBe(false);
    const customMixed = lintScopeEdit('Not punchy, keep it punchy', base, {
      targetCardId: 'goal',
      customVagueWords: ['punchy'],
    });
    expect(customMixed.some((w) => w.kind === 'adds_vague_wording')).toBe(true);

    // 2. Working-day duration cap & canonical budget comparison ($5,000 vs $5k vs ₹5,000)
    const capItem = base.items.find((i) => i.key === 'deadline_cap')!;
    expect(
      lintScopeEdit('Within 10 working days', base, {
        editingItemId: capItem.id,
        targetCardId: 'deadline',
        targetStatus: 'Confirmed',
        targetScopeTag: 'Included',
      }),
    ).toHaveLength(0);

    const budgetItem = base.items.find((i) => i.key === 'budget')!;
    expect(
      lintScopeEdit('Budget $5k', base, {
        editingItemId: budgetItem.id,
        targetCardId: 'goal',
        targetStatus: 'Confirmed',
        targetScopeTag: 'Included',
      }).some((w) => w.kind === 'drops_constraint'),
    ).toBe(false);
    expect(
      lintScopeEdit('Budget ₹5,000', base, {
        editingItemId: budgetItem.id,
        targetCardId: 'goal',
        targetStatus: 'Confirmed',
        targetScopeTag: 'Included',
      }).some((w) => w.kind === 'drops_constraint'),
    ).toBe(true);

    // 3. Editing excluded item without targetScopeTag still catches readds_excluded
    const excludedBlog = base.items.find((i) => i.key === 'blog')!;
    const readdOmittedTag = lintScopeEdit('Add blog section', base, {
      editingItemId: excludedBlog.id,
      targetCardId: 'features',
    });
    expect(readdOmittedTag.some((w) => w.kind === 'readds_excluded')).toBe(true);

    // 4. Dismissing an edited client-origin checklist item still warns via origin provenance
    const clientChk = base.checklist.find((c) => c.provenance === 'client')!;
    const editedChkState = editChecklistItem(base, clientChk.id, 'Edited bakery item');
    const editedRow = editedChkState.checklist.find((c) => c.text === 'Edited bakery item')!;
    const dismissWarn = lintChecklistDismissal(editedRow, editedChkState);
    expect(dismissWarn?.kind).toBe('drops_constraint');

    // 5. Removing excluded blog row, adopting reply "Actually add a blog", clears dismissed flag & negated clause
    const blogChk = base.checklist.find((c) => /blog/i.test(c.text))!;
    const afterDel = removeChecklistItem(base, blogChk.id);
    const conflicted = applyClientReply(afterDel, 'Actually add a blog');
    const adopted = resolveScopeConflict(conflicted, conflicted.conflicts[0].id, 'adopted_reply');
    expect(adopted.checklist.some((c) => c.text === 'Blog' && c.scopeTag === 'Included')).toBe(true);
    expect(
      lintScopeEdit('Add blog posts', adopted, { targetCardId: 'features' }).some(
        (w) => w.kind === 'readds_excluded',
      ),
    ).toBe(false);

    // 6. Content option 2a/2b conflict resolution & no duplicate missing-* when missing-pages edited to Unclear
    const contentInitial = analyzeBriefRequest('Website. We will supply all text and photos.');
    const contentItem = contentInitial.items.find((i) => i.key === 'content_owner')!;
    const contentConflictBase = applyClientReply(contentInitial, '2b', {
      targetItemId: contentItem.id,
    });
    const c2b = contentConflictBase.conflicts.find((c) => c.key === 'content_owner')!;
    expect(c2b).toBeDefined();
    const resolved2b = resolveScopeConflict(contentConflictBase, c2b.id, 'adopted_reply');
    expect(resolved2b.items.find((i) => i.key === 'content_owner')?.text).toMatch(/builder writes/i);

    const missingPages = base.items.find((i) => i.id === 'missing-pages')!;
    const editedMissing = updateBriefItem(base, missingPages.id, {
      status: 'Unclear',
      text: 'Client confirming page count',
    });
    expect(editedMissing.items.filter((i) => i.cardId === 'pages')).toHaveLength(1);
  });

  it('appends ordered conflict resolutionHistory without overwriting and persists keptLintWarnings into brief export section 4', () => {
    let state = applyClientReply(
      analyzeBriefRequest('Bakery website. No blog. Launch by 15 Jan 2027.'),
      'Actually add a blog',
    );
    const conflictId = state.conflicts[0].id;
    state = resolveScopeConflict(state, conflictId, 'adopted_reply', {
      decidedAt: '2026-12-18T10:00:00.000Z',
    });
    // Clicking the same option again does not append a duplicate consecutive entry
    state = resolveScopeConflict(state, conflictId, 'adopted_reply', {
      decidedAt: '2026-12-18T10:01:00.000Z',
    });
    state = resolveScopeConflict(state, conflictId, 'kept_original', {
      decidedAt: '2026-12-18T10:02:00.000Z',
    });
    state = resolveScopeConflict(state, conflictId, 'marked_unclear', {
      decidedAt: '2026-12-18T10:03:00.000Z',
    });

    const conflict = state.conflicts.find((c) => c.id === conflictId)!;
    expect(conflict.resolvedAction).toBe('marked_unclear');
    expect(conflict.resolutionHistory?.map((h) => h.action)).toEqual([
      'adopted_reply',
      'kept_original',
      'marked_unclear',
    ]);
    const ledgerConflict = state.replyLedger?.[0]?.conflictsOpened.find(
      (c) => c.conflictId === conflictId,
    );
    expect(ledgerConflict?.resolvedAction).toBe('marked_unclear');
    expect(ledgerConflict?.resolutionHistory?.map((h) => h.action)).toEqual([
      'adopted_reply',
      'kept_original',
      'marked_unclear',
    ]);

    // Persist "Keep anyway" acknowledgment and verify survival across card edits + brief export section 4
    const blogItem = state.items.find((i) => i.cardId === 'features')!;
    const withKept = recordKeptLintWarning(state, {
      cardId: 'features',
      itemId: blogItem.id,
      sourceLabel: 'Card edit',
      editText: 'Add recipe blog section',
      warningKinds: ['readds_excluded'],
      summary: 'Client excluded Blog / Articles / News',
      keptAt: '2026-12-18T10:05:00.000Z',
    });
    const afterNextEdit = updateBriefItem(withKept, blogItem.id, {
      text: 'Add recipe blog section',
      status: 'Confirmed',
      scopeTag: 'Included',
    });
    expect(afterNextEdit.keptLintWarnings).toHaveLength(1);
    expect(afterNextEdit.keptLintWarnings?.[0]?.editText).toBe('Add recipe blog section');

    const exported = formatBriefForCopy(afterNextEdit);
    expect(exported).toContain('4. BUILDER GUESSES / EDITS (NOT CONFIRMED BY CLIENT)');
    expect(exported).toContain('[Kept despite warning]');
    expect(exported).toContain('Add recipe blog section');
  });
});
