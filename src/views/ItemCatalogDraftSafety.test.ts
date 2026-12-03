import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import ItemCatalogSettings from './ItemCatalogSettings';
import { loadWorkDraft, WORK_DRAFT_IDS } from '../lib/workDraftStorage';
const calls = vi.hoisted(() => ({ save: vi.fn(async (_id: string, _patch: unknown) => {}),
  load: vi.fn(async () => ({ version: 2, overrides: {}, hiddenBaseIds: [], customItems: [] })),
}));
vi.mock('../services/apiService', () => ({ products: { catalog: {
  loadUserCatalogState: calls.load,
  setSupplyItemOverride: calls.save, clearSupplyItemOverride: vi.fn(async () => {}),
} } }));
vi.mock('../lib/supplyCatalog', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/supplyCatalog')>();
  const items = [actual.getSupplyItem('s01')!, actual.getSupplyItem('s02')!];
  return { ...actual, getAllSupplyItems: () => items };
});
afterEach(() => {
  localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.useRealTimers();
  calls.save.mockReset(); calls.save.mockResolvedValue(undefined);
  calls.load.mockReset(); calls.load.mockResolvedValue({ version: 2, overrides: {}, hiddenBaseIds: [], customItems: [] });
});
function setValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
async function mount() {
  vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  await act(async () => root.render(createElement(ItemCatalogSettings, { embedded: true })));
  const price = () => host.querySelectorAll<HTMLInputElement>('tbody tr input')[1];
  const search = () => host.querySelector<HTMLInputElement>('input[placeholder="搜尋編號或品名"]')!;
  return { host, root, price, search };
}

it('updates the recovery draft after repeated edits to an already-dirty row', async () => {
  const { host, root, price } = await mount();
  try {
    await act(async () => setValue(price(), '12'));
    await act(async () => vi.advanceTimersByTimeAsync(450));
    await act(async () => setValue(price(), '13'));
    await act(async () => vi.advanceTimersByTimeAsync(450));
    const draft = loadWorkDraft<{ snapshots: Record<string, { price: string }> }>(WORK_DRAFT_IDS.itemCatalogDeferred)!;
    expect(draft.snapshots.s01.price).toBe('13');
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('preserves edited prices when search hides and remounts rows, and saves hidden dirty rows', async () => {
  const { host, root, price, search } = await mount();
  try {
    await act(async () => setValue(price(), '12.5'));
    await act(async () => setValue(search(), '米血'));
    await act(async () => vi.advanceTimersByTimeAsync(450));
    const draft = loadWorkDraft<{ snapshots: Record<string, { price: string }> }>(WORK_DRAFT_IDS.itemCatalogDeferred)!;
    expect(draft.snapshots.s01.price).toBe('12.5');
    await act(async () => setValue(search(), ''));
    expect(price().value).toBe('12.5');
    await act(async () => setValue(search(), '米血'));
    await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim() === '儲存')!.click());
    expect(calls.save).toHaveBeenCalledWith('s01', expect.objectContaining({ pricePerPiece: 12.5 }));
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('locks catalog fields and duplicate saves until a pending write finishes', async () => {
  let finish!: () => void;
  calls.save.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const { host, root, price } = await mount();
  try {
    await act(async () => setValue(price(), '12.5'));
    const button = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim() === '儲存')!;
    await act(async () => { button.click(); button.click(); });
    expect(calls.save).toHaveBeenCalledTimes(1);
    expect(price().matches(':disabled')).toBe(true);
    await act(async () => finish());
    expect(price().matches(':disabled')).toBe(false);
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('does not continue an old account catalog write after its awaited state read returns', async () => {
  const { host, root, price } = await mount();
  let finish!: (value: { version: number; overrides: {}; hiddenBaseIds: never[]; customItems: never[] }) => void;
  try {
    calls.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => setValue(price(), '12.5'));
    await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim() === '儲存')!.click());
    localStorage.setItem('dongshan_session_v1', '{"userId":"B","loginId":"B","role":"franchisee"}');
    await act(async () => finish({ version: 2, overrides: {}, hiddenBaseIds: [], customItems: [] }));
    expect(calls.save).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('登入帳號或店鋪已變更');
  } finally { await act(async () => root.unmount()); host.remove(); }
});
