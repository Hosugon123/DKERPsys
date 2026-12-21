import {expect,it} from 'vitest'
import {frameHeight} from './standaloneFrame'
it('caps the app at the visible viewport rather than adding a status bar height',()=>{
 expect(frameHeight(793,793,1)).toBe(793)
 expect(frameHeight(852,793,1)).toBe(793)
 expect(frameHeight(793,852,1)).toBe(793)
 expect(frameHeight(852,852,1)).toBe(852)
 expect(frameHeight(852,410,1)).toBe(410)
 expect(frameHeight(852,426,2)).toBe(852)
 expect(frameHeight(793,0,1)).toBe(793)
})
