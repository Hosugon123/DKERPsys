import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Orders from './Orders';

const calls=vi.hoisted(()=>({apply:vi.fn(),remove:vi.fn()}));
vi.mock('../lib/dataScope',async original=>({...await original<typeof import('../lib/dataScope')>(),getDataScopeContext:()=>({role:'admin',userId:'admin-1',scopeId:'scope:hq',isAdmin:true})}));
vi.mock('../services/apiService',async original=>{
  const actual=await original<typeof import('../services/apiService')>();
  return {...actual,orders:{...actual.orders,
    loadOrderHistory:async()=>JSON.parse(localStorage.getItem('dongshan_order_history_v1')??'[]'),
    loadFranchiseManagementOrders:async()=>[],
    listOrdersWithStallCountCompleted:async()=>JSON.parse(localStorage.getItem('dongshan_order_history_v1')??'[]').filter((row:{stallCountCompletedAt?:string})=>row.stallCountCompletedAt),
    applyProcurementDeductionBasisAfterSubmit:calls.apply,removeProcurementDeductionBasisFromOrder:calls.remove}};
});
beforeEach(()=>{localStorage.clear();sessionStorage.clear();calls.apply.mockReset();calls.remove.mockReset();vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);});
afterEach(()=>vi.unstubAllGlobals());
async function fixture(attached=false) {
  const date=(offset:number)=>{const d=new Date();d.setDate(d.getDate()+offset);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
  const basic={source:'procurement',status:'待出貨',scopeId:'scope:hq',actorRole:'admin',actorUserId:'admin-1',storeLabel:'直營店',totalAmount:10,payableAmount:10,itemCount:5,lines:[{productId:'s01',name:'黑輪',qty:5,unitPrice:2,unit:'片'}]};
  localStorage.setItem('dongshan_order_history_v1',JSON.stringify([
    {...basic,id:'child',createdAt:`${date(0)}T08:00:00Z`,updatedAt:`${date(0)}T08:00:00Z`,orderDateYmd:date(0),...(attached?{procurementDeductionBasisOrderIds:['source'],procurementDeductionAppliedQtyByBasisOrderId:{source:{s01:10}},procurementAdditiveCarryBasisOrderIds:['source']}:{})},
    {...basic,id:'source',createdAt:`${date(-1)}T08:00:00Z`,updatedAt:`${date(-1)}T20:00:00Z`,orderDateYmd:date(-1),status:'已完成',stallCountBasisYmd:date(-1),stallCountCompletedAt:`${date(-1)}T20:00:00Z`,stallCountSnapshot:{lines:{s01:{out:'20',remain:'10'}},updatedAt:`${date(-1)}T20:00:00Z`}},
  ]));
  localStorage.setItem('dongshan_franchise_mgmt_orders_v1','[]');
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  await act(async()=>root.render(createElement(Orders,{userRole:'admin'})));
  const click=async(text:string)=>{const button=Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.includes(text));expect(button,`missing ${text}`).toBeTruthy();await act(async()=>button!.click());};
  await act(async () => host.querySelector<HTMLButtonElement>('.orderTile')!.click());
  return {host,root,click};
}
it('releases the carry modal after a rejected save and allows retry with the same selection',async()=>{
  calls.apply.mockRejectedValue(new Error('測試同步失敗'));
  const {host,root,click}=await fixture();
  try {
    await click('帶入／追加剩餘');await click('確認帶入剩餘');
    expect(host.textContent).toContain('測試同步失敗');
    const confirm=Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.trim()==='確認帶入剩餘')!;
    expect(confirm.disabled).toBe(false);
    calls.apply.mockResolvedValue({ok:false,reason:'basis_not_found'});
    await act(async()=>confirm.click());expect(calls.apply).toHaveBeenCalledTimes(2);
  } finally {await act(async()=>root.unmount());host.remove();}
});
it('shows a clear detach failure rather than silently ignoring it',async()=>{
  calls.remove.mockRejectedValue(new Error('來源無法核對'));
  const {host,root,click}=await fixture(true);
  try {await click('抽離 source');expect(host.querySelector('[role="alert"]')?.textContent).toContain('來源無法核對');}
  finally {await act(async()=>root.unmount());host.remove();}
});
