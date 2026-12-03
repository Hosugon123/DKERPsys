import { afterEach, expect, it, vi } from 'vitest';
import { clearWorkDraftIfMatches, loadWorkDraft, saveWorkDraft } from './workDraftStorage';
import { USER_ERROR_REPORTED_EVENT, type UserErrorReport } from './userErrorReport';
afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); });

it('reports a blocked draft write instead of silently claiming data was backed up', () => {
  const events: UserErrorReport[] = [];
  const listener = (event: Event) => events.push((event as CustomEvent<UserErrorReport>).detail);
  window.addEventListener(USER_ERROR_REPORTED_EVENT, listener);
  const setter = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
  try {
    expect(saveWorkDraft('quota-fixture', { qty: 18 })).toBe(false);
    expect(saveWorkDraft('quota-fixture', { qty: 19 })).toBe(false);
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('草稿備份未完成');
    expect(events[0].message).toContain('不要清除網站資料');
    setter.mockRestore();
    expect(saveWorkDraft('quota-fixture', { qty: 20 })).toBe(true);
    expect(loadWorkDraft('quota-fixture')).toEqual({ qty: 20 });
  } finally { setter.mockRestore(); window.removeEventListener(USER_ERROR_REPORTED_EVENT, listener); }
});

it('does not erase a newer draft while consuming an older restored snapshot', () => {
  saveWorkDraft('late-flush', { qty: 18 });
  const restored = loadWorkDraft('late-flush');
  saveWorkDraft('late-flush', { qty: 23 });
  clearWorkDraftIfMatches('late-flush', restored);
  expect(loadWorkDraft('late-flush')).toEqual({ qty: 23 });
  clearWorkDraftIfMatches('late-flush', { qty: 23 });
  expect(loadWorkDraft('late-flush')).toBeNull();
});
