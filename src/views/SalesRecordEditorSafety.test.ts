import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OrderHistoryEntry, UpdateStallSnapshotResult } from '../lib/orderHistoryStorage';
import type { SalesRecordDaySnapshot } from '../lib/salesRecordStorage';
import SalesRecord from './SalesRecord';
import { loadWorkDraft, saveWorkDraft, WORK_DRAFT_IDS } from '../lib/workDraftStorage';
import { hasUnsavedWork } from '../lib/unsavedWorkGuard';

const fixture = vi.hoisted(() => ({
  stored: null as OrderHistoryEntry | null,
  revision: 1,
  list: vi.fn<() => Promise<OrderHistoryEntry[]>>(),
  save: vi.fn<(id: string, snap: SalesRecordDaySnapshot, expectedRevisionMs?: number) => Promise<UpdateStallSnapshotResult>>(),
  date: vi.fn<() => Promise<{ ok: true }>>(),
}));

vi.mock('../services/apiService', () => ({ orders: {
  listOrdersWithStallCountCompleted: fixture.list,
  updateStallCountSnapshotByOrderId: fixture.save,
  updateOrderDateYmdByOrderId: fixture.date,
} }));
vi.mock('../hooks/useSupplyCatalogItems', async () => {
  const { getSupplyItem } = await import('../lib/supplyCatalog');
  const items = [getSupplyItem('s01')!];
  return { useSupplyCatalogItems: () => items };
});
vi.mock('../lib/orderHistoryStorage', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/orderHistoryStorage')>(),
  readMergedOrderByIdFromStores: () => structuredClone(fixture.stored),
  getOrderStorageRevisionMs: () => fixture.revision,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

let host: HTMLDivElement;
let root: Root;
function button(text: string) {
  const found = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim() === text);
  expect(found, text).toBeTruthy();
  return found!;
}
function remain() {
  return host.querySelector('details .srLine span:nth-child(4)')!.textContent;
}
function updateStored(remain: string) {
  fixture.revision++;
  fixture.stored = {
    ...fixture.stored!,
    orderDateYmd: '2026-11-21',
    stallCountSnapshot: {
      ...fixture.stored!.stallCountSnapshot!,
      lines: { s01: { out: '100', remain, remainSource: 'counted' } },
    },
  };
}
async function openEditor() {
  await act(async () => root.render(createElement(SalesRecord, { userRole: 'admin' })));
  await act(async()=>{const select=host.querySelector<HTMLSelectElement>('[aria-label=日期區間]')!; select.value='9'; select.dispatchEvent(new Event('change',{bubbles:true}))})
  await act(async () => host.querySelector<HTMLButtonElement>('button.srRec')!.click());
  await act(async () => button('調整盤點').click());
  await act(async()=>document.querySelector<HTMLButtonElement>('.manual .thumbHead button')!.click())
  expect(remain()).toBe('20');
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  fixture.revision = 1;
  fixture.stored = {
    id: 'editor-order', createdAt: '2026-11-20T00:00:00Z', updatedAt: '2026-11-20T01:00:00Z',
    orderDateYmd: '2026-11-20', scopeId: 'scope:hq', source: 'procurement',
    actorRole: 'admin', storeLabel: 'Fixture', status: '已完成', totalAmount: 400, payableAmount: 400, itemCount: 100,
    lines: [{ productId: 's01', name: 'Fixture', qty: 100, unitPrice: 4, unit: 'piece' }],
    stallCountCompletedAt: '2026-11-20T02:00:00Z', stallCountBasisYmd: '2026-11-20',
    stallCountSnapshot: {
      lines: { s01: { out: '100', remain: '20', remainSource: 'counted' } },
      actualRevenue: '1000', updatedAt: '2026-11-20T02:00:00Z',
    },
  };
  fixture.list.mockReset().mockImplementation(async () => structuredClone(fixture.stored ? [fixture.stored] : []));
  fixture.save.mockReset();
  fixture.date.mockReset();
  host = document.createElement('div'); document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals();
});

