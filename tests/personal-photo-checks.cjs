const {chromium,devices}=require('playwright');const fs=require('fs'),path=require('path'),crypto=require('crypto');
// v0.6.83 세줄일기 사진 Storage 화면 검사 (실제 Chromium, 가짜 Supabase·가짜 Storage. 운영 서버에 접속하지 않는다)
// 가짜 서버 규칙은 db-drafts/diary-photo-storage.sql과 같게 흉내 낸다(실제 SQL 규칙 검사는 tests/sql/diary-photo-storage.test.cjs).
// 실행: node tests/personal-photo-checks.cjs   (SHOTS=폴더 를 주면 화면 사진 저장)
const R=path.resolve(__dirname,'..'),B='https://logincj74-bit.github.io/travel-app/';
const types={html:'text/html',js:'application/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml',jpg:'image/jpeg',png:'image/png',webmanifest:'application/manifest+json'};
const A='11111111-2222-3333-4444-555555555555',OTHER='99999999-2222-3333-4444-555555555555';
const CAM=fs.readFileSync(path.join(R,'diary-camera.jpg'));
const ICON=fs.readFileSync(path.join(R,'icon-192.png'));
const DAY='2026-12-01',OLD='2026-11-20',T1='2026-12-01T10:00:00.000Z',T0='2026-11-20T09:00:00.000Z';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const results=[];const ok=(n,c,i='')=>{results.push([c?'PASS':'FAIL',n,i]);};
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const uuidRe='[0-9a-f-]{36}';
// 일부러 1MiB를 넘는 JPEG 모양 파일(내용은 무작위, 화면 표시용 아님)
const BIG=Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe0]),crypto.randomBytes(1100000).map(x=>x===0xff?0x00:x),Buffer.from([0xff,0xd9])]);

function fresh(){return {objects:new Map(),diary:new Map(),retired:[],uploads:0,signs:0,puts:[],failUpload:false,failPut:0,corrupt:false,ready:true,off:false};}
// 서버 일기 한 건: { body, saved(ms), legacy }
const putServer=(server,date,body,saved)=>server.diary.set(date,{body,saved:Date.parse(saved),legacy:null});

