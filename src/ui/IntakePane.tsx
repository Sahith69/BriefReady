import { useRef, useState } from 'react';
import type { BriefAnalysis } from '../engine/index.ts';
import { downloadJsonFile } from './clipboardExport.ts';
import { MESSY_SAMPLES } from './messySamples.ts';
import { exportWorkspaceBackupJson, parseImportedWorkspaceBackupJson } from './storage.ts';

interface IntakePaneProps {
  rawText: string;
  analysis: BriefAnalysis;
  customVagueWords: string[];
  onParseAndReview?: () => void;
  onChangeCustomVagueWords?: (words: string[]) => void;
  onRestoreWorkspace?: (
    rawText: string,
    analysis: BriefAnalysis,
    customVagueWords: string[],
  ) => void;
  onChangeRawText: (nextText: string) => void;
}

export function IntakePane({
  rawText,
  analysis,
  customVagueWords,
  onParseAndReview,
  onChangeCustomVagueWords,
  onRestoreWorkspace,
  onChangeRawText,
}: IntakePaneProps) {
  const [customVagueInput, setCustomVagueInput] = useState('');
  const [backupError, setBackupError] = useState<string | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const requestInputRef = useRef<HTMLTextAreaElement | null>(null);

  const addCustomWordsFromInput = () => {
    if (!onChangeCustomVagueWords) return;
    const nextToAdd = customVagueInput
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter((w) => w.length >= 2);
    if (nextToAdd.length > 0) {
      const merged = Array.from(new Set([...customVagueWords, ...nextToAdd])).slice(0, 50);
      onChangeCustomVagueWords(merged);
    }
    setCustomVagueInput('');
  };

  return (
    <div className="kn-stack" style={{ gap: '20px' }}>
      <div className="kn-stack-sm">
        <div className="kn-row-between">
          <label htmlFor="br-request-input" className="br-doc-eyebrow">
            Client Message or Chat
          </label>
          {rawText && (
            <button
              type="button"
              className="br-doc-action-link"
              onClick={() => {
                onChangeRawText('');
                requestInputRef.current?.focus();
              }}
            >
              Clear
            </button>
          )}
        </div>
        <textarea
          ref={requestInputRef}
          id="br-request-input"
          className="kn-textarea"
          style={{ minHeight: '190px' }}
          maxLength={100_000}
          value={rawText}
          onChange={(e) => onChangeRawText(e.target.value)}
          placeholder="Paste a WhatsApp chat, email, or client message here..."
          rows={8}
        />
      </div>

      {onChangeCustomVagueWords && (
        <div className="kn-stack-sm">
          <label htmlFor="br-custom-vague-input" className="br-doc-eyebrow">
            Custom Vague Words (Optional)
          </label>
          <div className="br-chip-input-wrap">
            {customVagueWords.length > 0 && (
              <span
                role="list"
                aria-label="Custom vague words"
                style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '6px' }}
              >
                {customVagueWords.map((word) => (
                  <span key={word} role="listitem" className="tag-neutral" style={{ gap: '4px' }}>
                    <span>{word}</span>
                    <button
                      type="button"
                      aria-label={`Remove custom vague word: ${word}`}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        minWidth: '24px',
                        minHeight: '24px',
                        padding: '0 4px',
                        color: 'var(--text-muted)',
                        fontSize: '0.8rem',
                        lineHeight: 1,
                      }}
                      onClick={() =>
                        onChangeCustomVagueWords(customVagueWords.filter((w) => w !== word))
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
              </span>
            )}
            <input
              id="br-custom-vague-input"
              type="text"
              value={customVagueInput}
              onChange={(e) => setCustomVagueInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  addCustomWordsFromInput();
                }
              }}
              onBlur={addCustomWordsFromInput}
              placeholder="e.g., flashy, punchy, futuristic..."
            />
          </div>
        </div>
      )}

      <div className="kn-row-wrap" style={{ gap: '10px', alignItems: 'center' }}>
        <button
          type="button"
          className="btn-paper-primary"
          disabled={!rawText.trim()}
          onClick={() => {
            addCustomWordsFromInput();
            onParseAndReview?.();
          }}
        >
          Parse &amp; Review →
        </button>
      </div>

      {!rawText.trim() && (
        <div
          className="kn-stack-sm"
          style={{ paddingTop: '10px', borderTop: '1px solid var(--border-subtle)' }}
        >
          <span className="br-doc-eyebrow">Load messy sample</span>
          <div className="kn-row-wrap">
            {MESSY_SAMPLES.map((sample) => (
              <button
                key={sample.id}
                type="button"
                className="btn-paper-secondary btn-sm"
                title={sample.hint}
                onClick={() => onChangeRawText(sample.text)}
              >
                {sample.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {onRestoreWorkspace && (
        <details className="br-details-plain">
          <summary>Workspace backup (.json)</summary>
          <div className="kn-row-wrap" style={{ marginTop: '10px', alignItems: 'center' }}>
            <button
              type="button"
              className="btn-paper-secondary btn-sm"
              disabled={!rawText.trim()}
              onClick={() => {
                setBackupError(null);
                downloadJsonFile(
                  'briefready-workspace-backup.json',
                  exportWorkspaceBackupJson({ rawText, analysis }, customVagueWords),
                );
              }}
            >
              Export backup (.json)
            </button>
            <button
              type="button"
              className="btn-paper-secondary btn-sm"
              onClick={() => {
                setBackupError(null);
                backupFileInputRef.current?.click();
              }}
            >
              Import backup (.json)
            </button>
            <input
              ref={backupFileInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              aria-label="Import workspace backup JSON file"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                if (file.size > 500 * 1024) {
                  setBackupError('Backup file exceeds the 500 KB safety limit.');
                  return;
                }
                const text = await file.text();
                const parsed = parseImportedWorkspaceBackupJson(text);
                if (!parsed.ok) {
                  setBackupError(parsed.error);
                  return;
                }
                setBackupError(null);
                onRestoreWorkspace(
                  parsed.payload.rawText,
                  parsed.payload.analysis,
                  parsed.payload.customVagueWords,
                );
              }}
            />
            {backupError && (
              <span className="kn-caption" role="alert" style={{ color: 'var(--rose-fg)' }}>
                {backupError}
              </span>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
