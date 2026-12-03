import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import StallInventory from './StallInventory';
import { getWorkDraftOwnerKey, loadWorkDraft, saveWorkDraft, WORK_DRAFT_IDS } from '../lib/workDraftStorage';

const state = vi.hoisted(() => ({ user: 'A', commit: vi.fn(), ledger: vi.fn() }));
vi.mock('../lib/dataScope', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/dataScope')>(),
  getDataScopeContext: () => ({ isAdmin: true, userId: state.user, role: 'admin', scopeId: 'scope:hq' }),
}));
vi.mock('../services/apiService', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/apiService')>();
  return { ...actual, orders: { ...actual.orders, commitStallInventoryComplete: state.commit },
    ledger: { ...actual.ledger, append: state.ledger } };
});
vi.mock('../hooks/useSupplyCatalogItems', async () => {
  const { getSupplyItem } = await import('../lib/supplyCatalog');
  const items = [getSupplyItem('s01')!];
  return { useSupplyCatalogItems: () => items };
});
vi.mock('../lib/stallInventoryStorage', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/stallInventoryStorage')>(),
  loadDay: () => ({ lines: { s01: { out: '100', remain: '20', remainSource: 'counted' } },
    actualRevenue: '1000', revenueGapAmount: '10', revenueGapReason: 'fixture', updatedAt: '' }),
  listUncountedCompletedProcurementOrdersForSession: () => [{
    id: 'safety-order', createdAt: '2026-11-20T00:00:00Z', orderDateYmd: '2026-11-20',
    scopeId: 'scope:hq', status: '已完成', totalAmount: 400, itemCount: 100,
  }],
}));
afterEach(() => {
  localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); state.user = 'A';
  state.commit.mockReset(); state.ledger.mockReset();
});
async function fixture() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let finish!: (result: { ok: true } | { ok: false; reason: 'order_not_found' }) => void;
  state.commit.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(StallInventory, { userRole: 'admin' })));
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="盤點完成"]')!.click());
  const submit = Array.from(host.querySelectorAll('button')).find(b => b.textContent === '確定送出')!;
  expect(submit).toBeTruthy();
  return { host, root, submit, finish };
}
it('submits once and locks fields and dialog exits during delayed completion', async () => {
  const f = await fixture();
  try {
    await act(async () => {
      f.submit.click(); f.submit.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(state.commit).toHaveBeenCalledTimes(1);
    expect(f.host.querySelector('[role="dialog"]')).toBeTruthy();
    for (const control of f.host.querySelectorAll('button, input, select, textarea')) expect(control.matches(':disabled')).toBe(true);
    await act(async () => f.finish({ ok: false, reason: 'order_not_found' }));
    expect(f.submit.matches(':disabled')).toBe(false);
  } finally { await act(async () => f.root.unmount()); f.host.remove(); }
});
it('does not clear a new account draft when the old unmounted submission completes', async () => {
  const f = await fixture();
  const ownerA = getWorkDraftOwnerKey();
  await act(async () => f.submit.click());
  await act(async () => f.root.unmount()); f.host.remove();
  saveWorkDraft(WORK_DRAFT_IDS.stallInventory, { marker: 'old draft' }, ownerA);
  state.user = 'B';
  saveWorkDraft(WORK_DRAFT_IDS.stallInventory, { marker: 'new account draft' });
  await act(async () => f.finish({ ok: true }));
  expect(loadWorkDraft(WORK_DRAFT_IDS.stallInventory)).toEqual({ marker: 'new account draft' });
  expect(loadWorkDraft(WORK_DRAFT_IDS.stallInventory, undefined, ownerA)).toBeNull();
  expect(state.ledger).not.toHaveBeenCalled();
});