async function open(b,dev,hour,{server,seed=[],url='#/my',me=A,offline=false}={}){
 const ctx=await b.newContext({...devices[dev],serviceWorkers:'block',timezoneId:'Asia/Seoul'});
 const log=[];
 await ctx.route(B+'**',r=>{let u=new URL(r.request().url()).pathname.replace(new URL(B).pathname,'')||'index.html';const f=path.join(R,u);if(fs.existsSync(f)&&fs.statSync(f).isFile())return r.fulfill({body:fs.readFileSync(f),contentType:types[path.extname(f).slice(1)]||'application/octet-stream'});return r.fulfill({status:404,body:''});});
 await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({status:200,contentType:'text/css',body:''}));
 const user={id:me,aud:'authenticated',role:'authenticated',email:'t@example.invalid',is_anonymous:false,app_metadata:{},user_metadata:{travel_terms_version:'2026-12'}};
 await ctx.route(/supabase\.co/,async r=>{const req=r.request(),u=new URL(req.url());
  const reply=(status,body)=>r.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)});
  if(u.pathname==='/auth/v1/user')return reply(200,user);
  // ---- 가짜 Storage (personal-photos: 본인 폴더만) ----
  if(u.pathname.startsWith('/storage/v1/object/sign/')&&req.method()==='POST'){const bucket=u.pathname.split('/')[5];const body=req.postDataJSON();server.signs+=body.paths.length;log.push(['sign',bucket,body.paths]);
   return reply(200,body.paths.map(p=>{const o=server.objects.get(bucket+'/'+p);return o&&p.startsWith(me+'/')?{path:p,signedURL:'/object/sign/'+bucket+'/'+p+'?token=t'+server.signs,error:null}:{path:p,signedURL:null,error:'Not found'};}));}
  if(u.pathname.startsWith('/storage/v1/object/sign/')&&req.method()==='GET'){const key=u.pathname.replace('/storage/v1/object/sign/','');const o=server.objects.get(key);log.push(['download',key]);
   if(!o)return r.fulfill({status:404,body:''});const bytes=server.corrupt?Buffer.concat([o.bytes,Buffer.from([0])]):o.bytes;
   return r.fulfill({status:200,contentType:'image/jpeg',headers:{'access-control-allow-origin':'*'},body:bytes});}
  if(u.pathname.startsWith('/storage/v1/object/')&&req.method()==='POST'){const rest=u.pathname.replace('/storage/v1/object/','');const bucket=rest.split('/')[0],p=rest.slice(bucket.length+1);server.uploads++;log.push(['upload',bucket,p,req.headers()['x-upsert']]);
   if(server.failUpload)return reply(500,{statusCode:'500',error:'Internal',message:'boom'});
   const m=new RegExp('^('+uuidRe+')/diary/(\\d{4}-\\d{2}-\\d{2})/'+uuidRe+'\\.jpg$').exec(p);
   if(bucket!=='personal-photos'||!m||m[1]!==me)return reply(400,{statusCode:'403',error:'Unauthorized',message:'new row violates row-level security policy'});
   if(server.objects.has(bucket+'/'+p))return reply(400,{statusCode:'409',error:'Duplicate',message:'The resource already exists'});
   const buf=req.postDataBuffer();const s=buf.indexOf(Buffer.from([0xff,0xd8]));const e=buf.lastIndexOf(Buffer.from([0xff,0xd9]));
   server.objects.set(bucket+'/'+p,{owner:me,bytes:s>=0&&e>s?buf.subarray(s,e+2):buf});return reply(200,{Key:bucket+'/'+p,Id:'x'});}
  if(!u.pathname.startsWith('/rest/v1/rpc/'))return reply(404,{});
  let input={};try{input=req.postDataJSON()||{}}catch{};const n=u.pathname.split('/').pop(),i=input.input||input;log.push([n,i]);
  if(n==='travel_personal_backup'){
   if(server.off)return reply(404,{code:'PGRST202',message:'Could not find the function'});
   if(i.expected_owner&&i.expected_owner!==me)return reply(403,{code:'42501',message:'access denied'});
   if(i.action==='status'){const out={trips:null,diary:[...server.diary.entries()].sort().map(([date,x])=>({date,saved_at:new Date(x.saved).toISOString(),...(server.ready?{photo:x.body.photo_path?'storage':x.body.photo_none||x.state==='purged'?'none':'base64',state:x.state||'active',generation:x.generation||0,rev:x.rev||1}:{})}))};if(server.ready){out.photo_storage=true;out.diary_lifecycle=true;}return reply(200,out);}
   if(i.action==='get_trips')return reply(200,{rev:0,doc:null});
   if(i.action==='put_trips')return reply(200,{rev:1});
   if(i.action==='get_diary')return reply(200,i.dates.filter(d=>server.diary.has(d)).map(d=>({date:d,entry:server.diary.get(d).body,state:server.diary.get(d).state||'active',generation:server.diary.get(d).generation||0,rev:server.diary.get(d).rev||1})));
   if(i.action==='diary_lifecycle'){
    const x=server.diary.get(i.date),state=x?.state||'active';
    if(!x||(x.rev||1)!==i.expected_rev||(['trash','remove-photo'].includes(i.operation)?state!=='active':state!=='trash'))return reply(200,{conflict:true});
    x.state=i.operation==='trash'?'trash':i.operation==='restore'?'active':i.operation==='purge'?'purged':state;
    x.generation=(x.generation||0)+1;x.rev=(x.rev||1)+1;
    if(i.operation==='purge'||i.operation==='remove-photo'){
     if(x.body.photo_path)server.retired.push(x.body.photo_path);
     if(i.operation==='purge'){x.body={date:i.date};x.legacy=null;}
     else{delete x.body.photo;delete x.body.photo_path;delete x.body.photo_sha256;delete x.body.photo_size;x.body.photo_none=true;}
    }
    return reply(200,{ok:true,state:x.state,generation:x.generation,rev:x.rev,saved_at:new Date(x.saved).toISOString()});}
   if(i.action==='put_diary'){const e=i.entry,saved=Date.parse(e.savedAt);server.puts.push(e);
    if(server.failPut>0){server.failPut--;return reply(500,{code:'XX000',message:'boom'});}
    if(e.photo_path){if(!server.ready)return reply(400,{code:'22023',message:'invalid input'});
     if('photo' in e||!/^[0-9a-f]{64}$/.test(e.photo_sha256||'')||!e.photo_path.startsWith(me+'/diary/'+i.date+'/'))return reply(400,{code:'22023',message:'invalid input'});
     const o=server.objects.get('personal-photos/'+e.photo_path);if(!o||o.owner!==me||o.bytes.length!==Number(e.photo_size))return reply(400,{code:'22023',message:'photo not uploaded'});}
    else if(e.photo_none!==true&&!/^data:image\/jpeg;base64,/.test(e.photo||''))return reply(400,{code:'22023',message:'invalid input'});
    const old=server.diary.get(i.date);
    if(old&&(old.state==='trash'||((old.generation||0)>0&&old.generation!==i.generation)||(old.state==='purged'&&!i.recreate)))return reply(200,{kept:true,lifecycle_conflict:true});
    if(old&&old.state!=='purged'&&old.saved>saved)return reply(200,{date:i.date,saved_at:new Date(old.saved).toISOString(),kept:true});
    if(old&&e.photo_path&&old.body.photo&&old.saved===saved&&sha(Buffer.from(old.body.photo.split(',')[1],'base64'))!==e.photo_sha256)return reply(400,{code:'22023',message:'photo mismatch'});
    const legacy=old?.legacy||(e.photo_path&&old?.body.photo?old.body:null);
    if(old?.body.photo_path&&old.body.photo_path!==e.photo_path)server.retired.push(old.body.photo_path);
    const generation=(old?.generation||0)+(old?.state==='purged'?1:0),rev=(old?.rev||0)+1;server.diary.set(i.date,{body:e,saved,legacy,state:'active',generation,rev});return reply(200,{date:i.date,saved_at:new Date(saved).toISOString(),generation,rev,photo:e.photo_path?'storage':e.photo_none?'none':'base64'});}}
  if(n==='travel_photo')return reply(200,{profile:null,group_cover:null});
  const misc={travel_operator:{operator:false},travel_member_directory:i.action==='inbox'?[]:{name:'김여행',nickname:'kim',searchable:false},travel_trip_direct_invite:[],travel_invite_contact_consent:{answered:true,sms_invitable:false,searchable:false},travel_shared_action:[],travel_trip_completion:{},travel_group_notifications:{enabled:false},travel_group_action:[]};
  return reply(misc[n]!==undefined?200:404,misc[n]??{code:'PGRST202',message:'not found'});});
 const at=new Date('2026-12-08T'+String(hour).padStart(2,'0')+':30:00+09:00').getTime();
 const s={access_token:b64({alg:'HS256'})+'.'+b64({sub:me,role:'authenticated',session_id:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',exp:Math.floor(at/1000)+86400})+'.c2ln',token_type:'bearer',expires_in:86400,expires_at:Math.floor(at/1000)+86400,refresh_token:'r',user};
 await ctx.addInitScript(([s,uid,seed])=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','1');localStorage.setItem('travel-domain-move-old-v1','seen');localStorage.setItem('travel-domain-move-new-v1','seen');localStorage.setItem('travel-account-v3',JSON.stringify(s));
  localStorage.setItem('travel-app-v1:'+uid,JSON.stringify({trips:[],currentId:null}));
  if(!seed.length)return;
  const r=indexedDB.open('travel-diary:'+uid,1);r.onupgradeneeded=()=>r.result.createObjectStore('entries',{keyPath:'date'});r.onsuccess=()=>{const tx=r.result.transaction('entries','readwrite');
   for(const e of seed){const bin=atob(e.photo),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);tx.objectStore('entries').put({...e,photo:new Blob([u8],{type:'image/jpeg'})});}
   tx.oncomplete=()=>r.result.close();};},[s,me,seed.map(e=>({...e,photo:e.photo.toString('base64')}))]);
 const p=await ctx.newPage();await p.clock.setFixedTime(new Date(at));p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));p.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))p.errs.push('console: '+m.text());});p.log=log;
 p.on('dialog',d=>void d.accept());
 if(offline)await ctx.setOffline(true);
 await p.goto(B+url,{waitUntil:offline?'domcontentloaded':'networkidle'}).catch(()=>{});await p.waitForTimeout(3000);return p;}
