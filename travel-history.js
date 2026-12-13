(()=>{'use strict';
const KEY='travel-navigation-v2',FIELD='travelHistory';
const root=new URL('./',location.href);
const cameFromHome=()=>{try{return ['https://icheong.com','https://www.icheong.com'].includes(new URL(document.referrer).origin);}catch{return false;}};
const uid=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const read=()=>{try{return JSON.parse(sessionStorage.getItem(KEY));}catch{return null;}};
const write=j=>{try{sessionStorage.setItem(KEY,JSON.stringify(j));}catch{}};
const sameApp=url=>{try{const u=new URL(url,location.href);return u.origin===root.origin&&u.pathname.startsWith(root.pathname)&&['','index.html','shared.html','groups.html','account.html','operator.html','terms.html','privacy.html','device-check.html'].includes(u.pathname.slice(root.pathname.length));}catch{return false;}};
const absolute=url=>new URL(url,location.href).href;
const valid=(s,j)=>s&&j&&s.id===j.id&&Number.isInteger(s.index)&&s.index>=0&&s.index<=j.end;
function state(){return history.state?.[FIELD];}
function mark(s){history.replaceState({...history.state,[FIELD]:s},'');}
let j=read(),s=state();
if(!valid(s,j)){
 const pending=j?.pending;
 if(pending&&pending.to===location.href&&Date.now()-pending.at<30000&&valid(pending.from,j)){
  s={id:j.id,index:pending.replace?pending.from.index:pending.from.index+1};j.end=s.index;
 }else{j={id:uid(),end:0,fromHome:cameFromHome()};s={id:j.id,index:0};}
 mark(s);
}
delete j.pending;write(j);
function sync(){const saved=read(),current=state();if(valid(current,saved)){j=saved;s=current;}else if(!valid(current,j)){j={id:uid(),end:0};s={id:j.id,index:0};mark(s);write(j);}return s;}
function can(direction){sync();return direction===-1?(s.index>0||s.index===0&&j.fromHome&&history.length>1):direction===1?s.index<j.end:false;}
let moving=false;
function step(direction){if(moving)return true;if(!can(direction))return false;moving=true;history.go(direction);setTimeout(()=>moving=false,1200);return true;}
function push(url){sync();if(absolute(url)===location.href)return false;s={id:j.id,index:s.index+1};j.end=s.index;delete j.pending;history.pushState({...history.state,[FIELD]:s},'',url);write(j);return true;}
function prepare(url,replace=false){if(!sameApp(url))return;sync();j.pending={from:s,to:absolute(url),replace,at:Date.now()};write(j);}
function navigate(url,replace=false){prepare(url,replace);if(replace)location.replace(url);else location.assign(url);}
function refresh(){moving=false;sync();document.dispatchEvent(new Event('travel-history-change'));}
window.addEventListener('popstate',refresh);window.addEventListener('pageshow',refresh);
document.addEventListener('click',e=>{if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;const a=e.target.closest?.('a[href]');if(!a||a.hasAttribute('download')||(a.target&&a.target!=='_self')||!sameApp(a.href))return;const u=new URL(a.href);if(u.pathname===location.pathname&&u.search===location.search)return;prepare(u.href);});
window.travelHistory={can,step,push,prepare,navigate,sync,sameApp};
})();