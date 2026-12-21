vi.mock('./lib/sidebarNavConfig',async importOriginal=>({...await importOriginal<object>(),getDefaultLandingViewForRole:()=> 'stallInventory'}))
import {it,expect,vi} from 'vitest'
import {act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {init} from './quantity.fixture'
import Stall from './App'
import {readSession} from './lib/authSession'
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}}})
window.matchMedia=(()=>({matches:false,addEventListener(){},removeEventListener(){}})) as any
window.confirm=()=>true
HTMLDialogElement.prototype.showModal=function(){this.open=true}
HTMLElement.prototype.scrollIntoView=()=>{}
const tick=async(ms:number)=>act(async()=>{await new Promise(r=>setTimeout(r,ms))})
for(const role of ['worker','shop','admin'])it(role,async()=>{
 localStorage.clear();history.replaceState({},'','/?role='+role);init()
 const host=document.createElement('div');document.body.append(host)
 const mount=async()=>{let root=createRoot(host);await act(async()=>root.render(createElement(Stall)));for(let i=0;i<15&&!document.querySelector(".thumbLaunch:not(:disabled)");i++)await tick(160);
 expect(document.querySelector(".thumb")).toBeNull()
 expect(document.querySelectorAll(".countHome [data-action=finish]")).toHaveLength(1)
 await act(async()=>document.querySelector<HTMLButtonElement>(".thumbLaunch")!.click());return root}
 let root=await mount()
 const q=(s:string)=>document.querySelector(s) as HTMLElement
 const click=async(s:string)=>act(async()=>q(s).click())
 expect(q('.thumb')).toBeTruthy()
 await click('.thumbHead button')
 const cash=q('#stallRevenue') as HTMLInputElement
 const input=async(n:string)=>act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(cash,n);cash.dispatchEvent(new Event('input',{bubbles:true}))})
 await input('1000')
 await click('.estStart')
 expect(q('.estItems')).toBeTruthy()
 await click('.estActions button')
 expect(q('.estMsg')).toBeNull()
 await click('.estStart')
 await click('.estActions button+button')
 expect(q('.estMsg').textContent).toContain('已套用')
 await input('1100')
 expect(q('.estMsg').textContent).toContain('重新確認')
 await click('.estMsg button')
 expect(q('.estMsg')).toBeNull()
 await click('.thumbLaunch')
 await click('.thumbLine button')
 for(let j=0;j<5;j++)await click('.thumbKeys button:nth-child(11)')
 expect(q('.thumbPad [role="alert"]')).toBeTruthy()
 await click('.thumbKeys button:last-child')
 await click('.thumbKeys button')
 await click('.thumbKeys button:nth-child(13)')
 await click('.thumbKeys button:nth-child(5)')
 expect(q('.thumbValue strong').textContent).toContain('1.4')
 await click('.thumbActions button')
 await click('.thumbLine:nth-child(2) button+button')
 expect(document.querySelectorAll('.whenGrid button')).toHaveLength(11)
 await click('.whenSheet .thumbActions button+button')
 expect(q('.thumbLine:nth-child(2)').textContent).toContain('未盤')
 await click('.thumbLine:nth-child(2) button+button')
 await click('.whenGrid button:nth-child(4)')
 expect(q('.whenSheet')).toBeNull()
 await tick(25)
 await act(async()=>root.unmount())
 root=await mount()
 expect(q('.thumbList').textContent).toContain('18:30')
 expect(q('.thumbList').textContent).toContain('剩 1.4')
 await click('.thumbTabs button:nth-child(2)')
 const before=q('.thumbFocus h2').textContent
 await click('.thumbPad .thumbActions button+button')
 expect(q('.thumb .whenSheet header').textContent).toContain(before)
 await click('.whenSheet .primary')
 expect(q('.thumbFocus h2').textContent).not.toBe(before)
 await click('.thumbKeys button:nth-child(4)')
 await click('.thumbActions button')
 await click('.thumbTabs button')
 await click('.thumbActions button+button')
 expect(q('.thumbHead').textContent).toContain('已盤完')
 await click('.thumbFoot>button')
 expect(q('.thumbHead').textContent).toContain('未盤')
 await click('.thumbActions button+button')
 await click('.thumbActions button')
 expect(q('.thumb')).toBeNull()
 expect(q('.expected strong').textContent).toContain('$')
 expect(q('#stallRevenue')).toBeTruthy()
 expect((q('.estStart') as HTMLButtonElement).disabled).toBe(true)
 await click('.manualEntry')
 expect(q('.manual').textContent).not.toMatch(/銷額|餘貨率|剩餘率/)
 await click('.manualRow button')
 await click('.manual .thumbKeys button')
 expect((q('.manual .primary') as HTMLButtonElement).disabled).toBe(true)
 await click('.manual .thumbValue button')
 await click('.manualRow button')
 await click('.manual .thumbKeys button:nth-child(3)')
 await click('.manual .primary')
 expect(q('.manualRow button').textContent).toBe('3')
 expect(q('.qtyToast').textContent).toContain('已記名')
 expect(q('.qtyLog').textContent).toContain('→ 3')
 await click('.manualRow button+button')
 await click('.manual .thumbKeys button:nth-child(4)')
 expect((q('.manual .primary') as HTMLButtonElement).disabled).toBe(true)
 await click('.manual .thumbValue button')
 expect(q('.manualRow button+button').textContent).toBe('1.4')
 await click('.manualRow button+button')
 await click('.manual .thumbKeys button:nth-child(2)')
 await click('.manual .primary')
 expect(q('.qtyLog summary').textContent).toContain('1 次')
 await click('.manual .thumbFoot button')
 await click('.thumbLaunch')
 expect(q('.thumbLine').textContent).toContain('剩 2')
 await act(async()=>root.unmount());host.remove()
})

import {orders} from './services/apiService'
import {records} from './lib/qtyAudit'
import {loadOrderHistory,readOrderLinesByIdFromStores} from './lib/orderHistoryStorage'
it('logs every saved edit and keeps store boundaries',async()=>{
 localStorage.clear()
 const login=(role:string)=>{history.replaceState({},'','/?role='+role);init()}
 login('shop')
 const o=loadOrderHistory().find(x=>x.status==='待出貨')!
 const change=(qty:number)=>orders.updateEditableOrderLinesById(o.id,o.lines.map((l,i)=>i?l:{...l,qty}),undefined,true)
 for(const n of [15,14,15,15])expect((await change(n)).ok).toBe(true)
 expect(records()).toHaveLength(3)
 expect(records().some(e=>e.changes.some(c=>c.before===15&&c.after===14))).toBe(true)
 expect(records().some(e=>e.changes.some(c=>c.before===14&&c.after===15))).toBe(true)
 const original=Storage.prototype.setItem
 const spy=vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,k,v){if(k.startsWith('dongshan_quantity_audit_v1'))throw Error('disk');original.call(this,k,v)})
 try{await expect(change(13)).rejects.toThrow()}finally{spy.mockRestore()}
 expect(readOrderLinesByIdFromStores(o.id)![0].qty).toBe(15)
 login('worker')
 expect(records()).toHaveLength(0)
 login('admin')
 expect(records()).toHaveLength(3)
})

