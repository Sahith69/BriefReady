import { useMemo, useState } from 'react';
import type { BriefAnalysis } from '../engine/index.ts';
import { HighlightedText } from './HighlightedText.tsx';

const LONG_HIGHLIGHTS_CHAR_LIMIT = 450;
const LONG_HIGHLIGHTS_LINE_LIMIT = 6;

interface SourceHighlightsViewProps {
  rawText: string;
  hasInput: boolean;
  analysis: BriefAnalysis;
}

export function SourceHighlightsView({
  rawText,
  hasInput,
  analysis,
}: SourceHighlightsViewProps) {
  const [highlightState, setHighlightState] = useState<{
    messageId: string;
    origText: string;
  }>({ messageId: 'original', origText: analysis.messages[0]?.text ?? '' });
  const [highlightsToggle, setHighlightsToggle] = useState<{
    sourceText: string;
    expanded: boolean;
  } | null>(null);

  const currentOrigText = analysis.messages[0]?.text ?? '';
  const effectiveHighlightId =
    highlightState.origText === currentOrigText ? highlightState.messageId : 'original';

  const activeMessage =
    analysis.messages.find((m) => m.id === effectiveHighlightId) ?? analysis.messages[0];
  const activeHighlightText = activeMessage?.text ?? rawText;
  const activeHighlightLines = useMemo(
    () => activeHighlightText.split('\n').length,
    [activeHighlightText],
  );
  const isLongHighlightText =
    activeHighlightText.length > LONG_HIGHLIGHTS_CHAR_LIMIT ||
    activeHighlightLines > LONG_HIGHLIGHTS_LINE_LIMIT;
  const highlightsExpanded =
    highlightsToggle && highlightsToggle.sourceText === activeHighlightText
      ? highlightsToggle.expanded
      : !isLongHighlightText;

  const activeHighlightId = activeMessage?.id ?? 'original';
  const activeSpanCount = useMemo(
    () =>
      analysis.items.filter(
        (item) =>
          item.sourceMessageId === activeHighlightId &&
          (Boolean(item.span) || Boolean(item.ambiguousMatches?.length)),
      ).length,
    [analysis.items, activeHighlightId],
  );

  return (
    <div className="kn-stack-sm">
      <div className="kn-row-between">
        <h2 className="br-doc-eyebrow">Quote Highlights</h2>
        <span className="kn-row-wrap">
          <span className="kn-caption">Verbatim client text</span>
          {hasInput && (
            <button
              type="button"
              className="btn-paper-secondary btn-sm"
              aria-expanded={highlightsExpanded}
              aria-controls="kn-quote-highlights-body"
              onClick={() =>
                setHighlightsToggle({
                  sourceText: activeHighlightText,
                  expanded: !highlightsExpanded,
                })
              }
            >
              {highlightsExpanded ? 'Collapse' : 'Expand'}
            </button>
          )}
        </span>
      </div>

      {analysis.messages.length > 1 && (
        <div className="kn-seg-bar" role="group" aria-label="Message highlight source">
          {analysis.messages.map((msg) => {
            const isActive = activeMessage?.id === msg.id;
            return (
              <button
                key={msg.id}
                type="button"
                aria-pressed={isActive}
                className={`kn-seg-btn${isActive ? ' is-active' : ''}`}
                onClick={() =>
                  setHighlightState({ messageId: msg.id, origText: currentOrigText })
                }
              >
                {msg.label}
              </button>
            );
          })}
        </div>
      )}

      <div id="kn-quote-highlights-body">
        {!hasInput ? (
          <p className="kn-muted">
            Paste a client message on step 1 (Intake) to inspect highlights.
          </p>
        ) : highlightsExpanded ? (
          <HighlightedText
            text={activeHighlightText}
            items={analysis.items}
            messageId={activeHighlightId}
          />
        ) : (
          <div className="kn-well">
            <p className="kn-muted">
              Collapsed for long brief ({activeSpanCount} highlighted{' '}
              {activeSpanCount === 1 ? 'quote' : 'quotes'} across {activeHighlightLines}{' '}
              lines) — click <strong>Expand</strong> to inspect full highlighted text.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
