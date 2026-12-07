(() => {
'use strict';
const defaults={"mode":"seasonal","noRepeat":true,"credit":true,"fixed":"photos/winter-01.jpg","photos":[{"id":"photos/spring-01.jpg","season":"spring","orientation":"portrait","enabled":true},{"id":"photos/spring-02.jpg","season":"spring","orientation":"portrait","enabled":true},{"id":"photos/spring-03.jpg","season":"spring","orientation":"landscape","enabled":true},{"id":"photos/spring-04.jpg","season":"spring","orientation":"landscape","enabled":true},{"id":"photos/spring-05.jpg","season":"spring","orientation":"landscape","enabled":true},{"id":"photos/spring-06.jpg","season":"spring","orientation":"portrait","enabled":true},{"id":"photos/summer-01.jpg","season":"summer","orientation":"portrait","enabled":true},{"id":"photos/summer-02.jpg","season":"summer","orientation":"landscape","enabled":true},{"id":"photos/summer-03.jpg","season":"summer","orientation":"landscape","enabled":true},{"id":"photos/summer-04.jpg","season":"summer","orientation":"portrait","enabled":true},{"id":"photos/autumn-01.jpg","season":"autumn","orientation":"portrait","enabled":true},{"id":"photos/autumn-02.jpg","season":"autumn","orientation":"portrait","enabled":true},{"id":"photos/autumn-03.jpg","season":"autumn","orientation":"portrait","enabled":true},{"id":"photos/autumn-04.jpg","season":"autumn","orientation":"landscape","enabled":true},{"id":"photos/autumn-05.jpg","season":"autumn","orientation":"landscape","enabled":true},{"id":"photos/autumn-06.jpg","season":"autumn","orientation":"landscape","enabled":true},{"id":"photos/winter-01.jpg","season":"winter","orientation":"portrait","enabled":true},{"id":"photos/winter-02.jpg","season":"winter","orientation":"portrait","enabled":true},{"id":"photos/winter-03.jpg","season":"winter","orientation":"portrait","enabled":false},{"id":"photos/all-01.jpg","season":"all","orientation":"portrait","enabled":true},{"id":"photos/all-02.jpg","season":"all","orientation":"portrait","enabled":true},{"id":"photos/all-03.jpg","season":"all","orientation":"portrait","enabled":true},{"id":"photos/all-04.jpg","season":"all","orientation":"portrait","enabled":true},{"id":"photos/all-05.jpg","season":"all","orientation":"portrait","enabled":true},{"id":"photos/all-06.jpg","season":"all","orientation":"portrait","enabled":true},{"id":"photos/all-07.jpg","season":"all","orientation":"portrait","enabled":true},{"id":"photos/all-08.jpg","season":"all","orientation":"portrait","enabled":true},{"id":"photos/all-09.jpg","season":"all","orientation":"portrait","enabled":true},{"id":"photos/all-10.jpg","season":"all","orientation":"portrait","enabled":true}]};
const clone=x=>JSON.parse(JSON.stringify(x));
const known=new Map(defaults.photos.map(p=>[p.id,p]));
const seasons=['spring','summer','autumn','winter','all'];
const modes=['seasonal','daily','all','fixed'];
function normalize(raw){
  if(!raw || !Array.isArray(raw.photos))return clone(defaults);
  const ids=new Set(); let total=0;
  const photos=[];
  for(const p of raw.photos.slice(0,60)){
    if(!p||typeof p.id!=='string'||ids.has(p.id)||!seasons.includes(p.season))continue;
    const original=known.get(p.id);
    if(original){photos.push({...original,enabled:p.enabled!==false});ids.add(p.id);continue;}
    if(!/^upload-[a-z0-9-]{1,70}$/.test(p.id)||typeof p.src!=='string'||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(p.src)||p.src.length>700000||total+p.src.length>2500000)continue;
    total+=p.src.length;ids.add(p.id);
    photos.push({id:p.id,season:p.season,orientation:p.orientation==='landscape'?'landscape':'portrait',enabled:p.enabled!==false,src:p.src});
  }
  for(const p of defaults.photos)if(!ids.has(p.id))photos.push({...p,enabled:false});
  if(!photos.some(p=>p.enabled))return clone(defaults);
  return {mode:modes.includes(raw.mode)?raw.mode:'seasonal',noRepeat:raw.noRepeat!==false,credit:raw.credit!==false,fixed:typeof raw.fixed==='string'?raw.fixed:defaults.fixed,photos};
}
function season(date=new Date()){const m=Number(new Intl.DateTimeFormat('en-US',{month:'numeric',timeZone:'Asia/Seoul'}).format(date));return m===12||m<=2?'winter':m<=5?'spring':m<=8?'summer':'autumn';}
const day=date=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
function choose(config,{date=new Date(),wide=false,storage,random=Math.random,scope='welcome'}={}){
  const s=season(date),active=config.photos.filter(p=>p.enabled);
  if(config.mode==='fixed'){const fixed=active.find(p=>p.id===config.fixed);if(fixed)return fixed;}
  // Login screen: photos marked 'all' join every season's rotation. Home keeps seasonal photos only.
  let pool=config.mode==='all'?active:active.filter(p=>p.season===s||(scope==='welcome'&&p.season==='all'));
  if(!pool.length)pool=active.filter(p=>p.season==='all');
  if(!pool.length)pool=active;
  if(!pool.length)return defaults.photos[0];
  const key='travel-welcome-cycle-v2:'+scope+':'+config.mode+':'+(config.mode==='all'?'all':s);
  const signature=JSON.stringify([config.noRepeat,pool.map(p=>p.id)]);
  let state={};try{state=JSON.parse(storage?.getItem(key)||'{}')||{};}catch{}
  if(state.signature!==signature)state={signature};
  if(config.mode==='daily'&&state.day===day(date)){const current=pool.find(p=>p.id===state.last);if(current)return current;}
  let used=Array.isArray(state.used)?state.used.filter(id=>pool.some(p=>p.id===id)):[];
  let remaining=config.noRepeat?pool.filter(p=>!used.includes(p.id)):pool.slice();
  if(!remaining.length){used=[];remaining=pool.slice();}
  const different=remaining.filter(p=>p.id!==state.last);
  if(config.noRepeat&&different.length)remaining=different;
  const preferred=remaining.filter(p=>p.orientation===(wide?'landscape':'portrait'));
  if(preferred.length)remaining=preferred;
  const selected=remaining[Math.min(remaining.length-1,Math.floor(random()*remaining.length))];
  try{storage?.setItem(key,JSON.stringify({signature,used:[...used,selected.id],last:selected.id,day:day(date)}));}catch{}
  return selected;
}
async function load(){try{const r=await fetch('welcome-settings.json',{cache:'no-cache'});if(!r.ok)throw Error();return normalize(await r.json());}catch{return clone(defaults);}}
window.travelWelcomePhotos={defaults:()=>clone(defaults),normalize,choose,load,season,src:p=>p.src||p.id};
})();
