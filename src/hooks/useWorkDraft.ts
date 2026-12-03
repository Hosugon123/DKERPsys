import { useEffect, useRef, useState } from 'react';
import { clearWorkDraft, clearWorkDraftIfMatches, getWorkDraftOwnerKey, loadWorkDraft, saveWorkDraft } from '../lib/workDraftStorage';

/** 掛載時讀取並清除草稿（僅還原一次） */
export function useRestoreWorkDraft<T>(id: string): T | undefined {
  const [owner] = useState(getWorkDraftOwnerKey);
  const [loaded] = useState(() => loadWorkDraft<T>(id, undefined, owner) ?? undefined);
  useEffect(() => {
    if (loaded !== undefined) clearWorkDraftIfMatches(id, loaded, owner);
  }, [id, loaded, owner]);
  return loaded;
}

/** active 時 debounce 寫入草稿；inactive 時清除 */
export function usePersistWorkDraft<T>(
  id: string,
  draft: T,
  active: boolean,
  debounceMs = 400,
): void {
  const [owner] = useState(getWorkDraftOwnerKey);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    if (!active) {
      clearWorkDraft(id, owner);
      return;
    }
    const timer = window.setTimeout(() => saveWorkDraft(id, draftRef.current, owner), debounceMs);
    return () => window.clearTimeout(timer);
  }, [id, draft, active, debounceMs, owner]);

  /** 切換頁面／重新整理前補寫最後一筆草稿（避免 debounce 尚未觸發就卸載） */
  useEffect(() => {
    const flush = () => {
      if (activeRef.current) saveWorkDraft(id, draftRef.current, owner);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      flush();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [id, owner]);
}

/** 自訂 debounce 寫入（例：從 ref 收集子列快照） */
export function usePersistWorkDraftEffect(
  id: string,
  active: boolean,
  save: (owner: string) => void,
  deps: readonly unknown[],
  debounceMs = 400,
): void {
  const [owner] = useState(getWorkDraftOwnerKey);
  const saveRef = useRef(save);
  saveRef.current = save;
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    const flush = () => { if (activeRef.current) saveRef.current(owner); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      flush();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [id, owner]);
  useEffect(() => {
    if (!active) {
      clearWorkDraft(id, owner);
      return;
    }
    const timer = window.setTimeout(() => saveRef.current(owner), debounceMs);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save/deps 由呼叫端控制
  }, [id, active, debounceMs, owner, ...deps]);
}
