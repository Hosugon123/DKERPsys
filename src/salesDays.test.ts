import {it,expect} from 'vitest'
import {act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import Sales from './Sales'
import {buildSalesDays,roll,today,Part} from './salesDays'
import {BASE_SUPPLY_ITEMS} from './lib/supplyCatalog'
const [a,b]=BASE_SUPPLY_ITEMS
const part:Part={retailView:'headquarter',snap:{updatedAt:today,actualRevenue:'25555',frozenRetailUnitPriceByItem:{[a.id]:20},lines:{
 [a.id]:{out:'56',remain:'4'},[b.id]:{out:'530',remain:'48',remainSource:'estimated'}
}}}
function data(parts:Part[],actual:number|null=25555){
 return buildSalesDays(new Map([[today,{ymd:today,expectedRetail:25619,estTotal:27000,remainValue:1381,actual,gap:-64,note:''}]]),new Map([[today,parts]]))
}
it('weights remaining rate by outgoing stock and respects frozen prices',()=>{
 const d=data([part])
 const z=roll(d.all)
 expect(z).toMatchObject({out:586,sold:534,left:52,gap:-64,estimated:true})
 expect(z.rate).toBeCloseTo(8.87372)
 expect(roll(d.all,d.goods.findIndex(g=>g.id===a.id)).rev).toBe(1040)
 expect(roll(data([part,part]).all).out).toBe(1172)
})
it('does not infer a sellout or cash receipt from incomplete data',()=>{
 const z=roll(data([{...part,snap:{...part.snap,lines:{[a.id]:{out:'6',remain:''}}}}],null).all)
 expect(z.sold).toBe(0)
 expect(z.rate).toBeNaN()
 expect(z.actual).toBeNaN()
 expect(z.missing).toBe(true)
})
it('shows totals and item-level stock in the expanded report',async()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}}})
 const box=document.createElement('div');document.body.append(box)
 const root=createRoot(box)
 await act(async()=>root.render(createElement(Sales,{...data([part]),store:0,setStore:()=>{},goal:[],settings:null})))
 await act(async()=>[...box.querySelectorAll('button')].find(b=>b.textContent==='日報')!.click())
 await act(async()=>{box.querySelector('summary')!.click();await new Promise(r=>setTimeout(r,15))})
 expect(box.querySelector('details')?.textContent).toContain('總帶出586售出534剩餘52剩餘率8.9%')
 expect(box.querySelector('.day-counts')?.textContent).toContain('帶出56售出52剩餘4剩餘率7.1%')
 await act(async()=>root.unmount())
})
import Dashboard from './views/Dashboard'
it('opens the report within the admin dashboard and retains the original view',async()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}}})
 window.matchMedia=(()=>({matches:false,addEventListener(){},removeEventListener(){}})) as any
 const box=document.createElement('div');document.body.append(box)
 const root=createRoot(box)
 await act(async()=>root.render(createElement(Dashboard,{userRole:'admin',viewAsFranchisee:null,onExitViewAs:()=>{},onSelectFranchisee:()=>{}})))
 await act(async()=>[...box.querySelectorAll('summary')].find(b=>b.textContent==='銷售數據')!.click())
 expect(!!box.querySelector('.ds')).toBe(true)
 await act(async()=>box.querySelector<HTMLButtonElement>('.sales-switch button')!.click())
 expect(box.textContent).toContain('查閱範圍')
 await act(async()=>root.unmount())
})
