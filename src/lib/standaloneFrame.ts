/** Never enlarge the app beyond the web view, even when screen.height includes system UI. */
export function frameHeight(inner:number,visible:number,scale:number) {
  if (!Number.isFinite(inner)||inner<=0) return 0;
  return Math.floor(scale===1&&visible>0?Math.min(inner,visible):inner);
}
export function watchStandaloneFrame(){
  if(!window.matchMedia?.('(display-mode: standalone)').matches && !(navigator as Navigator & {standalone?:boolean}).standalone)return;
  const root=document.documentElement;
  const viewport=window.visualViewport;
  function measure(){
    const height=frameHeight(window.innerHeight,viewport?.height??0,viewport?.scale??1);
    if(height)root.style.setProperty('--dk-visible-height',height+'px');
  }
  measure();
  viewport?.addEventListener('resize',measure);
  window.addEventListener('pageshow',measure);
  window.addEventListener('resize',measure);
  return ()=>{viewport?.removeEventListener('resize',measure);window.removeEventListener('pageshow',measure);window.removeEventListener('resize',measure);root.style.removeProperty('--dk-visible-height')};
}
