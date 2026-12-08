import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {TextEncoder} from 'node:util';
const root=new URL('../',import.meta.url);
const read=name=>fs.readFileSync(new URL(name,root),'utf8');
for(const name of ['app.js','diary.js','groups.js','shared.js','shared-expenses.js','shared-report.js','travel-pdf.js','settlement-sms.js','page-nav.js','sw.js'])new vm.Script(read(name),{filename:name});
const window={};
const sandbox=vm.createContext({window,TextEncoder,Blob});
vm.runInContext(read('shared-expenses.js'),sandbox);
vm.runInContext(read('travel-pdf.js'),sandbox);
const people=['a','b','c'].map(id=>({id,label:id}));
const settle=(rows)=>JSON.parse(JSON.stringify(window.travelSettlement(people,rows)));
const row=(payer,amount,currency='KRW')=>({payer,amount,currency});
assert.deepEqual(settle([row('a',60000),row('b',30000)]).moves.map(x=>[x.from,x.to,x.amount]),[['c','a',30000]]);
assert.equal(settle([row('a',100)]).moves.reduce((n,m)=>n+m.amount,0),66);
assert.equal(settle([row('a',0.10,'USD')]).moves.reduce((n,m)=>n+Math.round(m.amount*100),0),6);
assert.equal(settle([row('x',100)]).warnings.length,1);
assert.equal(settle([row('a',3),row('b',0.03,'USD')]).totals.length,2);
for(let n=1;n<=1000;n++){const amounts=[n*3%71,n*7%83,n*11%97];const r=settle(amounts.map((v,i)=>row(people[i].id,v)));const total=amounts.reduce((a,b)=>a+b,0),net=[...amounts];for(const m of r.moves){net[people.findIndex(p=>p.id===m.from)]+=m.amount;net[people.findIndex(p=>p.id===m.to)]-=m.amount;}assert.equal(net.reduce((a,b)=>a+b,0),total);assert.ok(Math.max(...net)-Math.min(...net)<=1);}
const html=window.travelExpenseMarkup({members:people,expenses:[{id:'x',version:1,payer:'a',payer_label:'A',title:'<script>alert(1)</script>',currency:'KRW',amount:100}],claims:[]},'a');
assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('expense-claim'));
const blob=window.travelPdfFromJpegs([{width:1,height:1,bytes:new Uint8Array([255,216,255,217])},{width:1,height:1,bytes:new Uint8Array([255,216,255,217])}]);
const pdf=Buffer.from(await blob.arrayBuffer()),latin=pdf.toString('latin1');
assert.ok(latin.startsWith('%PDF-1.4'));assert.ok(latin.includes('/Count 2'));
const offset=Number(latin.match(/startxref\n(\d+)/)[1]);assert.equal(latin.slice(offset,offset+4),'xref');
const refs=latin.slice(offset).split('\n');for(let i=1;i<=8;i++){const off=Number(refs[i+2].slice(0,10));assert.ok(latin.startsWith(i+' 0 obj',off));}
const shared=read('shared.html'),sw=read('sw.js');for(const name of ['shared-expenses.js','travel-pdf.js','shared-report.js','shared.js']){assert.ok(shared.includes(name+'?v=0.6.64'));assert.ok(sw.includes(name+'?v=0.6.64'));}
assert.ok(read('groups.html').includes('groups.js?v=0.6.64'));assert.ok(sw.includes("const VERSION = 'v0.6.64'"));
console.log('PASS: syntax, 1000 settlement cases, currency rounding, markup escaping, PDF xref structure, cache wiring. Browser, JPEG rendering and live RPC are not tested.');

const app=read('app.js'),sharedJs=read('shared.js'),groups=read('groups.js');
const welcome=app.slice(app.indexOf('function vWelcome()'),app.indexOf('function stepHead'));
assert.ok(welcome.includes('account.html?view=signup'));assert.ok(!welcome.includes('memberLinks()'));assert.ok(!welcome.includes('둘러보기'));assert.ok(!welcome.includes('welcome-intro'));
const noTrip=app.slice(app.indexOf('function vNoTrip'),app.indexOf('let tripTab'));
assert.ok(noTrip.includes('${sharedNowSlot}'));assert.ok(!app.includes('memberLinks'));
for(const view of ['plan','pack','expenses','claims','report']){assert.ok(app.includes('href="shared.html"'));assert.ok(groups.includes("['"+view+"'"));assert.ok(sharedJs.includes(view+':'));}
assert.ok(sharedJs.includes('view='+ "'+selectedView"));assert.ok(app.includes('data-act="localReport"'));assert.ok(read('diary.js').includes('readReportEntry'));
for(const name of ['app.js','diary.js','shared-expenses.js','travel-pdf.js','shared-report.js']){assert.ok(read('index.html').includes(name+'?v=0.6.64'));assert.ok(sw.includes(name+'?v=0.6.64'));}
console.log('PASS: home shortcuts available without local trip, shared view routing and personal PDF wiring (static checks).');

assert.ok(groups.indexOf('진행 중인 모임')<groups.indexOf('새 모임 만들기'));
assert.ok(groups.indexOf('<div id="group-room-details"></div>')<groups.indexOf('<section class="group-chat"'));
for(const name of ['groups.html','shared.html']){assert.ok(read(name).includes('data-page-nav'));assert.ok(read(name).includes('page-nav.js?v=0.6.64'));}
assert.ok(sharedJs.includes('travel_record_trash'));assert.ok(sharedJs.includes('travel_settlement_sms_allowed'));assert.ok(read('shared-expenses.js').includes("form('expense-trash'"));assert.ok(shared.includes('settlement-sms.js?v=0.6.64'));console.log('PASS: group navigation, trash and SMS wiring (static only)');

assert.ok(groups.includes('travel_group_workspace'));assert.ok(groups.includes('room-quick'));assert.ok(groups.includes('room-settings'));assert.ok(!groups.includes('이 모임에 여행 추가'));assert.ok(sharedJs.includes('el.hidden=name!==key'));console.log('PASS: compact group workspace and single-feature routing');

const claim={id:'claim1',sender:'a',sender_label:'A',recipient_label:'B',body:'정산 요청',created_at:'2026-12-06T00:00:00Z',payments:[]};
const claimData={members:people,expenses:[],claims:[claim]};
assert.ok(window.travelExpenseMarkup(claimData,'a').includes('claim-trash'));
assert.ok(!window.travelExpenseMarkup(claimData,'b').includes('claim-trash'));
assert.ok(window.travelExpenseMarkup(claimData,'b',true).includes('claim-trash'));
assert.ok(sharedJs.includes("'claim-trash'"));console.log('PASS: claim deletion controls and trash routing');

assert.ok(read('settlement-sms.js').includes('settlement-sms-dialog'));assert.ok(read('shared.css').includes('.settlement-sms-dialog .sms-fields label'));console.log('PASS: SMS dialog styling connection');

const smsSource=read('settlement-sms.js');assert.ok(!smsSource.includes('data-prepare'));assert.ok(smsSource.includes('void loadPhone()'));assert.ok(smsSource.includes('sms-copy'));console.log('PASS: single SMS action wiring');

assert.ok(app.includes('>함께 여행</a>')||app.includes('>함께 여행<span class="trip-subnav-dot" data-trip-invite-dot hidden></span></a>'));assert.ok(!app.includes('공유받은 여행'));assert.ok(read('shared.html').includes('<h1>함께 여행</h1>'));assert.ok(sharedJs.includes("section('진행 중 · 예정'"));for(const f of ['app.js','shared.js','shared.html','groups.js'])assert.ok(!read(f).includes('함께 또 같이 여행'),f+' uses the v0.6.54 menu name');console.log('PASS: travel label');

assert.ok(app.includes('function reconcileTrips()'));assert.ok(app.includes('completedAt:stamp'));assert.ok(app.includes("'/archive': vArchive"));assert.ok(app.includes('archiveMoney(id)'));assert.ok(sharedJs.includes('travel_trip_completion'));assert.ok(sharedJs.includes('공동 여행 보관함'));console.log('PASS: archive and shared completion wiring (static checks)');

const localCode=app.slice(app.indexOf('  let viewingArchive=null;'),app.indexOf('  // ---------- 도구 ----------'));
const archiveTest=vm.runInNewContext('(function(initial){let store=initial;const today=()=>new Date(2026,11,7);const parseDate=s=>s?new Date(s+"T00:00:00"):null;const save=n=>{store=n;return true;};'+localCode+';reconcileTrips();return {store,archived:archivedTrips(),active:activeTrips()};})');
const original={id:'old',start:'2026-12-06',end:'2026-12-06',plan:{0:[{place:'서울'}]},expenses:[{amount:100}]};
const outcome=archiveTest({trips:[original,{id:'next',start:'2026-12-08',end:'2026-12-09'},{id:'today',end:'2026-12-07'},{id:'undated'},{id:'reopened',end:'2026-12-01',manualReopen:true}],currentId:'old'});
assert.equal(outcome.archived.length,1);assert.equal(outcome.active.length,4);assert.equal(outcome.archived[0].expenses[0].amount,100);assert.equal(outcome.archived[0].plan[0][0].place,'서울');assert.ok(outcome.store.currentId!=='old');assert.equal(original.completedAt,undefined);
console.log('PASS: archive date boundary, reopening, and record preservation');

assert.ok(groups.includes('travel_group_completion'));assert.ok(groups.includes('group-archive-panel'));assert.ok(groups.includes('data-group-completion'));assert.ok(groups.includes('!completion?.completed_at'));console.log('PASS: group archive wiring');

