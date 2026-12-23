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
import Dashboard from './views/Dashboard'
import {setOrderStallCountStamp} from './lib/orderHistoryStorage'
it('franchise sales in dashboard only include this owner, with no store selector',async()=>{
 const {shop,admin,use}=fixture()
 const other=createSystemUser({loginId:'check986',role:'franchisee',name:'另一店',employeeOrgType:'hq',email:'other@example.invalid',phone:'0900000001',storeLabel:'另一家店',orderStoreCode:'986'})
 use(other)
 const lines=[{productId:BASE_SUPPLY_ITEMS[0].id,name:BASE_SUPPLY_ITEMS[0].name,qty:4,unit:'份' as const,unitPrice:50}]
 const oid=appendProcurementOrderEntry({lines,actorRole:'franchisee',totalAmount:200,orderDateYmd:'2025-01-03'})
 updateOrderStatusInEitherStore(oid,'已完成')
 setOrderStallCountStamp(oid,{snapshot:{actualRevenue:'97531',updatedAt:new Date().toISOString(),lines:{[lines[0].productId]:{out:'50',remain:'4'}}},basisYmd:'2025-01-03',completedAt:new Date().toISOString()})
 const stamp=(actual:string)=>{
   const o=loadOrderHistory().find(x=>x.status==='已完成'&&x.actorUserId===(actual==='13579'?shop.id:admin.id))
   if(!o)return
   const snapshot={actualRevenue:actual,updatedAt:new Date().toISOString(),lines:Object.fromEntries(o.lines.map(l=>[l.productId,{out:'5',remain:'1'}]))}
   setOrderStallCountStamp(o.id,{snapshot,basisYmd:'2025-01-03',completedAt:snapshot.updatedAt})
 }
 use(admin);stamp('86420');use(shop);stamp('13579')
 const box=document.createElement('div');document.body.append(box)
 const root=createRoot(box)
 await act(async()=>root.render(createElement(Dashboard,{userRole:'franchisee'})))
 await act(async()=>[...box.querySelectorAll('summary')].find(b=>b.textContent==='本店銷售數據')!.click())
 const report=box.querySelector('.ds')!
 await act(async()=>report.querySelector<HTMLButtonElement>('.query')!.click())
 expect(report.querySelector('select[aria-label="店舖"]')).toBeNull()
 await act(async()=>[...report.querySelectorAll('button')].find(b=>b.textContent==='全部')!.click())
 expect(report.textContent).not.toContain('97,531')
 expect(report.textContent).not.toContain('86,420')
 expect(report.textContent).toContain('13,579')
 expect(report.textContent).not.toContain('水門')
 await act(async()=>[...report.querySelectorAll('button')].find(b=>b.textContent==='日報')!.click())
 expect(report.querySelector('details')?.textContent).toContain('總帶出15售出12剩餘3剩餘率20.0%')
 await act(async()=>root.unmount())
})
for(const role of ['admin','franchisee'] as const)it(role+' previews before confirming a single two-unit shortage',async()=>{
 HTMLDialogElement.prototype.showModal=function(){this.open=true}
 HTMLDialogElement.prototype.close=function(){this.open=false}
 const {use,admin,shop}=fixture()
 if(role==='admin')use(admin)
 const {box,click,close}=await mount(role)
 if(role==='franchisee')await click('.orderTile')
 await click('.adjustBtn')
 if(role==='admin'){
  expect(box.querySelectorAll('.pickChoice')).toHaveLength(2)
  const opts=[...box.querySelectorAll('.pickChoice')]
  await click('.pickChoice',opts.findIndex(c=>c.textContent?.includes('測試店')))
 }
 const prior=box.querySelector('.pickPanel')!.textContent!
 await click('.stepPick button')
 expect(box.querySelector('.pickPanel')!.textContent).toContain('4 → 2')
 expect(box.querySelector('.pickPanel')!.textContent).not.toEqual(prior)
 await click('.commitPick')
 await act(async()=>{await new Promise(r=>setTimeout(r,100))})
 expect(box.querySelector('[role=alert]')?.textContent).toBeFalsy()
 expect(box.querySelector('.pickPanel')).toBeNull()
 use(shop)
 const changed=loadOrderHistory().filter(o=>o.lines.some(l=>l.qty===2))
 expect(changed).toHaveLength(1)
 expect(changed[0].totalAmount).toBeCloseTo(changed[0].lines.reduce((t,l)=>t+l.qty*l.unitPrice,0))
 await close()
})
import {prepareAdjustment} from './AdjustPick'
import {updateEditableOrderLinesById} from './lib/orderHistoryStorage'
it('rejects stale quantity previews and locked or canceled orders',()=>{
 fixture()
 const order=loadOrderHistory().find(x=>x.status==='待出貨')!
 const choice={order,index:0,store:'測試店'}
 expect(prepareAdjustment(choice,2).lines[0].qty).toBe(2)
 updateEditableOrderLinesById(order.id,order.lines.map((l,i)=>i?l:{...l,qty:9}))
 expect(()=>prepareAdjustment(choice,2)).toThrow()
 const shipped=loadOrderHistory().find(x=>x.status==='已完成')!
 setOrderStallCountStamp(shipped.id,{snapshot:{lines:{},actualRevenue:'500',updatedAt:new Date().toISOString()},basisYmd:'2025-01-03',completedAt:new Date().toISOString()})
 for(const o of loadOrderHistory().filter(x=>x.status!=='待出貨')){
  expect(()=>prepareAdjustment({...choice,order:o},2)).toThrow()
 }
})

it('keeps the active quantity input through changes in total digits and decimal entry',async()=>{
 const {use,admin}=fixture();use(admin)
 const {box,click,close}=await mount('admin')
 await click('.orderTile')
 const edit=Array.from(box.querySelectorAll('button')).find(b=>b.textContent?.trim()==='調整貨量')!
 await act(async()=>edit.click())
 const input=box.querySelector<HTMLInputElement>('.orderQtyEdit tbody input')!
 input.focus()
 for(const value of ['','1','12','123','123.','123.25','0']){
   await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value)
    input.dispatchEvent(new Event('input',{bubbles:true}))
   })
   expect(document.activeElement).toBe(input)
   expect(input.value).toBe(value)
 }
 await close()
})
