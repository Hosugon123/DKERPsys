import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ user: 'A' }));
vi.mock('./storageMode', () => ({
  getStorageMode: () => 'localStorage', getApiBaseUrl: () => '/api',
  getApiSyncToken: () => '', getAsyncStorageDelayMs: () => 20,
}));
vi.mock('../lib/dataScope', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/dataScope')>(),
  getDataScopeContext: () => ({ isAdmin: true, userId: state.user, scopeId: 'scope:hq', role: 'admin' }),
}));
beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); sessionStorage.clear(); state.user = 'A'; });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it('does not execute a deferred write under a different account after a login change', async () => {
  const { ledger } = await import('./apiService');
  const result = ledger.append({ dateYmd: '2026-12-02', flowType: 'expense', category: '雜項', note: 'fixture', amount: 1 })
    .catch(error => error);
  state.user = 'B';
  await vi.advanceTimersByTimeAsync(20);
  expect((await result).message).toContain('登入帳號或所屬店鋪已變更');
  expect(localStorage.getItem('dongshan_accounting_ledger_v1')).toBeNull();
});

it.each(['picking', 'count'])('rechecks the expected order revision inside a delayed %s mutation', async kind => {
  const { orders } = await import('./apiService');
  const { getOrderStorageRevisionMs } = await import('../lib/orderHistoryStorage');
  const old = {
    id: 'guarded-order', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    status: '已完成', source: 'procurement', actorRole: 'admin', scopeId: 'scope:hq',
    lines: [{ productId: 's01', name: '黑輪', qty: 10, unitPrice: 4, unit: '片' }], itemCount: 10, totalAmount: 40,
    ...(kind === 'count' ? { stallCountCompletedAt: '2026-12-01T01:00:00Z', stallCountBasisYmd: '2026-12-01',
      stallCountSnapshot: { lines: { s01: { out: '10', remain: '2' } }, updatedAt: '2026-12-01T00:00:00Z' } } : {}),
  };
  localStorage.setItem('dongshan_order_history_v1', JSON.stringify([old]));
  const revision = getOrderStorageRevisionMs(old.id);
  const result = kind === 'picking'
    ? orders.updateEditableOrderLinesById(old.id, [{ ...old.lines[0], qty: 11 }], revision)
    : orders.updateStallCountSnapshotByOrderId(old.id, { lines: { s01: { out: '10', remain: '3' } }, actualRevenue: '', updatedAt: '' }, revision);
  const newer = JSON.stringify([{ ...old, updatedAt: '2026-12-02T00:00:00Z', totalAmount: 80,
    lines: [{ ...old.lines[0], qty: 20 }] }]);
  localStorage.setItem('dongshan_order_history_v1', newer);
  await vi.advanceTimersByTimeAsync(20);
  expect(await result).toEqual({ ok: false, reason: 'stale_revision' });
  expect(localStorage.getItem('dongshan_order_history_v1')).toBe(newer);
});
