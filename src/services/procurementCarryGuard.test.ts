// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { findCarryOverallocation } from '../../server/procurementCarryGuard.js';
const source={id:'source',updatedAt:'2026-12-01T12:00:00Z',stallCountSnapshot:{lines:{p1:{out:'20',remain:'10'}}}};
const child=(id:string,qty:number,status='待出貨')=>({id,status,procurementDeductionBasisOrderIds:['source'],procurementDeductionAppliedQtyByBasisOrderId:{source:{p1:qty}}});
const bundle=(rows:unknown[],mirror:unknown[]=[])=>({keys:{dongshan_order_history_v1:JSON.stringify(rows),dongshan_franchise_mgmt_orders_v1:JSON.stringify(mirror)}});
describe('server carry stock guard',()=>{
  it('rejects a second order from the same draft even without a carry source',()=>{
    const a={id:'a',scopeId:'scope:hq',actorUserId:'u1',procurementSubmissionId:'draft-1'};
    const b={...a,id:'b'};
    expect(findCarryOverallocation(bundle([a,b]),bundle([a]))).toMatchObject({kind:'duplicate_submission'});
    expect(findCarryOverallocation(bundle([a,{...b,scopeId:'scope:franchisee:other'}]),bundle([a]))).toBeNull();
  });
  it('rejects a second independently created order allocating already used stock',()=>{
    expect(findCarryOverallocation(bundle([source,child('a',10),child('b',10)]),bundle([source,child('a',10)]))).toMatchObject({basisId:'source',productId:'p1',allocated:20,available:10});
  });
  it('allows partial allocation up to the exact stock and does not double-count mirrored orders',()=>{
    const rows=[source,child('a',6),child('b',4)];
    expect(findCarryOverallocation(bundle(rows,rows),bundle([source,child('a',6)]))).toBeNull();
  });
  it('allows cancellation and gradual repair of historical over-allocation, not further increases',()=>{
    const cloud=bundle([source,child('a',10),child('b',10)]);
    expect(findCarryOverallocation(bundle([source,child('a',10),child('b',5)]),cloud)).toBeNull();
    expect(findCarryOverallocation(bundle([source,child('a',10),child('b',11)]),cloud)).not.toBeNull();
    expect(findCarryOverallocation(bundle([source,child('a',10),child('b',10,'已取消')]),cloud)).toBeNull();
  });
  it('does not block unrelated writes for already existing historical excess',()=>{
    const cloud=bundle([source,child('a',20)]);
    expect(findCarryOverallocation({...cloud,keys:{...cloud.keys,other:'new'}},cloud)).toBeNull();
  });
  it('uses frozen counted quantities, not a live remainder already reduced by carry',()=>{
    const counted={...source,stallCountSnapshot:{lines:{p1:{out:'20',remain:'0'}},countedLines:{p1:{out:'20',remain:'10'}}}};
    expect(findCarryOverallocation(bundle([counted,child('a',10)]),bundle([counted]))).toBeNull();
  });
});
