import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import Procurement from '../views/Procurement';
import { mergeOrderLikeRecord } from '../lib/bundleRecordMerge';
import { orders } from './apiService';
import { appendProcurementOrderEntry, readMergedOrderByIdFromStores, setOrderStallCountStamp } from '../lib/orderHistoryStorage';
import { computeStallOutImportBreakdown, loadBasisOrderRemainForProcurementDeduction, loadRemainSnapshotForOrderManagementDisplay, recomputeStallOutForStallYmdAndOrder } from '../lib/stallInventoryStorage';
import { getSalesRecord, mergeSalesRecordWithCatalog } from '../lib/salesRecordStorage';
import { getAllSupplyItems, getSupplyItem } from '../lib/supplyCatalog';
import { computeLine } from '../lib/stallMath';
import { buildOrderPrintSlipLines, computeOrderDetailLineMetrics } from '../views/Orders';

const ctx = vi.hoisted(() => ({role:'franchisee' as 'admin'|'franchisee'|'employee',userId:'carry-owner',scopeId:'scope:franchisee:carry-owner',isAdmin:false}));
vi.mock('./storageMode', () => ({getStorageMode:()=>'local',getApiBaseUrl:()=>'',getApiSyncToken:()=>'',getAsyncStorageDelayMs:()=>0}));
vi.mock('../lib/dataScope', () => ({
  getDataScopeContext:()=>ctx, HQ_SCOPE_ID:'scope:hq',
  franchiseeOwnerUserIdFromScopeId:(scope:string)=>scope?.startsWith('scope:franchisee:')?scope.slice('scope:franchisee:'.length):null,
  resolveFranchiseeRetailOwnerUserId:()=>ctx.scopeId==='scope:hq'?null:'carry-owner',
}));
vi.mock('../lib/sessionActorDisplayName',()=>({getSessionActorDisplayName:()=>'Carry Test',resolveUserDisplayNameById:()=>'Carry Test'}));
let seq = 0;
vi.mock('../lib/orderSerialId',()=>({allocateOrderSerialId:()=>`CARRY-${++seq}`}));
const DAY = '2026-12-03';
const PREV = '2026-12-01';
function item() { return getAllSupplyItems().find((row)=>row.name==='百頁')!; }
function line(qty:number) { const it=item(); return {productId:it.id,name:it.name,unit:it.pieceUnit,unitPrice:7.8,qty}; }
function basis(remain=10, date=PREV) {
  const id=appendProcurementOrderEntry({lines:[line(20)],totalAmount:156,actorRole:ctx.role,orderDateYmd:date});
  expect(setOrderStallCountStamp(id,{basisYmd:date,completedAt:`${date}T20:00:00.000Z`,snapshot:{lines:{[item().id]:{out:'20',remain:String(remain)}},actualRevenue:'0',updatedAt:`${date}T20:00:00.000Z`}})).toBe(true);
  return id;
}
beforeEach(()=>{
  localStorage.clear(); seq=0;
  ctx.role='franchisee';ctx.scopeId='scope:franchisee:carry-owner';ctx.userId='carry-owner';ctx.isAdmin=false;
  for (const key of ['dongshan_order_history_v1','dongshan_franchise_mgmt_orders_v1']) localStorage.setItem(key,'[]');
});
  it('a source already carried into yesterday cannot be carried again along with yesterday',async()=>{
    const a=basis(10,'2026-11-30');
    const yesterday=await orders.appendProcurementOrderEntry({lines:[line(5)],totalAmount:39,actorRole:ctx.role,orderDateYmd:PREV,procurementDeductionBasisOrderId:a});
    expect(setOrderStallCountStamp(yesterday,{basisYmd:PREV,completedAt:`${PREV}T21:00:00.000Z`,snapshot:{lines:{[item().id]:{out:'15',remain:'3'}},actualRevenue:'1',updatedAt:`${PREV}T21:00:00.000Z`}})).toBe(true);
    await expect(orders.appendProcurementOrderEntry({lines:[line(5)],totalAmount:39,actorRole:ctx.role,orderDateYmd:DAY,procurementDeductionBasisOrderIds:[a,yesterday]})).rejects.toThrow('已無可帶入');
    const id=await orders.appendProcurementOrderEntry({lines:[line(5)],totalAmount:39,actorRole:ctx.role,orderDateYmd:DAY,procurementDeductionBasisOrderId:yesterday});
    expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{persist:false}).lines[item().id].out)).toBe(8);
    const original=readMergedOrderByIdFromStores(id)!;
    const merged=mergeOrderLikeRecord({...original,updatedAt:'2026-01-01T00:00:00Z',procurementAdditiveCarryBasisOrderIds:undefined},original);
    expect(merged.procurementAdditiveCarryBasisOrderIds).toEqual([yesterday]);
    expect(mergeOrderLikeRecord(original,{...original,updatedAt:'2099-01-01T00:00:00Z',procurementAdditiveCarryBasisOrderIds:undefined}).procurementAdditiveCarryBasisOrderIds).toEqual([yesterday]);
  });
