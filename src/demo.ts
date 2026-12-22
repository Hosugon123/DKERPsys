import {today,shift,day} from './salesDays';import {estimatedRetailPerPackage,getSupplyItem} from './lib/supplyCatalog'
import {ensureAuthBootstrap,writeSession,clearSession} from './lib/authSession'
import {listSystemUsers,createSystemUser} from './lib/systemUsersStorage'
import {appendProcurementOrderEntry,updateOrderStatusInEitherStore,setOrderStallCountStamp} from './lib/orderHistoryStorage'
import {BASE_SUPPLY_ITEMS} from './lib/supplyCatalog'
import {saveSalesRecord} from './lib/salesRecordStorage'
export function init(){
ensureAuthBootstrap()
const param=new URLSearchParams(location.search)
let admin=listSystemUsers().find(x=>x.role==='admin')!
function fixture(role:'franchisee'|'employee',loginId:string){
return listSystemUsers().find(u=>u.loginId===loginId)??createSystemUser({name:role==='employee'?'測試員工':'測試加盟店',loginId,role,employeeOrgType:'hq',email:loginId+'@example.invalid',phone:'0900000000',storeLabel:'高雄三民（示範）',orderStoreCode:'985'})}
let shop=fixture('franchisee','trial985'),worker=fixture('employee','trial986')
const use=(u:typeof admin)=>writeSession({role:u.role,userId:u.id,loginId:u.loginId!})
if(!localStorage.getItem('thumb1')){
for(const u of [shop,admin]){
use(u)
for(let days=42;days>=0;days--){
const ymd=shift(today,-days),date=new Date(ymd+"T14:00Z")
if([2,5].includes(day(ymd)))continue
const lines=BASE_SUPPLY_ITEMS.slice(0,28).map((x,i)=>({productId:x.id,name:x.name,unitPrice:x.pricePerPiece,qty:(u===admin?26:17)+i+days%8,unit:x.orderUnit}))
const id=appendProcurementOrderEntry({lines,actorRole:u.role,totalAmount:lines.reduce((a,x)=>a+x.qty*x.unitPrice,0),orderDateYmd:ymd})
updateOrderStatusInEitherStore(id,'已完成')
let total=0
const entries=lines.map((x,i)=>{
 const remain=(i+days)%6===0?0:i===4&&days%4===0?14:(i+days)%5+1
 total+=(x.qty-remain)*estimatedRetailPerPackage(getSupplyItem(x.productId,u===admin?'headquarter':'franchisee')!)
 return [x.productId,{out:String(x.qty),remain:String(remain),remainSource:days%11===0?'estimated':'counted'}]
})
const snapshot={lines:{...Object.fromEntries(BASE_SUPPLY_ITEMS.map(x=>[x.id,{out:'0',remain:'0'}])),...Object.fromEntries(entries)},actualRevenue:String(Math.round(total*100)/100+(days%5===1?-120:days%9===0?60:0)),updatedAt:date.toISOString()}
saveSalesRecord(ymd,snapshot);setOrderStallCountStamp(id,{snapshot,basisYmd:ymd,completedAt:date.toISOString()})
}}
localStorage.setItem('thumb1','y')}
const r=param.get('role')
if(r==='login')clearSession();else use(r==='shop'?shop:r==='admin'?admin:worker)
}

