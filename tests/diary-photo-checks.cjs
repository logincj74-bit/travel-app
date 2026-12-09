const {chromium,devices}=require('playwright');const fs=require('fs'),path=require('path');
// v0.6.79 공동 일기 대표 사진(촬영·변경·삭제)과 날짜 입력 넘침 화면 검사 (실제 Chromium, 가짜 Supabase. 운영 서버에 접속하지 않는다)
// 서버 규칙은 db-drafts/diary-photo.sql·기존 travel_shared_action('photo')와 같게 흉내 낸다(실제 SQL 검사는 tests/sql/diary-photo.test.cjs).
// 실행: node tests/diary-photo-checks.cjs   (SHOTS=폴더 를 주면 화면 사진 저장)
const R=path.resolve(__dirname,'..'),B='https://logincj74-bit.github.io/travel-app/';
const types={html:'text/html',js:'application/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml',jpg:'image/jpeg',png:'image/png',webmanifest:'application/manifest+json'};
const OWNER='11111111-0000-4000-8000-000000000001',UP='11111111-0000-4000-8000-000000000002',OTHER='11111111-0000-4000-8000-000000000003';
const TRIP='22222222-0000-4000-8000-000000000001',ROOMTRIP='22222222-0000-4000-8000-000000000002',ROOM='33333333-0000-4000-8000-000000000001';
const DAY='2026-12-20',DAY2='2026-12-21';
const JPEG=fs.readFileSync(path.join(R,'diary-camera.jpg'));
const PHOTO_A='data:image/jpeg;base64,'+JPEG.toString('base64');
const results=[];const ok=(n,c,i='')=>{results.push([c?'PASS':'FAIL',n,i]);};
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const fixed=hour=>new Date('2026-12-20T'+String(hour).padStart(2,'0')+':30:00+09:00').getTime();
const jwt=(sub,at)=>b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub,role:'authenticated',aud:'authenticated',session_id:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',exp:Math.floor(at/1000)+86400})+'.c2ln';
const userOf=id=>({id,aud:'authenticated',role:'authenticated',email:id.slice(-2)+'@example.com',is_anonymous:false,app_metadata:{},user_metadata:{travel_terms_version:'2026-12'}});

async function open(b,dev,hour,{me=UP,trip=TRIP,server,stateMissing=false,saveFails=false}={}){
 const at=fixed(hour);
 const ctx=await b.newContext({...devices[dev],serviceWorkers:'block',timezoneId:'Asia/Seoul'});
 const log=[];
 await ctx.route(B+'**',r=>{let u=new URL(r.request().url()).pathname.replace(new URL(B).pathname,'')||'index.html';const f=path.join(R,u);if(fs.existsSync(f)&&fs.statSync(f).isFile())return r.fulfill({body:fs.readFileSync(f),contentType:types[path.extname(f).slice(1)]||'application/octet-stream'});return r.fulfill({status:404,body:''});});
 await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({status:200,contentType:'text/css',body:''}));
 await ctx.route(/supabase\.co/,async r=>{const req=r.request(),u=new URL(req.url());let input={};try{input=req.postDataJSON()||{}}catch{};
  const reply=(status,body)=>r.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:body===null?'':JSON.stringify(body)});
  if(u.pathname==='/auth/v1/user')return reply(200,userOf(me));
  if(!u.pathname.startsWith('/rest/v1/rpc/'))return reply(404,{});
  const n=u.pathname.split('/').pop(),i=input.input||input;log.push([n,i]);
  const t=server.trips[i.trip];if(!t)return reply(404,{code:'PGRST202',message:'not found'});
  const key=i.trip+'|'+i.day,photo=server.photos[key],ownerAccess=t.owner===me;
  if(n==='travel_shared_action'){
   if(i.action==='get')return reply(200,{title:t.title,audience:'family',owner:ownerAccess,room:t.room||null,items:[],lines:server.notes[key]||[],photo:photo?.photo||null,members:[],requests:[],invites:[]});
   if(i.action==='photo'){if(saveFails)return reply(500,{code:'XX000',message:'boom'});
    if(photo&&!(photo.member===me||ownerAccess))return reply(400,{code:'P0001',message:'photo already set'});
    server.photos[key]={photo:i.photo,member:me};return reply(200,{});}
   return reply(404,{code:'PGRST202',message:'not found'});}
  if(n==='travel_diary_photo'){if(stateMissing)return reply(404,{code:'PGRST202',message:'Could not find the function'});
   const can=photo&&(photo.member===me||ownerAccess);
   if(i.action==='state')return reply(200,{day:i.day,exists:!!photo,can_change:!photo||!!can,can_delete:!!can});
   if(i.action==='delete'){if(!photo)return reply(200,{deleted:false});if(!can)return reply(403,{code:'42501',message:'access denied'});delete server.photos[key];return reply(200,{deleted:true});}}
  if(n==='travel_trip_cover')return reply(200,{photo:null,owner:ownerAccess});
  if(n==='travel_trip_period')return reply(200,{start:DAY,end:DAY2});
  if(n==='travel_trip_completion')return reply(200,{owner:ownerAccess,completed_at:null,planned_end:DAY2});
  return reply(404,{code:'PGRST202',message:'not found'});});
 await ctx.addInitScript(([s])=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','1');localStorage.setItem('travel-domain-move-old-v1','seen');localStorage.setItem('travel-account-v3',JSON.stringify(s));},[{access_token:jwt(me,at),token_type:'bearer',expires_in:86400,expires_at:Math.floor(at/1000)+86400,refresh_token:'r',user:userOf(me)}]);
 const p=await ctx.newPage();await p.clock.setFixedTime(new Date(at));p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));p.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))p.errs.push('console: '+m.text());});p.log=log;
 p.dialogs=[];p.answer=true;p.on('dialog',d=>{p.dialogs.push(d.message());void (p.answer?d.accept():d.dismiss());});
 await p.goto(B+'shared.html?trip='+trip+'&view=diary',{waitUntil:'networkidle'});await p.waitForTimeout(900);return p;}
