import {jinHint} from './lib/liangJinQty'
import AdjustControl,{type AdjustConfig} from './AdjustPick'
import {readSession} from './lib/authSession'
import {useState} from 'react'
import {ClipboardCheck,ChevronDown} from 'lucide-react'
type Slip={orderId:string,storeLabel:string,lines:{name:string,qty:number,unit:string,productId:string}[]}
export default function CheckGoods({slips,adjust}:{slips:Slip[],adjust?:AdjustConfig}){
 const stores=Array.from(new Set(slips.map(x=>x.storeLabel)))
 const items=new Map<string,{product:string,name:string,unit:string,counts:number[],signature:string[]}>()
 for(const s of slips)for(const l of s.lines){
 const key=JSON.stringify([l.productId||l.name,l.unit])
 const x=items.get(key)||{product:l.productId,name:l.name,unit:l.unit,counts:stores.map(()=>0),signature:[] as string[]}
 x.counts[stores.indexOf(s.storeLabel)]+=l.qty
 x.signature.push(JSON.stringify([s.orderId,s.storeLabel,l.qty]))
 items.set(key,x)
 }
 const storageKey='dk-picking-v1:'+readSession()?.userId
 const [failed,warn]=useState(false)
 const [checked,set]=useState<Record<string,string>>(()=>{try{return JSON.parse(localStorage.getItem(storageKey)||'{}')||{}}catch{return {}}})
 const entries=[...items].map(([key,x])=>({...x,key,sig:JSON.stringify(x.signature.sort())}))
 const done=entries.filter(x=>checked[x.key]===x.sig).length
 function save(a:typeof checked){set(a);try{localStorage.setItem(storageKey,JSON.stringify(a));warn(false)}catch{warn(true)}}
 return <details className="verify" data-complete={done===items.size&&done>0}><summary><ClipboardCheck size={18}/>出貨核對 <span>{done} / {items.size} 項</span><ChevronDown size={17}/></summary>
 {failed&&<p role="alert">無法儲存核對進度，請勿重新整理。</p>}
 <progress value={done} max={entries.length||1}/>
 <p>依列印總和核對全部待出貨訂單。勾選只存於此裝置，不會出貨。確認調量會修改指定訂單與金額。</p>
 <div className="verifyGrid"><table><thead><tr><th>商品</th>{stores.map(s=><th key={s}>{s}</th>)}<th>總量</th></tr></thead><tbody>
 {entries.map(x=><tr key={x.key} data-done={checked[x.key]===x.sig}><th><label><input type="checkbox" checked={checked[x.key]===x.sig} onChange={e=>save({...checked,[x.key]:e.target.checked?x.sig:''})}/>{x.name}</label></th>{x.counts.map((n,i)=><td key={i}>{+n.toFixed(3)||'—'}{n>0&&<small>{jinHint(+n.toFixed(3),x.unit)}</small>}</td>)}<td><b>{+x.counts.reduce((a,b)=>a+b,0).toFixed(3)}</b> {x.unit}<small>{jinHint(+x.counts.reduce((a,b)=>a+b,0).toFixed(3),x.unit)}</small><AdjustControl config={adjust} product={x.product} unit={x.unit}/></td></tr>)}
 </tbody></table></div>
 {done>0&&<button type="button" onClick={()=>{if(confirm('清除全部核對記號？'))save({})}}>清除核對記號</button>}
 </details>
}
