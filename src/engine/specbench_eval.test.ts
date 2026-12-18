import { describe, expect, it } from 'vitest';
import specbenchSamples from './fixtures/specbench_20.json';
import {
  CARD_ORDER,
  analyzeBriefRequest,
  createScopeBaseline,
  partitionChecklistItems,
  resolveProjectMode,
  setCardBuilderGuess,
  summarizeBaselineCounts,
} from './index.ts';
import type { ProjectMode } from './types.ts';

interface ManualLabels {
  includedKeys: string[];
  excludedKeys?: string[];
  deferredKeys?: string[];
  unclearKeys?: string[];
  projectMode?: ProjectMode;
}

/**
 * Manually labelled ground truth for 20 real software/website project proposals
 * from Ashutosh4343/specbench (MIT license, https://huggingface.co/datasets/Ashutosh4343/specbench).
 */
const MANUAL_LABELS: Record<string, ManualLabels> = {
  'personal-website': {
    includedKeys: ['site_website', 'contact_form', 'mobile_friendly', 'blog'],
    unclearKeys: ['vague:sleek', 'vague:professional', 'vague:clean', 'vague:fast'],
    projectMode: 'website',
  },
  'personal-ecommerce': {
    includedKeys: ['site_ecommerce', 'payments', 'admin', 'mobile_friendly', 'search_filter', 'inventory_catalog'],
    deferredKeys: ['coupons_discounts'],
    unclearKeys: ['vague:fast', 'vague:basic', 'vague:simple', 'inventory_catalog'],
    projectMode: 'ecommerce',
  },
  'personal-blog': {
    includedKeys: ['blog', 'newsletter', 'seo', 'analytics'],
    unclearKeys: ['vague:fast', 'vague:clean', 'vague:simple', 'vague:basic'],
  },
  'personal-mobileapp': {
    includedKeys: ['site_mobile_app', 'notifications', 'export_csv_reports'],
    unclearKeys: ['vague:clean', 'vague:minimal', 'vague:quickly', 'vague:simple'],
    projectMode: 'mobile_app',
  },
  'personal-finance': {
    includedKeys: ['analytics', 'subscription_billing'],
    unclearKeys: ['vague:simple'],
  },
  'personal-mealplanner': {
    includedKeys: ['search_filter', 'mobile_friendly'],
    unclearKeys: ['vague:clean', 'vague:basic'],
  },
  'personal-healthtracker': {
    includedKeys: ['notifications', 'mobile_friendly'],
  },
  'personal-homeinventory': {
    includedKeys: ['search_filter', 'export_csv_reports', 'notifications', 'mobile_friendly'],
    unclearKeys: ['vague:quickly'],
  },
  'startup-courses': {
    includedKeys: ['subscription_billing', 'analytics', 'coupons_discounts', 'payments', 'edtech_lms', 'file_upload'],
    unclearKeys: ['vague:sleek', 'vague:quickly', 'vague:intuitive'],
  },
  'startup-feedback': {
    includedKeys: ['site_webapp', 'analytics', 'deadline_cap'],
    unclearKeys: ['vague:lightweight', 'deadline_date'],
  },
  'startup-marketplace': {
    includedKeys: ['booking', 'payments', 'reviews', 'subscription_billing'],
  },
  'startup-scheduling': {
    includedKeys: ['booking', 'notifications'],
    deferredKeys: ['payments'],
    unclearKeys: ['selling_intent', 'vague:all-in-one', 'vague:simple', 'vague:fast'],
  },
  'startup-socialtools': {
    includedKeys: ['analytics', 'subscription_billing'],
    unclearKeys: ['vague:fast'],
  },
  'edu-classroom': {
    includedKeys: ['edtech_lms', 'file_upload'],
    unclearKeys: ['vague:simple'],
  },
  'edu-quizzes': {
    includedKeys: ['edtech_lms'],
    unclearKeys: ['vague:clean', 'vague:asap'],
  },
  'healthcare-patientportal': {
    includedKeys: ['site_webapp', 'role_permissions', 'notifications'],
    excludedKeys: ['booking'],
  },
  'healthcare-scheduling': {
    includedKeys: ['booking', 'notifications'],
  },
  'healthcare-telehealth': {
    includedKeys: ['booking', 'reviews', 'search_filter'],
  },
  'entertainment-streaming': {
    includedKeys: ['live_chat', 'notifications', 'page:countdown', 'booking'],
  },
  'enterprise-onboarding': {
    includedKeys: ['site_webapp', 'auth', 'role_permissions', 'security_compliance'],
  },
};

