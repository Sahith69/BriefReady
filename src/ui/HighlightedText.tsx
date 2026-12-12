import type { BriefItem } from '../engine/index.ts';
import { buildHighlightSlices } from './highlight.ts';
import type { HighlightSlice } from './types.ts';

const VARIANT_SR_LABEL: Record<Exclude<HighlightSlice['variant'], 'plain'>, string> = {
  confirmed: 'Confirmed:',
  excluded: 'Excluded:',
  deferred: 'Deferred:',
  unclear: 'Unclear wording:',
};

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
    <div className="kn-source-box" role="group" aria-label="Verbatim quote highlights">
      {slices.map((slice) =>
        slice.variant === 'plain' ? (
          <span key={`${slice.start}-${slice.end}`}>{slice.text}</span>
        ) : (
          <mark
            key={`${slice.start}-${slice.end}`}
            className={`kn-mark kn-mark--${slice.variant}`}
            title={slice.label}
          >
            <span className="sr-only">{VARIANT_SR_LABEL[slice.variant]} </span>
            {slice.text}
          </mark>
        ),
      )}
    </div>
  );
}