it.each(['orderHistoryUpdated', 'franchiseManagementOrdersUpdated', 'dongshanDataBundleImported']) (
  'installs the current storage snapshot before the async list refresh: %s', async event => {
    await openEditor();
    const list = deferred<OrderHistoryEntry[]>();
    fixture.list.mockReturnValue(list.promise);
    updateStored('35');
    await act(async () => window.dispatchEvent(new Event(event)));
    expect(remain()).toBe('35');
    await act(async () => button('更改訂單日期').click());
    expect(host.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe('2026-11-21');
    const pending = deferred<UpdateStallSnapshotResult>();
    fixture.save.mockReturnValue(pending.promise);
    await act(async () => button('儲存盤點').click());
    expect(fixture.save.mock.calls[0][2]).toBe(fixture.revision);
    expect(fixture.save.mock.calls[0][1].lines.s01.remain).toBe('35');
    await act(async () => pending.resolve({ ok: false, reason: 'no_stamp' }));
    await act(async () => list.resolve(structuredClone([fixture.stored!])));
  },
);

it('does not acknowledge a revision with no readable snapshot', async () => {
  await openEditor();
  const list = deferred<OrderHistoryEntry[]>();
  fixture.list.mockReturnValue(list.promise);
  fixture.stored = null; fixture.revision++;
  await act(async () => window.dispatchEvent(new Event('orderHistoryUpdated')));
  await act(async () => button('儲存盤點').click());
  expect(fixture.save).not.toHaveBeenCalled();
  expect(remain()).toBe('20');
  await act(async () => list.resolve([]));
});

it('blocks a save in the same event turn as a revision refresh', async () => {
  await openEditor();
  const save = button('儲存盤點');
  updateStored('35');
  await act(async () => {
    window.dispatchEvent(new Event('orderHistoryUpdated'));
    save.click();
  });
  expect(fixture.save).not.toHaveBeenCalled();
  expect(remain()).toBe('35');
});

it('locks all editing and synchronous duplicate/exit actions until a delayed save completes', async () => {
  await openEditor();
  const pending = deferred<UpdateStallSnapshotResult>();
  fixture.save.mockReturnValue(pending.promise);
  const save = button('儲存盤點');
  const cancel = button('放棄');
  const plus=button('修改商品數量');
  await act(async () => {
    save.click(); save.click(); cancel.click(); plus.click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  expect(fixture.save).toHaveBeenCalledTimes(1);
  expect(fixture.save.mock.calls[0][2]).toBe(1);
  expect(remain()).toBe('20');
  for (const control of host.querySelectorAll('input, textarea, button')) {
    expect(control.matches(':disabled')).toBe(true);
  }
  await act(async () => {
    cancel.click(); plus.click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  expect(remain()).toBe('20');
  fixture.stored!.stallCountSnapshot = fixture.save.mock.calls[0][1];
  const list = deferred<OrderHistoryEntry[]>();
  fixture.list.mockReturnValue(list.promise);
  await act(async () => pending.resolve({ ok: true }));
  expect(button('修改商品數量').matches(':disabled')).toBe(true);
  await act(async () => list.resolve(structuredClone([fixture.stored!])));
  expect(host.textContent).not.toContain('修改商品數量');
  expect(host.querySelector('fieldset')!.disabled).toBe(false);
});

it.each(['result', 'rejection'])('unlocks and catches incoming revisions after a delayed save failure: %s', async failure => {
  await openEditor();
  const pending = deferred<UpdateStallSnapshotResult>();
  fixture.save.mockReturnValue(pending.promise);
  await act(async () => button('儲存盤點').click());
  updateStored('45');
  await act(async () => window.dispatchEvent(new Event('orderHistoryUpdated')));
  expect(remain()).toBe('20');
  await act(async () => {
    if (failure === 'result') pending.resolve({ ok: false, reason: 'no_stamp' });
    else pending.reject(new Error('fixture save failure'));
  });
  expect(remain()).toBe('45');
  expect(button('修改商品數量').matches(':disabled')).toBe(false);
  expect(fixture.save).toHaveBeenCalledTimes(1);
});

it('serializes a delayed date save with count saving and restores controls after rejection', async () => {
  await openEditor();
  await act(async () => button('更改訂單日期').click());
  const pending = deferred<{ ok: true }>();
  fixture.date.mockReturnValue(pending.promise);
  const apply = button('套用訂單日期');
  const save = button('儲存盤點');
  await act(async () => {
    apply.click(); apply.click(); save.click(); button('放棄').click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  expect(fixture.date).toHaveBeenCalledTimes(1);
  expect(fixture.save).not.toHaveBeenCalled();
  expect(button('修改商品數量').matches(':disabled')).toBe(true);
  await act(async () => pending.reject(new Error('fixture date failure')));
  expect(button('修改商品數量').matches(':disabled')).toBe(false);
  expect(host.textContent).toContain('fixture date failure');
});

it.each(['older', 'legacy', 'missing-order'])('preserves a conflicting restored draft, including after unmount: %s', async kind => {
  const draft = {
    orderId: 'editor-order', orderDateDraftYmd: '2026-11-20',
    draft: { ...fixture.stored!.stallCountSnapshot!, actualRevenue: '7654' },
    ...(kind === 'legacy' ? {} : { sourceRevisionMs: 1 }),
  };
  saveWorkDraft(WORK_DRAFT_IDS.salesRecordStallEdit, draft);
  if (kind === 'missing-order') fixture.stored = null;
  else updateStored('55');
  await act(async () => root.render(createElement(SalesRecord, { userRole: 'admin' })));
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('盤點草稿版本衝突');
  expect(host.querySelector('pre')!.textContent).toContain('7654');
  expect(host.querySelector('fieldset')!.disabled).toBe(true);
  expect(loadWorkDraft(WORK_DRAFT_IDS.salesRecordStallEdit)).toEqual(draft);
  expect(fixture.save).not.toHaveBeenCalled();
  expect(hasUnsavedWork()).toBe(true);
  await act(async () => root.render(null));
  expect(loadWorkDraft(WORK_DRAFT_IDS.salesRecordStallEdit)).toEqual(draft);
});

it('restores and submits a matching draft with its original source revision', async () => {
  const draft = {
    orderId: 'editor-order', orderDateDraftYmd: '2026-11-20', sourceRevisionMs: 1,
    draft: { ...fixture.stored!.stallCountSnapshot!, lines: { s01: { out: '100', remain: '27' } } },
  };
  saveWorkDraft(WORK_DRAFT_IDS.salesRecordStallEdit, draft);
  await act(async () => root.render(createElement(SalesRecord, { userRole: 'admin' })));
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(remain()).toBe('27');
  const pending = deferred<UpdateStallSnapshotResult>();
  fixture.save.mockReturnValue(pending.promise);
  await act(async () => button('儲存盤點').click());
  expect(fixture.save.mock.calls[0][2]).toBe(1);
  expect(fixture.save.mock.calls[0][1].lines.s01.remain).toBe('27');
  await act(async () => pending.resolve({ ok: false, reason: 'no_stamp' }));
  await act(async () => root.render(null));
  expect(loadWorkDraft<{ sourceRevisionMs: number }>(WORK_DRAFT_IDS.salesRecordStallEdit)!.sourceRevisionMs).toBe(1);
});

it('retains the edited draft after a mutation-time stale_revision rejection', async () => {
  await openEditor();
  await act(async()=>button('修改商品數量').click())
  for(const selector of ['.manualRow button+button','.manual button[aria-label="+1"]','.manual .primary','.manual .thumbHead button']){
    await act(async()=>document.querySelector<HTMLButtonElement>(selector)!.click())
  }
  const pending = deferred<UpdateStallSnapshotResult>();
  fixture.save.mockReturnValue(pending.promise);
  await act(async () => button('儲存盤點').click());
  updateStored('55');
  await act(async () => pending.resolve({ ok: false, reason: 'stale_revision' }));
  expect(remain()).toBe('21');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('盤點草稿版本衝突');
  expect(host.querySelector('fieldset')!.disabled).toBe(true);
  expect(loadWorkDraft<{ sourceRevisionMs: number; draft: SalesRecordDaySnapshot }>(WORK_DRAFT_IDS.salesRecordStallEdit))
    .toMatchObject({ sourceRevisionMs: 1, draft: { lines: { s01: { remain: '21' } } } });
  await act(async () => window.dispatchEvent(new Event('orderHistoryUpdated')));
  expect(remain()).toBe('21');
  expect(fixture.save).toHaveBeenCalledTimes(1);
});

