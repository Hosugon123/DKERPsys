import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeOrderLikeRecord } from './bundleRecordMerge';
import {
  adminPatchOrderLineUnitPricesById,
  getOrderStorageRevisionMs,
  setOrderStallCountStamp,
  updateEditableOrderLinesById,
  updateOrderDateYmdByOrderId,
  updateOrderStatusInEitherStore,
  updatePendingOrderLinesById,
  updateProcurementDeductionBasisOrderLinesInEitherStore,
  removeProcurementDeductionBasisOrderIdInEitherStore,
  updateStallCountSnapshotByOrderId,
  type OrderHistoryEntry,
} from './orderHistoryStorage';
import type { SalesRecordDaySnapshot } from './salesRecordStorage';

vi.mock('./dataScope', () => ({
  getDataScopeContext: () => ({ role: 'admin', userId: 'admin', scopeId: 'scope:hq', isAdmin: true }),
  HQ_SCOPE_ID: 'scope:hq',
}));
vi.mock('./sessionActorDisplayName', () => ({
  getSessionActorDisplayName: () => 'fixture', resolveUserDisplayNameById: () => 'fixture',
}));
vi.mock('./supplyCatalog', () => ({
  getAllSupplyItems: () => [], getSupplyItem: () => undefined,
  isConsumableItem: () => false, isFranchiseeSelfSuppliedItem: () => false,
}));

