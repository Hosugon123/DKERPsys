import {it,expect,beforeEach} from 'vitest'
import {createElement,act} from 'react'
import {createRoot} from 'react-dom/client'
import {ensureAuthBootstrap,writeSession} from './lib/authSession'
import {listSystemUsers,createSystemUser} from './lib/systemUsersStorage'
import {appendProcurementOrderEntry,updateOrderStatusInEitherStore,loadOrderHistory} from './lib/orderHistoryStorage'
import {BASE_SUPPLY_ITEMS} from './lib/supplyCatalog'
import Orders from './views/Orders'
import Receive from './Receive'

beforeEach(()=>{
 localStorage.clear()
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}}})
 window.matchMedia=(()=>({matches:false,addEventListener(){},removeEventListener(){}})) as any
 ensureAuthBootstrap()
})
function fixture(){
 const admin=listSystemUsers().find(u=>u.role==='admin')!
 const shop=createSystemUser({loginId:'check985',role:'franchisee',name:'加盟測試',employeeOrgType:'hq',email:'check@example.invalid',phone:'0900000000',storeLabel:'測試店',orderStoreCode:'985'})
 const use=(u:typeof admin)=>writeSession({role:u.role,userId:u.id,loginId:u.loginId!})
 for(const u of [admin,shop]){
   use(u)
   for(const day of ['2025-01-02','2025-01-03','2025-01-04']){
    const lines=BASE_SUPPLY_ITEMS.slice(0,3).map(x=>({productId:x.id,name:x.name,qty:4,unit:x.orderUnit,unitPrice:x.pricePerPiece}))
    const id=appendProcurementOrderEntry({lines,actorRole:u.role,totalAmount:lines.reduce((a,x)=>a+x.qty*x.unitPrice,0),orderDateYmd:day})
    if(day.endsWith('03'))updateOrderStatusInEitherStore(id,'已完成')
    if(day.endsWith('04'))updateOrderStatusInEitherStore(id,'已取消')
   }
 }
 return {admin,shop,use}
}
async function mount(role:'admin'|'franchisee'){
 const box=document.createElement('div');document.body.append(box)
 const root=createRoot(box)
 await act(async()=>root.render(createElement(Orders,{userRole:role})))
 const click=async(s:string,i=0)=>{await act(async()=>box.querySelectorAll<HTMLElement>(s)[i].click())}
 return {box,click,close:async()=>{await act(async()=>root.unmount());box.remove()}}
}
it('admin has combined checklist and inline accordion with saved density',async()=>{
 const {use,admin}=fixture();use(admin)
 const {box,click,close}=await mount('admin')
 expect(box.querySelectorAll('.verify thead th')).toHaveLength(4)
 await click('.verify input')
 await click('.listMode button')
 await click('.orderTile.slim')
 expect(box.querySelector('.inlineOrder')?.textContent).toContain('訂單品項明細')
 expect(box.querySelector('.receive')).toBeNull()
 await click('.closeOrder')
 expect(box.querySelector('.inlineOrder')).toBeNull()
 await close()
 const again=await mount('admin')
 expect(again.box.querySelector('.verify input:checked')).toBeTruthy()
 expect(again.box.querySelector('.slim')).toBeTruthy()
 await again.close()
})
it('franchise sees only own pending and shipped orders, per-order checks do not mutate orders',async()=>{
 fixture()
 const before=loadOrderHistory()
 const {box,click,close}=await mount('franchisee')
 expect(box.querySelectorAll('.orderTile')).toHaveLength(2)
 expect(box.querySelector('.verify')).toBeNull()
 await click('.orderTile')
 await click('.receive summary')
 await click('.receive label')
 expect(box.querySelectorAll('.receive input:checked')).toHaveLength(1)
 await click('.orderTile',1)
 expect(box.querySelectorAll('.receive input:checked')).toHaveLength(0)
 await click('.orderTile')
 expect(box.querySelectorAll('.receive input:checked')).toHaveLength(1)
 await click('.receiveTools button',1)
 expect(box.querySelectorAll('.receive input:checked')).toHaveLength(0)
 await click('.orderTabs button',2)
 await click('.orderTile')
 expect(box.querySelector('.receive')).toBeNull()
 expect(loadOrderHistory()).toEqual(before)
 await close()
})
it('changed quantities require rechecking',async()=>{
 fixture()
 const box=document.createElement('div'),root=createRoot(box)
 const render=(qty:number)=>act(async()=>root.render(createElement(Receive,{id:'one',lines:[{productId:'a',unit:'份',name:'黑輪',qty}]})))
 await render(2);await act(async()=>box.querySelector('input')!.click())
 expect(box.querySelector('input')!.checked).toBe(true)
 await render(3);expect(box.querySelector('input')!.checked).toBe(false)
 await act(async()=>root.unmount())
})
