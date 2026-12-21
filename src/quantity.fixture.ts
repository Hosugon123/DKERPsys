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
for(let days of (u===admin?[40,7,3,1,0]:[40,7,3,1,0,-1])){
const date=new Date();date.setDate(date.getDate()-days)
const ymd=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')
const lines=BASE_SUPPLY_ITEMS.slice(0,28).map((x,i)=>({productId:x.id,name:x.name,unitPrice:x.pricePerPiece,qty:(u===admin?12:8)+i+Math.abs(days)%4,unit:x.orderUnit}))
const id=appendProcurementOrderEntry({lines,actorRole:u.role,totalAmount:lines.reduce((a,x)=>a+x.qty*x.unitPrice,0),orderDateYmd:ymd})
if(days===3)updateOrderStatusInEitherStore(id,'已取消');else if(days>=0)updateOrderStatusInEitherStore(id,'已完成')
if(days>3){let snapshot={lines:Object.fromEntries(lines.map((x,i)=>[x.productId,{out:String(x.qty),remain:String(i%4)}])),actualRevenue:days===7?'6900':'7650',updatedAt:date.toISOString()};saveSalesRecord(ymd,snapshot);setOrderStallCountStamp(id,{snapshot,basisYmd:ymd,completedAt:date.toISOString()})}
}}
localStorage.setItem('thumb1','y')}
const r=param.get('role')
if(r==='login')clearSession();else use(r==='shop'?shop:r==='admin'?admin:worker)
}

