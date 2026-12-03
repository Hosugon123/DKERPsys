import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./storageMode', () => ({
  getStorageMode: () => 'remote', getApiBaseUrl: () => '/api',
  getApiSyncToken: () => 'fixture-token', getAsyncStorageDelayMs: () => 0,
}));

const KEY = 'dongshan_store_code_v1';
const JOURNAL = 'dongshan_pending_sync_keys_v1';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function cloud(updatedAt: number, value: string | null = 'cloud') {
  return {
    bundleVersion: 1, app: 'dongshan-ya-to', exportedAt: '', updatedAt,
    format: 'dongshan-localStorage-snapshot-v1',
    keys: value === null ? {} : { [KEY]: JSON.stringify(value) },
  };
}

const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('remote initialization race safety', () => {
  it('shares one flight across initialization and retries and locks writes immediately', async () => {
    const get = deferred<Response>();
    const fetch = vi.fn(() => get.promise);
    vi.stubGlobal('fetch', fetch);
    const hub = await import('./remoteSyncHub');
    const first = hub.initRemoteSyncOnAppLoad();
    expect(hub.isRemoteSyncLocked()).toBe(true);
    expect(hub.initRemoteSyncOnAppLoad()).toBe(first);
    const retry = hub.retryPendingRemotePush();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    get.resolve(response({ ok: true, bundle: cloud(20) }));
    await Promise.all([first, retry]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(KEY)).toBe('"cloud"');
    expect(hub.isRemoteSyncLocked()).toBe(false);
  });

  it('publishes the flight before status listeners can reenter initialization', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({ ok: true, bundle: cloud(20) })));
    const hub = await import('./remoteSyncHub');
    let joined: Promise<void> | undefined;
    const listener = () => { joined = hub.initRemoteSyncOnAppLoad(); };
    window.addEventListener(hub.REMOTE_SYNC_STATUS_EVENT, listener, { once: true });
    try {
      const first = hub.initRemoteSyncOnAppLoad();
      await first;
      expect(joined).toBe(first);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(hub.REMOTE_SYNC_STATUS_EVENT, listener);
    }
  });

  it('keeps the shared flight until legacy pending recovery is acknowledged', async () => {
    localStorage.setItem(KEY, '"pending-local"');
    localStorage.setItem(JOURNAL, JSON.stringify([KEY]));
    const put = deferred<Response>();
    const fetch = vi.fn((_url: unknown, init?: RequestInit) => init?.method === 'GET'
      ? Promise.resolve(response({ ok: true, bundle: cloud(20) })) : put.promise);
    vi.stubGlobal('fetch', fetch);
    const hub = await import('./remoteSyncHub');
    const first = hub.initRemoteSyncOnAppLoad();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(hub.isRemoteSyncLocked()).toBe(false);
    expect(hub.initRemoteSyncOnAppLoad()).toBe(first);
    let retryDone = false;
    const retry = hub.retryPendingRemotePush().then(() => { retryDone = true; });
    await Promise.resolve();
    expect(retryDone).toBe(false);
    expect(localStorage.getItem(JOURNAL)).not.toBeNull();
    put.resolve(response({ ok: true, updatedAt: 30 }));
    await Promise.all([first, retry]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(KEY)).toBe('"pending-local"');
    expect(localStorage.getItem(JOURNAL)).toBeNull();
  });

  it('releases a failed flight so a later retry can recover', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementation(async () => response({ ok: true, bundle: cloud(20) }));
    vi.stubGlobal('fetch', fetch);
    const hub = await import('./remoteSyncHub');
    await hub.initRemoteSyncOnAppLoad();
    expect(hub.isRemoteSyncLocked()).toBe(true);
    await hub.retryPendingRemotePush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(hub.isRemoteSyncLocked()).toBe(false);
    expect(hub.getRemoteSyncStatus()).toBe('ok');
  });

  it.each(['old-cloud', null])('rejects stale initialization (%s) after a newer PUT receipt', async value => {
    const get = deferred<Response>();
    const fetch = vi.fn((_url: unknown, init?: RequestInit) => init?.method === 'GET'
      ? get.promise : Promise.resolve(response({ ok: true, updatedAt: 30 })));
    vi.stubGlobal('fetch', fetch);
    const hub = await import('./remoteSyncHub');
    const { serializeDongshanDataBundle } = await import('../lib/appDataBundle');
    const first = hub.initRemoteSyncOnAppLoad();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    localStorage.setItem(KEY, '"saved-30"');
    await hub.pushRemoteBundle(serializeDongshanDataBundle(), [KEY]);
    // A pending recovery marker must not be consumed by a rejected old GET.
    localStorage.setItem(JOURNAL, JSON.stringify({ [KEY]: 'newer-generation' }));
    get.resolve(response({ ok: true, bundle: cloud(10, value) }));
    await first;
    expect(localStorage.getItem(KEY)).toBe('"saved-30"');
    expect(localStorage.getItem(JOURNAL)).toBe(JSON.stringify({ [KEY]: 'newer-generation' }));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(hub.getRemoteSyncStatus()).toBe('version_conflict');
    expect(hub.isRemoteSyncLocked()).toBe(true);

    fetch.mockImplementation(async (_url, init) => init?.method === 'GET'
      ? response({ ok: true, bundle: cloud(30, 'saved-30') })
      : response({ ok: true, updatedAt: 31 }));
    await hub.retryPendingRemotePush();
    expect(hub.isRemoteSyncLocked()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe('"saved-30"');
    expect(localStorage.getItem(JOURNAL)).toBeNull();
  });
});