const local=(p,date,uid=A)=>p.evaluate(([uid,date])=>new Promise(res=>{const r=indexedDB.open('travel-diary:'+uid,1);r.onsuccess=()=>{const g=r.result.transaction('entries').objectStore('entries').get(date);g.onsuccess=async()=>{const e=g.result;if(!e)return res(null);if(!e.photo){r.result.close();return res({...e,photo:null});}const buf=new Uint8Array(await e.photo.arrayBuffer());const h=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),b=>b.toString(16).padStart(2,'0')).join('');r.result.close();res({...e,photo:null,photoHash:h,photoSize:buf.length});};};}),[uid,date]);
const photoLine=async p=>{await p.evaluate(()=>{location.hash='#/my'});await p.waitForTimeout(400);const n=p.locator('[data-sync-photos]');return (await n.isHidden())?'':(await n.innerText()).trim();};
const sync=async(p,ms=2500)=>{await p.evaluate(()=>{location.hash='#/my'});await p.waitForTimeout(300);await p.locator('[data-act=syncNow]').click();await p.waitForTimeout(ms);};
const overflow=p=>p.evaluate(()=>document.scrollingElement.scrollWidth-document.documentElement.clientWidth);
const entry=(date,photo,savedAt,extra={})=>({date,photo,lines:['한라산 눈꽃','두 번째 줄'],place:'제주',align:'center',font:'serif',savedAt,...extra});

