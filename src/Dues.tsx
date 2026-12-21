import {useState,useRef} from 'react'
import {dues,stamp,type Group,dueRow} from './lib/dues'
import {receiveBatch} from './services/apiService'
const money=(v:number)=>'$'+(v/100).toLocaleString('zh-TW',{maximumFractionDigits:2})
const label=(g?:Group)=>g?money(g.sum):'—'

export default function Dues({rows,boss,reload}:{rows:ReturnType<typeof dueRow>[],boss:boolean,reload:()=>Promise<void>}){
 const [busy,setBusy]=useState(false),lock=useRef(false)
 const shops=dues(rows)
 async function pay(key:string,name:string,g:Group){
  if(lock.current||!boss||!confirm(name+' · '+g.orders.length+' 筆\n確認已收到 '+money(g.sum)+'？確認後將切換批次，不會新增收入。'))return
  lock.current=true;setBusy(true)
  try{await receiveBatch(key,stamp(g))}
  catch{alert('無法確認儲存結果。請檢查同步狀態及最近收款紀錄，勿重複收款。')}
  finally{try{await reload()}finally{setBusy(false);lock.current=false}}
 }
 if(!shops.length)return null
 return <section className="dues"><header><b>本次應收合計</b><strong>{money(shops.reduce((n,s)=>n+(s.current?.sum??0),0))}</strong></header>
 <small>依下單批次 · 點店名核對 · 不自動入帳</small>
 <div><span>店家</span><span>本次應收</span><span>下次預計</span></div>
 {shops.map(({key,name,current,next,more,last,received,changed})=><details key={key}><summary><b>{name} ﹀</b><strong>{label(current)}</strong><span>{label(next)}</span></summary>
 {[current,next].map((g,i)=>g&&<article key={i}><b>{i?'下次預計':'本次待確認'} · {g.orders.length} 筆</b>
 {g.orders.map(o=><p key={o.id}>{new Date(o.time).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})} · {o.id.slice(-6)} · {o.shipped?'已出貨':'待出貨'}　{money(o.cents)}</p>)}</article>)}
 {last&&<p>最近已收 {money(received)} · {new Date(last).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})}</p>}
 {changed&&<p role="alert">已收款訂單金額有異動，請人工核對。</p>}
 {more>0&&<p>另有 {more} 批排隊</p>}
 {boss&&current&&<button type="button" disabled={busy||current.sum<0||!current.orders.every(x=>x.shipped)} onClick={()=>void pay(key,name,current)}>{current.orders.every(x=>x.shipped)?'已收款':'待整批出貨'}</button>}
 </details>)}

 </section>
}