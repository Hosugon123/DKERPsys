import {jinHint} from './lib/liangJinQty'
import {useEffect,useRef,useState} from 'react'
import {aggregateOrderLinesForSave, effectiveOrderDateYmd,getOrderStorageRevisionMs,orderHasStallCountCompleted,orderLineQtyMapsEqual,readMergedOrderByIdFromStores,type OrderHistoryEntry,type FranchiseManagementOrder} from './lib/orderHistoryStorage'
import {recordUpdatedAtMs} from './lib/bundleRecordMerge'
import {roundProcurementQty} from './lib/stallMath'
type Order=OrderHistoryEntry|FranchiseManagementOrder
export type Choice={order:Order,store:string,index:number}
export type AdjustConfig={orders:Order[],blocked:boolean,save:(c:Choice,next:number)=>Promise<void>,label:(o:Order)=>string}
export type AdjustProps={close:()=>void,choices:Choice[],blocked:boolean,save:(c:Choice,next:number)=>Promise<void>}
const money=(x:number)=>'$'+x.toLocaleString('zh-TW',{maximumFractionDigits:2})
export function prepareAdjustment(c:Choice,qty:number){
 const {order,index}=c
 const current=readMergedOrderByIdFromStores(order.id)
 const version=recordUpdatedAtMs(order)
 const target=order.lines[index]
 if(!current||current.status!==order.status||current.status==='已取消'||orderHasStallCountCompleted(current)||!target||!target.productId||
   getOrderStorageRevisionMs(order.id)!==version||!orderLineQtyMapsEqual(current.lines,order.lines)||
   current.lines[index]?.productId!==target.productId||current.lines[index]?.unitPrice!==target.unitPrice||
   current.lines.filter(l=>l.productId===target.productId).length!==1)
   throw Error('訂單已變動或品項不唯一，請重新整理後核對。')
 if(!Number.isFinite(qty)||qty<0||roundProcurementQty(qty)!==qty||qty===target.qty)throw Error('請確認新數量。')
 const totals=aggregateOrderLinesForSave(current.lines.map((l,i)=>i===index?{...l,qty}:l))
 if(!totals.lines.length)throw Error('整張訂單不能為零，請改用取消訂單。')
 return {...totals,version}
}
export default function AdjustControl({config,product,unit}:{config?:AdjustConfig,product:string,unit:string}){
 const [open,show]=useState(false)
 const [notice,note]=useState('')
 if(!config||!product)return null
 const choices:Choice[]=[]
 for(const order of config.orders){
   const index=order.lines.findIndex(l=>l.productId===product&&l.unit===unit&&l.qty>0)
   if(index>=0)choices.push({index,order,store:config.label(order)})
 }
 if(!choices.length)return null
 return <div className="adjustWrap">
 <button className="adjustBtn" type="button" aria-expanded={open} onClick={()=>{note('');show(!open)}}>{open?'收合':'調量'}</button>
 {notice&&<small role="status">{notice}</small>}
 {open&&<AdjustPick close={()=>show(false)} choices={choices} blocked={config.blocked} save={async(c,n)=>{await config.save(c,n);show(false);note('已更新')}}/>}
 </div>
}
function AdjustPick({choices,blocked,save,close}:AdjustProps){
 const modal=useRef<HTMLDialogElement>(null)
 useEffect(()=>{const el=modal.current!;el.showModal();return ()=>el.close()},[])
 const [picked,pick]=useState<Choice|null>(choices.length===1?choices[0]:null)
 const [value,set]=useState(picked?String(picked.order.lines[picked.index].qty):''),[busy,wait]=useState(false),[error,warn]=useState('')
 const guard=useRef(false)
 const qty=Number(value)
 const line=picked?.order.lines[picked.index]
 const valid=value.trim()!==''&&Number.isFinite(qty)&&qty>=0&&roundProcurementQty(qty)===qty
 const next=picked&&valid?aggregateOrderLinesForSave(picked.order.lines.map((l,i)=>i===picked.index?{...l,qty}:l)):null
 async function commit(){
  if(!picked||!valid||blocked||guard.current)return
  guard.current=true;wait(true);warn('')
  try{await save(picked,qty);pick(null)}
  catch(e){warn(e instanceof Error?e.message:'儲存失敗，請重新核對。')}
  finally{guard.current=false;wait(false)}
 }
 return <dialog aria-label="調整貨量" className="pickPanel" ref={modal} onCancel={e=>{e.preventDefault();if(!busy)close()}}>
 <h3>調整貨量 · {choices[0].order.lines[choices[0].index].name}</h3>
 {blocked&&!busy&&<p>請先完成或取消其他訂單編輯。</p>}
 {!picked?choices.map(c=><button type="button" className="pickChoice" key={c.order.id} disabled={blocked} onClick={()=>{pick(c);set(String(c.order.lines[c.index].qty));warn('')}}>
 <b>{c.store} · {c.order.lines[c.index].qty} {c.order.lines[c.index].unit}{jinHint(c.order.lines[c.index].qty,c.order.lines[c.index].unit)}</b><br/>{effectiveOrderDateYmd(c.order)} · 尾碼 {c.order.id.slice(-8)}　調整 ›</button>):
 line&&<><b>{picked.store} · {line.name}　{line.qty} {line.unit}{jinHint(line.qty,line.unit)}</b>
 <p>{effectiveOrderDateYmd(picked.order)} · 尾碼 {picked.order.id.slice(-8)}</p>
 <div className="stepPick">{[-2,-1,0,1,2].map(d=>d?<button key={d} type="button" disabled={busy||!valid||qty+d<0} onClick={()=>set(String(roundProcurementQty(qty+d)))}>{d>0?'+':''}{d}</button>:<input key="qty" aria-label="調整後數量" inputMode="decimal" disabled={busy} value={value} onChange={e=>set(e.target.value)}/>)}</div>
 {next?<p>{line.qty}{jinHint(line.qty,line.unit)} → {qty} {line.unit}{jinHint(qty,line.unit)}　叫貨總額 {money(picked.order.totalAmount)} → {money(next.totalAmount)}{qty===0?'（移除此品項）':''}</p>:<p>請輸入有效數量，最多三位小數。</p>}
 {next&&!next.lines.length&&<p>整張訂單不能為零，請改用取消訂單。</p>}
 {error&&<p role="alert">{error}</p>}
 <button type="button" disabled={busy} onClick={close}>取消</button>
 <button type="button" className="commitPick" disabled={busy||blocked||!next?.lines.length||qty===line.qty} onClick={commit}>{busy?'儲存中…':'確認更新訂單'}</button>
 </>}
 {!picked&&<button type="button" onClick={close}>取消</button>}
 </dialog>
}
