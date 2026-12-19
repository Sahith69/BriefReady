import { CARD_ORDER, CARD_TITLES, partitionChecklistItems } from './blockers.ts';
import { classifyItemCalibration, summarizeCalibration } from './calibration.ts';
import type { BriefAnalysis, BriefItem } from './types.ts';

export function sanitizeExportField(value: string): string {
  const chars: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    const isUnsafeControl =
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x061c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069);
    chars.push(isUnsafeControl ? ' ' : value[i]);
  }
  return chars.join('').replace(/\s+/g, ' ').trim();
}

function messageLabelFor(analysis: BriefAnalysis, sourceMessageId: string): string {
  return (
    analysis.messages.find((m) => m.id === sourceMessageId)?.label ?? sourceMessageId
  );
}

function formatQuotedProof(analysis: BriefAnalysis, item: BriefItem): string {
  if (!item.quote) {
    return '';
  }
  const sourceLabel = sanitizeExportField(messageLabelFor(analysis, item.sourceMessageId));
  return ` — Quote [${sourceLabel}]: "${sanitizeExportField(item.quote)}"`;
}

/**
 * Formats the editable brief into plain text while keeping Confirmed client
 * facts strictly separated from Unclear, To be confirmed, and Builder guesses.
 */
export function formatBriefForCopy(analysis: BriefAnalysis): string {
  const cal = summarizeCalibration(analysis);
  const lines: string[] = [
    'PROJECT BRIEF (BriefReady)',
    `Calibrated trust: ${cal.confident} Confident · ${cal.verify} Likely — verify · ${cal.notAnalyzed} Not analyzed`,
    '',
  ];

  const confirmedClient = analysis.items.filter(
    (i) => i.status === 'Confirmed' && i.provenance !== 'builder',
  );
  const unclearItems = analysis.items.filter(
    (i) => i.status === 'Unclear' && i.provenance !== 'builder',
  );
  const missingItems = analysis.items.filter(
    (i) => i.status === 'Missing' && i.provenance !== 'builder',
  );
  const builderEdits = analysis.items.filter((i) => i.provenance === 'builder');
  const builderGuesses = CARD_ORDER.filter((id) =>
    Boolean(analysis.cards[id].builderGuess?.trim()),
  );
  const unresolvedConflicts = analysis.conflicts.filter((c) => !c.resolvedAction);

  lines.push('1. CONFIRMED FROM CLIENT');
  if (confirmedClient.length === 0) {
    lines.push('- To be confirmed (no requirements confirmed yet)');
  } else {
    for (const item of confirmedClient) {
      const tag = item.scopeTag ? `[${item.scopeTag}] ` : '';
      const tier = classifyItemCalibration(item);
      const tierSuffix = tier === 'Likely — verify' ? ' [Likely — verify]' : ' [Confident]';
      lines.push(
        `- ${CARD_TITLES[item.cardId]}: ${tag}${sanitizeExportField(item.text)}${tierSuffix}${formatQuotedProof(analysis, item)}`,
      );
    }
  }

  lines.push('');
  lines.push('2. UNCLEAR (NEEDS CLARIFICATION)');
  if (unclearItems.length === 0) {
    lines.push('- None');
  } else {
    for (const item of unclearItems) {
      lines.push(
        `- ${CARD_TITLES[item.cardId]}: ${sanitizeExportField(item.text)}${formatQuotedProof(analysis, item)}`,
      );
    }
  }

  lines.push('');
  lines.push('3. MISSING (TO BE CONFIRMED)');
  if (missingItems.length === 0) {
    lines.push('- None');
  } else {
    for (const item of missingItems) {
      lines.push(`- ${CARD_TITLES[item.cardId]}: ${sanitizeExportField(item.text)} — To be confirmed`);
    }
  }

  const keptWarnings = analysis.keptLintWarnings ?? [];
  if (
    builderGuesses.length > 0 ||
    builderEdits.length > 0 ||
    keptWarnings.length > 0
  ) {
    lines.push('');
    lines.push('4. BUILDER GUESSES / EDITS (NOT CONFIRMED BY CLIENT)');
    for (const cardId of builderGuesses) {
      lines.push(
        `- ${CARD_TITLES[cardId]} [Builder guess, not confirmed]: ${sanitizeExportField(analysis.cards[cardId].builderGuess ?? '')}`,
      );
    }
    for (const edit of builderEdits) {
      lines.push(`- ${CARD_TITLES[edit.cardId]} [Builder edit]: ${sanitizeExportField(edit.text)}`);
    }
    for (const kw of keptWarnings) {
      const origin = kw.sourceLabel ? ` (${sanitizeExportField(kw.sourceLabel)})` : '';
      const detail = kw.summary ? ` — ${sanitizeExportField(kw.summary)}` : '';
      lines.push(
        `- ${CARD_TITLES[kw.cardId]} [Kept despite warning]${origin}: ${sanitizeExportField(kw.editText)}${detail}`,
      );
    }
  }

  if (unresolvedConflicts.length > 0) {
    lines.push('');
    lines.push('5. UNRESOLVED CONFLICTS');
    for (const conflict of unresolvedConflicts) {
      const origLabel = sanitizeExportField(messageLabelFor(analysis, conflict.originalMessageId));
      const replyLabel = sanitizeExportField(messageLabelFor(analysis, conflict.replyMessageId));
      lines.push(
        `- ${sanitizeExportField(conflict.summary)} | ${origLabel}: "${sanitizeExportField(conflict.originalQuote)}" vs. ${replyLabel}: "${sanitizeExportField(conflict.replyQuote)}"`,
      );
    }
  }

  const unmappedSegments = analysis.coverage.filter((c) => c.status === 'Unmapped: Review');
  if (unmappedSegments.length > 0) {
    lines.push('');
    lines.push('NOT ANALYZED (MANUAL CHECK REQUIRED)');
    for (const seg of unmappedSegments) {
      lines.push(`- [Not analyzed] "${sanitizeExportField(seg.text)}"`);
    }
  }

  return lines.join('\n');
}

