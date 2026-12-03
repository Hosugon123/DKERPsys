/**
 * 雲端 bundle 同步（VITE_STORAGE_MODE=remote）：啟動拉取、寫入後推送、狀態廣播。
 *
 * 多裝置策略：依單號合併紀錄；去抖動推送、409 重試，並保留待同步紀錄與狀態。
 */
import {
  readSyncWriteBusinessMessage,
} from '../lib/remoteWriteResponseError';
import {
  DONGSHAN_EXPORT_STORAGE_KEYS,
  buildDongshanDataBundle,
  buildDongshanDataBundleForPush,
  importDongshanDataBundle,
  mergeDongshanBundlesLocalWinsDirty,
  parseBundleJson,
  serializeDongshanDataBundle,
  storageKeysChangedBetweenBundleTexts,
  type DongshanDataBundleV1,
  type DongshanStorageKey,
} from '../lib/appDataBundle';
import { applyConflictRecoveryAfterRemoteImport, clearConflictRecoveryBundle } from '../lib/conflictRecoveryStorage';
import { reportPerfMetric, timeAsync, timeSync } from '../lib/performanceDebug';
import { reportUserError } from '../lib/userErrorReport';
import { hasUnsavedWork } from '../lib/unsavedWorkGuard';
import { getApiBaseUrl, getApiSyncToken, getAsyncStorageDelayMs, getStorageMode } from './storageMode';
import { decodeSyncResponse, encodeSyncRequest, SYNC_ENCODING } from '../lib/syncTransport';

export const REMOTE_SYNC_STATUS_EVENT = 'dongshanRemoteSyncStatus';
/** 保留事件名稱供舊版相容；衝突改為靜默合併，不再彈出全螢幕警報 */
export const REMOTE_SYNC_VERSION_CONFLICT_EVENT = 'dongshanRemoteSyncVersionConflict';

export type RemoteSyncStatus =
  | 'idle'
  | 'ok'
  | 'offline'
  | 'auth_error'
  | 'error'
  | 'version_conflict';

export class RemoteVersionConflictError extends Error {
  readonly code = 'VERSION_CONFLICT' as const;

  constructor(message = '雲端已有更新的資料') {
    super(message);
    this.name = 'RemoteVersionConflictError';
  }
}

/** 連續寫入合併推送的等待時間（毫秒） */
const PUSH_DEBOUNCE_MS = 900;
const PUSH_RETRY_MS = 5_000;
/** 409 後自動合併重試次數 */
const MAX_CONFLICT_MERGE_RETRIES = 2;

let lastStatus: RemoteSyncStatus = 'idle';
/** 本機最後一次成功套用之雲端 bundle.updatedAt（用於 PUT 防撞） */
let lastRemoteUpdatedAt = 0;
let remoteSyncLocked = false;
let activePushes = 0;
// A successful conflict retry can upload a merge while a form still owns local UI.
// Until that merge is imported, neither a receipt nor a 304 proves local freshness.
let remoteImportDeferred = false;

let pushChain: Promise<void> = Promise.resolve();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingAfterText: string | null = null;
const pendingDirtyKeys = new Set<DongshanStorageKey>();
const PENDING_KEYS_STORAGE = 'dongshan_pending_sync_keys_v1';

function readPendingVersions(): Partial<Record<DongshanStorageKey, string>> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PENDING_KEYS_STORAGE) ?? '{}');
    return Object.fromEntries(DONGSHAN_EXPORT_STORAGE_KEYS.flatMap((key) => {
      if (Array.isArray(raw)) return raw.includes(key) ? [[key, 'legacy']] : [];
      const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : undefined;
      return typeof value === 'string' ? [[key, value]] : [];
    }));
  } catch { return {}; }
}

function readPersistedPendingKeys(): DongshanStorageKey[] {
  return Object.keys(readPendingVersions()) as DongshanStorageKey[];
}

function persistPendingKeys(keys: readonly DongshanStorageKey[]): void {
  try {
    const next = readPendingVersions();
    const revision = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    for (const key of keys) next[key] = revision;
    localStorage.setItem(PENDING_KEYS_STORAGE, JSON.stringify(next));
  } catch { /* Local records remain available even if the retry journal cannot be written. */ }
}

