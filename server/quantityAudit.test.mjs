import test from 'node:test'
import assert from 'node:assert/strict'
import {preserveQuantityAudit as save} from './quantityAudit.mjs'
const key='dongshan_quantity_audit_v1'
const current={keys:{dongshan_system_users_v1:JSON.stringify({users:[{id:'staff',status:'active',name:'甲',role:'employee',employeeOrgType:'hq'}]}),dongshan_order_history_v1:JSON.stringify([{id:'a',scopeId:'scope:hq'},{id:'b',scopeId:'scope:franchisee:xyz'}])}}
const event={id:'1',user:'staff',by:'乙',scope:'scope:hq',store:'直營',order:'a',source:'帶出草稿',at:new Date().toISOString(),changes:[{name:'黑輪',before:15,after:14,unit:'片',price:8}]}
const bundle=(...list)=>({keys:{...current.keys,[key]:JSON.stringify(list)}})
test('canonical account and append-only replay',()=>{
 const first=bundle(event);save(first,current)
 assert.equal(JSON.parse(first.keys[key])[0].by,'甲')
 for(const next of [bundle(),bundle({...event,by:'丙'}),structuredClone(current)]){
 save(next,first);assert.equal(next.keys[key],first.keys[key])
 }
})
test('reject another store or missing actor',()=>{
 for(const edit of [{order:'b'},{user:'other'},{scope:'scope:franchisee:xyz'}])assert.throws(()=>save(bundle({...event,...edit}),current))
})
test('sales corrections retain the order, employee and quantity delta',()=>{
 const e={...event,source:'銷售更正'}
 const next=bundle(e)
 save(next,current)
 const row=JSON.parse(next.keys[key])[0]
 assert.equal(row.by,'甲')
 assert.equal(row.order,'a')
 assert.deepEqual(row.changes,event.changes)
 assert.throws(()=>save(bundle({...e,order:'b'}),current))
})