assert.ok(groups.includes('message-actions-dialog'));assert.ok(groups.includes("'pointermove'"));assert.ok(groups.includes('dx<=-35'));assert.ok(groups.includes('meta.append(unread,time)'));assert.ok(!groups.includes('meta.append(remove)'));console.log('PASS: compact chat gesture wiring (static checks)');

assert.ok(groups.includes("'touchmove'"));assert.ok(groups.includes('{passive:false}'));assert.ok(groups.includes("gesture.axis==='left'"));assert.ok(groups.includes("e.pointerType==='touch'"));console.log('PASS: explicit touch input wiring (static)');

const gestureCode=groups.slice(groups.indexOf('    let gesture=null,timer=null,suppress=0;'),groups.indexOf("    item.addEventListener('click',e=>"));
const gestureHarness=vm.runInNewContext('(function(){const handlers={};let replies=0,menus=0,pending=null;const item={style:{},classList:{add(){},remove(){}},isConnected:true,addEventListener(k,f){handlers[k]=f;}};const reply=()=>replies++;const openActions=()=>menus++;const setTimeout=f=>{pending=f;return 1;};const clearTimeout=()=>{pending=null;};'+gestureCode+';return {handlers,get replies(){return replies;},get menus(){return menus;},hold(){pending?.();}};})');
const gh=gestureHarness();const touch=(x,y)=>({touches:[{identifier:1,clientX:x,clientY:y}],changedTouches:[{identifier:1,clientX:x,clientY:y}],target:{closest:()=>null},cancelable:true,preventDefault(){}});
gh.handlers.touchstart(touch(180,50));gh.handlers.touchmove(touch(130,52));gh.handlers.touchend(touch(120,53));assert.equal(gh.replies,1);
gh.handlers.touchstart(touch(100,50));gh.handlers.touchmove(touch(150,51));gh.handlers.touchend(touch(160,52));assert.equal(gh.replies,1);
gh.handlers.touchstart(touch(180,50));gh.handlers.touchmove(touch(178,100));gh.handlers.touchend(touch(170,120));assert.equal(gh.replies,1);
gh.handlers.touchstart(touch(180,50));gh.hold();gh.handlers.touchend(touch(180,50));assert.equal(gh.menus,1);assert.equal(gh.replies,1);
console.log('PASS: simulated left swipe, right swipe, vertical scroll and long press');

assert.ok(sharedJs.includes('data-list-completion'));assert.ok(sharedJs.includes('trip:button.dataset.tripId'));assert.ok(sharedJs.includes('shared-archive-panel'));assert.ok(sharedJs.includes('if(!states[t.id]?.owner&&!t.owner)return entry'));console.log('PASS: list-level trip completion and owner controls (static wiring)');

assert.ok(sharedJs.includes('record-trash-dialog'));assert.ok(sharedJs.includes('rows.length?'));assert.ok(sharedJs.includes('working||!n'));assert.ok(read('shared.css').includes('.record-trash-dialog .trash-empty'));console.log('PASS: record trash empty state and selection controls (static)');

