import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import StallInventory from './StallInventory';

vi.mock('../lib/stallInventoryStorage', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/stallInventoryStorage')>();
  return {
    ...actual,
    loadDay: () => ({
      lines: {
        s01: { out: '100', remain: '20', remainSource: 'counted' },
        s02: { out: '100', remain: '' },
      },
      actualRevenue: '1000', revenueGapAmount: '0', updatedAt: '',
    }),
    listUncountedCompletedProcurementOrdersForSession: () => [{id:'rates',scopeId:'scope:hq',orderDateYmd:'2026-11-20',createdAt:'2026-11-20T00:00:00Z',status:'已完成'}],
  };
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it('preserves manual counts and refuses to mix in revenue estimates in the live form', async () => {
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(StallInventory, { userRole: 'admin' })));

    const estimate=host.querySelector<HTMLButtonElement>('.estStart')!
    expect(estimate.disabled).toBe(true)
    await act(async()=>estimate.click())
    expect(host.querySelector('.estSheet')).toBeNull()
    await act(async()=>host.querySelector<HTMLButtonElement>('.manualEntry')!.click())
    const rows=document.querySelectorAll('.manualRow')
    expect(rows[0].textContent).toContain('已盤')
    expect(rows[0].textContent).toContain('20')
    expect(rows[1].textContent).toContain('未盤')
    expect(rows[0].textContent).not.toContain('%')
    await act(async()=>root.render(null))
    await act(async()=>root.render(createElement(StallInventory,{userRole:'admin'})))
    expect(host.querySelector<HTMLButtonElement>('.estStart')!.disabled).toBe(true)
  } finally {
    await act(async () => root.unmount());
    host.remove();
    alert.mockRestore();
  }
});

