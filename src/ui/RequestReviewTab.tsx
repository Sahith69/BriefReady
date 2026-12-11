import { useRef, useState } from 'react';
import { SAMPLE_REQUESTS } from '../engine/index.ts';
import type { BriefAnalysis } from '../engine/index.ts';
import { HighlightedText } from './HighlightedText.tsx';
import { StatusBadge } from './StatusBadge.tsx';
import { getSentenceVisual } from './statusMeta.ts';
import type { KnockTabId } from './types.ts';

const EXAMPLE_TITLES: Record<string, string> = {
  'worked-example': 'Marketing Website Request',
  'messy-bullet-email': 'Bakery Online Store Email',
  'repeated-traps': 'Agency Blog & Gallery Brief',
};

interface RequestReviewTabProps {
  rawText: string;
  hasInput: boolean;
  analysis: BriefAnalysis;
  onChangeRawText: (nextText: string) => void;
  onSelectSample: (sampleId: string) => void;
  onPickAmbiguousMatch: (itemId: string, matchIndex: number) => void;
  onSwitchTab: (tab: KnockTabId) => void;
}

export function RequestReviewTab({
  rawText,
  hasInput,
  analysis,
  onChangeRawText,
  onSelectSample,
  onPickAmbiguousMatch,
  onSwitchTab,
}: RequestReviewTabProps) {
  const [highlightState, setHighlightState] = useState<{
    messageId: string;
    origText: string;
  }>({ messageId: 'original', origText: analysis.messages[0]?.text ?? '' });
  const reviewHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const requestInputRef = useRef<HTMLTextAreaElement | null>(null);

  const currentOrigText = analysis.messages[0]?.text ?? '';
  const effectiveHighlightId =
    highlightState.origText === currentOrigText
      ? highlightState.messageId
      : 'original';

  const activeMessage =
    analysis.messages.find((m) => m.id === effectiveHighlightId) ??
    analysis.messages[0];

  const ambiguousItems = analysis.items.filter(
    (item) => (item.ambiguousMatches?.length ?? 0) > 1,
  );

  return (
    <div className="kn-stack">
      <div className="kn-split-grid">
        <div className="kn-stack">
          <div className="linear-card kn-card-pad kn-stack-sm">
            <div className="kn-row-between">
              <h2 className="kn-eyebrow">
                <label htmlFor="br-request-input">Client Request</label>
              </h2>
              <div className="kn-row-wrap">
                <select
                  aria-label="Load an example client request"
                  className="kn-select btn-sm"
                  style={{ width: 'auto', minHeight: '32px', padding: '4px 8px' }}
                  value=""
                  onChange={(e) => {
                    if (e.target.value) {
                      onSelectSample(e.target.value);
                      setHighlightState({ messageId: 'original', origText: '' });
                    }
                  }}
                >
                  <option value="">Examples…</option>
                  {SAMPLE_REQUESTS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {EXAMPLE_TITLES[s.id] ?? s.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    onChangeRawText('');
                    setHighlightState({ messageId: 'original', origText: '' });
                    requestInputRef.current?.focus();
                  }}
                  disabled={!rawText}
                >
                  Clear
                </button>
              </div>
            </div>

            <textarea
              ref={requestInputRef}
              id="br-request-input"
              className="kn-textarea"
              value={rawText}
              onChange={(e) => onChangeRawText(e.target.value)}
              placeholder="Paste a client email, Slack/WhatsApp message, or project notes here..."
              rows={9}
            />

            <p className="kn-caption">
              Runs locally in your browser. Client messages stay on this device until you click Clear or New.
            </p>
          </div>

          {ambiguousItems.length > 0 && (
            <section
              className="linear-card kn-card-pad kn-stack-sm"
              aria-label="Clarify duplicate phrases"
            >
              <div className="kn-row-between">
                <h2 className="kn-eyebrow">
                  Duplicate Phrases ({ambiguousItems.length})
                </h2>
                <span className="badge-pill badge-pill-warning">Select match</span>
              </div>

              {ambiguousItems.map((item) => {
                const sourceText =
                  analysis.messages.find((m) => m.id === item.sourceMessageId)
                    ?.text ?? rawText;
                return (
                  <div key={item.id} className="kn-well kn-stack-sm">
                    <p className="kn-muted" style={{ color: '#f7f9fa' }}>
                      {item.text} — <span className="font-mono">"{item.quote}"</span>{' '}
                      appears {item.ambiguousMatches?.length} times. Pick which occurrence applies:
                    </p>
                    <div className="kn-row-wrap">
                      {item.ambiguousMatches?.map((span, idx) => {
                        const ctxStart = Math.max(0, span.start - 18);
                        const ctxEnd = Math.min(sourceText.length, span.end + 18);
                        const snippet = sourceText
                          .slice(ctxStart, ctxEnd)
                          .replace(/\s+/g, ' ');
                        return (
                          <button
                            key={`${item.id}-${span.start}-${span.end}`}
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() => {
                              onPickAmbiguousMatch(item.id, idx);
                              queueMicrotask(() => reviewHeadingRef.current?.focus());
                            }}
                          >
                            #{idx + 1}: "{snippet}"
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </section>
          )}
        </div>

        <div className="kn-stack">
          <div className="linear-card kn-card-pad kn-stack-sm">
            <div className="kn-row-between">
              <h2 className="kn-eyebrow">Quote Highlights</h2>
              <span className="badge-pill badge-pill-verified">✓ Verbatim</span>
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
                        setHighlightState({
                          messageId: msg.id,
                          origText: currentOrigText,
                        })
                      }
                    >
                      {msg.label}
                    </button>
                  );
                })}
              </div>
            )}

            <HighlightedText
              text={activeMessage?.text ?? rawText}
              items={analysis.items}
              messageId={activeMessage?.id ?? 'original'}
            />
          </div>

          <div className="linear-card kn-card-pad kn-stack-sm">
            <div className="kn-row-between">
              <h2
                ref={reviewHeadingRef}
                tabIndex={-1}
                className="kn-eyebrow"
              >
                Line-by-Line Review ({analysis.coverage.length})
              </h2>
              <span className="kn-caption">Every sentence accounted for</span>
            </div>
            {analysis.coverage.length === 0 ? (
              <div className="kn-well kn-stack-sm">
                <p className="kn-muted">
                  Paste a project request on the left to extract confirmed scope, flag vague wording, and generate client questions.
                </p>
                <div>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => {
                      onSelectSample(SAMPLE_REQUESTS[0].id);
                      setHighlightState({ messageId: 'original', origText: '' });
                      queueMicrotask(() => reviewHeadingRef.current?.focus());
                    }}
                  >
                    Try an example request
                  </button>
                </div>
              </div>
            ) : (
              <div className="kn-stack-sm">
                {analysis.coverage.map((seg) => (
                  <div key={seg.id} className="kn-well">
                    <div className="kn-row-between" style={{ marginBottom: '6px' }}>
                      <span className="kn-row-wrap">
                        {seg.isBullet && <span className="tag-neutral font-mono">bullet</span>}
                        {seg.note && (
                          <span className="badge-pill badge-pill-warning">! {seg.note}</span>
                        )}
                      </span>
                      <StatusBadge visual={getSentenceVisual(seg.status)} />
                    </div>
                    <p
                      className="font-mono"
                      style={{
                        fontSize: '0.82rem',
                        color: 'var(--text-body)',
                        wordBreak: 'break-word',
                      }}
                    >
                      {seg.text}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {hasInput && (
        <section className="linear-card kn-card-pad" aria-label="Next recommended step">
          <div className="kn-row-between">
            <div>
              <h2 className="kn-eyebrow">Next Step</h2>
              <p className="kn-muted" style={{ color: '#f7f9fa', marginTop: '4px' }}>
                {analysis.questions[0]
                  ? analysis.questions[0].prompt
                  : 'All 6 scope areas have confirmed direction.'}
              </p>
            </div>
            <div className="kn-row-wrap">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onSwitchTab('brief')}
              >
                Inspect Scope Brief
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => onSwitchTab('replies')}
              >
                Questions &amp; Replies ({analysis.questions.length})
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
