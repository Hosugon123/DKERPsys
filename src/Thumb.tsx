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
 <div className="thumbHead"><button onClick={close} aria-label="回原盤點頁"><ChevronLeft/></button><div><b>攤上盤點</b><small>{label} · 試用</small></div><strong>{total-left} / {total}<small>{left?'未盤 '+left+' 項':'已盤完'}</small></strong></div>
 <progress value={total-left} max={total||1}/>
 <div className="thumbTabs"><button aria-pressed={!fast} onClick={()=>{mode(false);edit('')}}><ListChecks size={17}/>清單</button><button aria-pressed={fast} onClick={()=>{mode(true);edit(id||pending[0]?.item.id||items[0]?.item.id)}}><ScanLine size={17}/>單品快盤</button>
 {!fast?<button aria-pressed={only} onClick={()=>{filter(!only);edit('')}}>{only?'顯示全部':'只看未盤'}</button>:<button onClick={()=>{const k=next(id);if(k)edit(k)}} disabled={!next(id)}>跳過</button>}</div>
 <div className="thumbList" ref={ref}>
 {!fast&&show.map(({item:x,c,line})=><div key={x.id} aria-current={id===x.id} className={'thumbLine '+(c.remainUnfilled?'':'done')}>
 <button onClick={()=>edit(x.id)}><div><b>{x.name}</b><small>帶 {f(c.out)} {x.pieceUnit}　售 {c.remainUnfilled?'—':f(c.sold)}</small></div>
 <div><b>剩 {f(c.remain)}</b><small>{c.remainUnfilled?'未盤':line.remainSource==='estimated'?'估算':c.remain===0?line.soldAt||'售完':f(c.leftRatePct)+'%'}</small></div>
 <div><strong>{c.remainUnfilled?'—':'$'+f(c.soldRevenue)}</strong><small>預估銷額</small></div></button>
 <button aria-label={x.name+' 售完'} onClick={()=>askTime(x.id)}>{!c.remainUnfilled&&c.remain===0?'時間':'售完'}</button></div>)}
 {fast&&selected&&<div className="thumbFocus"><small>第 {items.indexOf(selected)+1} 項 · 帶出 {f(selected.c.out)} {selected.item.pieceUnit}</small><h2>{selected.item.name}</h2>
 <p>售出 {selected.c.remainUnfilled?'—':f(selected.c.sold)}　剩餘率 {selected.c.remainUnfilled?'—':f(selected.c.leftRatePct)+'%'}</p>
 <p>預估銷額　{selected.c.remainUnfilled?'—':'$'+f(selected.c.soldRevenue)}</p></div>}
 {!show.length&&<div className="thumbFocus">已無未盤品項</div>}
 </div>
 {selected?<div className="thumbPad">
 <div className="thumbValue"><button onClick={()=>{mode(false);edit('')}}>收起</button><b><small><Keyboard size={15}/>輸入剩餘</small>{selected.item.name}</b><strong>剩 {val} {selected.item.pieceUnit}</strong></div>
 {warning&&<div role="alert">{warning}</div>}

 <div className="thumbKeys">{['1','2','3','+5','4','5','6','+1','7','8','9','−1','.','0','⌫','清空'].map(k=><button key={k} aria-label={k==='⌫'?'退一位':k} onClick={()=>write(k)}>{k==='⌫'?<Delete size={21}/>:k}</button>)}</div>
 <div className="thumbActions"><button className="primary" onClick={()=>write('確認')}><Check size={18}/>{fast&&next(id)?'確認，下一項':'確認'}</button><button onClick={()=>askTime(id)}>{!selected.c.remainUnfilled&&selected.c.remain===0?'售完時間':'售完'}</button></div>
 </div>:<div className="thumbFoot"><small>試用資料 · 草稿存於本機 · 點商品輸入剩餘</small>
 {undo.length>0&&<button onClick={()=>{save(undo.filter(k=>items.some(x=>x.item.id===k&&x.line.remain==='0'&&!x.line.soldAt)),'');remember([])}}>復原整批售完</button>}
 <div className="thumbActions"><button className="primary" onClick={()=>left?edit(pending[0].item.id):review()}>{left?'盤下一項':'核對營收'}<ChevronRight size={18}/></button>
 <button disabled={!left} onClick={bulk}>未盤全售完</button></div></div>}
 {picking&&<div className="whenShade" onClick={e=>{if(e.target===e.currentTarget)askTime('')}}>
 <section className="whenSheet" role="dialog" aria-modal="true" aria-label="選擇售完時間">
 <header><Clock3 size={21}/><strong>{picking.item.name} · 幾點售完？</strong></header>
 <p>{picking.c.remain>0?'原剩 '+f(picking.c.remain)+' '+picking.item.pieceUnit+'，儲存後改為 0。':''}點時間就儲存，{fast&&next(target)?'自動換下一項。':'回到清單。'}</p>
 <div className="whenGrid">{times.map(t=><button key={t} aria-pressed={picking.line.soldAt===t} onClick={()=>finishTime(t)}>{t}</button>)}</div>
 <div className="thumbActions"><button className="primary" onClick={()=>finishTime()}>{picking.line.soldAt?'清除時間，保留售完':'略過時間，記售完'}</button><button onClick={()=>askTime('')}>取消</button></div>
 </section></div>}
 </div>,document.body)
}