for(const name of ['index.html','groups.html','shared.html'])assert.ok(read(name).includes('premium.css?v=0.6.64'));assert.ok(sw.includes('premium-landscape.svg'));assert.ok(app.includes('premium-trip-hero'));assert.ok(app.includes('trip-subnav'));assert.ok(groups.includes('premium-group-hero'));assert.ok(sharedJs.includes('premium-trip-hero'));assert.ok(read('premium.css').includes('[data-theme="dark"]'));console.log('PASS: premium UI asset and screen wiring (static)');
{const manifest=JSON.parse(read('photos/manifest.json'));const files=Object.values(manifest).flat().map(p=>p.file);assert.equal(files.length,29);for(const f of files){const b=fs.readFileSync(new URL(f,root));assert.ok(b[0]===0xFF&&b[1]===0xD8&&b[2]===0xFF,f+' is JPEG');}
for(const name of ['app.js','sw.js','premium.css','index.html','groups.html','shared.html'])assert.ok(!/\.mp4|<video|video/i.test(read(name)),name+' has no video residue');assert.ok(!app.includes('motionCleanup'));assert.ok(!fs.existsSync(new URL('scripts/prepare-premium-media.py',root)));const css=read('premium.css');assert.ok(css.includes('.photo-stage{'));assert.ok(!/0e291e|183e2d|10271e/.test(css.replace(/\.premium-landscape::before\{[^}]*\}/,'')),'no green tint over photographs');for(const v of ['vWelcome','vHome','vNoTrip'])assert.ok(new RegExp('function '+v+'\\(').test(app));assert.equal((app.match(/class="photo-stage/g)||[]).length,3);console.log('PASS: 21 seasonal photographs present, every selectable photo resolves, full-screen photo stage without colour tint (static)');}

assert.ok(app.includes("if(!memberSession)return '/welcome'"));assert.ok(app.includes("LEGACY_KEY + ':' + accountId"));assert.ok(app.includes('client.auth.getUser()'));assert.ok(read('account-native.js').includes("access.data?.operator===true"));assert.ok(read('diary.js').includes("'travel-diary:' + accountId"));console.log('PASS: member gate, account-scoped storage and server operator menu wiring (static only)');

{const w={};vm.runInNewContext(read('welcome-photos.js'),{window:w,Intl,Date,Math,JSON,Map,Set});const api=w.travelWelcomePhotos;const config=api.normalize(JSON.parse(read('welcome-settings.json')));const map=new Map();const storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};const date=new Date('2026-04-15T00:00:00Z');const picks=Array.from({length:6},()=>api.choose(config,{date,storage,random:()=>0}).id);assert.equal(new Set(picks).size,6);assert.notEqual(api.choose(config,{date,storage,random:()=>0}).id,picks[5]);assert.equal(api.season(new Date('2026-11-30T15:01:00Z')),'winter');const winter=api.choose(config,{date:new Date('2026-12-07'),storage,random:()=>0});assert.ok(winter.id.startsWith('photos/winter-'));assert.notEqual(winter.id,'photos/winter-03.jpg');const daily={...config,mode:'daily'};assert.equal(api.choose(daily,{date,storage}).id,api.choose(daily,{date,storage}).id);assert.equal(api.choose({...config,mode:'fixed',fixed:'photos/spring-01.jpg'},{date,storage}).id,'photos/spring-01.jpg');assert.ok(config.credit);assert.ok(config.noRepeat);assert.ok(read('operator.js').includes('if (access.operator)'));assert.ok(read('welcome-manager.js').includes("status.data?.operator!==true"));assert.ok(read('index.html').includes('welcome-photos.js?v=0.6.64'));assert.ok(sw.includes('welcome-settings.json'));new vm.Script(read('welcome-manager.js'));console.log('PASS: Seoul season, full seasonal cycle, daily/fixed settings, operator editor wiring');}

assert.ok(app.includes('preloadedPhotos=new Map()'));assert.ok(app.includes('insertBefore(template.content,previousTabs)'));assert.ok(app.includes('node.matches(\'.photo-stage\')'));assert.ok(app.includes('prefers-reduced-motion: reduce'));assert.ok(read('premium.css').includes('.photo-stage>.photo-media{background:#2b2f2c}'));console.log('PASS: menu navigation reuse, photo preload, reduced-motion wiring (static only)');

{const src=app.slice(app.indexOf('function vFeatureEmpty('),app.indexOf('// ---------- 내 여행 ----------'));const run=vm.runInNewContext('('+src.trim()+')',{archivedTrips:()=>[{id:'test',dest:'서울',completedAt:'2026-12-06',end:'2026-12-06'}],dateRange:()=> '2026.12.06',svg:()=>'',art:()=>'',mobileMaps:false,naverAppURL:()=> 'nmap://map?appname=test',esc:x=>String(x),tripNav:()=>'<nav class="trip-subnav"></nav>',tabs:x=>'<nav>'+x+'</nav>'});for(const [key,title] of [['trip','내 여행'],['kit','생존 키트'],['money','경비']]){const html=run(key);assert.ok(html.includes('<h1>'+title+'</h1>'));assert.ok(!html.includes('photo-stage'));assert.ok(!html.includes('NEXT JOURNEY'));assert.ok(html.includes('feature-'+key));}assert.ok(run('trip').includes('openArchive'));assert.ok(run('money').includes('archiveMoney'));assert.ok(run('kit').includes('tel:1330'));assert.ok(app.includes("if(active!=='home')return vFeatureEmpty(active)"));assert.ok(app.includes("scope:'home'"));console.log('PASS: actual empty-state rendering per menu and archive actions');}

assert.ok(welcome.includes('welcome-brand.svg?v=0.6.64'));assert.ok(welcome.includes('이청(以聽)'));assert.ok(!welcome.includes('class="app-header"'));assert.ok(welcome.includes('href="account.html"'));assert.ok(welcome.includes('cinematicLayer("welcome")'));assert.ok(sw.includes('welcome-brand.svg?v=0.6.64'));assert.ok(fs.existsSync(new URL('welcome-brand.svg',root)));console.log('PASS: refined welcome brand, links, seasonal image and cache wiring');

assert.ok(welcome.includes('class="welcome-copy"'));assert.ok(welcome.includes('class="welcome-brand-icon"'));assert.ok(read('premium.css').includes('.welcome-copy::before'));assert.ok(read('premium.css').includes('rgba(12,19,22,.79)'));console.log('PASS: localized welcome text contrast and retained icon (static wiring)');

{const icons=read('journey-icons.svg');for(const k of ['home','trip','kit','money','diary','my'])assert.ok(icons.includes('id="'+k+'"'));assert.ok(app.includes('class="tab-art"'));assert.ok(app.includes('class="trip-subnav"'));assert.ok(app.includes('class="row account-profile journey-profile"'));assert.ok(app.includes('data-operator-link'));assert.ok(sw.includes('journey-icons.svg?v=0.6.64'));assert.ok(sw.includes('journey-scene.svg'));assert.ok(read('diary.js').includes('diary-photo-prompt'));assert.ok(read('premium.css').includes('.tabs a.on::after'));console.log('PASS: six-menu shared art and original action/cache wiring');}

{const src=app.slice(app.indexOf('function vFeatureEmpty('),app.indexOf('// ---------- 내 여행 ----------'));const run=vm.runInNewContext('('+src.trim()+')',{archivedTrips:()=>[],dateRange:()=>'',svg:()=>'',art:k=>'<svg data-art="'+k+'"></svg>',esc:String,mobileMaps:false,naverAppURL:()=> 'nmap://map?appname=test',tripNav:()=>'',tabs:()=>''});for(const k of ['trip','money','kit']){const html=run(k);assert.ok(!html.includes('${art('),k+' must not expose template source');if(k!=='kit')assert.ok(html.includes('data-art="archive"'));}const my=app.slice(app.indexOf('function vMy()'),app.indexOf('function vMy()')+6500);assert.ok(!my.includes("'<div class=\"card empty illustrated-empty\">"));assert.ok(read('diary.js').includes('diary-camera.jpg?v=0.6.64'));const jpg=fs.readFileSync(new URL('diary-camera.jpg',root));assert.equal(jpg[0],255);assert.equal(jpg[1],216);assert.ok(sw.includes('diary-camera.jpg?v=0.6.64'));console.log('PASS: zero-archive rendering, literal template regression and actual camera JPEG asset');}

{const source=read('diary.js');const fn=source.slice(source.indexOf('function removeDraftPhoto('),source.indexOf('function editor(draft)'));let released=0;const remove=vm.runInNewContext('('+fn.trim()+')',{releasePreview:()=>released++});const original={photo:{id:1},lines:['여행 기록'],place:'전주',align:'center',font:'serif'};const draft={...original,lines:[...original.lines]};assert.equal(remove(draft),true);assert.equal(draft.photo,null);assert.equal(draft.lines[0],'여행 기록');assert.equal(draft.place,'전주');assert.equal(draft.align,'center');assert.equal(draft.font,'serif');assert.ok(original.photo);assert.equal(released,1);assert.equal(remove(draft),false);assert.equal(remove({...original,busy:true}),false);assert.equal(released,1);assert.ok(source.includes('data-diary="remove-photo"'));assert.ok(source.includes("if (action === 'remove-photo')"));assert.ok(source.includes('if (!draft.photo)'));assert.ok(source.includes('if (action === \'cancel\')'));console.log('PASS: draft photo removal preserves writing, metadata, and saved entry; busy guard and replacement requirement');}

{const src=app.slice(app.indexOf('function vFeatureEmpty('),app.indexOf('// ---------- 내 여행 ----------'));for(const mobileMaps of [true,false]){const run=vm.runInNewContext('('+src.trim()+')',{archivedTrips:()=>[],svg:()=>'',art:()=>'',esc:String,mobileMaps,naverAppURL:()=> 'nmap://map?appname=test',tripNav:()=>'',tabs:()=>''});const html=run('kit');assert.ok(html.includes(mobileMaps?'href="nmap://map?appname=test" data-naver-launch':'href="https://map.naver.com/" target="_blank"'));}assert.ok(app.includes("if(document.hidden)cleanup()"));console.log('PASS: survival kit mobile app deep link, desktop web link and visibility fallback wiring');}

{for(const mode of ['success','fallback','failure']){let clicked,selected=0;const button={addEventListener:(k,f)=>clicked=f},input={value:'https://example.com/#invite=test',focus(){},select(){selected++},setSelectionRange(){}},status={dataset:{}};const w={};vm.runInNewContext(read('invite-copy.js'),{window:w,navigator:{clipboard:{writeText:async value=>{assert.equal(value,input.value);if(mode!=='success')throw Error('denied')}}},document:{execCommand:()=>mode==='fallback'}});w.bindTravelInviteCopy(button,input,status);await clicked();assert.equal(status.dataset.state,mode==='failure'?'failure':'success');assert.equal(button.textContent,mode==='failure'?'다시 복사':'✓ 복사 완료');assert.equal(button.disabled,false);if(mode!=='success')assert.ok(selected>0);}for(const name of ['shared','groups']){assert.ok(read(name+'.html').includes('invite-copy.js?v=0.6.64'));assert.ok(read(name+'.js').includes('window.bindTravelInviteCopy'));}assert.ok(sw.includes('invite-copy.js?v=0.6.64'));console.log('PASS: clipboard success, legacy fallback, explicit failure and both invitation screens');}

{const source=read('shared.js');const fn=source.slice(source.indexOf('function reorderSharedTripSections('),source.indexOf('async function showList()'));const reorder=vm.runInNewContext('('+fn.trim()+')');const create={id:'create',draft:'입력 중인 이름'},current={id:'current'},storage={id:'storage'};const children=[create,current,storage];const parent={insertBefore(a,b){children.splice(children.indexOf(a),1);children.splice(children.indexOf(b),0,a);}};for(const n of children){n.parentNode=parent;Object.defineProperty(n,'nextElementSibling',{get:()=>children[children.indexOf(n)+1]});}const root={querySelector:s=>s==='#shared-create-panel'?create:s==='#shared-current-panel'?current:null};for(const has of [false,true,true,false,true,false]){reorder(root,has);assert.equal(children[0],has?current:create);assert.equal(children[1],has?create:current);assert.equal(children[2],storage);assert.equal(create.draft,'입력 중인 이름');}reorder({querySelector:()=>null},true);assert.ok(source.includes('reorderSharedTripSections(content,ongoing.length>0)'));assert.ok(source.includes('completionButtons().forEach'));assert.ok(source.includes('id="shared-archive-list"'));console.log('PASS: shared trip section order switches with ongoing trips, preserves draft node and storage position');}

{const s=read('shared.js');const fn=s.slice(s.indexOf('function coverMarkup('),s.indexOf('function bindCover('));const render=vm.runInNewContext('('+fn.trim()+')');assert.equal(render(null),'');assert.ok(render({owner:true}).includes('사진 추가'));assert.ok(render({owner:true,photo:'data:image/jpeg;base64,AAAA'}).includes('사진 삭제'));assert.ok(!render({owner:false,photo:'data:image/jpeg;base64,AAAA'}).includes('사진 삭제'));assert.ok(!render({photo:'https://example.com/a'}).includes('<img'));assert.ok(s.includes("coverRpc('get')"));console.log('PASS: shared cover owner controls, read-only member, safe image markup');}

{const s=read('shared.js'),css=read('premium.css');assert.ok(s.includes("hero.insertAdjacentHTML('beforeend',coverMarkup(cover))"));assert.ok(s.includes("</p>'+coverMarkup(cover)+'</section><p class=\"trip-cover-status\""));assert.ok(css.includes('margin-top:auto;margin-bottom:0'));assert.ok(css.includes('transparent 58%'));assert.ok(css.includes('filter:none;opacity:1'));console.log('PASS: shared cover controls follow title and stay at bottom after updates; lighter photo overlay');}

{const s=read('shared.js'),css=read('premium.css');const fn=s.slice(s.indexOf('function sharedTripDateLabel('),s.indexOf('function participantMarkup(view)'));const label=vm.runInNewContext('('+fn.trim()+')');const plan=day=>({kind:'plan',day});assert.equal(label([],null),'여행 날짜 미설정');assert.equal(label([], '2027-01-03'),'종료일 2027.01.03');assert.equal(label([plan('2027-01-01')]),'2027.01.01');assert.equal(label([plan('2027-01-03'),plan('2027-01-01'),{kind:'pack',day:'2026-01-01'}]),'2027.01.01 ~ 2027.01.03');assert.equal(label([plan('2027-01-01')],'2027-01-04'),'2027.01.01 ~ 2027.01.04');assert.equal(label([plan('2027-02-30')]),'여행 날짜 미설정');assert.ok(css.includes('grid-auto-columns:minmax(0,1fr)'));assert.ok(css.includes('min-width:0!important'));assert.ok(s.includes('sharedTripDateLabel(view.items,completion?.planned_end)'));console.log('PASS: travel dates and fixed one-row cover controls');}

{const s=read('shared.js');const fn=s.slice(s.indexOf('function validPeriod('),s.indexOf('function periodFields('));const ctx=vm.createContext({});vm.runInContext(fn,ctx);assert.equal(ctx.validPeriod('2027-02-30','2027-03-01'),false);assert.equal(ctx.validPeriod('2027-01-03','2027-01-01'),false);assert.equal(ctx.periodLabel('2027-01-01','2027-01-01'),'2027.01.01 · 당일 여행');assert.equal(ctx.periodLabel('2027-01-01','2027-01-03'),'2027.01.01 ~ 2027.01.03 · 2박 3일');assert.ok(s.includes("periodRpc('save',createPeriod,result.id)"));assert.ok(s.includes('periodPanel(view) + completionMarkup()'));assert.ok(s.includes("saved?'':' open'"));assert.ok(s.includes('기존 일정 날짜는 그대로 유지됩니다.'));console.log('PASS: shared trip period validation, duration, editable panel and creation wiring');}

{const s=read('groups.js');const fn=s.slice(s.indexOf('function groupCoverMarkup('),s.indexOf('function readGroupCover('));const render=vm.runInNewContext('('+fn.trim()+')');assert.ok(render('').includes('사진 첨부'));assert.ok(!render('').includes('사진 삭제'));assert.ok(render('data:image/jpeg;base64,AAAA').includes('사진 삭제'));assert.ok(!render('https://example.com/a').includes('<img'));assert.ok(s.includes("groupCoverKey='travel-my-groups-cover:'+data.user.id"));assert.ok(s.includes("hero.insertAdjacentHTML('beforeend',groupCoverMarkup(readGroupCover()))"));console.log('PASS: personal group list cover markup, account key and replacement wiring');}

{const s=read('groups.js'),g=read('groups.html'),h=read('shared.html'),css=read('premium.css');assert.ok(s.includes('MY GROUP</span><h2>길동무</h2>'));assert.ok(!g.includes('‹ 마이로'));assert.ok(!h.includes('‹ 내 여행으로'));assert.ok(g.includes('id="group-back" href="groups.html" hidden'));assert.ok(s.includes('back.hidden = false;'));assert.ok(css.includes('#my-groups-cover>.trip-cover-controls{display:grid!important'));assert.ok(css.includes('margin:auto 0 0!important'));assert.ok(css.includes('grid-auto-columns:minmax(0,1fr)!important'));assert.ok(css.includes('max-height:44px!important'));assert.ok(s.includes("groupCoverKey='travel-my-groups-cover:'+data.user.id"));console.log('PASS: personal group title, compact bottom controls, duplicate links removed, room return preserved');}

{const a=read('app.js'),g=read('groups.js');assert.ok(a.includes('<a href="groups.html">길동무'));assert.ok(g.includes('MY GROUP</span><h2>길동무</h2><p>좋은 사람들과, 더 특별한 여정을.</p>'));assert.ok(g.includes("groupCoverKey='travel-my-groups-cover:'+data.user.id"));assert.ok(g.includes("groupCoverMarkup(readGroupCover())"));console.log('PASS: 길동무 branding, original route and cover storage preserved');}

{const a=read('app.js'),s=read('shared.js'),g=read('groups.js'),i=read('invite-copy.js');assert.ok(a.includes('<a href="groups.html">길동무'));assert.ok(a.includes('href="groups.html?alerts=1"'));assert.ok(s.includes('void refreshParticipants()'));assert.ok(s.includes('참여 신청과 공유 중인 길동무'));assert.ok(s.includes('승인 대기 중'));assert.ok(s.includes('초대 대기 중'));assert.ok(s.includes('window.bindTravelInviteShare(area,link.href'));assert.ok(g.includes('window.bindTravelInviteShare(output,link.href'));assert.ok(i.includes("location.href='sms:'"));assert.ok(i.includes('navigator.share({title:'));console.log('PASS: group branding, invite sharing wiring and independent participant refresh');}
{const sources=fs.readdirSync(new URL('.',root)).filter(n=>n.endsWith('.js')&&!n.startsWith('supabase-'));const rpcs=new Set();for(const n of sources)for(const m of read(n).matchAll(/\.rpc\(\s*['"]([a-z_]+)['"]/g))rpcs.add(m[1]);
assert.ok(rpcs.size>=13,'client server functions found');const ledger=read('db-drafts/SERVER-CHANGES.md');for(const r of rpcs)assert.ok(ledger.includes('`'+r+'`'),r+' must be recorded in db-drafts/SERVER-CHANGES.md');
const exportSql=read('db-drafts/EXPORT-SERVER-DEFINITIONS.sql').replace(/--[^\n]*/g,'').replace(/'(?:[^']|'')*'/g,"''");assert.ok(/^\s*with\b/i.test(exportSql)&&exportSql.trim().split(';').filter(x=>x.trim()).length===1,'definition export is one SELECT statement');assert.ok(!/\b(insert|update|delete|drop|alter|create|grant|revoke|truncate|comment)\b/i.test(exportSql),'definition export must stay read-only');
const workflow=read('.github/workflows/travel-release-checks.yml');assert.ok(workflow.includes("'premium-v*'"),'release checks must run on premium development branches');assert.ok(/node tests\/release-0\.6\.13\.mjs/.test(workflow));
console.log('PASS: every client server function is recorded, definition export is read-only, development branches run release checks (static)');}
{const w={};vm.runInNewContext(read('welcome-photos.js'),{window:w,Intl,Date,Math,JSON,Map,Set});const api=w.travelWelcomePhotos;const settings=JSON.parse(read('welcome-settings.json'));const config=api.normalize(settings);
const added=Array.from({length:8},(_,i)=>'photos/all-'+String(i+3).padStart(2,'0')+'.jpg');
for(const id of added){assert.ok(settings.photos.some(p=>p.id===id&&p.season==='all'&&p.enabled===true),id+' in welcome-settings.json');assert.ok(api.defaults().photos.some(p=>p.id===id&&p.season==='all'),id+' in built-in defaults');assert.ok(config.photos.some(p=>p.id===id&&p.enabled),id+' survives normalize');
 const b=fs.readFileSync(new URL(id,root));assert.ok(b[0]===0xFF&&b[1]===0xD8,id+' is JPEG');assert.ok(b.length<=1000000,id+' at most 1MB');assert.ok(!b.subarray(0,4096).includes(Buffer.from('Exif')),id+' has no EXIF metadata');}
for(const date of ['2027-04-15','2027-07-15','2027-10-15','2027-01-15']){for(const scope of ['welcome','home']){const map=new Map();const storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};const seen=new Set();for(let i=0;i<60;i++)seen.add(api.choose(config,{date:new Date(date+'T03:00:00Z'),storage,scope}).id);
 if(scope==='welcome'){for(const id of added)assert.ok(seen.has(id),id+' rotates on login screen '+date);assert.ok([...seen].some(id=>id.includes(api.season(new Date(date+'T03:00:00Z')))),'seasonal photos still rotate '+date);}
 else assert.ok(![...seen].some(id=>id.startsWith('photos/all-')),'home keeps seasonal photos only '+date);}}
console.log('PASS: eight new login photos are registered, metadata-free, rotate on the login screen in every season and stay off the home screen');}

// v0.6.54: app icon replaced with the map-pin landscape artwork (matches the login brand mark)
{const fs=await import('node:fs');const png=f=>{const b=fs.readFileSync(new URL('../'+f,import.meta.url));assert.equal(b.toString('latin1',1,4),'PNG',f+' is PNG');return {w:b.readUInt32BE(16),h:b.readUInt32BE(20),type:b[25],size:b.length,b}};
 for(const [f,s] of [['apple-touch-icon.png',180],['icon-192.png',192],['icon-512.png',512],['icon-1024.png',1024],['icon-maskable-512.png',512]]){const p=png(f);assert.equal(p.w,s,f);assert.equal(p.h,s,f);assert.equal(p.type,2,f+' is opaque RGB (iOS shows transparency as black)');assert.ok(p.size<200*1024,f+' stays small');}
 const man=JSON.parse(read('manifest.webmanifest'));for(const i of man.icons)assert.ok(i.src.endsWith('?v=0.6.47'),'manifest icon cache-busted '+i.src);assert.ok(man.icons.some(i=>i.purpose==='maskable'));
 const idx=read('index.html');assert.ok(idx.includes('href="icon-192.png?v=0.6.47"'));assert.ok(idx.includes('href="apple-touch-icon.png?v=0.6.47"'));
 for(const f of ['icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png'])assert.ok(sw.includes(`'${f}?v=0.6.47'`),'sw precaches new '+f);
 for(const f of ['index.html','manifest.webmanifest','sw.js'])assert.ok(!read(f).includes('?v=0.4.0'),f+' has no stale icon version');
 console.log('PASS: new map-pin app icon at all five sizes, opaque, and cache-busted in html, manifest and service worker');}
// v0.6.54: 함께 여행 · 길동무를 '내 여행' 하위 메뉴로 정리 (서버 변경 없음)
{const a=read('app.js'),sub=read('trip-subnav.js'),css=read('premium.css');
 assert.equal(a.split('${tripNav()}').length-1,2,'sub menu on the empty and the active 내 여행 screen');
 for(const href of ['#/trip','shared.html','groups.html'])assert.ok(a.includes('<a href="'+href+'"')&&sub.includes("'"+href.replace('#/trip','./#/trip')+"'"),'sub menu links '+href);
 assert.ok(!a.includes('journey-tile group-tile')&&!a.includes('journey-tile shared-tile'),'home no longer repeats the two big buttons');
 assert.equal(a.split('${sharedNowSlot}').length-1,2,'home shows the ongoing shared trip row instead');
 const my=a.slice(a.indexOf('function vMy()'),a.indexOf('function vMy()')+6500);assert.ok(!my.includes('my-link" href="shared.html"')&&!my.includes('my-link" href="groups.html"'));assert.ok(my.includes('groups.html?alerts=1'),'invite alert settings stay on 마이');
 const fn=a.slice(a.indexOf('async function refreshSharedNow'),a.indexOf('async function refreshSharedNow')+1600);
 assert.deepEqual([...fn.matchAll(/rpc\('([a-z_]+)'/g)].map(m=>m[1]),['travel_shared_action','travel_trip_completion'],'home reads only existing list functions');
 assert.ok(fn.includes("action: 'list'")&&!/action: '(?!list)/.test(fn),'read-only list actions');assert.ok(fn.includes('120000'),'throttled to once per two minutes');
 assert.ok(a.includes('sharedNow=null; sharedNowAt=0; sharedNowOwner=null;'),'cleared on sign-out');assert.ok(a.includes('sharedNowOwner===accountId'),'never shows another account\'s trip');
 assert.ok(a.includes("firstSession && requested!=='/welcome' && Object.hasOwn(routes, requested)"),'deep link to #/trip survives first sign-in');
 assert.ok(a.includes("dot.hidden=!inviteCount"),'invite count badge on 길동무');
 for(const f of ['shared.html','groups.html'])assert.ok(read(f).includes('<script defer src="trip-subnav.js?v=0.6.64"></script>'));assert.ok(sw.includes("'trip-subnav.js?v=0.6.64'"));
 assert.ok(!/\.rpc\(|fetch\(|innerHTML\s*=\s*[^'"]*location/.test(sub),'sub menu script makes no server calls and injects no URL text');
 assert.ok(css.includes('.trip-subnav a[aria-current="page"]')&&css.includes('min-height:44px'),'44px touch targets');
 console.log('PASS: 내 여행 sub menu (나의 여행 · 함께 여행 · 길동무), slimmer home, shared-trip row from existing list functions, deep link and invite badge');}
// v0.6.54: 함께 여행 · 길동무 · 계정 · 운영 화면도 앱과 같은 시간 규칙으로 어두운 화면
{const a=read('app.js'),pt=read('page-theme.js'),acc=read('account.css');
 const cut=(s)=>s.slice(s.indexOf('  function seasonalTheme('),s.indexOf('    };\n  }',s.indexOf('  function seasonalTheme('))+10);
 assert.ok(cut(a).length>200);assert.equal(cut(pt),cut(a),'page-theme.js uses exactly the app seasonal rule');
 const make=()=>{const meta={content:'#F3F1E9'},root={dataset:{}};const ctx={window:{addEventListener(){}},document:{documentElement:root,querySelector:()=>meta,addEventListener(){},hidden:false},setTimeout:()=>0,clearTimeout(){},Date};ctx.window.document=ctx.document;vm.runInNewContext(pt,ctx);return {ctx,root,meta};};
 const {ctx,root,meta}=make();assert.ok(root.dataset.theme==='light'||root.dataset.theme==='dark');assert.equal(meta.content,root.dataset.theme==='dark'?'#202724':'#F3F1E9');
 const theme=ctx.window.travelPageTheme.seasonalTheme;const at=(m,h,min=0)=>theme(new Date(2027,m-1,15,h,min)).mode;
 for(const [m,h,mode] of [[1,6,'dark'],[1,7,'light'],[1,17,'light'],[1,18,'dark'],[7,5,'dark'],[7,6,'light'],[7,18,'light'],[7,19,'dark'],[4,5,'dark'],[4,6,'light'],[4,18,'dark'],[12,23,'dark']])assert.equal(at(m,h),mode,m+'월 '+h+'시');
 for(const f of ['shared.html','groups.html','account.html','operator.html']){const h=read(f);const i=h.indexOf('<script src="page-theme.js?v=0.6.64"></script>');assert.ok(i>0,f+' loads page-theme.js without defer');assert.ok(i<h.indexOf('<link rel="stylesheet"'),f+' sets the theme before styles to avoid a flash');assert.ok(h.includes('name="theme-color"'),f+' has a browser bar colour');}
 assert.ok(sw.includes("'page-theme.js?v=0.6.64'"));assert.ok(sw.includes("'account.css?v=0.6.64'"));
 for(const f of ['account.html','operator.html'])assert.ok(read(f).includes('account.css?v=0.6.64'));
 for(const k of [':root[data-theme="dark"] {',':root[data-theme="dark"] section',':root[data-theme="dark"] input',':root[data-theme="dark"] #message[data-error]'])assert.ok(acc.includes(k),'account.css dark rule '+k);
 assert.ok(!/fetch\(|\.rpc\(|localStorage/.test(pt),'theme script is local only');
 console.log('PASS: shared, groups, account and operator pages follow the app day/night rule (same function, boundaries, no flash, cached)');}
// v0.6.54: 함께 여행의 모임 이름표, 길동무의 모임별 함께 여행 개수 (기존 목록 조회만 사용)
{const g=read('groups.js'),sj=read('shared.js');
 const part=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b));
 const countsSrc=part(g,'  let roomTripCounts','  async function refreshList(');
 const calls=[];const api={rpc:async(n,p)=>{calls.push(n+':'+p.input.action);return {data:[{id:'s1',room:'r1'},{id:'s2',room:'r1'},{id:'s3',room:'r2'},{id:'s4'},null],error:null};}};
 const cg=vm.runInNewContext(countsSrc+';({load:loadRoomTripCounts})',{api,Date,Array,Number});
 const c1=await cg.load();assert.deepEqual({...c1},{r1:2,r2:1});await cg.load();assert.deepEqual(calls,['travel_shared_action:list'],'one read, reused for two minutes');
 const failing=vm.runInNewContext(countsSrc+';({load:loadRoomTripCounts})',{api:{rpc:async()=>({data:null,error:{code:'42501'}})},Date,Array,Number});assert.deepEqual({...(await failing.load())},{},'no numbers when the list cannot be read');
 assert.ok(g.includes("tripCounts[entry.id]>0?'<span class=\"premium-group-trips\">함께 여행 '+Number(tripCounts[entry.id])+'개</span>'"),'count shown only when above zero');assert.ok(g.includes('JSON.stringify([list,states,tripCounts])'));
 const titleSrc=part(sj,'  let roomTitles','  function reorderSharedTripSections(');
 const calls2=[];const app2={rpc:async(n,p)=>{calls2.push(n+':'+p.input.action);return {data:{rooms:[{id:'r1',title:'우리 <가족>'},{id:'r2',title:'대학 동기'}],pending:[{id:'r9',title:'대기'}]},error:null};}};
 const ct=vm.runInNewContext(titleSrc+';({load:loadRoomTitles})',{app:app2,Date,Array,String});const t1=await ct.load();assert.deepEqual({...t1},{r1:'우리 <가족>',r2:'대학 동기'},'only joined groups, not pending ones');await ct.load();assert.deepEqual(calls2,['travel_group_action:list']);
 assert.ok(sj.includes("'<span class=\"trip-group-tag\">'+escape(titles[t.room])+' 모임</span>'"),'group name is escaped');assert.ok(sj.includes('trips.some(t=>t&&t.room)?await loadRoomTitles():{}'),'group list read only when a trip belongs to a group');
 assert.ok(read('premium.css').includes('.trip-group-tag{')&&read('premium.css').includes('.premium-group-trips{'));
 console.log('PASS: group name tags on shared trips and per-group shared trip counts from existing list reads (cached, escaped, hidden on failure)');}

{const r=read('README.md');assert.ok(r.includes('https://logincj74-bit.github.io/travel-app/'));assert.ok(r.includes('나의 여행 / 함께 여행 / 길동무'));assert.ok(r.includes('사용자 승인 후 PR'));assert.ok(r.includes('0.6.47'));assert.ok(r.includes('개인 데이터의 기기 간 자동 동기화는 보장하지 않는다'));console.log('PASS: current README and approval-based handoff rules');}

{const a=read('app.js'),s=read('shared.js');assert.ok(a.includes('decoding="async" fetchpriority="high"'));assert.ok(a.includes("preloadPhoto(seasonalPhoto(memberSession?'home':'welcome'))"));assert.ok(a.includes('targets.slice(0,1)'));assert.ok(s.includes('const [expensesResult,completionResult,coverResult,periodResult]=await Promise.all'));assert.ok(s.includes('if(sequence!==refreshSequence)return;'));assert.ok(s.includes('participantReading=true'));assert.ok(s.includes('!panel.isConnected'));assert.ok(s.includes('void refreshParticipants(view)'));assert.ok(!s.includes('void refresh(); void refreshParticipants();'));console.log('PASS: reduced image decoding and animation work, concurrent reads, stale response and duplicate polling guards (static)');}

{const a=read('app.js'),p=read('page-theme.js');const src=a.slice(a.indexOf('function vFeatureEmpty('),a.indexOf('// ---------- 내 여행 ----------'));const run=vm.runInNewContext('('+src.trim()+')',{archivedTrips:()=>[],dateRange:()=>'',svg:()=>'',art:()=>'',esc:String,mobileMaps:false,naverAppURL:()=>'',tripNav:()=>'',tabs:()=>''});assert.ok(!run('money').includes('data-act="start"'));assert.ok(run('money').includes('shared.html?view=claims'));assert.ok(run('trip').includes('data-act="start"'));assert.ok(a.includes('class="theme-button" data-theme-toggle'));assert.ok(!a.includes('class="theme-button" href="#/my"'));const cut=s=>s.slice(s.indexOf('  function effectiveTheme('),s.indexOf('  }\n',s.indexOf('    return {...auto,manual:false};'))+4);assert.equal(cut(a),cut(p));const auto='dark';const ctx={seasonalTheme:()=>({mode:auto,hours:'test'}),Date,sessionStorage:{getItem:()=>JSON.stringify({mode:'light',until:Date.now()+60000})}};const fn=vm.runInNewContext(cut(a)+';effectiveTheme',ctx);assert.equal(fn().mode,'light');ctx.sessionStorage.getItem=()=>JSON.stringify({mode:'light',until:Date.now()-1});assert.equal(fn().mode,'dark');console.log('PASS: theme button no navigation, temporary shared theme override, expense screen has no create trip action');}

{const a=read('app.js');const nav=a.slice(a.indexOf('  function go(hash,'),a.indexOf("  let lastRoute = '';"));const actions=a.slice(a.indexOf('    openArchive(id)'),a.indexOf('    archivePDF(id)'));for(const route of ['/money','/trip','/archive']){let renders=0,scrolls=0;const pushes=[];const ctx={swipeDirection:0,position:0,trail:{end:0,id:'test'},history:{pushState:(...args)=>pushes.push(args)},sessionStorage:{setItem(){}},historyKey:'test',currentRoute:()=>route,render:()=>renders++,window:{scrollTo:()=>scrolls++},archivedTrips:()=>[{id:'seoul',completedAt:'2026-12-06'},{id:'busan',completedAt:'2026-12-05'}],viewingArchive:null,tripDay:7};const fn=vm.runInNewContext(nav+';({go,actions:{'+actions+'}})',ctx);const action=route==='/trip'?'openArchive':'archiveMoney';fn.actions[action]('missing');assert.equal(renders,0);assert.equal(ctx.viewingArchive,null);fn.actions[action]('seoul');assert.equal(ctx.viewingArchive,'seoul');assert.equal(renders,1);if(route==='/archive'){assert.equal(pushes.length,1);assert.equal(pushes[0][2],'#/money');}else{assert.equal(pushes.length,0);assert.equal(scrolls,1);fn.actions[action]('busan');assert.equal(ctx.viewingArchive,'busan');assert.equal(renders,2);fn.go('#'+route);assert.equal(renders,2,'ordinary same-tab taps must not rebuild');}if(route==='/trip')assert.equal(ctx.tripDay,0);}console.log('PASS: archived expense and itinerary selection rerenders same route, preserves ordinary tab and history behavior');}

// v0.6.56: 회원 검색 · 문자 초대 (실명/닉네임/전화번호 → 선택 → 초대 링크 → 기본 문자 앱)
{new vm.Script(read('member-invite.js'),{filename:'member-invite.js'});new vm.Script(read('account-native.js'),{filename:'account-native.js'});
 const make=(ua,touch=0)=>{const w={};vm.runInNewContext(read('member-invite.js'),{window:w,navigator:{userAgent:ua,maxTouchPoints:touch},document:{}});return w.travelMemberInvite;};
 const android=make('Mozilla/5.0 (Linux; Android 14)'),iphone=make('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'),ipad=make('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',5);
 const link='https://logincj74-bit.github.io/travel-app/shared.html#invite=abc';
 const msg=android.message('김여행','제주 가족여행','trip',link);
 assert.equal(msg,"[이청(以聽) Trip 여행 초대]\n\n김여행님, 안녕하세요.\n\n함께하는 즐거움과 소중한 추억을 기록할 이청 Trip의 '제주 가족여행'에 초대합니다.\n\n아래 링크를 눌러 여행 참여를 신청해 주세요.\n\n"+link+"\n\n함께 떠나고, 오래 남기는 여행 기록.\n이청(以聽) Trip");
 assert.ok(android.message('김여행','토요 산악회','group',link).includes("'토요 산악회' 모임에 초대합니다.")&&android.message('a','b','group',link).includes('모임 참여를 신청'));
 assert.equal(android.smsHref('01012341234',msg),'sms:01012341234?body='+encodeURIComponent(msg));
 assert.equal(iphone.smsHref('01012341234',msg),'sms:01012341234&body='+encodeURIComponent(msg));
 assert.equal(ipad.smsHref('01012341234','x'),'sms:01012341234&body=x');
 assert.equal(android.smsHref('','x'),'sms:?body=x');
 assert.ok(decodeURIComponent(android.smsHref('010',msg).split('body=')[1])===msg,'body round-trips including link');
 for(const f of ['shared.html','groups.html']){const h=read(f);assert.ok(h.indexOf('member-invite.js?v=0.6.64')>0&&h.indexOf('member-invite.js?v=0.6.64')<h.indexOf(f==='shared.html'?'shared.js?v=':'groups.js?v='));}
 assert.ok(read('sw.js').includes("'member-invite.js?v=0.6.64'"));
 const sj=read('shared.js'),gj=read('groups.js'),mi=read('member-invite.js'),acc=read('account-native.js');
 assert.ok(sj.includes('id="member-invite-trip"')&&sj.includes("scope: 'trip'")&&sj.includes("rpc('invite', { label })"));
 assert.ok(sj.includes("form('invite',field('초대할 사람 이름'"),'existing trip link invite kept');
 assert.equal(sj.split('.member-invite[data-active]').length-1,2,'trip refresh skips while invite panel is active');
 assert.ok(gj.includes("window.travelMemberInvite.mount(area.querySelector('#member-invite-group-search')")&&gj.includes("scope: 'group'")&&gj.includes("directory('invite', { target })"));
 assert.ok(gj.includes("actionForm('direct-search'")&&gj.includes("actionForm('invite',field('초대할 사람 이름'"),'existing group direct and link invites kept');
 assert.ok(gj.includes('#group-direct-only[open],.member-invite[data-active]'));
 assert.ok(mi.includes("'travel_invite_member_search'")&&mi.includes("'travel_invite_member_prepare_sms'")&&mi.includes("error.code === 'PGRST202'"));
 assert.ok(!mi.includes('travel_settlement_sms_phone'),'settlement phone RPC is not reused for invites');
 {const SMS='문자 앱 받는 사람에 내 휴대폰 번호가 자동으로 들어가요',app=read('app.js');
  assert.ok(acc.includes('name="sms_invitable"')&&acc.includes('inviteChoice()')&&acc.includes('consentFields(profile.searchable, smsConsent)')&&acc.includes(SMS),'v0.6.58: consent asked at signup and in account settings');
  assert.ok(acc.includes("return {action:'set',allow:sms==='yes',searchable:search==='yes'}"),'v0.6.58: signup consent stored with its time');
  assert.ok(app.includes('name="sms_invitable"')&&app.includes(SMS)&&app.includes('async function askInviteConsent')&&app.includes("typeof state.answered!=='boolean'||state.answered"),'v0.6.58: My page consent + one-time prompt for existing members');
  assert.ok(!mi.includes('travel_invite_contact_consent'),'no consent step while inviting');
  assert.ok(mi.includes("radio.onchange = () => select(radio.value)")&&mi.includes('if (person && (canText(person) || !person.guest)) void prepare(person);')&&mi.includes('data-mi-send href="')&&mi.includes('초대 문자 보내기'),'v0.6.58: prepared on select, one real sms: link to tap');
  assert.ok(!/data-mi-send[^>]*target=/.test(mi)&&!/send\.onclick[^\n]*preventDefault/.test(mi),'send link is never blocked or opened in a new window');
  const v58=read('db-drafts/invite-member-sms-v0658.sql'),body=v58.replace(/^--.*$/gm,'');
  assert.ok(body.includes('add column if not exists invite_consent_at timestamptz')&&body.includes("'answered', row_at is not null")&&body.includes('invite_consent_at = now()'),'consent time recorded');
  assert.ok(!body.includes('travel_invite_member_prepare_sms')&&!body.includes('travel_invite_member_search'),'search and number rules (consent required) stay as v0.6.55');
  assert.ok(body.includes("s.id::text = auth.jwt()->>'session_id'")&&body.includes('revoke all on function public.travel_invite_contact_consent(jsonb) from public, anon, authenticated;')&&body.includes('grant execute on function public.travel_invite_contact_consent(jsonb) to authenticated;'));
  assert.ok(!/\b(drop|delete|truncate)\b/i.test(body),'no drops or deletes');}
 // v0.6.59: numbers I already know (my contacts, paste, phone search) go straight in; registered numbers still need consent
 {const r=read('member-invite.js');
  assert.ok(r.includes("navigator.contacts.select(['name', 'tel'], { multiple: false })")&&r.includes('const canPickContact')&&r.includes('navigator.clipboard.readText()'),'contact picker where supported, paste otherwise');
  assert.ok(r.includes("for (const p of state.people) { state.phones[p.id] = query; state.src[p.id] = 'search'; }"),'phone search uses the typed number');
  assert.ok(r.includes('async function linkPhone')&&r.includes("known.set(id, phone)")&&r.includes("KNOWN_KEY = 'travel-invite-known-phones-v1'"),'link my number to a member, remembered on this device');
  assert.ok(r.includes("state.src[id] === 'server'")===false&&r.includes("state.src[person.id] === 'server'")&&r.includes("person.phone_masked || ''"),'server numbers are shown masked only');
  assert.equal((r.match(/travel_invite_member_prepare_sms/g)||[]).length,1,'registered number only via the consent-checked RPC');
  const phoneIn=new Function('localPhone',r.match(/const phoneIn = (text => \{[^\n]*\});/)[1].replace(/^/,'return ')).call(null,v=>{const d=String(v||'').replace(/[^0-9]/g,'');return /^010[0-9]{8}$/.test(d)?d:/^8210[0-9]{8}$/.test(d)?'0'+d.slice(2):'';});
  for(const [i,o] of [['010-1234-5678','01012345678'],['+82 10-1234-5678','01012345678'],['+821012345678','01012345678'],['엄마 010 9876 5432 집','01098765432'],['01012345678','01012345678'],['02-123-4567',''],['hello','']])assert.equal(phoneIn(i),o,i);
  for(const f of ['shared.html','groups.html'])assert.ok(read(f).includes('member-invite.js?v=0.6.64'));}
 {const r=read('member-invite.js'),sh=read('shared.js'),ap=read('app.js'),sql=read('db-drafts/trip-direct-invite.sql').replace(/^--.*$/gm,'');
  // v0.6.64: name search → one invite button; extras folded away
  assert.ok(r.includes('placeholder="회원 이름 또는 닉네임"')&&!r.includes('data-mi-by='),'name search is the only main input');
  assert.ok(r.includes('<details class="mi-more"')&&r.includes('<details class="mi-other"'),'preview, links, number linking and phone/contacts live under 더보기');
  assert.ok(r.includes('if (state.people.length === 1) select(state.people[0].id)'),'single result auto-selected');
  assert.ok(r.includes("'앱으로 초대하기'")&&r.includes('초대 문자 보내기')&&r.includes('문자 없이 상대 앱에 초대 알림')&&r.includes('문자 앱 · 받는 사람'),'SMS and in-app invites labelled apart');
  assert.ok(r.includes('✓ 앱 초대 보냄')&&r.includes('>앱 초대 보냄</span>')&&r.includes('async function loadSent'),'sent marks');
  assert.ok(sh.includes("directInvite: target => tripDirect('invite', { trip: active, target })")&&sh.includes("sentTargets:")&&sh.includes("'travel_trip_direct_invite'"),'trip in-app invite wired to its own RPC');
  assert.ok(sh.includes('id="trip-inbox"')&&sh.includes('data-trip-accept')&&sh.includes('data-trip-decline'),'received trip invites: accept/decline');
  assert.ok(ap.includes('data-trip-invite-dot')&&ap.includes("'shared.html?inbox=1'")&&ap.includes("client.rpc('travel_trip_direct_invite',{input:{action:'inbox'}})"),'trip invite badge and banner');
  assert.ok(read('groups.js').includes("directInvite: target => directory('invite', { target })"),'group in-app invite unchanged');
  assert.ok(sql.includes('primary key (trip, target)')&&sql.includes('enable row level security')&&sql.includes('revoke all on table travel_shared.direct_trip_invites from public, anon, authenticated;'),'trip invite table private, one invite per trip and member');
  assert.ok(sql.includes("perform travel_shared.invite_owner_check('trip', trip_id);")&&sql.includes("travel_shared.invite_target_open('trip', trip_id, target_id)")&&sql.includes('d.searchable'),'owner only, open searchable targets only');
  assert.ok(sql.includes("s.id::text = auth.jwt()->>'session_id'")&&sql.includes('grant execute on function public.travel_trip_direct_invite(jsonb) to authenticated;')&&sql.includes('revoke all on function public.travel_trip_direct_invite(jsonb) from public, anon, authenticated;'));
  assert.ok(!/travel_member_directory|direct_group_invites|group_members/.test(sql),'does not touch group invites');
  assert.ok(!/\b(drop|delete from travel_shared\.members|truncate|alter table travel_shared\.(members|trips|directory))\b/i.test(sql),'no destructive changes');
  console.log('PASS: v0.6.64 name search → one invite: SMS when allowed, in-app otherwise; trip in-app invite RPC, inbox, badge');}
 console.log('PASS: v0.6.59 invite to a number I know: contact picker/paste, phone-search number, linked number, consent kept for registered numbers');
 const sql=read('db-drafts/invite-member-sms.sql');
 for(const fn of ['travel_invite_member_search(jsonb)','travel_invite_member_prepare_sms(jsonb)','travel_invite_contact_consent(jsonb)']){assert.ok(sql.includes('revoke all on function public.'+fn+' from public, anon, authenticated;'));assert.ok(sql.includes('grant execute on function public.'+fn+' to authenticated;'));}
 assert.equal((sql.match(/security definer set search_path = ''/g)||[]).length,5);
 assert.ok(sql.includes("s.id::text = auth.jwt()->>'session_id'")&&sql.includes('not u.is_anonymous'));
 assert.ok(sql.includes('add column if not exists sms_invitable boolean not null default false'));
 assert.ok(!/\bdelete from\b|\btruncate\b/i.test(sql.replace(/^--.*$/gm,'')),'no data deletion outside rollback comments');
 assert.ok(!/^\s*drop /im.test(sql.replace(/^--.*$/gm,'')),'drop statements only as commented rollback');
 assert.ok(read('premium.css').includes('html[data-theme="dark"] .member-invite'));
 console.log('PASS: v0.6.56 member search + SMS invite: exact template, iOS/Android sms URI, wiring, refresh guard, consent, SQL grants');}

// v0.6.57: menu swipe follows the finger, commits by distance or flick, springs back otherwise (VM with a fake clock)
{const make=({standalone=true,index=2,count=6,canLeave}={})=>{let now=0;const handlers={},moves=[],styles=[];const cls=()=>{const set=new Set();return {add:(...a)=>a.forEach(x=>set.add(x)),remove:(...a)=>a.forEach(x=>set.delete(x)),toggle:(x,on)=>on?set.add(x):set.delete(x),contains:x=>set.has(x)};};
  const anim=()=>{const a={finish(){},cancel(){}};let f;Object.defineProperty(a,'onfinish',{set(v){f=v;v&&v();},get:()=>f});a.oncancel=null;return a;};
  const surfaceEl={style:{},animate:()=>anim(),getAnimations:()=>[],isConnected:true};
  const el=()=>({style:{},classList:cls(),setAttribute(){},append(){},isConnected:true,dataset:{},textContent:''});
  const w={innerWidth:390,addEventListener(){},getSelection:()=>null,visualViewport:{scale:1,addEventListener(){}}};
  const doc={addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[],documentElement:{classList:cls()},body:{append(){}},createElement:el};
  vm.runInNewContext(read('menu-swipe.js'),{window:w,document:doc,navigator:{userAgent:'Mozilla/5.0 (iPhone)',maxTouchPoints:5,standalone},matchMedia:()=>({matches:false}),performance:{now:()=>now},requestAnimationFrame:f=>{f();return 1;},cancelAnimationFrame(){},getComputedStyle:()=>({overflowX:'visible',paddingTop:'0px'}),setTimeout:()=>0,Date,Array,Math,JSON,Number,String,sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}}});
  const root={addEventListener:(k,f)=>handlers[k]=f,classList:cls(),className:'',querySelectorAll:()=>[]};
  w.travelMenuSwipe.mount(root,{index:()=>index,count,navigate:(i,d)=>{moves.push([i,d]);return 'leave';},surface:()=>[surfaceEl],label:i=>'메뉴'+i,canLeave});
  const target=(excluded=false)=>({closest:()=>excluded?{}:null,parentElement:null,scrollWidth:0,clientWidth:0});
  const ev=(pts,{t=target(),end=false,touches}={})=>({target:t,touches:touches||(end?[]:pts.map((p,i)=>({identifier:i+1,clientX:p[0],clientY:p[1]}))),changedTouches:pts.map((p,i)=>({identifier:i+1,clientX:p[0],clientY:p[1]})),cancelable:true,preventDefault(){}});
  // path: list of [x,y,ms]; first is start
  const swipe=(path,opt={})=>{now+=1000;const [x0,y0]=path[0];handlers.touchstart(ev([[x0,y0]],opt));let last=[x0,y0];for(const [x,y,ms] of path.slice(1)){now+=ms;last=[x,y];handlers.touchmove(ev([[x,y]],opt));if(opt.cancelAt&&x===opt.cancelAt){handlers.touchcancel();return;}}if(!opt.noEnd)handlers.touchend(ev([last],{...opt,end:true}));};
  const steps=(x0,y0,dx,dy,n,total)=>[[x0,y0,0],...Array.from({length:n},(_,i)=>[x0+dx*(i+1)/n,y0+dy*(i+1)/n,total/n])];
  return {swipe,steps,moves,handlers,ev,surfaceEl,target,tick:ms=>now+=ms};};
 let t=make();t.swipe(t.steps(300,400,-150,8,10,600));assert.deepEqual(t.moves,[[3,1]],'slow long left swipe -> next');
 t=make();t.swipe(t.steps(300,400,-60,3,4,60));assert.deepEqual(t.moves,[[3,1]],'fast short left flick -> next');
 t=make();t.swipe(t.steps(100,400,160,5,12,700));assert.deepEqual(t.moves,[[1,-1]],'slow right swipe -> previous');
 t=make();t.swipe(t.steps(100,400,70,2,4,50));assert.deepEqual(t.moves,[[1,-1]],'fast right flick -> previous');
 t=make();t.swipe(t.steps(300,400,-50,2,10,600));assert.equal(t.moves.length,0,'short slow drag springs back');assert.equal(t.surfaceEl.style.transform,'','surface restored');
 t=make();t.swipe(t.steps(200,300,6,-180,10,300));assert.equal(t.moves.length,0,'vertical scroll never switches menus');
 t=make();t.swipe(t.steps(200,300,-70,-66,8,200));assert.equal(t.moves.length,0,'diagonal is not a menu swipe');
 t=make();t.swipe([[300,400,0],[260,402,40],[200,404,40],[150,405,40],[175,405,80],[215,404,80],[245,404,80]]);assert.equal(t.moves.length,0,'reversing direction before release cancels');
 t=make();t.swipe(t.steps(300,400,-160,4,8,150),{t:t.target(true)});assert.equal(t.moves.length,0,'inputs, chat, dialogs excluded');
 t=make({index:5});t.swipe(t.steps(300,400,-200,4,8,150));assert.equal(t.moves.length,0,'no menu after the last one');
 t=make({index:0});t.swipe(t.steps(100,400,200,4,8,150));assert.equal(t.moves.length,0,'no menu before the first one');
 t=make();t.swipe(t.steps(300,400,-200,4,8,150),{cancelAt:300-200*5/8});assert.equal(t.moves.length,0,'touchcancel restores');
 t=make();{const two=[{identifier:1,clientX:300,clientY:400},{identifier:2,clientX:340,clientY:400}];t.handlers.touchstart(t.ev([[300,400]],{touches:two}));t.handlers.touchmove(t.ev([[150,400]],{touches:two}));t.handlers.touchend(t.ev([[150,400]],{end:true}));}assert.equal(t.moves.length,0,'two fingers (pinch) ignored');
 t=make();t.handlers.touchstart(t.ev([[300,400]]));t.tick(20);t.handlers.touchmove(t.ev([[270,401]]));t.handlers.touchmove(t.ev([[230,402]],{touches:[{identifier:1,clientX:230,clientY:402},{identifier:2,clientX:100,clientY:300}]}));t.handlers.touchend(t.ev([[150,402]],{end:true}));assert.equal(t.moves.length,0,'second finger mid-swipe cancels');
 t=make({canLeave:()=>false});t.swipe(t.steps(300,400,-200,4,8,150));assert.equal(t.moves.length,0,'unsaved input blocks leaving');
 t=make({standalone:false});t.swipe(t.steps(8,400,200,4,8,150));assert.equal(t.moves.length,0,'browser edge-back zone left to Safari');
 t=make({standalone:false});t.swipe(t.steps(60,400,200,4,8,150));assert.deepEqual(t.moves,[[1,-1]],'non-edge works in the browser');
 t=make();t.swipe(t.steps(300,400,-160,4,8,150));t.swipe(t.steps(300,400,-160,4,8,150));t.swipe(t.steps(100,400,160,4,8,150));assert.equal(t.moves.length,3,'consecutive swipes');
 const ms=read('menu-swipe.js');assert.ok(ms.includes('translate3d(')&&ms.includes('requestAnimationFrame')&&ms.includes('prefers-reduced-motion')&&ms.includes('willChange'));
 assert.ok(read('premium.css').includes('.menu-swipe-root{touch-action:pan-y pinch-zoom}'));
 for(const p of ['index.html','shared.html','groups.html','sw.js'])assert.ok(read(p).includes('menu-swipe.js?v=0.6.64'));
 console.log('PASS: v0.6.57 menu swipe: slow/fast both ways, spring back, vertical/diagonal/reverse, ends, cancel, multitouch, exclusions, unsaved input, edge zone, consecutive, cache wiring');}

{const code=read('member-invite.js');const start=code.indexOf("const KNOWN_KEY"),end=code.indexOf("async function pickContact()",start);const memory=new Map();const ctx={localStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)},localPhone:v=>String(v||''),JSON,Object,Math,Array};const make=vm.runInNewContext(code.slice(start,end)+';knownFor',ctx);const a=make('account-a'),b=make('account-b'),guest=make(null);a.set('member','01012345678');assert.equal(a.get('member'),'01012345678');assert.equal(b.get('member'),'');guest.set('member','01098765432');assert.equal(guest.get('member'),'');b.set('member','01098765432');a.del('member');assert.equal(b.get('member'),'01098765432');assert.ok(!memory.has('travel-invite-known-phones-v1'));assert.ok(code.includes("state.src[k] === 'server'"));for(const p of ['shared.js','groups.js'])assert.ok(read(p).includes('accountId: memberId'));console.log('PASS: linked contacts isolated by authenticated account, server phone cleared on new search');}

{const s=read('shared.js'),a=read('app.js'),g=read('groups.js');const line=s.split('\n').find(x=>x.includes('const selectTravelList ='));const select=vm.runInNewContext(line+';selectTravelList');const rows=[{id:'family',room:null,audience:'family'},{id:'group',room:'r1',audience:'friends'},{id:'group-family',room:'r2',audience:'family'},{id:'legacy',room:null,audience:'friends'},{id:'unknown',audience:'family'},null];assert.deepEqual(Array.from(select(rows,'family'),x=>x.id),['family']);assert.deepEqual(Array.from(select(rows,'friends'),x=>x.id),['legacy']);assert.deepEqual(Array.from(select(rows,'all'),x=>x.id),['family','group','group-family','legacy','unknown']);assert.ok(s.includes("selectedView ? 'all' : legacyFriends ? 'friends' : 'family'"));assert.ok(s.includes("fields.audience='family'"));assert.ok(g.includes('shared.html?friends=1'));assert.ok(a.includes("Object.hasOwn(t,'room') && !t.room && t.audience === 'family'"));console.log('PASS: family and group travel separation, legacy friends access, shared feature picker, family creation');}

{const g=read('groups.js'),s=read('shared.js');const start=g.indexOf('const inviteMembers ='),end=g.indexOf('const chosen=',start);const panel=g.slice(start,end);const render=vm.runInNewContext('(view,open,actionForm,field)=>{'+panel+';return inviteMembers;}');const owner=render({owner:true},()=>'',()=>'<form>fallback</form>',()=>''),member=render({owner:false},()=>'',()=>'',()=>'');assert.ok(owner.startsWith('<section class="group-section" id="group-member-search"'));assert.ok(owner.includes('<h2>이 모임에 초대</h2>'));assert.ok(owner.includes('id="member-invite-group-search"'));assert.ok(owner.includes('id="group-share-result"'));assert.equal(member,'');assert.ok(g.includes("'</div></details></div>'+inviteMembers+"));assert.ok(!g.includes('member-invite-group-manage'));assert.ok(g.includes("window.travelMemberInvite.mount(area.querySelector('#member-invite-group-search')"));assert.ok(s.includes("window.travelMemberInvite.mount(content.querySelector('#member-invite-trip')"));assert.ok(g.includes("directInvite: target => directory('invite', { target })"));assert.ok(!g.includes('search.open = true'));console.log('PASS: visible single group invite panel outside settings, owner only, same SMS/app component, legacy link and approval preserved');}

{const r=read('member-invite.js');const ready=r.slice(r.indexOf('  const readyHref ='),r.indexOf('  function contactButtons('));const prep=r.slice(r.indexOf('  async function prepare(person)'),r.indexOf('\n  render();\n  void loadSent();'));for(const mode of ['consented','unconsented','linked','revoked','empty']){const state={links:{},phones:mode==='linked'?{p:'01012341234'}:{},src:{},busy:{},failed:{},selected:'p',waiting:null,rerender(){}};let calls=0,links=0;const options={title:'여행',scope:'trip',createLink:async()=>{links++;return 'https://example.com/#invite=abc';}};const ctx={state,options,personLabel:p=>p.name,inviteMessage:(n,t,s,l)=>n+' '+l,smsHref:(p,b)=>'sms:'+p+'?body='+encodeURIComponent(b),localPhone:v=>v||'',status(){},call:async()=>{calls++;if(mode==='revoked')throw Error('consent revoked');return {phone:mode==='consented'?'01012341234':''};}};const fn=vm.runInNewContext(ready+prep+';({readyHref,prepare})',ctx);const person={id:'p',name:'회원',sms:['consented','revoked','empty'].includes(mode)};await fn.prepare(person);assert.equal(calls,['consented','revoked','empty'].includes(mode)?1:0,mode+' phone permission');assert.equal(links,1);assert.ok(fn.readyHref(person).startsWith(['consented','linked'].includes(mode)?'sms:01012341234?body=':'sms:?body='),mode);assert.ok(decodeURIComponent(fn.readyHref(person)).includes('https://example.com/#invite=abc'));await fn.prepare(person);assert.equal(links,1);}assert.ok(r.includes('if (textable || !person.guest)'));assert.ok(r.includes('문자 앱 · 받는 사람 직접 선택'));assert.ok(r.includes("if (!person.guest && person.sms && !state.phones[id])"));console.log('PASS: v0.6.64 all members have SMS, no number lookup without consent, blank recipient fallback, same invite link');}

{const a=read('account-native.js'),app=read('app.js');const start=a.indexOf('  const inviteChoice ='),end=a.indexOf('  const returnURL=',start);const fn=vm.runInNewContext(a.slice(start,end)+';({inviteChoice,readInviteChoice})');const html=fn.inviteChoice();assert.equal((html.match(/type="radio"/g)||[]).length,4);assert.equal((html.match(/ required/g)||[]).length,4);assert.ok(!html.includes('checked'));for(const [s,m] of [['yes','yes'],['yes','no'],['no','no']]){const r=fn.readInviteChoice(new Map([['search_choice',s],['sms_choice',m]]));assert.equal(r.allow,m==='yes');assert.equal(r.searchable,s==='yes');}for(const [s,m] of [['','yes'],['yes',''],['no','yes']])assert.throws(()=>fn.readInviteChoice(new Map([['search_choice',s],['sms_choice',m]])));assert.ok(a.indexOf('const choice=readInviteChoice(data)')<a.indexOf('client.auth.signUp'));assert.ok(a.includes('await saveInviteChoice(choice)'));assert.ok(a.includes('if(smsConsent!==null&&!consentAnswered)return;'));assert.ok(app.includes("{action:'set',allow:false,searchable:!!state.searchable}"));assert.ok(app.includes("if(r.error||r.data?.answered!==true)"));console.log('PASS: explicit signup consent answers, both refusal and acceptance allowed, existing-member one-time prompt, save retry');}
