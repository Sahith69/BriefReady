import type { BriefItem } from '../engine/index.ts';
import { buildHighlightSlices } from './highlight.ts';

interface HighlightedTextProps {
  text: string;
  items: BriefItem[];
  messageId: string;
}

export function HighlightedText({ text, items, messageId }: HighlightedTextProps) {
  if (!text.trim()) {
    return (
      <p className="kn-caption">
        Paste a client email or chat message on the left to check quote spans.
      </p>
    );
  }

  const slices = buildHighlightSlices(text, items, messageId);

  return (
    <div className="kn-source-box" aria-label="Verbatim quote highlights">
      {slices.map((slice) =>
        slice.variant === 'plain' ? (
          <span key={`${slice.start}-${slice.end}`}>{slice.text}</span>
        ) : (
          <mark
            key={`${slice.start}-${slice.end}`}
            className={`kn-mark kn-mark--${slice.variant}`}
            title={slice.label}
          >
            {slice.text}
          </mark>
        ),
      )}
    </div>
  );
}