type StorageSnapshot = Partial<Record<DongshanStorageKey, string | null>>;

export function getRemoteSyncStatus(): RemoteSyncStatus {
  return lastStatus;
}

export function isRemoteSyncLocked(): boolean {
  return remoteSyncLocked;
}

export function assertRemoteStorageWritable(): void {
  if (getStorageMode() === 'remote' && remoteSyncLocked) {
    throw new Error('尚未成功載入雲端資料，已暫停寫入以保護訂單。請連線後按「重試同步」，不需要重新打單。');
  }
}

/** 是否有已排程但尚未推送的雲端變更（含去抖動計時中）。 */
export function hasPendingRemotePush(): boolean {
  return activePushes > 0 || pendingAfterText != null || debounceTimer != null || readPersistedPendingKeys().length > 0;
}

export function isRemoteBundleStale(bundle: DongshanDataBundleV1): boolean {
  return (bundle.updatedAt ?? 0) < lastRemoteUpdatedAt;
}

export function acknowledgeAppliedRemoteBundle(bundle: DongshanDataBundleV1): void {
  noteRemoteBundleUpdatedAt(bundle);
  remoteImportDeferred = false;
}

function noteRemoteBundleUpdatedAt(bundle: DongshanDataBundleV1 | null | undefined): void {
  const ts = bundle?.updatedAt;
  if (typeof ts === 'number' && Number.isFinite(ts) && ts >= 0) {
    lastRemoteUpdatedAt = Math.max(lastRemoteUpdatedAt, ts);
  }
}

function dispatchStatus(s: RemoteSyncStatus): void {
  lastStatus = s;
  window.dispatchEvent(new CustomEvent(REMOTE_SYNC_STATUS_EVENT, { detail: s }));
}

function isVersionConflictError(e: unknown): boolean {
  return e instanceof RemoteVersionConflictError;
}

