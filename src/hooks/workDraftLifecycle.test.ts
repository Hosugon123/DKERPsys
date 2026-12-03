import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { usePersistWorkDraft, useRestoreWorkDraft } from './useWorkDraft';
import { getWorkDraftOwnerKey, loadWorkDraft, saveWorkDraft } from '../lib/workDraftStorage';

afterEach(() => { sessionStorage.clear(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('does not reinterpret a new live draft as mount-time recovery on subsequent renders', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); const root = createRoot(host);
  const seen: unknown[] = [];
  function Probe({ tick }: { tick: number }) {
    const restored = useRestoreWorkDraft<{ qty: number }>('read-once');
    seen.push(restored);
    return createElement('span', null, tick);
  }
  try {
    await act(async () => root.render(createElement(Probe, { tick: 0 })));
    saveWorkDraft('read-once', { qty: 18 });
    await act(async () => root.render(createElement(Probe, { tick: 1 })));
    expect(seen.every(value => value === undefined)).toBe(true);
    expect(loadWorkDraft('read-once')).toEqual({ qty: 18 });
  } finally { await act(async () => root.unmount()); }
});

it('restores the same saved draft during StrictMode initialization without deleting it in render', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); const root = createRoot(host);
  saveWorkDraft('strict-recovery', { qty: 18 });
  const seen: unknown[] = [];
  function Probe() {
    const restored = useRestoreWorkDraft<{ qty: number }>('strict-recovery');
    seen.push(restored);
    expect(loadWorkDraft('strict-recovery')).toEqual({ qty: 18 });
    return null;
  }
  try {
    await act(async () => root.render(createElement(StrictMode, null, createElement(Probe))));
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every(value => JSON.stringify(value) === '{"qty":18}')).toBe(true);
  } finally { await act(async () => root.unmount()); }
});

it('flushes the newest draft on pagehide before the debounce timer has run', async () => {
  vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); const root = createRoot(host);
  function Probe({ qty }: { qty: number }) {
    usePersistWorkDraft('background-recovery', { qty }, true);
    return null;
  }
  try {
    await act(async () => root.render(createElement(Probe, { qty: 18 })));
    await act(async () => root.render(createElement(Probe, { qty: 23 })));
    window.dispatchEvent(new Event('pagehide'));
    expect(loadWorkDraft('background-recovery')).toEqual({ qty: 23 });
  } finally { await act(async () => root.unmount()); }
});

it('keeps delayed unmount saves assigned to the account that opened the editor', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.setItem('dongshan_session_v1', '{"userId":"A","loginId":"A","role":"franchisee"}');
  const ownerA = getWorkDraftOwnerKey();
  const host = document.createElement('div'); const root = createRoot(host);
  function Probe() { usePersistWorkDraft('procurement', { qty: 18 }, true); return null; }
  await act(async () => root.render(createElement(Probe)));
  localStorage.setItem('dongshan_session_v1', '{"userId":"B","loginId":"B","role":"franchisee"}');
  await act(async () => root.unmount());
  expect(loadWorkDraft('procurement')).toBeNull();
  expect(loadWorkDraft('procurement', undefined, ownerA)).toEqual({ qty: 18 });
});
