import {expect,it} from 'vitest'
import {dues,dueRow} from './dues'
function row(day:string,id:string,store='A'){
 return dueRow({id,totalAmount:12.34,status:'已完成',createdAt:'2026-12-'+day+':00+08:00'},store,store)
}
it('groups same day, midnight to 30 minutes and keeps scopes separate',()=>{
 const a=dues([row('22T00:01','3'),row('21T23:30','2'),row('21T17:00','1'),row('21T17:00','4','B')])
 expect(a).toHaveLength(2)
 expect(a[0].current?.sum).toBe(2468)
 expect(a[0].next?.sum).toBe(1234)
 expect(dues([row('22T00:00','3'),row('21T23:30','2')])[0].current?.sum).toBe(2468)
})
it('retains the opening batch until collected, including after reload',()=>{
 const a=[row('16T12:00','a'),row('18T12:00','b'),row('22T12:00','c'),row('24T12:00','d')]
 expect(dues(a)[0].current?.orders[0].id).toBe('b')
 a[1].receipt={at:'2026-12-22T10:00:00Z',by:'hq',cents:1234}
 const s=dues(JSON.parse(JSON.stringify(a)))[0]
 expect(s.current?.orders[0].id).toBe('c')
 expect(s.next?.orders[0].id).toBe('d')
 expect(s.received).toBe(1234)
})
it('excludes cancelled rows and never rebills paid amounts after an edit',()=>{
 const a=row('22T09:00','x')
 a.receipt={at:'2026-12-22T10:00:00Z',by:'hq',cents:1200}
 const s=dues([a,{...row('22T09:10','y'),cancel:true}])[0]
 expect(s.changed).toBe(true)
 expect(s.current).toBeUndefined()
})