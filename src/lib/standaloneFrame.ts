/** Never enlarge the app beyond the web view, even when screen.height includes system UI. */
export function frameHeight(inner:number,visible:number,scale:number,top=0) {
  if (!Number.isFinite(inner)||inner<=0) return 0;
  // iOS can pan the visual viewport again after the keyboard resize.
  const offset=Number.isFinite(top)?Math.max(0,top):0;
  return Math.floor(scale===1&&visible>0?Math.min(inner,visible+offset):inner);
}
export function viewportBottom(){
  const v=window.visualViewport;
  return frameHeight(window.innerHeight,v?.height??0,v?.scale??1,v?.offsetTop);
}
export function watchStandaloneFrame(){
  if(!window.matchMedia?.('(display-mode: standalone)').matches && !(navigator as Navigator & {standalone?:boolean}).standalone)return;
  const root=document.documentElement;
  const viewport=window.visualViewport;
  function measure(){
    const height=viewportBottom();
    if(height)root.style.setProperty('--dk-visible-height',height+'px');
  }
  measure();
  viewport?.addEventListener('resize',measure);
  viewport?.addEventListener('scroll',measure);
  window.addEventListener('pageshow',measure);
  window.addEventListener('resize',measure);
  return ()=>{viewport?.removeEventListener('scroll',measure);viewport?.removeEventListener('resize',measure);window.removeEventListener('pageshow',measure);window.removeEventListener('resize',measure);root.style.removeProperty('--dk-visible-height')};
}
