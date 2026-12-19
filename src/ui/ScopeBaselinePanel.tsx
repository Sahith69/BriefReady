import { useEffect, useMemo, useRef, useState } from 'react';
import {
  classifyCreepFindingCalibration,
  computeBaselineContentHash,
  diffAgainstScopeBaseline,
  diffBaselineVersions,
  formatScopeReceipt,
  sanitizeExportField,
  summarizeBaselineCounts,
} from '../engine/index.ts';
import type { ScopeBaseline, ScopeCreepDiffResult } from '../engine/index.ts';
import { downloadJsonFile, downloadTextFile } from './clipboardExport.ts';
import { CopyIcon, DownloadIcon, ShieldCheckIcon } from './Icons.tsx';
import { exportBaselinesJson, loadCreepDiffDraft, saveCreepDiffDraft } from './storage.ts';

interface ScopeBaselinePanelProps {
  hasInput: boolean;
  baseline: ScopeBaseline | null;
  baselineVersions?: ScopeBaseline[];
  activeVersion?: number;
  canLockNewVersion?: boolean;
  pendingConflictCount?: number;
  customVagueWords: string[];
  onLockBaseline: () => void;
  onLockNewVersion?: () => void;
  onSelectVersion?: (version: number) => void;
  onAcknowledgeBaseline?: (
    version: number,
    ack: { acknowledgedAt: string; channel: string; confirmationQuote: string },
  ) => void;
  onImportBaselines?: (
    rawJson: string,
    mode: 'replace' | 'merge',
  ) => { ok: boolean; error?: string };
  onUnlockBaseline: () => void;
  onCopyText: (label: string, text: string) => void;
}

