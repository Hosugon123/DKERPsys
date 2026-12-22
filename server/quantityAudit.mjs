const key = 'dongshan_quantity_audit_v1'
function scopeFor(u){
 if(u?.role==='admin'||(u?.role==='employee'&&u.employeeOrgType==='hq'))return 'scope:hq'
 if(u?.role==='franchisee')return 'scope:franchisee:'+u.id
 if(u?.role==='employee'&&u.employeeOrgType==='franchisee'&&u.parentFranchiseeUserId)return 'scope:franchisee:'+u.parentFranchiseeUserId
}
export function preserveQuantityAudit(next,previous){
 const old=previous?.keys||{}, keys=next.keys
 if(keys[key]===old[key])return
 if(!keys[key]){if(old[key])keys[key]=old[key];return}
 const entries=JSON.parse(old[key]||'[]')
 const ids=new Set(entries.map(e=>e.id))
 const pending=JSON.parse(keys[key]).filter(e=>!ids.has(e.id))
 if(pending.length){
  const users=JSON.parse((previous?old:keys).dongshan_system_users_v1||'{}').users||[]
  const orders=['dongshan_order_history_v1','dongshan_franchise_mgmt_orders_v1'].flatMap(k=>JSON.parse(old[k]||'[]').concat(JSON.parse(keys[k]||'[]')))
  for(const e of pending){
   const u=users.find(x=>x.id===e.user&&x.status==='active')
   const order=orders.find(o=>o.id===e.order)
   const scope=order?.scopeId?.trim()||scopeFor(users.find(x=>x.id===order?.actorUserId))
   if(!u||!order||!scope||scope!==e.scope||(u.role!=='admin'&&scopeFor(u)!==scope)||
      typeof e.id!=='string'||!e.id||ids.has(e.id)||!Number.isFinite(Date.parse(e.at))||
      !['帶出草稿','訂單已儲存','銷售更正'].includes(e.source)||typeof e.store!=='string'||
      !Array.isArray(e.changes)||!e.changes.length||e.changes.some(c=>typeof c.name!=='string'||typeof c.unit!=='string'||c.before===c.after||![c.before,c.after,c.price].every(Number.isFinite)))throw Error('invalid audit')
   ids.add(e.id)
   entries.push({...e,account:u.loginId||u.id,by:u.name||u.loginId||u.id,receivedAt:new Date().toISOString()})
  }
 }
 keys[key]=JSON.stringify(entries)
}
