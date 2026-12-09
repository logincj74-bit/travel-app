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

async function open(b,dev,hour,{url='account.html',who=null,operator=false,verifier=null,fn=null}={}){
 const at=fixed(hour);const session=who==='member'?sessionOf(UID,'kim@example.com','password',at):who==='operator'?sessionOf(OP,'op@example.com','password',at):null;
 const ctx=await b.newContext({...devices[dev],serviceWorkers:'block',timezoneId:'Asia/Seoul',permissions:['clipboard-read','clipboard-write']});
 const log=[];const state={codes:[],fn:fn||{}};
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
   if(input.action==='redeem')return input.code==='ABCDE-FGHJK'?reply(200,{ok:true}):reply(400,{error:'invalid_code'});}
  if(u.pathname.startsWith('/rest/v1/rpc/')){const n=u.pathname.split('/').pop();const i=input.input||input;
   if(n==='travel_operator')return reply(200,i.action==='stats'?{members:3,shared_trips:1}:{operator,stats:operator,setup:false});
   if(n==='travel_member_directory')return reply(200,{name:'김여행',nickname:'kimtrip',searchable:true});
   if(n==='travel_invite_contact_consent')return reply(200,{answered:true,sms_invitable:false,searchable:true});
   if(n==='travel_password_recovery'){if(!operator)return reply(403,{code:'42501',message:'access denied'});
    if(i.action==='search')return reply(200,i.query==='김여행'?[{id:UID,name:'김여행',nickname:'kimtrip',email:'kim@example.com',phone:'010-1234-5678',joined:'2026-11-30',open_until:null}]:[]);
    if(i.action==='issue'){if(i.confirmed!=='true'||!i.verified_by)return reply(400,{code:'22023',message:'identity check required'});const c={id:'c'+(state.codes.length+1),code:'K7MQ4-XTP9R',expires_at:new Date(at+15*60000).toISOString()};state.codes.forEach(x=>x.status==='open'&&(x.status='reissued'));state.codes.push({...c,status:'open',input:i});return reply(200,c);}
    if(i.action==='revoke'){const c=state.codes.find(x=>x.id===i.id&&x.status==='open');if(c)c.status='cancelled';return reply(200,{revoked:!!c});}
    if(i.action==='history')return reply(200,state.codes.map(c=>({id:c.id,account:UID,member:'김여행',issued_by:'운영자',verified_by:c.input.verified_by,note:c.input.note||null,created_at:new Date().toISOString(),expires_at:c.expires_at,used_at:null,revoked_at:null,attempts:0,status:c.status})).reverse());}
   return reply(200,null);}
  return reply(404,{});});
 await ctx.addInitScript(([s,verifier])=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','1');localStorage.setItem('travel-domain-move-old-v1','seen');if(s)localStorage.setItem('travel-account-v3',JSON.stringify(s));if(verifier)localStorage.setItem('travel-account-v3-code-verifier',JSON.stringify(verifier));},[session,verifier]);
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
  ok(tag+' forgot: address',p.url().endsWith('account.html?view=forgot'),p.url());ok(tag+' forgot: two methods',(await p.locator('[data-recover]').allInnerTexts()).join('|').includes('이메일')&&(await p.locator('[data-recover]').allInnerTexts()).join('|').includes('복구 코드'));
  ok(tag+' forgot: login tabs hidden',await p.locator('#modes').isHidden());
  await p.locator('form[data-action="reset-email"] input[name=email]').fill('Kim@Example.com');await p.locator('form[data-action="reset-email"] button[type=submit]').click();await p.waitForTimeout(600);
  const rec=p.log.find(x=>x[1].startsWith('/auth/v1/recover'));const to=rec&&new URL('https://x'+rec[1]).searchParams.get('redirect_to');
  ok(tag+' email: reset requested',rec&&rec[2].email==='kim@example.com'&&!!rec[2].code_challenge,JSON.stringify(rec));
  ok(tag+' email: redirect to this address',to===B+'account.html?recovery=email',to);
  ok(tag+' email: same notice (no account disclosure)',(await p.locator('.recovery-sent').innerText()).includes('가입된 이메일이면'));
  await p.evaluate(()=>history.back());await p.waitForTimeout(500);ok(tag+' back: login view',(await p.locator('form[data-action="login"]').count())===1&&!p.url().includes('view=forgot'));
  await p.evaluate(()=>history.forward());await p.waitForTimeout(500);ok(tag+' forward: forgot view',(await p.locator('[data-recover]').count())===2&&p.url().includes('view=forgot'));
  await p.locator('[data-login]').click();await p.waitForTimeout(500);ok(tag+' back button: login view',(await p.locator('form[data-action="login"]').count())===1);
  ok(tag+' forgot: no overflow',(await overflow(p))<=0);ok(tag+' forgot: no errors',!p.errs.length,p.errs.join('|'));await p.context().close();}
 {const p=await open(b,'iPhone 15 Pro',14,{url:'account.html?view=forgot'});await p.locator('form[data-action="reset-email"] input[name=email]').fill('821012345678@phone.travel-app.invalid');await p.locator('form[data-action="reset-email"] button[type=submit]').click();await p.waitForTimeout(300);
  ok('email: phone-alias account guided to code',(await msg(p)).includes('운영자 복구 코드'));await p.context().close();}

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
  await p.locator('[data-forgot="code"]').click();await p.waitForTimeout(300);ok('link failed → code option',await p.locator('form[data-action="reset-code"]').count()===1);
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
 await b.close();
 for(const [s,n,i] of results)console.log(s+': '+n+(s==='FAIL'&&i?' — '+i:''));
 const fail=results.filter(r=>r[0]==='FAIL').length;console.log((results.length-fail)+'/'+results.length+' passed');process.exit(fail?1:0);})();
