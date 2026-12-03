import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Procurement from './Procurement';
import { getWorkDraftOwnerKey, loadWorkDraft, saveWorkDraft, WORK_DRAFT_IDS } from '../lib/workDraftStorage';

const state=vi.hoisted(()=>({ctx:{role:'admin',userId:'owner-a',scopeId:'scope:hq',isAdmin:true},append:vi.fn(),ledger:vi.fn()}));
vi.mock('../lib/dataScope',async original=>({...await original<typeof import('../lib/dataScope')>(),getDataScopeContext:()=>state.ctx}));
vi.mock('../services/apiService',async original=>{
  const actual=await original<typeof import('../services/apiService')>();
  return {...actual,orders:{...actual.orders,listOrdersWithStallCountCompleted:async()=>[],appendProcurementOrderEntry:state.append},procurementFavorites:{...actual.procurementFavorites,list:async()=>[]},ledger:{...actual.ledger,append:state.ledger}};
});
beforeEach(()=>{
  localStorage.clear();sessionStorage.clear();state.ctx={role:'admin',userId:'owner-a',scopeId:'scope:hq',isAdmin:true};
  state.append.mockReset();state.ledger.mockReset();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:()=>{},removeEventListener:()=>{}}));
});
afterEach(()=>vi.unstubAllGlobals());
async function fixture(openConfirm=true) {
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host);
  await act(async()=>root.render(createElement(Procurement,{userRole:'admin'})));
  const input=host.querySelector<HTMLInputElement>('input[aria-label^="百頁 數量"]')!;
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'5');input.dispatchEvent(new Event('input',{bubbles:true}));});
  if(openConfirm) await act(async()=>host.querySelector<HTMLButtonElement>('button[aria-label="送出訂單"]')!.click());
  const confirm=Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='確定送出')!;
  return {host,root,confirm};
}
it('submits only one order when the confirmation receives two clicks before React commits',async()=>{
  let resolve!:(id:string)=>void;state.append.mockImplementation(()=>new Promise<string>(done=>{resolve=done;}));
  const {host,root,confirm}=await fixture();
  try {
    await act(async()=>{confirm.click();confirm.click();});
    expect(state.append).toHaveBeenCalledTimes(1);
  } finally {await act(async()=>resolve?.('order-a'));await act(async()=>root.unmount());host.remove();}
});
it('starts interactive without a page-wide fieldset or inert lock',async()=>{
  const {host,root}=await fixture(false);
  try {
    expect(host.querySelector('fieldset')).toBeNull();
    expect(host.querySelector('[inert]')).toBeNull();
    expect(host.querySelector('[aria-busy="false"]')).not.toBeNull();
    const plus=host.querySelector<HTMLButtonElement>('button[aria-label="百頁 加一"]')!;
    await act(async()=>plus.click());
    expect(host.querySelector<HTMLInputElement>('input[aria-label^="百頁 數量"]')!.value).toBe('6');
  } finally {await act(async()=>root.unmount());host.remove();}
});
it('releases the temporary interaction lock after a failed submission and keeps entered quantities',async()=>{
  let reject!:(error:Error)=>void;
  state.append.mockImplementation(()=>new Promise<string>((_,fail)=>{reject=fail;}));
  const {host,root,confirm}=await fixture();
  try {
    await act(async()=>confirm.click());
    expect(host.querySelector('[inert]')).not.toBeNull();
    await act(async()=>reject(new Error('Test save failure')));
    expect(host.querySelector('[inert]')).toBeNull();
    expect(host.textContent).toContain('Test save failure');
    await act(async()=>host.querySelector<HTMLButtonElement>('button[aria-label="百頁 加一"]')!.click());
    expect(host.querySelector<HTMLInputElement>('input[aria-label^="百頁 數量"]')!.value).toBe('6');
  } finally {await act(async()=>root.unmount());host.remove();}
});
it('refuses an old confirmation after the account changes before React replaces the screen',async()=>{
  state.append.mockResolvedValue('wrong-owner-order');
  const {host,root,confirm}=await fixture();
  try {
    state.ctx={role:'franchisee',userId:'owner-b',scopeId:'scope:franchisee:owner-b',isAdmin:false};
    await act(async()=>confirm.click());
    expect(state.append).not.toHaveBeenCalled();
    expect(host.textContent).toContain('登入帳號或店鋪已切換');
  } finally {await act(async()=>root.unmount());host.remove();}
});
it('does not clear another login draft or charge its ledger after an in-flight submission resolves',async()=>{
  let resolve!:(id:string)=>void;state.append.mockImplementation(()=>new Promise<string>(done=>{resolve=done;}));
  const {host,root,confirm}=await fixture();
  try {
    const ledgerCheckbox=document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async()=>ledgerCheckbox.click());
    await act(async()=>confirm.click());
    const originalOwner=getWorkDraftOwnerKey();
    state.ctx={role:'franchisee',userId:'owner-b',scopeId:'scope:franchisee:owner-b',isAdmin:false};
    await act(async()=>root.unmount());
    const draft={cart:{s01:77},newOrderDateYmd:'2026-12-04'};
    saveWorkDraft(WORK_DRAFT_IDS.procurement,draft);
    await act(async()=>resolve('order-a'));
    expect(loadWorkDraft(WORK_DRAFT_IDS.procurement)).toEqual(draft);
    expect(state.ledger).not.toHaveBeenCalled();
    expect(loadWorkDraft(WORK_DRAFT_IDS.procurement,undefined,originalOwner)).toBeNull();
  } finally {await act(async()=>root.unmount());host.remove();}
});
it('does not clear a newer draft for the same account after the original screen unmounts',async()=>{
  let resolve!:(id:string)=>void;state.append.mockImplementation(()=>new Promise<string>(done=>{resolve=done;}));
  const {host,root,confirm}=await fixture();
  try {
    await act(async()=>confirm.click());
    expect(host.querySelector('[aria-busy="true"]')!.hasAttribute('inert')).toBe(true);
    await act(async()=>root.unmount());
    const newer={cart:{s01:77},newOrderDateYmd:'2026-12-04'};
    saveWorkDraft(WORK_DRAFT_IDS.procurement,newer);
    await act(async()=>resolve('order-a'));
    expect(loadWorkDraft(WORK_DRAFT_IDS.procurement)).toEqual(newer);
  } finally {host.remove();}
});
it('requires quantity review for old pre-deduction drafts and keeps that requirement after another reload',async()=>{
  saveWorkDraft(WORK_DRAFT_IDS.procurement,{cart:{s01:18},qtyInputDraft:{},stallBasisOrderId:'old-basis',newOrderDateYmd:'2026-12-04',referenceWeekdayIdx:3,referenceMode:'lastWeek'});
  const first=await fixture(false);
  await act(async()=>first.root.unmount());first.host.remove();
  const {host,root}=await fixture(false);
  try {
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="送出訂單"]')!.disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('舊版叫貨草稿');
    await act(async()=>host.querySelector<HTMLInputElement>('input[aria-label="已核對工廠補貨量"]')!.click());
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="送出訂單"]')!.disabled).toBe(false);
  } finally {await act(async()=>root.unmount());host.remove();}
});
