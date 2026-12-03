import { beforeEach, expect, it, vi } from 'vitest';
import { appendAccountingLedgerEntry, removeAccountingLedgerEntry } from './accountingLedgerStorage';
import { buildProcurementLedgerDraftInput } from './procurementLedgerDraft';

const state = vi.hoisted(() => ({ scopeId: 'scope:hq' }));
vi.mock('./dataScope', async (original) => ({
  ...await original<typeof import('./dataScope')>(),
  getDataScopeContext: () => ({ role: 'admin', userId: 'owner', scopeId: state.scopeId }),
  resolveAccountingLedgerScopeId: () => state.scopeId,
}));
beforeEach(() => { localStorage.clear(); state.scopeId = 'scope:hq'; });

const draft = () => buildProcurementLedgerDraftInput({
  lines: [], payableAmount: 500, orderDateYmd: '2026-12-03', orderId: 'order-1',
})!;

it('keeps one automatic entry across retry, storage reload and changed retry amounts', () => {
  const first = appendAccountingLedgerEntry(draft());
  localStorage.setItem('dongshan_accounting_ledger_v1', localStorage.getItem('dongshan_accounting_ledger_v1')! + ' ');
  const retried = appendAccountingLedgerEntry({ ...draft(), amount: 600 });
  expect(retried.id).toBe(first.id);
  expect(retried.amount).toBe(500);
  const store = JSON.parse(localStorage.getItem('dongshan_accounting_ledger_v1')!);
  expect(store.byScope['scope:hq']).toHaveLength(1);
});

it('uses the same identity for independent devices and keeps different stores separate', () => {
  const first = appendAccountingLedgerEntry(draft());
  localStorage.clear();
  expect(appendAccountingLedgerEntry(draft()).id).toBe(first.id);
  state.scopeId = 'scope:franchisee:other';
  expect(appendAccountingLedgerEntry(draft()).id).not.toBe(first.id);
});

it('does not resurrect a deliberately deleted automatic entry on retry', () => {
  const first = appendAccountingLedgerEntry(draft());
  expect(removeAccountingLedgerEntry(first.id)).toBe(true);
  expect(() => appendAccountingLedgerEntry(draft())).toThrow('自動記帳已刪除');
});

it('still permits independent manual entries with identical values', () => {
  const { procurementOrderId: _, ...manual } = draft();
  expect(appendAccountingLedgerEntry(manual).id).not.toBe(appendAccountingLedgerEntry(manual).id);
});
