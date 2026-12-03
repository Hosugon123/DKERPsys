import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { REMOTE_FOREGROUND_REFRESH_MS, startRemoteSyncLifecycle } from './remoteSyncLifecycle';

const sync = vi.hoisted(() => ({
  pending: false, editing: false, refresh: vi.fn(async () => true), retry: vi.fn(async () => {}), flush: vi.fn(async () => {}),
}));
vi.mock('../lib/unsavedWorkGuard', () => ({ hasUnsavedWork: () => sync.editing }));
vi.mock('./remoteSyncHub', () => ({
  hasPendingRemotePush: () => sync.pending, refreshRemoteBundleNow: sync.refresh,
  retryPendingRemotePush: sync.retry, awaitRemotePushIdle: sync.flush,
}));
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks(); sync.pending = false; sync.editing = false;
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});
afterEach(() => { stop?.(); stop = undefined; vi.restoreAllMocks(); vi.useRealTimers(); });

it('updates continuously open screens and resumes immediately without a 60-second visibility throttle', async () => {
  stop = startRemoteSyncLifecycle();
  await vi.advanceTimersByTimeAsync(0);
  expect(sync.refresh).toHaveBeenCalledTimes(1);
  for (const event of ['focus', 'pageshow', 'online']) {
    window.dispatchEvent(new Event(event));
    await vi.advanceTimersByTimeAsync(0);
  }
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(0);
  expect(sync.refresh).toHaveBeenCalledTimes(5);
  await vi.advanceTimersByTimeAsync(REMOTE_FOREGROUND_REFRESH_MS);
  expect(sync.refresh).toHaveBeenCalledTimes(6);
  stop();
  await vi.advanceTimersByTimeAsync(REMOTE_FOREGROUND_REFRESH_MS);
  window.dispatchEvent(new Event('focus'));
  expect(sync.refresh).toHaveBeenCalledTimes(6);
});

it('does not poll hidden pages and flushes pending writes on backgrounding', async () => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  stop = startRemoteSyncLifecycle();
  await vi.advanceTimersByTimeAsync(REMOTE_FOREGROUND_REFRESH_MS * 2);
  expect(sync.refresh).not.toHaveBeenCalled();
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pagehide'));
  expect(sync.flush).toHaveBeenCalledTimes(2);
});

it('retries unsynced writes instead of replacing them with remote reads', async () => {
  sync.pending = true;
  stop = startRemoteSyncLifecycle();
  await vi.advanceTimersByTimeAsync(0);
  expect(sync.retry).toHaveBeenCalledTimes(1);
  expect(sync.refresh).not.toHaveBeenCalled();
});

it('coalesces simultaneous iOS resume signals and polls into one request', async () => {
  let finish!: (value: boolean) => void;
  sync.refresh.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  stop = startRemoteSyncLifecycle();
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new Event('pageshow'));
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(REMOTE_FOREGROUND_REFRESH_MS);
  expect(sync.refresh).toHaveBeenCalledTimes(1);
  finish(true);
  await vi.advanceTimersByTimeAsync(REMOTE_FOREGROUND_REFRESH_MS);
  expect(sync.refresh).toHaveBeenCalledTimes(2);
});

it('keeps polling after a rejected retry instead of leaving the lifecycle stuck', async () => {
  sync.pending = true;
  sync.retry.mockRejectedValueOnce(new Error('offline'));
  stop = startRemoteSyncLifecycle();
  await vi.advanceTimersByTimeAsync(0);
  sync.pending = false;
  await vi.advanceTimersByTimeAsync(REMOTE_FOREGROUND_REFRESH_MS);
  expect(sync.refresh).toHaveBeenCalledTimes(1);
});

it('defers automatic retry and all resume reads during editing, and catches up afterward', async () => {
  sync.pending = true; sync.editing = true;
  stop = startRemoteSyncLifecycle();
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(REMOTE_FOREGROUND_REFRESH_MS * 2);
  expect(sync.retry).not.toHaveBeenCalled();
  expect(sync.refresh).not.toHaveBeenCalled();
  sync.editing = false;
  await vi.advanceTimersByTimeAsync(REMOTE_FOREGROUND_REFRESH_MS);
  expect(sync.retry).toHaveBeenCalledTimes(1);
});
