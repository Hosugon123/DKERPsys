import {expect,it,vi} from 'vitest'
import {frameHeight,watchStandaloneFrame} from './standaloneFrame'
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

it('hides the rail and clears fixed bars on keyboard open and field changes',()=>{
 vi.useFakeTimers()
 const v=Object.assign(new EventTarget(),{height:793,offsetTop:0,scale:1})
 vi.stubGlobal('visualViewport',v)
 vi.stubGlobal('innerWidth',393)
 vi.stubGlobal('innerHeight',793)
 const host=document.createElement('main')
 host.className='uio-touch-host'
 host.innerHTML='<div role="toolbar"></div><input><input><div class="procurement-checkout-dock"></div>'
 document.body.append(host)
 const [bar,first,second,dock]=Array.from(host.children) as HTMLElement[]
 const bounds=(e:HTMLElement,top:number,bottom:number)=>e.getBoundingClientRect=()=>new DOMRect(0,top,80,bottom-top)
 bounds(host,114,485);bounds(bar,130,260);bounds(first,447,491);bounds(second,210,254);bounds(dock,420,485)
 const stop=watchStandaloneFrame()
 const open=()=>document.documentElement.hasAttribute('data-dk-keyboard')
 try{
  first.focus()
  expect(open()).toBe(false)
  v.height=485;v.dispatchEvent(new Event('resize'))
  vi.advanceTimersByTime(100)
  expect(open()).toBe(true)
  expect(host.scrollTop).toBe(83)
  second.focus();vi.advanceTimersByTime(100)
  expect(host.scrollTop).toBe(21)
  bounds(second,300,344);v.dispatchEvent(new Event('scroll'));vi.advanceTimersByTime(100)
  expect(host.scrollTop).toBe(21)
  v.height=793;v.dispatchEvent(new Event('resize'))
  expect(open()).toBe(false)
 }finally{stop();host.remove();vi.unstubAllGlobals();vi.useRealTimers()}
})