export function ScopeBaselinePanel({
  hasInput,
  baseline,
  baselineVersions,
  activeVersion,
  canLockNewVersion = true,
  pendingConflictCount = 0,
  customVagueWords,
  onLockBaseline,
  onLockNewVersion,
  onSelectVersion,
  onAcknowledgeBaseline,
  onImportBaselines,
  onUnlockBaseline,
  onCopyText,
}: ScopeBaselinePanelProps) {
  const versions = useMemo(() => {
    if (baselineVersions && baselineVersions.length > 0) {
      return baselineVersions;
    }
    return baseline ? [baseline] : [];
  }, [baselineVersions, baseline]);

  const currentBaseline = useMemo(() => {
    if (versions.length === 0) {
      return null;
    }
    if (activeVersion !== undefined) {
      const matched = versions.find((v) => (v.version ?? 1) === activeVersion);
      if (matched) {
        return matched;
      }
    }
    return baseline ?? versions[versions.length - 1];
  }, [versions, activeVersion, baseline]);

  const [prevBaselineId, setPrevBaselineId] = useState<string | null>(
    currentBaseline?.id ?? null,
  );
  const savedDraft = currentBaseline ? loadCreepDiffDraft() : null;
  const initialDraft =
    currentBaseline && savedDraft && savedDraft.baselineId === currentBaseline.id
      ? savedDraft
      : null;
  const [creepInput, setCreepInput] = useState(initialDraft?.creepInput ?? '');
  const [diffResult, setDiffResult] = useState<ScopeCreepDiffResult | null>(() =>
    initialDraft?.checked && currentBaseline && initialDraft.creepInput.trim()
      ? diffAgainstScopeBaseline(currentBaseline, initialDraft.creepInput, {
          customVagueWords,
        })
      : null,
  );
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>(
    initialDraft?.replyDrafts ?? {},
  );
  const [ackChannel, setAckChannel] = useState('WhatsApp');
  const [ackQuote, setAckQuote] = useState('');
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('merge');
  const [importError, setImportError] = useState<string | null>(null);
  const baselineFileInputRef = useRef<HTMLInputElement | null>(null);

  const currentBaselineId = currentBaseline?.id ?? null;
  const currentBaselineVer = currentBaseline?.version ?? 1;
  if (prevBaselineId !== currentBaselineId) {
    setPrevBaselineId(currentBaselineId);
    setAckQuote('');
    if (!currentBaseline) {
      setCreepInput('');
      setDiffResult(null);
      setReplyDrafts({});
    } else if (diffResult !== null && creepInput.trim()) {
      setDiffResult(
        diffAgainstScopeBaseline(currentBaseline, creepInput, { customVagueWords }),
      );
      setReplyDrafts({});
    } else {
      setDiffResult(null);
      setReplyDrafts({});
    }
  }

  useEffect(() => {
    if (!currentBaselineId) {
      saveCreepDiffDraft(null);
      return;
    }
    saveCreepDiffDraft({
      baselineId: currentBaselineId,
      creepInput,
      checked: diffResult !== null,
      replyDrafts,
    });
  }, [currentBaselineId, creepInput, diffResult, replyDrafts]);

  const receiptText = useMemo(
    () => (currentBaseline ? formatScopeReceipt(currentBaseline) : ''),
    [currentBaseline],
  );

  const baselineCounts = useMemo(
    () => (currentBaseline ? summarizeBaselineCounts(currentBaseline) : null),
    [currentBaseline],
  );

  const currentBaselineHash = useMemo(
    () =>
      currentBaseline
        ? (currentBaseline.contentHash ?? computeBaselineContentHash(currentBaseline))
        : '',
    [currentBaseline],
  );

  const previousVersion = useMemo(() => {
    if (!currentBaseline) return null;
    const idx = versions.findIndex((v) => v.id === currentBaseline.id);
    return idx > 0 ? versions[idx - 1] : null;
  }, [versions, currentBaseline]);

  const versionChanges = useMemo(
    () =>
      previousVersion && currentBaseline
        ? diffBaselineVersions(previousVersion, currentBaseline)
        : [],
    [previousVersion, currentBaseline],
  );

  const nextVersionNumber = useMemo(
    () =>
      versions.reduce((max, b) => Math.max(max, b.version ?? 1), 0) + 1,
    [versions],
  );

  const handleCheckCreep = () => {
    if (!currentBaseline || !creepInput.trim()) {
      return;
    }
    setDiffResult(
      diffAgainstScopeBaseline(currentBaseline, creepInput, { customVagueWords }),
    );
    setReplyDrafts({});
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
          {!currentBaseline ? (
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
            onLockNewVersion && canLockNewVersion && (
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={!hasInput}
                onClick={() => {
                  setDiffResult(null);
                  setReplyDrafts({});
                  onLockNewVersion();
                }}
              >
                <ShieldCheckIcon size={14} />
                <span>Lock v{nextVersionNumber}</span>
              </button>
            )
          )}
        </div>
      </div>

      {pendingConflictCount > 0 && (
        <div
          className="kn-well"
          style={{
            marginBottom: '12px',
            borderColor: 'var(--amber-bd)',
            color: 'var(--amber-fg)',
            fontSize: '0.82rem',
          }}
        >
          <strong>Warning:</strong> {pendingConflictCount}{' '}
          {pendingConflictCount === 1
            ? 'conflict is unresolved or the client has not been informed yet'
            : 'conflicts are unresolved or the client has not been informed yet'}
          . Resolve and confirm in Questions &amp; Replies before relying on this baseline.
        </div>
      )}

      {!currentBaseline ? (
        <div
          className="kn-well"
          style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}
        >
          No baseline locked yet. Review your cards and click{' '}
          <strong style={{ color: 'var(--text)' }}>
            Lock Scope Baseline
          </strong>{' '}
          to freeze a device-only v1 snapshot (erased by Clear or New). Later agreed changes can be locked as v2 without erasing v1.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="kn-row-wrap" style={{ alignItems: 'center', gap: '8px' }}>
            <span className="badge-pill badge-pill-verified">
              <span className="badge-pill-icon" aria-hidden="true">✓</span>
              <span>
                Locked on device · v{currentBaselineVer} ({currentBaselineHash})
              </span>
            </span>
            {currentBaseline.importedFromVersion && (
              <span className="tag-neutral font-mono">
                imported from v{currentBaseline.importedFromVersion}
              </span>
            )}
            {currentBaseline.lockedWithUninformedConflicts ? (
              <span className="badge-pill badge-pill-warning">
                Locked with {currentBaseline.lockedWithUninformedConflicts} unconfirmed conflict(s)
              </span>
            ) : null}
            {versions.length > 1 && onSelectVersion && (
              <div className="kn-row-wrap" role="group" aria-label="Select baseline version">
                {versions.map((ver) => {
                  const vNum = ver.version ?? 1;
                  const isActive = vNum === currentBaselineVer;
                  return (
                    <button
                      key={ver.id}
                      type="button"
                      className={isActive ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
                      aria-pressed={isActive}
                      onClick={() => onSelectVersion(vNum)}
                    >
                      v{vNum}
                    </button>
                  );
                })}
              </div>
            )}
            <span className="font-mono" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              {baselineCounts?.deliverablesCount ?? 0}{' '}
              {(baselineCounts?.deliverablesCount ?? 0) === 1 ? 'deliverable' : 'deliverables'} ·{' '}
              {baselineCounts?.excludedCount ?? 0} excluded
              {currentBaseline.unclear.length > 0
                ? ` · ${currentBaseline.unclear.length} still open`
                : ''}
              {currentBaseline.numericBudget
                ? ` · budget ${currentBaseline.numericBudget.quote.replace(/^budget\s+/i, '')}`
                : ''}
              {currentBaseline.explicitDate
                ? ` · target ${currentBaseline.explicitDate.quote}`
                : currentBaseline.relativeDeadline
                  ? ` · timeline (unclear) ${currentBaseline.relativeDeadline.quote}`
                  : ''}
            </span>
          </div>

          {previousVersion && versionChanges.length > 0 && (
            <div className="kn-well" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              <div className="kn-caption font-mono" style={{ marginBottom: '4px' }}>
                Agreed changes from v{previousVersion.version ?? 1} → v{currentBaselineVer}
              </div>
              <ul className="kn-ledger-list">
                {versionChanges.map((change) => (
                  <li key={change} style={{ color: 'var(--text-body)' }}>
                    {change}
                  </li>
                ))}
              </ul>
            </div>
          )}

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
              maxLength={100_000}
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
              {diffResult.findings.length === 0 && diffResult.unmappedClauses.length === 0 ? (
                <div
                  className="kn-well"
                  style={{
                    borderColor: 'var(--emerald-bd)',
                    color: 'var(--emerald-fg)',
                    fontSize: '0.84rem',
                  }}
                >
                  No scope creep detected against locked baseline v{diffResult.baselineVersion ?? currentBaselineVer} — this message aligns with your locked scope.
                </div>
              ) : (
                <>
                  {diffResult.unmappedClauses.length > 0 && (
                    <div
                      className="kn-well"
                      role="status"
                      style={{
                        borderColor: 'var(--amber-bd)',
                        color: 'var(--amber-fg)',
                        fontSize: '0.84rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      <div className="kn-row-between" style={{ alignItems: 'center' }}>
                        <span style={{ fontWeight: 600 }}>
                          Unmapped client change — review manually ({diffResult.unmappedClauses.length}{' '}
                          {diffResult.unmappedClauses.length === 1 ? 'clause' : 'clauses'} vs baseline v
                          {diffResult.baselineVersion ?? currentBaselineVer})
                        </span>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() =>
                            onCopyText(
                              'Unmapped Change Check',
                              `Your latest message mentions items outside our automated check against locked baseline v${diffResult.baselineVersion ?? currentBaselineVer}:\n${diffResult.unmappedClauses.map((c) => `- "${sanitizeExportField(c)}"`).join('\n')}\nCould you confirm whether this is included in our current scope or a separate change request?`,
                            )
                          }
                        >
                          <CopyIcon />
                          <span>Copy Review Prompt</span>
                        </button>
                      </div>
                      <div className="kn-caption">
                        Classified as <strong>Not analyzed</strong> by deterministic rules (0 network calls). Opt-in local/unmapped fallback adapter stays off by default.
                      </div>
                      <ul style={{ margin: '0', paddingLeft: '18px', color: 'var(--text-body)' }}>
                        {diffResult.unmappedClauses.map((clause, idx) => (
                          <li key={`unmapped-${idx}`}>
                            {clause}{' '}
                            <span className="kn-caption">
                              (Clarification: &ldquo;Could you confirm whether {clause.replace(/[.!?]+$/, '')} is inside the agreed scope?&rdquo;)
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {diffResult.findings.map((finding) => {
                    const isDanger = finding.severity === 'danger';
                    const badgeClass = isDanger
                      ? 'badge-pill badge-pill-danger'
                      : 'badge-pill badge-pill-warning';
                    const draftReply = replyDrafts[finding.id] ?? finding.replyText;
                    const isReplyEdited =
                      replyDrafts[finding.id] !== undefined &&
                      replyDrafts[finding.id] !== finding.replyText;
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
                              {finding.status === 'Unclear' ? ' · Unclear' : ''} ({classifyCreepFindingCalibration(finding)})
                            </span>
                          </span>
                          <div className="kn-row-wrap">
                            {isReplyEdited && (
                              <button
                                type="button"
                                className="btn-secondary btn-sm"
                                onClick={() =>
                                  setReplyDrafts((prev) => {
                                    const next = { ...prev };
                                    delete next[finding.id];
                                    return next;
                                  })
                                }
                              >
                                Reset template
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              onClick={() =>
                                onCopyText('ScopeCreep Reply', draftReply)
                              }
                            >
                              <CopyIcon />
                              <span>Copy Reply</span>
                            </button>
                          </div>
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
                            borderTop: '1px solid var(--border-subtle)',
                            paddingTop: '8px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '6px',
                          }}
                        >
                          <label
                            htmlFor={`creep-reply-${finding.id}`}
                            className="kn-caption"
                            style={{ fontWeight: 600 }}
                          >
                            Follow-up reply (editable before copying)
                          </label>
                          <textarea
                            id={`creep-reply-${finding.id}`}
                            className="kn-textarea"
                            rows={2}
                            value={draftReply}
                            onChange={(e) =>
                              setReplyDrafts((prev) => ({
                                ...prev,
                                [finding.id]: e.target.value,
                              }))
                            }
                          />
                          {finding.changeRequestDraft && (
                            <p className="kn-caption font-mono" style={{ marginTop: '4px' }}>
                              {finding.changeRequestDraft}
                            </p>
                          )}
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
                            diffResult.findings
                              .map((f) => replyDrafts[f.id] ?? f.replyText)
                              .join('\n\n'),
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

          <details className="br-details-plain" style={{ marginTop: '4px' }}>
            <summary>Receipt, backup &amp; client acknowledgement</summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '12px' }}>
              <div className="kn-row-wrap">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() =>
                    onCopyText(`Scope Receipt v${currentBaselineVer}`, receiptText)
                  }
                >
                  <CopyIcon />
                  <span>Copy Scope Receipt</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() =>
                    downloadTextFile(
                      `briefready-scope-receipt-v${currentBaselineVer}.txt`,
                      receiptText,
                    )
                  }
                >
                  <DownloadIcon />
                  <span>Export Receipt .txt</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() =>
                    downloadJsonFile(
                      `briefready-baselines-v${currentBaselineVer}.json`,
                      exportBaselinesJson(versions),
                    )
                  }
                >
                  <DownloadIcon />
                  <span>Export .json</span>
                </button>
                {onImportBaselines && (
                  <>
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() =>
                        setImportMode((m) => (m === 'merge' ? 'replace' : 'merge'))
                      }
                    >
                      Import mode: {importMode}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => {
                        setImportError(null);
                        baselineFileInputRef.current?.click();
                      }}
                    >
                      Import .json ({importMode})
                    </button>
                    <input
                      ref={baselineFileInputRef}
                      type="file"
                      accept="application/json,.json"
                      className="sr-only"
                      tabIndex={-1}
                      aria-hidden="true"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        if (file.size > 500 * 1024) {
                          setImportError('Imported file exceeds 500 KB limit.');
                          return;
                        }
                        try {
                          const text = await file.text();
                          const res = onImportBaselines(text, importMode);
                          setImportError(res.ok ? null : (res.error ?? 'Import failed.'));
                        } catch {
                          setImportError('Could not read the selected file.');
                        }
                      }}
                    />
                  </>
                )}
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    setDiffResult(null);
                    setReplyDrafts({});
                    onUnlockBaseline();
                  }}
                >
                  <span>{versions.length > 1 ? 'Unlock All Versions' : 'Unlock Baseline'}</span>
                </button>
              </div>

              {onAcknowledgeBaseline && (
                <div className="kn-well" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div className="kn-row-wrap">
                    {currentBaseline.clientAcknowledged ? (
                      <span className="badge-pill badge-pill-verified">
                        Acknowledged (as entered by builder)
                      </span>
                    ) : (
                      <span className="badge-pill badge-pill-warning">
                        Not acknowledged by client
                      </span>
                    )}
                    <span className="kn-caption font-mono">
                      {currentBaseline.clientAcknowledged
                        ? `${currentBaseline.clientAcknowledged.channel} · ${currentBaseline.clientAcknowledged.acknowledgedAt.slice(0, 10)}: "${currentBaseline.clientAcknowledged.confirmationQuote}"`
                        : 'Builder-only snapshot — enter client confirmation below when received'}
                    </span>
                  </div>
                  <div className="kn-row-wrap">
                    <select
                      aria-label="Acknowledgement channel"
                      className="kn-select"
                      value={ackChannel}
                      onChange={(e) => setAckChannel(e.target.value)}
                    >
                      <option value="WhatsApp">WhatsApp</option>
                      <option value="Email">Email</option>
                      <option value="Call / Meeting">Call / Meeting</option>
                    </select>
                    <input
                      type="text"
                      className="kn-input"
                      aria-label="Client confirmation quote"
                      maxLength={1000}
                      style={{ flex: 1, minWidth: '180px' }}
                      placeholder="Paste client confirmation quote (e.g. Yes, agreed!)"
                      value={ackQuote}
                      onChange={(e) => setAckQuote(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={!ackQuote.trim()}
                      onClick={() => {
                        onAcknowledgeBaseline(currentBaselineVer, {
                          acknowledgedAt: new Date().toISOString(),
                          channel: ackChannel,
                          confirmationQuote: ackQuote.trim(),
                        });
                        setAckQuote('');
                      }}
                    >
                      Save Acknowledgement
                    </button>
                  </div>
                </div>
              )}

              {importError && (
                <p role="alert" className="kn-field-error">
                  {importError}
                </p>
              )}
            </div>
          </details>
        </div>
      )}
    </section>
  );
}