const T0 = '2026-12-01T00:00:00.000Z';
const FUTURE = '2026-12-05T00:00:00.000Z';
const KEYS = ['dongshan_order_history_v1', 'dongshan_franchise_mgmt_orders_v1'] as const;
const snapshot = (): SalesRecordDaySnapshot => ({
  updatedAt: T0, actualRevenue: '50', fieldUpdatedAt: { actualRevenue: T0 },
  lines: { a: { out: '10', remain: '2', updatedAt: T0 }, b: { out: '5', remain: '1', updatedAt: T0 } },
});
function order(): OrderHistoryEntry {
  return {
    id: 'order', createdAt: T0, updatedAt: T0, orderDateYmd: '2026-11-30',
    source: 'procurement', status: '待出貨', statusUpdatedAt: T0,
    actorRole: 'admin', storeLabel: 'fixture', scopeId: 'scope:hq',
    lines: ['a', 'b'].map((productId) => ({ productId, name: productId, qty: 10, unitPrice: 5, unit: 'piece', updatedAt: T0 })),
    itemCount: 20, totalAmount: 100, payableAmount: 100,
  };
}
function seed(row = order(), keys: readonly string[] = KEYS) {
  for (const key of keys) localStorage.setItem(key, JSON.stringify([row]));
}
function saved(key: string = KEYS[0]): OrderHistoryEntry {
  return JSON.parse(localStorage.getItem(key)!)[0];
}
function assertMirrored() {
  expect(saved(KEYS[0])).toEqual(saved(KEYS[1]));
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe.each(['same millisecond', 'clock rollback'] as const)('%s', (clock) => {
  function nextTime() {
    if (clock === 'clock rollback') vi.setSystemTime(new Date('2026-11-01T00:00:00.000Z'));
  }

  it.each(['pending', 'editable', 'price'] as const)('advances sequential %s edits and survives stale merges', (mode) => {
    seed();
    const mutate = mode === 'pending' ? updatePendingOrderLinesById
      : mode === 'editable' ? updateEditableOrderLinesById : adminPatchOrderLineUnitPricesById;
    for (const value of [11, 12]) {
      const stale = saved();
      const revision = getOrderStorageRevisionMs('order');
      nextTime();
      const lines = stale.lines.map((line, i) => i ? line : { ...line, [mode === 'price' ? 'unitPrice' : 'qty']: value });
      expect(mutate('order', lines)).toEqual({ ok: true });
      const current = saved();
      expect(getOrderStorageRevisionMs('order')).toBeGreaterThan(revision);
      expect(current.lines[0].updatedAt).toBe(current.updatedAt);
      expect(current.lines[1].updatedAt).toBe(T0);
      expect(current.createdAt).toBe(T0);
      expect(current.orderDateYmd).toBe('2026-11-30');
      assertMirrored();
      for (const [a, b] of [[stale, current], [current, stale]]) {
        expect(mergeOrderLikeRecord(a, b).lines).toEqual(current.lines);
      }
    }
  });

  it('advances sequential count edits without changing completion or business dates', () => {
    seed({ ...order(), status: '已完成', stallCountBasisYmd: '2026-11-30',
      stallCountCompletedAt: T0, stallCountSnapshot: snapshot() });
    for (const value of ['3', '4']) {
      const stale = saved();
      const revision = getOrderStorageRevisionMs('order');
      const next = snapshot();
      next.lines.a.remain = value;
      next.actualRevenue = value;
      nextTime();
      expect(updateStallCountSnapshotByOrderId('order', next)).toEqual({ ok: true });
      const current = saved();
      expect(getOrderStorageRevisionMs('order')).toBeGreaterThan(revision);
      expect(current.stallCountSnapshot!.updatedAt).toBe(current.updatedAt);
      expect(current.stallCountSnapshot!.lines.a.updatedAt).toBe(current.updatedAt);
      expect(current.stallCountSnapshot!.fieldUpdatedAt!.actualRevenue).toBe(current.updatedAt);
      expect(current.stallCountSnapshot!.lines.b.updatedAt).toBe(T0);
      expect(current.stallCountCompletedAt).toBe(T0);
      expect(current.stallCountBasisYmd).toBe('2026-11-30');
      expect(current.orderDateYmd).toBe('2026-11-30');
      expect(current.createdAt).toBe(T0);
      assertMirrored();
      for (const [a, b] of [[stale, current], [current, stale]]) {
        expect(mergeOrderLikeRecord(a, b).stallCountSnapshot).toEqual(current.stallCountSnapshot);
      }
    }
  });
});

it.each(['order', 'line', 'deletion', 'status', 'snapshot', 'count line', 'count field'])('exceeds a future %s revision in either stored copy', (kind) => {
  seed();
  const other = order();
  if (kind === 'order') other.updatedAt = FUTURE;
  if (kind === 'line') other.lines[0].updatedAt = FUTURE;
  if (kind === 'deletion') other.lineDeletedAt = { removed: FUTURE };
  if (kind === 'status') other.statusUpdatedAt = FUTURE;
  if (kind.startsWith('count') || kind === 'snapshot') {
    other.stallCountSnapshot = snapshot();
    if (kind === 'snapshot') other.stallCountSnapshot.updatedAt = FUTURE;
    if (kind === 'count line') other.stallCountSnapshot.lines.a.updatedAt = FUTURE;
    if (kind === 'count field') other.stallCountSnapshot.fieldUpdatedAt!.actualRevenue = FUTURE;
  }
  seed(other, [KEYS[1]]);
  expect(updatePendingOrderLinesById('order', order().lines.map((line) => ({ ...line, qty: 12 })))).toEqual({ ok: true });
  for (const key of KEYS) {
    expect(Date.parse(saved(key).updatedAt)).toBeGreaterThan(Date.parse(FUTURE));
    expect(saved(key).lines[0].updatedAt).toBe(saved(key).updatedAt);
  }
  expect(saved(KEYS[0]).updatedAt).toBe(saved(KEYS[1]).updatedAt);
});

it.each([{ keys: KEYS }, { keys: [KEYS[0]] }, { keys: [KEYS[1]] }])('advances date, status and initial count writes for stores $keys', ({ keys }) => {
  seed(order(), keys);
  let previous = getOrderStorageRevisionMs('order');
  for (const mutate of [
    () => updateOrderDateYmdByOrderId('order', '2026-11-29'),
    () => updateOrderStatusInEitherStore('order', '已完成'),
    () => setOrderStallCountStamp('order', { basisYmd: '2026-11-29', completedAt: T0, snapshot: snapshot() }),
  ]) {
    mutate();
    expect(getOrderStorageRevisionMs('order')).toBeGreaterThan(previous);
    previous = getOrderStorageRevisionMs('order');
    for (const key of keys) expect(Date.parse(saved(key).updatedAt)).toBe(previous);
  }
  for (const key of keys) {
    expect(saved(key).createdAt).toBe(T0);
    expect(saved(key).stallCountCompletedAt).toBe(T0);
    expect(saved(key).orderDateYmd).toBe('2026-11-29');
    expect(saved(key).stallCountSnapshot!.updatedAt).toBe(saved(key).updatedAt);
  }
});

it('does not advance rejected writes', () => {
  seed({ ...order(), status: '已取消' });
  const before = KEYS.map((key) => localStorage.getItem(key));
  expect(updateEditableOrderLinesById('order', order().lines)).toEqual({ ok: false, reason: 'canceled' });
  expect(adminPatchOrderLineUnitPricesById('order', order().lines)).toEqual({ ok: false, reason: 'canceled' });
  expect(updateStallCountSnapshotByOrderId('order', snapshot())).toEqual({ ok: false, reason: 'no_stamp' });
  expect(KEYS.map((key) => localStorage.getItem(key))).toEqual(before);
});

it('uses one revision even when time advances between mirror writes', () => {
  seed();
  const dispatch = window.dispatchEvent.bind(window);
  vi.spyOn(window, 'dispatchEvent').mockImplementation((event) => {
    vi.setSystemTime(new Date(Date.now() + 20));
    return dispatch(event);
  });
  expect(updatePendingOrderLinesById('order', order().lines.map((line) => ({ ...line, qty: 12 })))).toEqual({ ok: true });
  assertMirrored();
  expect(saved().lines[0].updatedAt).toBe(saved().updatedAt);
});

it('advances deduction apply/removal including restored line revisions', () => {
  seed();
  const original = getOrderStorageRevisionMs('order');
  const reduced = order().lines.map((line) => ({ ...line, qty: 8 }));
  expect(updateProcurementDeductionBasisOrderLinesInEitherStore('order', 'basis', reduced, { basis: { a: 2, b: 2 } })).toEqual({ ok: true });
  const applied = getOrderStorageRevisionMs('order');
  expect(applied).toBeGreaterThan(original);
  assertMirrored();
  expect(removeProcurementDeductionBasisOrderIdInEitherStore('order', 'basis')).toEqual({ ok: true, restoredQty: { a: 2, b: 2 } });
  expect(getOrderStorageRevisionMs('order')).toBeGreaterThan(applied);
  expect(saved().lines.map((line) => line.qty)).toEqual([10, 10]);
  for (const line of saved().lines) expect(line.updatedAt).toBe(saved().updatedAt);
  assertMirrored();
});

it.each(KEYS)('supports sequential quantity, price and count edits in %s alone', (key) => {
  seed(order(), [key]);
  let revision = getOrderStorageRevisionMs('order');
  for (const qty of [11, 12]) {
    expect(updatePendingOrderLinesById('order', saved(key).lines.map((line) => ({ ...line, qty })))).toEqual({ ok: true });
    expect(getOrderStorageRevisionMs('order')).toBeGreaterThan(revision);
    revision = getOrderStorageRevisionMs('order');
  }
  for (const unitPrice of [6, 7]) {
    expect(adminPatchOrderLineUnitPricesById('order', saved(key).lines.map((line) => ({ ...line, unitPrice })))).toEqual({ ok: true });
    expect(getOrderStorageRevisionMs('order')).toBeGreaterThan(revision);
    revision = getOrderStorageRevisionMs('order');
  }
  expect(setOrderStallCountStamp('order', { basisYmd: '2026-11-30', completedAt: T0, snapshot: snapshot() })).toBe(true);
  revision = getOrderStorageRevisionMs('order');
  for (const actualRevenue of ['60', '70']) {
    expect(updateStallCountSnapshotByOrderId('order', { ...snapshot(), actualRevenue })).toEqual({ ok: true });
    expect(getOrderStorageRevisionMs('order')).toBeGreaterThan(revision);
    revision = getOrderStorageRevisionMs('order');
  }
  const historicalSnapshot = saved(key).stallCountSnapshot;
  expect(adminPatchOrderLineUnitPricesById('order', saved(key).lines.map((line) => ({ ...line, unitPrice: 8 })))).toEqual({ ok: true });
  expect(getOrderStorageRevisionMs('order')).toBeGreaterThan(revision);
  expect(saved(key).stallCountSnapshot).toEqual(historicalSnapshot);
  expect(saved(key).stallCountCompletedAt).toBe(T0);
  expect(localStorage.getItem(KEYS.find((other) => other !== key)!)).toBeNull();
});
