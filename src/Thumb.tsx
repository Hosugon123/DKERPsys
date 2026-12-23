import {jinHint} from './lib/liangJinQty'
import {useState,useEffect,useRef} from 'react'
import {createPortal} from 'react-dom'
import {Clock3,Keyboard,ChevronLeft,Delete,Check,ChevronRight,ListChecks,ScanLine} from 'lucide-react'
import './Thumb.css'
type Row={item:{id:string,name:string,pieceUnit:string},c:{out:number,remain:number,sold:number,soldRevenue:number,leftRatePct:number,remainUnfilled:boolean},line:{remain:string,remainSource?:string,soldAt?:string}}
type Props={key?:string,rows:Row[],label:string,close:()=>void,review:()=>void,save:(ids:string[],n:string,time?:string)=>void}
const f=(n:number)=>n.toLocaleString('zh-TW',{maximumFractionDigits:3})
const times=Array.from({length:11},(_,i)=>String(17+Math.floor(i/2))+':'+(i%2?'30':'00'))
export default function Thumb({rows,label,close,review,save}:Props){
 const items=rows.filter(x=>x.c.out>0)
 const pending=items.filter(x=>x.c.remainUnfilled)
 const [only,filter]=useState(false),[fast,mode]=useState(false),[id,select]=useState(''),[fresh,replace]=useState(true),[warning,warn]=useState('')
 const [undo,remember]=useState<string[]>([])
 const selected=items.find(x=>x.item.id===id)
 const ref=useRef<HTMLDivElement>(null)
 const val=selected?.line.remain||'0'
 const [target,askTime]=useState('')
 const picking=items.find(x=>x.item.id===target)
 function finishTime(time?:string){
  if(!picking)return
  save([target],'0',time)
  remember(undo.filter(k=>k!==target))
  askTime('')
  if(fast)go()
  else edit('')
 }
 const next=(after:string)=>{const index=items.findIndex(x=>x.item.id===after);return [...items.slice(index+1),...items.slice(0,index)].find(x=>x.c.remainUnfilled&&x.item.id!==after)?.item.id||''}
 function edit(key:string){select(key);replace(true);warn('')}
 function go(){const key=fast?next(id):'';edit(key);if(!key)mode(false)}
 function write(k:string){
  if(undo.includes(id))remember(undo.filter(k=>k!==id))
  if(!selected)return
  let v=fresh?'':val
  if(k==='⌫')v=val.slice(0,-1)
  else if(k==='清空')v=''
  else if(k==='售完')v='0'
  else if(k==='確認') {if(selected.c.remainUnfilled)save([id],'0');go();return}
  else if(k==='−1'||k.startsWith('+'))v=String(Math.max(0,Math.round((Number(val)+(k==='−1'?-1:Number(k)))*1000)/1000))
  else if(k==='.')v=v.includes('.')?v:(v||'0')+'.'
  else v=(v+k).replace(/^0+(?=\d)/,'')
  if(!/^\d*(\.\d{0,3})?$/.test(v)){warn('小數最多 3 位');return}
  const extra=k==='0'&&Number(v)>0&&!v.includes('.')&&Number(v)>=selected.c.out*.75
  if(Number(v)>selected.c.out){warn((k==='0'?'可能多打了 0 · ':'')+'剩餘不可超過帶出 '+f(selected.c.out));return}
  warn(extra?'接近帶出量，請確認是否多打了 0':'')
  replace(k==='售完'||k.startsWith('+')||k==='−1')
  save([id],v,Number(v)===0&&v!==''?selected.line.soldAt:undefined)
 }
 useEffect(()=>{if(id&&!fast)ref.current?.querySelector('[aria-current=true]')?.scrollIntoView?.({block:'nearest'})},[id,fast])
 function bulk(){
  if(!pending.length||!confirm('將 '+pending.length+' 項未盤商品標成售完？\n'+pending.map(x=>x.item.name).join('、')))return
  const a=pending.map(x=>x.item.id);remember(a);save(a,'0');edit('');mode(false)
 }
 const show=items.filter(x=>!only||x.c.remainUnfilled||x.item.id===id)
 const left=pending.length,total=items.length
 return createPortal(<div className="thumb" role="dialog" aria-modal="true" aria-label="單手盤點">
 <div className="thumbHead"><button onClick={close} aria-label="回原盤點頁"><ChevronLeft/></button><div><b>攤上盤點</b><small>{label}</small></div><strong>{total-left} / {total}<small>{left?'未盤 '+left+' 項':'已盤完'}</small></strong></div>
 <progress value={total-left} max={total||1}/>
 <div className="thumbTabs"><button aria-pressed={!fast} onClick={()=>{mode(false);edit('')}}><ListChecks size={17}/>清單</button><button aria-pressed={fast} onClick={()=>{mode(true);edit(id||pending[0]?.item.id||items[0]?.item.id)}}><ScanLine size={17}/>單品快盤</button>
 {!fast?<button aria-pressed={only} onClick={()=>{filter(!only);edit('')}}>{only?'顯示全部':'只看未盤'}</button>:<button onClick={()=>{const k=next(id);if(k)edit(k)}} disabled={!next(id)}>跳過</button>}</div>
 <div className="thumbList" ref={ref}>
 {!fast&&show.map(({item:x,c,line})=><div key={x.id} aria-current={id===x.id} className={'thumbLine '+(c.remainUnfilled?'':'done')}>
 <button onClick={()=>edit(x.id)}><div><b>{x.name}</b><small>帶 {f(c.out)} {x.pieceUnit}{jinHint(c.out,x.pieceUnit)}</small></div>
 <div><b>剩 {f(c.remain)}{!c.remainUnfilled&&jinHint(c.remain,x.pieceUnit)}</b><small>{c.remainUnfilled?'未盤':line.remainSource==='estimated'?'估算':c.remain===0?line.soldAt||'售完':'已盤'}</small></div>
 </button>
 <button aria-label={x.name+' 售完'} onClick={()=>askTime(x.id)}>{!c.remainUnfilled&&c.remain===0?'時間':'售完'}</button></div>)}
 {fast&&selected&&<div className="thumbFocus"><small>第 {items.indexOf(selected)+1} 項 · 帶出 {f(selected.c.out)} {selected.item.pieceUnit}{jinHint(selected.c.out,selected.item.pieceUnit)}</small><h2>{selected.item.name}</h2>
 <p>{selected.c.remainUnfilled?'未盤':selected.c.remain===0?selected.line.soldAt||'售完':'已盤'}</p></div>}
 {!show.length&&<div className="thumbFocus">已無未盤品項</div>}
 </div>
 {selected?<div className="thumbPad">
 <div className="thumbValue"><button onClick={()=>{mode(false);edit('')}}>收起</button><b><small><Keyboard size={15}/>輸入剩餘</small>{selected.item.name}</b><strong>剩 {val} {selected.item.pieceUnit}{jinHint(val,selected.item.pieceUnit)}</strong></div>
 {warning&&<div role="alert">{warning}</div>}

 <Keys write={write}/>
 <div className="thumbActions"><button className="primary" onClick={()=>write('確認')}><Check size={18}/>{fast&&next(id)?'確認，下一項':'確認'}</button><button onClick={()=>askTime(id)}>{!selected.c.remainUnfilled&&selected.c.remain===0?'售完時間':'售完'}</button></div>
 </div>:<div className="thumbFoot"><small>草稿存於本機 · 點商品輸入剩餘</small>
 {undo.length>0&&<button onClick={()=>{save(undo.filter(k=>items.some(x=>x.item.id===k&&x.line.remain==='0'&&!x.line.soldAt)),'');remember([])}}>復原整批售完</button>}
 <div className="thumbActions"><button className="primary" onClick={()=>left?edit(pending[0].item.id):review()}>{left?'盤下一項':'核對營收'}<ChevronRight size={18}/></button>
 <button disabled={!left} onClick={bulk}>未盤全售完</button></div></div>}
 {picking&&<div className="whenShade" onClick={e=>{if(e.target===e.currentTarget)askTime('')}}>
 <section className="whenSheet" role="dialog" aria-modal="true" aria-label="選擇售完時間">
 <header><Clock3 size={21}/><strong>{picking.item.name} · 幾點售完？</strong></header>
 <p>{picking.c.remain>0?'原剩 '+f(picking.c.remain)+' '+picking.item.pieceUnit+jinHint(picking.c.remain,picking.item.pieceUnit)+'，儲存後改為 0。':''}點時間就儲存，{fast&&next(target)?'自動換下一項。':'回到清單。'}</p>
 <div className="whenGrid">{times.map(t=><button key={t} aria-pressed={picking.line.soldAt===t} onClick={()=>finishTime(t)}>{t}</button>)}</div>
 <div className="thumbActions"><button className="primary" onClick={()=>finishTime()}>{picking.line.soldAt?'清除時間，保留售完':'略過時間，記售完'}</button><button onClick={()=>askTime('')}>取消</button></div>
 </section></div>}
 </div>,document.body)
}
function Keys({write}:{write:(k:string)=>void}){return <div className="thumbKeys">{['1','2','3','+5','4','5','6','+1','7','8','9','−1','.','0','⌫','清空'].map(k=><button key={k} aria-label={k==='⌫'?'退一位':k} onClick={()=>write(k)}>{k==='⌫'?<Delete size={21}/>:k}</button>)}</div>}
export function Manual({rows,save,close,label,out}:Props&{out:(id:string,n:string)=>void}){
 const [only,filter]=useState(false),[all,showAll]=useState(false)
 const [id,pick]=useState(''),[field,setField]=useState<'帶出'|'剩餘'>('剩餘')
 const [v,set]=useState(''),[fresh,replace]=useState(true),[warning,warn]=useState('')
 const ref=useRef<HTMLDivElement>(null)
 const active=rows.filter(x=>x.c.out>0||x.c.remain>0)
 const pending=active.filter(x=>x.c.remainUnfilled)
 const r=rows.find(x=>x.item.id===id)
 function edit(row:Row,k:typeof field){
   pick(row.item.id);setField(k);set(String(k==='帶出'?row.c.out:row.c.remain));replace(true);warn('')
 }
 useEffect(()=>{if(id)ref.current?.querySelector('[aria-current=true]')?.scrollIntoView?.({block:'nearest'})},[id])
 function write(k:string){
  if(!r)return
  let n=fresh?'':v
  if(k==='⌫')n=v.slice(0,-1)
  else if(k==='清空')n=''
  else if(k==='−1'||k.startsWith('+'))n=String(Math.max(0,Math.round((Number(v)+(k==='−1'?-1:Number(k)))*1000)/1000))
  else if(k==='.')n=n.includes('.')?n:(n||'0')+'.'
  else n=(n+k).replace(/^0+(?=\d)/,'')
  if(!/^\d*(\.\d{0,3})?$/.test(n)||!Number.isFinite(Number(n))){warn('請輸入有效數量，最多 3 位小數');return}
  set(n);replace(k.startsWith('+')||k==='−1')
  warn(field==='帶出'&&Number(n)<r.c.remain?'帶出不能少於剩餘':field==='剩餘'&&Number(n)>r.c.out?'剩餘不能超過帶出':k==='0'&&Number(n)>0&&!n.includes('.')?'請確認是否多打了 0':'')
 }
 const invalid=r&&(field==='帶出'?(v===''||Number(v)<r.c.remain):Number(v)>r.c.out)
 function commit(){
  if(!r||invalid)return
  if(field==='帶出'){try{out(id,String(Number(v)))}catch{warn('異動紀錄儲存失敗，數量未變更');return}}
  else save([id],v===''?'':String(Number(v)),v!==''&&Number(v)===0?r.line.soldAt:undefined)
  pick('')
 }
 return createPortal(<div className="thumb manual" role="dialog" aria-modal="true" aria-label="逐項明細與手動調整">
 <div className="thumbHead"><button onClick={close} aria-label="返回明細"><ChevronLeft/></button><div><b>手動調整</b><small>{label}</small></div><strong>{active.length-pending.length} / {active.length}<small>已盤項目</small></strong></div>
 <div className="thumbTabs">{['已帶出','只看未盤','全部商品'].map((t,i)=><button key={t} aria-pressed={i===(all?2:only?1:0)} onClick={()=>{filter(i===1);showAll(i===2);pick('')}}>{t}</button>)}</div>
 <div className="manualCols"><span>商品</span><span>帶出</span><span>剩餘</span></div>
 <div className="thumbList" ref={ref}>
 {(all?rows:only?pending:active).map(x=><div key={x.item.id} className="manualRow" aria-current={id===x.item.id}>
 <div><b>{x.item.name}</b><small>{x.item.pieceUnit} · {!x.c.out?'未帶出':x.c.remainUnfilled?'未盤':x.line.remainSource==='estimated'?'估算':x.c.remain?'已盤':x.line.soldAt||'售完'}</small></div>
 {(['帶出','剩餘'] as const).map(k=><button key={k} aria-label={x.item.name+k} aria-pressed={id===x.item.id&&field===k} onClick={()=>edit(x,k)}>{f(k==='帶出'?x.c.out:x.c.remain)}<small>{k==='剩餘'&&x.c.remainUnfilled?'':jinHint(k==='帶出'?x.c.out:x.c.remain,x.item.pieceUnit)}</small></button>)}</div>)}
 {!(all?rows:only?pending:active).length&&<div className="thumbFocus">{only?'沒有未盤商品':'可從「全部商品」新增帶出數量'}</div>}</div>
 {r?<div className="thumbPad"><div className="thumbValue"><button onClick={()=>pick('')}>取消</button><b><small>修改{field}</small>{r.item.name}</b><strong>{v||'—'} {r.item.pieceUnit}{jinHint(v,r.item.pieceUnit)}</strong></div>
 {warning&&<div role="alert">{warning}</div>}<Keys write={write}/><div className="thumbActions"><button className="primary" disabled={!!invalid} onClick={commit}>{field==='剩餘'&&!v?'改為未盤':'確認修改'+field}</button></div></div>
 :<div className="thumbFoot"><small>點數字調整，確認後存入草稿</small><div className="thumbActions"><button className="primary" onClick={close}>返回明細</button></div></div>}
 </div>,document.body)
}


