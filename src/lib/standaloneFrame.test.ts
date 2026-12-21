import {expect,it} from 'vitest'
import {frameHeight} from './standaloneFrame'
it('fills the missing top inset only when the viewport is short by that amount',()=>{
 expect(frameHeight(393,793,393,852,59)).toBe(852)
 expect(frameHeight(393,852,393,852,59)).toBe(0)
 expect(frameHeight(393,500,393,852,59)).toBe(0)
 expect(frameHeight(852,393,852,452,59)).toBe(0)
 expect(frameHeight(320,793,393,852,59)).toBe(0)
})
