import { beforeEach, expect, it } from 'vitest';
import { getAllSupplyItems, getSupplyItem, isConsumableItem } from './supplyCatalog';
import { prepareStallCountSnapshot } from './stallCountPreparation';
import { commitStallInventoryComplete, loadDay, type DaySnapshot } from './stallInventoryStorage';
import { applySalesRecordOrderDeduction, getSalesRecordForStatistics, getSalesRecord } from './salesRecordStorage';
import { readMergedOrderByIdFromStores } from './orderHistoryStorage';
import { computeLine } from './stallMath';
import { writeSession } from './authSession';
import { getDataScopeContext } from './dataScope';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

it.each([
  ['scope:hq', '', false], ['scope:hq', '0', false], ['scope:hq', '999999', false],
  ['scope:franchisee:dk002', '1', false],
])('keeps all physical quantities through completion, sales and next-day deduction: %s revenue=%s optIn=%s', (scopeId, revenue, optIn) => {
  const userId = scopeId === 'scope:hq' ? 'fixture-hq' : scopeId.slice('scope:franchisee:'.length);
  const role = scopeId === 'scope:hq' ? 'employee' : 'franchisee';
  localStorage.setItem('dongshan_system_users_v1', JSON.stringify({ version: 1, users: [{
    id: userId, loginId: `fixture-${userId}`, role, status: 'active', name: 'Physical count fixture',
    employeeOrgType: 'hq', email: 'fixture@example.invalid', phone: '', createdAt: '2026-11-20T00:00:00Z', updatedAt: '2026-11-20T00:00:00Z',
  }] }));
  writeSession({ userId, loginId: `fixture-${userId}`, role });
  expect(getDataScopeContext().scopeId).toBe(scopeId);
  const items = getAllSupplyItems().filter(item => !isConsumableItem(item));
  expect(items.length).toBeGreaterThan(10);
  const lines: DaySnapshot['lines'] = Object.fromEntries(items.map((item, index) => {
    const weighted = ['兩', '斤', '公斤', '公克', 'g', 'kg'].includes(item.pieceUnit);
    return [item.id, { out: weighted ? '104.5' : '100',
      remain: index % 2 === 0 ? '0' : weighted ? '12.25' : '19', remainSource: 'counted' as const }];
  }));
  const input: DaySnapshot = { lines, actualRevenue: revenue, updatedAt: '2026-11-20T12:00:00Z' };
  const before = JSON.stringify(input);
  localStorage.setItem('dongshan_order_history_v1', JSON.stringify([{
    id: 'all-physical', createdAt: '2026-11-20T00:00:00Z', updatedAt: '2026-11-20T00:00:00Z',
    orderDateYmd: '2026-11-20', scopeId, source: 'procurement', actorRole: scopeId === 'scope:hq' ? 'admin' : 'franchisee',
    status: '已完成', lines: items.map(item => ({ productId: item.id, name: item.name, qty: Number(lines[item.id].out), unitPrice: 4, unit: item.pieceUnit })),
    itemCount: 100, totalAmount: 400,
  }]));
  const prepared = prepareStallCountSnapshot(input, items.map(item => item.id), getSupplyItem, optIn);
  if (prepared.ok === false) throw new Error(prepared.error);
  expect(commitStallInventoryComplete({ orderId: 'all-physical', basisYmd: '2026-11-20',
    completedAt: '2026-11-20T13:00:00Z', recordSnap: prepared.snapshot,
    stallDaySnap: prepared.snapshot, scopeId, allowRevenueEstimation: optIn })).toEqual({ ok: true });
  const order = readMergedOrderByIdFromStores('all-physical')!;
  const day = loadDay('2026-11-20', scopeId);
  const sales = getSalesRecordForStatistics('2026-11-20', scopeId)!;
  expect(getSalesRecordForStatistics('2026-11-20', scopeId === 'scope:hq' ? 'scope:franchisee:dk002' : 'scope:hq')).toBeNull();
  expect(sales.countSubmission).toMatchObject({ estimationApproved: false, estimatedProductIds: [] });
  for (const item of items) {
    const expected = lines[item.id];
    for (const snapshot of [day, sales, order.stallCountSnapshot!]) {
      expect(snapshot.lines[item.id], item.name).toMatchObject(expected);
      expect(computeLine(snapshot.lines[item.id].out, snapshot.lines[item.id].remain, item).sold)
        .toBeCloseTo(Number(expected.out) - Number(expected.remain), 8);
    }
  }
  const deductions = Object.fromEntries(items.map(item => [item.id, Number(lines[item.id].remain) / 2]));
  applySalesRecordOrderDeduction('2026-11-20', deductions, scopeId);
  const stock = getSalesRecord('2026-11-20', scopeId)!;
  const frozenSales = getSalesRecordForStatistics('2026-11-20', scopeId)!;
  for (const item of items) {
    expect(Number(stock.lines[item.id].remain), item.name).toBe(Number(lines[item.id].remain) / 2);
    expect(frozenSales.lines[item.id], item.name).toMatchObject(lines[item.id]);
  }
  expect(JSON.stringify(input)).toBe(before);
});
