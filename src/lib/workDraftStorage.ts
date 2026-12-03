/**
 * 進行中表單草稿（sessionStorage）：整頁重新整理或衝突重整後還原尚未送出的輸入。
 */
import { getDataScopeContext } from './dataScope';
import { reportUserError } from './userErrorReport';

const PREFIX = 'dongshan_work_draft_v1:';
const reportedFailures = new Set<string>();

export function getWorkDraftOwnerKey(): string {
  const { userId, role, scopeId } = getDataScopeContext();
  return userId ? JSON.stringify([userId, role, scopeId]) : 'anonymous';
}

/** 各畫面草稿鍵（集中管理，避免拼字錯誤） */
export const WORK_DRAFT_IDS = {
  procurement: 'procurement',
  stallInventory: 'stall-inventory',
  salesRecordStallEdit: 'sales-record-stall-edit',
  ordersLineEdit: 'orders-line-edit',
  accounting: 'accounting',
  itemCatalogDeferred: 'item-catalog-deferred',
  dashboardRevenueBaseline: 'dashboard-revenue-baseline',
} as const;

function draftKey(id: string, owner: string): string {
  return owner === 'anonymous' ? `${PREFIX}${id}` : `${PREFIX}${encodeURIComponent(owner)}:${id}`;
}

export function saveWorkDraft<T>(id: string, payload: T, owner = getWorkDraftOwnerKey()): boolean {
  const key = draftKey(id, owner);
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({ savedAt: Date.now(), owner, payload }),
    );
    reportedFailures.delete(key);
    return true;
  } catch (error) {
    if (!reportedFailures.has(key)) {
      reportedFailures.add(key);
      reportUserError({ title: '草稿備份未完成', severity: 'error', source: 'workDraftStorage',
        message: '此裝置無法備份目前輸入內容，重新整理或離開頁面可能遺失尚未送出的資料。請先保留目前頁面，完成正式儲存並確認結果；不要清除網站資料。',
        technicalDetail: error instanceof Error ? error.name : 'Browser draft storage unavailable' });
    }
    return false;
  }
}

export function loadWorkDraft<T>(id: string, maxAgeMs = 7 * 24 * 60 * 60 * 1000, owner = getWorkDraftOwnerKey()): T | null {
  try {
    const raw = sessionStorage.getItem(draftKey(id, owner));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; owner?: string; payload?: T };
    if (parsed.owner !== owner && !(owner === 'anonymous' && parsed.owner === undefined)) return null;
    if (typeof parsed.savedAt !== 'number' || Date.now() - parsed.savedAt > maxAgeMs) {
      sessionStorage.removeItem(draftKey(id, owner));
      return null;
    }
    return parsed.payload ?? null;
  } catch {
    return null;
  }
}

export function clearWorkDraft(id: string, owner = getWorkDraftOwnerKey()): void {
  try {
    sessionStorage.removeItem(draftKey(id, owner));
  } catch {
    /* ignore */
  }
}

/** A previous component may have flushed a newer draft before this effect ran. */
export function clearWorkDraftIfMatches<T>(id: string, payload: T, owner = getWorkDraftOwnerKey()): void {
  try {
    const current = loadWorkDraft<T>(id, undefined, owner);
    if (current !== null && JSON.stringify(current) === JSON.stringify(payload)) clearWorkDraft(id, owner);
  } catch { /* Keep the recovery copy whenever identity cannot be established. */ }
}
