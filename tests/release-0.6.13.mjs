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
const shared=read('shared.html'),sw=read('sw.js');for(const name of ['shared-expenses.js','travel-pdf.js','shared-report.js','shared.js']){assert.ok(shared.includes(name+'?v=0.6.39'));assert.ok(sw.includes(name+'?v=0.6.39'));}
assert.ok(read('groups.html').includes('groups.js?v=0.6.39'));assert.ok(sw.includes("const VERSION = 'v0.6.39'"));
console.log('PASS: syntax, 1000 settlement cases, currency rounding, markup escaping, PDF xref structure, cache wiring. Browser, JPEG rendering and live RPC are not tested.');

const app=read('app.js'),sharedJs=read('shared.js'),groups=read('groups.js');
const welcome=app.slice(app.indexOf('function vWelcome()'),app.indexOf('function stepHead'));
assert.ok(welcome.includes('account.html?view=signup'));assert.ok(!welcome.includes('memberLinks()'));assert.ok(!welcome.includes('둘러보기'));assert.ok(!welcome.includes('welcome-intro'));
const noTrip=app.slice(app.indexOf('function vNoTrip'),app.indexOf('let tripTab'));
assert.ok(noTrip.includes('${memberLinks()}'));
for(const view of ['plan','pack','expenses','claims','report']){assert.ok(app.includes('href="shared.html"'));assert.ok(groups.includes("['"+view+"'"));assert.ok(sharedJs.includes(view+':'));}
assert.ok(sharedJs.includes('view='+ "'+selectedView"));assert.ok(app.includes('data-act="localReport"'));assert.ok(read('diary.js').includes('readReportEntry'));
for(const name of ['app.js','diary.js','shared-expenses.js','travel-pdf.js','shared-report.js']){assert.ok(read('index.html').includes(name+'?v=0.6.39'));assert.ok(sw.includes(name+'?v=0.6.39'));}
console.log('PASS: home shortcuts available without local trip, shared view routing and personal PDF wiring (static checks).');

assert.ok(groups.indexOf('진행 중인 모임')<groups.indexOf('새 모임 만들기'));
assert.ok(groups.indexOf('<div id="group-room-details"></div>')<groups.indexOf('<section class="group-chat"'));
for(const name of ['groups.html','shared.html']){assert.ok(read(name).includes('data-page-nav'));assert.ok(read(name).includes('page-nav.js?v=0.6.39'));}
assert.ok(sharedJs.includes('travel_record_trash'));assert.ok(sharedJs.includes('travel_settlement_sms_allowed'));assert.ok(read('shared-expenses.js').includes("form('expense-trash'"));assert.ok(shared.includes('settlement-sms.js?v=0.6.39'));console.log('PASS: group navigation, trash and SMS wiring (static only)');

assert.ok(groups.includes('travel_group_workspace'));assert.ok(groups.includes('room-quick'));assert.ok(groups.includes('room-settings'));assert.ok(!groups.includes('이 모임에 여행 추가'));assert.ok(sharedJs.includes('el.hidden=name!==key'));console.log('PASS: compact group workspace and single-feature routing');

const claim={id:'claim1',sender:'a',sender_label:'A',recipient_label:'B',body:'정산 요청',created_at:'2026-12-06T00:00:00Z',payments:[]};
const claimData={members:people,expenses:[],claims:[claim]};
assert.ok(window.travelExpenseMarkup(claimData,'a').includes('claim-trash'));
assert.ok(!window.travelExpenseMarkup(claimData,'b').includes('claim-trash'));
assert.ok(window.travelExpenseMarkup(claimData,'b',true).includes('claim-trash'));
assert.ok(sharedJs.includes("'claim-trash'"));console.log('PASS: claim deletion controls and trash routing');

assert.ok(read('settlement-sms.js').includes('settlement-sms-dialog'));assert.ok(read('shared.css').includes('.settlement-sms-dialog .sms-fields label'));console.log('PASS: SMS dialog styling connection');

