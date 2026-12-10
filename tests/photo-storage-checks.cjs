const {chromium,devices}=require('playwright');const fs=require('fs'),path=require('path');
// v0.6.82 사진 Storage 화면 검사 (실제 Chromium, 가짜 Supabase·가짜 Storage. 운영 서버에 접속하지 않는다)
// 가짜 서버 규칙은 db-drafts/photo-storage.sql과 같게 흉내 낸다(실제 정책 검사는 tests/sql/photo-storage.test.cjs).
// 실행: node tests/photo-storage-checks.cjs   (SHOTS=폴더 를 주면 화면 사진 저장)
const R=path.resolve(__dirname,'..'),B='https://logincj74-bit.github.io/travel-app/',SB='https://uuyqhqeautyfveprfjxb.supabase.co';
const types={html:'text/html',js:'application/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml',jpg:'image/jpeg',png:'image/png',webmanifest:'application/manifest+json'};
const OWNER='11111111-0000-4000-8000-000000000001',UP='11111111-0000-4000-8000-000000000002',OTHER='11111111-0000-4000-8000-000000000003';
const TRIP='22222222-0000-4000-8000-000000000001',DAY='2026-12-20',OLDDAY='2026-12-19';
const JPEG=fs.readFileSync(path.join(R,'diary-camera.jpg'));const B64='data:image/jpeg;base64,'+JPEG.toString('base64');
const results=[];const ok=(n,c,i='')=>{results.push([c?'PASS':'FAIL',n,i]);};
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const fixed=hour=>new Date('2026-12-20T'+String(hour).padStart(2,'0')+':30:00+09:00').getTime();
const userOf=id=>({id,aud:'authenticated',role:'authenticated',email:id.slice(-2)+'@example.com',is_anonymous:false,app_metadata:{},user_metadata:{travel_terms_version:'2026-12'}});
const uuidRe='[0-9a-f-]{36}';
function freshServer(){return {objects:new Map(),covers:{},photos:{[TRIP+'|'+OLDDAY]:{member:UP,photo:B64,path:null}},members:{profile:{},'group-cover':{}},signs:0,uploads:0,legacyWrites:0,failUpload:false,failSet:false,failSign:false,ready:true};}

