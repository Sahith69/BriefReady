import { areBaselinesCanonicallyEqual } from '../../engine/index.ts';
import type { PointStatus, ScopeBaseline } from '../../engine/index.ts';
import {
  BASELINE_STORAGE_KEY,
  BASELINE_VERSIONS_STORAGE_KEY,
  CREEP_DRAFT_STORAGE_KEY,
  MAX_BASELINE_VERSIONS,
  MAX_STORAGE_BYTES,
  VALID_CARD_IDS,
  VALID_POINT_STATUS,
  getBrowserStorage,
  isPlainRecord,
  isValidMessage,
  safeJsonParse,
} from './validators.ts';

function isValidBaselineItem(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.cardId === 'string' &&
    VALID_CARD_IDS.has(value.cardId) &&
    typeof value.key === 'string' &&
    typeof value.text === 'string' &&
    typeof value.quote === 'string' &&
    typeof value.sourceMessageLabel === 'string' &&
    typeof value.status === 'string' &&
    VALID_POINT_STATUS.has(value.status as PointStatus)
  );
}

function isValidRawNegatedClause(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.quote === 'string' &&
    typeof value.messageLabel === 'string' &&
    (value.concept === undefined || typeof value.concept === 'string')
  );
}

function isValidBaselineExplicitDate(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.token === 'string' &&
    typeof value.quote === 'string' &&
    typeof value.sourceMessageLabel === 'string'
  );
}

function isValidBaselineRelativeDeadline(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return typeof value.quote === 'string' && typeof value.sourceMessageLabel === 'string';
}

function isValidBaselineNumericBudget(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  const validCurrency =
    value.currency === undefined ||
    value.currency === 'INR' ||
    value.currency === 'USD' ||
    value.currency === 'EUR' ||
    value.currency === 'GBP';
  const validAmount =
    value.amount === undefined ||
    (typeof value.amount === 'number' && Number.isFinite(value.amount));
  return (
    typeof value.digits === 'string' &&
    typeof value.raw === 'string' &&
    typeof value.quote === 'string' &&
    typeof value.sourceMessageLabel === 'string' &&
    validCurrency &&
    validAmount
  );
}

function isIsoDateString(val: unknown): val is string {
  return typeof val === 'string' && val.length <= 64 && !Number.isNaN(Date.parse(val));
}

function isBoundedString(val: unknown, maxLen: number): val is string {
  return typeof val === 'string' && val.length <= maxLen;
}

const MAX_BASELINE_ITEMS = 250;

function isValidScopeBaseline(parsed: unknown): parsed is ScopeBaseline {
  return (
    isPlainRecord(parsed) &&
    isBoundedString(parsed.id, 128) &&
    isIsoDateString(parsed.lockedAt) &&
    (parsed.version === undefined ||
      (typeof parsed.version === 'number' &&
        Number.isSafeInteger(parsed.version) &&
        parsed.version >= 1 &&
        parsed.version <= 10_000)) &&
    (parsed.contentHash === undefined ||
      (typeof parsed.contentHash === 'string' &&
        /^[a-f0-9]{4,16}$/i.test(parsed.contentHash))) &&
    (parsed.importedFromVersion === undefined ||
      (typeof parsed.importedFromVersion === 'number' &&
        Number.isSafeInteger(parsed.importedFromVersion) &&
        parsed.importedFromVersion >= 1 &&
        parsed.importedFromVersion <= 10_000)) &&
    (parsed.lockedWithUninformedConflicts === undefined ||
      (typeof parsed.lockedWithUninformedConflicts === 'number' &&
        Number.isSafeInteger(parsed.lockedWithUninformedConflicts) &&
        parsed.lockedWithUninformedConflicts >= 0 &&
        parsed.lockedWithUninformedConflicts <= 1000)) &&
    (parsed.schemaVersion === undefined ||
      (typeof parsed.schemaVersion === 'number' &&
        Number.isSafeInteger(parsed.schemaVersion) &&
        parsed.schemaVersion >= 1 &&
        parsed.schemaVersion <= 100)) &&
    (parsed.supersedesBaselineId === undefined ||
      isBoundedString(parsed.supersedesBaselineId, 128)) &&
    (parsed.clientAcknowledged === undefined ||
      (isPlainRecord(parsed.clientAcknowledged) &&
        isIsoDateString(parsed.clientAcknowledged.acknowledgedAt) &&
        isBoundedString(parsed.clientAcknowledged.channel, 64) &&
        isBoundedString(parsed.clientAcknowledged.confirmationQuote, 1000))) &&
    Array.isArray(parsed.included) &&
    parsed.included.length <= MAX_BASELINE_ITEMS &&
    Array.isArray(parsed.excluded) &&
    parsed.excluded.length <= MAX_BASELINE_ITEMS &&
    Array.isArray(parsed.deferred) &&
    parsed.deferred.length <= MAX_BASELINE_ITEMS &&
    Array.isArray(parsed.unclear) &&
    parsed.unclear.length <= MAX_BASELINE_ITEMS &&
    Array.isArray(parsed.rawNegatedClauses) &&
    parsed.rawNegatedClauses.length <= MAX_BASELINE_ITEMS &&
    Array.isArray(parsed.sourceMessages) &&
    parsed.sourceMessages.length <= MAX_BASELINE_ITEMS &&
    parsed.included.every(isValidBaselineItem) &&
    parsed.excluded.every(isValidBaselineItem) &&
    parsed.deferred.every(isValidBaselineItem) &&
    parsed.unclear.every(isValidBaselineItem) &&
    parsed.rawNegatedClauses.every(isValidRawNegatedClause) &&
    parsed.sourceMessages.every(isValidMessage) &&
    (parsed.explicitDate === undefined || isValidBaselineExplicitDate(parsed.explicitDate)) &&
    (parsed.relativeDeadline === undefined ||
      isValidBaselineRelativeDeadline(parsed.relativeDeadline)) &&
    (parsed.numericBudget === undefined || isValidBaselineNumericBudget(parsed.numericBudget))
  );
}

