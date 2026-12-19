import type { BriefAnalysis } from '../engine/index.ts';

/**
 * Derives a short human-readable document title for the paper sheet header
 * from the raw brief (subject line, chat sender, or primary site goal).
 */
export function deriveProjectTitle(rawText: string, analysis: BriefAnalysis): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return 'New Project Intake';
  }

  const subjectMatch = /^subject:\s*(.+)$/im.exec(trimmed);
  const senderMatch = /\]\s*([A-Za-z][A-Za-z .'-]{1,28}):\s/.exec(trimmed);
  const signoffMatch = /\b(?:thanks|regards|cheers|best)[,!]?\s*\n+\s*([A-Z][a-z]{1,20})\s*$/i.exec(trimmed);
  const owner = senderMatch?.[1]?.trim() ?? signoffMatch?.[1]?.trim();

  if (subjectMatch?.[1]?.trim()) {
    const subj = subjectMatch[1].trim().slice(0, 48);
    return owner && !subj.toLowerCase().includes(owner.toLowerCase())
      ? `${subj} — ${owner}`
      : subj;
  }

  const cafeMatch = /\b(cafe|bakery|clinic|restaurant|salon|gym|portfolio|coaching|tuition)\s+(?:web)?site\b/i.exec(
    trimmed,
  );
  if (cafeMatch) {
    const base = cafeMatch[0].replace(/\b\w/g, (c) => c.toUpperCase());
    return owner ? `${base} — ${owner}` : base;
  }

  const goalItem = analysis.items.find(
    (i) => i.cardId === 'goal' && i.status === 'Confirmed' && (i.key ?? '').startsWith('site_'),
  );
  if (goalItem) {
    const clean = goalItem.text.replace(/^[^:]+:\s*/, '').slice(0, 42);
    return owner ? `${clean} — ${owner}` : clean;
  }

  return owner ? `Project Brief — ${owner}` : 'Project Brief';
}

/** Formats concise budget + target date subtitle meta for paper headers. */
export function deriveBriefMetaLine(analysis: BriefAnalysis): string {
  const budget = analysis.items.find(
    (i) =>
      i.key === 'budget' &&
      i.status === 'Confirmed' &&
      i.scopeTag !== 'Excluded' &&
      i.scopeTag !== 'Deferred',
  );
  const deadline = analysis.items.find(
    (i) =>
      (i.key === 'deadline_date' || i.key === 'deadline_cap') &&
      i.status === 'Confirmed' &&
      i.scopeTag !== 'Excluded' &&
      i.scopeTag !== 'Deferred',
  );
  const parts: string[] = [];
  if (budget) {
    parts.push(budget.quote ?? budget.text.replace(/^Budget constraint:\s*/i, ''));
  }
  if (deadline) {
    parts.push(`Target ${deadline.quote ?? deadline.text}`);
  }
  return parts.join(' · ');
}
