import {useState} from 'react'
type Row={id:string,store:string,name:string,time:number,cents:number,shipped:boolean,cancel:boolean}
type Group={day:string,end:number,orders:Row[],sum:number}
function batches(rows:Row[]){
 const groups=new Map<string,Group[]>()
 for(const r of [...rows].sort((a,b)=>a.time-b.time)){
  if(!r.store||!Number.isFinite(r.time)||!Number.isFinite(r.cents)||r.cancel)continue
  const list=groups.get(r.store)||[],prev=list[list.length-1]
  const day=new Date(r.time+28800000).toISOString().slice(0,10)
  if(!prev||prev.day!==day&&r.time-prev.end>1800000)list.push({day,end:r.time,orders:[],sum:0})
  const g=list[list.length-1]
  g.day=day;g.end=r.time;g.orders.push(r);g.sum+=r.cents
  groups.set(r.store,list)
 }
 return groups
}
const money=(v:number)=>'$'+(v/100).toLocaleString('zh-TW',{maximumFractionDigits:2})
const label=(g?:Group)=>g?money(g.sum):'—'
const stamp=(g:Group)=>JSON.stringify(g.orders.map(x=>[x.id,x.cents]).sort())
export default function Dues({rows,boss}:{rows:Row[],boss:boolean}){
 const [paid,set]=useState<string[]>([])
 const [start]=useState(()=>new Map(Array.from(batches(rows),([k,list])=>[k,[...list].reverse().find(g=>g.orders.some(o=>o.shipped))?.orders[0].time??list[0].orders[0].time])))
 const shops=Array.from(batches(rows),([key,list])=>{
  const base=start.get(key)??list[0].orders[0].time
  const pending=list.filter(g=>g.end>=base&&!paid.includes(stamp(g)))
  const current=pending[0]?.orders.some(x=>x.shipped)?pending[0]:undefined
  const next=pending[current?1:0]
  return {key,name:list[list.length-1].orders[0].name,current,next,more:pending.length-Number(!!current)-Number(!!next)}
 })
 if(!shops.length)return null
 return <section className="dues"><header><b>本次應收合計</b><strong>{money(shops.reduce((n,s)=>n+(s.current?.sum??0),0))}</strong></header>
 <small>試算 · 本頁模擬，離開即重設，不入帳</small>
 <div><span>店家</span><span>本次應收</span><span>下次預計</span></div>
 {shops.map(({key,name,current,next,more})=><details key={key}><summary><b>{name} ﹀</b><strong>{label(current)}</strong><span>{label(next)}</span></summary>
 {[current,next].map((g,i)=>g&&<article key={i}><b>{i?'下次預計':'本次待確認'} · {g.orders.length} 筆</b>
 {g.orders.map(o=><p key={o.id}>{new Date(o.time).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})} · {o.id.slice(-6)} · {o.shipped?'已出貨':'待出貨'}　{money(o.cents)}</p>)}</article>)}
 {more>0&&<p>另有 {more} 批排隊</p>}
 {boss&&current&&<button type="button" disabled={!current.orders.every(x=>x.shipped)} onClick={()=>{if(confirm('模擬確認 '+name+' 已收 '+money(current.sum)+'？不會入帳。'))set(a=>[...a,stamp(current)])}}>{current.orders.every(x=>x.shipped)?'已收款':'待整批出貨'}</button>}
 </details>)}
 {!!paid.length&&<button type="button" onClick={()=>set([])}>重設收款模擬</button>}</section>
}