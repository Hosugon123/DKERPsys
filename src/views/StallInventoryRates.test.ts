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
    listUncountedCompletedProcurementOrdersForSession: () => [],
  };
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it('preserves a counted rate and refuses to mix in revenue estimates in the live form', async () => {
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(StallInventory, { userRole: 'admin' })));
    const remain = host.querySelector<HTMLInputElement>('[aria-label="黑輪 剩餘貨量"]')!;
    expect(remain.value).toBe('20');
    expect(remain.closest('tr')!.textContent).toContain('20.00%');
    const estimate = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('用實收估算剩餘'))!;
    const optIn = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .find(input => input.closest('label')?.textContent?.includes('以實收估算未盤點品項'))!;
    expect(optIn.checked).toBe(false);
    expect(estimate.disabled).toBe(true);
    await act(async () => estimate.click());
    expect(host.querySelector<HTMLInputElement>('[aria-label="米血 剩餘貨量"]')!.value).toBe('');
    await act(async () => optIn.click());
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('不能使用營業額推估'));
    expect(optIn.checked).toBe(false);
    expect(estimate.disabled).toBe(true);
    await act(async () => estimate.click());
    expect(remain.value).toBe('20');
    expect(remain.closest('tr')!.textContent).toContain('20.00%');
    expect(remain.closest('tr')!.textContent).not.toContain('估算 20.00%');
    const uncounted = host.querySelector<HTMLInputElement>('[aria-label="米血 剩餘貨量"]')!;
    expect(uncounted.closest('tr')!.textContent).not.toContain('估算 ');
    expect(uncounted.value).toBe('');
    expect(remain.value).toBe('20');
    await act(async () => root.render(null));
    await act(async () => root.render(createElement(StallInventory, { userRole: 'admin' })));
    expect(Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .find(input => input.closest('label')?.textContent?.includes('以實收估算未盤點品項'))!.checked).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    alert.mockRestore();
  }
});
