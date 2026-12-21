/** Only compensate for a missing status-bar strip on a full-width iPhone PWA. */
export function frameHeight(width:number,height:number,screenWidth:number,screenHeight:number,top:number) {
  return width>0 && width<768 && height>width && Math.abs(width-screenWidth)<=1 &&
    top>0 && Math.abs(screenHeight-height-top)<=2 ? screenHeight : 0;
}
export function watchStandaloneFrame(){
  if(!/iPhone/.test(navigator.userAgent)||!window.matchMedia('(display-mode: standalone)').matches)return;
  const root=document.documentElement;
  const probe=document.createElement('div');
  probe.style.cssText='position:fixed;inset:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px);box-sizing:border-box';
  document.body.appendChild(probe);
  const measure=()=>{
    const r=probe.getBoundingClientRect();
    const height=frameHeight(r.width,r.height,screen.width,screen.height,parseFloat(getComputedStyle(probe).paddingTop));
    if(height)root.style.setProperty('--dk-standalone-height',height+'px');
    else root.style.removeProperty('--dk-standalone-height');
  };
  measure();
  const observer=new ResizeObserver(measure);
  observer.observe(probe);
  window.addEventListener('pageshow',measure);
  window.addEventListener('resize',measure);
  return ()=>{observer.disconnect();probe.remove();root.style.removeProperty('--dk-standalone-height');window.removeEventListener('pageshow',measure);window.removeEventListener('resize',measure)};
}
