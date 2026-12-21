import {it,expect,vi} from 'vitest'
import {act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {init} from './demo'
import Stall from './App'
import {readSession} from './lib/authSession'
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}}})
window.matchMedia=(()=>({matches:false,addEventListener(){},removeEventListener(){}})) as any
window.confirm=()=>true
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
 await act(async()=>root.unmount());host.remove()
})
