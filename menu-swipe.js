/* v0.6.57 menu swipe: the page body follows the finger, springs back or slides on.
   Only transform/opacity are animated (compositor). Native vertical scrolling, pinch zoom,
   inputs, horizontal scrollers, chat gestures and dialogs keep their own behaviour. */
(()=>{'use strict';
const excluded='input,textarea,select,option,[contenteditable]:not([contenteditable="false"]),[role="slider"],video,canvas,iframe,.day-picker,.group-messages,.group-chat,.member-invite,dialog,.sheet-bg,[data-no-menu-swipe]';
const reduce=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(/Macintosh/.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
const standalone=()=>navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
const zoomed=()=>(window.visualViewport?.scale||1)>1.01;
const EASE='cubic-bezier(.2,.8,.2,1)';
const T={lock:8,ratio:1.15,ratioAfterScroll:2,commitShare:.26,commitMax:120,flick:.35,flickMin:24,edge:20};

function popupOpen(){return !!document.querySelector('dialog[open],.sheet-bg');}
function excludedTarget(target){return !target?.closest||!!target.closest(excluded);}
// A horizontal scroller between the touch and the root owns horizontal drags.
function horizontalScroller(target,root){
 for(let node=target;node&&node!==root&&node!==document.body;node=node.parentElement){
  if(node.scrollWidth>node.clientWidth+3&&/auto|scroll/.test(getComputedStyle(node).overflowX))return node;
 }
 return null;
}
// Text-like fields the person typed into (trusted input events) and did not save block leaving.
// Values filled in by the app itself (e.g. a prefilled nickname) do not count.
const edited=new WeakSet();
for(const type of ['input','change'])document.addEventListener(type,e=>{if(e.isTrusted&&e.target?.matches?.('input,textarea'))edited.add(e.target);},true);
function unsaved(scope){
 for(const field of scope.querySelectorAll('form input,form textarea,textarea')){
  if(!edited.has(field)||field.closest('[data-swipe-ignore-dirty]'))continue;
  const type=(field.type||'').toLowerCase();
  if(type==='file'?field.files?.length>0:/^(text|password|search|tel|email|url|number|time|date|datetime-local|month|textarea|)$/.test(type)&&field.value!==field.defaultValue)return true;
 }
 return false;
}

let handing=false,busy=0; // busy: a finger is dragging a page sideways (background refreshes wait)
function mount(root,{index,navigate,count=6,enabled=()=>true,surface,label=()=>'',canLeave,handoff=false,historyBack,canNavigate}={}){
 root.classList.add('menu-swipe-root');
 const parts=()=>{const s=surface?surface():null;return (Array.isArray(s)?s:s?[s]:[root]).filter(Boolean);};
 const leaveOk=()=>canLeave?canLeave():!unsaved(root);
 const historyDirection=dir=>historyBack?-dir:dir; // left swipe = previous; right swipe = next
 let g=null,suppress=0,frame=0,lastScroll=0,leaving=false,peek=null;
 window.addEventListener('scroll',()=>{lastScroll=performance.now();},{passive:true});
 const syncZoom=()=>root.classList.toggle('menu-swipe-zoomed',zoomed());
 window.visualViewport?.addEventListener('resize',syncZoom);syncZoom();

 function peekEl(){
  if(peek?.isConnected)return peek;
  peek=document.createElement('div');peek.className='menu-swipe-peek';peek.setAttribute('aria-hidden','true');document.body.append(peek);return peek;
 }
 function paint(){
  frame=0;if(!g)return;
  const x=g.shown;
  for(const el of g.els)el.style.transform='translate3d('+x+'px,0,0)';
  const p=peekEl(),next=g.i+historyDirection(x<0?1:-1),ok=g.allowed&&x!==0;
  p.textContent=ok?label(next):(g.blockedReason||'');
  p.dataset.side=x<0?'right':'left';
  p.classList.toggle('ready',ok&&Math.abs(x)>=g.commitAt);
  p.style.opacity=String(Math.min(1,Math.abs(x)/g.commitAt)*(p.textContent?1:0));
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(paint);}
 function clear(els){
  for(const el of els){el.style.transform='';el.style.willChange='';el.style.transition='';}
  document.documentElement.classList.remove('menu-swipe-moving');
  if(peek){peek.style.opacity='0';peek.classList.remove('ready');}
 }
 function settleBack(state){
  const els=state.els;const from=state.shown;
  if(!from||reduce()){clear(els);return;}
  let done=0;const finish=()=>{if(++done===els.length)clear(els);};
  for(const el of els){const a=el.animate([{transform:'translate3d('+from+'px,0,0)'},{transform:'translate3d(0,0,0)'}],{duration:Math.min(260,140+Math.abs(from)*.5),easing:EASE});el.style.transform='';a.onfinish=a.oncancel=finish;}
  if(peek)peek.style.opacity='0';
 }
 // Fixed layer holding the outgoing body exactly where it was on screen (same classes as the root for styling).
 function ghost(els){
  const live=els.filter(el=>el.isConnected);if(!live.length)return null;
  const layer=document.createElement('div');layer.className=root.className+' menu-swipe-ghost';layer.setAttribute('aria-hidden','true');layer.inert=true;
  for(const el of live)el.style.transform=''; // measure the untransformed position; the layer carries the offset
  const rects=live.map(el=>el.getBoundingClientRect());
  for(let k=0;k<live.length;k++){const el=live[k],r=rects[k],cs=getComputedStyle(el);
   el.style.cssText+=';position:absolute;left:'+r.left+'px;top:'+r.top+'px;width:'+r.width+'px;margin:0;padding-top:'+cs.paddingTop+';transform:none;will-change:auto';
   for(const a of el.getAnimations())a.cancel();
   layer.append(el);}
  document.body.append(layer);return layer;
 }
 function restore(els){for(const el of els){el.style.transform='';el.style.willChange='';}}
 function cancel(){const s=g;g=null;if(frame){cancelAnimationFrame(frame);frame=0;}if(s?.axis==='x'){busy=Math.max(0,busy-1);settleBack(s);}}

 // Only the click a browser may synthesise where the swiping finger lifted is swallowed; a deliberate tap
 // elsewhere (e.g. on a tab right after a swipe) goes through.
 let liftX=-999,liftY=-999;
 root.addEventListener('click',e=>{if(Date.now()<suppress&&Math.hypot(e.clientX-liftX,e.clientY-liftY)<44){e.preventDefault();e.stopPropagation();}},true);
 root.addEventListener('touchstart',e=>{
  if(g)cancel();
  if(leaving||!enabled()||e.touches.length!==1||zoomed()||popupOpen()||excludedTarget(e.target))return;
  const i=index();if(i<0)return;
  const t=e.touches[0],w=window.innerWidth;
  if(!(ios&&standalone())&&(t.clientX<T.edge||t.clientX>w-T.edge))return; // leave browser/system edge-back gestures alone
  // finish any running enter animation so a quick second swipe starts from rest
  for(const el of parts())for(const a of el.getAnimations?.()||[])a.finish();
  for(const old of document.querySelectorAll('.menu-swipe-ghost'))old.remove();
  g={id:t.identifier,x:t.clientX,y:t.clientY,i,axis:null,target:e.target,shown:0,els:null,samples:[[performance.now(),t.clientX]],
   ratio:performance.now()-lastScroll<160?T.ratioAfterScroll:T.ratio,commitAt:Math.min(T.commitMax,w*T.commitShare),width:w};
 },{passive:true});
 root.addEventListener('touchmove',e=>{
  if(!g)return;
  if(e.touches.length!==1||index()!==g.i){cancel();return;}
  const t=Array.from(e.touches).find(t=>t.identifier===g.id);if(!t){cancel();return;}
  const dx=t.clientX-g.x,dy=t.clientY-g.y,now=performance.now();
  g.samples.push([now,t.clientX]);if(g.samples.length>8)g.samples.shift();
  if(!g.axis){
   if(Math.max(Math.abs(dx),Math.abs(dy))<T.lock)return;
   if(Math.abs(dx)>Math.abs(dy)*g.ratio&&!horizontalScroller(g.target,root)){
    g.axis='x';g.x=t.clientX-Math.sign(dx)*1; // start following from the lock point: no jump
    g.els=parts();g.dirty=!leaveOk();
    for(const el of g.els)el.style.willChange='transform';
    document.documentElement.classList.add('menu-swipe-moving');busy++;
   }else{g=null;return;} // vertical (or a scroller's) gesture: hand back to the browser untouched
  }
  if(e.cancelable)e.preventDefault();
  const raw=t.clientX-g.x,next=g.i+historyDirection(raw<0?1:-1);
  g.allowed=(canNavigate?canNavigate(historyDirection(raw<0?1:-1)):next>=0&&next<count)&&!g.dirty;
  g.blockedReason=g.dirty&&next>=0&&next<count?'입력 중인 내용이 있어요':'';
  // rubber band at the first/last menu or with unsaved input
  g.shown=g.allowed?raw:Math.sign(raw)*Math.min(70,Math.abs(raw)*.28);
  schedule();
 },{passive:false});
 root.addEventListener('touchcancel',cancel,{passive:true});
 root.addEventListener('touchend',e=>{
  if(!g)return;
  const s=g;g=null;if(frame){cancelAnimationFrame(frame);frame=0;}
  if(s.axis==='x')busy=Math.max(0,busy-1); // finger lifted: user-started renders are not delayed
  if(s.axis!=='x'||e.touches.length)return s.axis==='x'?settleBack(s):undefined;
  suppress=Date.now()+350;
  const t=Array.from(e.changedTouches).find(t=>t.identifier===s.id);
  if(t){liftX=t.clientX;liftY=t.clientY;}
  const x=t?t.clientX-s.x:s.shown;
  // release velocity from the last ~100ms of samples
  const now=performance.now(),recent=s.samples.filter(([at])=>now-at<=110),first=recent[0]||s.samples[0],lastS=s.samples[s.samples.length-1];
  const v=(lastS[1]-first[1])/Math.max(16,lastS[0]-first[0]);
  const dir=x<0?1:-1,next=s.i+dir;
  const flick=Math.abs(v)>=T.flick&&Math.sign(v)===Math.sign(x)&&Math.abs(x)>=T.flickMin;
  if(!s.allowed||!(Math.abs(x)>=s.commitAt&&Math.sign(v||x)===Math.sign(x)||flick)||window.getSelection()?.toString()){settleBack(s);return;}
  if(e.cancelable)e.preventDefault();
  if(peek){peek.style.opacity='0';peek.classList.remove('ready');}
  if(historyBack?.(historyDirection(dir))){clear(s.els);return;}
  if(canNavigate){settleBack(s);return;}
  if(reduce()){clear(s.els);navigate(next,dir);return;}
  const target=-dir*s.width,remaining=Math.abs(target-s.shown);
  if(handoff){
   // In-app pager: the old body moves (not copied) into a fixed layer, the next menu renders at once beside it,
   // and both travel together at the finger's speed. No waiting for the old page to leave first.
   const duration=Math.round(Math.min(280,Math.max(170,remaining/Math.max(Math.abs(v),1.1))));
   const layer=ghost(s.els);
   handing=true;let result;
   try{result=navigate(next,dir);}finally{handing=false;}
   const fresh=parts().filter(el=>!layer?.contains(el));
   const html=document.documentElement;
   if(result===false||!fresh.length){layer?.remove();restore(s.els);html.classList.remove('menu-swipe-moving');return;}
   const startNew=s.shown+dir*s.width;
   // keep horizontal overflow clipped until both bodies have arrived (no layout-viewport zoom-out on phones)
   let pending=0;const end=()=>{if(--pending<=0){layer?.remove();if(!g)html.classList.remove('menu-swipe-moving');}};
   for(const el of fresh){pending++;const a=el.animate([{transform:'translate3d('+startNew+'px,0,0)'},{transform:'translate3d(0,0,0)'}],{duration,easing:EASE});a.onfinish=a.oncancel=end;}
   if(layer){pending++;const a=layer.animate([{transform:'translate3d('+s.shown+'px,0,0)'},{transform:'translate3d('+target+'px,0,0)'}],{duration,easing:EASE,fill:'forwards'});a.onfinish=a.oncancel=end;}
   setTimeout(()=>{if(pending>0){pending=1;end();}},duration+400);
   return;
  }
  // cross-document: slide the body out at (at least) the finger's speed, then open the next page, which slides in
  const speed=Math.max(Math.abs(v),1.4),duration=Math.round(Math.min(160,Math.max(80,remaining/speed)));
  leaving=true;let done=0;
  const go=()=>{if(++done!==s.els.length)return;leaving=false;document.documentElement.classList.remove('menu-swipe-moving');
   const result=navigate(next,dir);
   // keep it off-screen until the next page paints ('leave'); otherwise the move did not happen, so bring it back.
   requestAnimationFrame(()=>{for(const el of s.els){el.style.transform='';el.style.willChange='';if(result!=='leave'&&el.isConnected)for(const a of el.getAnimations())a.cancel();}});};
  for(const el of s.els){
   const a=el.animate([{transform:'translate3d('+s.shown+'px,0,0)',opacity:1},{transform:'translate3d('+target+'px,0,0)',opacity:.85}],{duration,easing:'cubic-bezier(.3,.6,.4,1)',fill:'forwards'});
   a.onfinish=a.oncancel=go;
  }
  setTimeout(()=>{if(leaving){done=s.els.length-1;go();}},duration+250); // safety net
 },{passive:false});
}

// The page that is entered after a swipe slides in from the swipe side.
function enter(elements,direction){
 const els=(Array.isArray(elements)?elements:[elements]).filter(Boolean);
 if(!direction||!els.length)return;
 if(reduce()){for(const el of els)el.animate?.([{opacity:.6},{opacity:1}],{duration:120});return;}
 const from=Math.round(direction*Math.min(140,window.innerWidth*.32));
 const html=document.documentElement;html.classList.add('menu-swipe-moving');let left=els.length;
 for(const el of els){const a=el.animate?.([{transform:'translate3d('+from+'px,0,0)',opacity:.35},{transform:'translate3d(0,0,0)',opacity:1}],{duration:210,easing:EASE});
  if(a)a.onfinish=a.oncancel=()=>{if(--left<=0)html.classList.remove('menu-swipe-moving');};else left--;}
 if(left<=0)html.classList.remove('menu-swipe-moving');
}
// Cross-document hand-off (함께 여행·길동무 ↔ 앱): remember the direction for the next page.
const KEY='travel-menu-swipe-enter';
function remember(direction){try{sessionStorage.setItem(KEY,JSON.stringify({d:direction,at:Date.now()}));}catch{}}
function takeRemembered(){try{const v=JSON.parse(sessionStorage.getItem(KEY));sessionStorage.removeItem(KEY);return v&&Date.now()-v.at<4000?v.d:0;}catch{return 0;}}

window.travelMenuSwipe={mount,enter,remember,takeRemembered,unsaved,tuning:T,handingOff:()=>handing,dragging:()=>busy>0||handing};
})();
