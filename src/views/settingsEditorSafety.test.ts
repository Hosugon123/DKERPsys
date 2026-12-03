import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import Permissions from './Permissions';
import CostStructureTable from '../components/CostStructureTable';
import { hasUnsavedWork } from '../lib/unsavedWorkGuard';

vi.mock('../services/apiService', () => ({
  accounts: { listUsers: async () => [] },
  storeSettings: { getStoreCode3: async () => '001', setStoreCode3: async () => {} },
  products: { cost: { getSnapshot: async () => ({
    columns: [{ id: 'cost', label: '成本', kind: 'currency' }],
    items: [{ id: 'fixture', name: 'Fixture', unit: '片', category: '食材', values: { cost: '4' } }],
  }), updateCostItem: async () => {} } },
}));
afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

function inputValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

it('registers account dialogs and store-code edits, then releases protection after save/unmount', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(Permissions, { userRole: 'admin', sessionLoginId: 'dk001' })));
    expect(hasUnsavedWork()).toBe(false);
    const store = host.querySelector<HTMLInputElement>('input[maxlength="3"]')!;
    expect(store).not.toBeNull();
    await act(async () => inputValue(store, '123'));
    expect(hasUnsavedWork()).toBe(true);
    await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim() === '儲存')!.click());
    expect(hasUnsavedWork()).toBe(false);
    await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('新增加盟主'))!.click());
    expect(hasUnsavedWork()).toBe(true);
  } finally { await act(async () => root.unmount()); host.remove(); }
  expect(hasUnsavedWork()).toBe(false);
});

it('protects unsaved cost cells and cost-item dialogs from background imports', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(CostStructureTable)));
    expect(hasUnsavedWork()).toBe(false);
    const cost = host.querySelector<HTMLInputElement>('input[aria-label="Fixture - 成本"]')!;
    await act(async () => inputValue(cost, '5.5'));
    expect(hasUnsavedWork()).toBe(true);
    expect(cost.value).toBe('5.5');
    await act(async () => inputValue(cost, '4'));
    expect(hasUnsavedWork()).toBe(false);
    await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('新增品項'))!.click());
    expect(hasUnsavedWork()).toBe(true);
  } finally { await act(async () => root.unmount()); host.remove(); }
  expect(hasUnsavedWork()).toBe(false);
});