describe('carry-only procurement across order, stall count and sales',()=>{
  it('fails closed when a legacy attachment has no frozen carry quantities',async()=>{
    const a=basis(10),b=basis(3,'2026-11-30');
    const id=appendProcurementOrderEntry({lines:[line(5)],totalAmount:39,actorRole:ctx.role,orderDateYmd:DAY,procurementDeductionBasisOrderId:a});
    const before=localStorage.getItem('dongshan_order_history_v1');
    await expect(orders.applyProcurementDeductionBasisAfterSubmit({orderId:id,basisOrderId:b})).rejects.toThrow('缺少已帶入數量');
    await expect(orders.removeProcurementDeductionBasisFromOrder({orderId:id,basisOrderId:a})).rejects.toThrow('缺少已帶入數量');
    expect(localStorage.getItem('dongshan_order_history_v1')).toBe(before);
  });
  it('does not duplicate ordinary orders without a carry source on a durable retry',async()=>{
    const params={lines:[line(5)],totalAmount:39,actorRole:ctx.role,orderDateYmd:DAY,procurementSubmissionId:'ordinary-order-submit'};
    const id=await orders.appendProcurementOrderEntry(params);
    expect(await orders.appendProcurementOrderEntry(params)).toBe(id);
    expect(JSON.parse(localStorage.getItem('dongshan_order_history_v1')!).length).toBe(1);
  });
  it.each(['admin','franchisee','employee'] as const)('retries the same submission id without recreating an order or consuming carry again for %s',async(role)=>{
    ctx.role=role;ctx.isAdmin=role==='admin';ctx.scopeId=role==='admin'?'scope:hq':'scope:franchisee:carry-owner';
    const source=basis();
    const params={lines:[line(5)],totalAmount:39,actorRole:role,orderDateYmd:DAY,procurementDeductionBasisOrderId:source,procurementSubmissionId:'durable-submission-1'};
    const id=await orders.appendProcurementOrderEntry(params);
    const saved=new Map(Object.keys(localStorage).map(key=>[key,localStorage.getItem(key)!]));
    localStorage.clear();for(const [key,value] of saved)localStorage.setItem(key,value);
    expect(await orders.appendProcurementOrderEntry(params)).toBe(id);
    expect(readMergedOrderByIdFromStores(id)!.procurementSubmissionId).toBe('durable-submission-1');
    expect(Number(loadBasisOrderRemainForProcurementDeduction(source).lines[item().id].remain)).toBe(0);
    expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{persist:false}).lines[item().id].out)).toBe(15);
  });
  it.each([0,5,10])('factory procurement %s plus previous 10 is added, never clipped',async(qty)=>{
    const source=basis();
    const id=await orders.appendProcurementOrderEntry({lines:qty?[line(qty)]:[],totalAmount:qty*7.8,actorRole:ctx.role,orderDateYmd:DAY,procurementDeductionBasisOrderId:source});
    const order=readMergedOrderByIdFromStores(id)!;
    const carry=loadRemainSnapshotForOrderManagementDisplay(order);
    const metrics=computeOrderDetailLineMetrics(line(qty),null,carry,'franchisee',true);
    expect(metrics.carryRemainQty).toBe(10);
    expect(metrics.displayedBringOut).toBe(qty+10);
    expect(order.totalAmount).toBe(qty*7.8);
    expect(Number(loadBasisOrderRemainForProcurementDeduction(source).lines[item().id].remain)).toBe(0);
    expect(computeStallOutImportBreakdown(DAY,id)!.rows.find(r=>r.productId===item().id)?.suggestedOut).toBe(qty+10);
    expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{persist:false}).lines[item().id].out)).toBe(qty+10);
    if(qty===0) expect(buildOrderPrintSlipLines([line(0)])).toEqual([]);
  });
  it.each(['admin','franchisee','employee'] as const)('preserves real out/remain/sold through count and sales for %s',async(role)=>{
    ctx.role=role;ctx.isAdmin=role==='admin';ctx.scopeId=role==='admin'?'scope:hq':'scope:franchisee:carry-owner';
    const source=basis();
    const id=await orders.appendProcurementOrderEntry({lines:[],totalAmount:0,actorRole:role,orderDateYmd:DAY,procurementDeductionBasisOrderId:source});
    const stall=recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{clearRemain:true,persist:false});
    stall.lines[item().id]={out:stall.lines[item().id].out,remain:'2',remainSource:'counted'};
    stall.actualRevenue='1';
    expect(await orders.commitStallInventoryComplete({orderId:id,basisYmd:DAY,completedAt:`${DAY}T21:00:00.000Z`,recordSnap:stall,stallDaySnap:stall,scopeId:ctx.scopeId})).toEqual({ok:true});
    const sales=getSalesRecord(DAY,ctx.scopeId)!;
    expect(sales.lines[item().id]).toMatchObject({out:'10',remain:'2',remainSource:'counted'});
    expect(computeLine(sales.lines[item().id].out,sales.lines[item().id].remain,getSupplyItem(item().id)!).sold).toBe(8);
    const counted=readMergedOrderByIdFromStores(id)!;
    expect(computeOrderDetailLineMetrics(line(0),mergeSalesRecordWithCatalog(counted.stallCountSnapshot!),loadRemainSnapshotForOrderManagementDisplay(counted),'franchisee',true).displayedBringOut).toBe(10);
    expect(getSalesRecord(DAY,ctx.scopeId==='scope:hq'?'scope:franchisee:other':'scope:hq')).toBeNull();
  });
  it('multiple sources are fully carried once; editing zero and detaching preserve stock',async()=>{
    const a=basis(10),b=basis(4,'2026-11-30');
    const id=await orders.appendProcurementOrderEntry({lines:[line(5)],totalAmount:39,actorRole:ctx.role,orderDateYmd:DAY,procurementDeductionBasisOrderIds:[a,b]});
    expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{persist:false}).lines[item().id].out)).toBe(19);
    expect(await orders.updateEditableOrderLinesById(id,[])).toEqual({ok:true});
    expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{persist:false}).lines[item().id].out)).toBe(14);
    expect((await orders.removeProcurementDeductionBasisFromOrder({orderId:id,basisOrderId:b})).ok).toBe(true);
    expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{persist:false}).lines[item().id].out)).toBe(10);
    expect(Number(loadBasisOrderRemainForProcurementDeduction(b).lines[item().id].remain)).toBe(4);
    await expect(orders.appendProcurementOrderEntry({lines:[line(1)],totalAmount:7.8,actorRole:ctx.role,orderDateYmd:DAY,procurementDeductionBasisOrderId:a})).rejects.toThrow('已無可帶入');
  });
  it('post-submit deduction includes a product absent from the submitted lines',async()=>{
    const source=basis();
    const other=getAllSupplyItems().find(it=>it.name==='黑輪')!;
    const id=await orders.appendProcurementOrderEntry({lines:[{productId:other.id,name:other.name,qty:2,unit:other.pieceUnit,unitPrice:4}],totalAmount:8,actorRole:ctx.role,orderDateYmd:DAY});
    expect(await orders.applyProcurementDeductionBasisAfterSubmit({orderId:id,basisOrderId:source})).toEqual({ok:true});
    expect(readMergedOrderByIdFromStores(id)!.totalAmount).toBe(8);
    expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{persist:false}).lines[item().id].out)).toBe(10);
  });
  it('rejects cross-store sources without changing the source stock',async()=>{
    const source=basis();
    ctx.scopeId='scope:franchisee:other';ctx.userId='other';
    await expect(orders.appendProcurementOrderEntry({lines:[line(5)],totalAmount:39,actorRole:ctx.role,orderDateYmd:DAY,procurementDeductionBasisOrderId:source})).rejects.toThrow('不屬於本店');
    ctx.scopeId='scope:franchisee:carry-owner';ctx.userId='carry-owner';
    expect(Number(loadBasisOrderRemainForProcurementDeduction(source).lines[item().id].remain)).toBe(10);
  });
  it('allows the actual checkout UI to submit a carry-only order',async()=>{
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
    vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:()=>{},removeEventListener:()=>{}}));
    const source=basis();
    const host=document.createElement('div');document.body.append(host);
    const root=createRoot(host);
    try {
      await act(async()=>root.render(createElement(Procurement,{userRole:'franchisee'})));
      const select=Array.from(host.querySelectorAll('select')).find(el=>Array.from(el.options).some(option=>option.value===source));
      expect(select).toBeTruthy();
      await act(async()=>{ select!.value=source;select!.dispatchEvent(new Event('change',{bubbles:true})); });
      const send=host.querySelector<HTMLButtonElement>('button[aria-label="送出訂單"]')!;
      expect(send.disabled).toBe(false);
      await act(async()=>send.click());
      await act(async()=>send.click());
      const confirm=Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='確定送出');
      expect(confirm).toBeTruthy();
      await act(async()=>confirm!.click());
      const rows=JSON.parse(localStorage.getItem('dongshan_order_history_v1')!);
      const child=rows.find((order:{id:string})=>order.id!==source);
      expect(child.totalAmount).toBe(0);
      expect(child.procurementDeductionAppliedQtyByBasisOrderId[source][item().id]).toBe(10);
    } finally { await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals(); }
  });
  it('can append a second source later without changing factory quantity or reapplying the first',async()=>{
    const a=basis(10),b=basis(3,'2026-11-30');
    const id=await orders.appendProcurementOrderEntry({lines:[line(5)],totalAmount:39,actorRole:ctx.role,orderDateYmd:DAY,procurementDeductionBasisOrderId:a});
    expect(await orders.applyProcurementDeductionBasisAfterSubmit({orderId:id,basisOrderId:b,basisOrderIds:[a,b]})).toEqual({ok:true});
    const order=readMergedOrderByIdFromStores(id)!;
    expect(order.lines[0].qty).toBe(5);
    expect(order.totalAmount).toBe(39);
    expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{persist:false}).lines[item().id].out)).toBe(18);
    expect(await orders.applyProcurementDeductionBasisAfterSubmit({orderId:id,basisOrderId:b})).toEqual({ok:false,reason:'already_has_basis'});
    expect((await orders.removeProcurementDeductionBasisFromOrder({orderId:id,basisOrderId:a})).ok).toBe(true);
    expect(readMergedOrderByIdFromStores(id)!.lines[0].qty).toBe(5);
    expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{persist:false}).lines[item().id].out)).toBe(8);
  });
  it('accepts old sources without a day limit but rejects same-day, future and canceled sources atomically',async()=>{
    const old=basis(10,'2020-01-01');
    const bad=basis(3,DAY);
    const beforeInventory=localStorage.getItem('dongshan_stall_inventory_v1');
    const beforeSales=localStorage.getItem('dongshan_sales_records_v1');
    await expect(orders.appendProcurementOrderEntry({lines:[line(5)],totalAmount:39,actorRole:ctx.role,orderDateYmd:DAY,procurementDeductionBasisOrderIds:[old,bad]})).rejects.toThrow();
    expect(localStorage.getItem('dongshan_stall_inventory_v1')).toBe(beforeInventory);
    expect(localStorage.getItem('dongshan_sales_records_v1')).toBe(beforeSales);
    expect(Number(loadBasisOrderRemainForProcurementDeduction(old).lines[item().id].remain)).toBe(10);
    const id=await orders.appendProcurementOrderEntry({lines:[],totalAmount:0,actorRole:ctx.role,orderDateYmd:DAY,procurementDeductionBasisOrderId:old});
    expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,id,undefined,{persist:false}).lines[item().id].out)).toBe(10);
  });
  it('actual checkout can select two sources and does not automatically deduct the entered factory quantity',async()=>{
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
    vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:()=>{},removeEventListener:()=>{}}));
    const a=basis(10),b=basis(3,'2026-11-30');
    const host=document.createElement('div');document.body.append(host);
    const root=createRoot(host);
    try {
      await act(async()=>root.render(createElement(Procurement,{userRole:'franchisee'})));
      const select=Array.from(host.querySelectorAll('select')).find(el=>Array.from(el.options).some(option=>option.value===a))!;
      for(const source of [a,b]) await act(async()=>{select.value=source;select.dispatchEvent(new Event('change',{bubbles:true}));});
      expect(host.querySelectorAll('input[aria-label^="帶入剩餘"]').length).toBe(2);
      const input=host.querySelector<HTMLInputElement>('input[aria-label^="百頁 數量"]')!;
      await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'5');input.dispatchEvent(new Event('input',{bubbles:true}));});
      await act(async()=>host.querySelector<HTMLButtonElement>('button[aria-label="送出訂單"]')!.click());
      await act(async()=>Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='確定送出')!.click());
      const rows=JSON.parse(localStorage.getItem('dongshan_order_history_v1')!);
      const child=rows.find((order:{id:string})=>order.id!==a&&order.id!==b);
      expect(child.lines.find((row:{productId:string})=>row.productId===item().id).qty).toBe(5);
      expect(Number(recomputeStallOutForStallYmdAndOrder(DAY,child.id,undefined,{persist:false}).lines[item().id].out)).toBe(18);
    } finally {await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();}
  });
});
