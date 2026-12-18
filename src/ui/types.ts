export type KnockTabId = 'review' | 'brief' | 'checklist' | 'replies' | 'baseline';

export interface HighlightSlice {
  start: number;
  end: number;
  text: string;
  variant: 'plain' | 'confirmed' | 'excluded' | 'deferred' | 'unclear';
  label?: string;
}