function buildApiUrl(path: string): string {
  const base = getApiBaseUrl();
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${base}${p}`;
}

function isNetworkishError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const m = e.message.toLowerCase();
  return (
    m.includes('failed to fetch') ||
    m.includes('networkerror') ||
    m.includes('load failed') ||
    m.includes('network request failed')
  );
}

function statusFromResponse(res: Response): RemoteSyncStatus {
  if (res.status === 401 || res.status === 403) return 'auth_error';
  return 'error';
}

function prepareBundleForPush(bundleText?: string): DongshanDataBundleV1 {
  if (bundleText) {
    const bundle = parseBundleJson(bundleText) as DongshanDataBundleV1;
    bundle.updatedAt = Date.now();
    return bundle;
  }
  return buildDongshanDataBundleForPush();
}

function selectBundleKeysForPush(
  bundle: DongshanDataBundleV1,
  dirtyKeys?: readonly DongshanStorageKey[],
): { bundle: DongshanDataBundleV1; partialKeys?: DongshanStorageKey[] } {
  const keys = [...new Set(dirtyKeys ?? [])];
  if (keys.length === 0 || keys.length >= DONGSHAN_EXPORT_STORAGE_KEYS.length) {
    return { bundle };
  }
  const patchKeys: DongshanDataBundleV1['keys'] = {};
  for (const k of keys) patchKeys[k] = bundle.keys?.[k] ?? null;
  return {
    bundle: { ...bundle, keys: patchKeys },
    partialKeys: keys,
  };
}

export function isRemoteBundleEffectivelyEmpty(bundle: DongshanDataBundleV1 | null | undefined): boolean {
  if (bundle == null) return true;
  const keys = bundle.keys;
  if (keys == null || typeof keys !== 'object' || Array.isArray(keys)) return true;
  const entries = Object.entries(keys);
  if (entries.length === 0) return true;
  for (const [, v] of entries) {
    if (v != null && String(v).length > 0) return false;
  }
  return true;
}

export function localExportStorageHasData(): boolean {
  for (const k of DONGSHAN_EXPORT_STORAGE_KEYS) {
    try {
      const v = localStorage.getItem(k);
      if (v != null && v !== '') return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}

function captureExportStorageSnapshot(): StorageSnapshot {
  const snapshot: StorageSnapshot = {};
  for (const k of DONGSHAN_EXPORT_STORAGE_KEYS) {
    try {
      snapshot[k] = localStorage.getItem(k);
    } catch {
      snapshot[k] = null;
    }
  }
  return snapshot;
}

function storageKeysChangedBetweenSnapshots(
  before: StorageSnapshot,
  after: StorageSnapshot,
): DongshanStorageKey[] {
  const changed: DongshanStorageKey[] = [];
  for (const k of DONGSHAN_EXPORT_STORAGE_KEYS) {
    if ((before[k] ?? null) !== (after[k] ?? null)) changed.push(k);
  }
  return changed;
}

async function storageTick(): Promise<void> {
  const ms = getAsyncStorageDelayMs();
  if (ms > 0) await new Promise((r) => setTimeout(r, ms));
}

export function fetchRemoteBundle(): Promise<DongshanDataBundleV1>;
export function fetchRemoteBundle(onlyIfChanged: true): Promise<DongshanDataBundleV1 | null>;
export async function fetchRemoteBundle(onlyIfChanged = false): Promise<DongshanDataBundleV1 | null> {
  const token = getApiSyncToken();
  if (!token) {
    throw new Error('遠端同步缺少 VITE_API_SYNC_TOKEN。');
  }
  const res = await timeAsync('remote.fetch-bundle.request', () =>
    fetch(buildApiUrl('/sync-bundle'), {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(onlyIfChanged && !remoteImportDeferred && lastRemoteUpdatedAt > 0
          ? { 'If-None-Match': `"dongshan-${lastRemoteUpdatedAt}"` } : {}),
        ...(typeof DecompressionStream !== 'undefined'
          ? { 'X-Dongshan-Sync-Encoding': SYNC_ENCODING } : {}),
      },
    }),
  );
  if (res.status === 304 && onlyIfChanged && !remoteImportDeferred && lastRemoteUpdatedAt > 0) return null;
  if (!res.ok) {
    throw Object.assign(new Error(`GET ${res.status}`), { syncStatus: statusFromResponse(res) });
  }
  const body = await timeAsync('remote.fetch-bundle.json', () =>
    res.json().then(decodeSyncResponse) as Promise<{ ok?: boolean; bundle?: DongshanDataBundleV1 }>,
  );
  if (!body?.ok || !body.bundle || !body.bundle.keys || typeof body.bundle.keys !== 'object' || Array.isArray(body.bundle.keys)) {
    throw new Error('遠端同步回應格式錯誤。');
  }
  reportPerfMetric({
    name: 'remote.fetch-bundle.size',
    details: {
      keyCount: Object.keys(body.bundle.keys ?? {}).length,
      approxChars: JSON.stringify(body.bundle).length,
      serverTiming: res.headers.get('server-timing'),
    },
  });
  return body.bundle;
}

export async function pushRemoteBundle(
  bundleText?: string,
  dirtyKeys?: readonly DongshanStorageKey[],
): Promise<void> {
  const token = getApiSyncToken();
  if (!token) {
    throw new Error('遠端同步缺少 VITE_API_SYNC_TOKEN。');
  }

  const fullBundle = timeSync('remote.push.prepare-bundle', () => prepareBundleForPush(bundleText));
  const { bundle, partialKeys } = timeSync('remote.push.select-keys', () =>
    selectBundleKeysForPush(fullBundle, dirtyKeys),
  );
  const bodyText = timeSync('remote.push.stringify-body', () =>
    JSON.stringify({
      bundle,
      syncedFromUpdatedAt: lastRemoteUpdatedAt,
      partialKeys,
    }),
  );
  const wireText = await timeAsync('remote.push.encode', () => encodeSyncRequest(bodyText));
  reportPerfMetric({
    name: 'remote.push.size',
    details: {
      approxChars: bodyText.length,
      wireBytes: new TextEncoder().encode(wireText).byteLength,
      keyCount: Object.keys(bundle.keys ?? {}).length,
      partial: Array.isArray(partialKeys),
    },
  });
  const res = await timeAsync('remote.push.request', () =>
    fetch(buildApiUrl('/sync-bundle'), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: wireText,
    }),
  );

  if (res.status === 409) {
    throw new RemoteVersionConflictError();
  }

  if (!res.ok) {
    const requestId = res.headers.get('x-dongshan-sync-id');
    const detail = await readSyncWriteBusinessMessage(res);
    throw Object.assign(new Error(`PUT ${res.status}${requestId ? `（同步編號 ${requestId}）` : ''}${detail ? `：${detail}` : ''}`), { syncStatus: statusFromResponse(res) });
  }

  const receipt = await res.json().catch(() => null) as { ok?: boolean; updatedAt?: number } | null;
  if (receipt?.ok !== true || (receipt.updatedAt !== undefined &&
      (typeof receipt.updatedAt !== 'number' || !Number.isFinite(receipt.updatedAt) || receipt.updatedAt < 0))) {
    throw Object.assign(new Error('雲端未回傳有效的儲存確認，資料保留在此裝置並等待重試；請勿重新打單。'), { syncStatus: 'error' });
  }
  noteRemoteBundleUpdatedAt({ ...fullBundle, updatedAt: receipt?.updatedAt ?? fullBundle.updatedAt });
}

async function mergeCloudWithLocalDirty(
  dirtyKeys: readonly DongshanStorageKey[],
): Promise<string> {
  const cloud = await fetchRemoteBundle();
  if (isRemoteBundleStale(cloud)) throw new RemoteVersionConflictError();
  const local = timeSync('remote.merge.parse-local-bundle', () =>
    buildDongshanDataBundle(),
  );
  const allDirty = [...new Set([...dirtyKeys, ...pendingDirtyKeys, ...readPersistedPendingKeys()])];
  const merged = timeSync('remote.merge.local-wins-dirty', () =>
    mergeDongshanBundlesLocalWinsDirty(local, cloud, allDirty),
  );
  if (hasUnsavedWork()) {
    remoteImportDeferred = true;
    noteRemoteBundleUpdatedAt(cloud);
    return JSON.stringify(merged);
  }
  const result = timeSync('remote.merge.import-bundle', () => importDongshanDataBundle(merged));
  if (result.ok === false) {
    throw new Error(result.error);
  }
  noteRemoteBundleUpdatedAt(cloud);
  remoteImportDeferred = false;
  return JSON.stringify(merged);
}

async function pushBundleTextWithAutoMerge(
  bundleText: string,
  dirtyKeys: readonly DongshanStorageKey[],
): Promise<void> {
  activePushes++;
  try {
    await pushBundleTextWithAutoMergeImpl(bundleText, dirtyKeys);
  } finally {
    activePushes--;
    dispatchStatus(lastStatus);
  }
}

async function pushBundleTextWithAutoMergeImpl(
  bundleText: string,
  dirtyKeys: readonly DongshanStorageKey[],
): Promise<void> {
  const dirty = dirtyKeys.length > 0 ? dirtyKeys : [...DONGSHAN_EXPORT_STORAGE_KEYS];
  persistPendingKeys(dirty);
  const savingVersions = readPendingVersions();
  dispatchStatus('idle');
  let text = bundleText;
  if (remoteImportDeferred) text = await mergeCloudWithLocalDirty(dirty);

  for (let attempt = 0; attempt <= MAX_CONFLICT_MERGE_RETRIES; attempt++) {
    try {
      await pushRemoteBundle(text, dirty);
      try {
        const current = readPendingVersions();
        const remaining = Object.fromEntries(Object.entries(current).filter(([key, version]) =>
          !dirty.includes(key as DongshanStorageKey) || pendingDirtyKeys.has(key as DongshanStorageKey) || version !== savingVersions[key],
        ));
        if (Object.keys(remaining).length > 0) localStorage.setItem(PENDING_KEYS_STORAGE, JSON.stringify(remaining));
        else localStorage.removeItem(PENDING_KEYS_STORAGE);
      } catch { /* Retry journal is best effort. */ }
      dispatchStatus('ok');
      return;
    } catch (e) {
      if (!isVersionConflictError(e)) {
        throw e;
      }
      if (attempt >= MAX_CONFLICT_MERGE_RETRIES) {
        throw e;
      }
      text = await mergeCloudWithLocalDirty(dirty);
    }
  }
}

export async function pushRemoteBundleWithAutoMerge(
  bundleText: string,
  dirtyKeys: readonly DongshanStorageKey[],
): Promise<void> {
  try {
    await pushBundleTextWithAutoMerge(bundleText, dirtyKeys);
  } catch (error) {
    requeueFailedPush(bundleText, dirtyKeys, error);
    applySyncFailureFromUnknown(error);
    throw error;
  }
}

function scheduleDebouncedPush(beforeText: string, afterText: string): void {
  for (const k of storageKeysChangedBetweenBundleTexts(beforeText, afterText)) {
    pendingDirtyKeys.add(k);
  }
  scheduleDebouncedPushWithDirty(afterText);
}

function scheduleDebouncedPushWithDirty(
  afterText: string,
  dirtyKeys?: readonly DongshanStorageKey[],
): void {
  for (const k of dirtyKeys ?? []) pendingDirtyKeys.add(k);
  persistPendingKeys([...pendingDirtyKeys]);
  pendingAfterText = afterText;
  dispatchStatus('idle');

  if (debounceTimer != null) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    enqueuePendingPushNow();
  }, PUSH_DEBOUNCE_MS);
}

function enqueuePendingPushNow(): void {
  if (debounceTimer != null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const text = pendingAfterText;
  const dirty = [...pendingDirtyKeys];
  pendingDirtyKeys.clear();
  pendingAfterText = null;
  if (!text) return;
  pushChain = pushChain.then(() => flushDebouncedPush(text, dirty));
}

async function flushDebouncedPush(bundleText: string, dirtyKeys: DongshanStorageKey[]): Promise<void> {
  try {
    // Queued snapshots can predate a conflict merge or a newer local order.
    await pushBundleTextWithAutoMerge(serializeDongshanDataBundle(), dirtyKeys);
  } catch (e) {
    requeueFailedPush(bundleText, dirtyKeys, e);
    applySyncFailureFromUnknown(e);
  }
}

function syncStatusFromUnknown(e: unknown): RemoteSyncStatus | null {
  if (e && typeof e === 'object' && 'syncStatus' in e) {
    const s = (e as { syncStatus?: RemoteSyncStatus }).syncStatus;
    if (s === 'auth_error' || s === 'error') return s;
  }
  if (isNetworkishError(e)) return 'offline';
  return null;
}

function requeueFailedPush(
  bundleText: string,
  dirtyKeys: readonly DongshanStorageKey[],
  e: unknown,
): void {
  // Keep only a small retry journal: the actual records already live in local storage.
  persistPendingKeys(dirtyKeys);
  if (syncStatusFromUnknown(e) === 'auth_error') return;
  if (pendingAfterText == null) pendingAfterText = bundleText;
  for (const k of dirtyKeys) pendingDirtyKeys.add(k);
  if (debounceTimer == null) {
    debounceTimer = setTimeout(() => {
      enqueuePendingPushNow();
    }, PUSH_RETRY_MS);
  }
}

function applySyncFailureFromUnknown(e: unknown): void {
  if (isVersionConflictError(e)) {
    dispatchStatus('version_conflict');
    return;
  }
  const s = syncStatusFromUnknown(e);
  if (s) {
    dispatchStatus(s);
    return;
  }
  dispatchStatus('error');
}

function reportRemoteImportFailure(error: string, action: string): void {
  const quotaLike = error.includes('儲存空間') || error.toLowerCase().includes('quota');
  reportUserError({
    title: '雲端資料載入失敗',
    message: quotaLike
      ? '手機已取得雲端資料，但此裝置的瀏覽器儲存空間不足，無法載入完整營運資料。請先停止新增或修改資料，勿清除網站資料；由管理員備份並確認待同步資料後，再處理裝置空間。'
      : `雲端資料無法載入到此裝置。請先不要新增或修改資料，並將此錯誤截圖回報管理員：${error}`,
    severity: 'error',
    source: 'remoteSyncHub',
    action,
    technicalDetail: error,
  });
}

/** 舊呼叫端相容入口；前景恢復不再因節流而漏掉其他裝置的變更。 */
export async function refreshRemoteBundleVersionIfStale(): Promise<void> {
  await refreshRemoteBundleNow('背景同步雲端資料');
}

/**
 * 需要即時跨裝置一致性的頁面可呼叫此函式強制拉取雲端。
 * 若本機有未儲存表單或尚未推送的寫入，會略過以避免覆寫使用者正在編輯的資料。
 */
let remoteRefreshInFlight = false;
export async function refreshRemoteBundleNow(action = '讀取最新雲端資料'): Promise<boolean> {
  if (getStorageMode() !== 'remote') return false;
  if (hasUnsavedWork() || hasPendingRemotePush() || remoteSyncLocked || remoteRefreshInFlight) return false;

  remoteRefreshInFlight = true;
  try {
    const cloud = await fetchRemoteBundle(true);
    if (hasUnsavedWork() || hasPendingRemotePush()) return false;
    if (cloud === null) {
      dispatchStatus('ok');
      return true;
    }
    if (isRemoteBundleStale(cloud)) return false;
    if (isRemoteBundleEffectivelyEmpty(cloud)) {
      dispatchStatus('ok');
      return true;
    }
    const local = timeSync('remote.force-refresh.build-local-bundle', () => buildDongshanDataBundle());
    const merged = timeSync('remote.force-refresh.merge-bundle', () =>
      mergeDongshanBundlesLocalWinsDirty(local, cloud, []),
    );
    const result = timeSync('remote.force-refresh.import-bundle', () => importDongshanDataBundle(merged));
    if (result.ok === false) {
      reportRemoteImportFailure(result.error, action);
      throw new Error(result.error);
    }
    noteRemoteBundleUpdatedAt(cloud);
    remoteImportDeferred = false;
    dispatchStatus('ok');
    return true;
  } catch (e) {
    applySyncFailureFromUnknown(e);
    return false;
  } finally {
    remoteRefreshInFlight = false;
  }
}

let remoteInitInFlight: Promise<void> | null = null;

export function initRemoteSyncOnAppLoad(): Promise<void> {
  if (remoteInitInFlight) return remoteInitInFlight;
  if (getStorageMode() !== 'remote') {
    dispatchStatus('idle');
    return Promise.resolve();
  }

  // Publish the shared flight before dispatching events or starting recovery.
  remoteSyncLocked = true;
  remoteInitInFlight = Promise.resolve().then(initRemoteSync).finally(() => {
    remoteInitInFlight = null;
  });
  return remoteInitInFlight;
}

async function initRemoteSync(): Promise<void> {
  dispatchStatus('idle');
  let loaded = false;

  try {
    const bundle = await fetchRemoteBundle();
    if (isRemoteBundleStale(bundle)) throw new RemoteVersionConflictError();
    const retryKeys = readPersistedPendingKeys();

    if (!isRemoteBundleEffectivelyEmpty(bundle)) {
      const local = timeSync('remote.init.build-local-bundle', () => buildDongshanDataBundle());
      const merged = timeSync('remote.init.merge-bundle', () =>
        mergeDongshanBundlesLocalWinsDirty(local, bundle, retryKeys),
      );
      const result = timeSync('remote.init.import-bundle', () => importDongshanDataBundle(merged));
      if (result.ok === false) {
        reportRemoteImportFailure(result.error, '啟動載入雲端資料');
        dispatchStatus('error');
        return;
      }
      noteRemoteBundleUpdatedAt(bundle);
      remoteImportDeferred = false;
      loaded = true;
      remoteSyncLocked = false;
      if (retryKeys.length > 0) {
        await pushRemoteBundleWithAutoMerge(serializeDongshanDataBundle(), retryKeys);
      }
    } else if (localExportStorageHasData()) {
      loaded = true;
      remoteSyncLocked = false;
      await pushRemoteBundleWithAutoMerge(
        serializeDongshanDataBundle(),
        [...DONGSHAN_EXPORT_STORAGE_KEYS],
      );
    }

    loaded = true;
    remoteSyncLocked = false;
    if (applyConflictRecoveryAfterRemoteImport()) {
      await pushRemoteBundleWithAutoMerge(
        serializeDongshanDataBundle(),
        [...DONGSHAN_EXPORT_STORAGE_KEYS],
      );
      clearConflictRecoveryBundle();
    }

    dispatchStatus('ok');
  } catch (e) {
    remoteSyncLocked = !loaded;
    applySyncFailureFromUnknown(e);
  }
}

export function pushRemoteIfLocalBundleChangedSince(snapshot: string): void {
  if (getStorageMode() !== 'remote') return;
  const now = timeSync('remote.change-check.serialize-bundle', () => serializeDongshanDataBundle());
  if (now === snapshot) return;
  scheduleDebouncedPush(snapshot, now);
}

/** Direct local settings writes must journal only the keys actually edited. */
export function queueRemoteStorageKeysForPush(keys: readonly DongshanStorageKey[]): void {
  if (getStorageMode() !== 'remote' || keys.length === 0) return;
  assertRemoteStorageWritable();
  scheduleDebouncedPushWithDirty(serializeDongshanDataBundle(), keys);
}

export async function syncRemoteAfterDirectLocalMutation(): Promise<void> {
  if (getStorageMode() !== 'remote') return;
  assertRemoteStorageWritable();
  await pushRemoteBundleWithAutoMerge(
    serializeDongshanDataBundle(),
    [...DONGSHAN_EXPORT_STORAGE_KEYS],
  );
}

/** 等待目前排程中的雲端推送（含去抖動與推送前合併）完成。 */
export async function awaitRemotePushIdle(): Promise<void> {
  enqueuePendingPushNow();
  await pushChain;
}

export async function retryPendingRemotePush(): Promise<void> {
  if (getStorageMode() !== 'remote') return;
  if (remoteInitInFlight) {
    await remoteInitInFlight;
    return;
  }
  if (activePushes > 0) return;
  if (remoteSyncLocked) {
    await initRemoteSyncOnAppLoad();
    return;
  }
  const keys = readPersistedPendingKeys();
  if (pendingAfterText == null && keys.length > 0) {
    scheduleDebouncedPushWithDirty(serializeDongshanDataBundle(), keys);
  }
  await awaitRemotePushIdle();
  if (!hasPendingRemotePush()) await refreshRemoteBundleNow();
}

export async function withRemoteStorageRead<T>(fn: () => T | Promise<T>): Promise<T> {
  await storageTick();
  return await Promise.resolve(fn());
}

export async function withRemoteStorageWrite<T>(fn: () => T | Promise<T>): Promise<T> {
  await storageTick();
  assertRemoteStorageWritable();
  if (getStorageMode() !== 'remote') {
    return await Promise.resolve(fn());
  }

  const before = timeSync('remote.write.serialize-before', () => serializeDongshanDataBundle());
  const out = await Promise.resolve(fn());
  const after = timeSync('remote.write.serialize-after', () => serializeDongshanDataBundle());

  if (after !== before) {
    scheduleDebouncedPush(before, after);
    await awaitRemotePushIdle();
  }

  return out;
}

/** 寫入本機並排程雲端推送，但不等待推送完成（盤點自動儲存等高頻寫入用）。 */
export async function withRemoteStorageWriteDeferPush<T>(fn: () => T | Promise<T>): Promise<T> {
  await storageTick();
  assertRemoteStorageWritable();
  if (getStorageMode() !== 'remote') {
    return await Promise.resolve(fn());
  }

  const before = timeSync('remote.write-defer.capture-before', () => captureExportStorageSnapshot());
  const out = await Promise.resolve(fn());
  const after = timeSync('remote.write-defer.capture-after', () => captureExportStorageSnapshot());
  const dirty = timeSync('remote.write-defer.diff-keys', () =>
    storageKeysChangedBetweenSnapshots(before, after),
  );

  if (dirty.length > 0) {
    const afterText = timeSync('remote.write-defer.serialize-after', () => serializeDongshanDataBundle());
    scheduleDebouncedPushWithDirty(afterText, dirty);
  }

  return out;
}