/**
 * Formats the deliverables checklist for clipboard export.
 */
export function formatChecklistForCopy(analysis: BriefAnalysis): string {
  const lines: string[] = ['DELIVERABLES CHECKLIST', ''];
  const { deliverables, notInScope, constraints } = partitionChecklistItems(
    analysis.checklist,
  );

  const confirmedIncluded = deliverables.filter(
    (c) => c.status === 'Confirmed' && c.provenance !== 'builder',
  );
  const openItems = deliverables.filter(
    (c) => c.status === 'To be confirmed' && c.provenance !== 'builder',
  );
  const builderAdded = deliverables.filter((c) => c.provenance === 'builder');

  lines.push('CONFIRMED DELIVERABLES');
  if (confirmedIncluded.length === 0) {
    lines.push('- [ ] To be confirmed (no confirmed deliverables yet)');
  } else {
    for (const item of confirmedIncluded) {
      const box = item.checked ? '[x]' : '[ ]';
      lines.push(`- ${box} ${sanitizeExportField(item.text)}`);
    }
  }

  if (notInScope.length > 0) {
    lines.push('');
    lines.push('EXCLUDED / DEFERRED (OUT OF CURRENT SCOPE)');
    for (const item of notInScope) {
      lines.push(`- ${sanitizeExportField(item.text)}`);
    }
  }

  if (constraints.length > 0) {
    lines.push('');
    lines.push('CONSTRAINTS (BUDGET & TIMELINE)');
    for (const item of constraints) {
      lines.push(`- ${sanitizeExportField(item.text)}`);
    }
  }

  if (openItems.length > 0) {
    lines.push('');
    lines.push('TO BE CONFIRMED BEFORE STARTING');
    for (const item of openItems) {
      const box = item.checked ? '[x]' : '[ ]';
      lines.push(`- ${box} ${sanitizeExportField(item.text)}`);
    }
  }

  if (builderAdded.length > 0) {
    lines.push('');
    lines.push('BUILDER-ADDED TASKS (NOT CONFIRMED BY CLIENT)');
    for (const item of builderAdded) {
      const box = item.checked ? '[x]' : '[ ]';
      lines.push(`- ${box} ${sanitizeExportField(item.text)}`);
    }
  }

  return lines.join('\n');
}

export const DEFAULT_QUESTION_EXPORT_LIMIT = 5;

export interface FormatQuestionsOptions {
  /** Maximum questions to include in clipboard copy (defaults to 5; pass `null` for all). */
  limit?: number | null;
  /** Output style: structured email (default) or concise WhatsApp-friendly markdown. */
  format?: 'email' | 'whatsapp';
}

/**
 * Formats prioritized client questions ready to paste into email or chat
 * (defaults to top 5 highest-leverage questions unless `limit: null` is passed).
 */
export function formatQuestionsForCopy(
  analysis: BriefAnalysis,
  options?: FormatQuestionsOptions,
): string {
  if (analysis.questions.length === 0) {
    return 'No open questions — scope is confirmed.';
  }

  const format = options?.format ?? 'email';
  const resolvedLimit =
    options?.limit === null
      ? analysis.questions.length
      : Math.max(1, options?.limit ?? DEFAULT_QUESTION_EXPORT_LIMIT);
  const selected = analysis.questions.slice(0, resolvedLimit);

  if (format === 'whatsapp') {
    const waLines: string[] = [
      '*Quick questions before we finalize scope & timeline:*',
      '',
    ];
    selected.forEach((q, idx) => {
      waLines.push(`*${idx + 1}.* ${sanitizeExportField(q.prompt)}`);
      if (q.options?.length) {
        waLines.push(`   ${q.options.map(sanitizeExportField).join(' | ')}`);
      }
    });
    if (selected.length < analysis.questions.length) {
      waLines.push('');
      waLines.push(
        `_Showing top ${selected.length} of ${analysis.questions.length} priority questions — we can cover the rest next._`,
      );
    }
    return waLines.join('\n');
  }

  const lines: string[] = [
    'Before we finalize scope and timeline, could you confirm these quick details?',
    '',
  ];

  selected.forEach((q, idx) => {
    const unlocksNote =
      q.unlocksCards.length > 1
        ? ` (unlocks ${q.unlocksCards.length} scope areas)`
        : '';
    lines.push(`${idx + 1}. [${q.priority}] ${sanitizeExportField(q.prompt)}${unlocksNote}`);
    if (q.options?.length) {
      lines.push(`   ${q.options.map(sanitizeExportField).join('  ')}`);
    }
  });

  if (selected.length < analysis.questions.length) {
    lines.push('');
    lines.push(
      `(Showing top ${selected.length} of ${analysis.questions.length} priority questions; remaining items can follow after your reply.)`,
    );
  }

  return lines.join('\n');
}
