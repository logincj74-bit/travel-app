const {chromium,devices}=require('playwright');const fs=require('fs'),path=require('path');
// v0.6.77 비밀번호 변경·찾기·운영자 복구 코드 화면 검사 (실제 Chromium, 가짜 Supabase. 운영 서버에 접속하지 않는다)
// 실행: node tests/password-checks.cjs
const R=path.resolve(__dirname,'..'),B='https://logincj74-bit.github.io/travel-app/';
const types={html:'text/html',js:'application/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml',jpg:'image/jpeg',png:'image/png',webmanifest:'application/manifest+json'};
const UID='11111111-2222-3333-4444-555555555555',OP='99999999-2222-3333-4444-555555555555';
const results=[];const ok=(n,c,i='')=>{results.push([c?'PASS':'FAIL',n,i]);};
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
// 시각은 페이지의 고정 시계(at) 기준으로 만든다(밤 시간 검사에서 토큰이 만료돼 보이지 않게).
const jwt=(sub,amr,at)=>b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub,role:'authenticated',aud:'authenticated',session_id:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',amr:[{method:amr,timestamp:Math.floor(at/1000)-30}],exp:Math.floor(at/1000)+86400*30})+'.c2ln';
const userOf=(id,email)=>({id,aud:'authenticated',role:'authenticated',email,is_anonymous:false,app_metadata:{},user_metadata:{travel_terms_version:'2026-12'}});
const fixed=hour=>new Date('2026-12-09T'+String(hour).padStart(2,'0')+':30:00+09:00').getTime();
const sessionOf=(id,email,amr='password',at=Date.now())=>({access_token:jwt(id,amr,at),token_type:'bearer',expires_in:86400*30,expires_at:Math.floor(at/1000)+86400*30,refresh_token:'r-'+amr,user:userOf(id,email)});

const REQ='5a1c0e2b-7d3f-4b1a-9c8e-2f6d4b3a1e90';
const sampleRequests=at=>[{id:REQ,account:UID,name:'김여행',nickname:'kimtrip',email:null,phone:'010-1234-5678',joined:'2026-11-30',via:'phone',memo:'저녁 7시 이후 통화 가능해요',created_at:new Date(at-20*60000).toISOString(),last_requested_at:new Date(at-5*60000).toISOString(),request_count:2,status:'new',own:false},
 {id:'6b2d1f3c-8e4a-4c2b-ad9f-3a7e5c4b2f01',account:OP,name:'박완료',nickname:'park',email:'park@example.com',phone:null,joined:'2026-10-01',via:'email',memo:null,created_at:new Date(at-3*3600000).toISOString(),last_requested_at:new Date(at-3*3600000).toISOString(),request_count:1,status:'done',completed_at:new Date(at-2*3600000).toISOString(),own:false}];
