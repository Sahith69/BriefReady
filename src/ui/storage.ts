import type { BriefAnalysis } from '../engine/index.ts';

const STORAGE_KEY = 'briefready.workspace.v1';

export interface SavedWorkspace {
  rawText: string;
  analysis: BriefAnalysis;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isValidAnalysis(value: unknown): value is BriefAnalysis {
  if (!isRecord(value)) {
    return false;
  }
  return (
    Array.isArray(value.messages) &&
    Array.isArray(value.items) &&
    Array.isArray(value.coverage) &&
    Array.isArray(value.checklist) &&
    Array.isArray(value.questions) &&
    Array.isArray(value.conflicts) &&
    isRecord(value.cards)
  );
}

/**
 * Loads the persisted browser-local workspace draft if valid, returning null on
 * SSR, missing storage, or malformed data.
 */
export function loadSavedWorkspace(
  storage: Pick<Storage, 'getItem'> | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined,
): SavedWorkspace | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      typeof parsed.rawText !== 'string' ||
      !isValidAnalysis(parsed.analysis)
    ) {
      return null;
    }
    return {
      rawText: parsed.rawText,
      analysis: parsed.analysis,
    };
  } catch {
    return null;
  }
}

export function saveWorkspace(
  state: SavedWorkspace,
  storage: Pick<Storage, 'setItem'> | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined,
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private browsing write errors gracefully.
  }
}

export function clearSavedWorkspace(
  storage: Pick<Storage, 'removeItem'> | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined,
): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors gracefully.
  }
}
