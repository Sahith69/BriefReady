import type { BriefItem, ChecklistItem, ChecklistItemKind } from '../types.ts';

const CONSTRAINT_KEYS = new Set([
  'budget',
  'deadline',
  'deadline_date',
  'deadline_cap',
  'performance_constraint',
]);

/**
 * Classifies a BriefItem into its typed checklist role at creation time so
 * downstream groups and invariants never depend on display text matching.
 */
export function inferChecklistItemKind(
  item: Pick<BriefItem, 'cardId' | 'key' | 'scopeTag'>,
): ChecklistItemKind {
  if (item.scopeTag === 'Excluded' || item.scopeTag === 'Deferred') {
    return 'exclusion';
  }
  if (
    item.cardId === 'deadline' ||
    (item.key && CONSTRAINT_KEYS.has(item.key.toLowerCase()))
  ) {
    return 'constraint';
  }
  return 'deliverable';
}

/**
 * Resolves the typed checklist kind, falling back safely for legacy snapshots
 * saved before `kind` existed.
 */
export function getChecklistItemKind(
  row: Pick<ChecklistItem, 'kind' | 'cardId' | 'scopeTag' | 'text'>,
): ChecklistItemKind {
  if (row.kind === 'deliverable' || row.kind === 'exclusion' || row.kind === 'constraint') {
    return row.kind;
  }
  if (row.scopeTag === 'Excluded' || row.scopeTag === 'Deferred') {
    return 'exclusion';
  }
  if (row.cardId === 'deadline' || /^performance\s+constraint:/i.test(row.text)) {
    return 'constraint';
  }
  return 'deliverable';
}

/**
 * Partitions checklist items into Deliverables, Not in scope, and Constraints
 * using the typed `kind` property.
 */
export function partitionChecklistItems(checklist: ChecklistItem[]): {
  deliverables: ChecklistItem[];
  notInScope: ChecklistItem[];
  constraints: ChecklistItem[];
} {
  const deliverables: ChecklistItem[] = [];
  const notInScope: ChecklistItem[] = [];
  const constraints: ChecklistItem[] = [];

  for (const row of checklist) {
    const kind = getChecklistItemKind(row);
    if (kind === 'exclusion') {
      notInScope.push(row);
    } else if (kind === 'constraint') {
      constraints.push(row);
    } else {
      deliverables.push(row);
    }
  }
  return { deliverables, notInScope, constraints };
}

export function buildChecklist(
  items: BriefItem[],
  previousChecklist?: ChecklistItem[],
  dismissedSourceIds?: string[],
): ChecklistItem[] {
  const dismissed = new Set(dismissedSourceIds ?? []);
  const prevByText = new Map<string, ChecklistItem>();
  const editedByOrigin = new Map<string, ChecklistItem>();

  for (const prev of previousChecklist ?? []) {
    if (prev.provenance === 'builder' && prev.editedFromItemId) {
      editedByOrigin.set(prev.editedFromItemId, prev);
    } else {
      prevByText.set(`${prev.cardId}:${prev.text}`, prev);
    }
  }

  const next: ChecklistItem[] = [];
  const seenKeys = new Set<string>();

  for (const item of items) {
    if (item.status === 'Confirmed') {
      const generatedId = `chk-${item.id}`;
      if (dismissed.has(generatedId) || dismissed.has(item.id)) {
        continue;
      }
      const editedPrev =
        editedByOrigin.get(generatedId) ?? editedByOrigin.get(item.id);
      if (editedPrev) {
        if (!next.some((c) => c.id === editedPrev.id)) {
          next.push(editedPrev);
        }
        continue;
      }

      const scopeTag = item.scopeTag ?? 'Included';
      let label = item.text;
      if (scopeTag === 'Excluded') {
        label = `${item.text} (Excluded — do not build)`;
      } else if (scopeTag === 'Deferred') {
        label = `${item.text} (Deferred — Phase 2)`;
      }
      const dedupeKey = `${item.cardId}:${label.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);

      const kind = inferChecklistItemKind(item);
      const prev = prevByText.get(`${item.cardId}:${label}`);
      next.push({
        id: prev?.id ?? generatedId,
        cardId: item.cardId,
        kind,
        text: label,
        checked: prev?.checked ?? false,
        status: 'Confirmed',
        scopeTag,
        provenance: item.provenance,
        quote: item.quote,
        sourceMessageId: item.sourceMessageId,
      });
    } else if (item.status === 'Missing') {
      const generatedId = `chk-tbc-${item.id}`;
      if (dismissed.has(generatedId) || dismissed.has(item.id)) {
        continue;
      }
      const editedPrev =
        editedByOrigin.get(generatedId) ?? editedByOrigin.get(item.id);
      if (editedPrev) {
        if (!next.some((c) => c.id === editedPrev.id)) {
          next.push(editedPrev);
        }
        continue;
      }

      const label = `${item.text} — To be confirmed`;
      const dedupeKey = `${item.cardId}:${label.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);

      const kind = inferChecklistItemKind(item);
      const prev = prevByText.get(`${item.cardId}:${label}`);
      next.push({
        id: prev?.id ?? generatedId,
        cardId: item.cardId,
        kind,
        text: label,
        checked: prev?.checked ?? false,
        status: 'To be confirmed',
        provenance: item.provenance,
      });
    }
  }

  // Preserve standalone manual custom tasks while dropping stale edited rows whose source item vanished.
  for (const prev of previousChecklist ?? []) {
    if (
      prev.provenance === 'builder' &&
      !prev.editedFromItemId &&
      !next.some((c) => c.id === prev.id)
    ) {
      next.push(prev);
    }
  }

  return next;
}

