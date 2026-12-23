import {jinHint} from './lib/liangJinQty'
import React,{useState as state} from 'react'
import {AreaChart,Area,ResponsiveContainer,Tooltip,XAxis,YAxis,CartesianGrid} from 'recharts'
import {SlidersHorizontal,Bookmark,Settings2,Download,ChevronRight} from 'lucide-react'
import {buildSalesDays,roll,markets as hqMarkets,week,today,shift,range,presets,Row} from './salesDays'
import './sales.css'
const f=(n:number)=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:2}):'—',cash=(n:number)=>!Number.isFinite(n)?'—':(n<0?'−$':'$')+f(Math.abs(n)),pct=(n:number)=>!Number.isFinite(n)?'—':n.toFixed(1)+'%',delta=(a:number,b:number)=>b&&Number.isFinite(a)?(a>b?'+':'')+pct((a-b)/b*100):'—'
const hqTabs=['總覽','日報','商品','夜市','比較'],periods=['每日','每週','每月'],metrics=['實際營收','應有營業額','收款落差','售出量','剩餘量','剩餘率','商品銷額','估算毛利','毛利率','銷量成長'],fields=['actual','expected','gap','sold','left','rate','rev','profit','margin','growth'] as const
const fmt=(n:number,i:number)=>[5,8,9].includes(i)?pct(n):[3,4].includes(i)?f(n):cash(n)
const ids=[1,2,3,4,5,6,0],hqStores=['直營店','所有店舖加總']
const hqCompare=['前一等長區間','本月與上月','本週與上週','最近兩次同場','不同夜市','自訂兩段期間','去年同期']
function pick(options:string[],v:number,fn:(v:number)=>void,label:string,values=options.map((_,i)=>i)){return <select aria-label={label} value={v} onChange={e=>fn(+e.target.value)}>{options.map((s,i)=><option key={i} value={values[i]}>{s}</option>)}</select>}
function seg(options:string[],v:number,fn:(v:number)=>void){return <div className="seg">{options.map((s,i)=><button key={s} aria-pressed={i===v} onClick={()=>fn(i)}>{s}</button>)}</div>}
function dates(a:string[],set:(a:string[])=>void){return <div className="pair">{a.map((d,i)=><input aria-label={i?'結束日期':'起始日期'} key={i} type="date" value={d} onChange={e=>set(a.map((v,j)=>i===j?e.target.value:v))}/>)}</div>}
function group(a:Row[],p:number){
 let map=new Map<string,Row[]>()
 for(const x of a){let k=p===2?x.date.slice(0,7):p===1?shift(x.date,-((x.w+6)%7)):x.date;if(!map.has(k))map.set(k,[]);map.get(k)!.push(x)}
 return [...map].map(([date,r])=>({date,r}))
}
function download(data:any[][]){
 const str=data.map(row=>'<Row>'+row.map(v=>'<Cell><Data ss:Type="'+(typeof v==='number'&&Number.isFinite(v)?'Number':'String')+'">'+(typeof v==="number"&&!isFinite(v)?"—":String(v)).replaceAll('&','&amp;').replaceAll('<','&lt;')+'</Data></Cell>').join('')+'</Row>').join('')
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="試算"><Table>'+str+'</Table></Worksheet></Workbook>'],{type:'application/vnd.ms-excel'}));a.download='達客銷售報表.xml';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
const initial={k:0,a:range(0),store:0,m:-1,w:-1}
type Props=ReturnType<typeof buildSalesDays>&{key?:string,owner?:string|null,store:number,setStore:(v:number)=>void,goal:number[],settings:React.ReactNode}
export default function Sales({goods,all,store,setStore,goal,settings,owner}:Props){
 const markets=owner?Array.from(week,d=>'週'+d):hqMarkets
 const names=ids.map(j=>markets[j]),stores=owner?['本店']:hqStores
 const tabs=owner?hqTabs.map(t=>t==='夜市'?'星期':t):hqTabs
 const compare=owner?hqCompare.map(t=>t.replace('同場','同星期').replace('夜市','星期')):hqCompare
 const favoritesKey=owner?'dkSalesFavoritesV1:'+owner:'dkSalesFavoritesV1'
 const [query,Q]=state(initial),q={...query,store},[tab,T]=state(0),[panel,P]=state(''),[selected,F]=state(-1),focus=goods[selected]?selected:-1,[period,H]=state(0),[table,V]=state(0),[metric,M]=state(0),[sort,S]=state(6),[mode,C]=state(0),[ma,A]=state(6),[mb,B]=state(1),[ra,R]=state(range(5)),[rb,U]=state(range(6)),[name,N]=state(''),[rev,Z]=state(false)
 const [expanded,expand]=state<Set<string>>(()=>new Set())
 const [saved,D]=state<typeof initial[]>(()=>{try{const a=JSON.parse(localStorage.getItem(favoritesKey)||'[]');return Array.isArray(a)?a:[]}catch{return []}})
 const update=(o:Partial<typeof q>)=>Q({...q,...o}),go=(t:number,i=-1)=>{T(t);F(i);M(t===2?3:0);P('');V(0);document.getElementById('sales')?.scrollIntoView?.({block:'start'})}
 const preset=(k:number)=>update({k,a:range(k)||q.a}),scope=(z:typeof q)=>[stores[z.store],owner?(z.w<0?'所有星期':''):z.m<0?'所有場地':markets[z.m],z.w<0?'':'週'+week[z.w],presets[z.k]].filter(Boolean).join(' · ')
 const rows=(a:string[],m=q.m,w=q.w)=>all.filter(x=>(m<0||m===x.w)&&(w<0||w===x.w)&&x.date>=a[0]&&x.date<=a[1])
 const a=q.k===9?[all[0]?.date||today,today]:q.a,invalid=!a[0]||!a[1]||a[0]>a[1],list=rows(a),days=group(list,0),r=roll(list),target=days.reduce((s,x)=>s+goal[x.r[0].w],0)
 const prev=invalid?[]:rows([shift(a[0],-1-(Date.parse(a[1])-Date.parse(a[0]))/86400000),shift(a[0],-1)])
 const products=goods.map((g,i)=>{let z=roll(list,i),old=roll(prev,i).sold;return {...z,i,name:g.name,growth:old?(z.sold/old-1)*100:NaN,share:r.rev?z.rev/r.rev*100:0}})
 const ranked=products.filter(x=>x.name.includes(name.trim())).sort((a,b)=>((a[fields[sort]]||0)-(b[fields[sort]]||0))*(rev?1:-1))
 const marketRows=ids.map(j=>({j,...roll(list.filter(x=>x.w===j),focus)})).filter(x=>x.days).sort((a,b)=>focus<0?(b.avg||0)-(a.avg||0):b.daily-a.daily)
 const item=products[focus],unit=metric===5?'%':[3,4].includes(metric)?(goods[focus]?.pieceUnit||''):'元'
 function chart(){
 let data=group(list,period).map(x=>({date:x.date,v:+roll(x.r,focus)[fields[metric] as 'actual'].toFixed(2)}))
 data=data.filter(x=>Number.isFinite(x.v));let top=data.reduce((a,b)=>b.v>a.v?b:a,data[0])
 let opts=focus>=0&&item?[3,6,4,5,7]:[0,1,2,3,4,5]
 return <article><header><h2>{focus>=0&&item?item.name:'營業趨勢'}</h2>{pick(opts.map(i=>metrics[i]),metric,M,'趨勢指標',opts)}</header><header>{seg(periods,period,H)}{seg(['圖表','表格'],table,V)}</header>
 {top&&<p>最高 {top.date} {period===1?'該週':''}　<strong>{fmt(top.v,metric)} {[3,4].includes(metric)?unit+jinHint(top.v,unit):''}</strong></p>}
 {table?<div className="scroll">{data.slice().reverse().map(x=><header key={x.date}>{x.date}<b>{fmt(x.v,metric)}{jinHint(x.v,unit)}</b></header>)}</div>:<div style={{height:205}}><ResponsiveContainer width="100%" height="100%"><AreaChart data={data} margin={{top:8,right:12,bottom:0,left:0}}><defs><linearGradient id="amberSales" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--a)" stopOpacity={.34}/><stop offset="100%" stopColor="var(--a)" stopOpacity={.02}/></linearGradient></defs><CartesianGrid vertical={false} strokeDasharray="3 4" stroke="var(--edge)"/><XAxis dataKey="date" minTickGap={18} tickFormatter={d=>period===2?d.slice(2):d.slice(5).replace('-','/')} tickLine={false} axisLine={false}/><YAxis width={43} tickFormatter={n=>Math.abs(n)>=1000?n/1000+'k':n} axisLine={false} tickLine={false}/><Tooltip formatter={(v:any)=>[fmt(+v,metric)+jinHint(+v,unit),metrics[metric]]}/><Area type="linear" dataKey="v" stroke="var(--a)" strokeWidth={2} fill="url(#amberSales)" dot={data.length<15} isAnimationActive={false}/></AreaChart></ResponsiveContainer></div>}
 <small>{period===1?'週一為起始日，首末週依篩選區間。':'只列有紀錄的營業日。'}{!table?' 點圖看數值。':''}</small></article>
 }
 function tiles(pairs:any[][]){return <div className="tiles">{pairs.map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}</div>}
 function marketsList(){return <article><h2>{focus<0?(owner?'各星期平均營收':'夜市 · 場均營收'):'各場平均銷量'}</h2>{marketRows.map(x=><button className="line" key={x.j} onClick={()=>{update(owner?{w:x.j}:{m:x.j});go(focus<0?1:2,focus)}}><header>{markets[x.j]} · {x.days} 場<b>{focus<0?cash(x.avg):x.daily.toFixed(1)+jinHint(x.daily.toFixed(1),goods[focus]?.pieceUnit)}</b></header><progress max={Math.max(1,(focus<0?marketRows[0].avg:marketRows[0].daily)||0)} value={(focus<0?x.avg:x.daily)||0}/><small>{focus<0?'實收 '+cash(x.actual)+'　落差 '+cash(x.gap):'共售 '+f(x.sold)+jinHint(x.sold,goods[focus]?.pieceUnit)+'　銷額 '+cash(x.rev)}　剩餘 {pct(x.rate)}</small></button>)}</article>}
 function ranking(short=false){return <article><header><h2>{short?'商品前五名':'商品排行'}</h2>{short?<button onClick={()=>go(2)}>全部商品 →</button>:<>{pick([6,3,7,8,5,9].map(i=>metrics[i]),sort,S,'排序',[6,3,7,8,5,9])}<button onClick={()=>Z(!rev)}>{rev?'低 → 高':'高 → 低'}</button></>}</header>
 {!short&&<><input type="search" value={name} placeholder="搜尋商品名稱" onChange={e=>N(e.target.value)}/><p>成長率與前一等長區間比，點商品查多月走勢。</p></>}
 {(short?products.slice().sort((a,b)=>b.rev-a.rev).slice(0,5):ranked).map((x,i)=>{let v=x[fields[short?6:sort]];return <button className="line" key={x.i} onClick={()=>go(2,x.i)}><header><span><em>{i+1}</em>{x.name}</span><b>{isFinite(v)?fmt(v,short?6:sort)+(!short&&sort===3?jinHint(v,goods[x.i]?.pieceUnit):''):'—'} ›</b></header><progress max={Math.max(1,...products.map(z=>z.rev))} value={x.rev}/><small>{f(x.sold)}{jinHint(x.sold,goods[x.i]?.pieceUnit)}　銷額 {cash(x.rev)} · 占 {pct(x.share)}　剩 {f(x.left)}{jinHint(x.left,goods[x.i]?.pieceUnit)}</small></button>})}{!short&&!ranked.length&&<p>沒有符合的商品</p>}</article>}
 let l=list,b=prev
 if(mode===1||mode===2){l=rows(range(mode===1?5:3));b=rows(range(mode===1?6:4))}
 if(mode===3){const h=group(rows(range(9),ma,-1),0);l=h.at(-1)?.r||[];b=h.at(-2)?.r||[]}
 if(mode===4){l=rows(a,ma,-1);b=rows(a,mb,-1)}
 if(mode===5){l=rows(ra);b=rows(rb)}
 if(mode===6&&!invalid)b=rows(a.map(d=>String(+d.slice(0,4)-1)+d.slice(4).replace('-02-29','-02-28')))
 const left=roll(l,focus),right=roll(b,focus),label=(a:Row[])=>a.length?a[0].date+(a.at(-1)!.date!==a[0].date?' 至 '+a.at(-1)!.date:''):'無紀錄'
 const cmp=(focus<0?[0,1,2,3,4,5]:[3,6,4,5,7,8]).map(i=>{let k=fields[i] as 'actual';return [metrics[i],fmt(left[k],i),fmt(right[k],i),[5,8].includes(i)?(left[k]-right[k]).toFixed(1)+' 個百分點':delta(left[k],right[k])]})
 if(focus<0)cmp.unshift(['平均實收',cash(left.avg),cash(right.avg),delta(left.avg,right.avg)])
 const alerts=days.map(d=>({date:d.date,...roll(d.r)})).filter(d=>Math.abs(d.gap)>500).reverse()
 const high=products.filter(x=>x.rate>12).sort((x,y)=>y.rate-x.rate)
 function exportSheet(){
 let data:any[][]=[[scope(q),...a,'營業紀錄']]
 if(tab===4)data.push([compare[mode],item?.name||'全品項'],['A',label(l),[3,4].includes(mode)?markets[ma]:scope(q)],['B',label(b),mode===4?markets[mb]:mode===3?markets[ma]:scope(q)],['指標','A','B','變化'],...cmp)
 else {data.push(['日期',owner?'星期':'場地','實收','應有','落差','帶出','售出','剩餘','剩餘率'],...days.map(x=>{const y=roll(x.r);return [x.date,markets[x.r[0].w],y.actual,y.expected,y.gap,y.out,y.sold,y.left,pct(y.rate)]}),['日期','店別','商品','帶出','售出','剩餘','剩餘率','盤點','銷額','估算毛利'])
 for(const x of list)x.lines.forEach((v,i)=>{if(focus<0||focus===i)data.push([x.date,stores[store],goods[i].name,v.out,v.sold,v.left,v.out?pct(100*v.left/v.out):'—',v.missing?'不完整':v.estimated?'估算':v.out?'實盤':'—',v.rev,v.profit])})}
 download(data)
 }
 const toggle=(s:string)=>P(panel===s?'':s)
 return <section className="ds">
 <div className="sales-nav">{seg(tabs,tab,goTab)}<div className="tools"><button aria-label="收藏" onClick={()=>toggle('收藏')}><Bookmark/></button><button aria-label="匯出" onClick={()=>toggle('匯出')}><Download/></button><button aria-label="目標" onClick={()=>toggle('目標')}><Settings2/></button></div></div>
 <button className="query" onClick={()=>toggle('篩選')}><SlidersHorizontal size={17}/>{scope(q)}<ChevronRight size={16}/></button>
 <small>{a.join(' — ')}　{days.length} 個營業日</small>{r.counted<r.days&&<p>已登錄實收 {r.counted} 天，實收與落差僅統計已登錄日。</p>}
 {panel&&<article className="controls"><header><h2>{panel}</h2><button onClick={()=>P('')}>完成 ✓</button></header>
 {panel==='篩選'&&<>{!owner&&pick(stores,q.store,setStore,'店舖')}<div className="chips">{presets.map((v,i)=><button aria-pressed={q.k===i} key={v} onClick={()=>preset(i)}>{v}</button>)}</div>
 {q.k===10&&dates(a,a=>update({a}))}<div className="pair">{!owner&&pick(['所有夜市',...names],q.m,m=>update({m}),'夜市',[-1,...ids])}{pick(['所有星期',...'一二三四五六日'.split('').map(x=>'週'+x)],q.w,w=>update({w}),'星期',[-1,1,2,3,4,5,6,0])}</div><button onClick={()=>{setStore(0);Q(initial)}}>重設條件</button></>}
 {panel==='目標'&&settings}
 {panel==='收藏'&&<><button onClick={()=>save([q,...saved.filter(x=>JSON.stringify(x)!==JSON.stringify(q))])}>＋ 收藏目前條件</button>{saved.map((x,i)=><header key={i}><button onClick={()=>{setStore(x.store);Q({...x,a:range(x.k)||x.a});P('')}}>{scope(x)} {x.k===10&&x.a.join('～')}</button><button onClick={()=>save(saved.filter(y=>y!==x))}>移除</button></header>)}</>}
 {panel==='匯出'&&<><p>Excel 會匯出篩選明細或比較表，PDF 會列印目前分頁。</p><button onClick={exportSheet}>Excel 試算表 (.xml)</button> <button onClick={()=>{P('');setTimeout(()=>window.print(),300)}}>列印 / 存成 PDF</button></>}</article>}
 {tab===0&&<div className="hero"><header>實際營收 <small>截至 {today.slice(5)} · 依目前篩選</small></header><div>{[1,3,5].map(k=>{let z=roll(rows(range(k)));return <button key={k} onClick={()=>preset(k)}>{presets[k]}<b>{z.days?cash(z.actual):'未建檔'}</b></button>})}</div></div>}
 {tab===4?<article>{pick(compare,mode,C,'比較方式')}{pick(['全部商品',...goods.map(x=>x.name)],focus,F,'比較商品',[-1,...goods.map((_,i)=>i)])}
 {[3,4].includes(mode)&&<><p>{owner?'此處星期取代上方星期條件。':'以下場地取代上方夜市與星期條件。'}{mode===3?'使用全部歷史。':''}</p><header>{pick(names,ma,A,'場地 A',ids)}{mode===4&&pick(names,mb,B,'場地 B',ids)}</header></>}
 {mode===5&&<>A{dates(ra,R)}B{dates(rb,U)}</>}
 <p>A　{label(l)} · {left.days} 場<br/>B　{label(b)} · {right.days} 場</p>
 {left.days&&right.days?<><h2>{!item?'每場平均營收':item.name+' · 每場平均銷量'}</h2>{[left,right].map((x,i)=><div key={i}><header>{i?'B':'A'}<b>{focus<0?cash(x.avg):x.daily.toFixed(1)+jinHint(x.daily.toFixed(1),goods[focus]?.pieceUnit)}</b></header><progress max={Math.max(1,...[left,right].map(v=>(focus<0?v.avg:v.daily)||0))} value={(focus<0?x.avg:x.daily)||0}/></div>)}<div className="compare"><b>指標</b><b>A</b><b>B</b><b>變化</b></div>{cmp.map(row=><div key={row[0]} className="compare">{row.map((v,i)=><span key={i}>{v}</span>)}</div>)}<p>變化以 B 為基準。期間天數不同時，請優先比較場均。</p></>:<p>兩組都需有營業紀錄，請調整範圍。</p>}</article>:!list.length?<article>{invalid?'請確認起訖日期':'這段期間沒有符合的營業紀錄。'} <button onClick={()=>{setStore(0);Q(initial)}}>重設</button></article>:<>
 {tab===0&&<><article><header><h2>區間實收</h2><button onClick={()=>go(4)}>比較 ›</button></header><h1>{cash(r.actual)}</h1><p>場均 {cash(r.avg)}　較前期 {delta(r.actual,roll(prev).actual)}</p>{q.store===0&&r.counted===r.days&&target>0&&days.every(x=>goal[x.r[0].w]>0)&&<><progress max={target} value={r.actual}/><small>目標 {cash(target)} · 達成 {pct(r.actual/target*100)}</small></>}
 {tiles([['應有營業額',cash(r.expected)],['實收落差',cash(r.gap)],['總帶出',f(r.out)],['售出量',f(r.sold)],['剩餘量',f(r.left)],['剩餘率',pct(r.rate)]])}</article>{chart()}
 <article><h2>收攤後值得查的事</h2><p>實收落差超過 $500 的有 {alerts.length} 天。</p>{alerts.slice(0,3).map(x=><button className="line" key={x.date} onClick={()=>{update({k:10,a:[x.date,x.date]});go(1)}}>{x.date}　{cash(x.gap)} · 核對盤點與收款 ›</button>)}{high.slice(0,3).map(x=><button className="line" key={x.i} onClick={()=>go(2,x.i)}>{x.name} 剩餘 {pct(x.rate)}，超過 12% · 查看各場銷量 ›</button>)}</article>{ranking(true)}</>}
 {tab===1&&<>{chart()}<article><h2>每日營業明細</h2>{days.slice().reverse().map(x=>{
 const y=roll(x.r)
 return <details key={x.date} open={expanded.has(x.date)} onToggle={e=>{const open=e.currentTarget.open;expand(prev=>{if(prev.has(x.date)===open)return prev;const next=new Set(prev);if(open)next.add(x.date);else next.delete(x.date);return next})}}><summary>{x.date}　{markets[x.r[0].w]}　<b>{cash(y.actual)}</b></summary>
 {tiles([['應有營業額',cash(y.expected)],['實收落差',cash(y.gap)],['總帶出',y.out?f(y.out):'—'],['售出',y.out?f(y.sold):'—'],['剩餘',y.out?f(y.left):'—'],['剩餘率',pct(y.rate)]])}
 {x.r[0].note&&<p>{x.r[0].note}</p>}
 {y.estimated&&<p>含估算餘貨，已在品項旁標記。</p>}
 {y.missing&&<p>部分盤點不完整，數量與比例只計入有效明細。</p>}
 {!y.out&&<p>沒有可計算的盤點數量</p>}
 {expanded.has(x.date)&&<div className="day-lines">
 {goods.map((g,i)=>{const z=x.r[0].lines[i];if(!z.out&&!z.missing)return null
 return <div className="day-row" key={g.id}>
 <div><b>{g.name}</b> <small>{g.pieceUnit}{z.estimated?' · 估算':''}{z.missing?' · 資料不全':''}</small></div>
 <strong>{z.out?cash(z.rev):'—'}</strong>
 <div className="day-counts">{[['帶出',f(z.out)+jinHint(z.out,g.pieceUnit)],['售出',f(z.sold)+jinHint(z.sold,g.pieceUnit)],['剩餘',f(z.left)+jinHint(z.left,g.pieceUnit)],['剩餘率',pct(z.left/z.out*100)]].map(([k,v])=><div key={k}><small>{k}</small><b>{z.out?v:'—'}</b></div>)}</div>
 </div>})}
 </div>}</details>})}</article></>}
 {tab===2&&(item?<><header><button onClick={()=>go(2)}>‹ 排行</button>{pick(goods.map(x=>x.name),focus,F,'商品')}</header>{chart()}<article>{tiles([['售出量',f(item.sold)+jinHint(item.sold,goods[focus]?.pieceUnit)],['平均每場',item.daily.toFixed(1)+jinHint(item.daily.toFixed(1),goods[focus]?.pieceUnit)],['帶出',f(item.out)+jinHint(item.out,goods[focus]?.pieceUnit)],['剩餘',f(item.left)+jinHint(item.left,goods[focus]?.pieceUnit)],['售出率',pct(100-item.rate)],['銷額占比',pct(item.share)],['銷售額',cash(item.rev)],['估算毛利',cash(item.profit)],['毛利率',pct(item.margin)],['毛利貢獻',r.profit?pct(item.profit/r.profit*100):'—']])}<button onClick={()=>go(4,focus)}>比較這個商品 ›</button></article>{marketsList()}</>:ranking())}
 {tab===3&&<>{marketsList()}{chart()}<button onClick={()=>{C(4);go(4)}}>{owner?'選擇兩個星期比較 →':'選擇兩場比較 →'}</button></>}</>}
 <footer>{owner?'本店以營業日的星期分組。':'場地按固定星期推定，臨時換場請按日期查詢。'}數量按各品項盤點單位加總，剩餘率為總剩餘 ÷ 總帶出。銷額優先按盤點時單價推算，估算毛利使用留存批價或目前成本、批價，不含其他費用。</footer>
 </section>
 function goTab(t:number){go(t)}
 function save(x:typeof saved){D(x);localStorage.setItem(favoritesKey,JSON.stringify(x))}
}
