import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('./storageMode', () => ({
  getStorageMode: () => 'localStorage', getApiBaseUrl: () => '/api',
  getApiSyncToken: () => '', getAsyncStorageDelayMs: () => 20,
}));
vi.mock('../lib/dataScope', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/dataScope')>(),
  getDataScopeContext: () => ({ isAdmin: true, userId: 'price-admin', scopeId: 'scope:hq', role: 'admin' }),
}));
beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it('rejects stale prices at delayed mutation time even when quantities are unchanged', async () => {
  const { orders } = await import('./apiService');
  const { getOrderStorageRevisionMs } = await import('../lib/orderHistoryStorage');
  const old = {
    id: 'price-order', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    status: '已完成', source: 'procurement', actorRole: 'admin', scopeId: 'scope:hq',
    lines: [{ productId: 's01', name: '黑輪', qty: 10, unitPrice: 4, unit: '片' }], itemCount: 10, totalAmount: 40,
  };
  localStorage.setItem('dongshan_order_history_v1', JSON.stringify([old]));
  const result = orders.adminPatchOrderLineUnitPricesById(old.id, [{ ...old.lines[0], unitPrice: 6 }], getOrderStorageRevisionMs(old.id));
  const newer = JSON.stringify([{ ...old, updatedAt: '2026-12-02T00:00:00Z', totalAmount: 80,
    lines: [{ ...old.lines[0], unitPrice: 8 }] }]);
  localStorage.setItem('dongshan_order_history_v1', newer);
  await vi.advanceTimersByTimeAsync(20);
  expect(await result).toEqual({ ok: false, reason: 'stale_revision' });
  expect(localStorage.getItem('dongshan_order_history_v1')).toBe(newer);
});
