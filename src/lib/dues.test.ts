import {expect,it} from 'vitest'
import {dues,dueRow} from './dues'
function row(day:string,id:string,store='A'){
 return dueRow({id,totalAmount:12.34,status:'已完成',createdAt:'2026-12-'+day+':00+08:00'},store,store)
}
it('groups same day, midnight to 30 minutes and keeps scopes separate',()=>{
 const a=dues([row('22T00:01','3'),row('21T23:30','2'),row('21T17:00','1'),row('21T17:00','4','B')])
 expect(a).toHaveLength(2)
 expect(a[0].current?.sum).toBe(2468)
 expect(a[0].next?.sum).toBe(1234)
 expect(dues([row('22T00:00','3'),row('21T23:30','2')])[0].current?.sum).toBe(2468)
})
it('retains the opening batch until collected, including after reload',()=>{
 const a=[row('16T12:00','a'),row('18T12:00','b'),row('22T12:00','c'),row('24T12:00','d')]
 expect(dues(a)[0].current?.orders[0].id).toBe('b')
 a[1].receipt={at:'2026-12-22T10:00:00Z',by:'hq',cents:1234}
 const s=dues(JSON.parse(JSON.stringify(a)))[0]
 expect(s.current?.orders[0].id).toBe('c')
 expect(s.next?.orders[0].id).toBe('d')
 expect(s.received).toBe(1234)
})
it('excludes cancelled rows and never rebills paid amounts after an edit',()=>{
 const a=row('22T09:00','x')
 a.receipt={at:'2026-12-22T10:00:00Z',by:'hq',cents:1200}
 const s=dues([a,{...row('22T09:10','y'),cancel:true}])[0]
 expect(s.changed).toBe(true)
 expect(s.current).toBeUndefined()
})
import {ensureAuthBootstrap,writeSession} from './authSession'
import {listSystemUsers,createSystemUser} from './systemUsersStorage'
import {appendProcurementOrderEntry,updateOrderStatusInEitherStore,loadOrderHistory,markBatchReceived,resolveOrderDataScopeId} from './orderHistoryStorage'
import {BASE_SUPPLY_ITEMS} from './supplyCatalog'
import {stamp} from './dues'
import {mergeOrderLikeRecord} from './bundleRecordMerge'
it('allows only HQ, revalidates the sum and keeps the receipt on stale merge',()=>{
 localStorage.clear()
 ensureAuthBootstrap()
 const admin=listSystemUsers().find(u=>u.role==='admin')!
 const shop=createSystemUser({loginId:'test987',role:'franchisee',name:'加盟測試',employeeOrgType:'hq',email:'test987@example.invalid',phone:'0900000000',storeLabel:'測試店',orderStoreCode:'987'})
 const use=(u:typeof admin)=>writeSession({role:u.role,userId:u.id,loginId:u.loginId!})
 use(shop)
 const x=BASE_SUPPLY_ITEMS[0]
 const id=appendProcurementOrderEntry({lines:[{productId:x.id,name:x.name,qty:4,unit:x.orderUnit,unitPrice:20}],actorRole:'franchisee',totalAmount:80,orderDateYmd:'2026-12-25'})
 use(admin)
 updateOrderStatusInEitherStore(id,'已完成')
 use(shop)
 const read=()=>loadOrderHistory().find(o=>o.id===id)!
 const old=read(),key=resolveOrderDataScopeId(old)!
 const token=stamp(dues([dueRow(old,key,'店')])[0].current!)
 expect(()=>markBatchReceived(key,token)).toThrow()
 use(admin)
 expect(()=>markBatchReceived(key,'stale')).toThrow()
 markBatchReceived(key,token)
 expect(()=>markBatchReceived(key,token)).toThrow()
 use(shop)
 expect(read().receipt?.cents).toBe(8000)
 expect(mergeOrderLikeRecord(read(),{...old,updatedAt:'2099-01-01T00:00:00Z'}).receipt?.cents).toBe(8000)
})
