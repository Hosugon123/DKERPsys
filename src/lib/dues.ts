export type Receipt={at:string,by:string,cents:number}
export type Input={id:string,createdAt:string,status:string,statusUpdatedAt?:string,totalAmount:number,receipt?:Receipt}
export function dueRow(o:Input,store:string,name:string){
 return {id:o.id,store,name,time:Date.parse(o.createdAt),shippedAt:Date.parse(o.statusUpdatedAt||o.createdAt),cents:Math.round(o.totalAmount*100),shipped:o.status==='已完成',cancel:o.status==='已取消',receipt:o.receipt}
}
type Row=ReturnType<typeof dueRow>
export type Group={day:string,end:number,orders:Row[],sum:number}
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

export const stamp=(g:Group)=>JSON.stringify(g.orders.map(x=>[x.id,x.cents]).sort())
const cutoff=Date.parse('2026-12-21T16:16:00+08:00')
export function dues(rows:Row[]){
 return Array.from(batches(rows),([key,list])=>{
  const old=[...list].reverse().find(g=>g.orders.some(o=>o.shipped&&o.time<cutoff&&o.shippedAt<cutoff))
  const valid=list.slice(old?list.indexOf(old):0)
  const pending=valid.flatMap(g=>{
   const orders=g.orders.filter(o=>!o.receipt)
   return orders.length?[{...g,orders,sum:orders.reduce((n,o)=>n+o.cents,0)}]:[]
  })
  const current=pending[0]?.orders.some(x=>x.shipped)?pending[0]:undefined
  const next=pending[current?1:0]
  const paid=valid.flatMap(g=>g.orders).filter(x=>x.receipt)
  const last=paid.map(x=>x.receipt!.at).sort().pop()
  const received=paid.filter(x=>x.receipt!.at===last).reduce((n,x)=>n+x.receipt!.cents,0)
  const changed=paid.some(x=>x.cents!==x.receipt!.cents)
  return {key,name:list[list.length-1].orders[0].name,current,next,last,received,changed,more:pending.length-Number(!!current)-Number(!!next)}
 })
}
