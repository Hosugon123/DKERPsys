export const markets=['龍泉','繁華','週二場','社皮','里港','週五場','水門'],week='日一二三四五六'

export const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date())
export const day=(d:string)=>new Date(d+'T00:00Z').getUTCDay()
export const shift=(d:string,n:number)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10)
export const presets=['近 90 天','今日','昨日','本週','上週','本月','上月','近 7 天','近 30 天','全部','自訂']
export function range(k:number,t=today){
 const w=shift(t,-((day(t)+6)%7)),m=t.slice(0,8)+'01',last=shift(m,-1)
 return [[shift(t,-89),t],[t,t],[shift(t,-1),shift(t,-1)],[w,t],[shift(w,-7),shift(w,-1)],[m,t],[last.slice(0,8)+'01',last],[shift(t,-6),t],[shift(t,-29),t],['1900-01-01',t]][k]
}
import {computeLine} from './lib/stallMath'
import {getAllSupplyItems,isConsumableItem,hqCostPerPackage,pricePerPackage,estimatedRetailPerPackage,type SupplyRetailView} from './lib/supplyCatalog'
import type {SalesRecordDaySnapshot} from './lib/salesRecordStorage'
import type {DirectStallDayEconomics} from './lib/directStallDayEconomics'
export type Part={snap:SalesRecordDaySnapshot,retailView:SupplyRetailView,franchiseeOwnerUserId?:string}
const empty=()=>({out:0,left:0,sold:0,rev:0,profit:0,estimated:false,missing:false})
export function buildSalesDays(days:Map<string,DirectStallDayEconomics>,parts:Map<string,Part[]>){
 const catalogs=new Map<string,ReturnType<typeof getAllSupplyItems>>()
 function catalog(p:Part){
   const key=p.retailView+'/'+(p.franchiseeOwnerUserId||'')
   if(!catalogs.has(key))catalogs.set(key,getAllSupplyItems(p.retailView,p.franchiseeOwnerUserId).filter(g=>!isConsumableItem(g)))
   return catalogs.get(key)!
 }
 for(const a of parts.values())for(const p of a)catalog(p)
 const goods=[...new Map([...catalogs.values()].flat().map(g=>[g.id,g])).values()]
 const ids=new Map(goods.map((g,i)=>[g.id,i]))
 const all=[...days].sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>{
   const lines=goods.map(empty)
   for(const p of parts.get(date)||[])for(const g of catalog(p)){
     const l=p.snap.lines[g.id]
     if(!l)continue
     const c=computeLine(l.out,l.remain,g,{unitBasis:'retail'})
     const x=lines[ids.get(g.id)!]
     if(!c.leftRateValid){if(c.out||c.remain)x.missing=true;continue}
     x.estimated ||= l.remainSource==='estimated'
     x.out+=c.out;x.left+=c.remain;x.sold+=c.sold
     const revenue=c.sold*(p.snap.frozenRetailUnitPriceByItem?.[g.id]??estimatedRetailPerPackage(g))
     x.rev+=revenue
     x.profit+=revenue-c.sold*(p.snap.frozenWholesaleUnitPriceByItem?.[g.id]??(p.retailView==='headquarter'?hqCostPerPackage(g):undefined)??pricePerPackage(g))
   }
   return {date,w:day(date),expected:d.expectedRetail,actual:d.actual,lines,note:d.note}
 })
 return {goods,all}
}
export type Row=ReturnType<typeof buildSalesDays>['all'][number]
const sum=(a:ReturnType<typeof empty>[],k:'out'|'left'|'sold'|'rev'|'profit')=>a.reduce((s,r)=>s+r[k],0)
export function roll(a:Row[],i=-1){
 const lines=a.flatMap(x=>i<0?x.lines:[x.lines[i]])
 const out=sum(lines,'out'),left=sum(lines,'left'),sold=sum(lines,'sold'),profit=sum(lines,'profit'),rev=sum(lines,'rev')
 const counted=a.filter(x=>x.actual!=null),days=a.length
 const actual=counted.length?counted.reduce((s,x)=>s+x.actual!,0):NaN
 const expected=a.reduce((s,x)=>s+x.expected,0)
 return {out,left,sold,profit,rev,actual,expected,days,gap:actual-counted.reduce((s,x)=>s+x.expected,0),avg:actual/counted.length,rate:out?100*left/out:NaN,margin:rev?100*profit/rev:NaN,daily:days?sold/days:0,estimated:lines.some(x=>x.estimated),missing:lines.some(x=>x.missing),counted:counted.length}
}
