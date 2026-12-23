import Receive from './Receive'
import CheckGoods from './CheckGoods'
import {jinHint,referenceQty} from './lib/liangJinQty'
import {setSupplyItemOverride} from './lib/userCatalogState'
import {BASE_SUPPLY_ITEMS} from './lib/supplyCatalog'
import {it,expect,vi} from 'vitest'
import {act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {init} from './quantity.fixture'
import Procurement from './views/Procurement'
import {quickKey,suggested} from './QuickOrder'
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{observe(){}disconnect(){}}})
window.matchMedia=(()=>({matches:true,addEventListener(){},removeEventListener(){}})) as any
HTMLDialogElement.prototype.showModal=function(){this.open=true}
HTMLDialogElement.prototype.close=function(){this.open=false}
it('preserves numeric entry and limits',()=>{
 expect(quickKey('12','.',false,1)).toBe('12.')
 expect(quickKey('1.222','1',false,1)).toBeNull()
 expect(quickKey('625','0',false,16)).toBeNull()
})
it('adds 20% to the unrounded weekday average and rounds up only once',()=>{
 expect(suggested({total:300,count:3})).toBe(120)
 expect(suggested({total:42,count:2})).toBe(26)
 expect(suggested({total:180,count:3})).toBe(72)
 expect(suggested({total:50,count:3})).toBe(20)
 expect(suggested({total:120000,count:200})).toBe(720)
 expect(suggested({total:0,count:1})).toBe(0)
 expect(suggested({total:0,count:0})).toBeUndefined()
 expect(suggested()).toBeUndefined()
})
for(const role of ['admin','franchisee','employee'] as const)it(role+' quick edits, review, undo and original cart',async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-23T06:00:00Z'))
 localStorage.clear();history.replaceState({},'','/?role='+(role==='franchisee'?'shop':role));init()
 setSupplyItemOverride(BASE_SUPPLY_ITEMS[2].id,{pieceUnit:"兩"})
 const host=document.createElement('div');document.body.append(host)
 const root=createRoot(host)
 const q=(s:string)=>host.querySelector(s) as HTMLButtonElement
 const click=async(s:string)=>act(async()=>q(s).click())
 const tap=async(s:string,label:string)=>act(async()=>Array.from(host.querySelectorAll<HTMLButtonElement>(s+' button')).find(b=>b.textContent===label)!.click())
 try{
 await act(async()=>root.render(createElement(Procurement,{userRole:role})))
 expect(q('.procurement-checkout-dock .qoControls')).toBeTruthy()
 expect(q('.qo article button').disabled).toBe(false)
 expect(q('.procurement-checkout-dock .qoData').textContent).toBe('詳細數據')
 expect(q('.qoControls').textContent).not.toContain('未填')
 await tap('.qoControls','詳細數據')
 expect(q('.qoControls .qoData').textContent).toBe('收合')
 await tap('.qoControls','收合')
 const step='.qo article:nth-of-type(3) .qoSteps'
 await click(step+' button:last-child')
 expect(q('.qoPad')).toBeNull()
 expect(q(step+' .qoQty').textContent).toBe('1（0.0625 斤）')
 await click(step+' button:first-child')
 expect(q(step+' .qoQty').textContent).toBe('0（0 斤）')
 expect(q(step+' button:first-child').disabled).toBe(true)
 await click('.qo article button')
 expect(q('.qoQty').textContent).toBe(role==='franchisee'?'11':'15')
 await tap('.qoPad','+10')
 await tap('.qoPad','下一項')
 await tap('.qoKeys','2')
 expect(q('.qoPad .qoControls')).toBeTruthy()
 for(const label of ['最高','最低','平均']){
   await tap('.qoControls',label)
   expect(q('.qo article[aria-current=true] .qoResult').textContent).toContain(label)
   expect(q('.qo article[aria-current=true] .qoQty').textContent).toBe('2')
 }
 await tap('.qoControls','詳細數據')
 expect(q('article[aria-current=true] details').hasAttribute('open')).toBe(true)
 await tap('.qoControls','收合')
 expect(host.textContent).not.toContain('只看未填')
 expect(q('article[aria-current=true] .qoQty').textContent).toBe('2')
 expect(q('.qoPad .qoData').textContent).toBe('詳細數據')
 await tap('.qoControls','上週')
 for(const n of ['1','0'])await tap('.qoKeys',n)
 await click('.qo article b')
 expect(q('.qoPad')).toBeNull()
 expect(q('.procurement-checkout-dock .qoBatch')).toBeNull()
 expect(q('.studio.quick + div .qoBatch')).toBeTruthy()
 await click('.qoQty')
 await click('.qo article:nth-of-type(2) .qoQty')
 expect(q('.qo article:nth-of-type(2)').getAttribute('aria-current')).toBe('true')
 await click('.qoPad .qoClose')
 expect(q('.qoPad')).toBeNull()
 expect(q('.qo article:nth-of-type(2) .qoQty').textContent).toBe('210')
 await click('.qoBatch')
 await click('.qo dialog[open] button')
 expect(q('.qo article:nth-of-type(2) .qoQty').textContent).toBe('210')
 await click('dialog .qoGold')
 expect(q('.qo article:nth-of-type(2) .qoQty').textContent).not.toBe('210')
 await click('.qoOptions')
 await tap('.qoMenu','復原')
 expect(q('.qo article:nth-of-type(2) .qoQty').textContent).toBe('210')
 await click('.qo article:nth-of-type(3) .qoQty')
 await tap('.qoPad','轉斤')
 await tap('.qoKeys','7')
 expect(q('.qo article:nth-of-type(3) .qoQty').textContent).toBe('112（7 斤）')
 await click('.qoPad .qoClose')
 const search=q('[aria-label=快速找品項]')
 const find=async(value:string)=>act(async()=>{
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(search,value)
   search.dispatchEvent(new Event('input',{bubbles:true}))
 })
 await find('黑輪')
 expect(host.querySelectorAll('.qo article')).toHaveLength(1)
 await click('.qoBatch')
 await click('.qo dialog[open] button')
 await click('dialog .qoGold')
 await find('')
 expect(q('.qo article:nth-of-type(3) .qoQty').textContent).toBe('112（7 斤）')
 await tap('.qo','原雙欄模式')
 expect(host.querySelectorAll<HTMLInputElement>('input[name^=qty-]')[1].value).toBe('210')
 }finally{await act(async()=>root.unmount());host.remove();vi.useRealTimers()}
},20000)
it('shows exact jin on receipt, each store and shipping total without converting pieces',async()=>{
 expect(jinHint(4,'兩')).toBe('（0.25 斤）')
 expect(jinHint(0.001,'兩')).toBe('（0.0000625 斤）')
 expect(jinHint(8,'片')).toBe('')
 const lines=[{productId:'bean',name:'豆皮',qty:56,unit:'兩'}]
 const host=document.createElement('div'),root=createRoot(host)
 await act(async()=>root.render(createElement(Receive,{id:'test',lines})))
 expect(host.textContent).toContain('56 兩（3.5 斤）')
 await act(async()=>root.render(createElement(CheckGoods,{slips:['甲','乙'].map(storeLabel=>({storeLabel,orderId:storeLabel,lines}))})))
 expect(host.textContent?.match(/3.5 斤/g)).toHaveLength(2)
 expect(host.textContent).toContain('112 兩（7 斤）')
 await act(async()=>root.unmount())
})

it('rounds reference units before converting to jin without changing actual weights or suggestions',()=>{
 expect(referenceQty(80.355,'兩')).toBe('80（5 斤）')
 expect(referenceQty(67.656,'兩')).toBe('68（4.25 斤）')
 expect(referenceQty(12.699,'兩')).toBe('13（0.8125 斤）')
 expect(referenceQty(71.5,'片')).toBe('72')
 expect(referenceQty(undefined,'兩')).toBe('—')
 expect(jinHint(80.355,'兩')).toBe('（5.0221875 斤）')
 expect(suggested({total:50,count:3})).toBe(20)
})
