const {chromium,devices}=require('playwright');const fs=require('fs'),path=require('path');

// 실제 브라우저(Chromium) 화면 검사. 서버는 가짜(personal-backup.sql과 같은 규칙)로 바꿔 끼운다. 운영 서버에 접속하지 않는다.
// 실행: node tests/browser-checks.cjs  (playwright 필요. GitHub Actions에서 자동 실행)
const R=path.resolve(__dirname,'..'),B='https://logincj74-bit.github.io/travel-app/';
const types={html:'text/html',js:'application/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml',jpg:'image/jpeg',png:'image/png',webmanifest:'application/manifest+json'};
const A='11111111-2222-3333-4444-555555555555';
const JPEG=fs.readFileSync(path.join(R,'diary-camera.jpg')).toString('base64');
const results=[];const ok=(n,c,i='')=>{results.push([c?'PASS':'FAIL',n,i]);};
// 가짜 서버(personal-backup.sql 규칙): 계정별 저장
const server={off:false,db:new Map(),fail:false};
const rec=u=>{if(!server.db.has(u))server.db.set(u,{trips:null,rev:0,diary:new Map()});return server.db.get(u);};
function backup(uid,i){const r=rec(uid);
 if(i.action==='status')return{trips:r.rev?{rev:r.rev}:null,diary:[...r.diary.values()].map(e=>({date:e.date,saved_at:e.savedAt}))};
 if(i.action==='get_trips')return{rev:r.rev,doc:r.trips};
 if(i.action==='put_trips'){if(i.base_rev!==r.rev)return{conflict:true,rev:r.rev,doc:r.trips};r.trips=i.doc;r.rev++;return{rev:r.rev};}
 if(i.action==='put_diary'){r.diary.set(i.date,i.entry);return{date:i.date};}
 if(i.action==='get_diary')return i.dates.filter(d=>r.diary.has(d)).map(d=>({date:d,entry:r.diary.get(d)}));}
async function open(b,dev,hour,{seed=true,url='#/home'}={}){
 const ctx=await b.newContext({...devices[dev],serviceWorkers:'block',timezoneId:'Asia/Seoul'});const log={reqs:[]};
 await ctx.route(B+'**',r=>{let u=new URL(r.request().url()).pathname.replace('/travel-app/','')||'index.html';const f=path.join(R,u);if(fs.existsSync(f)&&fs.statSync(f).isFile())return r.fulfill({body:fs.readFileSync(f),contentType:types[path.extname(f).slice(1)]||'application/octet-stream'});return r.fulfill({status:404,body:''});});
 await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({status:200,contentType:'text/css',body:''}));
 const user=()=>({id:A,aud:'authenticated',role:'authenticated',email:'t@example.invalid',is_anonymous:false,app_metadata:{},user_metadata:{travel_terms_version:'2026-12'}});
 await ctx.route(/supabase\.co/,r=>{const req=r.request(),u=new URL(req.url());let body={},status=200;let input={};try{input=req.postDataJSON()||{}}catch{};log.reqs.push([req.method(),u.pathname,input]);
  if(u.pathname==='/auth/v1/user')body=user();
  else if(u.pathname.startsWith('/rest/v1/rpc/')){const n=u.pathname.split('/').pop();const i=input.input||input;
   if(n==='travel_personal_backup'){if(server.off){status=404;body={code:'PGRST202',message:'Could not find the function public.travel_personal_backup(input) in the schema cache'};}else if(server.fail){status=500;body={code:'XX000',message:'boom'};}else body=backup(A,i);}
   else body={travel_operator:{operator:false},travel_member_directory:i.action==='inbox'?[]:[],travel_trip_direct_invite:[],travel_invite_contact_consent:{answered:true,sms_invitable:false,searchable:false},travel_shared_action:[],travel_trip_completion:{},travel_group_notifications:{enabled:false}}[n]??null;}
  return r.fulfill({status,contentType:'application/json',body:JSON.stringify(body)})});
 const s={access_token:'x.y.z',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+86400,refresh_token:'r',user:user()};
 await ctx.addInitScript(([s,uid,seed,jpeg])=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','1');localStorage.setItem('travel-account-v3',JSON.stringify(s));
  if(!seed)return;
  localStorage.setItem('travel-app-v1:'+uid,JSON.stringify({trips:[{id:'t',dest:'서울',start:'2026-12-20',end:'2026-12-22',people:2,who:{},members:['나'],todosDone:{},plan:{},packDone:{},packExtra:[],expenses:[]}],currentId:'t'}));
  const bin=atob(jpeg),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
  const r=indexedDB.open('travel-diary:'+uid,1);r.onupgradeneeded=()=>r.result.createObjectStore('entries',{keyPath:'date'});r.onsuccess=()=>{const tx=r.result.transaction('entries','readwrite');tx.objectStore('entries').put({date:'2026-12-01',lines:['남산 야경','두 번째 줄'],photo:new Blob([u8],{type:'image/jpeg'}),place:'남산'});tx.oncomplete=()=>r.result.close();};},[s,A,seed,JPEG]);
 const p=await ctx.newPage();await p.clock.setFixedTime(new Date('2026-12-08T'+String(hour).padStart(2,'0')+':30:00+09:00'));p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));p.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))p.errs.push('console: '+m.text());});p.log=log;
 await p.goto(B+url,{waitUntil:'networkidle'});await p.waitForTimeout(2500);return p;}
