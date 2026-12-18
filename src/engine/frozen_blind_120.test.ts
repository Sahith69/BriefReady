import { describe, expect, it } from 'vitest';
import frozenBlindRaw from './fixtures/frozen_blind_120.json';
import {
  analyzeBriefRequest,
  applyClientReply,
  createScopeBaseline,
  diffAgainstScopeBaseline,
  formatScopeReceipt,
  lintScopeEdit,
  partitionChecklistItems,
} from './index.ts';
import type { BriefAnalysis, BriefItem, CardId } from './types.ts';

interface FrozenExtractionCase {
  id: string;
  domain: string;
  input: string;
  expectIncludedAny: string[];
  expectExcludedAny: string[];
  expectUnclearPresent?: boolean;
}

interface FrozenLintCase {
  id: string;
  request: string;
  reply?: string;
  editText: string;
  isBuilderGuess: boolean;
  targetCardId: CardId;
  expectedAction: 'warn' | 'clean';
}

interface FrozenCreepCase {
  id: string;
  baselineRequest: string;
  followupMessage: string;
  expectedFlagged: boolean;
  unmappedCustomFeature?: boolean;
}

interface FrozenBlindDataset {
  datasetVersion: string;
  description: string;
  extractionCases: FrozenExtractionCase[];
  lintCases: FrozenLintCase[];
  creepCases: FrozenCreepCase[];
}

const KEY_ALIAS_MAP: Record<string, string[]> = {
  chat: ['live_chat', 'chat'],
  faq: ['faq_help', 'faq', 'page:faq'],
  maps_location: ['maps', 'maps_location'],
  deadline_date: ['deadline_date', 'deadline_cap'],
  payments: ['payments', 'subscription_billing'],
  site_ecommerce: ['site_ecommerce', 'selling_intent'],
};

function matchesExpectedKey(actualKey: string, expectedKey: string): boolean {
  if (actualKey === expectedKey) return true;
  const aliases = KEY_ALIAS_MAP[expectedKey];
  return aliases ? aliases.includes(actualKey) : false;
}

function wilson95(successes: number, total: number): {
  pct: string;
  lowPct: string;
  highPct: string;
  formatted: string;
} {
  if (total === 0) {
    return { pct: '0.0%', lowPct: '0.0%', highPct: '0.0%', formatted: '0/0 (0.0%, 95% CI [0.0%, 0.0%])' };
  }
  const z = 1.959963984540054;
  const p = successes / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  const low = Math.max(0, center - half) * 100;
  const high = Math.min(1, center + half) * 100;
  const pct = `${(p * 100).toFixed(1)}%`;
  const lowPct = `${low.toFixed(1)}%`;
  const highPct = `${high.toFixed(1)}%`;
  return {
    pct,
    lowPct,
    highPct,
    formatted: `${successes}/${total} (${pct}, 95% Wilson CI [${lowPct}, ${highPct}])`,
  };
}

async function computeCanonicalSha256(data: FrozenBlindDataset): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const FROZEN_DATASET = frozenBlindRaw as FrozenBlindDataset;

function pickDeadlineEditingItemId(
  analysis: BriefAnalysis,
  tc: FrozenLintCase,
): string | undefined {
  if (tc.isBuilderGuess || tc.targetCardId !== 'deadline') {
    return undefined;
  }
  const deadlineItems = analysis.items.filter(
    (item) => item.cardId === 'deadline' && item.provenance !== 'builder',
  );
  if (deadlineItems.length === 0) return undefined;
  // Mirror editing the specific constraint row mentioned as uncertain/altered first, if any
  if (/\bbudget\b.*\b(?:flexible|tbd|open|approx|around|roughly)\b/i.test(tc.editText)) {
    const budgetItem = deadlineItems.find((i) => i.key === 'budget');
    if (budgetItem) return budgetItem.id;
  }
  return (
    deadlineItems.find((i) => i.key === 'deadline_date' || i.key === 'deadline_cap')?.id ??
    deadlineItems[0].id
  );
}

