import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_LINT_CONCEPT_GROUPS,
  analyzeBriefRequest,
  applyClientReply,
  lintChecklistDismissal,
  lintScopeEdit,
  resolveScopeConflict,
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
});
