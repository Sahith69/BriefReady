import { useMemo, useState } from 'react';
import {
  diffAgainstScopeBaseline,
  formatScopeReceipt,
} from '../engine/index.ts';
import type { ScopeBaseline, ScopeCreepDiffResult } from '../engine/index.ts';
import { downloadTextFile } from './clipboardExport.ts';
import { CopyIcon, DownloadIcon, ShieldCheckIcon } from './Icons.tsx';

interface ScopeBaselinePanelProps {
  hasInput: boolean;
  baseline: ScopeBaseline | null;
  customVagueWords: string[];
  onLockBaseline: () => void;
  onUnlockBaseline: () => void;
  onCopyText: (label: string, text: string) => void;
}

export function ScopeBaselinePanel({
  hasInput,
  baseline,
  customVagueWords,
  onLockBaseline,
  onUnlockBaseline,
  onCopyText,
}: ScopeBaselinePanelProps) {
  const [prevBaselineId, setPrevBaselineId] = useState<string | null>(
    baseline?.id ?? null,
  );
  const [creepInput, setCreepInput] = useState('');
  const [diffResult, setDiffResult] = useState<ScopeCreepDiffResult | null>(null);

  const currentBaselineId = baseline?.id ?? null;
  if (prevBaselineId !== currentBaselineId) {
    setPrevBaselineId(currentBaselineId);
    setCreepInput('');
    setDiffResult(null);
  }

  const receiptText = useMemo(
    () => (baseline ? formatScopeReceipt(baseline) : ''),
    [baseline],
  );

  const handleCheckCreep = () => {
    if (!baseline || !creepInput.trim()) {
      return;
    }
    setDiffResult(
      diffAgainstScopeBaseline(baseline, creepInput, { customVagueWords }),
    );
  };

  return (
    <section
      className="linear-card kn-card-pad"
      aria-label="Locked Scope Baseline and ScopeCreep Diff"
    >
      <div className="kn-row-between" style={{ marginBottom: '10px' }}>
        <div>
          <h2 className="kn-eyebrow">Locked Scope Baseline &amp; ScopeCreep Diff</h2>
          <p
            style={{
              fontSize: '0.84rem',
              color: 'var(--text-muted)',
              marginTop: '4px',
            }}
          >
            Freeze agreed scope on this device, share a plain-language receipt, and diff later client messages against the locked baseline.
          </p>
        </div>

        <div className="kn-row-wrap">
          {!baseline ? (
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={!hasInput}
              onClick={() => {
                setDiffResult(null);
                onLockBaseline();
              }}
            >
              <ShieldCheckIcon size={14} />
              <span>Lock Scope Baseline</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onCopyText('Scope Receipt', receiptText)}
              >
                <CopyIcon />
                <span>Copy Scope Receipt</span>
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() =>
                  downloadTextFile('briefready-scope-receipt.txt', receiptText)
                }
              >
                <DownloadIcon />
                <span>Export Receipt .txt</span>
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => {
                  setDiffResult(null);
                  onUnlockBaseline();
                }}
              >
                <span>Unlock Baseline</span>
              </button>
            </>
          )}
        </div>
      </div>

      {!baseline ? (
        <div
          className="kn-well"
          style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}
        >
          No baseline locked yet. Review your cards and click{' '}
          <strong style={{ color: 'var(--text)' }}>
            Lock Scope Baseline
          </strong>{' '}
          to freeze a device-only snapshot (erased by Clear or New).
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="kn-row-wrap" style={{ alignItems: 'center', gap: '8px' }}>
            <span className="badge-pill badge-pill-verified">
              <span className="badge-pill-icon" aria-hidden="true">✓</span>
              <span>Locked on device</span>
            </span>
            <span className="font-mono" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              {baseline.included.length} included · {baseline.excluded.length} excluded
              {baseline.explicitDate
                ? ` · Date: ${baseline.explicitDate.quote}`
                : baseline.relativeDeadline
                  ? ` · Timeline (unclear): ${baseline.relativeDeadline.quote}`
                  : ''}
              {baseline.numericBudget ? ` · Budget: ${baseline.numericBudget.quote}` : ''}
            </span>
          </div>

          <div>
            <div className="kn-row-between" style={{ marginBottom: '6px' }}>
              <label
                htmlFor="kn-creep-diff-input"
                style={{
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: 'var(--text-muted)',
                }}
              >
                Check later client message against locked baseline
              </label>
              <span id="kn-creep-shortcut-hint" className="kn-caption">
                Ctrl/Cmd+Enter to check
              </span>
            </div>
            <textarea
              id="kn-creep-diff-input"
              className="kn-textarea"
              rows={3}
              aria-describedby="kn-creep-shortcut-hint"
              value={creepInput}
              onChange={(e) => {
                setCreepInput(e.target.value);
                if (!e.target.value.trim()) {
                  setDiffResult(null);
                }
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && creepInput.trim()) {
                  e.preventDefault();
                  handleCheckCreep();
                }
              }}
              placeholder='Paste a follow-up client message (e.g. "Actually add a blog" or "Let us push it to next week")'
            />
            <div className="kn-row-wrap" style={{ marginTop: '8px' }}>
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={!creepInput.trim()}
                onClick={handleCheckCreep}
              >
                <span>Check Scope Creep</span>
              </button>
              {creepInput.trim() && (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    setCreepInput('');
                    setDiffResult(null);
                  }}
                >
                  <span>Clear check</span>
                </button>
              )}
            </div>
          </div>

          {diffResult && (
            <div
              role="region"
              aria-label="ScopeCreep diff results"
              aria-live="polite"
              style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
            >
              {diffResult.findings.length === 0 ? (
                <div
                  className="kn-well"
                  style={{
                    borderColor: 'var(--emerald-bd)',
                    color: 'var(--emerald-fg)',
                    fontSize: '0.84rem',
                  }}
                >
                  No scope creep detected — this message aligns with your locked baseline.
                </div>
              ) : (
                <>
                  {diffResult.findings.map((finding) => {
                    const isDanger = finding.severity === 'danger';
                    const badgeClass = isDanger
                      ? 'badge-pill badge-pill-danger'
                      : 'badge-pill badge-pill-warning';
                    return (
                      <div
                        key={finding.id}
                        className="kn-well"
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                        }}
                      >
                        <div className="kn-row-between" style={{ alignItems: 'center' }}>
                          <span className={badgeClass}>
                            <span className="badge-pill-icon" aria-hidden="true">
                              {isDanger ? '✕' : '!'}
                            </span>
                            <span>
                              {finding.label}
                              {finding.status === 'Unclear' ? ' · Unclear' : ''}
                            </span>
                          </span>
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() =>
                              onCopyText('ScopeCreep Reply', finding.replyText)
                            }
                          >
                            <CopyIcon />
                            <span>Copy Reply</span>
                          </button>
                        </div>
                        <div style={{ fontSize: '0.84rem', color: 'var(--text)' }}>
                          {finding.details}
                        </div>
                        {finding.earlierQuote && (
                          <div
                            className="font-mono"
                            style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}
                          >
                            Cited ({finding.earlierSourceLabel ?? 'Original Request'}): &ldquo;{finding.earlierQuote}&rdquo;
                          </div>
                        )}
                        <div
                          style={{
                            fontSize: '0.8rem',
                            color: 'var(--text-muted)',
                            borderTop: '1px solid var(--border-subtle)',
                            paddingTop: '6px',
                          }}
                        >
                          <strong>Fixed-template reply:</strong> {finding.replyText}
                        </div>
                      </div>
                    );
                  })}

                  {diffResult.findings.length > 1 && (
                    <div className="kn-row-wrap">
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() =>
                          onCopyText(
                            'Combined ScopeCreep Reply',
                            diffResult.combinedReply,
                          )
                        }
                      >
                        <CopyIcon />
                        <span>Copy All Replies ({diffResult.findings.length})</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