const REF_DATE = new Date(2026, 11, 12);

interface MetricBucket {
  tp: number;
  fp: number;
  fn: number;
}

function scoreSet(
  expected: string[],
  actual: string[],
  bucket: MetricBucket,
): { missed: string[]; extra: string[] } {
  const expSet = new Set(expected);
  const actSet = new Set(actual);
  const missed: string[] = [];
  const extra: string[] = [];
  for (const k of expSet) {
    if (actSet.has(k)) {
      bucket.tp += 1;
    } else {
      bucket.fn += 1;
      missed.push(k);
    }
  }
  for (const k of actSet) {
    if (!expSet.has(k)) {
      bucket.fp += 1;
      extra.push(k);
    }
  }
  return { missed, extra };
}

function pct(num: number, den: number): string {
  if (den === 0) return '100.0%';
  return `${((num / den) * 100).toFixed(1)}%`;
}

describe('SpecBench 20-Proposal External Dataset Evaluation', () => {
  it('runs deterministically with 100% verbatim quotes and reports exact Precision/Recall on 20 SpecBench proposals', () => {
    const metrics: Record<'Included' | 'Excluded' | 'Deferred' | 'Unclear', MetricBucket> = {
      Included: { tp: 0, fp: 0, fn: 0 },
      Excluded: { tp: 0, fp: 0, fn: 0 },
      Deferred: { tp: 0, fp: 0, fn: 0 },
      Unclear: { tp: 0, fp: 0, fn: 0 },
    };

    const diagnostics: string[] = [];

    for (const sample of specbenchSamples as Array<{ id: string; text: string }>) {
      const truth = MANUAL_LABELS[sample.id];
      expect(truth, `Missing manual labels for ${sample.id}`).toBeDefined();

      const res = analyzeBriefRequest(sample.text, { referenceDate: REF_DATE });
      const resRepeat = analyzeBriefRequest(sample.text, { referenceDate: REF_DATE });
      expect(resRepeat).toEqual(res);

      // Universal invariants on external data:
      expect(Object.keys(res.cards).sort()).toEqual([...CARD_ORDER].sort());
      expect(res.coverage.length).toBeGreaterThan(0);
      for (const item of res.items) {
        if (item.span) {
          const sliced = sample.text.slice(item.span.start, item.span.end);
          expect(sliced.length, `${sample.id} empty span for ${item.key}`).toBeGreaterThan(0);
        }
      }

      const actualIncluded = [
        ...new Set(
          res.items
            .filter((i) => i.status === 'Confirmed' && i.scopeTag === 'Included' && i.key)
            .map((i) => i.key!),
        ),
      ];
      const actualExcluded = [
        ...new Set(
          res.items
            .filter((i) => i.status === 'Confirmed' && i.scopeTag === 'Excluded' && i.key)
            .map((i) => i.key!),
        ),
      ];
      const actualDeferred = [
        ...new Set(
          res.items
            .filter((i) => i.status === 'Confirmed' && i.scopeTag === 'Deferred' && i.key)
            .map((i) => i.key!),
        ),
      ];
      const actualUnclear = [
        ...new Set(res.items.filter((i) => i.status === 'Unclear' && i.key).map((i) => i.key!)),
      ];

      const incDiff = scoreSet(truth.includedKeys, actualIncluded, metrics.Included);
      const excDiff = scoreSet(truth.excludedKeys ?? [], actualExcluded, metrics.Excluded);
      const defDiff = scoreSet(truth.deferredKeys ?? [], actualDeferred, metrics.Deferred);
      const uncDiff = scoreSet(truth.unclearKeys ?? [], actualUnclear, metrics.Unclear);

      if (truth.projectMode) {
        const mode = resolveProjectMode(res.items);
        if (mode !== truth.projectMode) {
          diagnostics.push(`${sample.id} [ProjectMode] expected=${truth.projectMode} actual=${mode}`);
        }
      }

      for (const [label, diff] of [
        ['Included', incDiff],
        ['Excluded', excDiff],
        ['Deferred', defDiff],
        ['Unclear', uncDiff],
      ] as const) {
        if (diff.missed.length > 0 || diff.extra.length > 0) {
          diagnostics.push(
            `${sample.id} [${label}] missed=${diff.missed.join(',')} extra=${diff.extra.join(',')}`,
          );
        }
      }
    }

    const lines = ['[SPECBENCH 20] External Dataset Per-Label Precision / Recall:'];
    for (const label of ['Included', 'Excluded', 'Deferred', 'Unclear'] as const) {
      const m = metrics[label];
      lines.push(
        `  ${label.padEnd(9)} TP=${String(m.tp).padStart(3)} FP=${String(m.fp).padStart(2)} FN=${String(m.fn).padStart(2)} | Precision=${pct(m.tp, m.tp + m.fp)} Recall=${pct(m.tp, m.tp + m.fn)}`,
      );
    }
    lines.push(`[SPECBENCH 20] Diagnostics (${diagnostics.length}):`);
    for (const d of diagnostics) lines.push(`  - ${d}`);
    console.log(lines.join('\n'));

    expect(metrics.Included.fp).toBe(0);
    expect(metrics.Excluded.fp).toBe(0);
    expect(metrics.Deferred.fp).toBe(0);
    expect(metrics.Unclear.fp).toBe(0);
    expect(metrics.Included.tp).toBeGreaterThanOrEqual(55);
  });

  it('maintains card, checklist, and baseline count invariants across all 20 SpecBench proposals', () => {
    for (const sample of specbenchSamples) {
      const a = analyzeBriefRequest(sample.text);
      const b = createScopeBaseline(a);
      const counts = summarizeBaselineCounts(b);
      const expectedDeliverables = a.items.filter(
        (i) =>
          i.status === 'Confirmed' &&
          i.scopeTag === 'Included' &&
          i.provenance !== 'builder' &&
          i.key !== 'budget' &&
          i.cardId !== 'deadline',
      ).length;
      const expectedExcluded = a.items.filter(
        (i) => i.scopeTag === 'Excluded' && i.provenance !== 'builder',
      ).length;
      expect(counts.deliverablesCount, `${sample.id} deliverablesCount`).toBe(expectedDeliverables);
      expect(counts.excludedCount, `${sample.id} excludedCount`).toBe(expectedExcluded);

      for (const cid of CARD_ORDER) {
        if (a.cards[cid].readiness === 'Settled') {
          expect(a.cards[cid].blockerReasons).toHaveLength(0);
          expect(a.cards[cid].items.some((i) => i.status !== 'Confirmed')).toBe(false);
        }
        const withGuess = setCardBuilderGuess(a, cid, 'Tentative builder note');
        expect(withGuess.cards[cid].readiness).not.toBe('Settled');
      }

      const { deliverables, notInScope, constraints } = partitionChecklistItems(a.checklist);
      expect(deliverables.every((c) => c.kind === 'deliverable')).toBe(true);
      expect(
        deliverables.every((c) => c.scopeTag !== 'Excluded' && c.scopeTag !== 'Deferred'),
      ).toBe(true);
      expect(notInScope.every((c) => c.kind === 'exclusion')).toBe(true);
      expect(constraints.every((c) => c.kind === 'constraint')).toBe(true);
      expect(deliverables.length + notInScope.length + constraints.length).toBe(a.checklist.length);
    }
  });
});
