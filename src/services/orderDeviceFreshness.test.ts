import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./storageMode', () => ({
  getStorageMode: () => 'remote', getApiBaseUrl: () => '/api',
  getApiSyncToken: () => 'fixture-token', getAsyncStorageDelayMs: () => 0,
}));
beforeEach(() => { vi.resetModules(); localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each(['dk002', 'dk003', 'dk004'])('imports the owner-adjusted procurement quantities and amount on other devices: %s', async owner => {
  const { writeSession } = await import('../lib/authSession');
  const { buildDongshanDataBundle } = await import('../lib/appDataBundle');
  const orders = await import('../lib/orderHistoryStorage');
  const { buildPickingDisplayLines, buildPickingPersistLines } = await import('../views/Orders');
  const { refreshRemoteBundleNow, acknowledgeAppliedRemoteBundle } = await import('./remoteSyncHub');
  const { registerUnsavedWork } = await import('../lib/unsavedWorkGuard');
  const users = [
    { id: 'boss-fixture', loginId: 'boss-fixture', role: 'admin' },
    { id: 'hq-employee', loginId: 'hq-employee', role: 'employee', employeeOrgType: 'hq' },
    ...['dk002', 'dk003', 'dk004'].map(id => ({ id, loginId: id, role: 'franchisee' })),
  ].map(user => ({ ...user, name: user.id, email: 'fixture@example.invalid', phone: '', status: 'active',
    createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' }));
  const seedUsers = () => localStorage.setItem('dongshan_system_users_v1', JSON.stringify({ version: 1, users }));
  seedUsers();
  writeSession({ userId: owner, loginId: owner, role: 'franchisee' });
  const original = {
    id: `fixture-${owner}-1130`, createdAt: '2026-11-30T00:00:00Z', updatedAt: '2026-11-30T00:00:00Z',
    orderDateYmd: '2026-11-30', status: '已完成' as const, source: 'procurement' as const,
    scopeId: `scope:franchisee:${owner}`, actorUserId: owner, actorRole: 'franchisee' as const,
    lines: [
      { productId: 's01', name: '黑輪', qty: 200, unitPrice: 5.5, unit: '片' },
      { productId: 's02', name: '米血', qty: 1004, unitPrice: 8, unit: '片' },
    ], totalAmount: 9132, payableAmount: 9132, itemCount: 1204,
    procurementDeductionBasisOrderId: 'previous-order', procurementDeductionBasisOrderIds: ['previous-order'],
    procurementDeductionAppliedQtyByBasisOrderId: { 'previous-order': { s01: 50 } },
  };
  localStorage.setItem('dongshan_order_history_v1', JSON.stringify([original]));
  const editing = buildPickingDisplayLines(original, original.lines);
  expect(editing[0].qty).toBe(200);
  editing[0].qty = 100;
  expect(orders.updateEditableOrderLinesById(original.id, buildPickingPersistLines(original, editing))).toEqual({ ok: true });
  const adjusted = orders.loadOrderHistory()[0];
  expect(adjusted.totalAmount).toBe(8582);
  expect(adjusted.lines[0]).toMatchObject({ qty: 100, unitPrice: 5.5 });
  expect(adjusted.procurementDeductionAppliedQtyByBasisOrderId).toEqual(original.procurementDeductionAppliedQtyByBasisOrderId);
  expect(orders.setOrderStallCountStamp(original.id, {
    completedAt: new Date().toISOString(), basisYmd: '2026-11-30',
    snapshot: { lines: { s01: { out: '150', remain: '20', remainSource: 'counted' } }, actualRevenue: '9000', updatedAt: new Date().toISOString() },
  })).toBe(true);
  const cloud = { ...buildDongshanDataBundle(), updatedAt: 42 };
  const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, bundle: cloud }), { status: 200 }));
  vi.stubGlobal('fetch', fetch);

  // Independent, stale device images: HQ boss, HQ employee, and the owner.
  for (const viewer of [users[0], users[1], users.find(user => user.id === owner)!]) {
    localStorage.clear(); seedUsers();
    writeSession({ userId: viewer.id, loginId: viewer.loginId, role: viewer.role as 'admin' | 'employee' | 'franchisee' });
    localStorage.setItem('dongshan_order_history_v1', JSON.stringify([original]));
    if (viewer.id === 'hq-employee') {
      expect(orders.loadOrderHistory()).toHaveLength(0);
      expect(await refreshRemoteBundleNow()).toBe(true);
      expect(orders.loadOrderHistory()).toHaveLength(0);
      expect(orders.listOrdersWithStallCountCompleted()).toHaveLength(0);
      continue;
    }
    expect(orders.loadOrderHistory()[0].totalAmount).toBe(9132);
    expect(await refreshRemoteBundleNow()).toBe(true);
    const visible = orders.loadOrderHistory()[0];
    expect(visible.totalAmount).toBe(8582);
    expect(visible.lines[0].qty).toBe(100);
    expect(visible.stallCountCompletedAt).toBeTruthy();
    expect(visible.stallCountSnapshot?.lines.s01.out).toBe('150');
    expect(visible.procurementDeductionAppliedQtyByBasisOrderId).toEqual(original.procurementDeductionAppliedQtyByBasisOrderId);
  }

  // A protected form must defer imports, then be able to catch up once closed.
  const release = registerUnsavedWork('fixture-form');
  const callsBefore = fetch.mock.calls.length;
  try { expect(await refreshRemoteBundleNow()).toBe(false); }
  finally { release(); }
  expect(fetch.mock.calls).toHaveLength(callsBefore);
  acknowledgeAppliedRemoteBundle(cloud);
  fetch.mockImplementation(async () => new Response(null, { status: 304 }));
  expect(await refreshRemoteBundleNow()).toBe(true);
  expect(localStorage.getItem('dongshan_order_history_v1')).toContain('8582');
});
