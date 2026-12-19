import type { BriefAnalysis } from '../engine/index.ts';
import { IntakePane } from './IntakePane.tsx';
import { ReviewPane } from './ReviewPane.tsx';
import type { KnockTabId } from './types.ts';

interface RequestReviewTabProps {
  rawText: string;
  hasInput: boolean;
  analysis: BriefAnalysis;
  customVagueWords?: string[];
  mode?: 'intake' | 'review';
  defaultSubTab?: 'line' | 'source';
  onParseAndReview?: () => void;
  onChangeCustomVagueWords?: (words: string[]) => void;
  onRestoreWorkspace?: (
    rawText: string,
    analysis: BriefAnalysis,
    customVagueWords: string[],
  ) => void;
  onChangeRawText: (nextText: string) => void;
  onPickAmbiguousMatch: (itemId: string, matchIndex: number) => void;
  onResolveUncertainSplit?: (segId: string) => void;
  onSwitchTab: (tab: KnockTabId) => void;
}

export function RequestReviewTab({
  rawText,
  hasInput,
  analysis,
  customVagueWords = [],
  mode = 'review',
  defaultSubTab = 'line',
  onParseAndReview,
  onChangeCustomVagueWords,
  onRestoreWorkspace,
  onChangeRawText,
  onPickAmbiguousMatch,
  onResolveUncertainSplit,
  onSwitchTab,
}: RequestReviewTabProps) {
  if (mode === 'intake') {
    return (
      <IntakePane
        rawText={rawText}
        analysis={analysis}
        customVagueWords={customVagueWords}
        onParseAndReview={onParseAndReview}
        onChangeCustomVagueWords={onChangeCustomVagueWords}
        onRestoreWorkspace={onRestoreWorkspace}
        onChangeRawText={onChangeRawText}
      />
    );
  }

  return (
    <ReviewPane
      rawText={rawText}
      hasInput={hasInput}
      analysis={analysis}
      defaultSubTab={defaultSubTab}
      onChangeRawText={onChangeRawText}
      onPickAmbiguousMatch={onPickAmbiguousMatch}
      onResolveUncertainSplit={onResolveUncertainSplit}
      onSwitchTab={onSwitchTab}
    />
  );
}
