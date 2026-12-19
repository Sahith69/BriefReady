import type { RefObject } from 'react';

export interface ToastMessage {
  id: number;
  text: string;
  sticky: boolean;
}

interface ToastRegionProps {
  toast: ToastMessage | null;
  liveAnnouncement: { id: number; text: string };
  inert: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onDismiss: () => void;
  focusTargetRef: RefObject<HTMLElement | null>;
}

export function ToastRegion({
  toast,
  liveAnnouncement,
  inert,
  onMouseEnter,
  onMouseLeave,
  onDismiss,
  focusTargetRef,
}: ToastRegionProps) {
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement.text
          ? liveAnnouncement.id % 2 === 0
            ? liveAnnouncement.text
            : `${liveAnnouncement.text}\u200B`
          : ''}
      </div>

      {toast && (
        <div
          className="kn-toast"
          inert={inert ? true : undefined}
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          onFocus={onMouseEnter}
          onBlur={onMouseLeave}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            className="kn-link-btn"
            style={{ color: 'var(--emerald-fg)', minWidth: '32px', minHeight: '32px' }}
            aria-label="Dismiss notification"
            onClick={() => {
              onDismiss();
              focusTargetRef.current?.focus({ preventScroll: true });
            }}
          >
            ✕
          </button>
        </div>
      )}
    </>
  );
}
