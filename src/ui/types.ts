export type KnockTabId = 'review' | 'brief' | 'checklist' | 'replies';

export interface HighlightSlice {
  start: number;
  end: number;
  text: string;
  variant: 'plain' | 'confirmed' | 'excluded' | 'deferred' | 'unclear';
  label?: string;
}
