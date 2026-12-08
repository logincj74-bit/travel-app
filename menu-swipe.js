/* Shared menu swipe: horizontal axis lock, native scrolling and local gestures preserved. */
(()=>{'use strict';
const excluded='input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="slider"],.day-picker,.group-messages,.group-chat,.member-invite,dialog,.sheet-bg,[data-no-menu-swipe]';
function blocked(target,root){
 if(!target?.closest||target.closest(excluded)||document.querySelector('dialog[open],.sheet-bg'))return true;
 for(let node=target;node&&node!==root;node=node.parentElement){
  if(node.scrollWidth>node.clientWidth+3&&/auto|scroll/.test(getComputedStyle(node).overflowX))return true;
 }
 return false;
}
function mount(root,{index,navigate,count=6,enabled=()=>true}){
 let gesture=null,suppress=0;
 const reset=()=>{gesture=null;};
 root.addEventListener('click',e=>{if(e.detail&&Date.now()<suppress){e.preventDefault();e.stopPropagation();}},true);
 root.addEventListener('touchstart',e=>{
  reset();if(!enabled()||e.touches.length!==1||blocked(e.target,root))return;
  const i=index();if(i<0)return;
  const t=e.touches[0];gesture={id:t.identifier,x:t.clientX,y:t.clientY,i,axis:null,started:Date.now()};
 },{passive:true});
 root.addEventListener('touchmove',e=>{
  if(!gesture)return;if(e.touches.length!==1||index()!==gesture.i){reset();return;}
  const t=Array.from(e.touches).find(t=>t.identifier===gesture.id);if(!t){reset();return;}
  const dx=t.clientX-gesture.x,dy=t.clientY-gesture.y;
  if(!gesture.axis&&Math.max(Math.abs(dx),Math.abs(dy))>=10){
   if(Math.abs(dx)>Math.abs(dy)*1.2)gesture.axis='x';
   else if(Math.abs(dy)>=Math.abs(dx))gesture.axis='y';
  }
  if(gesture.axis==='y'){reset();return;}
  if(gesture.axis==='x'){
   const next=gesture.i+(dx<0?1:-1);
   if(next>=0&&next<count&&e.cancelable)e.preventDefault();
  }
 },{passive:false});
 root.addEventListener('touchcancel',reset,{passive:true});
 root.addEventListener('touchend',e=>{
  const g=gesture;reset();if(!g||!enabled()||index()!==g.i||e.touches.length||window.getSelection()?.toString())return;
  const t=Array.from(e.changedTouches).find(t=>t.identifier===g.id);if(!t)return;
  const dx=t.clientX-g.x,dy=t.clientY-g.y,elapsed=Math.max(1,Date.now()-g.started);
  const distance=Math.abs(dx),next=g.i+(dx<0?1:-1);
  if(g.axis==='y'||distance<32||distance<Math.abs(dy)*1.25||!(distance>=48||distance/elapsed>=0.22)||next<0||next>=count)return;
  if(e.cancelable)e.preventDefault();suppress=Date.now()+300;navigate(next,dx<0?1:-1);
 },{passive:false});
}
window.travelMenuSwipe={mount};
})();