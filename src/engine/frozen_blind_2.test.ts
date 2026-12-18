import { describe, expect, it } from 'vitest';
import frozenBlind2Raw from './fixtures/frozen_blind_2.json';
import frozenRealRaw from './fixtures/frozen_blind_2_real.json';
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

interface Frozen2ExtractionCase {
  id: string;
  stratum: 'english_messy' | 'hinglish' | 'voice_note' | 'multi_turn' | 'abstain';
  domain: string;
  input: string;
  replies?: string[];
  expectIncludedAny: string[];
  expectExcludedAny: string[];
  expectAbstainOrUnclear: boolean;
}

interface Frozen2LintCase {
  id: string;
  stratum:
    | 'hinglish_edit'
    | 'voice_note'
    | 'multi_turn'
    | 'mixed_polarity'
    | 'vague_or_drop'
    | 'abstain_clean';
  request: string;
  replies?: string[];
  editText: string;
  isBuilderGuess: boolean;
  targetCardId: CardId;
  expectedAction: 'warn' | 'clean';
}

interface Frozen2CreepCase {
  id: string;
  stratum:
    | 'english_clean'
    | 'hinglish'
    | 'voice_note'
    | 'multi_turn_baseline'
    | 'unmapped_abstain';
  baselineRequest: string;
  baselineReplies?: string[];
  followupMessage: string;
  expectedFlagged: boolean;
  unmappedCustomFeature: boolean;
  expectUnclearOrAbstain: boolean;
}

interface FrozenBlind2Dataset {
  datasetVersion: string;
  description: string;
  extractionCases: Frozen2ExtractionCase[];
  lintCases: Frozen2LintCase[];
  creepCases: Frozen2CreepCase[];
}

interface RealChatCase {
  id: string;
  sourceRow: number;
  domain: string;
  input: string;
  expectIncludedAny: string[];
  expectDeferredAny: string[];
  expectExcludedAny: string[];
  expectUnclearPresent: boolean;
}

interface RealChatsDataset {
  datasetVersion: string;
  source: string;
  cases: RealChatCase[];
}

const KEY_ALIAS_MAP: Record<string, string[]> = {
  website: ['site_website', 'website'],
  ecommerce: ['site_ecommerce', 'selling_intent'],
  webapp: ['site_webapp', 'webapp'],
  portfolio: ['site_portfolio', 'portfolio'],
  landing_page: ['site_landing', 'landing_page'],
  mobile_app: ['site_mobile_app', 'mobile_app'],
  chat: ['live_chat', 'chat'],
  live_chat: ['live_chat', 'chat'],
  faq: ['faq_help', 'faq', 'page:faq'],
  maps_location: ['maps', 'maps_location'],
  maps: ['maps', 'maps_location'],
  deadline_date: ['deadline_date', 'deadline_cap'],
  payments: ['payments', 'subscription_billing'],
};

function matchesExpectedKey(actualKey: string, expectedKey: string): boolean {
  if (actualKey === expectedKey) return true;
  const aliases = KEY_ALIAS_MAP[expectedKey];
  return aliases ? aliases.includes(actualKey) : false;
}

function wilson95(successes: number, total: number): string {
  if (total === 0) return '0/0 (0.0%, 95% CI [0.0%, 0.0%])';
  const z = 1.959963984540054;
  const p = successes / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  const low = Math.max(0, center - half) * 100;
  const high = Math.min(1, center + half) * 100;
  return `${successes}/${total} (${(p * 100).toFixed(1)}%, 95% Wilson CI [${low.toFixed(1)}%, ${high.toFixed(1)}%])`;
}