export function loadScopeBaseline(
  storage: (Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'removeItem'>>) | undefined =
    getBrowserStorage(),
): ScopeBaseline | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(BASELINE_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = safeJsonParse(raw);
    if (!isValidScopeBaseline(parsed)) {
      storage.removeItem?.(BASELINE_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    try {
      storage.removeItem?.(BASELINE_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
    return null;
  }
}

export function loadScopeBaselines(
  storage: (Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'removeItem'>>) | undefined =
    getBrowserStorage(),
): { activeVersion: number; versions: ScopeBaseline[] } {
  if (!storage) {
    return { activeVersion: 1, versions: [] };
  }
  try {
    const raw = storage.getItem(BASELINE_VERSIONS_STORAGE_KEY);
    if (raw) {
      const parsed = safeJsonParse(raw);
      if (
        isPlainRecord(parsed) &&
        typeof parsed.activeVersion === 'number' &&
        Number.isSafeInteger(parsed.activeVersion) &&
        parsed.activeVersion >= 1 &&
        Array.isArray(parsed.versions) &&
        parsed.versions.every(isValidScopeBaseline)
      ) {
        const versions = parsed.versions.slice(-MAX_BASELINE_VERSIONS);
        const hasActive = versions.some((v) => (v.version ?? 1) === parsed.activeVersion);
        const fallbackVersion = versions[versions.length - 1]?.version ?? 1;
        return {
          activeVersion: hasActive ? parsed.activeVersion : fallbackVersion,
          versions,
        };
      }
      storage.removeItem?.(BASELINE_VERSIONS_STORAGE_KEY);
    }
  } catch {
    try {
      storage.removeItem?.(BASELINE_VERSIONS_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }

  const legacy = loadScopeBaseline(storage);
  if (legacy) {
    return { activeVersion: legacy.version ?? 1, versions: [legacy] };
  }
  return { activeVersion: 1, versions: [] };
}

export function saveScopeBaselines(
  state: { activeVersion: number; versions: ScopeBaseline[] },
  storage: (Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'removeItem'>>) | undefined =
    getBrowserStorage(),
): boolean {
  if (!storage) {
    return false;
  }
  try {
    const versions = state.versions.slice(-MAX_BASELINE_VERSIONS);
    if (versions.length === 0) {
      storage.removeItem?.(BASELINE_VERSIONS_STORAGE_KEY);
      storage.removeItem?.(BASELINE_STORAGE_KEY);
      return true;
    }
    const payload = { activeVersion: state.activeVersion, versions };
    const serialized = JSON.stringify(payload);
    if (serialized.length > MAX_STORAGE_BYTES) {
      return false;
    }
    storage.setItem(BASELINE_VERSIONS_STORAGE_KEY, serialized);
    const active =
      versions.find((v) => (v.version ?? 1) === state.activeVersion) ??
      versions[versions.length - 1];
    return saveScopeBaseline(active, storage);
  } catch {
    return false;
  }
}

export function saveScopeBaseline(
  baseline: ScopeBaseline,
  storage: Pick<Storage, 'setItem'> | undefined = getBrowserStorage(),
): boolean {
  if (!storage) {
    return false;
  }
  try {
    const serialized = JSON.stringify(baseline);
    if (serialized.length > MAX_STORAGE_BYTES) {
      return false;
    }
    storage.setItem(BASELINE_STORAGE_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

export function exportBaselinesJson(versions: ScopeBaseline[]): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      versions: versions.slice(-MAX_BASELINE_VERSIONS),
    },
    null,
    2,
  );
}

const ALLOWED_EXPORT_WRAPPER_KEYS = new Set([
  'schemaVersion',
  'exportedAt',
  'versions',
]);
const ALLOWED_BASELINE_KEYS = new Set([
  'id',
  'version',
  'contentHash',
  'importedFromVersion',
  'schemaVersion',
  'supersedesBaselineId',
  'lockedWithUninformedConflicts',
  'lockedAt',
  'included',
  'excluded',
  'deferred',
  'unclear',
  'explicitDate',
  'relativeDeadline',
  'numericBudget',
  'rawNegatedClauses',
  'sourceMessages',
  'clientAcknowledged',
]);
const ALLOWED_ACK_KEYS = new Set([
  'acknowledgedAt',
  'channel',
  'confirmationQuote',
]);

function findUnexpectedKey(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): string | null {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      return key;
    }
  }
  return null;
}

export type ParseBaselineImportResult =
  | { ok: true; activeVersion: number; versions: ScopeBaseline[] }
  | { ok: false; error: string };

export function parseImportedBaselinesJson(raw: string): ParseBaselineImportResult {
  if (!raw || !raw.trim()) {
    return { ok: false, error: 'Imported file is empty.' };
  }
  if (raw.length > MAX_STORAGE_BYTES) {
    return { ok: false, error: 'Imported file exceeds 500 KB limit.' };
  }
  let parsed: unknown;
  try {
    parsed = safeJsonParse(raw);
  } catch {
    return { ok: false, error: 'Invalid JSON file.' };
  }
  if (!isPlainRecord(parsed)) {
    return { ok: false, error: 'Imported payload must be a JSON object.' };
  }
  const extraTop = findUnexpectedKey(parsed, ALLOWED_EXPORT_WRAPPER_KEYS);
  if (extraTop) {
    return { ok: false, error: `Unexpected field "${extraTop}" in baseline JSON.` };
  }
  if (parsed.schemaVersion !== 1) {
    return {
      ok: false,
      error: `Unsupported schemaVersion (${String(parsed.schemaVersion ?? 'missing')}; expected 1).`,
    };
  }
  if (!Array.isArray(parsed.versions) || parsed.versions.length === 0) {
    return { ok: false, error: 'Imported file contains no baseline versions.' };
  }
  if (parsed.versions.length > MAX_BASELINE_VERSIONS) {
    return {
      ok: false,
      error: `Too many baseline versions (max ${MAX_BASELINE_VERSIONS}).`,
    };
  }
  for (const entry of parsed.versions) {
    if (!isPlainRecord(entry)) {
      return { ok: false, error: 'Baseline version entry must be an object.' };
    }
    const extraBaselineKey = findUnexpectedKey(entry, ALLOWED_BASELINE_KEYS);
    if (extraBaselineKey) {
      return {
        ok: false,
        error: `Unexpected field "${extraBaselineKey}" in baseline entry.`,
      };
    }
    if (entry.clientAcknowledged !== undefined && isPlainRecord(entry.clientAcknowledged)) {
      const extraAckKey = findUnexpectedKey(entry.clientAcknowledged, ALLOWED_ACK_KEYS);
      if (extraAckKey) {
        return {
          ok: false,
          error: `Unexpected field "${extraAckKey}" in clientAcknowledged.`,
        };
      }
    }
    if (!isValidScopeBaseline(entry)) {
      return { ok: false, error: 'Invalid baseline entry structure or field types.' };
    }
  }
  const versions = parsed.versions as unknown as ScopeBaseline[];
  const seenVersions = new Set<number>();
  for (const v of versions) {
    const num = v.version ?? 1;
    if (seenVersions.has(num)) {
      return { ok: false, error: `Duplicate baseline version v${num} in imported file.` };
    }
    seenVersions.add(num);
  }
  return {
    ok: true,
    activeVersion: versions[versions.length - 1]?.version ?? 1,
    versions,
  };
}

/**
 * Merges imported baselines without silently overwriting existing colliding versions:
 * identical canonical snapshots are deduplicated, while differing collisions are
 * cleanly renumbered to the next available version.
 */
export function mergeImportedBaselines(
  existing: ScopeBaseline[],
  imported: ScopeBaseline[],
): { versions: ScopeBaseline[]; activeVersion: number; renumberedCount: number } {
  const merged = [...existing];
  let nextVer = merged.reduce((max, b) => Math.max(max, b.version ?? 1), 0) + 1;
  let renumberedCount = 0;

  for (const inc of imported) {
    const incVer = inc.version ?? 1;
    const sameVersion = merged.find((b) => (b.version ?? 1) === incVer);
    if (!sameVersion) {
      merged.push(inc);
      nextVer = Math.max(nextVer, incVer + 1);
      continue;
    }
    if (areBaselinesCanonicallyEqual(sameVersion, inc)) {
      continue;
    }
    const assignedVer = nextVer;
    nextVer += 1;
    renumberedCount += 1;
    merged.push({
      ...inc,
      id: `baseline-v${assignedVer}-imported`,
      version: assignedVer,
      importedFromVersion: inc.importedFromVersion ?? incVer,
    });
  }

  const trimmed = merged.slice(-MAX_BASELINE_VERSIONS);
  return {
    versions: trimmed,
    activeVersion: trimmed[trimmed.length - 1]?.version ?? 1,
    renumberedCount,
  };
}

export function clearScopeBaseline(
  storage: Pick<Storage, 'removeItem'> | undefined = getBrowserStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(BASELINE_STORAGE_KEY);
    storage.removeItem(BASELINE_VERSIONS_STORAGE_KEY);
    storage.removeItem(CREEP_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors gracefully.
  }
}
