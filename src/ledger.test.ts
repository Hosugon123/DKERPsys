import {vi} from 'vitest'
vi.mock('./lib/sidebarNavConfig',async importOriginal=>({...await importOriginal<object>(),getDefaultLandingViewForRole:()=> 'salesRecord'}))
import {it,expect} from 'vitest'
import {act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {init} from './demo'
import App from './App'
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}}})
window.matchMedia=(()=>({matches:false,addEventListener(){},removeEventListener(){}})) as any
HTMLElement.prototype.scrollIntoView=()=>{}
for(const role of ['worker','shop','admin'])it(role,async()=>{
 localStorage.clear();history.replaceState({},'','/?role='+role);init()
 const host=document.createElement('div');document.body.append(host)
 const root=createRoot(host);await act(async()=>root.render(createElement(App)))
 const q=(s:string)=>document.querySelector<HTMLElement>(s)!
 const click=async(s:string)=>act(async()=>q(s).click())
 for(let i=0;i<20&&!q('.srRec');i++)await act(async()=>{await new Promise(r=>setTimeout(r,120))})
 expect(q('.srRec')).toBeTruthy()
 if(role==='worker')expect(q('.srList').textContent).not.toContain('三民')
 if(role==='shop')expect(q('.srList').textContent).not.toContain('直營店')
 const search=q('.srTools input') as HTMLInputElement;const input=async(v:string)=>act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(search,v);search.dispatchEvent(new Event('input',{bubbles:true}))});await input('nonexistent_xyz');expect(q('.srRec')).toBeFalsy();expect(q('.srPaper h3').textContent).toBe('$0');await input('')
 await click('.srRec')
 expect(q('.srLine')).toBeTruthy()
 const button=async(t:string)=>act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent?.trim()===t)!.click())
 await button('調整盤點')
 await click('.manualRow button')
 await click('.manual .thumbKeys button:nth-child(8)')
 await click('.manual .primary')
 await click('.manual .thumbHead button')
 await button('儲存盤點')
 await act(async()=>{await new Promise(r=>setTimeout(r,100))})
 expect(q('.qtyLog').textContent).toContain('銷售更正')
 await act(async()=>root.unmount());host.remove()
},15000)
