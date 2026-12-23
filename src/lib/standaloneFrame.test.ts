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
it('aligns the list and dock when iOS pans between quantity fields',()=>{
 expect(frameHeight(852,492,1,183)).toBe(675)
 expect(frameHeight(852,492,1,80.5)).toBe(572)
 expect(frameHeight(852,492,1,-10)).toBe(492)
 expect(frameHeight(852,852,1,183)).toBe(852)
 expect(frameHeight(852,426,2,120)).toBe(852)
})
