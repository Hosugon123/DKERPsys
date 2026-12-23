import {createPortal} from 'react-dom'
import {useState,useRef,useMemo,useLayoutEffect} from 'react'
import {PROCUREMENT_REFERENCE_MODE_OPTIONS as options,PROCUREMENT_WEEKDAY_LABELS as days,quickHistory,type ProcurementWeekdaySoldRef} from './lib/procurementWeekdayReference'
import {effectiveOrderDateYmd,loadOrderHistory,orderMatchesProcurementSoldReferenceScope,type OrderHistoryEntry} from './lib/orderHistoryStorage'
import {estimatedRetailPerPackage,procurementCheckoutUnitPrice,supplyItemPriceUnitLabel as unit,userRoleToSupplyRetailView,type SupplyItem} from './lib/supplyCatalog'
import {jinHint,pieceUnitIsLiang,referenceQty} from './lib/liangJinQty'
import {roundProcurementQty as round,PROCUREMENT_QTY_MAX as max} from './lib/stallMath'
import type {UserRole} from './views/Orders'
import './quickOrder.css'

type Cart=Record<string,number>
type Props={scope:string,items:SupplyItem[],cart:Cart,change:(c:Cart)=>void,orders:OrderHistoryEntry[],date:string,role:UserRole,carry:Cart,reference:ProcurementWeekdaySoldRef,dock:HTMLDivElement|null,actions:HTMLDivElement|null,weekday:number,onDay:(day:number)=>void,onMode:(mode:ProcurementWeekdaySoldRef["mode"])=>void,tick:number}
const f=(n?:number)=>n==null?'—':n.toLocaleString('zh-TW',{maximumFractionDigits:3})
const money=(x:number)=>'$'+x.toLocaleString('zh-TW',{maximumFractionDigits:2})
const modes=['上週同日帶出','同星期平均售出','上次叫貨','建議叫貨量']
export function quickKey(raw:string,key:string,fresh:boolean,factor:number){
  const v=key==='退格'?raw.slice(0,-1)||'0':key==='清零'?'0':((fresh?'':raw)+key).replace(/^\./,'0.').replace(/^0+(?=\d)/,'')
  return new RegExp('^[0-9]+([.][0-9]{0,'+(factor===16?7:3)+'})?$').test(v)&&Number(v)*factor<=max?v:null
}
export function suggested(row?:{total:number,count:number}){
  return row?.count ? Math.ceil(Math.round(row.total*1000)*12/(10000*row.count)) : undefined
}
export default function QuickOrder({scope,items,cart,change,orders,date,role,carry,reference,dock,actions,weekday,onDay,onMode,tick}:Props){
 const {rows,last}=useMemo(()=>{
   const last=loadOrderHistory().filter(o=>o.status!=='已取消'&&effectiveOrderDateYmd(o)<=date&&orderMatchesProcurementSoldReferenceScope(o)).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))[0]
   return {...quickHistory(date,orders,userRoleToSupplyRetailView(role)),last}
 },[orders,date,role,tick])
 const menu=useRef<HTMLDialogElement>(null),root=useRef<HTMLDivElement>(null)
 const mark=useRef<{el:Element,top:number}|null>(null)
 function keepPosition(){
   const host=root.current?.closest('.uio-touch-host')
   if(!host)return
   const top=host.getBoundingClientRect().top
   const el=row.current??Array.from<HTMLElement>(root.current!.querySelectorAll('article')).find(a=>a.getBoundingClientRect().bottom>top+24)
   if(el)mark.current={el,top:el.getBoundingClientRect().top}
 }
 useLayoutEffect(()=>{
   const m=mark.current;mark.current=null
   const host=m?.el.closest('.uio-touch-host')
   if(m&&host)host.scrollTop+=m.el.getBoundingClientRect().top-m.top
 })
 const previousScope=useRef(scope)
 useLayoutEffect(()=>{
   if(previousScope.current!==scope){
     previousScope.current=scope;close();sheet.current?.close()
   }
 },[scope])
 const [id,select]=useState(''),[raw,set]=useState(''),[fresh,replace]=useState(true),[jin,convert]=useState(false)
 const [left,hand]=useState(()=>localStorage.getItem('dk.quickHand')==='left')
 const [expand,show]=useState(false)
 const [target,choose]=useState(''),[mode,method]=useState(-1)
 const [undo,remember]=useState<{before:Cart,after:Cart}|null>(null)
 const before=useRef(cart),sheet=useRef<HTMLDialogElement>(null),row=useRef<HTMLElement>(null),pad=useRef<HTMLDivElement>(null)
 const previous=useMemo(()=>{
   const totals=new Map<string,number>()
   for(const l of last?.lines??[]){
     const key=l.productId+'|'+l.unit
     totals.set(key,(totals.get(key)??0)+l.qty)
   }
   return totals
 },[last])
 const list=items
 const index=list.findIndex(i=>i.id===id),item=list[index],factor=jin?16:1
 const q=cart[id]||0
 function info(i:SupplyItem){
   const r=rows.get(i.id),avg=r?.count?round(r.total/r.count):undefined
   const old=previous.get(i.id+'|'+i.pieceUnit),prev=old==null?undefined:round(old)
   const values=[r?.out,avg,prev,suggested(r)]
   return {r,values}
 }
 function put(value:string){
   const next={...cart},n=round(+value*factor)
   if(n)next[id]=n;else delete next[id]
   set(value);change(next);remember({before:before.current,after:next})
 }
 function bump(k:string,delta:number){
   const next={...cart},n=round((cart[k]||0)+delta)
   if(n)next[k]=n;else delete next[k]
   if(id===k){set(String(n/factor));replace(true);before.current=cart}
   else if(id)close()
   remember({before:cart,after:next});change(next)
 }
 function open(i:SupplyItem,copy?:number){
   if(i.id!==id)before.current=cart
   select(i.id);convert(false);replace(true);set(String(copy??cart[i.id]??0))
   if(copy!=null){
     const next={...cart,[i.id]:copy}
     change(next);remember({before:before.current,after:next})
   }
 }
 function close(){select('');convert(false)}
 useLayoutEffect(()=>{
   if(!id)return
   const page=root.current?.closest('[data-tools]')
   function dismiss({target}:MouseEvent){
     if(target instanceof Element && page?.contains(target) && !target.closest('.qoPad,dialog,button,select,summary,a,label,[role=button]'))close()
   }
   document.addEventListener('click',dismiss,true)
   return ()=>document.removeEventListener('click',dismiss,true)
 },[id])
 useLayoutEffect(()=>{
   if(!item){if(id)close();return}
   const el=row.current,host=el?.closest('.uio-touch-host')
   if(!host||!el||!pad.current)return
   const keyboard=pad.current,container=root.current!
   const viewport=window.visualViewport
   const align=()=>{
     const top=Math.max(host.getBoundingClientRect().top,viewport?.offsetTop??0)+4
     const inset=viewport?Math.max(0,window.innerHeight-viewport.offsetTop-viewport.height):0
     keyboard.style.bottom=inset+'px'
     for(const size of ['normal','compact','small','mini']){
       container.dataset.fit=size
       if(el.getBoundingClientRect().height+top+5<=keyboard.getBoundingClientRect().top)break
     }
     const box=el.getBoundingClientRect(),edge=keyboard.getBoundingClientRect().top-4
     if(box.top<top-1||box.bottom>edge+1)host.scrollTop+=box.top-top
   }
   align()
   const obs=new ResizeObserver(align)
   for(const node of [host,el,keyboard])obs.observe(node)
   viewport?.addEventListener('resize',align)
   return ()=>{obs.disconnect();viewport?.removeEventListener('resize',align);delete container.dataset.fit}
 },[id,!!item,expand,reference.mode,weekday])
 function pick(key:string){
   if(key==='下一項'){if(list[index+1])open(list[index+1]);else close();return}
   if(key==='上項'){if(index>0)open(list[index-1]);return}
   const v=quickKey(raw,key,fresh,factor)
   if(v!=null){put(v);replace(key==='清零')}
 }
 function preview(k:string){close();choose(k);method(-1);sheet.current?.showModal()}
 const changes=mode<0?[]:list.filter(i=>!target||target===i.id).flatMap(i=>{
   const n=info(i).values[mode]
   return n!=null&&n>0&&n<=max&&n!==cart[i.id]?[{i,n}]:[]
 })
 const same=undo&&Object.keys({...undo.after,...cart}).every(k=>undo.after[k]===cart[k])
 function prices(i:SupplyItem,n:number){
   return (role==='employee'?'':'批 '+money(procurementCheckoutUnitPrice(i,role)*n)+' · ')+'預售 '+money(estimatedRetailPerPackage(i)*n)
 }
 const selected=reference.mode
 const period=!reference.hasCompletedStallDay?'無參考資料':selected==='avg'?reference.sampleDayCount+' 天平均':reference.referenceYmd.slice(5).replace('-','/')+(selected==='lastWeek'?'':' 營收'+options.find(o=>o.value===selected)?.label)
 const controls=<div className="qoControls" role="group" aria-label="叫貨參考與顯示">
   {options.map(o=><button key={o.value} type="button" aria-pressed={selected===o.value} onClick={()=>{if(selected!==o.value){keepPosition();onMode(o.value)}}}>{o.label}</button>)}
   <select value={weekday} aria-label="參考星期（連動叫貨日期）" onChange={e=>{keepPosition();onDay(+e.target.value)}}>
    {days.map((d,i)=><option key={d} value={i}>{d}</option>)}
   </select>
   <button className="qoData" aria-expanded={expand} aria-pressed={expand} aria-label={expand?'收合詳細數據':'展開詳細數據'} onClick={()=>{keepPosition();show(!expand)}}>{expand?'收合':'詳細數據'}</button>
 </div>
 return <div className="qo" ref={root}>
 {dock&&!item&&createPortal(controls,dock)}
 <button className="qoBatch" type="button" disabled={!list.length} onClick={()=>preview('')}>整批帶入</button>
 {actions&&createPortal(<button className="qoOptions" type="button" aria-label="更多叫貨操作" onClick={()=>menu.current?.showModal()}>•••</button>,actions)}
 <dialog ref={menu} className="qoMenu" aria-label="叫貨操作">
 <b>叫貨操作</b>
 <button disabled={!same} onClick={()=>{if(undo&&same){close();change(undo.before);remember(null);menu.current?.close()}}}>復原</button>
 <button disabled={!Object.keys(cart).length} onClick={()=>{if(window.confirm('確定清空所有分類的叫貨數量？')){remember({before:cart,after:{}});change({});menu.current?.close()}}}>清空全部數量</button>
 <button onClick={()=>menu.current?.close()}>返回</button></dialog>
 <small>叫貨 {date.slice(5).replace('-','/')}（{days[weekday]}） · 目前清單 {list.length} 項</small>
 {list.map(i=>{
 const refQty=(v?:number)=>referenceQty(v,unit(i))
 const amount=(v?:number)=>f(v)+jinHint(v,unit(i))
 const k=i.id,{r,values}=info(i),[weekOut,avg,prev,sug]=values,n=cart[k]||0,rem=carry[k]||0
 const out=selected==='lastWeek'?weekOut:reference.outByProductId.get(k)
 const sold=selected==='lastWeek'?r?.sold:out!=null?reference.soldByProductId.get(k)??0:undefined
 const remain=out!=null&&sold!=null?round(out-sold):undefined
 return <article key={k} ref={k===id?row:null} aria-current={k===id}>
 <div className="qoLine"><div><b>{i.name}</b> <small>{unit(i)}</small></div>
 <button disabled={!out||out>max} aria-label={i.name+' '+period+' 帶出 '+refQty(out)} onClick={()=>open(i,out)}>帶出 {refQty(out)}</button></div>
 <div className="qoSteps">
 <button type="button" aria-label={i.name+' 減一'+unit(i)} disabled={!n} onClick={()=>bump(k,-1)}>−</button>
 <button className="qoQty" aria-label={i.name+' 叫貨數量 '+amount(n)} onClick={()=>open(i)}>{f(n)}<small>{jinHint(n,unit(i))}</small></button>
 <button type="button" aria-label={i.name+' 加一'+unit(i)} disabled={n>=max} onClick={()=>bump(k,1)}>＋</button></div>
 <small className="qoResult">{period} · 售 {refQty(sold)} · 剩 {refQty(remain)}{reference.estimatedProductIds.has(k)?'（含估）':''}</small>
 <div className="qoTrack"><div style={{width:(out&&sold!=null?sold/out*100:0)+'%'}}/></div>
 <details open={expand||undefined} key={String(expand)}><summary>均售 {refQty(avg)}　建議 {amount(sug)} {rem>0?' · 餘 '+amount(rem):''}</summary>
 <div className="qoStats"><span>上週剩餘率 {weekOut&&r?.remain!=null?(100*r.remain/weekOut).toFixed(1)+'%':'—'}</span><span>最高售出 {r?.count?refQty(r.peak):'—'}</span>
 <span>上週售完 {r?.time||'—'}</span><span>上次叫貨 {amount(prev)}</span><span>前次剩貨 {amount(rem)}</span><span>預計帶出 {amount(n+rem)}</span>
 <span>上週帶出 {refQty(weekOut)}</span><span>有效樣本 {r?.count||0} 天</span></div>
 <div className="qoFoot"><small>{prices(i,n)} · 單位預售 {money(estimatedRetailPerPackage(i))}</small> <button onClick={()=>preview(k)}>單項帶入</button></div></details>
 </article>})}
 {item&&<><div style={{height:'80dvh'}}/><div className="qoPad" ref={pad}>
 {controls}
 <div className="qoLine qoEditing"><div><b><span>{item.name}　</span>{raw} {jin?'斤':unit(item)}{!jin&&jinHint(q,unit(item))}</b>
 <small>{jin?f(q)+' 兩'+jinHint(q,unit(item))+' · ':''}{prices(item,q)}</small></div>
 {pieceUnitIsLiang(unit(item))&&<button onClick={()=>{set(String(q/(jin?1:16)));convert(!jin);replace(true)}}>{jin?'轉兩':'轉斤'}</button>}
 <button onClick={()=>{hand(!left);localStorage.setItem('dk.quickHand',left?'right':'left')}}>{left?'左手':'右手'} ⇄</button>
 </div>
 <div className="qoBar">{[-10,-5,-1,1,5,10].map(n=><button key={n} disabled={q+n*factor>max} onClick={()=>{put(String(Math.max(0,q+n*factor)/factor));replace(true)}}>{n>0?'+':''}{n}</button>)}</div>
 <div className="qoKeys">{(left?['退格','1','2','3','清零','4','5','6','7','8','9','.','0','上項']:['1','2','3','退格','4','5','6','清零','7','8','9','.','0','上項']).map(k=><button key={k} disabled={k==='上項'&&!index} onClick={()=>pick(k)}>{k}</button>)}
 <button className="qoGold" style={{gridColumn:left?1:4,gridRow:'3/5'}} onClick={()=>pick('下一項')}>{index===list.length-1?'完成':'下一項'}</button></div>
 <button type="button" className="qoClose" onClick={close}>收起鍵盤 ﹀</button>
 </div></>}
 <dialog ref={sheet} aria-label="帶入預覽"><b>{target?list.find(i=>i.id===target)?.name:'目前清單 '+list.length+' 項'} · {mode<0?'帶入方式':modes[mode]}</b>
 <p>{target?'': '只套用目前分類與搜尋結果。'}沒有資料或數量為 0 的品項會保留原值，請核對前次剩貨。</p>
 {mode<0?<>{modes.map((m,k)=><button key={m} onClick={()=>method(k)}>{m} {k===2&&last?effectiveOrderDateYmd(last):''} ›</button>)}<small>平均採同星期有帶出且已盤點的日子。建議叫貨量為平均售出加 20%，無條件進位到整數（重量進到整兩）。可能含估算。</small></>:<>
 <div className="qoReview">{changes.map(({i,n})=><p key={i.id}>{i.name}　{f(cart[i.id]||0)}{jinHint(cart[i.id]||0,unit(i))} → {f(n)} {unit(i)}{jinHint(n,unit(i))} {rows.get(i.id)?.estimated?'（含估）':''}</p>)}</div>
 <button disabled={!changes.length} className="qoGold" onClick={()=>{
 const next={...cart};for(const {i,n} of changes)next[i.id]=n
 remember({before:cart,after:next});change(next);sheet.current?.close()
 }}>{changes.length?'確認套用 '+changes.length+' 項':'無可套用的變更'}</button></>}
 {mode>=0&&<button onClick={()=>method(-1)}>重選帶入方式</button>}
 <button onClick={()=>sheet.current?.close()}>取消</button></dialog>
 </div>
}