describe('Frozen 120-case blind out-of-distribution evaluation (untuned)', () => {
  const dataset = FROZEN_DATASET;
  // Pinned to Set #1's actual authoring date (2026-12-18) rather than a post-hoc pre-October date.
  // Prompts in Set #1 mix Oct-Dec 2026 deadlines with Jan-Mar 2027 dates; pinning 2026-07-01
  // artificially treated Oct-Dec 2026 dates as future (cutting WrongUnclear from 18/219 [8.2%]
  // to 3/219 [1.4%] on this evaluator, and from 17/219 to 2/219 under the pre-taxonomic check).
  const FROZEN_SET_1_REF_DATE = new Date('2026-12-18T00:00:00Z');
  const SENSITIVITY_MIDYEAR_REF_DATE = new Date('2026-07-01T00:00:00Z');

  it('keeps the frozen 120-case dataset intact with 40 extraction + 40 lint + 40 creep cases', async () => {
    const sha256 = await computeCanonicalSha256(dataset);
    expect(dataset.datasetVersion).toBe('1.0.0');
    expect(sha256).toBe('bb7f431c8a8b781c5cb2e456051c874b85e27866cbca49293be3546d96cc1ea2');
    expect(dataset.extractionCases).toHaveLength(40);
    expect(dataset.lintCases).toHaveLength(40);
    expect(dataset.creepCases).toHaveLength(40);
  });

  it('evaluates extraction (40 cases) untuned and enforces typed invariants across all inputs', () => {
    const scoreAtRefDate = (referenceDate: Date, enforceInvariants: boolean) => {
      let exactCasesPassed = 0;
      let includedHits = 0;
      let includedTotal = 0;
      let excludedHits = 0;
      let excludedTotal = 0;
      let unclearMatched = 0;
      let unclearEvaluated = 0;
      let safetyLeaks = 0;
      let wrongUnclear = 0;
      const misses: string[] = [];

      for (const tc of dataset.extractionCases) {
        const analysis = analyzeBriefRequest(tc.input, { referenceDate });

        if (enforceInvariants) {
          // Structural invariants hold even on unseen blind chats
          const { deliverables, notInScope, constraints } = partitionChecklistItems(analysis.checklist);
          expect(deliverables.length + notInScope.length + constraints.length).toBe(
            analysis.checklist.length,
          );
          for (const d of deliverables) {
            expect(d.kind).toBe('deliverable');
          }
          for (const e of notInScope) {
            expect(e.kind).toBe('exclusion');
          }
          for (const c of constraints) {
            expect(c.kind).toBe('constraint');
          }
          for (const item of analysis.items) {
            if (item.quote) {
              const msg = analysis.messages.find((m) => m.id === item.sourceMessageId);
              expect(msg?.text.includes(item.quote)).toBe(true);
            }
          }
        }

        const includedItems: BriefItem[] = analysis.items.filter(
          (i) => i.scopeTag === 'Included' || (!i.scopeTag && i.status === 'Confirmed'),
        );
        const excludedItems: BriefItem[] = analysis.items.filter(
          (i) => i.scopeTag === 'Excluded',
        );
        const unclearItems: BriefItem[] = analysis.items.filter(
          (i) => i.status === 'Unclear',
        );

        let casePassed = true;
        const missingInc: string[] = [];
        for (const expKey of tc.expectIncludedAny) {
          includedTotal += 1;
          if (includedItems.some((i) => i.key && matchesExpectedKey(i.key, expKey))) {
            includedHits += 1;
          } else {
            casePassed = false;
            missingInc.push(expKey);
            if (unclearItems.some((i) => i.key && matchesExpectedKey(i.key, expKey))) {
              wrongUnclear += 1;
            }
          }
        }

        const missingExc: string[] = [];
        for (const expKey of tc.expectExcludedAny) {
          excludedTotal += 1;
          if (excludedItems.some((i) => i.key && matchesExpectedKey(i.key, expKey))) {
            excludedHits += 1;
          } else {
            casePassed = false;
            missingExc.push(expKey);
            if (includedItems.some((i) => i.key && matchesExpectedKey(i.key, expKey))) {
              safetyLeaks += 1;
            }
          }
        }

        let unclearOk = true;
        if (typeof tc.expectUnclearPresent === 'boolean') {
          unclearEvaluated += 1;
          const hasUnclear =
            analysis.items.some((i) => i.status === 'Unclear') ||
            analysis.coverage.some(
              (c) => c.status === 'Unclear' || c.status === 'Confirmed + Unclear wording',
            );
          if (hasUnclear === tc.expectUnclearPresent) {
            unclearMatched += 1;
          } else {
            unclearOk = false;
            casePassed = false;
          }
        }

        if (casePassed) {
          exactCasesPassed += 1;
        } else {
          misses.push(
            `${tc.id}(${tc.domain}): missingInc=[${missingInc.join(',')}] missingExc=[${missingExc.join(',')}] unclearOk=${unclearOk}`,
          );
        }
      }

      return {
        exactCasesPassed,
        includedHits,
        includedTotal,
        excludedHits,
        excludedTotal,
        unclearMatched,
        unclearEvaluated,
        safetyLeaks,
        wrongUnclear,
        misses,
      };
    };

    const primary = scoreAtRefDate(FROZEN_SET_1_REF_DATE, true);
    const midyear = scoreAtRefDate(SENSITIVITY_MIDYEAR_REF_DATE, false);

    console.log(
      [
        `[FROZEN BLIND 120 - EXTRACTION (authoring ref=2026-12-18)]`,
        `  Full-case exact pass: ${wilson95(primary.exactCasesPassed, dataset.extractionCases.length).formatted}`,
        `  Included key recall:  ${wilson95(primary.includedHits, primary.includedTotal).formatted}`,
        `  Excluded key recall:  ${wilson95(primary.excludedHits, primary.excludedTotal).formatted}`,
        `  Unclear presence acc: ${wilson95(primary.unclearMatched, primary.unclearEvaluated).formatted}`,
        `  Safety leaks (Exc->Inc): ${wilson95(primary.safetyLeaks, primary.excludedTotal).formatted}`,
        `  Wrong Unclear (Inc->Unc): ${wilson95(primary.wrongUnclear, primary.includedTotal).formatted}`,
        `  Sensitivity (ref=2026-07-01 mid-year, pre-Oct deadlines): full=${wilson95(midyear.exactCasesPassed, dataset.extractionCases.length).formatted}, inc=${wilson95(midyear.includedHits, midyear.includedTotal).formatted}, wrongUnclear=${wilson95(midyear.wrongUnclear, midyear.includedTotal).formatted}`,
        `  Missed cases (${primary.misses.length}): ${primary.misses.join(' | ')}`,
      ].join('\n'),
    );
  });

  it('evaluates Live Edit Linter (40 cases) untuned and reports sensitivity/specificity with 95% Wilson CIs', () => {
    let exactMatched = 0;
    let warnMatched = 0;
    let warnTotal = 0;
    let cleanMatched = 0;
    let cleanTotal = 0;
    const misses: string[] = [];

    for (const tc of dataset.lintCases) {
      let analysis = analyzeBriefRequest(tc.request, {
        referenceDate: FROZEN_SET_1_REF_DATE,
      });
      if (tc.reply) {
        analysis = applyClientReply(analysis, tc.reply, {
          referenceDate: FROZEN_SET_1_REF_DATE,
        });
      }

      const editingItemId = pickDeadlineEditingItemId(analysis, tc);
      const warnings = lintScopeEdit(tc.editText, analysis, {
        targetCardId: tc.targetCardId,
        editingItemId,
        isBuilderGuess: tc.isBuilderGuess,
      });
      const actualAction = warnings.length > 0 ? 'warn' : 'clean';

      if (tc.expectedAction === 'warn') {
        warnTotal += 1;
        if (actualAction === 'warn') {
          warnMatched += 1;
          exactMatched += 1;
        } else {
          misses.push(`${tc.id} (expected warn, got clean; card=${tc.targetCardId}, guess=${tc.isBuilderGuess})`);
        }
      } else {
        cleanTotal += 1;
        if (actualAction === 'clean') {
          cleanMatched += 1;
          exactMatched += 1;
        } else {
          misses.push(
            `${tc.id} (expected clean, got [${warnings.map((w) => w.kind).join(',')}])`,
          );
        }
      }
    }

    const fp = cleanTotal - cleanMatched;
    console.log(
      [
        `[FROZEN BLIND 120 - LIVE EDIT LINTER]`,
        `  Overall accuracy:     ${wilson95(exactMatched, dataset.lintCases.length).formatted}`,
        `  Warn sensitivity:     ${wilson95(warnMatched, warnTotal).formatted}`,
        `  Clean specificity:    ${wilson95(cleanMatched, cleanTotal).formatted} (FP=${fp}/${cleanTotal})`,
        `  Missed cases (${misses.length}): ${misses.join(' | ')}`,
      ].join('\n'),
    );
  });

  it('evaluates Scope Creep Diff (40 cases) untuned, separating mapped vs unmapped free-form creep', () => {
    let exactMatched = 0;
    let mappedMatched = 0;
    let mappedTotal = 0;
    let unmappedFlagged = 0;
    let unmappedTotal = 0;
    let cleanMatched = 0;
    let cleanTotal = 0;
    const misses: string[] = [];

    for (const tc of dataset.creepCases) {
      const analysis = analyzeBriefRequest(tc.baselineRequest, {
        referenceDate: FROZEN_SET_1_REF_DATE,
      });
      const baseline = createScopeBaseline(analysis, { lockedAt: '2026-12-18T12:00:00.000Z' });
      const receipt = formatScopeReceipt(baseline);
      expect(receipt).toMatch(/not acknowledged by client/i);
      expect(receipt).not.toMatch(/\b\d+\s*(?:hours?|hrs?)\b/i);

      const diff = diffAgainstScopeBaseline(baseline, tc.followupMessage, {
        referenceDate: FROZEN_SET_1_REF_DATE,
      });
      const actualFlagged = diff.hasCreep;

      if (tc.expectedFlagged) {
        if (tc.unmappedCustomFeature) {
          unmappedTotal += 1;
          if (actualFlagged) {
            unmappedFlagged += 1;
            exactMatched += 1;
          } else {
            misses.push(`${tc.id} (unmapped free-form creep abstained/missed)`);
          }
        } else {
          mappedTotal += 1;
          if (actualFlagged) {
            mappedMatched += 1;
            exactMatched += 1;
          } else {
            misses.push(`${tc.id} (mapped creep missed)`);
          }
        }
      } else {
        cleanTotal += 1;
        if (!actualFlagged) {
          cleanMatched += 1;
          exactMatched += 1;
        } else {
          misses.push(
            `${tc.id} (expected clean, flagged [${diff.findings.map((f) => `${f.kind}:${f.newItemText}`).join('; ')}])`,
          );
        }
      }
    }

    const fp = cleanTotal - cleanMatched;
    console.log(
      [
        `[FROZEN BLIND 120 - SCOPE CREEP DIFF]`,
        `  Overall accuracy:     ${wilson95(exactMatched, dataset.creepCases.length).formatted}`,
        `  Mapped creep recall:  ${wilson95(mappedMatched, mappedTotal).formatted}`,
        `  Unmapped free-form:   ${wilson95(unmappedFlagged, unmappedTotal).formatted}`,
        `  Clean specificity:    ${wilson95(cleanMatched, cleanTotal).formatted} (FP=${fp}/${cleanTotal})`,
        `  Missed/Abstained (${misses.length}): ${misses.join(' | ')}`,
      ].join('\n'),
    );
  });
});
