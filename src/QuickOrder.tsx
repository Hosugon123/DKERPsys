import {useState,useRef,useMemo,useLayoutEffect} from 'react'
import {quickHistory,type ProcurementWeekdaySoldRef} from './lib/procurementWeekdayReference'
import {effectiveOrderDateYmd,loadOrderHistory,orderMatchesProcurementSoldReferenceScope,type OrderHistoryEntry} from './lib/orderHistoryStorage'
import {estimatedRetailPerPackage,procurementCheckoutUnitPrice,supplyItemPriceUnitLabel as unit,userRoleToSupplyRetailView,type SupplyItem} from './lib/supplyCatalog'
import {jinHint,pieceUnitIsLiang} from './lib/liangJinQty'
import {roundProcurementQty as round,PROCUREMENT_QTY_MAX as max} from './lib/stallMath'
import type {UserRole} from './views/Orders'
import './quickOrder.css'

type Cart=Record<string,number>
type Props={scope:string,items:SupplyItem[],cart:Cart,change:(c:Cart)=>void,orders:OrderHistoryEntry[],date:string,role:UserRole,carry:Cart,reference:ProcurementWeekdaySoldRef,label:string,tick:number}
const f=(n?:number)=>n==null?'—':n.toLocaleString('zh-TW',{maximumFractionDigits:3})
const money=(x:number)=>'$'+x.toLocaleString('zh-TW',{maximumFractionDigits:2})
const modes=['上週同日帶出','同星期平均售出','上次叫貨','建議叫貨量']
export function quickKey(raw:string,key:string,fresh:boolean,factor:number){
  const v=key==='退格'?raw.slice(0,-1)||'0':key==='清零'?'0':((fresh?'':raw)+key).replace(/^\./,'0.').replace(/^0+(?=\d)/,'')
  return new RegExp('^[0-9]+([.][0-9]{0,'+(factor===16?7:3)+'})?$').test(v)&&Number(v)*factor<=max?v:null
}
export function suggested(avg:number|undefined,sold:number|undefined,time?:string){
  if(avg==null)return undefined
  const early=time&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time)&&time<'22:00'
  return Math.round((avg+(sold??avg))/2*(early?1.1:1))
}
export default function QuickOrder({scope,items,cart,change,orders,date,role,carry,reference,label,tick}:Props){
 const {week,rows,last}=useMemo(()=>{
   const last=loadOrderHistory().filter(o=>o.status!=='已取消'&&effectiveOrderDateYmd(o)<=date&&orderMatchesProcurementSoldReferenceScope(o)).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))[0]
   return {...quickHistory(date,orders,userRoleToSupplyRetailView(role)),last}
 },[orders,date,role,tick])
 const previousScope=useRef(scope)
 useLayoutEffect(()=>{
   if(previousScope.current!==scope){
     previousScope.current=scope;close();hold('');filter(false);sheet.current?.close()
   }
 },[scope])
 const [id,select]=useState(''),[raw,set]=useState(''),[fresh,replace]=useState(true),[jin,convert]=useState(false)
 const [left,hand]=useState(()=>localStorage.getItem('dk.quickHand')==='left')
 const [expand,show]=useState(false),[empty,filter]=useState(false)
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
 const [stepping,hold]=useState('')
 const list=items.filter(i=>!empty||!cart[i.id]||i.id===id||i.id===stepping)
 const index=list.findIndex(i=>i.id===id),item=list[index],factor=jin?16:1
 const q=cart[id]||0
 function info(i:SupplyItem){
   const r=rows.get(i.id),avg=r?.count?round(r.total/r.count):undefined
   const old=previous.get(i.id+'|'+i.pieceUnit),prev=old==null?undefined:round(old)
   const values=[r?.out,avg,prev,suggested(avg,r?.sold,r?.time)]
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
   if(empty)hold(k)
   if(id===k){set(String(n/factor));replace(true);before.current=cart}
   else if(id)close()
   remember({before:cart,after:next});change(next)
 }
 function open(i:SupplyItem,copy?:number){
   hold('');if(i.id!==id)before.current=cart
   select(i.id);convert(false);replace(true);set(String(copy??cart[i.id]??0))
   if(copy!=null){
     const next={...cart,[i.id]:copy}
     change(next);remember({before:before.current,after:next})
   }
 }
 function close(){select('');convert(false)}
 useLayoutEffect(()=>{
   if(!item){if(id)close();return}
   const el=row.current,host=el?.closest('.uio-touch-host')
   if(!host||!el||!pad.current)return
   function align(){
     if(!host||!el||!pad.current)return
     const b=el.getBoundingClientRect(),top=host.getBoundingClientRect().top+6,bottom=pad.current.getBoundingClientRect().top-8
     if(b.top<top||b.bottom>bottom)host.scrollTop+=b.top-top
   }
   align()
   const obs=new ResizeObserver(align);obs.observe(pad.current)
   return ()=>obs.disconnect()
 },[id,!!item])
 function pick(key:string){
   if(key==='下一項'){if(list[index+1])open(list[index+1]);else close();return}
   if(key==='上項'){if(index>0)open(list[index-1]);return}
   const v=quickKey(raw,key,fresh,factor)
   if(v!=null){put(v);replace(key==='清零')}
 }
 function preview(k:string){close();choose(k);method(-1);sheet.current?.showModal()}
 const changes=mode<0?[]:list.filter(i=>target?target===i.id:!empty||!cart[i.id]).flatMap(i=>{
   const n=info(i).values[mode]
   return n!=null&&n>0&&n<=max&&n!==cart[i.id]?[{i,n}]:[]
 })
 const same=undo&&Object.keys({...undo.after,...cart}).every(k=>undo.after[k]===cart[k])
 function prices(i:SupplyItem,n:number){
   return (role==='employee'?'':'批 '+money(procurementCheckoutUnitPrice(i,role)*n)+' · ')+'預售 '+money(estimatedRetailPerPackage(i)*n)
 }
 return <div className="qo">
 <div className="qoBar"><button aria-pressed={empty} onClick={()=>{close();hold('');filter(!empty)}}>未填</button><button onClick={()=>show(!expand)}>{expand?'收合':'全部數據'}</button>
 <button disabled={!same} onClick={()=>{if(undo&&same){close();change(undo.before);remember(null)}}}>復原</button>
 <button className="qoGold" onClick={()=>preview('')}>整批帶入</button></div>
 <small>上週 {week.slice(5).replace('-','/')} 帶出 · 點數量微調 · {list.length} 項</small>
 {!list.length&&empty&&<p>沒有未填品項</p>}
 {list.map(i=>{
 const amount=(v?:number)=>f(v)+jinHint(v,unit(i))
 const k=i.id,{r,values}=info(i),[out,avg,prev,sug]=values,n=cart[k]||0,rem=carry[k]||0
 return <article key={k} ref={k===id?row:null} aria-current={k===id}>
 <div className="qoLine"><div><b>{i.name}</b> <small>{unit(i)}</small></div>
 <button disabled={!out||out>max} aria-label={i.name+' 上週帶出 '+amount(out)} onClick={()=>open(i,out)}>上週 {amount(out)}</button></div>
 <div className="qoSteps">
 <button type="button" aria-label={i.name+' 減一'+unit(i)} disabled={!n} onClick={()=>bump(k,-1)}>−</button>
 <button className="qoQty" aria-label={i.name+' 叫貨數量 '+amount(n)} onClick={()=>open(i)}>{f(n)}<small>{jinHint(n,unit(i))}</small></button>
 <button type="button" aria-label={i.name+' 加一'+unit(i)} disabled={n>=max} onClick={()=>bump(k,1)}>＋</button></div>
 <small>售 {amount(r?.sold)} · 剩 {amount(r?.remain)}{r?.estimated?'（含估）':''}</small>
 <div className="qoTrack"><div style={{width:(out&&r?.sold!=null?r.sold/out*100:0)+'%'}}/></div>
 <details open={expand||undefined} key={String(expand)}><summary>均售 {amount(avg)}　建議 {amount(sug)} {rem>0?' · 餘 '+amount(rem):''}</summary>
 <div className="qoStats"><span>上週剩餘率 {out&&r?.remain!=null?(100*r.remain/out).toFixed(1)+'%':'—'}</span><span>最高售出 {r?.count?amount(r.peak):'—'}</span>
 <span>上週售完 {r?.time||'—'}</span><span>上次叫貨 {amount(prev)}</span><span>前次剩貨 {amount(rem)}</span><span>預計帶出 {amount(n+rem)}</span>
 <span>{label} {reference.outByProductId.has(k)?amount(reference.soldByProductId.get(k)??0):'—'}</span><span>有效樣本 {r?.count||0} 天</span></div>
 <small>{prices(i,n)} · 單位預售 {money(estimatedRetailPerPackage(i))}</small> <button onClick={()=>preview(k)}>單項帶入</button></details>
 </article>})}
 {item&&<><div style={{height:'min(420px,80dvh)'}}/><div className="qoPad" ref={pad}>
 <div className="qoLine"><b>{item.name}　{raw} {jin?'斤':unit(item)}{!jin&&jinHint(q,unit(item))}</b>
 {pieceUnitIsLiang(unit(item))&&<button onClick={()=>{set(String(q/(jin?1:16)));convert(!jin);replace(true)}}>{jin?'轉兩':'轉斤'}</button>}
 <button onClick={close}>完成</button></div>
 <div className="qoLine"><small>{jin?f(q)+' 兩'+jinHint(q,unit(item))+' · ':''}{prices(item,q)}</small>
 <button onClick={()=>{hand(!left);localStorage.setItem('dk.quickHand',left?'right':'left')}}>{left?'左手':'右手'} ⇄</button></div>
 <div className="qoBar">{[-10,-5,-1,1,5,10].map(n=><button key={n} disabled={q+n*factor>max} onClick={()=>{put(String(Math.max(0,q+n*factor)/factor));replace(true)}}>{n>0?'+':''}{n}</button>)}</div>
 <div className="qoKeys">{(left?['退格','1','2','3','清零','4','5','6','7','8','9','.','0','上項']:['1','2','3','退格','4','5','6','清零','7','8','9','.','0','上項']).map(k=><button key={k} disabled={k==='上項'&&!index} onClick={()=>pick(k)}>{k}</button>)}
 <button className="qoGold" style={{gridColumn:left?1:4,gridRow:'3/5'}} onClick={()=>pick('下一項')}>{index===list.length-1?'完成':'下一項'}</button></div>
 </div></>}
 <dialog ref={sheet} aria-label="帶入預覽"><b>{target?list.find(i=>i.id===target)?.name:'目前清單 '+list.length+' 項'} · {mode<0?'帶入方式':modes[mode]}</b>
 <p>只更新有正數資料的品項，其他保留。帶入的是叫貨量，請核對前次剩貨。</p>
 {mode<0?<>{modes.map((m,k)=><button key={m} onClick={()=>method(k)}>{m} {k===2&&last?effectiveOrderDateYmd(last):''} ›</button>)}<small>平均採同星期有帶出且已盤點的日子。建議取均售與上週售出的平均，記錄早於 22 時售完時加 10%，四捨五入。可能含估算。</small></>:<>
 <div className="qoReview">{changes.map(({i,n})=><p key={i.id}>{i.name}　{f(cart[i.id]||0)}{jinHint(cart[i.id]||0,unit(i))} → {f(n)} {unit(i)}{jinHint(n,unit(i))} {rows.get(i.id)?.estimated?'（含估）':''}</p>)}</div>
 <button disabled={!changes.length} className="qoGold" onClick={()=>{
 const next={...cart};for(const {i,n} of changes)next[i.id]=n
 remember({before:cart,after:next});change(next);sheet.current?.close()
 }}>{changes.length?'確認套用 '+changes.length+' 項':'無可套用的變更'}</button></>}
 <button onClick={()=>sheet.current?.close()}>取消</button></dialog>
 </div>
}
