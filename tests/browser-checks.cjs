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
async function open(b,dev,hour,{seed=true,url='#/home',base=B,session=true,notice=false}={}){
 const ctx=await b.newContext({...devices[dev],serviceWorkers:'block',timezoneId:'Asia/Seoul'});const log={reqs:[]};
 await ctx.route(base+'**',r=>{let u=new URL(r.request().url()).pathname.replace(new URL(base).pathname,'')||'index.html';const f=path.join(R,u);if(fs.existsSync(f)&&fs.statSync(f).isFile())return r.fulfill({body:fs.readFileSync(f),contentType:types[path.extname(f).slice(1)]||'application/octet-stream'});return r.fulfill({status:404,body:''});});
 await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({status:200,contentType:'text/css',body:''}));
 const user=()=>({id:A,aud:'authenticated',role:'authenticated',email:'t@example.invalid',is_anonymous:false,app_metadata:{},user_metadata:{travel_terms_version:'2026-12'}});
 await ctx.route(/supabase\.co/,r=>{const req=r.request(),u=new URL(req.url());let body={},status=200;let input={};try{input=req.postDataJSON()||{}}catch{};log.reqs.push([req.method(),u.pathname,input]);
  if(u.pathname==='/auth/v1/user')body=user();
  else if(u.pathname.startsWith('/rest/v1/rpc/')){const n=u.pathname.split('/').pop();const i=input.input||input;
   if(n==='travel_personal_backup'){if(server.off){status=404;body={code:'PGRST202',message:'Could not find the function public.travel_personal_backup(input) in the schema cache'};}else if(server.fail){status=500;body={code:'XX000',message:'boom'};}else body=backup(A,i);}
   else body={travel_operator:{operator:false},travel_member_directory:i.action==='inbox'?[]:[],travel_trip_direct_invite:[],travel_invite_contact_consent:{answered:true,sms_invitable:false,searchable:false},travel_shared_action:[],travel_trip_completion:{},travel_group_notifications:{enabled:false}}[n]??null;}
  return r.fulfill({status,contentType:'application/json',body:JSON.stringify(body)})});
 const s={access_token:'x.y.z',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+86400,refresh_token:'r',user:user()};
 await ctx.addInitScript(([s,uid,seed,jpeg,session,notice])=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','1');if(!notice){localStorage.setItem('travel-domain-move-old-v1','seen');localStorage.setItem('travel-domain-move-new-v1','seen');}if(!session)return;localStorage.setItem('travel-account-v3',JSON.stringify(s));
  if(!seed)return;
  localStorage.setItem('travel-app-v1:'+uid,JSON.stringify({trips:[{id:'t',dest:'서울',start:'2026-12-20',end:'2026-12-22',people:2,who:{},members:['나'],todosDone:{},plan:{},packDone:{},packExtra:[],expenses:[]}],currentId:'t'}));
  const bin=atob(jpeg),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
  const r=indexedDB.open('travel-diary:'+uid,1);r.onupgradeneeded=()=>r.result.createObjectStore('entries',{keyPath:'date'});r.onsuccess=()=>{const tx=r.result.transaction('entries','readwrite');tx.objectStore('entries').put({date:'2026-12-01',lines:['남산 야경','두 번째 줄'],photo:new Blob([u8],{type:'image/jpeg'}),place:'남산'});tx.oncomplete=()=>r.result.close();};},[s,A,seed,JPEG,session,notice]);
 const p=await ctx.newPage();await p.clock.setFixedTime(new Date('2026-12-08T'+String(hour).padStart(2,'0')+':30:00+09:00'));p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));p.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))p.errs.push('console: '+m.text());});p.log=log;
 await p.goto(base+url,{waitUntil:'networkidle'});await p.waitForTimeout(2500);return p;}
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
 server.fail=true;{const p=await open(b,'iPhone 15 Pro',22);await status(p);await p.locator('[data-sync-status]').filter({hasText:'다시 시도'}).waitFor({state:'visible',timeout:30000});const st=(await p.locator('[data-sync-status]').textContent()).trim();ok('server error: status says retry',st.includes('다시 시도'),st);ok('server error: trips kept',(await p.locator('#app').innerText()).includes('서울'));ok('server error: no page errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 server.fail=false;
 // 5) 모든 화면이 오류 없이 열리고 가로로 넘치지 않음(라이트·다크, 작은 화면)
 for(const [dev,hour] of [['iPhone SE',14],['Pixel 7',22]])for(const url of ['#/home','#/trip','#/past','#/kit','#/money','#/diary','#/my','shared.html','groups.html','account.html','privacy.html','terms.html']){
  const p=await open(b,dev,hour,{url});const tag=dev+' '+(hour===14?'light':'dark')+' '+url;ok(tag+' theme',(await p.evaluate(()=>document.documentElement.dataset.theme))===(hour===14?'light':'dark'));
  ok(tag+' no overflow',(await overflow(p))<=0);ok(tag+' no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 6) v0.6.73 이동: 방문 기록 기준 오른쪽 스와이프=뒤로, 왼쪽=앞으로 (옛 '옆 메뉴로 이동' 검사를 대신함)
 {const p=await open(b,'iPhone 15 Pro',14);const cdp=await p.context().newCDPSession(p);
  const swipe=async dir=>{const y=420,x0=dir==='right'?60:330,dx=dir==='right'?24:-24;await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x0,y}]});for(let i=1;i<=10;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x0+dx*i,y:y+1}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(1300);};
  const where=()=>p.evaluate(()=>location.pathname.split('/').pop()+location.hash);
  await p.locator('nav.tabs a[href="#/trip"]').click();await p.waitForTimeout(600);ok('nav: tab moves to 내 여행',(await where()).endsWith('#/trip'),await where());
  await swipe('left');ok('nav: left swipe goes back to home',(await where()).endsWith('#/home'),await where());
  await swipe('right');ok('nav: right swipe goes forward to 내 여행',(await where()).endsWith('#/trip'),await where());
  await swipe('right');ok('nav: right swipe with no forward history stays',(await where()).endsWith('#/trip'),await where());
  await p.locator('.trip-subnav a[href="shared.html"]').first().click();await p.waitForURL(/shared\.html/);await p.waitForTimeout(1500);ok('nav: sub menu opens 함께 여행 page',(await where()).startsWith('shared.html'),await where());
  ok('nav: 함께 여행 highlights its sub menu',(await p.locator('.trip-subnav a[aria-current="page"]').textContent()).includes('함께 여행'));
  await swipe('left');await p.waitForURL(/index\.html|travel-app\/#|#\/trip/,{timeout:5000}).catch(()=>{});await p.waitForTimeout(1500);ok('nav: left swipe on 함께 여행 returns to 나의 여행 (other page)',(await where()).endsWith('#/trip'),await where());
  await swipe('right');await p.waitForTimeout(1500);ok('nav: right swipe returns to 함께 여행',(await where()).startsWith('shared.html'),await where());
  await p.goBack();await p.waitForTimeout(1500);await p.locator('nav.tabs a[href="#/kit"]').click();await p.waitForTimeout(800);
  await swipe('right');ok('nav: new visit after going back clears forward history',(await where()).endsWith('#/kit'),await where());
  await swipe('left');ok('nav: left swipe after branch returns to 내 여행',(await where()).endsWith('#/trip'),await where());
  ok('nav: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 {const p=await open(b,'Pixel 7',14,{url:'#/home'});const cdp=await p.context().newCDPSession(p);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:330,y:420}]});for(let i=1;i<=10;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:330-24*i,y:421}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(1200);
  ok('nav: first screen left swipe does not leave the app',(await p.evaluate(()=>location.hash))==='#/home');await p.context().close();}
 // 7) v0.6.73 메뉴 안내: 내 여행 4개 화면에 한 번 보이고, '알겠어요' 뒤에는 어느 화면에도 안 보이며, 마이에서 다시 볼 수 있음
 for(const [dev,hour] of [['iPhone SE',14],['Pixel 7',22]]){const tag=dev+' '+(hour===14?'light':'dark');const p=await open(b,dev,hour,{url:'#/trip'});
  ok(tag+' guide: shown under sub menu',await p.locator('.trip-subnav + .menu-guide').count()===1);ok(tag+' guide: current menu highlighted',(await p.locator('.menu-guide .here dt').textContent())==='나의 여행');
  ok(tag+' guide: no overflow',(await overflow(p))<=0);
  await p.evaluate(()=>{location.hash='#/past'});await p.waitForTimeout(600);ok(tag+' guide: also on 지난 여행',(await p.locator('.menu-guide .here dt').textContent())==='지난 여행');
  await p.goto(B+'groups.html',{waitUntil:'networkidle'});await p.waitForTimeout(800);ok(tag+' guide: also on 길동무 page',(await p.locator('.menu-guide .here dt').textContent())==='길동무');
  await p.locator('[data-menu-guide-close]').click();ok(tag+' guide: closes',await p.locator('.menu-guide').count()===0);
  await p.goto(B+'#/trip',{waitUntil:'networkidle'});await p.waitForTimeout(800);ok(tag+' guide: stays closed',await p.locator('.menu-guide').count()===0);
  await p.evaluate(()=>{location.hash='#/my'});await p.waitForTimeout(500);await p.locator('[data-act=menuGuide]').click();await p.waitForTimeout(600);ok(tag+' guide: 마이 shows it again',(await p.evaluate(()=>location.hash))==='#/trip'&&await p.locator('.menu-guide').count()===1);
  ok(tag+' guide: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 8) v0.6.73 생존 키트: 직접 입력한 해외 여행지 이름으로 나라 인식, 전화 연결
 for(const [dest,label,num] of [['바르셀로나','유럽(유로 사용국)','112'],['하와이 호놀룰루','미국','911'],['세부 막탄','필리핀','911'],['런던','영국','999'],['아이슬란드','해외','']]){
  const p=await open(b,'iPhone SE',14,{url:'#/start/place'});await p.fill('#destInput',dest);await p.locator('[data-act=toWhen]').click();await p.waitForTimeout(400);
  const t=await p.evaluate(d=>{const k='travel-app-v1:'+JSON.parse(localStorage.getItem('travel-account-v3')).user.id;const s=JSON.parse(localStorage.getItem(k));s.trips.push({id:'n',dest:d,country:'other',kind:'abroad',start:'2026-12-20',end:'2026-12-24',people:2,who:{},members:['나'],todosDone:{},plan:{},packDone:{},packExtra:[],expenses:[]});s.currentId='n';localStorage.setItem(k,JSON.stringify(s));location.hash='#/kit';location.reload();},dest);
  await p.waitForTimeout(1800);const txt=await p.locator('#app').innerText();ok('kit: '+dest+' → '+label,txt.includes('· '+label+'에서'),txt.slice(0,160));
  if(num)ok('kit: '+dest+' emergency call link',await p.locator('a.contact-card[href="tel:'+num+'"]').count()>=1);ok('kit: '+dest+' no overflow',(await overflow(p))<=0);ok('kit: '+dest+' no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 9) v0.6.74 새 주소 이사 안내: 옛 주소에서 '곧 바뀜', 새 주소에서 '다시 로그인·홈 화면 다시 추가'. 한 번만.
 for(const [dev,hour] of [['iPhone SE',14],['Pixel 7',22]]){const tag=dev+' '+(hour===14?'light':'dark');
  {const p=await open(b,dev,hour,{notice:true});const t=await p.locator('.domain-move-sheet').innerText().catch(()=>'');ok(tag+' old address: move notice',t.includes('trip.icheong.com')&&t.includes('서버 자동 백업'),t.slice(0,80));
   ok(tag+' old address: notice no overflow',(await overflow(p))<=0);await p.locator('[data-domain-move-close]').click();ok(tag+' old address: closes',await p.locator('.domain-move-sheet').count()===0);
   await p.reload({waitUntil:'networkidle'});await p.waitForTimeout(2500);ok(tag+' old address: not shown again',await p.locator('.domain-move-sheet').count()===0);ok(tag+' old address: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
  {const p=await open(b,dev,hour,{notice:true,base:'https://trip.icheong.com/',session:false,url:'#/welcome'});const t=await p.locator('.domain-move-sheet').innerText().catch(()=>'');
   ok(tag+' new address: welcome notice on first visit',t.includes('다시 로그인')&&t.includes('다시 추가'),t.slice(0,80));await p.locator('[data-domain-move-close]').click();
   await p.reload({waitUntil:'networkidle'});await p.waitForTimeout(2500);ok(tag+' new address: not shown again',await p.locator('.domain-move-sheet').count()===0);
   ok(tag+' new address: app works at site root',(await p.locator('#app').innerText()).length>20);ok(tag+' new address: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}}
 {const p=await open(b,'iPhone 15 Pro',14,{base:'https://trip.icheong.com/',notice:true});const t=await p.locator('.domain-move-sheet').innerText().catch(()=>'');ok('new address: signed-in member app + backup work at root',t.includes('다시 로그인')&&(await status(p)).includes('자동 백업 켜짐'));ok('new address: member no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 10) General survival kit: phone links, icons, wide consular card, no wrapping.
 for(const [dev,hour] of [['iPhone SE',14],['Pixel 7',22]]){server.db.clear();const p=await open(b,dev,hour,{seed:false,url:'#/kit'});const tag=dev+' general kit';const cards=p.locator('.general-kit .emergency-card');ok(tag+' three cards',await cards.count()===3);for(const [key,num] of [['police','112'],['rescue','119'],['consular','+82232100404']]){const card=p.locator('.general-kit a[href="tel:'+num+'"]');ok(tag+' '+key+' link and icon',await card.count()===1&&await card.locator('use[href$="#'+key+'"]').count()===1);}const geometry=await p.locator('.emergency-wide').evaluate(el=>{const b=el.querySelector('b'),r=b.getBoundingClientRect(),c=el.getBoundingClientRect();return {wide:c.width>el.parentElement.clientWidth*.95,fit:b.scrollWidth<=b.clientWidth+1&&r.right<=c.right,nowrap:getComputedStyle(b).whiteSpace==='nowrap'};});ok(tag+' full-width consular card',geometry.wide);ok(tag+' number fits one line',geometry.fit&&geometry.nowrap);ok(tag+' no overflow',(await overflow(p))<=0);ok(tag+' no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 11) Policy pages: actual app history, sticky controls, swipe from document body.
 for(const [dev,hour] of [['iPhone SE',14],['Pixel 7',22]]){server.db.clear();const p=await open(b,dev,hour,{url:'#/my'});const tag=dev+' policy';const cdp=await p.context().newCDPSession(p);
  const swipe=async dir=>{await p.evaluate(()=>window.scrollTo(0,0));await p.waitForTimeout(220);const w=await p.evaluate(()=>innerWidth),x=dir==='right'?40:w-40,dx=dir==='right'?1:-1,y=220;await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});for(let i=1;i<=10;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*i*(w-80)/10,y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(1300);};
  for(const doc of ['terms.html','privacy.html']){await p.locator('#app a.item[href="'+doc+'"]').click();await p.waitForURL('**/'+doc);await p.waitForTimeout(500);
   ok(tag+' '+doc+' back enabled',await p.locator('[data-page-back]').isEnabled());await p.evaluate(()=>scrollTo(0,500));await p.waitForTimeout(200);ok(tag+' '+doc+' sticky nav visible',await p.locator('.policy-nav').evaluate(el=>el.getBoundingClientRect().top>=-1&&el.getBoundingClientRect().top<100));
   await p.locator('[data-page-back]').click();await p.waitForURL('**/#/my');await p.waitForTimeout(400);ok(tag+' '+doc+' back returns to my',(await p.evaluate(()=>location.hash))==='#/my');
   await swipe('right');ok(tag+' '+doc+' swipe forward',p.url().endsWith(doc));await swipe('left');ok(tag+' '+doc+' swipe back',(await p.evaluate(()=>location.hash))==='#/my');}
  ok(tag+' no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // v0.6.86 개인 여행: 일부 일행만 부담하는 지출 입력 → 1인 부담·송금 표시
 {const p=await open(b,'iPhone 13',14,{url:'#/money'});
  await p.evaluate(uid=>{const k='travel-app-v1:'+uid,s=JSON.parse(localStorage.getItem(k));Object.assign(s.trips[0],{people:3,members:['나','일행1','일행2'],expenses:[]});localStorage.setItem(k,JSON.stringify(s));},A);
  await p.reload({waitUntil:'networkidle'});await p.waitForTimeout(1500);
  await p.locator('[data-act="editExp"]').first().click();await p.waitForTimeout(300);
  const boxes=p.locator('.sheet input[name="share"]');ok('share: 일행 3명 부담자 선택 표시',await boxes.count()===3&&await boxes.nth(2).isChecked());
  await p.fill('.sheet [name="title"]','택시');await p.fill('.sheet [name="amount"]','9000');await boxes.nth(2).uncheck();
  await p.locator('.sheet button[type="submit"], .sheet .btn.primary').last().click();await p.waitForTimeout(600);
  const txt=await p.locator('.screen').innerText();
  ok('share: 부담 표시·1인 부담·송금', /부담 나, 일행1/.test(txt)&&/일행1 ₩4,500/.test(txt)&&/일행2 ₩0/.test(txt)&&/일행1\s*→\s*나[\s\S]*4,500/.test(txt),txt.slice(0,300));
  const saved=await p.evaluate(uid=>JSON.parse(localStorage.getItem('travel-app-v1:'+uid)).trips[0].expenses[0],A);
  ok('share: 저장 형식(일부만 share 배열)',JSON.stringify(saved.share)==='[0,1]',JSON.stringify(saved));
  ok('share: no errors',!p.errs.length,p.errs.join(' | '));await p.context().close();}
 await b.close();for(const r of results)if(r[0]==='FAIL')console.log(r.join(' | '));const failed=results.filter(r=>r[0]==='FAIL').length;console.log((failed?'FAIL':'PASS')+': browser checks',results.length-failed+'/'+results.length);process.exit(failed?1:0);})().catch(e=>{console.error(e);process.exit(1);});
