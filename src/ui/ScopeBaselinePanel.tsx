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
  const [creepInput, setCreepInput] = useState('');
  const [diffResult, setDiffResult] = useState<ScopeCreepDiffResult | null>(null);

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
          <span className="kn-eyebrow">Locked Scope Baseline &amp; ScopeCreep Diff</span>
          <p
            style={{
              fontSize: '0.84rem',
              color: 'var(--text-secondary)',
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
          className="kn-quote-block"
          style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}
        >
          No baseline locked yet. Review your cards and click{' '}
          <strong style={{ color: 'var(--text-primary)' }}>
            Lock Scope Baseline
          </strong>{' '}
          to freeze a device-only snapshot (erased by Clear or New).
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="kn-row-wrap" style={{ alignItems: 'center', gap: '8px' }}>
            <span className="kn-badge kn-badge-emerald">
              Locked on device
            </span>
            <span className="font-mono" style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              {baseline.included.length} included · {baseline.excluded.length} excluded
              {baseline.explicitDate ? ` · Date: ${baseline.explicitDate.quote}` : ''}
              {baseline.numericBudget ? ` · Budget: ${baseline.numericBudget.quote}` : ''}
            </span>
          </div>

          <div>
            <label
              htmlFor="kn-creep-diff-input"
              style={{
                display: 'block',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: 'var(--text-secondary)',
                marginBottom: '6px',
              }}
            >
              Check later client message against locked baseline
            </label>
            <textarea
              id="kn-creep-diff-input"
              className="kn-textarea"
              rows={3}
              value={creepInput}
              onChange={(e) => {
                setCreepInput(e.target.value);
                if (!e.target.value.trim()) {
                  setDiffResult(null);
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
              style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
            >
              {diffResult.findings.length === 0 ? (
                <div
                  className="kn-quote-block"
                  style={{
                    borderColor: 'var(--emerald-border)',
                    color: 'var(--emerald-fg)',
                    fontSize: '0.84rem',
                  }}
                >
                  No scope creep detected — this message aligns with your locked baseline.
                </div>
              ) : (
                <>
                  {diffResult.findings.map((finding) => {
                    const badgeClass =
                      finding.severity === 'danger'
                        ? 'kn-badge kn-badge-rose'
                        : 'kn-badge kn-badge-amber';
                    return (
                      <div
                        key={finding.id}
                        className="kn-quote-block"
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                        }}
                      >
                        <div className="kn-row-between" style={{ alignItems: 'center' }}>
                          <span className={badgeClass}>
                            {finding.label}
                            {finding.status === 'Unclear' ? ' · Unclear' : ''}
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
                        <div style={{ fontSize: '0.84rem', color: 'var(--text-primary)' }}>
                          {finding.details}
                        </div>
                        {finding.earlierQuote && (
                          <div
                            className="font-mono"
                            style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}
                          >
                            Cited ({finding.earlierSourceLabel ?? 'Original Request'}): &ldquo;{finding.earlierQuote}&rdquo;
                          </div>
                        )}
                        <div
                          style={{
                            fontSize: '0.8rem',
                            color: 'var(--text-secondary)',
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