const fresh=()=>({trips:{[TRIP]:{owner:OWNER,title:'부산 가족 여행'},[ROOMTRIP]:{owner:OWNER,title:'길동무 제주',room:ROOM}},
 photos:{[TRIP+'|'+DAY]:{photo:PHOTO_A,member:UP},[TRIP+'|'+DAY2]:{photo:PHOTO_A,member:UP},[ROOMTRIP+'|'+DAY]:{photo:PHOTO_A,member:UP}},
 notes:{[TRIP+'|'+DAY]:[{name:'올린이',line:'바다가 좋았다',mine:true}]}});
const overflow=p=>p.evaluate(()=>document.scrollingElement.scrollWidth-document.documentElement.clientWidth);
const box=p=>p.locator('[data-diary-photo-box]');
const statusText=p=>p.locator('.diary-photo-status').innerText();
// 날짜·시간 입력이 자기를 담은 카드(form·article·section·dialog) 오른쪽 안에 있는지
const dateFit=p=>p.evaluate(()=>[...document.querySelectorAll('input[type=date],input[type=time]')].filter(i=>i.offsetParent).map(i=>{const r=i.getBoundingClientRect(),c=i.closest('form,article,section,dialog').getBoundingClientRect();return {name:i.name,over:Math.round(r.right-c.right),left:Math.round(c.left-r.left)};}));

