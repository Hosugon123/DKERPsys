import { afterEach, expect, it, vi } from 'vitest';
vi.mock('./storageMode', () => ({
  getStorageMode: () => 'remote', getApiBaseUrl: () => '/api',
  getApiSyncToken: () => 'fixture-token', getAsyncStorageDelayMs: () => 0,
}));
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); vi.clearAllTimers(); vi.useRealTimers(); });

it('journals sidebar changes immediately and never uploads stale catalog prices as intentional edits', async () => {
  vi.useFakeTimers(); vi.resetModules();
  const { buildDongshanDataBundle } = await import('../lib/appDataBundle');
  const { saveNavOrderForRole, flushNavOrderRemoteSync } = await import('../lib/sidebarNavOrderStorage');
  const { hasPendingRemotePush, refreshRemoteBundleNow } = await import('./remoteSyncHub');
  localStorage.setItem('dongshan_user_catalog_v2', '{"new-price":4}');
  const cloud = buildDongshanDataBundle({ updatedAt: 10 });
  localStorage.setItem('dongshan_user_catalog_v2', '{"old-price":3}');
  const writes: { partialKeys: string[]; bundle: { keys: Record<string, string> } }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    if (init?.method === 'GET') return new Response(JSON.stringify({ ok: true, bundle: cloud }));
    const body = JSON.parse(String(init?.body));
    writes.push(body);
    if (body.syncedFromUpdatedAt !== cloud.updatedAt) return new Response('{}', { status: 409 });
    Object.assign(cloud.keys, body.bundle.keys); cloud.updatedAt!++;
    return new Response(JSON.stringify({ ok: true, updatedAt: cloud.updatedAt }));
  }));
  saveNavOrderForRole('admin', ['orders', 'dashboard']);
  expect(hasPendingRemotePush()).toBe(true);
  expect(await refreshRemoteBundleNow()).toBe(false);
  await flushNavOrderRemoteSync();
  expect(hasPendingRemotePush()).toBe(false);
  expect(writes.length).toBe(2);
  for (const write of writes) {
    expect(write.partialKeys).toEqual(['dongshan_sidebar_main_nav_order_v1_admin']);
    expect(Object.keys(write.bundle.keys)).toEqual(write.partialKeys);
  }
  expect(cloud.keys.dongshan_user_catalog_v2).toBe('{"new-price":4}');
  expect(cloud.keys.dongshan_sidebar_main_nav_order_v1_admin).toBe('["orders","dashboard"]');
});
