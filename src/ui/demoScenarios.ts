import type { CardId } from '../engine/index.ts';
import type { KnockTabId } from './types.ts';

export type DemoScenarioId = 'email' | 'whatsapp';
export type ImprovementId = 'impr1' | 'impr2' | 'impr3';

export interface ImprovementMeta {
  id: ImprovementId;
  shortLabel: string;
  title: string;
  color: 'amber' | 'indigo' | 'emerald';
}

export const DEMO_IMPROVEMENTS: Record<ImprovementId, ImprovementMeta> = {
  impr1: {
    id: 'impr1',
    shortLabel: 'Impr 1',
    title: 'Live Edit Linter',
    color: 'amber',
  },
  impr2: {
    id: 'impr2',
    shortLabel: 'Impr 2',
    title: 'Messy-Chat Splitter & Custom Vague Words',
    color: 'indigo',
  },
  impr3: {
    id: 'impr3',
    shortLabel: 'Impr 3',
    title: 'Locked Scope Baseline & ScopeCreep Diff',
    color: 'emerald',
  },
};

export interface DemoStepDef {
  id: string;
  title: string;
  tab: KnockTabId;
  summary: string;
  improvements: Array<{
    id: ImprovementId;
    where: string;
  }>;
}

export const DEMO_STEPS: readonly DemoStepDef[] = [
  {
    id: 'intake',
    title: 'New Project Intake',
    tab: 'review',
    summary:
      'Raw client email or WhatsApp paste plus optional custom vague words — everything runs locally in your browser.',
    improvements: [
      {
        id: 'impr2',
        where:
          'Custom vague words (like "vibey" or "snazzy") apply across both the original brief and future client replies.',
      },
    ],
  },
  {
    id: 'review',
    title: 'Review & Quote Highlights',
    tab: 'review',
    summary:
      'Every line accounted for: timestamps stripped cleanly, run-on clauses split, ambiguous negations and Hinglish fail closed.',
    improvements: [
      {
        id: 'impr2',
        where:
          'Switch between Source and Line-by-Line below to inspect exact quote offsets and clause flags.',
      },
    ],
  },
  {
    id: 'brief',
    title: 'Brief & Live Edit Linter',
    tab: 'brief',
    summary:
      'Clean document view of Deliverables, Exclusions & Phase 2, and Open Decisions — toggle Scope Cards & Linter to edit and test warnings.',
    improvements: [
      {
        id: 'impr1',
        where:
          'See the live lint preview above, or click Scope Cards & Linter below to trigger Revert, Move to Builder guess, or Keep anyway.',
      },
    ],
  },
  {
    id: 'checklist',
    title: 'Deliverables Checklist',
    tab: 'checklist',
    summary:
      'Tickable confirmed deliverables with source quotes; unconfirmed items stay disabled until verified; exclusions stay separate.',
    improvements: [
      {
        id: 'impr1',
        where:
          'Adding or editing a custom task runs live lint checks against excluded items and stated constraints.',
      },
    ],
  },
  {
    id: 'replies',
    title: 'Client Replies & Conflicts',
    tab: 'replies',
    summary:
      'Applied Reply #1 (fills an open gap) and Reply #2 (contradicts an earlier exclusion) side by side — nothing overwrites quietly.',
    improvements: [
      {
        id: 'impr1',
        where:
          'Review the side-by-side Contradictory Updates and Reply Ledger below — choosing Keep Original forces a "Client not yet informed" reminder.',
      },
      {
        id: 'impr2',
        where:
          'Custom vague words and clause splitting apply to every incoming client reply too.',
      },
    ],
  },
  {
    id: 'baseline-creep',
    title: 'Baseline v1 & Scope-Creep Check',
    tab: 'baseline',
    summary:
      'Locked immutable baseline v1 and ran a follow-up message — flagging mapped creep, date shifts, and unmapped novel requests.',
    improvements: [
      {
        id: 'impr3',
        where:
          'Notice "Not acknowledged by client", editable Copy reply drafts, and the honest "Not analyzed" unmapped clause callout.',
      },
    ],
  },
];

export interface DemoScenario {
  id: DemoScenarioId;
  label: string;
  subtitle: string;
  badge: string;
  rawText: string;
  customVagueWords: string[];
  lintEditText: string;
  lintEditCardId: CardId;
  builderGuessCardId: CardId;
  builderGuessText: string;
  reply1: string;
  reply2: string;
  replySummary: string;
  creepText: string;
}

export const DEMO_SCENARIOS: Record<DemoScenarioId, DemoScenario> = {
  email: {
    id: 'email',
    label: 'Email Brief',
    subtitle: 'Formal bakery redesign email with exclusions, custom vague word, conflicting replies, and scope creep.',
    badge: 'Formal Email',
    rawText: [
      'Subject: Bakery Website Redesign',
      '',
      'Hi team,',
      'We need a modern, snazzy website for our bakery with a photo gallery, contact form, and online ordering.',
      'We do not need a blog or live chat.',
      'Budget is ₹40,000 and target launch is 15 Jan 2027.',
      'Thanks,',
      'Maya',
    ].join('\n'),
    customVagueWords: ['snazzy'],
    lintEditText: 'Add blog and news section',
    lintEditCardId: 'features',
    builderGuessCardId: 'features',
    builderGuessText: 'Maybe add loyalty points in phase 2',
    reply1: '1A',
    reply2: 'Actually add a blog for seasonal cake stories.',
    replySummary: 'Reply #1 ("1A" — Client provides all content) · Reply #2 ("Actually add a blog for seasonal cake stories.")',
    creepText:
      'Also add a mobile app and shift launch to 28 Jan 2027. Please also integrate an MQTT oven temperature telemetry stream.',
  },
  whatsapp: {
    id: 'whatsapp',
    label: 'WhatsApp Chat',
    subtitle: 'Messy timestamped chat with run-ons, uncertain negation split, a Hinglish line, conflicting replies, and scope creep.',
    badge: 'Messy Chat',
    rawText: [
      '[18/12/26, 10:12] Rohan: hi need a simple cafe site with photo gallery contact form and menu page',
      '[18/12/26, 10:13] Rohan: no login and online ordering',
      '[18/12/26, 10:13] Rohan: budget is ₹25,000 target 20 Feb 2027 make it vibey please',
      '[18/12/26, 10:14] Rohan: blog abhi nahi chahiye',
    ].join('\n'),
    customVagueWords: ['vibey'],
    lintEditText: 'Add blog and user login',
    lintEditCardId: 'features',
    builderGuessCardId: 'pages',
    builderGuessText: 'Check whether allergen labels are needed on the menu page',
    reply1: 'Client provides all photos and text.',
    reply2: 'Actually add a blog and push launch to 5 Mar 2027.',
    replySummary: 'Reply #1 ("Client provides all photos and text.") · Reply #2 ("Actually add a blog and push launch to 5 Mar 2027.")',
    creepText:
      'Also add WhatsApp chat and move launch to 15 Mar 2027. Could you build an in-browser CAD floorplan annotation viewer?',
  },
};