async function open(b,dev,hour,{url='account.html',who=null,operator=false,verifier=null,fn=null,requests=[],seed=null}={}){
 const at=fixed(hour);const session=who==='member'?sessionOf(UID,'kim@example.com','password',at):who==='operator'?sessionOf(OP,'op@example.com','password',at):null;
 const ctx=await b.newContext({...devices[dev],serviceWorkers:'block',timezoneId:'Asia/Seoul',permissions:['clipboard-read','clipboard-write']});
 const log=[];const state={codes:[],fn:fn||{},requests:requests.map(r=>({...r}))};
 await ctx.route(B+'**',r=>{let u=new URL(r.request().url()).pathname.replace(new URL(B).pathname,'')||'index.html';const f=path.join(R,u);if(fs.existsSync(f)&&fs.statSync(f).isFile())return r.fulfill({body:fs.readFileSync(f),contentType:types[path.extname(f).slice(1)]||'application/octet-stream'});return r.fulfill({status:404,body:''});});
 await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({status:200,contentType:'text/css',body:''}));
 await ctx.route(/supabase\.co/,async r=>{const req=r.request(),u=new URL(req.url());let input={};try{input=req.postDataJSON()||{}}catch{};log.push([req.method(),u.pathname+u.search,input]);
  const reply=(status,body)=>r.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*','x-supabase-api-version':'2024-01-01'},body:body===null?'':JSON.stringify(body)});
  const me=operator?userOf(OP,'op@example.com'):userOf(UID,'kim@example.com');
  if(u.pathname==='/auth/v1/user'&&req.method()==='GET')return reply(200,state.user||me);
  if(u.pathname==='/auth/v1/user'&&req.method()==='PUT'){if(input.password==='samepass1')return reply(422,{code:'same_password',error_code:'same_password',msg:'same'});return reply(200,state.user||me);}
  if(u.pathname==='/auth/v1/recover')return reply(200,{});
  if(u.pathname==='/auth/v1/verify'){state.user=userOf(UID,'kim@example.com');return reply(200,sessionOf(UID,'kim@example.com','otp',at));}
  if(u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='pkce'){state.user=userOf(UID,'kim@example.com');return reply(200,sessionOf(UID,'kim@example.com','recovery',at));}
  if(u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='password'){return input.password==='right-pass'?reply(200,sessionOf(UID,'kim@example.com','password',at)):reply(400,{code:'invalid_credentials',error_code:'invalid_credentials',msg:'Invalid login credentials'});}
  if(u.pathname==='/auth/v1/logout')return reply(204,null);
  if(u.pathname==='/functions/v1/travel-password'){const f=state.fn[input.action];if(f)return reply(f[0],f[1]);
   if(input.action==='change')return input.current==='old-pass-1'?reply(200,{ok:true}):reply(400,{error:'invalid_current'});
   if(input.action==='redeem')return input.code==='ABCDE-FGHJK'?reply(200,{ok:true}):reply(400,{error:'invalid_code'});
   if(input.action==='request')return reply(200,{ok:true});
   if(input.action==='alert-test')return reply(200,{ok:true,sent:0,failed:0,devices:0,reason:'vapid_missing'});}
  if(u.pathname.startsWith('/rest/v1/rpc/')){const n=u.pathname.split('/').pop();const i=input.input||input;
   if(n==='travel_operator')return reply(200,i.action==='stats'?{members:3,shared_trips:1}:{operator,stats:operator,setup:false});
   if(n==='travel_member_directory')return reply(200,{name:'김여행',nickname:'kimtrip',searchable:true});
   if(n==='travel_invite_contact_consent')return reply(200,{answered:true,sms_invitable:false,searchable:true});
   if(n==='travel_password_recovery'){if(!operator)return reply(403,{code:'42501',message:'access denied'});
    if(i.action==='search')return reply(200,i.query==='김여행'?[{id:UID,name:'김여행',nickname:'kimtrip',email:'kim@example.com',phone:'010-1234-5678',joined:'2026-11-30',open_until:null}]:[]);
    if(i.action==='issue'){if(i.confirmed!=='true'||!i.verified_by)return reply(400,{code:'22023',message:'identity check required'});const c={id:'c'+(state.codes.length+1),code:'K7MQ4-XTP9R',expires_at:new Date(at+15*60000).toISOString(),request:i.request||null};const rq=state.requests.find(x=>x.id===i.request);if(rq){rq.status='issued';rq.code_state='open';rq.code_expires_at=c.expires_at;rq.issued_at=new Date(at).toISOString();rq.issued_by='운영자';}state.codes.forEach(x=>x.status==='open'&&(x.status='reissued'));state.codes.push({...c,status:'open',input:i});return reply(200,c);}
    if(i.action==='revoke'){const c=state.codes.find(x=>x.id===i.id&&x.status==='open');if(c)c.status='cancelled';return reply(200,{revoked:!!c});}
    if(i.action==='pending')return reply(200,{count:state.requests.filter(r=>['new','issued'].includes(r.status)).length});
    if(i.action==='requests')return reply(200,state.requests);
    if(i.action==='alert-state')return reply(200,{key:'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',enabled:false,devices:0});
    if(i.action==='contacted'){const r=state.requests.find(x=>x.id===i.id);if(r){r.contacted_via=i.via;r.contacted_at=new Date(at).toISOString();}return reply(200,{saved:!!r});}
    if(i.action==='close'){const r=state.requests.find(x=>x.id===i.id);if(r){r.status='closed';r.closed_at=new Date(at).toISOString();r.closed_reason=i.reason;}return reply(200,{closed:!!r});}
    if(i.action==='history')return reply(200,state.codes.map(c=>({id:c.id,account:UID,member:'김여행',issued_by:'운영자',verified_by:c.input.verified_by,note:c.input.note||null,created_at:new Date().toISOString(),expires_at:c.expires_at,used_at:null,revoked_at:null,attempts:0,status:c.status})).reverse());}
   return reply(200,null);}
  return reply(404,{});});
 await ctx.addInitScript(([s,verifier,seed])=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','1');localStorage.setItem('travel-domain-move-old-v1','seen');if(seed)for(const [k,v] of Object.entries(seed))localStorage.setItem(k,v);if(s)localStorage.setItem('travel-account-v3',JSON.stringify(s));if(verifier)localStorage.setItem('travel-account-v3-code-verifier',JSON.stringify(verifier));},[session,verifier,seed]);
 const p=await ctx.newPage();await p.clock.setFixedTime(new Date(at));p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));p.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))p.errs.push('console: '+m.text());});p.log=log;p.state=state;
 await p.goto(B+url,{waitUntil:'networkidle'});await p.waitForTimeout(1200);return p;}