async function open(b,dev,hour,{me=UP,server,url}={}){
 const at=fixed(hour);
 const ctx=await b.newContext({...devices[dev],serviceWorkers:'block',timezoneId:'Asia/Seoul',permissions:['clipboard-read','clipboard-write']});
 const log=[];
 await ctx.route(B+'**',r=>{let u=new URL(r.request().url()).pathname.replace(new URL(B).pathname,'')||'index.html';const f=path.join(R,u);if(fs.existsSync(f)&&fs.statSync(f).isFile())return r.fulfill({body:fs.readFileSync(f),contentType:types[path.extname(f).slice(1)]||'application/octet-stream'});return r.fulfill({status:404,body:''});});
 await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({status:200,contentType:'text/css',body:''}));
 await ctx.route(/supabase\.co/,async r=>{const req=r.request(),u=new URL(req.url());
  const reply=(status,body)=>r.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:body===null?'':JSON.stringify(body)});
  if(u.pathname==='/auth/v1/user')return reply(200,userOf(me));
  // ---- 가짜 Storage ----
  if(u.pathname.startsWith('/storage/v1/object/sign/')&&req.method()==='POST'){const bucket=u.pathname.split('/')[5];const body=req.postDataJSON();server.signs+=body.paths.length;log.push(['sign',bucket,body.paths]);
   if(server.failSign)return reply(500,{statusCode:'500',error:'x',message:'x'});
   return reply(200,body.paths.map(p=>{const o=server.objects.get(bucket+'/'+p);const can=o&&(bucket==='personal-photos'?p.startsWith(me+'/'):true);return can?{path:p,signedURL:'/object/sign/'+bucket+'/'+p+'?token=t'+server.signs,error:null}:{path:p,signedURL:null,error:'Not found'};}));}
  if(u.pathname.startsWith('/storage/v1/object/sign/')&&req.method()==='GET'){const key=u.pathname.replace('/storage/v1/object/sign/','');const o=server.objects.get(key);return o?r.fulfill({status:200,contentType:'image/jpeg',headers:{'access-control-allow-origin':'*'},body:o.bytes}):r.fulfill({status:404,body:''});}
  if(u.pathname.startsWith('/storage/v1/object/')&&req.method()==='POST'){const rest=u.pathname.replace('/storage/v1/object/','');const bucket=rest.split('/')[0],p=rest.slice(bucket.length+1);server.uploads++;log.push(['upload',bucket,p,req.headers()['x-upsert']]);
   if(server.failUpload)return reply(500,{statusCode:'500',error:'Internal',message:'boom'});
   const t=new RegExp('^trip/('+uuidRe+')/(cover|diary/(\\d{4}-\\d{2}-\\d{2}))/'+uuidRe+'\\.jpg$').exec(p),m=new RegExp('^('+uuidRe+')/(profile|group-cover)/'+uuidRe+'\\.jpg$').exec(p);
   let allowed=false;
   if(bucket==='trip-photos'&&t){if(t[2]==='cover')allowed=me===OWNER;else{const ex=server.photos[t[1]+'|'+t[3]];allowed=!ex||ex.member===me||me===OWNER;}}
   if(bucket==='personal-photos'&&m)allowed=m[1]===me;
   if(!allowed)return reply(400,{statusCode:'403',error:'Unauthorized',message:'new row violates row-level security policy'});
   const buf=req.postDataBuffer();const start=buf.indexOf(Buffer.from([0xff,0xd8]));const end=buf.lastIndexOf(Buffer.from([0xff,0xd9]));
   server.objects.set(bucket+'/'+p,{owner:me,bytes:start>=0&&end>start?buf.subarray(start,end+2):buf});return reply(200,{Key:bucket+'/'+p,Id:'x'});}
  if(!u.pathname.startsWith('/rest/v1/rpc/'))return reply(404,{});
  let input={};try{input=req.postDataJSON()||{}}catch{};const n=u.pathname.split('/').pop(),i=input.input||input;log.push([n,i]);
  const key=TRIP+'|'+(i.day||DAY),ph=server.photos[key];
  if(n==='travel_photo'){if(!server.ready)return reply(404,{code:'PGRST202',message:'not found'});
   if(i.action==='me-get')return reply(200,{profile:server.members.profile[me]?{path:server.members.profile[me]}:null,group_cover:server.members['group-cover'][me]?{path:server.members['group-cover'][me]}:null});
   if(i.action==='me-set'){if(server.failSet)return reply(500,{code:'XX000',message:'boom'});const o=server.objects.get('personal-photos/'+i.path);if(!o||o.owner!==me||!i.path.startsWith(me+'/'+i.kind+'/'))return reply(400,{code:'22023',message:'photo not uploaded'});server.members[i.kind][me]=i.path;return reply(200,{saved:true,path:i.path});}
   if(i.action==='me-delete'){delete server.members[i.kind][me];return reply(200,{saved:true,path:null});}
   if(i.action==='trip-get')return reply(200,{day:i.day||null,cover:server.covers.path?{path:server.covers.path}:null,diary:ph?.path?{path:ph.path}:null,can_cover:me===OWNER});
   if(i.action==='cover-set'){if(me!==OWNER)return reply(403,{code:'42501',message:'owner only'});if(server.failSet)return reply(500,{code:'XX000',message:'boom'});if(!server.objects.has('trip-photos/'+i.path))return reply(400,{code:'22023',message:'photo not uploaded'});server.covers={path:i.path,photo:null};return reply(200,{saved:true,path:i.path});}
   if(i.action==='cover-delete'){server.covers={};return reply(200,{deleted:true});}
   if(i.action==='diary-set'){if(server.failSet)return reply(500,{code:'XX000',message:'boom'});const o=server.objects.get('trip-photos/'+i.path);if(!o||o.owner!==me)return reply(400,{code:'22023',message:'photo not uploaded'});if(ph&&ph.member!==me&&me!==OWNER)return reply(403,{code:'42501',message:'photo already set'});server.photos[key]={member:me,photo:null,path:i.path};return reply(200,{saved:true,path:i.path});}}
  if(n==='travel_shared_action'){
   if(i.action==='get')return reply(200,{title:'부산 가족 여행',audience:'family',owner:me===OWNER,room:null,items:[],lines:[{name:'올린이',line:'바다',mine:true}],photo:ph?.photo||null,members:[],requests:[],invites:[]});
   if(i.action==='photo'){server.legacyWrites++;server.photos[key]={member:me,photo:i.photo,path:null};return reply(200,{});}
   if(i.action==='expenses')return reply(404,{code:'PGRST202',message:'x'});}
  if(n==='travel_trip_cover'){if(i.action==='get')return reply(200,{photo:server.covers.photo||null,owner:me===OWNER});if(i.action==='save'){server.legacyWrites++;server.covers={photo:i.photo};return reply(200,{photo:i.photo,owner:true});}}
  if(n==='travel_diary_photo'){const can=ph&&(ph.member===me||me===OWNER);if(i.action==='state')return reply(200,{day:i.day,exists:!!ph,can_change:!ph||!!can,can_delete:!!can});if(i.action==='delete'){delete server.photos[key];return reply(200,{deleted:true});}}
  if(n==='travel_trip_period')return reply(200,{start:OLDDAY,end:DAY});
  if(n==='travel_trip_completion')return reply(200,{owner:me===OWNER,completed_at:null,planned_end:DAY});
  if(n==='travel_operator')return reply(200,{operator:false,stats:false,setup:false});
  if(n==='travel_member_directory')return reply(200,i.action==='inbox'?[]:{name:'김여행',nickname:'kim',searchable:false});
  if(n==='travel_invite_contact_consent')return reply(200,{answered:true,sms_invitable:false,searchable:false});
  if(n==='travel_trip_direct_invite')return reply(200,[]);
  if(n==='travel_group_notifications')return reply(200,{enabled:false});
  if(n==='travel_group_action')return reply(200,[]);
  return reply(404,{code:'PGRST202',message:'not found'});});
 await ctx.addInitScript(([s,seed])=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','1');localStorage.setItem('travel-domain-move-old-v1','seen');localStorage.setItem('travel-account-v3',JSON.stringify(s));for(const [k,v] of Object.entries(seed||{}))localStorage.setItem(k,v);},
  [{access_token:b64({alg:'HS256'})+'.'+b64({sub:me,role:'authenticated',session_id:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',exp:Math.floor(at/1000)+86400})+'.c2ln',token_type:'bearer',expires_in:86400,expires_at:Math.floor(at/1000)+86400,refresh_token:'r',user:userOf(me)},server.seed]);
 const p=await ctx.newPage();await p.clock.setFixedTime(new Date(at));p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));p.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))p.errs.push('console: '+m.text());});p.log=log;
 p.on('dialog',d=>void d.accept());
 await p.goto(B+(url||'shared.html?trip='+TRIP+'&view=diary'),{waitUntil:'networkidle'});await p.waitForTimeout(900);return p;}
