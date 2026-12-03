import { describe, expect, it } from 'vitest';
import { mergeOrderLikeRecord, type OrderLikeForMerge } from './bundleRecordMerge';

const initial: OrderLikeForMerge = {id:'order',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z',status:'待出貨',lines:[]};
function attached(id:string,at:string,qty:number): OrderLikeForMerge {
  return {...initial,updatedAt:at,procurementDeductionBasisOrderIds:[id],procurementDeductionAppliedQtyByBasisOrderId:{[id]:{p1:qty}},procurementAdditiveCarryBasisOrderIds:[id],
    procurementCarryRevisionByBasisOrderId:{[id]:{updatedAt:at}}} as OrderLikeForMerge;
}
describe('concurrent per-source carry operations',()=>{
  it('keeps independent sources appended by different devices',()=>{
    const a=attached('A','2026-12-02T01:00:00Z',10),b=attached('B','2026-12-02T02:00:00Z',3);
    for(const merged of [mergeOrderLikeRecord(a,b),mergeOrderLikeRecord(b,a)]) {
      expect(merged.procurementDeductionBasisOrderIds?.sort()).toEqual(['A','B']);
      expect(merged.procurementDeductionAppliedQtyByBasisOrderId).toEqual({A:{p1:10},B:{p1:3}});
    }
  });
  it('does not resurrect a detached source when a stale device later changes quantities',()=>{
    const a=attached('A','2026-12-02T01:00:00Z',10);
    const removed: OrderLikeForMerge={...a,updatedAt:'2026-12-02T02:00:00Z',procurementDeductionBasisOrderIds:[],procurementDeductionAppliedQtyByBasisOrderId:{},procurementAdditiveCarryBasisOrderIds:[],
      procurementCarryRevisionByBasisOrderId:{A:{updatedAt:'2026-12-02T02:00:00Z',removed:true}}};
    const stale={...a,updatedAt:'2026-12-02T03:00:00Z'};
    expect(mergeOrderLikeRecord(removed,stale).procurementDeductionBasisOrderIds).toEqual([]);
  });
  it('keeps counted procurement quantities and sources when an uncounted stale device writes later',()=>{
    const a=attached('A','2026-12-02T01:00:00Z',10);
    const counted:OrderLikeForMerge={...a,lines:[{productId:'p1',name:'item',qty:5,unit:'份',unitPrice:2,updatedAt:'2026-12-02T01:00:00Z'}],
      stallCountCompletedAt:'2026-12-02T02:00:00Z',stallCountSnapshot:{updatedAt:'2026-12-02T02:00:00Z',lines:{p1:{out:'15',remain:'2'}}}};
    const stale:OrderLikeForMerge={...attached('B','2026-12-02T03:00:00Z',3),lines:[{productId:'p1',name:'item',qty:9,unit:'份',unitPrice:2,updatedAt:'2026-12-02T03:00:00Z'}]};
    const merged=mergeOrderLikeRecord(counted,stale);
    expect(merged.lines![0].qty).toBe(5);
    expect(merged.procurementDeductionBasisOrderIds).toEqual(['A']);
    const staleDelete={...stale,lines:[],lineDeletedAt:{p1:'2026-12-02T03:00:00Z'}};
    const restored=mergeOrderLikeRecord(counted,staleDelete);
    expect(restored.lineDeletedAt?.p1).toBeUndefined();
    expect(mergeOrderLikeRecord(restored,{...restored,updatedAt:'2026-12-02T04:00:00Z'}).lines![0].qty).toBe(5);
    const priceOnly={...stale,procurementDeductionBasisOrderIds:['A'],lines:[{...counted.lines![0],unitPrice:3,updatedAt:'2026-12-02T03:00:00Z'}]};
    expect(mergeOrderLikeRecord(counted,priceOnly).lines![0]).toMatchObject({qty:5,unitPrice:3});
  });
  it('does not crash or erase valid legacy sources because a revision entry is malformed',()=>{
    const legacy={...initial,procurementDeductionBasisOrderIds:['A'],procurementDeductionAppliedQtyByBasisOrderId:{A:{p1:10}}};
    const malformed={...legacy,procurementCarryRevisionByBasisOrderId:{A:null}} as unknown as OrderLikeForMerge;
    expect(mergeOrderLikeRecord(legacy,malformed).procurementDeductionBasisOrderIds).toEqual(['A']);
  });
});
