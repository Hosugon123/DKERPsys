import {useState,useEffect} from 'react'
import {records,notice,visible,type Entry} from './lib/qtyAudit'
import {getDataScopeContext} from './lib/dataScope'
import './qtyAudit.css'
const fmt=(n:number)=>n.toLocaleString('zh-TW',{maximumFractionDigits:3})
function useEntries(){
 const [list,set]=useState(records)
 useEffect(()=>{
  const update=()=>set(records())
  window.addEventListener(notice,update);window.addEventListener('storage',update)
  return ()=>{window.removeEventListener(notice,update);window.removeEventListener('storage',update)}
 },[])
 return list.filter(visible)
}
export function Log({order,center=false}:{order?:string,center?:boolean}){
 const list=useEntries().filter(e=>center||e.order===order)
 const role=getDataScopeContext().role
 return <details className="qtyLog"><summary>{center?'數據中心 · 貨量異動':'貨量異動紀錄'} <b>{list.length} 次</b></summary>
 <div>{!list.length&&<small>目前沒有異動</small>}
 {list.map(e=><article key={e.id}><b>{e.by} · {e.account}</b> <em>{e.source}</em>
 <small>{new Date(e.at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false})}</small>
 <small>{e.store} · {e.order}</small>
 {e.changes.map((c,i)=>{
 const effect=Math.round((c.after-c.before)*c.price*100)/100
 return <div key={i}><p>{c.name}　<strong>{fmt(c.before)} → {fmt(c.after)} {c.unit}</strong></p>
 {(e.source==='帶出草稿'||role!=='employee')&&<small>{e.source==='帶出草稿'?'剩餘不變時，應繳預估':'叫貨金額'} {effect>0?'+':effect<0?'−':''}${fmt(Math.abs(effect))} · 單價 ${fmt(c.price)}</small>}</div>})}</article>)}</div></details>
}
export function Alerts(){
 const [entries,set]=useState<Entry[]>([])
 useEffect(()=>{
  const push=(e:Event)=>{const item=(e as CustomEvent<Entry>).detail;if(item&&visible(item))set(a=>[...a,item])}
  const other=(e:StorageEvent)=>{if(e.key?.startsWith('trial-qty-audit/1/')&&e.newValue)push(new CustomEvent(notice,{detail:JSON.parse(e.newValue)}))}
  window.addEventListener(notice,push);window.addEventListener('storage',other)
  return ()=>{window.removeEventListener(notice,push);window.removeEventListener('storage',other)}
 },[])
 const item=entries[0]
 useEffect(()=>{if(item){const timer=setTimeout(()=>set(a=>a.slice(1)),4600);return ()=>clearTimeout(timer)}},[item])
 if(!item||!visible(item))return null
 const c=item.changes[0]
 return <button type="button" className="qtyToast" role="status" onClick={()=>set(a=>a.slice(1))}>{item.by} · {item.source}已記名　×<br/>{c.name} {fmt(c.before)} → {fmt(c.after)} {c.unit}{item.changes.length>1?' 等 '+item.changes.length+' 項':''}</button>
}