(async()=>{const b=await chromium.launch();const shots=process.env.SHOTS;
 // 1) 이 기기에만 있던 일기 → 사진 파일로 저장 (기기·테마별)
 for(const [dev,hour] of [['iPhone SE',14],['iPhone 15 Pro',22],['Pixel 7',14],['iPad Mini',22],['Desktop Chrome',14],['Galaxy S9+',22]]){const tag=dev+' '+(hour===14?'light':'dark');
  const server=fresh();const p=await open(b,dev,hour,{server,seed:[entry(DAY,CAM,T1)]});
  const up=p.log.find(x=>x[0]==='upload');const put=server.diary.get(DAY);
  ok(tag+' uploaded to personal-photos/{me}/diary/{date}/{uuid}.jpg, no overwrite',up&&up[1]==='personal-photos'&&new RegExp('^'+A+'/diary/'+DAY+'/'+uuidRe+'\\.jpg$').test(up[2])&&up[3]==='false',JSON.stringify(up));
  ok(tag+' uploaded file re-downloaded before recording',p.log.findIndex(x=>x[0]==='download')>p.log.indexOf(up)&&p.log.findIndex(x=>x[0]==='download')<p.log.findIndex(x=>x[0]==='travel_personal_backup'&&x[1].action==='put_diary'));
  ok(tag+' server keeps path+hash+size, no base64',put&&put.body.photo_path===up[2]&&put.body.photo_sha256===sha(CAM)&&Number(put.body.photo_size)===CAM.length&&!('photo' in put.body)&&!server.puts.some(e=>e.photo));
  ok(tag+' file bytes identical to the photo',sha(server.objects.get('personal-photos/'+up[2]).bytes)===sha(CAM));
  ok(tag+' diary text/place/look/savedAt unchanged',put&&put.body.lines.join('|')==='한라산 눈꽃|두 번째 줄'&&put.body.place==='제주'&&put.body.align==='center'&&put.body.font==='serif'&&put.body.savedAt===T1);
  const l=await local(p,DAY);ok(tag+' device keeps the photo and remembers the path',l&&l.photoHash===sha(CAM)&&l.photoPath===up[2]&&l.savedAt===T1);
  const line=await photoLine(p);ok(tag+' 마이: saved message with counts',line.includes('소중한 사진이 안전하게 저장되었어요')&&line.includes('세줄일기 사진 1장 · 서버 저장 1'),line);
  if(shots)await p.locator('[data-act=syncNow]').screenshot({path:shots+'/photo-sync-'+dev.replace(/ /g,'_')+'-'+hour+'.png'});
  await p.evaluate(()=>{location.hash='#/diary'});await p.waitForTimeout(600);
  ok(tag+' diary note says stored on server',(await p.locator('[data-diary-storage]').innerText()).includes('서버에도 안전하게 저장돼요'));
  if(shots)await p.screenshot({path:shots+'/photo-diary-'+dev.replace(/ /g,'_')+'-'+hour+'.png'});
  ok(tag+' no overflow',(await overflow(p))<=0);ok(tag+' no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}

 // 2) 서버에 base64로만 있던 예전 일기 → 원본 바이트 그대로 파일로 옮김, 원본 보관
 {const server=fresh();const oldB64='data:image/jpeg;base64,'+CAM.toString('base64');
  putServer(server,OLD,entry(OLD,undefined,T0,{photo:oldB64,lines:['예전 일기'],place:'부산'}),T0);
  const p=await open(b,'iPhone 15 Pro',14,{server});await p.waitForTimeout(1500);
  const x=server.diary.get(OLD);
  ok('migrate: server row now a file path with the original hash',x.body.photo_path&&x.body.photo_sha256===sha(CAM)&&!('photo' in x.body),JSON.stringify(x.body).slice(0,200));
  ok('migrate: original base64 kept (legacy)',x.legacy&&x.legacy.photo===oldB64);
  ok('migrate: text, place, saved time unchanged',x.body.lines[0]==='예전 일기'&&x.body.place==='부산'&&x.saved===Date.parse(T0));
  const l=await local(p,OLD);ok('migrate: this device also got the diary with the same photo',l&&l.photoHash===sha(CAM)&&l.lines[0]==='예전 일기');
  const uploads=server.uploads;await sync(p);ok('migrate: running again adds no files or rows',server.uploads===uploads&&server.diary.size===1);
  await p.context().close();}
 // 3) 다른 기기(빈 기기)에서 같은 계정 → 같은 사진·글
 {const server=fresh();{const p=await open(b,'iPhone 15 Pro',14,{server,seed:[entry(DAY,CAM,T1)]});await p.context().close();}
  const signs=server.signs;
  const q=await open(b,'iPad Mini',22,{server,url:'#/diary'});
  const l=await local(q,DAY);ok('second device: diary restored with identical photo bytes',l&&l.photoHash===sha(CAM)&&l.lines[0]==='한라산 눈꽃'&&l.place==='제주'&&l.align==='center'&&l.font==='serif'&&l.savedAt===T1,JSON.stringify(l));
  ok('second device: no upload, only download',server.uploads===1&&server.signs>signs);
  await q.selectOption('select[name=archive]',DAY);await q.waitForTimeout(600);
  const w=await q.locator('#diary-view img.diary-photo').evaluate(i=>new Promise(res=>i.complete?res(i.naturalWidth):i.onload=()=>res(i.naturalWidth))).catch(()=>0);
  ok('second device: photo shows',w>0,String(w));ok('second device: no errors',!q.errs.length,q.errs.join('|'));
  // 글만 고치면 같은 사진 파일을 다시 쓴다(업로드 없음)
  await q.locator('[data-diary=edit]').click();await q.waitForTimeout(300);await q.locator('[name=writing]').fill('고친 글');await q.locator('.diary-form [type=submit]').click();await q.waitForTimeout(3500);
  const x=server.diary.get(DAY);ok('edit text only: no new upload, same file, newer text saved',server.uploads===1&&x.body.lines[0]==='고친 글'&&x.body.photo_path===l.photoPath&&server.retired.length===0,JSON.stringify({u:server.uploads,r:server.retired}));
  // 처음 기기는 고친 글을 받는다(오래된 사진·글로 덮어쓰지 않음)
  const p2=await open(b,'Pixel 7',14,{server,seed:[entry(DAY,CAM,T1)]});
  const l2=await local(p2,DAY);ok('older device takes the newer diary instead of overwriting it',l2.lines[0]==='고친 글'&&server.diary.get(DAY).body.lines[0]==='고친 글');
  await p2.context().close();await q.context().close();}

 // 4) 업로드 실패 → 기기 기록·서버 기존 기록 그대로, 안내 → 다시 시도하면 저장
 {const server=fresh();server.failUpload=true;const p=await open(b,'iPhone SE',14,{server,seed:[entry(DAY,CAM,T1)]});
  ok('upload fails: nothing recorded on server',!server.diary.has(DAY));
  const l=await local(p,DAY);ok('upload fails: device diary and photo kept',l&&l.photoHash===sha(CAM));
  const line=await photoLine(p);ok('upload fails: explained, original safe',line.includes('일부 사진을 저장하지 못했어요')&&line.includes('실패 1')&&line.includes('기존 사진은 이 기기에 안전하게 보존'),line);
  if(shots)await p.locator('[data-act=syncNow]').screenshot({path:shots+'/photo-sync-failed.png'});
  server.failUpload=false;await sync(p);
  ok('retry: saved',server.diary.get(DAY)?.body.photo_path&&(await photoLine(p)).includes('서버 저장 1'));ok('upload fails: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 업로드 성공 + 기록 실패 → 다시 시도할 때 같은 파일을 쓴다(파일이 늘지 않음)
 {const server=fresh();server.failPut=1;const p=await open(b,'Pixel 7',22,{server,seed:[entry(DAY,CAM,T1)]});
  ok('record fails after upload: one file, nothing recorded',server.uploads===1&&!server.diary.has(DAY));
  const l=await local(p,DAY);await sync(p);
  ok('record retry reuses the same uploaded file',server.uploads===1&&server.diary.get(DAY)?.body.photo_path===l.photoPath,JSON.stringify({u:server.uploads}));await p.context().close();}
 // 받은 파일이 원본과 다르면(해시 불일치) 기록하지 않는다
 {const server=fresh();server.corrupt=true;const p=await open(b,'iPhone 15 Pro',14,{server,seed:[entry(DAY,CAM,T1)]});
  ok('hash mismatch after upload: not recorded',!server.diary.has(DAY)&&(await photoLine(p)).includes('실패 1'));
  server.corrupt=false;await sync(p);ok('hash mismatch: later retry saves',server.diary.get(DAY)?.body.photo_sha256===sha(CAM));await p.context().close();}

 // 5) 오프라인 → 기록 그대로, 연결되면 이어서
 {const server=fresh();const p=await open(b,'iPhone 15 Pro',22,{server,seed:[entry(DAY,CAM,T1)],offline:true});
  ok('offline: nothing sent',server.uploads===0&&!server.diary.has(DAY));
  const st=(await p.locator('[data-sync-status]').innerText().catch(()=>'')).trim();ok('offline: status explains',st.includes('오프라인'),st);
  await p.context().setOffline(false);await p.evaluate(()=>window.dispatchEvent(new Event('online')));await p.waitForTimeout(4000);
  ok('back online: saved automatically',!!server.diary.get(DAY)?.body.photo_path);await p.context().close();}

 // 6) 1MiB를 넘는 사진 → 다시 압축하지 않고 예전 방식(base64)으로 백업, '기존 방식 백업'으로 표시
 {const server=fresh();const p=await open(b,'Pixel 7',14,{server,seed:[entry(DAY,BIG,T1)]});
  const x=server.diary.get(DAY);ok('over 1MiB: kept as base64 backup with identical bytes',x&&x.body.photo&&sha(Buffer.from(x.body.photo.split(',')[1],'base64'))===sha(BIG)&&server.uploads===0);
  const line=await photoLine(p);ok('over 1MiB: shown as backed up the old way',line.includes('기존 방식 백업 1')&&!line.includes('실패'),line);
  await sync(p);ok('over 1MiB: not retried as a file every run',server.uploads===0);await p.context().close();}

 // 7) 서버 준비 전(SQL 미적용): 예전 방식 그대로, 사진 줄 숨김
 {const server=fresh();server.ready=false;const p=await open(b,'iPhone SE',22,{server,seed:[entry(DAY,CAM,T1)]});
  const x=server.diary.get(DAY);ok('server not upgraded: base64 backup as before',x&&x.body.photo?.startsWith('data:image/jpeg;base64,')&&server.uploads===0);
  ok('server not upgraded: photo line hidden',(await photoLine(p))==='');ok('server not upgraded: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}

 // 8) 다른 계정: 남의 사진 경로는 받을 수 없음(서명 거부) → 기록이 섞이지 않음
 {const server=fresh();{const p=await open(b,'iPhone 15 Pro',14,{server,seed:[entry(DAY,CAM,T1)]});await p.context().close();}
  const other=fresh();other.objects=server.objects;other.diary=new Map([[DAY,{...server.diary.get(DAY)}]]);
  const q=await open(b,'Pixel 7',14,{server:other,me:OTHER});
  ok('another account cannot fetch my photo file',!(await local(q,DAY,OTHER).catch(()=>null))&&!q.log.some(x=>x[0]==='download'));await q.context().close();}

 // 9) Personal diary lifecycle across devices, no direct object deletion.
 {const server=fresh();const p=await open(b,'iPhone 15 Pro',14,{server,seed:[entry(DAY,CAM,T1)],url:'#/diary'});
  await p.selectOption('select[name=archive]',DAY);await p.waitForTimeout(300);
  await p.locator('[data-diary=trash]').click();await p.waitForTimeout(900);
  ok('trash: server and local state set, original photo kept',server.diary.get(DAY)?.state==='trash'&&(await local(p,DAY))?.diaryState==='trash'&&server.objects.size===1);
  const q=await open(b,'iPad Mini',22,{server,seed:[entry(DAY,CAM,T1)],url:'#/diary'});
  ok('trash sync: stale device does not resurrect',server.diary.get(DAY)?.state==='trash'&&(await local(q,DAY))?.diaryState==='trash');
  await q.locator('[data-diary=toggle-trash]').first().click();await q.locator('[data-diary=restore]').click();await q.waitForTimeout(900);
  ok('restore: same photo and text',server.diary.get(DAY)?.state==='active'&&(await local(q,DAY))?.photoHash===sha(CAM));
  await sync(p);await p.evaluate(()=>{location.hash='#/diary'});await p.waitForTimeout(400);
  await p.selectOption('select[name=archive]',DAY);await p.waitForTimeout(300);
  await p.locator('[data-diary=delete-saved-photo]').click();await p.waitForTimeout(900);
  ok('remove photo: no photo but diary remains',server.diary.get(DAY)?.body.photo_none===true&&server.diary.get(DAY)?.body.lines[0]==='한라산 눈꽃'&&!(await local(p,DAY))?.photoHash);
  await p.locator('[data-diary=trash]').click();await p.waitForTimeout(900);
  await p.locator('[data-diary=toggle-trash]').first().click();
  await p.locator('[data-diary=empty-trash]').click();await p.waitForTimeout(900);
  ok('empty trash: purged marker, no body or original legacy, no storage delete',server.diary.get(DAY)?.state==='purged'&&!server.diary.get(DAY)?.body.lines&&server.objects.size===1);
  await sync(q);ok('purge sync: other device loses app content, marker retained',(await local(q,DAY))?.diaryState==='purged');
  ok('lifecycle: no browser errors',!p.errs.length&&!q.errs.length,[...p.errs,...q.errs].join('|'));
  await p.context().close();await q.context().close();}
 await b.close();
 let f=0;for(const [s,n,i] of results){console.log(s+': '+n+(i&&s==='FAIL'?' — '+i:''));if(s==='FAIL')f++;}
 console.log(`\n${results.length-f}/${results.length} passed`);process.exit(f?1:0);})().catch(e=>{console.error(e);process.exit(1);});
