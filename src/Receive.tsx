import {jinHint} from './lib/liangJinQty'
import AdjustControl,{type AdjustConfig} from './AdjustPick'
import {useState} from 'react'
import {readSession} from './lib/authSession'
type Item={productId:string,name:string,unit:string,qty:number}
export default function Receive({id,lines,adjust}:{id:string,lines:Item[],adjust?:AdjustConfig}){
 const key=JSON.stringify(['receipt-v1',readSession()?.userId,id])
 const [marks,set]=useState<Record<string,number>>(()=>{try{return JSON.parse(localStorage.getItem(key)||'{}')||{}}catch{return {}}})
 const [only,filter]=useState(false)
 const [error,show]=useState(false)
 const items=lines.map((l,i)=>({...l,k:JSON.stringify([l.productId||l.name,l.unit,lines.slice(0,i).filter(x=>x.productId===l.productId).length])}))
 const left=items.filter(x=>marks[x.k]!==x.qty)
 function save(v:typeof marks){set(v);try{localStorage.setItem(key,JSON.stringify(v));show(false)}catch{show(true)}}
 if(!items.length)return null
 return <details className="receive"><summary><strong>收貨核對</strong><span>{left.length?'還差 '+left.length+' 項':'全部核對完成'}　{items.length-left.length}/{items.length}</span></summary>
 <progress max={items.length} value={items.length-left.length}/>
 <p>照出貨單逐項點選，再點一次取消。勾選只存本機。確認調量會修改訂單與金額。</p>
 {error&&<p role="alert">裝置無法儲存進度，請勿重新整理。</p>}
 <div className="receiveTools"><button type="button" aria-pressed={!only} onClick={()=>filter(false)}>全部 {items.length}</button><button type="button" aria-pressed={only} onClick={()=>filter(true)}>未核對 {left.length}</button></div>
 {(only?left:items).map(x=><div className="receiveRow" key={x.k}><label data-done={marks[x.k]===x.qty}><b>{x.name}</b><span>{x.qty} {x.unit}<small>{jinHint(x.qty,x.unit)}</small></span><input type="checkbox" checked={marks[x.k]===x.qty} onChange={e=>save({...marks,[x.k]:e.target.checked?x.qty:0})}/></label><AdjustControl config={adjust} product={x.productId} unit={x.unit}/></div>)}
 {!left.length&&<p role="status">✓ 這張單已全部核對。可切回「全部」修改。</p>}
 {left.length!==items.length&&<button type="button" onClick={()=>{if(confirm('清除這張單的核對記號？'))save({})}}>重新核對這張單</button>}
 </details>
}
