import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useUnsavedWorkBlock } from './useUnsavedWorkBlock';
import { usePersistWorkDraft } from './useWorkDraft';
import { loadWorkDraft, WORK_DRAFT_IDS } from '../lib/workDraftStorage';
import { refreshAppPageData, APP_PAGE_REFRESH_EVENT } from '../lib/appRefresh';
import { refreshRemoteBundleNow } from '../services/remoteSyncHub';
import { startRemoteSyncLifecycle, REMOTE_FOREGROUND_REFRESH_MS } from '../services/remoteSyncLifecycle';

vi.mock('../services/storageMode', () => ({
  getStorageMode: () => 'remote', getApiBaseUrl: () => '/api',
  getApiSyncToken: () => 'fixture-token', getAsyncStorageDelayMs: () => 0,
}));

function Editor({ id }: { id: string }) {
  const [value, setValue] = useState('');
  useUnsavedWorkBlock(id, value !== '');
  usePersistWorkDraft(id, { value }, value !== '');
  return createElement('div', null,
    createElement('input', { value, readOnly: true }),
    createElement('button', { onClick: () => setValue('123.5 / 9000 / 備註') }, 'fill'),
  );
}
afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it.each([WORK_DRAFT_IDS.procurement, WORK_DRAFT_IDS.ordersLineEdit,
  WORK_DRAFT_IDS.stallInventory, WORK_DRAFT_IDS.salesRecordStallEdit])(
  'preserves the mounted input, focus and recovery draft during refresh signals: %s', async id => {
    vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    let stop: (() => void) | undefined;
    const remount = vi.fn(); window.addEventListener(APP_PAGE_REFRESH_EVENT, remount);
    try {
      await act(async () => root.render(createElement(Editor, { id })));
      await act(async () => host.querySelector('button')!.click());
      await act(async () => vi.advanceTimersByTimeAsync(450));
      const input = host.querySelector('input')!;
      input.focus();
      stop = startRemoteSyncLifecycle();
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('pageshow'));
      document.dispatchEvent(new Event('visibilitychange'));
      await act(async () => vi.advanceTimersByTimeAsync(REMOTE_FOREGROUND_REFRESH_MS * 2));
      expect(await refreshRemoteBundleNow()).toBe(false);
      expect(await refreshAppPageData({ reloadShell: true })).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
      expect(remount).not.toHaveBeenCalled();
      expect(host.querySelector('input')).toBe(input);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe('123.5 / 9000 / 備註');
      expect(loadWorkDraft(id)).toEqual({ value: '123.5 / 9000 / 備註' });
    } finally {
      stop?.(); await act(async () => root.unmount()); host.remove();
      window.removeEventListener(APP_PAGE_REFRESH_EVENT, remount);
    }
  },
);