(async()=>{const b=await chromium.launch();const shots=process.env.SHOTS;
 // 1) 기기·테마별: 버튼 3개, 날짜 입력 넘침 없음, 화면 사진
 for(const [dev,hour] of [['iPhone SE',14],['iPhone 15 Pro',22],['Pixel 7',14],['Galaxy S9+',22],['iPad Mini',14],['iPad Pro 11',22],['Desktop Chrome',14],['Desktop Chrome HiDPI',22]]){const tag=dev+' '+(hour===14?'light':'dark');
  const server=fresh();const p=await open(b,dev,hour,{server});
  await p.locator('#note-date input[name=day]').fill(DAY);await p.locator('#note-date button').click();await p.waitForTimeout(700);
  const buttons=await box(p).locator('[data-diary-photo]').allInnerTexts();
  ok(tag+' photo: 촬영·변경·삭제 under the photo',buttons.join('|')==='사진 촬영|사진 변경|사진 삭제'&&await box(p).locator('img.shared-photo').count()===1,buttons.join('|'));
  const order=await box(p).evaluate(b=>{const img=b.querySelector('img'),c=b.querySelector('.trip-cover-controls');return img.getBoundingClientRect().bottom<=c.getBoundingClientRect().top+1;});ok(tag+' photo: buttons below the photo',order);
  const style=await box(p).locator('[data-diary-photo="camera"]').evaluate(e=>{const s=getComputedStyle(e);return [s.borderRadius,s.color,s.minHeight];});ok(tag+' photo: same pill buttons as trip cover (44px, white text)',style[0]==='22px'&&style[1]==='rgb(255, 255, 255)'&&style[2]==='44px',style.join(' '));
  ok(tag+' photo: camera input uses camera, library input does not',await box(p).locator('[data-diary-photo-input="camera"]').getAttribute('capture')==='environment'&&await box(p).locator('[data-diary-photo-input="library"]').getAttribute('capture')===null);
  const fits=await dateFit(p);ok(tag+' date inputs inside their card',fits.length>0&&fits.every(f=>f.over<=0&&f.left<=0),JSON.stringify(fits));
  ok(tag+' no horizontal scroll',(await overflow(p))<=0);
  if(shots)await p.locator('#view-diary').screenshot({path:shots+'/diary-'+dev.replace(/ /g,'_')+'-'+hour+'.png'});
  ok(tag+' no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}

 // 2) 변경: 사진 보관함·카메라 → 서버 저장 뒤에만 교체
 {const server=fresh();const p=await open(b,'iPhone 15 Pro',14,{server});await p.locator('#note-date input[name=day]').fill(DAY);await p.locator('#note-date button').click();await p.waitForTimeout(600);
  const before=await box(p).locator('img').getAttribute('src');
  await box(p).locator('[data-diary-photo-input="library"]').setInputFiles(path.join(R,'icon-192.png'));await p.waitForTimeout(1200);
  const save=p.log.filter(x=>x[0]==='travel_shared_action'&&x[1].action==='photo').pop();
  ok('change(library): saved to server for this day',save&&save[1].day===DAY&&save[1].trip===TRIP&&/^data:image\/jpeg;base64,/.test(save[1].photo));
  const after=await box(p).locator('img').getAttribute('src');ok('change: new photo shown after save',after===server.photos[TRIP+'|'+DAY].photo&&after!==before);
  ok('change: other day untouched',server.photos[TRIP+'|'+DAY2].photo===PHOTO_A);ok('change: message',(await statusText(p)).includes('저장했어요'));
  await box(p).locator('[data-diary-photo-input="camera"]').setInputFiles(path.join(R,'diary-camera.jpg'));await p.waitForTimeout(1200);
  ok('change(camera): saved',p.log.filter(x=>x[1].action==='photo').length===2&&(await statusText(p)).includes('저장했어요'));
  // 선택 취소: 파일 없이 change → 서버 호출 없음
  const n=p.log.length;await box(p).locator('[data-diary-photo-input="library"]').evaluate(i=>i.dispatchEvent(new Event('change',{bubbles:true})));await p.waitForTimeout(300);
  ok('cancel: no server call, photo kept',p.log.length===n&&await box(p).locator('img').count()===1);
  ok('no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 {const server=fresh();const p=await open(b,'Pixel 7',22,{server,saveFails:true});await p.locator('#note-date input[name=day]').fill(DAY);await p.locator('#note-date button').click();await p.waitForTimeout(600);
  const before=await box(p).locator('img').getAttribute('src');
  await box(p).locator('[data-diary-photo-input="library"]').setInputFiles(path.join(R,'icon-192.png'));await p.waitForTimeout(1200);
  ok('save failure: old photo kept on screen and server',(await box(p).locator('img').getAttribute('src'))===before&&server.photos[TRIP+'|'+DAY].photo===PHOTO_A);
  ok('save failure: message says old photo kept',(await statusText(p)).includes('기존 사진은 그대로'));
  ok('save failure: buttons usable again',!(await box(p).locator('[data-diary-photo="library"]').isDisabled()));await p.context().close();}
 {const server=fresh();const p=await open(b,'iPhone SE',14,{server});await p.locator('#note-date input[name=day]').fill(DAY);await p.locator('#note-date button').click();await p.waitForTimeout(600);
  await box(p).locator('[data-diary-photo-input="library"]').evaluate((input,bytes)=>{const f=new File([new Uint8Array(bytes)],'broken.jpg',{type:'image/jpeg'});const d=new DataTransfer();d.items.add(f);input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));},[1,2,3,4]);await p.waitForTimeout(1000);
  ok('unreadable image: nothing sent, old photo kept',!p.log.some(x=>x[1].action==='photo')&&await box(p).locator('img').count()===1&&(await statusText(p)).includes('기존 사진은 그대로'));await p.context().close();}

 // 3) 삭제: 확인창 → 취소하면 그대로, 확인하면 그 날짜만
 {const server=fresh();const p=await open(b,'iPhone 15 Pro',22,{server});await p.locator('#note-date input[name=day]').fill(DAY);await p.locator('#note-date button').click();await p.waitForTimeout(600);
  p.answer=false;await box(p).locator('[data-diary-photo="delete"]').click();await p.waitForTimeout(400);
  ok('delete: confirmation shown with the date and scope',p.dialogs.length===1&&p.dialogs[0].includes(DAY)&&p.dialogs[0].includes('일기 글과 다른 날짜 사진은 그대로'),p.dialogs[0]);
  ok('delete cancelled: no server call, photo kept',!p.log.some(x=>x[1].action==='delete')&&await box(p).locator('img').count()===1);
  p.answer=true;await box(p).locator('[data-diary-photo="delete"]').click();await p.waitForTimeout(1000);
  const del=p.log.find(x=>x[0]==='travel_diary_photo'&&x[1].action==='delete');
  ok('delete: server call for this trip and day only',del&&del[1].trip===TRIP&&del[1].day===DAY);
  ok('delete: photo gone, other day and diary lines kept',!server.photos[TRIP+'|'+DAY]&&!!server.photos[TRIP+'|'+DAY2]&&await box(p).locator('img').count()===0&&(await p.locator('#view-diary').innerText()).includes('바다가 좋았다'));
  ok('delete: message, add buttons back',(await statusText(p)).includes('삭제했어요')&&(await box(p).locator('[data-diary-photo]').allInnerTexts()).join('|')==='사진 촬영|사진 추가');
  await p.locator('#note-date input[name=day]').fill(DAY2);await p.locator('#note-date button').click();await p.waitForTimeout(600);
  ok('delete: next day photo still shown',await box(p).locator('img').count()===1);ok('no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}

 // 4) 권한·다른 참여자 화면
 {const server=fresh();const p=await open(b,'Pixel 7',14,{server,me:OTHER});await p.locator('#note-date input[name=day]').fill(DAY);await p.locator('#note-date button').click();await p.waitForTimeout(600);
  ok('other participant: no change/delete buttons on someone else\'s photo',await box(p).locator('[data-diary-photo]').count()===0&&(await box(p).innerText()).includes('사진을 올린 사람과 여행장만'));
  // 서버도 막는지(화면을 우회한 호출)
  const r=await p.evaluate(async([t,d])=>{const x=await window.travelAuth.rpc('travel_diary_photo',{input:{action:'delete',trip:t,day:d}});return x.error?.message;},[TRIP,DAY]);
  ok('other participant: server refuses delete',r==='access denied'&&!!server.photos[TRIP+'|'+DAY]);
  await p.locator('#note-date input[name=day]').fill('2026-12-22');await p.locator('#note-date button').click();await p.waitForTimeout(600);
  ok('other participant: can add on an empty day',(await box(p).locator('[data-diary-photo]').allInnerTexts()).join('|')==='사진 촬영|사진 추가');await p.context().close();}
 {const server=fresh();const p=await open(b,'iPad Mini',22,{server,me:OWNER});await p.locator('#note-date input[name=day]').fill(DAY);await p.locator('#note-date button').click();await p.waitForTimeout(600);
  ok('trip owner: can change and delete a participant\'s photo',(await box(p).locator('[data-diary-photo]').allInnerTexts()).join('|')==='사진 촬영|사진 변경|사진 삭제');await p.context().close();}
 {// 한 사람이 지우면 다른 참여자 화면도 자동 새로 고침(15초)으로 같아진다
  const server=fresh();const viewer=await open(b,'Pixel 7',14,{server,me:OTHER});await viewer.locator('#note-date input[name=day]').fill(DAY);await viewer.locator('#note-date button').click();await viewer.waitForTimeout(600);
  const actor=await open(b,'iPhone 15 Pro',14,{server,me:UP});await actor.locator('#note-date input[name=day]').fill(DAY);await actor.locator('#note-date button').click();await actor.waitForTimeout(600);
  await box(actor).locator('[data-diary-photo="delete"]').click();await actor.waitForTimeout(800);
  ok('shared: photo exists on viewer before refresh',await box(viewer).locator('img').count()===1);
  await viewer.evaluate(()=>document.activeElement?.blur());await viewer.clock.runFor(16000);await viewer.waitForTimeout(800);
  ok('shared: other participant sees deletion after auto refresh',await box(viewer).locator('img').count()===0);
  await viewer.context().close();await actor.context().close();}
 {// 서버 함수(diary-photo.sql) 적용 전: 삭제 버튼만 숨기고 변경은 기존 기능
  const server=fresh();const p=await open(b,'iPhone 15 Pro',14,{server,stateMissing:true});await p.locator('#note-date input[name=day]').fill(DAY);await p.locator('#note-date button').click();await p.waitForTimeout(600);
  ok('before SQL: no delete button (no fake button), change still available',(await box(p).locator('[data-diary-photo]').allInnerTexts()).join('|')==='사진 촬영|사진 변경');
  ok('before SQL: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 {const server=fresh();const p=await open(b,'Pixel 7',22,{server,me:OTHER,stateMissing:true});await p.locator('#note-date input[name=day]').fill(DAY);await p.locator('#note-date button').click();await p.waitForTimeout(600);
  await box(p).locator('[data-diary-photo-input="library"]').setInputFiles(path.join(R,'icon-192.png'));await p.waitForTimeout(1200);
  ok('before SQL: server rule still protects others\' photo',server.photos[TRIP+'|'+DAY].member===UP&&(await statusText(p)).includes('사진을 올린 사람과 여행장만'));await p.context().close();}

 // 5) 길동무(모임) 여행 상세도 같은 화면
 for(const [dev,hour] of [['iPhone SE',22],['Pixel 7',14]]){const server=fresh();const p=await open(b,dev,hour,{server,trip:ROOMTRIP});await p.locator('#note-date input[name=day]').fill(DAY);await p.locator('#note-date button').click();await p.waitForTimeout(600);
  ok(dev+' group trip: same photo buttons',(await box(p).locator('[data-diary-photo]').allInnerTexts()).join('|')==='사진 촬영|사진 변경|사진 삭제');
  const fits=await dateFit(p);ok(dev+' group trip: date inputs inside card',fits.every(f=>f.over<=0&&f.left<=0),JSON.stringify(fits));ok(dev+' group trip: no horizontal scroll',(await overflow(p))<=0);await p.context().close();}
 // 6) 길동무 화면(groups.html)의 일정 추가 대화상자 날짜·시간 입력 (화면 CSS 검사: groups.js와 같은 마크업을 띄움)
 {const src=fs.readFileSync(path.join(R,'groups.js'),'utf8');const m=src.match(/'<dialog id="place-schedule">[\s\S]*?<\/dialog>'/);
  for(const [dev,hour] of [['iPhone SE',14],['iPhone 15 Pro',22],['iPad Mini',14]]){const ctx=await b.newContext({...devices[dev],serviceWorkers:'block'});await ctx.route(B+'**',r=>{let u=new URL(r.request().url()).pathname.replace(new URL(B).pathname,'')||'index.html';const f=path.join(R,u);return fs.existsSync(f)&&fs.statSync(f).isFile()?r.fulfill({body:fs.readFileSync(f),contentType:types[path.extname(f).slice(1)]||'application/octet-stream'}):r.fulfill({status:404,body:''});});await ctx.route(/supabase\.co|fonts\./,r=>r.fulfill({status:404,body:'{}'}));
   const p=await ctx.newPage();await p.clock.setFixedTime(new Date(fixed(hour)));await p.goto(B+'groups.html',{waitUntil:'domcontentloaded'});await p.waitForTimeout(500);
   const html=Function('return '+m[0].replace(/'\s*\+\s*'/g,''))();
   await p.evaluate(h=>{document.querySelector('main').insertAdjacentHTML('beforeend',h);document.querySelector('#place-schedule').showModal();},html);
   const fits=await dateFit(p);ok(dev+' groups dialog: date/time inputs inside dialog',fits.length===2&&fits.every(f=>f.over<=0&&f.left<=0),JSON.stringify(fits));await ctx.close();}}
 await b.close();
 for(const [s,n,i] of results)console.log(s+': '+n+(s==='FAIL'&&i?' — '+i:''));
 const fail=results.filter(r=>r[0]==='FAIL').length;console.log((results.length-fail)+'/'+results.length+' passed');process.exit(fail?1:0);})();
