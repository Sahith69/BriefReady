/**
 * Copies plain text to the system clipboard with a DOM fallback when
 * Clipboard API access is restricted.
 */
export async function copyPlainText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to temporary textarea fallback.
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  const previouslyFocused =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.tabIndex = -1;
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
    previouslyFocused?.focus({ preventScroll: true });
  }
  return copied;
}

/**
 * Triggers a browser-local plain-text file download with deferred ObjectURL cleanup.
 */
export function downloadTextFile(filename: string, content: string): void {
  if (
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }
  const safeBase = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const safeName = safeBase.endsWith('.txt') ? safeBase : `${safeBase}.txt`;
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;

  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    if (link.parentNode) {
      link.parentNode.removeChild(link);
    }
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60_000);
  }
}

/** Triggers a browser-local JSON download with deferred ObjectURL cleanup. */
export function downloadJsonFile(filename: string, content: string): void {
  if (
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }
  const safeBase = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const safeName = safeBase.endsWith('.json') ? safeBase : `${safeBase}.json`;
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;

  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    if (link.parentNode) {
      link.parentNode.removeChild(link);
    }
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60_000);
  }
}
