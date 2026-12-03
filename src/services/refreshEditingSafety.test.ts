import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./storageMode', () => ({
  getStorageMode: () => 'remote', getApiBaseUrl: () => '/api',
  getApiSyncToken: () => 'fixture-token', getAsyncStorageDelayMs: () => 0,
}));
beforeEach(() => { vi.resetModules(); localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllTimers(); vi.useRealTimers(); });

it('does not import, remount, or clear an active draft on explicit pull-to-refresh', async () => {
  const { registerUnsavedWork } = await import('../lib/unsavedWorkGuard');
  const { saveWorkDraft, loadWorkDraft, WORK_DRAFT_IDS } = await import('../lib/workDraftStorage');
  const { ensureRemoteImportDraftPolicy } = await import('../lib/remoteImportDraftPolicy');
  const { buildDongshanDataBundle, DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT } = await import('../lib/appDataBundle');
  const { refreshAppPageData, APP_PAGE_REFRESH_EVENT } = await import('../lib/appRefresh');
  ensureRemoteImportDraftPolicy();
  const draft = { orderId: 'being-edited', lines: [{ productId: 's01', qty: 123.5 }] };
  saveWorkDraft(WORK_DRAFT_IDS.ordersLineEdit, draft);
  const release = registerUnsavedWork(WORK_DRAFT_IDS.ordersLineEdit);
  const imported = vi.fn(); const remounted = vi.fn();
  window.addEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, imported);
  window.addEventListener(APP_PAGE_REFRESH_EVENT, remounted);
  const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, bundle: buildDongshanDataBundle() })));
  vi.stubGlobal('fetch', fetch);
  try {
    await refreshAppPageData({ reloadShell: true });
    expect(imported).not.toHaveBeenCalled();
    expect(remounted).not.toHaveBeenCalled();
    expect(loadWorkDraft(WORK_DRAFT_IDS.ordersLineEdit)).toEqual(draft);
  } finally {
    release();
    window.removeEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, imported);
    window.removeEventListener(APP_PAGE_REFRESH_EVENT, remounted);
  }
});

it('rechecks an active editor after a background GET resolves', async () => {
  const { registerUnsavedWork } = await import('../lib/unsavedWorkGuard');
  const { buildDongshanDataBundle, DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT } = await import('../lib/appDataBundle');
  const { refreshRemoteBundleNow } = await import('./remoteSyncHub');
  const cloud = buildDongshanDataBundle({ updatedAt: 10 });
  cloud.keys.dongshan_store_code_v1 = '"cloud"';
  localStorage.setItem('dongshan_store_code_v1', '"local"');
  let finish!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
  const imported = vi.fn();
  window.addEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, imported);
  const reading = refreshRemoteBundleNow();
  const release = registerUnsavedWork('new-form');
  try {
    finish(new Response(JSON.stringify({ ok: true, bundle: cloud })));
    expect(await reading).toBe(false);
    expect(localStorage.getItem('dongshan_store_code_v1')).toBe('"local"');
    expect(imported).not.toHaveBeenCalled();
  } finally { release(); window.removeEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, imported); }
});

it('merges a 409 retry without publishing remote changes into an active editor, then catches up after editing', async () => {
  const { registerUnsavedWork } = await import('../lib/unsavedWorkGuard');
  const { buildDongshanDataBundle, serializeDongshanDataBundle, DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT } = await import('../lib/appDataBundle');
  const { pushRemoteBundleWithAutoMerge, refreshRemoteBundleNow } = await import('./remoteSyncHub');
  const cloud = buildDongshanDataBundle({ updatedAt: 10 });
  cloud.keys.dongshan_store_code_v1 = '"other-device"';
  localStorage.setItem('dongshan_store_code_v1', '"local"');
  localStorage.setItem('dongshan_dashboard_revenue_notes_v1', '{}');
  const fetch = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 409 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, bundle: cloud })))
    .mockResolvedValueOnce(new Response('{"ok":true,"updatedAt":11}'))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, bundle: { ...cloud, updatedAt: 11 } })));
  vi.stubGlobal('fetch', fetch);
  const imported = vi.fn();
  window.addEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, imported);
  const release = registerUnsavedWork('active-form');
  try {
    await pushRemoteBundleWithAutoMerge(serializeDongshanDataBundle(), ['dongshan_dashboard_revenue_notes_v1']);
    expect(imported).not.toHaveBeenCalled();
    expect(localStorage.getItem('dongshan_store_code_v1')).toBe('"local"');
  } finally { release(); window.removeEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, imported); }
  expect(await refreshRemoteBundleNow()).toBe(true);
  expect(localStorage.getItem('dongshan_store_code_v1')).toBe('"other-device"');
  // The write receipt is not proof that all remote data was applied locally.
  expect(fetch.mock.calls[3][1].headers['If-None-Match']).toBeUndefined();
});

it('retains another device order through a second write before a deferred import can be applied', async () => {
  const { registerUnsavedWork } = await import('../lib/unsavedWorkGuard');
  const { buildDongshanDataBundle, serializeDongshanDataBundle } = await import('../lib/appDataBundle');
  const { pushRemoteBundleWithAutoMerge, refreshRemoteBundleNow } = await import('./remoteSyncHub');
  const row = (id: string, qty: number) => ({ id, createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-02T00:00:00Z', status: '待出貨', totalAmount: qty * 4,
    lines: [{ productId: 's01', name: '黑輪', qty, unitPrice: 4, unit: '片' }] });
  const cloud = buildDongshanDataBundle({ updatedAt: 10 });
  cloud.keys.dongshan_order_history_v1 = JSON.stringify([row('other-store-order', 80)]);
  localStorage.setItem('dongshan_order_history_v1', JSON.stringify([row('local-order', 50)]));
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    if (init?.method === 'GET') return new Response(JSON.stringify({ ok: true, bundle: cloud }));
    const body = JSON.parse(String(init?.body));
    if (body.syncedFromUpdatedAt !== cloud.updatedAt) return new Response('{}', { status: 409 });
    Object.assign(cloud.keys, body.bundle.keys);
    cloud.updatedAt!++;
    return new Response(JSON.stringify({ ok: true, updatedAt: cloud.updatedAt }));
  }));
  const release = registerUnsavedWork('still-editing');
  try {
    await pushRemoteBundleWithAutoMerge(serializeDongshanDataBundle(), ['dongshan_order_history_v1']);
    expect(localStorage.getItem('dongshan_order_history_v1')).not.toContain('other-store-order');
    localStorage.setItem('dongshan_order_history_v1', JSON.stringify([{
      ...row('local-order', 51), updatedAt: '2026-12-02T01:00:00Z',
      lines: [{ ...row('local-order', 51).lines[0], updatedAt: '2026-12-02T01:00:00Z' }],
    }]));
    await pushRemoteBundleWithAutoMerge(serializeDongshanDataBundle(), ['dongshan_order_history_v1']);
    const uploaded = JSON.parse(cloud.keys.dongshan_order_history_v1!);
    expect(uploaded.map((r: { id: string }) => r.id).sort()).toEqual(['local-order', 'other-store-order']);
    expect(uploaded.find((r: { id: string }) => r.id === 'local-order').lines[0].qty).toBe(51);
  } finally { release(); }
  expect(await refreshRemoteBundleNow()).toBe(true);
  expect(localStorage.getItem('dongshan_order_history_v1')).toContain('other-store-order');
});
