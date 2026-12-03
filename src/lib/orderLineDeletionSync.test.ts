import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeOrderLikeRecord, mergeStorageKeyRecords } from './bundleRecordMerge';
import {
  loadFranchiseManagementOrders,
  loadOrderHistory,
  readMergedOrderByIdFromStores,
  updateEditableOrderLinesById,
  type OrderHistoryEntry,
  type OrderHistoryLine,
} from './orderHistoryStorage';

vi.mock('./dataScope', () => ({
  getDataScopeContext: () => ({ role: 'admin', userId: 'admin', scopeId: 'scope:hq', isAdmin: true }),
  HQ_SCOPE_ID: 'scope:hq',
}));
vi.mock('./sessionActorDisplayName', () => ({
  getSessionActorDisplayName: () => 'fixture', resolveUserDisplayNameById: () => 'fixture',
}));

const T0 = '2026-12-01T00:00:00.000Z';
const T1 = '2026-12-02T00:00:00.000Z';
const T2 = '2026-12-02T01:00:00.000Z';
const KEYS = ['dongshan_order_history_v1', 'dongshan_franchise_mgmt_orders_v1'] as const;
const line = (productId: string, qty = 10, updatedAt = T0): OrderHistoryLine => ({
  productId, name: productId, qty, unitPrice: 5, unit: 'piece', updatedAt,
});
function row(lines = [line('a'), line('b')]): OrderHistoryEntry {
  return { id: 'order', createdAt: T0, updatedAt: T0, source: 'procurement',
    status: '待出貨', actorRole: 'admin', storeLabel: 'fixture', scopeId: 'scope:hq',
    lines, itemCount: 20, totalAmount: 100, payableAmount: 100 };
}
function bothWays(a: OrderHistoryEntry, b: OrderHistoryEntry) {
  return [mergeOrderLikeRecord(a, b), mergeOrderLikeRecord(b, a)];
}
function saved(): OrderHistoryEntry[] {
  return KEYS.map((key) => JSON.parse(localStorage.getItem(key)!)[0]);
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T1));
  for (const key of KEYS) localStorage.setItem(key, JSON.stringify([row()]));
});
afterEach(() => { vi.useRealTimers(); });

describe('per-product order line deletions', () => {
  it('stamps qty-zero removal in both stores and prevents symmetric stale-copy resurrection', () => {
    const stale = row();
    expect(updateEditableOrderLinesById('order', [line('a', 0), line('b')])).toEqual({ ok: true });
    for (const current of saved()) {
      expect(current.lineDeletedAt).toEqual({ a: T1 });
      for (const merged of bothWays(stale, current)) {
        expect(merged.lines.map((l) => l.productId)).toEqual(['b']);
        expect(merged.totalAmount).toBe(50);
        expect(merged.lineDeletedAt).toEqual({ a: T1 });
      }
    }
  });

  it.each([false, true])('keeps an all-zero/empty save deleted through both bundle stores (empty=%s)', (empty) => {
    expect(updateEditableOrderLinesById('order', empty ? [] : [line('a', 0), line('b', 0)])).toEqual({ ok: true });
    for (const current of saved()) {
      expect(current.lineDeletedAt).toEqual({ a: T1, b: T1 });
      expect(current.payableAmount).toBe(0);
      for (const key of KEYS) {
        for (const [a, b] of [[row(), current], [current, row()]]) {
          const [merged] = JSON.parse(mergeStorageKeyRecords(key, JSON.stringify([a]), JSON.stringify([b]))!);
          expect(merged.lines).toEqual([]);
          expect(merged.itemCount).toBe(0);
          expect(merged.totalAmount).toBe(0);
        }
      }
    }
  });

  it('retains tombstones through reads/conversion and allows a later re-add, even in the same millisecond', () => {
    updateEditableOrderLinesById('order', [line('b')]);
    const deleted = saved()[0];
    expect(loadOrderHistory()[0].lineDeletedAt).toEqual({ a: T1 });
    expect(loadFranchiseManagementOrders()[0].lineDeletedAt).toEqual({ a: T1 });
    expect(readMergedOrderByIdFromStores('order')?.lineDeletedAt).toEqual({ a: T1 });
    updateEditableOrderLinesById('order', [line('a', 3), line('b')]);
    for (const current of saved()) {
      expect(Date.parse(current.lines[0].updatedAt!)).toBeGreaterThan(Date.parse(T1));
      for (const merged of bothWays(deleted, current)) {
        expect(merged.lines.find((l) => l.productId === 'a')?.qty).toBe(3);
        expect(merged.lineDeletedAt).toEqual({ a: T1 });
      }
    }
  });

  it('preserves unrelated independent edits and new products while applying deletion', () => {
    updateEditableOrderLinesById('order', [line('b')]);
    const independent = { ...row(), updatedAt: T2, lines: [line('a'), line('b', 7, T2), line('c', 4, T0)] };
    for (const merged of bothWays(saved()[0], independent)) {
      expect(merged.lines.map((l) => [l.productId, l.qty]).sort()).toEqual([['b', 7], ['c', 4]]);
      expect(merged.totalAmount).toBe(55);
    }
  });

  it('preserves deletion metadata through management-only conversion and defensive cached reads', () => {
    updateEditableOrderLinesById('order', [line('b')]);
    const history = loadOrderHistory()[0];
    history.lineDeletedAt!.a = T2;
    expect(loadOrderHistory()[0].lineDeletedAt).toEqual({ a: T1 });
    const management = loadFranchiseManagementOrders()[0];
    management.lineDeletedAt!.a = T2;
    expect(loadFranchiseManagementOrders()[0].lineDeletedAt).toEqual({ a: T1 });
    localStorage.removeItem(KEYS[0]);
    expect(readMergedOrderByIdFromStores('order')?.lineDeletedAt).toEqual({ a: T1 });
  });

  it('deletion wins timestamp ties and a newer deletion defeats an earlier re-add', () => {
    const deleted = { ...row([]), updatedAt: T2, lineDeletedAt: { a: T2, b: T1 } };
    for (const at of [T1, T2]) {
      for (const merged of bothWays(deleted, { ...row([line('a', 3, at)]), updatedAt: at })) {
        expect(merged.lines).toEqual([]);
        expect(merged.lineDeletedAt).toEqual({ a: T2, b: T1 });
      }
    }
  });

  it('does not use a newer status timestamp to revive an untimestamped legacy product', () => {
    const legacyLine = { ...line('a'), updatedAt: undefined };
    const deleted = { ...row([]), updatedAt: T1, lineDeletedAt: { a: T1 } };
    for (const merged of bothWays(deleted, { ...row([legacyLine]), updatedAt: T2 })) {
      expect(merged.lines).toEqual([]);
    }
  });

  it('accepts explicit legacy zero rows but does not infer deletion from a missing timestamped product', () => {
    for (const merged of bothWays(row(), { ...row([line('a', 0, T1), line('b')]), updatedAt: T1 })) {
      expect(merged.lines.map((l) => l.productId)).toEqual(['b']);
      expect(merged.lineDeletedAt).toEqual({ a: T1 });
    }
    for (const merged of bothWays(row(), { ...row([line('b')]), updatedAt: T1 })) {
      expect(merged.lines.map((l) => l.productId).sort()).toEqual(['a', 'b']);
    }
  });

  it('keeps the existing whole-order fallback for fully untimestamped legacy lines', () => {
    const old = row(row().lines.map((l) => ({ ...l, updatedAt: undefined })));
    const newer = { ...row([]), updatedAt: T1 };
    for (const merged of bothWays(old, newer)) expect(merged.lines).toEqual([]);
  });
});
