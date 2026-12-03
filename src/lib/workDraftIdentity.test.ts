import { afterEach, expect, it } from 'vitest';
import { clearWorkDraft, getWorkDraftOwnerKey, loadWorkDraft, saveWorkDraft } from './workDraftStorage';

afterEach(() => { localStorage.clear(); sessionStorage.clear(); });
function session(id: string) {
  localStorage.setItem('dongshan_session_v1', JSON.stringify({ userId: id, loginId: id, role: 'franchisee' }));
}

it('isolates drafts by account without deleting another account recovery data', () => {
  session('A'); saveWorkDraft('procurement', { qty: 18 });
  const ownerA = getWorkDraftOwnerKey();
  session('B');
  expect(loadWorkDraft('procurement')).toBeNull();
  saveWorkDraft('procurement', { qty: 30 });
  expect(loadWorkDraft('procurement')).toEqual({ qty: 30 });
  clearWorkDraft('procurement');
  expect(loadWorkDraft('procurement', undefined, ownerA)).toEqual({ qty: 18 });
  session('A'); expect(loadWorkDraft('procurement')).toEqual({ qty: 18 });
});

it('does not assign unowned legacy drafts to a newly logged-in user', () => {
  sessionStorage.setItem('dongshan_work_draft_v1:procurement', JSON.stringify({ savedAt: Date.now(), payload: { qty: 99 } }));
  session('B');
  expect(loadWorkDraft('procurement')).toBeNull();
  expect(sessionStorage.getItem('dongshan_work_draft_v1:procurement')).toContain('99');
});

it('retains unmounted order drafts across unrelated remote-import notifications', async () => {
  const { ensureRemoteImportDraftPolicy } = await import('./remoteImportDraftPolicy');
  const { DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT } = await import('./appDataBundle');
  session('A'); saveWorkDraft('orders-line-edit', { orderId: 'fixture', qty: 18 });
  ensureRemoteImportDraftPolicy();
  window.dispatchEvent(new Event(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT));
  expect(loadWorkDraft('orders-line-edit')).toEqual({ orderId: 'fixture', qty: 18 });
});
