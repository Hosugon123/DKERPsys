import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import Orders, { parsePickQty } from './Orders';
import { loadWorkDraft, saveWorkDraft, WORK_DRAFT_IDS } from '../lib/workDraftStorage';

const calls = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('../services/apiService', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/apiService')>();
  return { ...actual, refreshRemoteBundleNow: async () => false, orders: {
    ...actual.orders,
    loadFranchiseManagementOrders: async () => [],
    loadOrderHistory: async () => JSON.parse(localStorage.getItem('dongshan_order_history_v1') ?? '[]'),
    listOrdersWithStallCountCompleted: async () => [],
    updateEditableOrderLinesById: calls.update,
  } };
});
afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); calls.update.mockReset(); });

function setValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
async function editingFixture(autoEdit = true) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  localStorage.setItem('dongshan_order_history_v1', JSON.stringify([{
    id: 'picking-fixture', createdAt: now.toISOString(), updatedAt: now.toISOString(), orderDateYmd: today,
    scopeId: 'scope:hq', actorRole: 'franchisee', status: '待出貨', source: 'procurement',
    totalAmount: 40, payableAmount: 40, itemCount: 10, storeLabel: 'Fixture',
    lines: [{ productId: 's01', name: '黑輪', qty: 10, unitPrice: 4, unit: '片' }],
  }]));
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Orders, { userRole: 'admin' })));
  const click = async (label: string) => {
    const button = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes(label));
    expect(button, `missing button: ${label}`).toBeTruthy();
    await act(async () => button!.click());
  };
  if (autoEdit) { await act(async () => host.querySelector<HTMLButtonElement>('.orderTile')!.click()); await click('調整貨量'); }
  return { host, root, click };
}

it.each([['59.5', 59.5], ['0.5', 0.5], ['1,234.25', 1234.25], ['-2', 0]])(
  'does not remove decimal points or turn a negative quantity positive: %s', (value, expected) => {
    expect(parsePickQty(value)).toBe(expected);
  },
);

it('keeps fractional keystrokes and cancel only discards the draft, never writes old quantities', async () => {
  const { host, root, click } = await editingFixture();
  try {
    const input = host.querySelector<HTMLInputElement>('input[aria-label^="黑輪 叫貨數量"]')!;
    await act(async () => setValue(input, '59'));
    await act(async () => setValue(input, '59.'));
    expect(input.value).toBe('59.');
    await act(async () => setValue(input, '59.5'));
    expect(input.value).toBe('59.5');
    await click('放棄');
    expect(calls.update).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('disables quantity, cancel and save controls while a submitted edit is unresolved', async () => {
  let finish!: (result: { ok: false; reason: 'not_found' }) => void;
  calls.update.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { host, root, click } = await editingFixture();
  try {
    const input = host.querySelector<HTMLInputElement>('input[aria-label^="黑輪 叫貨數量"]')!;
    await act(async () => setValue(input, '11'));
    await click('儲存貨量');
    expect(input.disabled).toBe(true);
    const toolbar = host.querySelector('[aria-label="儲存貨量操作列"]')!;
    for (const button of toolbar.querySelectorAll<HTMLButtonElement>('button')) expect(button.disabled).toBe(true);
    expect(calls.update).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: false, reason: 'not_found' }));
    expect(input.disabled).toBe(false);
    expect(input.value).toBe('11');
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('keeps a stale restored quantity draft visible and recoverable without writing it over current orders', async () => {
  const draft = { mode: 'picking', orderId: 'picking-fixture', sourceRevisionMs: 1, pickingQtyMode: 'bringOut',
    lines: [{ productId: 's01', name: '黑輪', qty: 31, unitPrice: 4, unit: '片' }] };
  saveWorkDraft(WORK_DRAFT_IDS.ordersLineEdit, draft);
  const { host, root } = await editingFixture(false);
  try {
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('原草稿已保留');
    expect(host.querySelector('pre')?.textContent).toContain('31');
    expect(calls.update).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); }
  expect(loadWorkDraft(WORK_DRAFT_IDS.ordersLineEdit)).toEqual(draft);
  expect(JSON.parse(localStorage.getItem('dongshan_order_history_v1')!)[0].lines[0].qty).toBe(10);
});
