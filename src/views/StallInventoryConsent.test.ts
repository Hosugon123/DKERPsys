import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import StallInventory from './StallInventory';

const calls = vi.hoisted(() => ({ manualOnly: false, commit: vi.fn(async (_params: unknown) => ({ ok: true })) }));
vi.mock('../services/apiService', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/apiService')>();
  return { ...actual, orders: { ...actual.orders, commitStallInventoryComplete: calls.commit } };
});
vi.mock('../hooks/useSupplyCatalogItems', async () => {
  const { getSupplyItem } = await import('../lib/supplyCatalog');
  const items = [getSupplyItem('s01')!, getSupplyItem('s02')!];
  return { useSupplyCatalogItems: () => items };
});
vi.mock('../lib/stallInventoryStorage', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/stallInventoryStorage')>();
  return { ...actual,
    loadDay: () => ({ lines: {
      s01: calls.manualOnly ? { out: '100', remain: '20', remainSource: 'counted' } : { out: '100', remain: '' },
      s02: calls.manualOnly ? { out: '100', remain: '25', remainSource: 'counted' } : { out: '100', remain: '' },
    }, actualRevenue: '1000', revenueGapAmount: '0', updatedAt: '' }),
    listUncountedCompletedProcurementOrdersForSession: () => [{
      id: 'consent-order', createdAt: '2026-11-20T00:00:00Z', orderDateYmd: '2026-11-20',
      scopeId: 'scope:hq', status: '已完成', totalAmount: 400, itemCount: 100,
    }],
  };
});
vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})
HTMLDialogElement.prototype.showModal=function(){this.open=true}
HTMLElement.prototype.scrollIntoView=()=>{}
afterEach(() => {
  localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); calls.commit.mockClear(); calls.manualOnly = false;
});

it('submits a fully manual count without any estimation consent or estimated source', async () => {
  calls.manualOnly = true;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(StallInventory, { userRole: 'admin' })));
    expect(host.querySelector<HTMLButtonElement>('.estStart')!.disabled).toBe(true)
    await act(async () => host.querySelector<HTMLButtonElement>('button[data-action="finish"]')!.click());
    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).not.toContain('估算品項');
    const submit = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent === '確定送出')!;
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    expect(calls.commit).toHaveBeenCalledTimes(1);
    const params = calls.commit.mock.calls[0][0] as { allowRevenueEstimation: boolean; recordSnap: { lines: Record<string, { out: string; remain: string; remainSource: string }> } };
    expect(params.allowRevenueEstimation).toBe(false);
    expect(params.recordSnap.lines.s01).toMatchObject({ out: '100', remain: '20', remainSource: 'counted' });
    expect(params.recordSnap.lines.s02).toMatchObject({ out: '100', remain: '25', remainSource: 'counted' });
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('disables estimates and leaves manual counts unchanged when estimation is requested', async () => {
  calls.manualOnly = true;
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(StallInventory, { userRole: 'admin' })));
    expect(host.querySelector<HTMLButtonElement>('.estStart')!.disabled).toBe(true)
    expect(host.textContent).toContain('不能混用估算')
    expect(calls.commit).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('button[data-action="finish"]')!.click());
    const dialog = host.querySelector('[role="dialog"]')!;
    await act(async () => Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === '確定送出')!.click());
    const params = calls.commit.mock.calls[0][0] as { recordSnap: { lines: Record<string, { remain: string }> } };
    expect(params.recordSnap.lines.s01.remain).toBe('20');
    expect(params.recordSnap.lines.s02.remain).toBe('25');
  } finally { await act(async () => root.unmount()); host.remove(); alert.mockRestore(); }
});

it('requires a second explicit acknowledgement before estimated quantities can be committed', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(StallInventory, { userRole: 'admin' })));
    await act(async()=>host.querySelector<HTMLButtonElement>('.estStart')!.click())
    expect(host.querySelector('.estItems')?.textContent).toContain('米血')
    expect(calls.commit).not.toHaveBeenCalled()
    await act(async()=>host.querySelector<HTMLButtonElement>('.estActions button:last-child')!.click())
    expect(calls.commit).not.toHaveBeenCalled()
    const complete = host.querySelector<HTMLButtonElement>('button[data-action="finish"]')!;
    await act(async () => complete.click());
    let dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('估算品項：2 項');
    expect(dialog.textContent).toContain('米血');
    const submit = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === '確定以估算送出')!;
    expect(submit.disabled).toBe(false); expect(calls.commit).not.toHaveBeenCalled()
    const cancel = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === '取消')!;
    await act(async () => cancel.click());
    await act(async () => complete.click());
    dialog = host.querySelector('[role="dialog"]')!;
    expect(calls.commit).not.toHaveBeenCalled()
    await act(async () => Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === '確定以估算送出')!.click());
    expect(calls.commit).toHaveBeenCalledTimes(1);
    const params = calls.commit.mock.calls[0][0] as unknown as { allowRevenueEstimation: boolean; recordSnap: { lines: Record<string, { remain: string; remainSource: string }> } };
    expect(params.allowRevenueEstimation).toBe(true);
    expect(params.recordSnap.lines.s01.remainSource).toBe('estimated');
    expect(params.recordSnap.lines.s02.remainSource).toBe('estimated');
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('blocks completion if a physical zero is entered after enabling estimation', async () => {
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(StallInventory, { userRole: 'admin' })));
    const click=async(q:string)=>act(async()=>document.querySelector<HTMLButtonElement>(q)!.click())
    await click('.estStart')
    await click('.estActions button:last-child')
    await click('.thumbLaunch')
    await click('.thumbLine button+button')
    await click('.whenGrid button')
    expect(document.querySelector('.thumbLine')!.textContent).toContain('剩 0')
    await click('.thumbHead button')
    expect(host.querySelector<HTMLButtonElement>('.estStart')!.disabled).toBe(true)
    await click('[data-action=finish]')
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(calls.commit).not.toHaveBeenCalled()
  } finally { await act(async () => root.unmount()); host.remove(); alert.mockRestore(); }
});