const smsSource=read('settlement-sms.js');assert.ok(!smsSource.includes('data-prepare'));assert.ok(smsSource.includes('void loadPhone()'));assert.ok(smsSource.includes('sms-copy'));console.log('PASS: single SMS action wiring');

assert.ok(app.includes('함께 또 같이 여행'));assert.ok(!app.includes('공유받은 여행'));assert.ok(sharedJs.includes('함께 또 같이 여행'));console.log('PASS: travel label');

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

for(const name of ['index.html','groups.html','shared.html'])assert.ok(read(name).includes('premium.css?v=0.6.39'));assert.ok(sw.includes('premium-landscape.svg'));assert.ok(app.includes('premium-trip-hero'));assert.ok(app.includes('premium-quick'));assert.ok(groups.includes('premium-group-hero'));assert.ok(sharedJs.includes('premium-trip-hero'));assert.ok(read('premium.css').includes('[data-theme="dark"]'));console.log('PASS: premium UI asset and screen wiring (static)');
{const manifest=JSON.parse(read('photos/manifest.json'));const files=Object.values(manifest).flat().map(p=>p.file);assert.equal(files.length,21);for(const f of files){const b=fs.readFileSync(new URL(f,root));assert.ok(b[0]===0xFF&&b[1]===0xD8&&b[2]===0xFF,f+' is JPEG');}
for(const name of ['app.js','sw.js','premium.css','index.html','groups.html','shared.html'])assert.ok(!/\.mp4|<video|video/i.test(read(name)),name+' has no video residue');assert.ok(!app.includes('motionCleanup'));assert.ok(!fs.existsSync(new URL('scripts/prepare-premium-media.py',root)));const css=read('premium.css');assert.ok(css.includes('.photo-stage{'));assert.ok(!/0e291e|183e2d|10271e/.test(css.replace(/\.premium-landscape::before\{[^}]*\}/,'')),'no green tint over photographs');for(const v of ['vWelcome','vHome','vNoTrip'])assert.ok(new RegExp('function '+v+'\\(').test(app));assert.equal((app.match(/class="photo-stage/g)||[]).length,3);console.log('PASS: 21 seasonal photographs present, every selectable photo resolves, full-screen photo stage without colour tint (static)');}

assert.ok(app.includes("if(!memberSession)return '/welcome'"));assert.ok(app.includes("LEGACY_KEY + ':' + accountId"));assert.ok(app.includes('client.auth.getUser()'));assert.ok(read('account-native.js').includes("access.data?.operator===true"));assert.ok(read('diary.js').includes("'travel-diary:' + accountId"));console.log('PASS: member gate, account-scoped storage and server operator menu wiring (static only)');

{const w={};vm.runInNewContext(read('welcome-photos.js'),{window:w,Intl,Date,Math,JSON,Map,Set});const api=w.travelWelcomePhotos;const config=api.normalize(JSON.parse(read('welcome-settings.json')));const map=new Map();const storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};const date=new Date('2026-04-15T00:00:00Z');const picks=Array.from({length:6},()=>api.choose(config,{date,storage,random:()=>0}).id);assert.equal(new Set(picks).size,6);assert.notEqual(api.choose(config,{date,storage,random:()=>0}).id,picks[5]);assert.equal(api.season(new Date('2026-11-30T15:01:00Z')),'winter');const winter=api.choose(config,{date:new Date('2026-12-07'),storage,random:()=>0});assert.ok(winter.id.startsWith('photos/winter-'));assert.notEqual(winter.id,'photos/winter-03.jpg');const daily={...config,mode:'daily'};assert.equal(api.choose(daily,{date,storage}).id,api.choose(daily,{date,storage}).id);assert.equal(api.choose({...config,mode:'fixed',fixed:'photos/spring-01.jpg'},{date,storage}).id,'photos/spring-01.jpg');assert.ok(config.credit);assert.ok(config.noRepeat);assert.ok(read('operator.js').includes('if (access.operator)'));assert.ok(read('welcome-manager.js').includes("status.data?.operator!==true"));assert.ok(read('index.html').includes('welcome-photos.js?v=0.6.39'));assert.ok(sw.includes('welcome-settings.json'));new vm.Script(read('welcome-manager.js'));console.log('PASS: Seoul season, full seasonal cycle, daily/fixed settings, operator editor wiring');}

assert.ok(app.includes('preloadedPhotos=new Map()'));assert.ok(app.includes('insertBefore(template.content,previousTabs)'));assert.ok(app.includes('node.matches(\'.photo-stage\')'));assert.ok(app.includes('prefers-reduced-motion: reduce'));assert.ok(read('premium.css').includes('.photo-stage>.photo-media{background:#2b2f2c}'));console.log('PASS: menu navigation reuse, photo preload, reduced-motion wiring (static only)');

{const src=app.slice(app.indexOf('function vFeatureEmpty('),app.indexOf('// ---------- 내 여행 ----------'));const run=vm.runInNewContext('('+src.trim()+')',{archivedTrips:()=>[{id:'test',dest:'서울',completedAt:'2026-12-06',end:'2026-12-06'}],dateRange:()=> '2026.12.06',svg:()=>'',art:()=>'',mobileMaps:false,naverAppURL:()=> 'nmap://map?appname=test',esc:x=>String(x),memberLinks:()=>'<a>내 모임</a>',tabs:x=>'<nav>'+x+'</nav>'});for(const [key,title] of [['trip','내 여행'],['kit','생존 키트'],['money','경비']]){const html=run(key);assert.ok(html.includes('<h1>'+title+'</h1>'));assert.ok(!html.includes('photo-stage'));assert.ok(!html.includes('NEXT JOURNEY'));assert.ok(html.includes('feature-'+key));}assert.ok(run('trip').includes('openArchive'));assert.ok(run('money').includes('archiveMoney'));assert.ok(run('kit').includes('tel:1330'));assert.ok(app.includes("if(active!=='home')return vFeatureEmpty(active)"));assert.ok(app.includes("scope:'home'"));console.log('PASS: actual empty-state rendering per menu and archive actions');}

assert.ok(welcome.includes('welcome-brand.svg?v=0.6.39'));assert.ok(welcome.includes('이청(以聽)'));assert.ok(!welcome.includes('class="app-header"'));assert.ok(welcome.includes('href="account.html"'));assert.ok(welcome.includes('cinematicLayer("welcome")'));assert.ok(sw.includes('welcome-brand.svg?v=0.6.39'));assert.ok(fs.existsSync(new URL('welcome-brand.svg',root)));console.log('PASS: refined welcome brand, links, seasonal image and cache wiring');

assert.ok(welcome.includes('class="welcome-copy"'));assert.ok(welcome.includes('class="welcome-brand-icon"'));assert.ok(read('premium.css').includes('.welcome-copy::before'));assert.ok(read('premium.css').includes('rgba(12,19,22,.79)'));console.log('PASS: localized welcome text contrast and retained icon (static wiring)');

{const icons=read('journey-icons.svg');for(const k of ['home','trip','kit','money','diary','my'])assert.ok(icons.includes('id="'+k+'"'));assert.ok(app.includes('class="tab-art"'));assert.ok(app.includes('class="journey-tile group-tile"'));assert.ok(app.includes('class="row account-profile journey-profile"'));assert.ok(app.includes('data-operator-link'));assert.ok(sw.includes('journey-icons.svg?v=0.6.39'));assert.ok(sw.includes('journey-scene.svg'));assert.ok(read('diary.js').includes('diary-photo-prompt'));assert.ok(read('premium.css').includes('.tabs a.on::after'));console.log('PASS: six-menu shared art and original action/cache wiring');}

{const src=app.slice(app.indexOf('function vFeatureEmpty('),app.indexOf('// ---------- 내 여행 ----------'));const run=vm.runInNewContext('('+src.trim()+')',{archivedTrips:()=>[],dateRange:()=>'',svg:()=>'',art:k=>'<svg data-art="'+k+'"></svg>',esc:String,mobileMaps:false,naverAppURL:()=> 'nmap://map?appname=test',memberLinks:()=>'',tabs:()=>''});for(const k of ['trip','money','kit']){const html=run(k);assert.ok(!html.includes('${art('),k+' must not expose template source');if(k!=='kit')assert.ok(html.includes('data-art="archive"'));}const my=app.slice(app.indexOf('function vMy()'),app.indexOf('function vMy()')+6500);assert.ok(!my.includes("'<div class=\"card empty illustrated-empty\">"));assert.ok(read('diary.js').includes('diary-camera.jpg?v=0.6.39'));const jpg=fs.readFileSync(new URL('diary-camera.jpg',root));assert.equal(jpg[0],255);assert.equal(jpg[1],216);assert.ok(sw.includes('diary-camera.jpg?v=0.6.39'));console.log('PASS: zero-archive rendering, literal template regression and actual camera JPEG asset');}

{const source=read('diary.js');const fn=source.slice(source.indexOf('function removeDraftPhoto('),source.indexOf('function editor(draft)'));let released=0;const remove=vm.runInNewContext('('+fn.trim()+')',{releasePreview:()=>released++});const original={photo:{id:1},lines:['여행 기록'],place:'전주',align:'center',font:'serif'};const draft={...original,lines:[...original.lines]};assert.equal(remove(draft),true);assert.equal(draft.photo,null);assert.equal(draft.lines[0],'여행 기록');assert.equal(draft.place,'전주');assert.equal(draft.align,'center');assert.equal(draft.font,'serif');assert.ok(original.photo);assert.equal(released,1);assert.equal(remove(draft),false);assert.equal(remove({...original,busy:true}),false);assert.equal(released,1);assert.ok(source.includes('data-diary="remove-photo"'));assert.ok(source.includes("if (action === 'remove-photo')"));assert.ok(source.includes('if (!draft.photo)'));assert.ok(source.includes('if (action === \'cancel\')'));console.log('PASS: draft photo removal preserves writing, metadata, and saved entry; busy guard and replacement requirement');}

{const src=app.slice(app.indexOf('function vFeatureEmpty('),app.indexOf('// ---------- 내 여행 ----------'));for(const mobileMaps of [true,false]){const run=vm.runInNewContext('('+src.trim()+')',{archivedTrips:()=>[],svg:()=>'',art:()=>'',esc:String,mobileMaps,naverAppURL:()=> 'nmap://map?appname=test',memberLinks:()=>'',tabs:()=>''});const html=run('kit');assert.ok(html.includes(mobileMaps?'href="nmap://map?appname=test" data-naver-launch':'href="https://map.naver.com/" target="_blank"'));}assert.ok(app.includes("if(document.hidden)cleanup()"));console.log('PASS: survival kit mobile app deep link, desktop web link and visibility fallback wiring');}

{for(const mode of ['success','fallback','failure']){let clicked,selected=0;const button={addEventListener:(k,f)=>clicked=f},input={value:'https://example.com/#invite=test',focus(){},select(){selected++},setSelectionRange(){}},status={dataset:{}};const w={};vm.runInNewContext(read('invite-copy.js'),{window:w,navigator:{clipboard:{writeText:async value=>{assert.equal(value,input.value);if(mode!=='success')throw Error('denied')}}},document:{execCommand:()=>mode==='fallback'}});w.bindTravelInviteCopy(button,input,status);await clicked();assert.equal(status.dataset.state,mode==='failure'?'failure':'success');assert.equal(button.textContent,mode==='failure'?'다시 복사':'✓ 복사 완료');assert.equal(button.disabled,false);if(mode!=='success')assert.ok(selected>0);}for(const name of ['shared','groups']){assert.ok(read(name+'.html').includes('invite-copy.js?v=0.6.39'));assert.ok(read(name+'.js').includes('window.bindTravelInviteCopy'));}assert.ok(sw.includes('invite-copy.js?v=0.6.39'));console.log('PASS: clipboard success, legacy fallback, explicit failure and both invitation screens');}

{const source=read('shared.js');const fn=source.slice(source.indexOf('function reorderSharedTripSections('),source.indexOf('async function showList()'));const reorder=vm.runInNewContext('('+fn.trim()+')');const create={id:'create',draft:'입력 중인 이름'},current={id:'current'},storage={id:'storage'};const children=[create,current,storage];const parent={insertBefore(a,b){children.splice(children.indexOf(a),1);children.splice(children.indexOf(b),0,a);}};for(const n of children){n.parentNode=parent;Object.defineProperty(n,'nextElementSibling',{get:()=>children[children.indexOf(n)+1]});}const root={querySelector:s=>s==='#shared-create-panel'?create:s==='#shared-current-panel'?current:null};for(const has of [false,true,true,false,true,false]){reorder(root,has);assert.equal(children[0],has?current:create);assert.equal(children[1],has?create:current);assert.equal(children[2],storage);assert.equal(create.draft,'입력 중인 이름');}reorder({querySelector:()=>null},true);assert.ok(source.includes('reorderSharedTripSections(content,ongoing.length>0)'));assert.ok(source.includes('completionButtons().forEach'));assert.ok(source.includes('id="shared-archive-list"'));console.log('PASS: shared trip section order switches with ongoing trips, preserves draft node and storage position');}

{const s=read('shared.js');const fn=s.slice(s.indexOf('function coverMarkup('),s.indexOf('function bindCover('));const render=vm.runInNewContext('('+fn.trim()+')');assert.equal(render(null),'');assert.ok(render({owner:true}).includes('사진 추가'));assert.ok(render({owner:true,photo:'data:image/jpeg;base64,AAAA'}).includes('사진 삭제'));assert.ok(!render({owner:false,photo:'data:image/jpeg;base64,AAAA'}).includes('사진 삭제'));assert.ok(!render({photo:'https://example.com/a'}).includes('<img'));assert.ok(s.includes("coverRpc('get')"));console.log('PASS: shared cover owner controls, read-only member, safe image markup');}

{const s=read('shared.js'),css=read('premium.css');assert.ok(s.includes("hero.insertAdjacentHTML('beforeend',coverMarkup(cover))"));assert.ok(s.includes("+'</p>'+coverMarkup(cover)+'</section><p class=\"trip-cover-status\""));assert.ok(css.includes('margin-top:auto;margin-bottom:0'));assert.ok(css.includes('transparent 58%'));assert.ok(css.includes('filter:none;opacity:1'));console.log('PASS: shared cover controls follow title and stay at bottom after updates; lighter photo overlay');}

{const s=read('shared.js'),css=read('premium.css');const fn=s.slice(s.indexOf('function sharedTripDateLabel('),s.indexOf('function renderTrip(view)'));const label=vm.runInNewContext('('+fn.trim()+')');const plan=day=>({kind:'plan',day});assert.equal(label([],null),'여행 날짜 미설정');assert.equal(label([], '2027-01-03'),'종료일 2027.01.03');assert.equal(label([plan('2027-01-01')]),'2027.01.01');assert.equal(label([plan('2027-01-03'),plan('2027-01-01'),{kind:'pack',day:'2026-01-01'}]),'2027.01.01 ~ 2027.01.03');assert.equal(label([plan('2027-01-01')],'2027-01-04'),'2027.01.01 ~ 2027.01.04');assert.equal(label([plan('2027-02-30')]),'여행 날짜 미설정');assert.ok(css.includes('grid-auto-columns:minmax(0,1fr)'));assert.ok(css.includes('min-width:0!important'));assert.ok(s.includes('sharedTripDateLabel(view.items,completion?.planned_end)'));console.log('PASS: travel dates and fixed one-row cover controls');}
