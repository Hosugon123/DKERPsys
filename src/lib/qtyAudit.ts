import {readSession} from './authSession'
import {getDataScopeContext} from './dataScope'
import {listSystemUsers} from './systemUsersStorage'
import {readMergedOrderByIdFromStores,orderMatchesSessionScope,resolveOrderDataScopeId,type OrderHistoryLine} from './orderHistoryStorage'
import {resolveOrderStoreLabel} from './orderStoreLabel'
export type Change={product:string,name:string,unit:string,before:number,after:number,price:number}
export type Entry={id:string,order:string,scope:string,store:string,by:string,account:string,user:string,at:string,source:'帶出草稿'|'銷售更正'|'訂單已儲存',changes:Change[]}
import {queueRemoteStorageKeysForPush} from '../services/remoteSyncHub'
export const auditKey='dongshan_quantity_audit_v1'
export const notice='dk-quantity-logged'
export function record(order:string,source:Entry['source'],changes:Change[]){
 const actual=changes.filter(x=>x.before!==x.after)
 if(!actual.length)return
 const ctx=getDataScopeContext(),session=readSession()
 const actor=listSystemUsers().find(x=>x.id===session?.userId)
 const raw=readMergedOrderByIdFromStores(order)
 const scope=raw&&resolveOrderDataScopeId(raw)
 if(!actor||!session||!raw||!scope||!orderMatchesSessionScope(raw)||ctx.role==='unknown'||ctx.orderScopeMissing||actor.id!==ctx.userId||actor.role!==session.role||actual.some(x=>![x.before,x.after,x.price].every(Number.isFinite)))throw Error('無法核對修改人或店別，變更未儲存')
 const entry:Entry={id:crypto.randomUUID(),at:new Date().toISOString(),scope,order,store:resolveOrderStoreLabel({...raw,actorRole:'actorRole' in raw?raw.actorRole:'admin'}),source,by:actor.name||actor.loginId||actor.id,account:actor.loginId||actor.id,user:actor.id,changes:actual}
 const old=localStorage.getItem(auditKey)
 const log:Entry[]=JSON.parse(old||'[]')
 localStorage.setItem(auditKey,JSON.stringify([...log,entry]))
 try{if(source==='帶出草稿')queueRemoteStorageKeysForPush([auditKey])}
 catch(err){if(old===null)localStorage.removeItem(auditKey);else localStorage.setItem(auditKey,old);throw err}
 window.dispatchEvent(new CustomEvent(notice,{detail:entry}))
}
export function visible(e:Entry){
 const ctx=getDataScopeContext()
 return !!ctx.userId&&!ctx.orderScopeMissing&&ctx.role!=='unknown'&&(ctx.isAdmin||e.scope===ctx.scopeId)
}
export function records(){
 const result:Entry[]=JSON.parse(localStorage.getItem(auditKey)||'[]')
 return result.filter(visible).sort((a,b)=>b.at.localeCompare(a.at))
}
export function diff(old:OrderHistoryLine[],now:OrderHistoryLine[]){
 const changes=new Map<string,Change>()
 for(const [field,lines] of [['before',old],['after',now]] as const)for(const l of lines){
  const key=JSON.stringify([l.productId,l.unit])
  const item=changes.get(key)||{product:l.productId,name:l.name,unit:l.unit,before:0,after:0,price:l.unitPrice}
  item[field]=Math.round((item[field]+l.qty)*1000)/1000
  changes.set(key,item)
 }
 return [...changes.values()].filter(c=>c.before!==c.after)
}
