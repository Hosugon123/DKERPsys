import {expect,it} from 'vitest'
import {project} from './pricing'
it('按銷額加權，批價變動不影響零售銷量',()=>{
 const rows=[{sold:10,rev:100,profit:40,price:10,cost:7},{sold:1,rev:20,profit:15,price:20,cost:5}]
 expect(project(rows,10)).toMatchObject({margin:37.5,wholesale:10,profitGain:-10,gain:0})
 expect(project([{...rows[0],price:12},rows[1]],10).sales).toBe(128)
 expect(project([],0).margin).toBeNull()
})
