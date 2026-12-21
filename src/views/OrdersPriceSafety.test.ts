import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import Orders from './Orders';
import { getOrderStorageRevisionMs } from '../lib/orderHistoryStorage';
import { getWorkDraftOwnerKey, loadWorkDraft, saveWorkDraft, WORK_DRAFT_IDS } from '../lib/workDraftStorage';

const calls = vi.hoisted(() => ({ patch: vi.fn(), user: 'A' }));
vi.mock('../lib/dataScope', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/dataScope')>(),
  getDataScopeContext: () => ({ isAdmin: true, userId: calls.user, role: 'admin', scopeId: 'scope:hq' }),
}));
vi.mock('../services/apiService', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/apiService')>();
  return { ...actual, refreshRemoteBundleNow: async () => false, orders: {
    ...actual.orders,
    loadFranchiseManagementOrders: async () => [],
    loadOrderHistory: async () => JSON.parse(localStorage.getItem('dongshan_order_history_v1') ?? '[]'),
    listOrdersWithStallCountCompleted: async () => [],
    adminPatchOrderLineUnitPricesById: calls.patch,
  } };
});
afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); calls.patch.mockReset(); calls.user = 'A'; });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function setValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
async function fixture() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  localStorage.setItem('dongshan_order_history_v1', JSON.stringify([{
    id: 'price-fixture', createdAt: now.toISOString(), updatedAt: now.toISOString(), orderDateYmd: today,
    scopeId: 'scope:hq', actorRole: 'franchisee', status: '待出貨', source: 'procurement',
    totalAmount: 40, payableAmount: 40, itemCount: 10, storeLabel: 'Fixture',
    lines: [{ productId: 's01', name: '黑輪', qty: 10, unitPrice: 4, unit: '片' }],
  }]));
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const button = (text: string) => {
    const found = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes(text));
    expect(found, text).toBeTruthy(); return found!;
  };
  await act(async () => root.render(createElement(Orders, { userRole: 'admin' })));
  await act(async () => host.querySelector<HTMLButtonElement>('.orderTile')!.click());
  await act(async () => button('更正批價').click());
  const input = host.querySelector<HTMLInputElement>('input[aria-label="黑輪 批價（每份）"]')!;
  expect(input).toBeTruthy();
  await act(async () => setValue(input, '6'));
  return { host, root, button, input, cleanup: async () => { await act(async () => root.unmount()); host.remove(); } };
}

it('serializes price saves and blocks edits, cancel and Escape even in the same event turn', async () => {
  const pending = deferred<{ ok: false; reason: 'not_found' }>();
  calls.patch.mockReturnValue(pending.promise);
  const f = await fixture();
  try {
    const save = f.button('儲存批價');
    const cancel = f.button('放棄');
    await act(async () => {
      save.click(); save.click(); cancel.click();
      setValue(f.input, '9');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(calls.patch).toHaveBeenCalledTimes(1);
    expect(calls.patch.mock.calls[0][2]).toBe(getOrderStorageRevisionMs('price-fixture'));
    expect(f.input.value).toBe('6');
    expect(f.host.contains(f.input)).toBe(true);
    for (const control of f.host.querySelectorAll('button, input, select')) expect(control.matches(':disabled')).toBe(true);
    await act(async () => pending.resolve({ ok: false, reason: 'not_found' }));
    expect(f.input.matches(':disabled')).toBe(false);
    expect(f.input.value).toBe('6');
  } finally { await f.cleanup(); }
});

it('retains the price draft and unlocks after rejection, then permits a successful retry', async () => {
  const pending = deferred<{ ok: true }>();
  calls.patch.mockReturnValue(pending.promise);
  const f = await fixture();
  try {
    await act(async () => f.button('儲存批價').click());
    await act(async () => pending.reject(new Error('price fixture failure')));
    expect(f.host.textContent).toContain('price fixture failure');
    expect(f.input.value).toBe('6');
    expect(f.input.matches(':disabled')).toBe(false);
    calls.patch.mockResolvedValue({ ok: true });
    await act(async () => f.button('儲存批價').click());
    expect(calls.patch).toHaveBeenCalledTimes(2);
    expect(f.host.querySelector('input[aria-label="黑輪 批價（每份）"]')).toBeNull();
  } finally { await f.cleanup(); }
});

it('retains the original price baseline and draft after a mutation-time stale rejection', async () => {
  calls.patch.mockResolvedValue({ ok: false, reason: 'stale_revision' });
  const f = await fixture();
  try {
    const revision = getOrderStorageRevisionMs('price-fixture');
    await act(async () => f.button('儲存批價').click());
    expect(calls.patch.mock.calls[0][2]).toBe(revision);
    expect(f.host.textContent).toContain('原草稿已保留');
    expect(f.input.value).toBe('6');
    expect(f.host.querySelector('pre')?.textContent).toContain(String(revision));
  } finally { await f.cleanup(); }
});

it('rejects a stale UI baseline without submitting and can discard that price draft', async () => {
  const f = await fixture();
  try {
    const rows = JSON.parse(localStorage.getItem('dongshan_order_history_v1')!);
    rows[0].updatedAt = new Date(Date.now() + 10000).toISOString();
    rows[0].lines[0].unitPrice = 8;
    localStorage.setItem('dongshan_order_history_v1', JSON.stringify(rows));
    await act(async () => f.button('儲存批價').click());
    expect(calls.patch).not.toHaveBeenCalled();
    expect(f.host.querySelector('pre')?.textContent).toContain('"unitPrice": 6');
    await act(async () => f.button('捨棄舊草稿').click());
    expect(f.host.querySelector('input[aria-label="黑輪 批價（每份）"]')).toBeNull();
    expect(f.host.querySelector('[role="alert"]')).toBeNull();
  } finally { await f.cleanup(); }
});

it('does not clear a new account price draft when an unmounted save completes', async () => {
  const pending = deferred<{ ok: true }>();
  calls.patch.mockReturnValue(pending.promise);
  const f = await fixture();
  const ownerA = getWorkDraftOwnerKey();
  await act(async () => f.button('儲存批價').click());
  await f.cleanup();
  calls.user = 'B';
  saveWorkDraft(WORK_DRAFT_IDS.ordersLineEdit, { marker: 'B price draft' });
  await act(async () => pending.resolve({ ok: true }));
  expect(loadWorkDraft(WORK_DRAFT_IDS.ordersLineEdit)).toEqual({ marker: 'B price draft' });
  expect(loadWorkDraft(WORK_DRAFT_IDS.ordersLineEdit, undefined, ownerA)).toBeNull();
});
