import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

export type InfoModalKind = 'privacy' | 'how' | null;

interface InfoModalProps {
  kind: InfoModalKind;
  onClose: () => void;
  howBtnRef: RefObject<HTMLButtonElement | null>;
  privacyBtnRef: RefObject<HTMLButtonElement | null>;
}

export function InfoModal({
  kind,
  onClose,
  howBtnRef,
  privacyBtnRef,
}: InfoModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastKindRef = useRef<InfoModalKind>(null);

  useEffect(() => {
    if (kind) {
      lastKindRef.current = kind;
      closeBtnRef.current?.focus();
      const handleKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          onClose();
        }
      };
      window.addEventListener('keydown', handleKey);
      return () => window.removeEventListener('keydown', handleKey);
    }

    if (lastKindRef.current === 'how') {
      howBtnRef.current?.focus();
      lastKindRef.current = null;
    } else if (lastKindRef.current === 'privacy') {
      privacyBtnRef.current?.focus();
      lastKindRef.current = null;
    }
  }, [kind, onClose, howBtnRef, privacyBtnRef]);

  if (!kind) {
    return null;
  }

  const handleModalKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !modalRef.current) {
      return;
    }
    const focusables = Array.from(
      modalRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (focusables.length === 0) {
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !modalRef.current.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !modalRef.current.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="kn-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-modal-title"
        tabIndex={-1}
        className="kn-modal kn-stack-sm"
        onKeyDown={handleModalKeyDown}
      >
        <div className="kn-row-between">
          <h2 id="kn-modal-title" className="kn-title-sm">
            {kind === 'privacy' ? 'Privacy Guarantee' : 'How BriefReady Works'}
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="kn-link-btn"
            style={{ minWidth: '32px', minHeight: '32px' }}
            aria-label="Close modal"
            onClick={onClose}
          >
            ✕
          </button>
        </div>
        {kind === 'privacy' ? (
          <p className="kn-muted">
            Every request, client reply, edit, and export runs using rule-based checks right in your browser—no AI APIs or accounts. Working drafts stay only in browser storage on this device (never uploaded or stored on a server) and are erased when you click Clear or New.
          </p>
        ) : (
          <p className="kn-muted">
            1. Paste a client request in Review &amp; Quotes to extract confirmed items with verbatim quotes, check every sentence, and resolve uncertain splits. 2. Review the 6 scope cards, customize checklist tasks, and keep any &ldquo;Builder guess&rdquo; or &ldquo;kept despite warning&rdquo; notes separate from client quotes. 3. Send ranked questions and paste replies to settle gaps or compare contradictions in the Reply Ledger. 4. Freeze versioned scope snapshots (v1, v2) and check follow-up messages for scope creep in Baseline &amp; Diff.
          </p>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