const overflow=p=>p.evaluate(()=>document.scrollingElement.scrollWidth-document.documentElement.clientWidth);
const status=async p=>{await p.evaluate(()=>{location.hash='#/my'});await p.waitForTimeout(500);return (await p.locator('[data-sync-status]').textContent()).trim();};
(async()=>{const b=await chromium.launch();
 // 1) SQL 적용 전: 서버 함수 없음 → '준비 중', 기록 그대로, 오류 없음
 server.off=true;
 {const p=await open(b,'iPhone 15 Pro',14);const st=await status(p);ok('server not ready: 마이 says 준비 중',st.includes('서버 백업 준비 중'),st);
  ok('server not ready: trips still shown',(await p.locator('#app').innerText()).includes('서울'));ok('server not ready: footer says device',(await p.locator('[data-sync-footer]').textContent()).includes('이 기기에 저장돼요'));
  await p.locator('[data-act=syncNow]').click();await p.waitForTimeout(800);ok('server not ready: tap explains',(await p.locator('body').innerText()).includes('서버 백업이 아직 준비되지 않았어요'));
  ok('server not ready: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 server.off=false;
 // 2) 기존 휴대폰: 기기 기록 → 서버로 자동 백업
 for(const [dev,hour] of [['iPhone 15 Pro',14],['Pixel 7',22],['iPhone SE',14]]){server.db.clear();const tag=dev+' '+(hour===14?'light':'dark');
  const p=await open(b,dev,hour);const st=await status(p);ok(tag+' backup on: 마이 status',/자동 백업 켜짐 · 마지막 \d\d:\d\d/.test(st),st);
  const r=rec(A);ok(tag+' trips uploaded',r.rev===1&&r.trips?.trips?.[0]?.dest==='서울');const d=r.diary.get('2026-12-01');ok(tag+' diary uploaded with photo + savedAt',d&&d.photo.startsWith('data:image/jpeg;base64,')&&d.lines[0]==='남산 야경'&&!!d.savedAt);
  ok(tag+' footer mentions server backup',(await p.locator('[data-sync-footer]').textContent()).includes('서버 백업'));ok(tag+' 마이 no overflow',(await overflow(p))<=0);
  // 여행을 휴지통으로 옮기면 몇 초 안에 서버에도 반영
  p.on('dialog',d=>d.accept());await p.locator('[data-act=delTrip]').first().click();await p.waitForTimeout(4000);
  ok(tag+' change uploaded automatically',r.rev===2&&(r.trips.trash||[]).some(t=>t.id==='t')&&!r.trips.trips.some(t=>t.id==='t'),JSON.stringify({rev:r.rev,trips:r.trips?.trips?.length,trash:r.trips?.trash?.length}));
  ok(tag+' no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 3) 새 휴대폰(빈 기기) → 같은 계정 로그인 → 여행·일기 복원
 server.db.clear();{const p=await open(b,'iPhone 15 Pro',14);await p.context().close();}
 {const p=await open(b,'Pixel 7',14,{seed:false});const home=await p.locator('#app').innerText();ok('new phone: trip restored on home',home.includes('서울'),home.slice(0,120));
  await p.evaluate(()=>{location.hash='#/diary'});await p.waitForTimeout(800);const sel=await p.locator('select[name=archive] option').allTextContents();ok('new phone: diary date restored',sel.some(t=>t.includes('2026년 12월 1일')),sel.join(','));
  await p.selectOption('select[name=archive]','2026-12-01');await p.waitForTimeout(800);const txt=await p.locator('#diary-view').innerText();ok('new phone: diary text restored',txt.includes('남산 야경'),txt.slice(0,200));
  const img=await p.locator('#diary-view img.diary-photo').evaluate(i=>new Promise(res=>i.complete?res(i.naturalWidth):i.onload=()=>res(i.naturalWidth))).catch(()=>0);ok('new phone: diary photo restored and decodes',img>0,String(img));
  ok('new phone: diary note mentions backup',txt.includes('서버에 자동 백업'));
  ok('new phone: restore does not re-upload',rec(A).rev===1,String(rec(A).rev));ok('new phone: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 4) 서버 오류: 상태만 알리고 기록 유지
 server.fail=true;{const p=await open(b,'iPhone 15 Pro',22);const st=await status(p);ok('server error: status says retry',st.includes('다시 시도'),st);ok('server error: trips kept',(await p.locator('#app').innerText()).includes('서울'));ok('server error: no page errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 server.fail=false;
 // 5) 모든 화면이 오류 없이 열리고 가로로 넘치지 않음(라이트·다크, 작은 화면)
 for(const [dev,hour] of [['iPhone SE',14],['Pixel 7',22]])for(const url of ['#/home','#/trip','#/past','#/kit','#/money','#/diary','#/my','shared.html','groups.html','account.html','privacy.html','terms.html']){
  const p=await open(b,dev,hour,{url});const tag=dev+' '+(hour===14?'light':'dark')+' '+url;ok(tag+' theme',(await p.evaluate(()=>document.documentElement.dataset.theme))===(hour===14?'light':'dark'));
  ok(tag+' no overflow',(await overflow(p))<=0);ok(tag+' no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 await b.close();for(const r of results)if(r[0]==='FAIL')console.log(r.join(' | '));const failed=results.filter(r=>r[0]==='FAIL').length;console.log((failed?'FAIL':'PASS')+': browser checks',results.length-failed+'/'+results.length);process.exit(failed?1:0);})().catch(e=>{console.error(e);process.exit(1);});