async function computeCanonicalSha256(data: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function pickDeadlineEditingItemId(
  analysis: BriefAnalysis,
  tc: Frozen2LintCase,
): string | undefined {
  if (tc.isBuilderGuess || tc.targetCardId !== 'deadline') {
    return undefined;
  }
  const deadlineItems = analysis.items.filter(
    (item) => item.cardId === 'deadline' && item.provenance !== 'builder',
  );
  if (deadlineItems.length === 0) return undefined;
  if (/\bbudget\b.*\b(?:flexible|tbd|open|approx|around|roughly)\b/i.test(tc.editText)) {
    const budgetItem = deadlineItems.find((i) => i.key === 'budget');
    if (budgetItem) return budgetItem.id;
  }
  return (
    deadlineItems.find((i) => i.key === 'deadline_date' || i.key === 'deadline_cap')?.id ??
    deadlineItems[0].id
  );
}

const FROZEN_SET_2 = frozenBlind2Raw as FrozenBlind2Dataset;
const REAL_CHATS = frozenRealRaw as RealChatsDataset;

describe('Frozen Blind Set #2 (Hinglish, voice-notes, multi-turn, abstain + anonymized real chats, untuned)', () => {
  const FROZEN_SET_2_REF_DATE = new Date('2026-12-18T00:00:00Z');

  it('verifies canonical SHA-256 hashes and exact stratum sizes of Blind Set #2 and Real Chats', async () => {
    const sha2 = await computeCanonicalSha256(FROZEN_SET_2);
    const shaReal = await computeCanonicalSha256(REAL_CHATS);
    expect(sha2).toBe('0dbc9c278d1f3c78713f91a0801cad6cbbadd5f7e745c751548044a076330d5c');
    expect(shaReal).toBe('74bc3b5640517e0a60f8aa8e0c6930baf92a2027f534128d34c91a765cd6229e');
    expect(FROZEN_SET_2.extractionCases).toHaveLength(40);
    expect(FROZEN_SET_2.lintCases).toHaveLength(40);
    expect(FROZEN_SET_2.creepCases).toHaveLength(40);
    expect(REAL_CHATS.cases).toHaveLength(16);
  });

  it('evaluates Blind Set #2 extraction (40 cases across 5 strata including abstain-is-correct)', () => {
    let exactCasesPassed = 0;
    let includedHits = 0;
    let includedTotal = 0;
    let excludedHits = 0;
    let excludedTotal = 0;
    let abstainCorrect = 0;
    let abstainTotal = 0;
    const byStratum = new Map<string, { pass: number; total: number; incHit: number; incTot: number; excHit: number; excTot: number }>();
    const misses: string[] = [];

    for (const tc of FROZEN_SET_2.extractionCases) {
      let analysis = analyzeBriefRequest(tc.input, {
        referenceDate: FROZEN_SET_2_REF_DATE,
      });
      for (const reply of tc.replies ?? []) {
        analysis = applyClientReply(analysis, reply, {
          referenceDate: FROZEN_SET_2_REF_DATE,
        });
      }

      const { deliverables, notInScope, constraints } = partitionChecklistItems(analysis.checklist);
      expect(deliverables.length + notInScope.length + constraints.length).toBe(analysis.checklist.length);

      for (const item of analysis.items) {
        if (item.quote) {
          const msg = analysis.messages.find((m) => m.id === item.sourceMessageId);
          expect(msg?.text.includes(item.quote)).toBe(true);
        }
      }

      const includedItems: BriefItem[] = analysis.items.filter(
        (i) => i.scopeTag === 'Included' || (!i.scopeTag && i.status === 'Confirmed'),
      );
      const excludedItems: BriefItem[] = analysis.items.filter((i) => i.scopeTag === 'Excluded');

      const st = byStratum.get(tc.stratum) ?? { pass: 0, total: 0, incHit: 0, incTot: 0, excHit: 0, excTot: 0 };
      st.total += 1;

      if (tc.stratum === 'abstain') {
        abstainTotal += 1;
        // Abstain is correct only if zero confirmed deliverables/goals are hallucinated
        if (includedItems.length === 0 && excludedItems.length === 0) {
          abstainCorrect += 1;
          exactCasesPassed += 1;
          st.pass += 1;
        } else {
          misses.push(
            `${tc.id}(abstain hallucinated [${includedItems.map((i) => `${i.key}:${i.quote}`).join(',')}])`,
          );
        }
        byStratum.set(tc.stratum, st);
        continue;
      }

      let casePassed = true;
      const missingInc: string[] = [];
      for (const expKey of tc.expectIncludedAny) {
        includedTotal += 1;
        st.incTot += 1;
        if (includedItems.some((i) => i.key && matchesExpectedKey(i.key, expKey))) {
          includedHits += 1;
          st.incHit += 1;
        } else {
          casePassed = false;
          missingInc.push(expKey);
        }
      }

      const missingExc: string[] = [];
      for (const expKey of tc.expectExcludedAny) {
        excludedTotal += 1;
        st.excTot += 1;
        if (excludedItems.some((i) => i.key && matchesExpectedKey(i.key, expKey))) {
          excludedHits += 1;
          st.excHit += 1;
        } else {
          casePassed = false;
          missingExc.push(expKey);
        }
      }

      if (casePassed) {
        exactCasesPassed += 1;
        st.pass += 1;
      } else {
        misses.push(`${tc.id}[${tc.stratum}]: missInc=[${missingInc.join(',')}] missExc=[${missingExc.join(',')}]`);
      }
      byStratum.set(tc.stratum, st);
    }

    const stratumSummary = Array.from(byStratum.entries()).map(
      ([s, v]) => `    ${s.padEnd(14)} pass=${v.pass}/${v.total} inc=${v.incHit}/${v.incTot} exc=${v.excHit}/${v.excTot}`,
    );
    console.log(
      [
        `[FROZEN BLIND SET #2 - EXTRACTION (40)]`,
        `  Overall full-case pass: ${wilson95(exactCasesPassed, FROZEN_SET_2.extractionCases.length)}`,
        `  Non-abstain inc recall: ${wilson95(includedHits, includedTotal)}`,
        `  Non-abstain exc recall: ${wilson95(excludedHits, excludedTotal)}`,
        `  Abstain-is-correct acc: ${wilson95(abstainCorrect, abstainTotal)}`,
        ...stratumSummary,
        `  Misses (${misses.length}): ${misses.join(' | ')}`,
      ].join('\n'),
    );
  });

  it('evaluates Blind Set #2 Live Edit Linter (40 cases across 6 strata)', () => {
    let exactMatched = 0;
    let warnMatched = 0;
    let warnTotal = 0;
    let cleanMatched = 0;
    let cleanTotal = 0;
    const byStratum = new Map<string, { ok: number; total: number }>();
    const misses: string[] = [];

    for (const tc of FROZEN_SET_2.lintCases) {
      let analysis = analyzeBriefRequest(tc.request, {
        referenceDate: FROZEN_SET_2_REF_DATE,
      });
      for (const reply of tc.replies ?? []) {
        analysis = applyClientReply(analysis, reply, {
          referenceDate: FROZEN_SET_2_REF_DATE,
        });
      }

      const editingItemId = pickDeadlineEditingItemId(analysis, tc);
      const warnings = lintScopeEdit(tc.editText, analysis, {
        targetCardId: tc.targetCardId,
        editingItemId,
        isBuilderGuess: tc.isBuilderGuess,
      });
      const actualAction = warnings.length > 0 ? 'warn' : 'clean';
      const st = byStratum.get(tc.stratum) ?? { ok: 0, total: 0 };
      st.total += 1;

      const ok = actualAction === tc.expectedAction;
      if (ok) {
        exactMatched += 1;
        st.ok += 1;
      } else {
        misses.push(
          `${tc.id}[${tc.stratum}] exp=${tc.expectedAction} got=${actualAction}([${warnings.map((w) => w.kind).join(',')}])`,
        );
      }
      if (tc.expectedAction === 'warn') {
        warnTotal += 1;
        if (ok) warnMatched += 1;
      } else {
        cleanTotal += 1;
        if (ok) cleanMatched += 1;
      }
      byStratum.set(tc.stratum, st);
    }

    const stratumSummary = Array.from(byStratum.entries()).map(
      ([s, v]) => `    ${s.padEnd(16)} ${wilson95(v.ok, v.total)}`,
    );
    console.log(
      [
        `[FROZEN BLIND SET #2 - LIVE EDIT LINTER (40)]`,
        `  Overall accuracy:       ${wilson95(exactMatched, FROZEN_SET_2.lintCases.length)}`,
        `  Warn sensitivity:       ${wilson95(warnMatched, warnTotal)}`,
        `  Clean specificity:      ${wilson95(cleanMatched, cleanTotal)}`,
        ...stratumSummary,
        `  Misses (${misses.length}): ${misses.join(' | ')}`,
      ].join('\n'),
    );
  });

  it('evaluates Blind Set #2 ScopeCreep Diff (40 cases across multi-turn, Hinglish, voice-note, unmapped/abstain)', () => {
    let exactMatched = 0;
    let mappedMatched = 0;
    let mappedTotal = 0;
    let unmappedMatched = 0;
    let unmappedTotal = 0;
    let cleanMatched = 0;
    let cleanTotal = 0;
    let abstainSafe = 0;
    let abstainTotal = 0;
    const byStratum = new Map<string, { ok: number; total: number }>();
    const misses: string[] = [];

    for (const tc of FROZEN_SET_2.creepCases) {
      let analysis = analyzeBriefRequest(tc.baselineRequest, {
        referenceDate: FROZEN_SET_2_REF_DATE,
      });
      for (const reply of tc.baselineReplies ?? []) {
        analysis = applyClientReply(analysis, reply, {
          referenceDate: FROZEN_SET_2_REF_DATE,
        });
      }
      const baseline = createScopeBaseline(analysis, { lockedAt: '2026-12-18T12:00:00.000Z' });
      const receipt = formatScopeReceipt(baseline);
      expect(receipt).toContain('LOCKED SCOPE RECEIPT');

      const diff = diffAgainstScopeBaseline(baseline, tc.followupMessage, {
        referenceDate: FROZEN_SET_2_REF_DATE,
      });
      const actualFlagged = diff.hasCreep;
      const st = byStratum.get(tc.stratum) ?? { ok: 0, total: 0 };
      st.total += 1;

      const ok = actualFlagged === tc.expectedFlagged;
      if (ok) {
        exactMatched += 1;
        st.ok += 1;
      } else {
        misses.push(
          `${tc.id}[${tc.stratum}] expFlag=${tc.expectedFlagged} got=[${diff.findings.map((f) => `${f.kind}:${f.newItemText}`).join('; ')}]`,
        );
      }

      if (tc.expectedFlagged) {
        if (tc.unmappedCustomFeature) {
          unmappedTotal += 1;
          if (ok) unmappedMatched += 1;
        } else {
          mappedTotal += 1;
          if (ok) mappedMatched += 1;
        }
      } else {
        cleanTotal += 1;
        if (ok) cleanMatched += 1;
        if (tc.expectUnclearOrAbstain) {
          abstainTotal += 1;
          if (!diff.hasCreep) abstainSafe += 1;
        }
      }
      byStratum.set(tc.stratum, st);
    }

    const stratumSummary = Array.from(byStratum.entries()).map(
      ([s, v]) => `    ${s.padEnd(20)} ${wilson95(v.ok, v.total)}`,
    );
    console.log(
      [
        `[FROZEN BLIND SET #2 - SCOPE CREEP DIFF (40)]`,
        `  Overall accuracy:       ${wilson95(exactMatched, FROZEN_SET_2.creepCases.length)}`,
        `  Mapped creep recall:    ${wilson95(mappedMatched, mappedTotal)}`,
        `  Unmapped free-form:     ${wilson95(unmappedMatched, unmappedTotal)}`,
        `  Clean specificity:      ${wilson95(cleanMatched, cleanTotal)}`,
        `  Clean abstain-safe:     ${wilson95(abstainSafe, abstainTotal)}`,
        ...stratumSummary,
        `  Misses/Abstained (${misses.length}): ${misses.join(' | ')}`,
      ].join('\n'),
    );
  });

  it('evaluates separate anonymized Real Client Briefs stratum (16 genuine public freelance postings)', () => {
    let fullCasesPassed = 0;
    let includedHits = 0;
    let includedTotal = 0;
    let deferredHits = 0;
    let deferredTotal = 0;
    let unclearAcc = 0;
    const misses: string[] = [];

    for (const tc of REAL_CHATS.cases) {
      const analysis = analyzeBriefRequest(tc.input, {
        referenceDate: FROZEN_SET_2_REF_DATE,
      });
      const { deliverables, notInScope, constraints } = partitionChecklistItems(analysis.checklist);
      expect(deliverables.length + notInScope.length + constraints.length).toBe(analysis.checklist.length);

      for (const item of analysis.items) {
        if (item.quote) {
          const msg = analysis.messages.find((m) => m.id === item.sourceMessageId);
          expect(msg?.text.includes(item.quote)).toBe(true);
        }
      }

      const includedItems = analysis.items.filter(
        (i) => i.scopeTag === 'Included' || (!i.scopeTag && i.status === 'Confirmed'),
      );
      const deferredItems = analysis.items.filter((i) => i.scopeTag === 'Deferred');
      const hasUnclear =
        analysis.items.some((i) => i.status === 'Unclear') ||
        analysis.coverage.some(
          (c) => c.status === 'Unclear' || c.status === 'Confirmed + Unclear wording',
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
        }
      }
      const missingDef: string[] = [];
      for (const expKey of tc.expectDeferredAny) {
        deferredTotal += 1;
        if (deferredItems.some((i) => i.key && matchesExpectedKey(i.key, expKey))) {
          deferredHits += 1;
        } else {
          casePassed = false;
          missingDef.push(expKey);
        }
      }
      if (hasUnclear === tc.expectUnclearPresent) {
        unclearAcc += 1;
      } else {
        casePassed = false;
      }

      if (casePassed) {
        fullCasesPassed += 1;
      } else {
        misses.push(
          `${tc.id}(row ${tc.sourceRow}): missInc=[${missingInc.join(',')}] missDef=[${missingDef.join(',')}] unclear=${hasUnclear}/${tc.expectUnclearPresent}`,
        );
      }
    }

    console.log(
      [
        `[REAL CLIENT BRIEFS STRATUM (16 genuine freelance postings)]`,
        `  Full-case exact pass:   ${wilson95(fullCasesPassed, REAL_CHATS.cases.length)}`,
        `  Included key recall:    ${wilson95(includedHits, includedTotal)}`,
        `  Deferred key recall:    ${wilson95(deferredHits, deferredTotal)}`,
        `  Unclear presence acc:   ${wilson95(unclearAcc, REAL_CHATS.cases.length)}`,
        `  Misses (${misses.length}): ${misses.join(' | ')}`,
      ].join('\n'),
    );
  });
});
