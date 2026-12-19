import type {
  BriefItem,
  CalibrationTier,
  CardReadiness,
  ChecklistItem,
  SentenceStatus,
} from '../engine/index.ts';

export type PillVariant =
  | 'verified'
  | 'supported'
  | 'warning'
  | 'danger'
  | 'neutral'
  | 'accent';

export interface StatusVisual {
  variant: PillVariant;
  symbol: string;
  label: string;
}

export function getItemVisual(item: BriefItem): StatusVisual {
  if (item.provenance === 'builder') {
    return {
      variant: 'accent',
      symbol: '✎',
      label: `Builder edit (${item.status}${item.scopeTag ? ` · ${item.scopeTag}` : ''})`,
    };
  }
  if (item.status === 'Missing') {
    return { variant: 'neutral', symbol: '○', label: 'Missing' };
  }
  if (item.status === 'Unclear') {
    return { variant: 'warning', symbol: '?', label: 'Unclear' };
  }
  if (item.scopeTag === 'Excluded') {
    return { variant: 'danger', symbol: '✕', label: 'Confirmed · Excluded' };
  }
  if (item.scopeTag === 'Deferred') {
    return { variant: 'supported', symbol: '⏱', label: 'Confirmed · Deferred' };
  }
  return { variant: 'verified', symbol: '✓', label: 'Confirmed · Included' };
}

export function getCardReadinessVisual(readiness: CardReadiness): StatusVisual {
  switch (readiness) {
    case 'Settled':
      return { variant: 'verified', symbol: '✓', label: 'Settled' };
    case 'Excluded':
      return { variant: 'danger', symbol: '✕', label: 'Excluded' };
    case 'Stated, not ready':
      return { variant: 'warning', symbol: '!', label: 'Stated, not ready' };
    case 'Empty':
      return { variant: 'neutral', symbol: '○', label: 'Empty' };
    default:
      return { variant: 'neutral', symbol: '○', label: 'Empty' };
  }
}

export function getSentenceVisual(status: SentenceStatus): StatusVisual {
  switch (status) {
    case 'Confirmed':
      return { variant: 'verified', symbol: '✓', label: 'Confirmed' };
    case 'Confirmed + Unclear wording':
      return {
        variant: 'warning',
        symbol: '◐',
        label: 'Confirmed + Unclear wording',
      };
    case 'Excluded':
      return { variant: 'danger', symbol: '✕', label: 'Excluded' };
    case 'Deferred':
      return { variant: 'supported', symbol: '⏱', label: 'Deferred' };
    case 'Unclear':
      return { variant: 'warning', symbol: '?', label: 'Unclear' };
    case 'No requirement found':
      return { variant: 'neutral', symbol: '·', label: 'No requirement found' };
    case 'Unmapped: Review':
      return { variant: 'warning', symbol: '!', label: 'Unmapped: Review' };
    default:
      return { variant: 'neutral', symbol: '·', label: 'Unknown' };
  }
}

export function getChecklistVisual(row: ChecklistItem): StatusVisual {
  if (row.provenance === 'builder') {
    return { variant: 'accent', symbol: '✎', label: 'Builder note (unconfirmed)' };
  }
  if (row.status === 'To be confirmed') {
    return { variant: 'neutral', symbol: '○', label: 'To be confirmed' };
  }
  if (row.scopeTag === 'Excluded') {
    return { variant: 'danger', symbol: '✕', label: 'Excluded' };
  }
  if (row.scopeTag === 'Deferred') {
    return { variant: 'supported', symbol: '⏱', label: 'Deferred · Phase 2' };
  }
  return { variant: 'verified', symbol: '✓', label: 'Confirmed' };
}

export function getCalibrationVisual(tier: CalibrationTier): StatusVisual {
  switch (tier) {
    case 'Confident':
      return { variant: 'verified', symbol: '✓', label: 'Confident' };
    case 'Likely — verify':
      return { variant: 'warning', symbol: '?', label: 'Likely — verify' };
    case 'Not analyzed':
      return { variant: 'neutral', symbol: '!', label: 'Not analyzed' };
    default:
      return { variant: 'neutral', symbol: '!', label: 'Not analyzed' };
  }
}