const pickDay=async(p,d)=>{await p.locator('#note-date input[name=day]').fill(d);await p.locator('#note-date button').click();await p.waitForTimeout(800);};
const overflow=p=>p.evaluate(()=>document.scrollingElement.scrollWidth-document.documentElement.clientWidth);
const box=p=>p.locator('[data-diary-photo-box]');
const imgLoaded=loc=>loc.evaluate(i=>i.complete&&i.naturalWidth>0);

(async()=>{const b=await chromium.launch();const shots=process.env.SHOTS;
 // 1) 공동 일기 사진: Storage로 올리기 → 경로 기록 → 서명 주소로 표시 (기기·테마별)
 for(const [dev,hour] of [['iPhone SE',14],['iPhone 15 Pro',22],['Pixel 7',14],['iPad Mini',22],['Desktop Chrome',14]]){const tag=dev+' '+(hour===14?'light':'dark');
  const server=freshServer();const p=await open(b,dev,hour,{server});await pickDay(p,DAY);
  await box(p).locator('[data-diary-photo-input="library"]').setInputFiles(path.join(R,'icon-192.png'));await p.waitForTimeout(1500);
  const up=p.log.find(x=>x[0]==='upload');const set=p.log.find(x=>x[0]==='travel_photo'&&x[1].action==='diary-set');
  ok(tag+' diary: uploaded to trip-photos/trip/{trip}/diary/{day}/{uuid}.jpg (no overwrite)',up&&up[1]==='trip-photos'&&new RegExp('^trip/'+TRIP+'/diary/'+DAY+'/'+uuidRe+'\\.jpg$').test(up[2])&&up[3]==='false',JSON.stringify(up));
  ok(tag+' diary: path recorded after upload',set&&set[1].path===up[2]&&set[1].day===DAY&&p.log.indexOf(set)>p.log.indexOf(up));
  ok(tag+' diary: no base64 sent to the database',server.legacyWrites===0&&!p.log.some(x=>x[0]==='travel_shared_action'&&x[1].action==='photo'));
  const img=box(p).locator('img.shared-photo');
  ok(tag+' diary: shown from signed URL',(await img.getAttribute('src'))?.startsWith(SB+'/storage/v1/object/sign/trip-photos/trip/'+TRIP+'/diary/')&&await imgLoaded(img));
  ok(tag+' diary: change/delete buttons',(await box(p).locator('[data-diary-photo]').allInnerTexts()).join('|')==='사진 촬영|사진 변경|사진 삭제');
  // 예전 날짜(base64)는 그대로 보인다
  await pickDay(p,OLDDAY);ok(tag+' legacy base64 day still shown',(await box(p).locator('img.shared-photo').getAttribute('src'))===B64);
  if(shots)await p.locator('#view-diary').screenshot({path:shots+'/storage-diary-'+dev.replace(/ /g,'_')+'-'+hour+'.png'});
  ok(tag+' no overflow',(await overflow(p))<=0);ok(tag+' no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}

 // 2) 서명 주소는 경로가 같으면 다시 받지 않는다(15초 자동 새로 고침)
 {const server=freshServer();const p=await open(b,'Pixel 7',14,{server});await pickDay(p,DAY);
  await box(p).locator('[data-diary-photo-input="camera"]').setInputFiles(path.join(R,'diary-camera.jpg'));await p.waitForTimeout(1500);
  const signs=server.signs,src=await box(p).locator('img').getAttribute('src');
  await p.evaluate(()=>document.activeElement?.blur());await p.clock.runFor(31000);await p.waitForTimeout(800);
  ok('refresh: no re-signing for the same path, image unchanged',server.signs===signs&&(await box(p).locator('img').getAttribute('src'))===src,server.signs+' vs '+signs);
  await p.context().close();}

 // 3) 실패해도 기존 사진 유지
 for(const [name,flag] of [['upload fails','failUpload'],['path record fails after upload','failSet']]){const server=freshServer();server.photos[TRIP+'|'+DAY]={member:UP,photo:B64,path:null};
  const p=await open(b,'iPhone 15 Pro',14,{server});await pickDay(p,DAY);server[flag]=true;
  await box(p).locator('[data-diary-photo-input="library"]').setInputFiles(path.join(R,'icon-192.png'));await p.waitForTimeout(1500);
  ok(name+': old photo kept on screen and server',(await box(p).locator('img.shared-photo').getAttribute('src'))===B64&&server.photos[TRIP+'|'+DAY].photo===B64&&!server.photos[TRIP+'|'+DAY].path);
  ok(name+': message says old photo kept',(await box(p).locator('.diary-photo-status').innerText()).includes('기존 사진은 그대로'));
  ok(name+': buttons usable again',!(await box(p).locator('[data-diary-photo="library"]').isDisabled()));await p.context().close();}
 {const server=freshServer();const p=await open(b,'Pixel 7',22,{server});await pickDay(p,DAY);
  await box(p).locator('[data-diary-photo-input="library"]').setInputFiles(path.join(R,'icon-192.png'));await p.waitForTimeout(1500);
  server.failSign=true;
  // 다른 참여자 화면: 서명 실패 → 사진 자리 안내, 버튼은 '추가'로 바뀌지 않음
  const q=await open(b,'iPhone SE',14,{server,me:OTHER});await pickDay(q,DAY);
  ok('signed URL fails: explained, not treated as empty',(await box(q).innerText()).includes('사진을 불러오지 못했어요')&&!(await box(q).innerText()).includes('사진 추가'));
  ok('other participant cannot change someone else\'s photo',await box(q).locator('[data-diary-photo]').count()===0||!(await box(q).locator('[data-diary-photo]').allInnerTexts()).join('|').includes('사진 변경'));
  await q.context().close();await p.context().close();}

 // 4) 대표 사진: 여행장 → Storage, 참여자는 버튼 없음
 {const server=freshServer();const p=await open(b,'iPhone 15 Pro',22,{server,me:OWNER});
  await p.locator('[data-cover-input="library"]').setInputFiles(path.join(R,'icon-192.png'));await p.waitForTimeout(1500);
  const up=p.log.find(x=>x[0]==='upload');
  ok('cover: uploaded to trip/{trip}/cover/{uuid}.jpg and recorded',up&&new RegExp('^trip/'+TRIP+'/cover/'+uuidRe+'\\.jpg$').test(up[2])&&server.covers.path===up[2]&&server.legacyWrites===0);
  const img=p.locator('.trip-cover-hero img.trip-cover-image');ok('cover: shown from signed URL',(await img.getAttribute('src'))?.includes('/object/sign/trip-photos/trip/'+TRIP+'/cover/')&&await imgLoaded(img));
  ok('cover: message',(await p.locator('.trip-cover-status').first().innerText()).includes('저장했어요'));
  if(shots)await p.locator('.trip-cover-hero').screenshot({path:shots+'/storage-cover-dark.png'});
  await p.locator('[data-cover="delete"]').click();await p.waitForTimeout(1200);
  ok('cover: delete via travel_photo',!server.covers.path&&await p.locator('.trip-cover-hero img').count()===0&&p.log.some(x=>x[0]==='travel_photo'&&x[1].action==='cover-delete'));
  ok('cover: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 {const server=freshServer();const p=await open(b,'Pixel 7',14,{server,me:UP});ok('cover: participant has no controls',await p.locator('[data-cover]').count()===0);await p.context().close();}

 // 5) PDF: Storage 사진도 그림 데이터로 들어감
 {const server=freshServer();const p=await open(b,'Desktop Chrome',14,{server});await pickDay(p,DAY);
  await box(p).locator('[data-diary-photo-input="camera"]').setInputFiles(path.join(R,'diary-camera.jpg'));await p.waitForTimeout(1500);
  await p.locator('#trip-report').evaluate(b=>b.click());await p.waitForTimeout(500);
  await p.locator('#report-start').fill(OLDDAY);await p.locator('#report-end').fill(DAY);await p.locator('dialog [data-load]').click();await p.waitForTimeout(2500);
  const srcs=await p.locator('img[alt="선택할 여행 사진"]').evaluateAll(n=>n.map(x=>x.getAttribute('src').slice(0,23)));
  ok('PDF: storage photo and legacy photo both included as image data',srcs.length===2&&srcs.every(s=>s==='data:image/jpeg;base64,'),JSON.stringify(srcs));
  ok('PDF: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}

 // 6) 서버 준비 전: 기존 방식 그대로(Storage 호출 없음)
 {const server=freshServer();server.ready=false;const p=await open(b,'iPhone 15 Pro',14,{server});await pickDay(p,DAY);
  await box(p).locator('[data-diary-photo-input="library"]').setInputFiles(path.join(R,'icon-192.png'));await p.waitForTimeout(1500);
  ok('before SQL: legacy base64 save, no storage calls',server.legacyWrites===1&&server.uploads===0&&(await box(p).locator('img').getAttribute('src'))?.startsWith('data:image/jpeg;base64,'));
  ok('before SQL: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}

 // 7) 프로필 사진(마이): Storage, 다른 기기에서도 같음, 기기에 원본 안 남김
 for(const [dev,hour] of [['iPhone 15 Pro',14],['Pixel 7',22]]){const server=freshServer();
  const p=await open(b,dev,hour,{server,url:'#/my'});await p.waitForTimeout(1200);
  await p.locator('[data-act="editProfile"]').first().click();await p.waitForTimeout(800);
  await p.locator('.sheet input[name="library"]').setInputFiles(path.join(R,'diary-camera.jpg'));await p.waitForTimeout(800);
  await p.locator('.sheet button:not([type])').click();await p.waitForTimeout(1800);
  const up=p.log.find(x=>x[0]==='upload');
  ok(dev+' profile: uploaded to personal-photos/{me}/profile/{uuid}.jpg and recorded',up&&up[1]==='personal-photos'&&new RegExp('^'+UP+'/profile/'+uuidRe+'\\.jpg$').test(up[2])&&server.members.profile[UP]===up[2],JSON.stringify(up));
  const local=await p.evaluate(k=>localStorage.getItem(k),'travel-app-v1:'+UP);ok(dev+' profile: no base64 kept in device store',!String(local).includes('data:image'));
  const av=p.locator('.journey-profile .profile-avatar-image img');ok(dev+' profile: shown from signed URL',(await av.getAttribute('src'))?.includes('/object/sign/personal-photos/'+UP+'/profile/'));
  if(shots)await p.screenshot({path:shots+'/storage-profile-'+dev.replace(/ /g,'_')+'-'+hour+'.png'});
  await p.context().close();
  // 다른 기기(새 브라우저)에서도 같은 사진
  const q=await open(b,'iPad Mini',14,{server,url:'#/my'});await q.waitForTimeout(1500);
  ok(dev+' profile: same photo on another device',(await q.locator('.journey-profile .profile-avatar-image img').getAttribute('src'))?.includes(server.members.profile[UP]));
  ok(dev+' profile: no errors',!p.errs.length&&!q.errs.length,p.errs.concat(q.errs).join('|'));await q.context().close();}
 {const server=freshServer();server.failSet=true;const p=await open(b,'iPhone SE',14,{server,url:'#/my'});await p.waitForTimeout(1200);
  await p.locator('[data-act="editProfile"]').first().click();await p.waitForTimeout(800);
  await p.locator('.sheet input[name="library"]').setInputFiles(path.join(R,'diary-camera.jpg'));await p.waitForTimeout(800);
  await p.locator('.sheet button:not([type])').click();await p.waitForTimeout(1500);
  ok('profile: record fails → sheet stays, old photo kept',await p.locator('.sheet').count()===1&&!server.members.profile[UP]);await p.context().close();}

 // 8) 길동무 화면 대표 사진: Storage, 기기 사본 정리
 {const server=freshServer();server.seed={['travel-my-groups-cover:'+UP]:B64};const p=await open(b,'iPhone 15 Pro',22,{server,url:'groups.html'});await p.waitForTimeout(800);
  const hero=p.locator('#my-groups-cover');
  ok('group cover: device copy shown until a server photo exists',(await hero.locator('img').getAttribute('src'))===B64);
  await hero.locator('[data-group-cover-input="library"]').setInputFiles(path.join(R,'diary-camera.jpg'));await p.waitForTimeout(1800);
  const up=p.log.find(x=>x[0]==='upload');
  ok('group cover: uploaded to personal-photos/{me}/group-cover/{uuid}.jpg and recorded',up&&new RegExp('^'+UP+'/group-cover/'+uuidRe+'\\.jpg$').test(up[2])&&server.members['group-cover'][UP]===up[2]);
  ok('group cover: shown from signed URL, device copy removed',(await hero.locator('img').getAttribute('src'))?.includes('/object/sign/personal-photos/')&&!(await p.evaluate(k=>localStorage.getItem(k),'travel-my-groups-cover:'+UP)));
  if(shots)await hero.screenshot({path:shots+'/storage-group-cover-dark.png'});
  await p.context().close();
  const q=await open(b,'Pixel 7',14,{server,url:'groups.html'});await q.waitForTimeout(1500);
  ok('group cover: same photo on another device',(await q.locator('#my-groups-cover img').getAttribute('src'))?.includes(server.members['group-cover'][UP]));
  await q.locator('#my-groups-cover [data-group-cover="delete"]').click();await q.waitForTimeout(1200);
  ok('group cover: delete',!server.members['group-cover'][UP]&&await q.locator('#my-groups-cover img').count()===0);
  ok('group cover: no errors',!p.errs.length&&!q.errs.length,p.errs.concat(q.errs).join('|'));await q.context().close();}
 await b.close();
 for(const [s,n,i] of results)console.log(s+': '+n+(s==='FAIL'&&i?' — '+String(i).slice(0,300):''));
 const fail=results.filter(r=>r[0]==='FAIL').length;console.log((results.length-fail)+'/'+results.length+' passed');process.exit(fail?1:0);})();
