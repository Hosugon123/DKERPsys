import {useMemo,useState} from 'react'
import {range,roll,presets,type buildSalesDays} from '../salesDays'
import {project} from '../pricing'

type Shop=ReturnType<typeof buildSalesDays>&{id:string,name:string}
const direct:Record<string,number>={黑輪:10,雞皮:16,鴨皮:15,鴨胗:30,鴨頭:57.5,鴨翅:28.5}
const retail:Record<string,number>={黑輪:10,鴨胗:30,鴨翅:30,雞皮:18,豆包:25,鴨脖子:40}
const wholesale:Record<string,number>={黑輪:4.75,米血:7,豆皮:7,雞皮:7.4,豆包:11,鴨翅:16.5,樓梯:9,大腸:16,鳥蛋:2.8,鴨胗:16,鴨脖子:21,鴨頭:26,豆干:13}
const fmt=(v:number)=>v.toLocaleString('zh-TW',{maximumFractionDigits:2})
const delta=(v:number)=>(v>0?'+':'')+fmt(v)
const box='rounded-xl border border-zinc-700 p-2 bg-zinc-800 text-base'
export default function PriceLab({shops}:{shops:Shop[]}){
 const [period,setPeriod]=useState(0),[drop,setDrop]=useState(0),[store,setStore]=useState('hq')
 const [plan,setPlan]=useState(false),[edits,setEdits]=useState<Record<string,string>>({})
 const [start,end]=range(period)
 const history=useMemo(()=>shops.map(s=>{
   const days=s.all.filter(d=>d.date>=start&&d.date<=end)
   return {...s,days:days.length,items:s.goods.map((g,i)=>({...g,...roll(days,i)})).filter(g=>g.sold>0)}
 }),[shops,start,end])
 const results=history.map(s=>{
   const hq=s.id==='hq'
   const rows=s.items.map(g=>{
     const name=g.name.replace(/^#/,'').trim(),pk=s.id+':'+g.id,ck='wh:'+g.id
     const old=g.rev/g.sold,buy=(g.rev-g.profit)/g.sold
     const price=Number(edits[pk]|| (plan&&(hq?direct:retail)[name])||old)
     const cost=hq?buy:Number(edits[ck]||(plan&&wholesale[name])||buy)
     return {...g,pk,ck,old,buy,price,cost}
   })
   return {...s,rows,...project(rows,drop)}
 })
 const active=results.find(s=>s.id===store)||results[0]
 function field(k:string,v:number,label:string){
   return <label className="min-w-0">{label}<input className={box+' w-full'} type="number" inputMode="decimal" min="0" step="any" onBlur={()=>{if(edits[k]===''){const copy={...edits};delete copy[k];setEdits(copy)}}} placeholder={fmt(v)} value={edits[k]??String(+v.toFixed(4))} onChange={e=>{if(e.target.value===''||+e.target.value>0)setEdits({...edits,[k]:e.target.value})}}/></label>
 }
 return <div className="space-y-3 text-sm">
   <p>以盤點售量及歷史單位均價估算，含估算餘貨。缺漏不補算。關閉即清除，不寫入售價。</p>
   <div className="flex gap-2 flex-wrap">
    <select className={box} aria-label="期間" value={period} onChange={e=>setPeriod(+e.target.value)}>{[0,8,5,6].map(i=><option key={i} value={i}>{presets[i]}</option>)}</select>
    <select className={box} aria-label="調整零售價品項銷量降幅" value={drop} onChange={e=>setDrop(+e.target.value)}>{[0,5,10,15].map(i=><option key={i} value={i}>改零售價品項掉量 {i}%</option>)}</select>
    <button className={box} onClick={()=>{setPlan(true);setEdits({})}}>套用元旦建議（取代手調）</button>
    <button className={box} onClick={()=>{setPlan(false);setEdits({});setDrop(0)}}>還原歷史</button>
   </div>
   <p>{start} ～ {end} · {plan?'元旦建議':'歷史均價'}{Object.keys(edits).length?'＋手調':''} · 總部批發收入變動 $ {delta(results.slice(1).reduce((a,s)=>a+s.wholesale,0))}（售量推估）</p>
   <div className="grid gap-2 sm:grid-cols-3">{results.map(s=><button key={s.id} onClick={()=>setStore(s.id)} aria-pressed={s===active} className={box+' text-left '+(s===active?'ring-2 ring-amber-500':'')}>
    <strong>{s.name} · {s.days} 天</strong>
    {s.margin===null?' 無有效銷額':<><div>營收 {fmt(s.base)} → {fmt(s.sales)}</div><div>增減 {delta(s.gain)}</div>{s.id!=='hq'&&<div>毛利 {fmt(s.margin)}% · {s.margin<50?'偏低':s.margin>55?'高於目標':'達標'}<br/>毛利額 {delta(s.profitGain)}</div>}</>}
   </button>)}</div>
   <p>{active.name} · 點上方切店。零售均價分店設定，批價各加盟店共用。組合價請換算每單位均價。</p>
   <div className="max-h-[55vh] overflow-auto divide-y divide-zinc-700">{active.rows.map(g=><div key={g.id} className="py-3">
    <strong>{g.name} · 售 {fmt(g.sold)} {g.pieceUnit}{g.estimated?'（含估）':''}{g.missing?'（有缺漏）':''}</strong>
    <div className="flex gap-3">{field(g.pk,g.price,'零售／'+g.pieceUnit+' 原 '+fmt(g.old))}{active.id!=='hq'&&field(g.ck,g.cost,'批價／'+g.pieceUnit+' 原 '+fmt(g.buy))}</div>
   </div>)}</div>
 </div>
}
