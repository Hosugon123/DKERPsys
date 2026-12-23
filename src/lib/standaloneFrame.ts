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

// Only move the main list if the focused field is actually obscured.
function revealField(field:Element,viewport:VisualViewport){
  const host=field.closest<HTMLElement>('.uio-touch-host');
  if(!host||field.closest('dialog,[role="dialog"],.veil,.fixed,.thumb'))return;
  const box=host.getBoundingClientRect(), rect=field.getBoundingClientRect();
  const bar=host.querySelector('[role="toolbar"]')?.getBoundingClientRect();
  const dock=host.querySelector('.procurement-checkout-dock,[data-view=stallInventory] .fixed.bottom-4')?.getBoundingClientRect();
  const top=Math.max(box.top,viewport.offsetTop,bar?.bottom??0)+12;
  const bottom=Math.min(box.bottom,viewportBottom(),dock?.top??Infinity)-12;
  if(bottom<=top||!rect.height)return;
  if(rect.top<top)host.scrollTop+=rect.top-top;
  else if(rect.bottom>bottom&&rect.height<=bottom-top)host.scrollTop+=rect.bottom-bottom;
}

export function watchStandaloneFrame(){
  const standalone=window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & {standalone?:boolean}).standalone;
  const root=document.documentElement, viewport=window.visualViewport;
  let timer=0;
  function measure(){
    const height=viewportBottom();
    const field=document.activeElement;
    const typing=!!(viewport && viewport.scale===1 && viewport.height>0 &&
      window.innerWidth<768 && window.innerHeight-viewport.height>96 &&
      field?.matches('input:not([type=checkbox],[type=radio],[type=button],[readonly]),textarea,[contenteditable=true]'));
    root.toggleAttribute('data-dk-keyboard',typing);
    if(height&&(standalone||typing))root.style.setProperty('--dk-visible-height',height+'px');
    else root.style.removeProperty('--dk-visible-height');
    window.clearTimeout(timer);
    // Wait for iOS to finish panning and the checkout dock to settle.
    if(typing&&field&&viewport)timer=window.setTimeout(()=>{
      if(document.activeElement===field)revealField(field,viewport);
    },80);
  }
  const events:[EventTarget,string][]=[[window,'pageshow'],[window,'resize'],[document,'focusin'],[document,'focusout']];
  if(viewport)events.push([viewport,'resize'],[viewport,'scroll']);
  events.forEach(([target,event])=>target.addEventListener(event,measure));
  measure();
  return ()=>{
    events.forEach(([target,event])=>target.removeEventListener(event,measure));
    window.clearTimeout(timer);
    root.removeAttribute('data-dk-keyboard');
    root.style.removeProperty('--dk-visible-height');
  };
}