const overflow=p=>p.evaluate(()=>document.scrollingElement.scrollWidth-document.documentElement.clientWidth);
const msg=p=>p.locator('#message').innerText();
const fnCalls=p=>p.log.filter(x=>x[1].startsWith('/functions/v1/travel-password')).map(x=>x[2]);

(async()=>{const b=await chromium.launch();
 // 1) 비밀번호 변경 (로그인 회원)
 for(const [dev,hour] of [['iPhone 15 Pro',14],['Pixel 7',22],['iPad Mini',14],['Desktop Chrome',22]]){const tag=dev+' '+(hour===14?'light':'dark');
  const p=await open(b,dev,hour,{who:'member'});
  const box=p.locator('details.account-password-change');ok(tag+' change: menu in 내 계정',await box.count()===1&&(await box.locator('summary').innerText()).includes('비밀번호 변경'));
  await box.locator('summary').click();
  const f=box.locator('form[data-action="password-change"]');
  await f.locator('#change-new').fill('abc');ok(tag+' change: under 8 shown live',(await f.locator('[data-match-note]').innerText()).includes('8자 이상')&&await f.locator('[data-match-note]').getAttribute('data-state')==='bad');
  await f.locator('#change-new').fill('new-pass-22');await f.locator('#change-confirm').fill('new-pass-2');ok(tag+' change: mismatch shown live',(await f.locator('[data-match-note]').innerText()).includes('서로 달라요'));
  await f.locator('#change-confirm').fill('new-pass-22');ok(tag+' change: match shown live',(await f.locator('[data-match-note]').innerText()).includes('일치해요')&&await f.locator('[data-match-note]').getAttribute('data-state')==='ok');
  await f.locator('[aria-controls="change-new"]').click();ok(tag+' change: show password',await f.locator('#change-new').getAttribute('type')==='text'&&await f.locator('[aria-controls="change-new"]').getAttribute('aria-pressed')==='true');
  await f.locator('[aria-controls="change-new"]').click();ok(tag+' change: hide password',await f.locator('#change-new').getAttribute('type')==='password');
  await f.locator('#change-current').fill('wrong-pass');await f.locator('button[type=submit]').click();await p.waitForTimeout(500);
  ok(tag+' change: wrong current refused',(await msg(p)).includes('현재 비밀번호가 맞지 않아요')&&await p.locator('#message').getAttribute('data-error')!==null,await msg(p));
  await f.locator('#change-confirm').fill('different-1');await f.locator('#change-current').fill('old-pass-1');const before=fnCalls(p).length;await f.locator('button[type=submit]').click();await p.waitForTimeout(300);
  ok(tag+' change: mismatch blocked before server',fnCalls(p).length===before&&(await msg(p)).includes('서로 달라요'));
  await f.locator('#change-confirm').fill('new-pass-22');await f.locator('button[type=submit]').click();await p.waitForTimeout(600);
  const last=fnCalls(p).pop();ok(tag+' change: server call',last?.action==='change'&&last.current==='old-pass-1'&&last.password==='new-pass-22');
  ok(tag+' change: success message',(await msg(p)).includes('비밀번호를 바꿨어요'),await msg(p));
  ok(tag+' change: still logged in',(await p.locator('#panel').innerText()).includes('kim@example.com')&&!(await p.locator('details.account-password-change').getAttribute('open')));
  ok(tag+' change: no overflow',(await overflow(p))<=0);ok(tag+' change: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 {const p=await open(b,'iPhone 15 Pro',14,{who:'member',fn:{change:[429,{error:'rate_limited'}]}});await p.locator('details.account-password-change summary').click();const f=p.locator('form[data-action="password-change"]');
  await f.locator('#change-current').fill('x-pass-11');await f.locator('#change-new').fill('new-pass-22');await f.locator('#change-confirm').fill('new-pass-22');await f.locator('button[type=submit]').click();await p.waitForTimeout(500);
  ok('change: rate limit message',(await msg(p)).includes('15분 뒤'));await p.context().close();}
 {const p=await open(b,'iPhone 15 Pro',14,{who:'member',fn:{change:[404,{code:'NOT_FOUND'}]}});await p.locator('details.account-password-change summary').click();const f=p.locator('form[data-action="password-change"]');
  await f.locator('#change-current').fill('x-pass-11');await f.locator('#change-new').fill('new-pass-22');await f.locator('#change-confirm').fill('new-pass-22');await f.locator('button[type=submit]').click();await p.waitForTimeout(500);
  ok('change: function not deployed explained',(await msg(p)).includes('아직 준비되지 않았어요'),await msg(p));await p.context().close();}

 // 2) 비밀번호 찾기 → 이메일 재설정, 뒤로·앞으로
 for(const [dev,hour] of [['Pixel 7',22],['iPhone SE',14]]){const tag=dev+' '+(hour===14?'light':'dark');
  const p=await open(b,dev,hour);
  ok(tag+' login: forgot link',await p.locator('[data-forgot]').count()===1&&(await p.locator('[data-forgot]').innerText()).includes('비밀번호를 잊으셨나요?'));
  await p.locator('[data-forgot]').click();await p.waitForTimeout(300);
  ok(tag+' forgot: address (opens on operator request)',p.url().endsWith('account.html?view=forgot&by=request'),p.url());
  {const tabs=(await p.locator('[data-recover]').allInnerTexts()).join('|');ok(tag+' forgot: three methods',tabs.includes('운영자 요청')&&tabs.includes('코드 입력')&&tabs.includes('이메일'),tabs);}
  ok(tag+' forgot: request form first',await p.locator('form[data-action="recovery-request"]').count()===1);
  ok(tag+' forgot: login tabs hidden',await p.locator('#modes').isHidden());
  await p.locator('.recovery-tabs [data-recover="email"]').click();await p.waitForTimeout(200);ok(tag+' forgot: email tab address',p.url().endsWith('account.html?view=forgot&by=email'),p.url());
  await p.locator('form[data-action="reset-email"] input[name=email]').fill('Kim@Example.com');await p.locator('form[data-action="reset-email"] button[type=submit]').click();await p.waitForTimeout(600);
  const rec=p.log.find(x=>x[1].startsWith('/auth/v1/recover'));const to=rec&&new URL('https://x'+rec[1]).searchParams.get('redirect_to');
  ok(tag+' email: reset requested',rec&&rec[2].email==='kim@example.com'&&!!rec[2].code_challenge,JSON.stringify(rec));
  ok(tag+' email: redirect to this address',to===B+'account.html?recovery=email',to);
  ok(tag+' email: same notice (no account disclosure)',(await p.locator('.recovery-sent').innerText()).includes('가입된 이메일이면'));
  await p.evaluate(()=>history.back());await p.waitForTimeout(500);ok(tag+' back: login view',(await p.locator('form[data-action="login"]').count())===1&&!p.url().includes('view=forgot'));
  await p.evaluate(()=>history.forward());await p.waitForTimeout(500);ok(tag+' forward: forgot view',(await p.locator('.recovery-tabs [data-recover]').count())===3&&p.url().includes('view=forgot'));
  await p.locator('[data-login]').click();await p.waitForTimeout(500);ok(tag+' back button: login view',(await p.locator('form[data-action="login"]').count())===1);
  ok(tag+' forgot: no overflow',(await overflow(p))<=0);ok(tag+' forgot: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 {const p=await open(b,'iPhone 15 Pro',14,{url:'account.html?view=forgot&by=email'});await p.locator('form[data-action="reset-email"] input[name=email]').fill('821012345678@phone.travel-app.invalid');await p.locator('form[data-action="reset-email"] button[type=submit]').click();await p.waitForTimeout(300);
  ok('email: phone-alias account guided to operator request',(await msg(p)).includes('운영자 요청'));await p.context().close();}

 // 3) 운영자 복구 코드로 새 비밀번호 (로그인 전)
 {const p=await open(b,'iPhone 15 Pro',22,{url:'account.html?view=forgot&by=code'});const f=p.locator('form[data-action="reset-code"]');
  ok('code: form via address',await f.count()===1);
  await f.locator('input[name=identity]').fill('010-1234-5678');await f.locator('input[name=code]').fill('ZZZZZ-ZZZZZ');await f.locator('#code-new').fill('brand-new-1');await f.locator('#code-confirm').fill('brand-new-1');await f.locator('button[type=submit]').click();await p.waitForTimeout(500);
  ok('code: wrong code message',(await msg(p)).includes('복구 코드가 맞지 않거나 만료됐어요'));
  await f.locator('input[name=code]').fill('ABCDE');await f.locator('button[type=submit]').click();await p.waitForTimeout(300);ok('code: length checked',(await msg(p)).includes('10자리'));
  await f.locator('input[name=code]').fill('ABCDE-FGHJK');await f.locator('button[type=submit]').click();await p.waitForTimeout(600);
  const last=fnCalls(p).pop();ok('code: redeem request',last?.action==='redeem'&&last.identity==='01012345678'&&last.code==='ABCDE-FGHJK'&&last.password==='brand-new-1',JSON.stringify(last));
  ok('code: back to login with phone filled',(await p.locator('form[data-action="login"] input[name=phone]').inputValue())==='010-1234-5678'&&(await msg(p)).includes('새 비밀번호로 로그인'));
  ok('code: no session created',!p.log.some(x=>x[1].startsWith('/auth/v1/token'))&&!(await p.evaluate(()=>localStorage.getItem('travel-account-v3'))));
  ok('code: no member data read before login',!p.log.some(x=>x[1].includes('travel_member_directory')));
  ok('code: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}

 // 4) 이메일 링크(token_hash) → 새 비밀번호
 {const p=await open(b,'iPhone 15 Pro',14,{url:'account.html?recovery=email&token_hash=th123&type=recovery'});
  ok('link(token_hash): verified',p.log.some(x=>x[1].startsWith('/auth/v1/verify')&&x[2].token_hash==='th123'&&x[2].type==='recovery'));
  ok('link(token_hash): new password form',await p.locator('form[data-action="reset-new"]').count()===1&&(await p.locator('#panel').innerText()).includes('kim@example.com'));
  ok('link(token_hash): token removed from address',p.url().endsWith('account.html?recovery=email'),p.url());
  ok('link(token_hash): no trip data before new password',!p.log.some(x=>x[1].includes('/rest/v1/')));
  const f=p.locator('form[data-action="reset-new"]');await f.locator('#reset-new').fill('samepass1');await f.locator('#reset-confirm').fill('samepass1');await f.locator('button[type=submit]').click();await p.waitForTimeout(500);
  ok('link: same password refused',(await msg(p)).includes('다른 새 비밀번호'));
  await f.locator('#reset-new').fill('fresh-pass-9');await f.locator('#reset-confirm').fill('fresh-pass-9');await f.locator('button[type=submit]').click();await p.waitForTimeout(900);
  ok('link: password saved',p.log.some(x=>x[0]==='PUT'&&x[1]==='/auth/v1/user'&&x[2].password==='fresh-pass-9'));
  ok('link: other devices signed out',p.log.some(x=>x[1].startsWith('/auth/v1/logout')&&x[1].includes('scope=others')));
  ok('link: member view after',(await msg(p)).includes('새 비밀번호로 바꿨어요')&&await p.locator('details.account-password-change').count()===1&&!p.url().includes('recovery'));
  ok('link: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 5) 이메일 링크(PKCE code, 같은 브라우저)
 {const p=await open(b,'Pixel 7',22,{url:'account.html?recovery=email&code=pk123',verifier:'v-123/PASSWORD_RECOVERY'});
  ok('link(pkce): code exchanged',p.log.some(x=>x[1].includes('grant_type=pkce')&&x[2].auth_code==='pk123'));
  ok('link(pkce): new password form',await p.locator('form[data-action="reset-new"]').count()===1);ok('link(pkce): code removed from address',!p.url().includes('pk123'));
  ok('link(pkce): no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 6) 링크를 다른 브라우저에서 열었고, 이 브라우저에는 다른 로그인이 있음 → 그 계정의 비밀번호 변경 화면을 열지 않는다
 {const p=await open(b,'iPhone 15 Pro',14,{url:'account.html?recovery=email&code=pk999',who:'member'});
  ok('link(other browser): not opened for existing login',await p.locator('form[data-action="reset-new"]').count()===0&&(await p.locator('#panel').innerText()).includes('링크를 열 수 없어요'));
  await p.locator('[data-forgot="request"]').click();await p.waitForTimeout(300);ok('link failed → operator request option',await p.locator('form[data-action="recovery-request"]').count()===1);
  ok('link failed: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}

 // 7) 운영자: 회원 찾기 → 본인 확인 → 발급 → 복사·취소·이력
 for(const [dev,hour] of [['iPhone 15 Pro',14],['Pixel 7',22],['Desktop Chrome',14]]){const tag=dev+' '+(hour===14?'light':'dark');
  const p=await open(b,dev,hour,{url:'operator.html',who:'operator',operator:true});
  const box=p.locator('section.recovery-admin');ok(tag+' op: section shown',await box.count()===1&&(await box.innerText()).includes('임시 비밀번호 발급'));
  await box.locator('input[name=query]').fill('김여행');await box.locator('form[data-recovery=search] button').click();await p.waitForTimeout(500);
  ok(tag+' op: member found',(await box.locator('[data-pick]').innerText()).includes('010-1234-5678'));
  await box.locator('[data-pick]').click();const f=box.locator('form[data-recovery=issue]');ok(tag+' op: identity check form',await f.count()===1&&(await f.innerText()).includes('본인임을 확인했어요'));
  await f.locator('button[type=submit]').click();await p.waitForTimeout(300);ok(tag+' op: needs identity check',!p.state.codes.length);
  await f.locator('select[name=verified_by]').selectOption('call');await f.locator('input[name=note]').fill('등록 번호로 통화');await f.locator('input[name=confirmed]').check();await f.locator('button[type=submit]').click();await p.waitForTimeout(600);
  ok(tag+' op: issued with check',p.state.codes.length===1&&p.state.codes[0].input.verified_by==='call'&&p.state.codes[0].input.confirmed==='true');
  ok(tag+' op: code shown',(await box.locator('.recovery-code-value').innerText())==='K7MQ4-XTP9R');ok(tag+' op: countdown',/남은 시간 1[45]분/.test(await box.locator('[data-countdown]').innerText()));
  ok(tag+' op: reissue wording',(await box.locator('form[data-recovery=issue] button[type=submit]').innerText()).includes('재발급'));
  await box.locator('[data-copy=message]').click();await p.waitForTimeout(300);const clip=await p.evaluate(()=>navigator.clipboard.readText()).catch(()=>'');ok(tag+' op: message copied',clip.includes('K7MQ4-XTP9R')&&clip.includes('15분'),clip.slice(0,40));
  await box.locator('details.recovery-history summary').click();await p.waitForTimeout(500);ok(tag+' op: history',(await box.locator('.recovery-history-list').innerText()).includes('사용 가능'));
  await box.locator('[data-recovery-code] [data-revoke]').click();await p.waitForTimeout(600);ok(tag+' op: revoked',p.state.codes[0].status==='cancelled'&&await box.locator('[data-recovery-code]').isHidden()&&(await box.locator('.recovery-history-list').innerText()).includes('취소'));
  ok(tag+' op: no code kept on device',!(await p.evaluate(()=>JSON.stringify({...localStorage})+JSON.stringify({...sessionStorage}))).includes('K7MQ4'));
  ok(tag+' op: no overflow',(await overflow(p))<=0);ok(tag+' op: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 8) 일반 회원에게는 운영자 발급 메뉴가 없다
 {const p=await open(b,'iPhone 15 Pro',14,{url:'operator.html',who:'member'});ok('non-operator: no recovery section',await p.locator('section.recovery-admin').count()===0&&!p.log.some(x=>x[1].includes('travel_password_recovery')));await p.context().close();}
 {const p=await open(b,'iPhone 15 Pro',14,{who:'member'});ok('non-operator: no 회원 관리 link',await p.locator('a[href="operator.html"]').count()===0);await p.context().close();}
 // 9) 기존 로그인·회원가입 회귀
 {const p=await open(b,'iPhone 15 Pro',14);const f=p.locator('form[data-action="login"]');await f.locator('input[name=email]').fill('kim@example.com');await f.locator('#account-password').fill('wrong-pass');await f.locator('button[type=submit]').click();await p.waitForTimeout(500);
  ok('login: wrong password message',(await msg(p)).includes('로그인할 수 없어요'));
  await f.locator('[data-password-toggle]').click();ok('login: show password kept',(await f.locator('[data-password-toggle]').innerText())==='비밀번호 숨기기');
  await f.locator('#account-password').fill('right-pass');await f.locator('button[type=submit]').click();await p.waitForTimeout(1500);ok('login: success goes to app',p.url().includes('#/home'),p.url());
  await p.context().close();}
 {const p=await open(b,'iPhone 15 Pro',14,{url:'account.html?view=signup'});const t=await p.locator('form[data-action="signup"]').innerText();ok('signup: form intact',t.includes('성명')&&t.includes('휴대폰 번호')&&t.includes('약관 동의'));ok('signup: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 // 10) v0.6.78 회원: 운영자에게 복구 요청 → 보냄 화면 → 로그인 화면 안내 → 코드 입력 (휴대폰·태블릿, 라이트·다크)
 const shots=process.env.SHOTS;
 for(const [dev,hour] of [['iPhone SE',14],['iPhone 15 Pro',22],['Pixel 7',14],['Galaxy S9+',22]]){const tag=dev+' '+(hour===14?'light':'dark');
  const p=await open(b,dev,hour,{url:'account.html?view=forgot'});
  ok(tag+' request: default tab',await p.locator('form[data-action="recovery-request"]').count()===1&&await p.locator('.recovery-tabs [aria-pressed="true"]').innerText()==='🙋 운영자 요청');
  const f=p.locator('form[data-action="recovery-request"]');
  await f.locator('input[name=identity]').fill('12345');await f.locator('button[type=submit]').click();await p.waitForTimeout(300);
  ok(tag+' request: phone format checked before server',(await msg(p)).includes('010')&&!fnCalls(p).length);
  if(shots)await p.screenshot({path:shots+'/member-request-'+dev.replace(/ /g,'_')+'-'+hour+'.png',fullPage:true});
  await f.locator('input[name=identity]').fill('010 1234 5678');await f.locator('input[name=memo]').fill('저녁에 연락 주세요');await f.locator('button[type=submit]').click();await p.waitForTimeout(600);
  const last=fnCalls(p).pop();ok(tag+' request: server call (normalized, memo, no login)',last?.action==='request'&&last.identity==='01012345678'&&last.memo==='저녁에 연락 주세요'&&!p.log.some(x=>x[1].startsWith('/auth/v1/token')),JSON.stringify(last));
  ok(tag+' request: sent screen',(await p.locator('[data-request-sent]').innerText()).includes('요청을 보냈어요'));
  if(shots)await p.screenshot({path:shots+'/member-sent-'+dev.replace(/ /g,'_')+'-'+hour+'.png',fullPage:true});
  ok(tag+' request: sent no overflow',(await overflow(p))<=0);
  await p.locator('[data-request-sent] [data-recover="code"]').click();await p.waitForTimeout(300);
  ok(tag+' request → code tab, number filled',p.url().endsWith('by=code')&&await p.locator('form[data-action="reset-code"] input[name=identity]').inputValue()==='010 1234 5678');
  await p.goto(B+'account.html',{waitUntil:'networkidle'});await p.waitForTimeout(600);
  ok(tag+' login: pending request banner',(await p.locator('.recovery-pending').innerText()).includes('복구 요청을 보냈어요'));
  if(shots)await p.screenshot({path:shots+'/member-login-pending-'+dev.replace(/ /g,'_')+'-'+hour+'.png',fullPage:true});
  await p.locator('[data-forgot]').last().click();await p.waitForTimeout(300);ok(tag+' forgot with pending opens code tab',p.url().endsWith('by=code'));
  ok(tag+' code: no overflow',(await overflow(p))<=0);ok(tag+' member recovery: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 {const p=await open(b,'iPhone 15 Pro',14,{url:'account.html?view=forgot&by=request',fn:{request:[429,{error:'rate_limited'}]}});const f=p.locator('form[data-action="recovery-request"]');
  await f.locator('input[name=identity]').fill('kim@example.com');await f.locator('button[type=submit]').click();await p.waitForTimeout(500);
  ok('request: rate limit message (1 hour)',(await msg(p)).includes('1시간 뒤'));ok('request: not marked as sent',await p.locator('[data-request-sent]').count()===0);await p.context().close();}
 {const p=await open(b,'iPhone 15 Pro',14,{url:'account.html?view=forgot&by=request',fn:{request:[404,{code:'NOT_FOUND'}]}});const f=p.locator('form[data-action="recovery-request"]');
  await f.locator('input[name=identity]').fill('kim@example.com');await f.locator('button[type=submit]').click();await p.waitForTimeout(500);
  ok('request: function not deployed explained',(await msg(p)).includes('아직 준비되지 않았어요'));await p.context().close();}

 // 11) v0.6.78 운영자: 요청함 → 바로 발급 → 문자·공유·복사, 마이 메뉴 건수 (휴대폰, 라이트·다크)
 for(const [dev,hour] of [['iPhone SE',22],['Pixel 7',14],['iPhone 15 Pro',22],['iPad Mini',14]]){const tag=dev+' '+(hour===14?'light':'dark');
  const p=await open(b,dev,hour,{url:'operator.html?request='+REQ,who:'operator',operator:true,requests:sampleRequests(fixed(hour))});await p.waitForTimeout(600);
  const inbox=p.locator('#recovery-requests');const card=inbox.locator('article[data-request="'+REQ+'"]');
  ok(tag+' inbox: first section, focused request',await p.locator('#panel > section').first().getAttribute('id')==='recovery-requests'&&await card.getAttribute('data-focus')!==null);
  ok(tag+' inbox: pending badge',(await inbox.locator('[data-inbox-count]').innerText())==='미처리 1건');
  ok(tag+' inbox: 4 steps',(await card.locator('.recovery-flow > li').count())===4);
  ok(tag+' inbox: today done shown',(await inbox.innerText()).includes('오늘 처리된 요청')&&(await inbox.innerText()).includes('박완료'));
  if(shots)await p.screenshot({path:shots+'/operator-new-'+dev.replace(/ /g,'_')+'-'+hour+'.png',fullPage:true});
  const f=card.locator('form[data-inbox=issue]');await f.locator('select[name=verified_by]').selectOption('call');await f.locator('input[name=confirmed]').check();await f.locator('button[type=submit]').click();await p.waitForTimeout(700);
  const issued=p.state.codes.pop();ok(tag+' inbox: issue linked to request without search',issued?.input.request===REQ&&issued.input.account===UID&&!p.log.some(x=>x[2]?.input?.action==='search'));
  const c2=inbox.locator('article[data-request="'+REQ+'"]');
  const href=await c2.locator('a[data-send=sms]').getAttribute('href');const ios=/iPhone|iPad/.test(dev);
  ok(tag+' inbox: sms link (number + body, '+(ios?'iOS &':'Android ?')+')',href.startsWith('sms:01012345678'+(ios?'&':'?')+'body=')&&decodeURIComponent(href).includes('K7MQ4-XTP9R'),href.slice(0,40));
  ok(tag+' inbox: copy button, share only if supported',await c2.locator('[data-send=copy]').count()===1&&(await c2.locator('[data-send=share]').count())===(await p.evaluate(()=>!!navigator.share)?1:0));
  await c2.locator('[data-send=copy]').click();await p.waitForTimeout(400);
  ok(tag+' inbox: copied + recorded',(await p.evaluate(()=>navigator.clipboard.readText()).catch(()=>'')).includes('K7MQ4-XTP9R')&&p.state.requests[0].contacted_via==='copy');
  if(shots)await p.screenshot({path:shots+'/operator-issued-'+dev.replace(/ /g,'_')+'-'+hour+'.png',fullPage:true});
  ok(tag+' inbox: no overflow',(await overflow(p))<=0);ok(tag+' inbox: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 {const p=await open(b,'Pixel 7',14,{url:'operator.html',who:'operator',operator:true,requests:sampleRequests(fixed(14))});await p.waitForTimeout(600);
  const card=p.locator('article[data-request="'+REQ+'"]');await card.locator('.recovery-close summary').click();await card.locator('select[name=reason]').selectOption('not_verified');await card.locator('.recovery-close button[type=submit]').click();await p.waitForTimeout(600);
  ok('inbox: close request with reason',p.state.requests[0].status==='closed'&&p.state.requests[0].closed_reason==='not_verified');
  await p.locator('[data-alert="test"]').evaluate(b=>{b.hidden=false;});
  // 헤드리스 셸은 알림 권한이 늘 'denied' → 먼저 권한 미허용 안내(서버 호출 없음)를 확인하고, 허용 상태로 바꿔 서버 결과를 확인한다.
  const calls=fnCalls(p).length;await p.locator('[data-alert="test"]').click();await p.waitForTimeout(400);
  ok('inbox: test alert with notifications denied explained, no server call',(await p.locator('[data-inbox-note]').innerText()).includes('기기 알림 권한 미허용')&&fnCalls(p).length===calls);
  await p.evaluate(()=>Object.defineProperty(Notification,'permission',{configurable:true,get:()=>'granted'}));
  await p.locator('[data-alert="test"]').evaluate(b=>{b.hidden=false;});await p.locator('[data-alert="test"]').click();await p.waitForTimeout(500);
  ok('inbox: test alert without VAPID keys explained',(await p.locator('[data-inbox-note]').innerText()).includes('알림 서버 키를 찾지 못했어요'));await p.context().close();}
 for(const [dev,hour] of [['iPhone 15 Pro',14],['Pixel 7',22]]){const p=await open(b,dev,hour,{url:'#/my',who:'operator',operator:true,requests:sampleRequests(fixed(hour)),seed:{}});await p.waitForTimeout(1500);
  const link=p.locator('[data-recovery-link]');ok(dev+' my: recovery requests with count',await link.isVisible()&&(await link.innerText()).includes('미처리 1건')&&(await link.locator('[data-recovery-badge]').innerText())==='1');
  if(shots)await p.screenshot({path:shots+'/my-operator-'+dev.replace(/ /g,'_')+'-'+hour+'.png'});
  ok(dev+' my: no overflow',(await overflow(p))<=0);await p.context().close();}
 {const p=await open(b,'iPhone 15 Pro',14,{url:'#/my',who:'member'});await p.waitForTimeout(1500);ok('my: member has no recovery menu',await p.locator('[data-recovery-link]').isHidden()&&!p.log.some(x=>x[1].includes('travel_password_recovery')));await p.context().close();}
 await b.close();
 for(const [s,n,i] of results)console.log(s+': '+n+(s==='FAIL'&&i?' — '+i:''));
 const fail=results.filter(r=>r[0]==='FAIL').length;console.log((results.length-fail)+'/'+results.length+' passed');process.exit(fail?1:0);})();
