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
const shared=read('shared.html'),sw=read('sw.js');for(const name of ['shared-expenses.js','travel-pdf.js','shared-report.js','shared.js']){assert.ok(shared.includes(name+'?v=0.6.84'));assert.ok(sw.includes(name+'?v=0.6.84'));}
assert.ok(read('groups.html').includes('groups.js?v=0.6.84'));assert.ok(sw.includes("const VERSION = 'v0.6.84-nav1'"));
console.log('PASS: syntax, 1000 settlement cases, currency rounding, markup escaping, PDF xref structure, cache wiring. Browser, JPEG rendering and live RPC are not tested.');

const app=read('app.js'),sharedJs=read('shared.js'),groups=read('groups.js');
const welcome=app.slice(app.indexOf('function vWelcome()'),app.indexOf('function stepHead'));
assert.ok(welcome.includes('account.html?view=signup'));assert.ok(!welcome.includes('memberLinks()'));assert.ok(!welcome.includes('둘러보기'));assert.ok(!welcome.includes('welcome-intro'));
const noTrip=app.slice(app.indexOf('function vNoTrip'),app.indexOf('let tripTab'));
assert.ok(noTrip.includes('${sharedNowSlot}'));assert.ok(!app.includes('memberLinks'));
for(const view of ['plan','pack','expenses','claims','report']){assert.ok(app.includes('href="shared.html"'));assert.ok(groups.includes("['"+view+"'"));assert.ok(sharedJs.includes(view+':'));}
assert.ok(sharedJs.includes('view='+ "'+selectedView"));assert.ok(app.includes('data-act="localReport"'));assert.ok(read('diary.js').includes('readReportEntry'));
for(const name of ['app.js','diary.js','shared-expenses.js','travel-pdf.js','shared-report.js']){assert.ok(read('index.html').includes(name+'?v=0.6.84'));assert.ok(sw.includes(name+'?v=0.6.84'));}
console.log('PASS: home shortcuts available without local trip, shared view routing and personal PDF wiring (static checks).');

assert.ok(groups.indexOf('진행 중인 모임')<groups.indexOf('새 모임 만들기'));
assert.ok(groups.indexOf('<div id="group-room-details"></div>')<groups.indexOf('<section class="group-chat"'));
for(const name of ['groups.html','shared.html']){assert.ok(read(name).includes('data-page-nav'));assert.ok(read(name).includes('page-nav.js?v=0.6.84'));}
assert.ok(sharedJs.includes('travel_record_trash'));assert.ok(sharedJs.includes('travel_settlement_sms_allowed'));assert.ok(read('shared-expenses.js').includes("form('expense-trash'"));assert.ok(shared.includes('settlement-sms.js?v=0.6.84'));console.log('PASS: group navigation, trash and SMS wiring (static only)');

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

assert.ok(groups.includes('travel_group_completion'));assert.ok(groups.includes('href="./#/past?tab=groups"')&&groups.includes('id="archive-count"'),'group archive moved to 지난 여행 › 길동무');assert.ok(read('past-trips.js').includes("call('travel_group_completion', { action: 'list' })"),'지난 여행 reads group completion');assert.ok(groups.includes('data-group-completion'));assert.ok(groups.includes('!completion?.completed_at'));console.log('PASS: group archive wiring');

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

for(const name of ['index.html','groups.html','shared.html'])assert.ok(read(name).includes('premium.css?v=0.6.84'));assert.ok(sw.includes('premium-landscape.svg'));assert.ok(app.includes('premium-trip-hero'));assert.ok(app.includes('trip-subnav'));assert.ok(groups.includes('premium-group-hero'));assert.ok(sharedJs.includes('premium-trip-hero'));assert.ok(read('premium.css').includes('[data-theme="dark"]'));console.log('PASS: premium UI asset and screen wiring (static)');
{const manifest=JSON.parse(read('photos/manifest.json'));const files=Object.values(manifest).flat().map(p=>p.file);assert.equal(files.length,29);for(const f of files){const b=fs.readFileSync(new URL(f,root));assert.ok(b[0]===0xFF&&b[1]===0xD8&&b[2]===0xFF,f+' is JPEG');}
for(const name of ['app.js','sw.js','premium.css','index.html','groups.html','shared.html'])assert.ok(!/\.mp4|<video|video/i.test(read(name)),name+' has no video residue');assert.ok(!app.includes('motionCleanup'));assert.ok(!fs.existsSync(new URL('scripts/prepare-premium-media.py',root)));const css=read('premium.css');assert.ok(css.includes('.photo-stage{'));assert.ok(!/0e291e|183e2d|10271e/.test(css.replace(/\.premium-landscape::before\{[^}]*\}/,'')),'no green tint over photographs');for(const v of ['vWelcome','vHome','vNoTrip'])assert.ok(new RegExp('function '+v+'\\(').test(app));assert.equal((app.match(/class="photo-stage/g)||[]).length,3);console.log('PASS: 21 seasonal photographs present, every selectable photo resolves, full-screen photo stage without colour tint (static)');}

assert.ok(app.includes("if(!memberSession)return '/welcome'"));assert.ok(app.includes("LEGACY_KEY + ':' + accountId"));assert.ok(app.includes('client.auth.getUser()'));assert.ok(read('account-native.js').includes("access.data?.operator===true"));assert.ok(read('diary.js').includes("'travel-diary:' + accountId"));console.log('PASS: member gate, account-scoped storage and server operator menu wiring (static only)');

{const w={};vm.runInNewContext(read('welcome-photos.js'),{window:w,Intl,Date,Math,JSON,Map,Set});const api=w.travelWelcomePhotos;const config=api.normalize(JSON.parse(read('welcome-settings.json')));const map=new Map();const storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};const date=new Date('2026-04-15T00:00:00Z');const picks=Array.from({length:6},()=>api.choose(config,{date,storage,random:()=>0}).id);assert.equal(new Set(picks).size,6);assert.notEqual(api.choose(config,{date,storage,random:()=>0}).id,picks[5]);assert.equal(api.season(new Date('2026-11-30T15:01:00Z')),'winter');const winter=api.choose(config,{date:new Date('2026-12-07'),storage,random:()=>0});assert.ok(winter.id.startsWith('photos/winter-'));assert.notEqual(winter.id,'photos/winter-03.jpg');const daily={...config,mode:'daily'};assert.equal(api.choose(daily,{date,storage}).id,api.choose(daily,{date,storage}).id);assert.equal(api.choose({...config,mode:'fixed',fixed:'photos/spring-01.jpg'},{date,storage}).id,'photos/spring-01.jpg');assert.ok(config.credit);assert.ok(config.noRepeat);assert.ok(read('operator.js').includes('if (access.operator)'));assert.ok(read('welcome-manager.js').includes("status.data?.operator!==true"));assert.ok(read('index.html').includes('welcome-photos.js?v=0.6.84'));assert.ok(sw.includes('welcome-settings.json'));new vm.Script(read('welcome-manager.js'));console.log('PASS: Seoul season, full seasonal cycle, daily/fixed settings, operator editor wiring');}

assert.ok(app.includes('preloadedPhotos=new Map()'));assert.ok(app.includes('insertBefore(template.content,previousTabs)'));assert.ok(app.includes('node.matches(\'.photo-stage\')'));assert.ok(app.includes('prefers-reduced-motion: reduce'));assert.ok(read('premium.css').includes('.photo-stage>.photo-media{background:#2b2f2c}'));console.log('PASS: menu navigation reuse, photo preload, reduced-motion wiring (static only)');

{const pastLinkSrc=app.slice(app.indexOf('const pastLink = '),app.indexOf('\n',app.indexOf('const pastLink = ')));const src=app.slice(app.indexOf('function vFeatureEmpty('),app.indexOf('// ---------- 내 여행 ----------'));const run=vm.runInNewContext(pastLinkSrc+';('+src.trim()+')',{telephoneURL:v=>'tel:'+String(v).replace(/[^0-9+]/g,''),D:{consular:'+82-2-3210-0404'},archivedTrips:()=>[{id:'test',dest:'서울',completedAt:'2026-12-06',end:'2026-12-06'}],dateRange:()=> '2026.12.06',svg:()=>'',art:()=>'',mobileMaps:false,naverAppURL:()=> 'nmap://map?appname=test',esc:x=>String(x),tripNav:()=>'<nav class="trip-subnav"></nav>',tabs:x=>'<nav>'+x+'</nav>'});for(const [key,title] of [['trip','내 여행'],['kit','생존 키트'],['money','경비']]){const html=run(key);assert.ok(html.includes('<h1>'+title+'</h1>'));assert.ok(!html.includes('photo-stage'));assert.ok(!html.includes('NEXT JOURNEY'));assert.ok(html.includes('feature-'+key));}assert.ok(run('trip').includes('href="#/past"')&&!run('trip').includes('openArchive'),'empty 내 여행 shows current trips only; completed ones via 지난 여행');assert.ok(run('money').includes('href="#/past?tab=mine"')&&!run('money').includes('archiveMoney'),'completed expenses via 지난 여행');{const kit=run('kit');assert.ok(kit.includes('tel:1330'));for(const k of ['일반 생존 키트','tel:112','tel:119','tel:+82232100404','여행 필수 앱','길찾기','해외안전여행','여행지 맞춤 준비물','href="#/past?tab=mine"'])assert.ok(kit.includes(k),'kit without a current trip: '+k);}assert.ok(app.includes("if(active!=='home')return vFeatureEmpty(active)"));assert.ok(app.includes("scope:'home'"));console.log('PASS: actual empty-state rendering per menu and archive actions');}

assert.ok(welcome.includes('welcome-brand.svg?v=0.6.84'));assert.ok(welcome.includes('이청(以聽)'));assert.ok(!welcome.includes('class="app-header"'));assert.ok(welcome.includes('href="account.html"'));assert.ok(welcome.includes('cinematicLayer("welcome")'));assert.ok(sw.includes('welcome-brand.svg?v=0.6.84'));assert.ok(fs.existsSync(new URL('welcome-brand.svg',root)));console.log('PASS: refined welcome brand, links, seasonal image and cache wiring');

assert.ok(welcome.includes('class="welcome-copy"'));assert.ok(welcome.includes('class="welcome-brand-icon"'));assert.ok(read('premium.css').includes('.welcome-copy::before'));assert.ok(read('premium.css').includes('rgba(12,19,22,.79)'));console.log('PASS: localized welcome text contrast and retained icon (static wiring)');

{const icons=read('journey-icons.svg');for(const k of ['home','trip','kit','money','diary','my'])assert.ok(icons.includes('id="'+k+'"'));assert.ok(app.includes('class="tab-art"'));assert.ok(app.includes('class="trip-subnav"'));assert.ok(app.includes('class="row account-profile journey-profile"'));assert.ok(app.includes('data-operator-link'));assert.ok(sw.includes('journey-icons.svg?v=0.6.84'));assert.ok(sw.includes('journey-scene.svg'));assert.ok(read('diary.js').includes('diary-photo-prompt'));assert.ok(read('premium.css').includes('.tabs a.on::after'));console.log('PASS: six-menu shared art and original action/cache wiring');}

{const pastLinkSrc=app.slice(app.indexOf('const pastLink = '),app.indexOf('\n',app.indexOf('const pastLink = ')));const src=app.slice(app.indexOf('function vFeatureEmpty('),app.indexOf('// ---------- 내 여행 ----------'));const run=vm.runInNewContext(pastLinkSrc+';('+src.trim()+')',{telephoneURL:v=>'tel:'+String(v).replace(/[^0-9+]/g,''),D:{consular:'+82-2-3210-0404'},archivedTrips:()=>[],dateRange:()=>'',svg:()=>'',art:k=>'<svg data-art="'+k+'"></svg>',esc:String,mobileMaps:false,naverAppURL:()=> 'nmap://map?appname=test',tripNav:()=>'',tabs:()=>''});for(const k of ['trip','money','kit']){const html=run(k);assert.ok(!html.includes('${art('),k+' must not expose template source');if(k!=='kit')assert.ok(html.includes('data-art="archive"'));}const my=app.slice(app.indexOf('function vMy()'),app.indexOf('function vMy()')+6500);assert.ok(!my.includes("'<div class=\"card empty illustrated-empty\">"));assert.ok(read('diary.js').includes('diary-camera.jpg?v=0.6.84'));const jpg=fs.readFileSync(new URL('diary-camera.jpg',root));assert.equal(jpg[0],255);assert.equal(jpg[1],216);assert.ok(sw.includes('diary-camera.jpg?v=0.6.84'));console.log('PASS: zero-archive rendering, literal template regression and actual camera JPEG asset');}

{const source=read('diary.js');const fn=source.slice(source.indexOf('function removeDraftPhoto('),source.indexOf('function editor(draft)'));let released=0;const remove=vm.runInNewContext('('+fn.trim()+')',{releasePreview:()=>released++});const original={photo:{id:1},lines:['여행 기록'],place:'전주',align:'center',font:'serif'};const draft={...original,lines:[...original.lines]};assert.equal(remove(draft),true);assert.equal(draft.photo,null);assert.equal(draft.lines[0],'여행 기록');assert.equal(draft.place,'전주');assert.equal(draft.align,'center');assert.equal(draft.font,'serif');assert.ok(original.photo);assert.equal(released,1);assert.equal(remove(draft),false);assert.equal(remove({...original,busy:true}),false);assert.equal(released,1);assert.ok(source.includes('data-diary="remove-photo"'));assert.ok(source.includes("if (action === 'remove-photo')"));assert.ok(source.includes('if (!draft.photo)'));assert.ok(source.includes('if (action === \'cancel\')'));console.log('PASS: draft photo removal preserves writing, metadata, and saved entry; busy guard and replacement requirement');}

{const pastLinkSrc=app.slice(app.indexOf('const pastLink = '),app.indexOf('\n',app.indexOf('const pastLink = ')));const src=app.slice(app.indexOf('function vFeatureEmpty('),app.indexOf('// ---------- 내 여행 ----------'));for(const mobileMaps of [true,false]){const run=vm.runInNewContext(pastLinkSrc+';('+src.trim()+')',{telephoneURL:v=>'tel:'+v,D:{consular:'+82-2-3210-0404'},archivedTrips:()=>[],svg:()=>'',art:()=>'',esc:String,mobileMaps,naverAppURL:()=> 'nmap://map?appname=test',tripNav:()=>'',tabs:()=>''});const html=run('kit');assert.ok(html.includes(mobileMaps?'href="nmap://map?appname=test" data-naver-launch':'href="https://map.naver.com/" target="_blank"'));}assert.ok(app.includes("if(document.hidden)cleanup()"));console.log('PASS: survival kit mobile app deep link, desktop web link and visibility fallback wiring');}

{for(const mode of ['success','fallback','failure']){let clicked,selected=0;const button={addEventListener:(k,f)=>clicked=f},input={value:'https://example.com/#invite=test',focus(){},select(){selected++},setSelectionRange(){}},status={dataset:{}};const w={};vm.runInNewContext(read('invite-copy.js'),{window:w,navigator:{clipboard:{writeText:async value=>{assert.equal(value,input.value);if(mode!=='success')throw Error('denied')}}},document:{execCommand:()=>mode==='fallback'}});w.bindTravelInviteCopy(button,input,status);await clicked();assert.equal(status.dataset.state,mode==='failure'?'failure':'success');assert.equal(button.textContent,mode==='failure'?'다시 복사':'✓ 복사 완료');assert.equal(button.disabled,false);if(mode!=='success')assert.ok(selected>0);}for(const name of ['shared','groups']){assert.ok(read(name+'.html').includes('invite-copy.js?v=0.6.84'));assert.ok(read(name+'.js').includes('window.bindTravelInviteCopy'));}assert.ok(sw.includes('invite-copy.js?v=0.6.84'));console.log('PASS: clipboard success, legacy fallback, explicit failure and both invitation screens');}

{const source=read('shared.js');const fn=source.slice(source.indexOf('function reorderSharedTripSections('),source.indexOf('async function showList()'));const reorder=vm.runInNewContext('('+fn.trim()+')');const create={id:'create',draft:'입력 중인 이름'},current={id:'current'},storage={id:'storage'};const children=[create,current,storage];const parent={insertBefore(a,b){children.splice(children.indexOf(a),1);children.splice(children.indexOf(b),0,a);}};for(const n of children){n.parentNode=parent;Object.defineProperty(n,'nextElementSibling',{get:()=>children[children.indexOf(n)+1]});}const root={querySelector:s=>s==='#shared-create-panel'?create:s==='#shared-current-panel'?current:null};for(const has of [false,true,true,false,true,false]){reorder(root,has);assert.equal(children[0],has?current:create);assert.equal(children[1],has?create:current);assert.equal(children[2],storage);assert.equal(create.draft,'입력 중인 이름');}reorder({querySelector:()=>null},true);assert.ok(source.includes('reorderSharedTripSections(content,ongoing.length>0)'));assert.ok(source.includes('completionButtons().forEach'));assert.ok(source.includes('<section id="shared-storage-panel"><a class="btn line past-link" id="shared-past-link" href="./#/past?tab=shared">'),'storage panel keeps its place; completed trips open in 지난 여행');console.log('PASS: shared trip section order switches with ongoing trips, preserves draft node and storage position');}

{const s=read('shared.js');const fn=s.slice(s.indexOf('function coverMarkup('),s.indexOf('function bindCover('));
 // v0.6.82: coverMarkup이 쓰는 도우미(coverSrc·hasCover)와 escape를 함께 넣어 실행한다. photoInfo가 없으면 기존 base64 규칙 그대로.
 const helpers=s.slice(s.indexOf('const coverSrc='),s.indexOf('async function coverRpc('));const esc=s.slice(s.indexOf('const escape = '),s.indexOf('const dateOnly'));
 const sandbox={photoInfo:null,photoUrls:{}};const render=vm.runInNewContext(esc+helpers+';('+fn.trim()+')',sandbox);assert.equal(render(null),'');assert.ok(render({owner:true}).includes('사진 추가'));assert.ok(render({owner:true,photo:'data:image/jpeg;base64,AAAA'}).includes('사진 삭제'));assert.ok(!render({owner:false,photo:'data:image/jpeg;base64,AAAA'}).includes('사진 삭제'));assert.ok(!render({photo:'https://example.com/a'}).includes('<img'));assert.ok(s.includes("coverRpc('get')"));
 sandbox.photoInfo={cover:{path:'trip/x/cover/y.jpg'}};sandbox.photoUrls={'trip/x/cover/y.jpg':'https://p.supabase.co/storage/v1/object/sign/trip-photos/trip/x/cover/y.jpg?token=a&b'};
 assert.ok(render({owner:true}).includes('src="https://p.supabase.co/storage/v1/object/sign/trip-photos/trip/x/cover/y.jpg?token=a&amp;b"')&&render({owner:true}).includes('사진 삭제'),'storage cover shown (escaped) with owner controls');
 sandbox.photoUrls={};assert.ok(!render({owner:true}).includes('<img')&&render({owner:true}).includes('사진 변경'),'storage path without a signed URL: no image but still treated as having a cover');
 sandbox.photoInfo=null;console.log('PASS: shared cover owner controls, read-only member, safe image markup');}

{const s=read('shared.js'),css=read('premium.css');assert.ok(s.includes("hero.insertAdjacentHTML('beforeend',coverMarkup(cover))"));assert.ok(s.includes("</p>'+coverMarkup(cover)+'</section><p class=\"trip-cover-status\""));assert.ok(css.includes('margin-top:auto;margin-bottom:0'));assert.ok(css.includes('transparent 58%'));assert.ok(css.includes('filter:none;opacity:1'));console.log('PASS: shared cover controls follow title and stay at bottom after updates; lighter photo overlay');}

{const s=read('shared.js'),css=read('premium.css');const fn=s.slice(s.indexOf('function sharedTripDateLabel('),s.indexOf('function participantMarkup(view)'));const label=vm.runInNewContext('('+fn.trim()+')');const plan=day=>({kind:'plan',day});assert.equal(label([],null),'여행 날짜 미설정');assert.equal(label([], '2027-01-03'),'종료일 2027.01.03');assert.equal(label([plan('2027-01-01')]),'2027.01.01');assert.equal(label([plan('2027-01-03'),plan('2027-01-01'),{kind:'pack',day:'2026-01-01'}]),'2027.01.01 ~ 2027.01.03');assert.equal(label([plan('2027-01-01')],'2027-01-04'),'2027.01.01 ~ 2027.01.04');assert.equal(label([plan('2027-02-30')]),'여행 날짜 미설정');assert.ok(css.includes('grid-auto-columns:minmax(0,1fr)'));assert.ok(css.includes('min-width:0!important'));assert.ok(s.includes('sharedTripDateLabel(view.items,completion?.planned_end)'));console.log('PASS: travel dates and fixed one-row cover controls');}

{const s=read('shared.js');const fn=s.slice(s.indexOf('function validPeriod('),s.indexOf('function periodFields('));const ctx=vm.createContext({});vm.runInContext(fn,ctx);assert.equal(ctx.validPeriod('2027-02-30','2027-03-01'),false);assert.equal(ctx.validPeriod('2027-01-03','2027-01-01'),false);assert.equal(ctx.periodLabel('2027-01-01','2027-01-01'),'2027.01.01 · 당일 여행');assert.equal(ctx.periodLabel('2027-01-01','2027-01-03'),'2027.01.01 ~ 2027.01.03 · 2박 3일');assert.ok(s.includes("periodRpc('save',createPeriod,result.id)"));assert.ok(s.includes('periodPanel(view) + completionMarkup()'));assert.ok(s.includes("saved?'':' open'"));assert.ok(s.includes('기존 일정 날짜는 그대로 유지됩니다.'));console.log('PASS: shared trip period validation, duration, editable panel and creation wiring');}

{const s=read('groups.js');const fn=s.slice(s.indexOf('function groupCoverMarkup('),s.indexOf('function readGroupCover('));const esc=s.slice(s.indexOf('const escape = '),s.indexOf('const timeFormat'));
 // v0.6.82: 서버(Storage) 경로가 없으면(groupCoverPath=null) 기존 이 기기 사진 규칙 그대로
 const sandbox={groupCoverPath:null,groupCoverUrl:'',groupCoverDeleted:false};const render=vm.runInNewContext(esc+';('+fn.trim()+')',sandbox);assert.ok(render('').includes('사진 첨부'));assert.ok(!render('').includes('사진 삭제'));assert.ok(render('data:image/jpeg;base64,AAAA').includes('사진 삭제'));assert.ok(!render('https://example.com/a').includes('<img'));assert.ok(s.includes("groupCoverKey='travel-my-groups-cover:'+data.user.id"));assert.ok(s.includes("hero.insertAdjacentHTML('beforeend',groupCoverMarkup(readGroupCover()))"));
 sandbox.groupCoverPath='u/group-cover/x.jpg';sandbox.groupCoverUrl='https://p.supabase.co/x?token=1&2';assert.ok(render('').includes('src="https://p.supabase.co/x?token=1&amp;2"')&&render('').includes('사진 삭제'),'server cover wins over the device copy');
 sandbox.groupCoverUrl='';assert.ok(!render('data:image/jpeg;base64,AAAA').includes('<img')&&render('').includes('사진 변경'),'server path without signed URL: no stale device image, still a cover');
 sandbox.groupCoverPath=null;sandbox.groupCoverDeleted=true;assert.ok(!render('data:image/jpeg;base64,AAAA').includes('<img'),'deleted server cover suppresses stale device copy');console.log('PASS: personal group list cover markup, account key and replacement wiring');}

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

// v0.6.54: restore the silver suitcase installation artwork
{const fs=await import('node:fs');const png=f=>{const b=fs.readFileSync(new URL('../'+f,import.meta.url));assert.equal(b.toString('latin1',1,4),'PNG',f+' is PNG');return {w:b.readUInt32BE(16),h:b.readUInt32BE(20),type:b[25],size:b.length,b}};
 for(const [f,s] of [['apple-touch-icon.png',180],['icon-192.png',192],['icon-512.png',512],['icon-1024.png',1024],['icon-maskable-512.png',512]]){const p=png(f);assert.equal(p.w,s,f);assert.equal(p.h,s,f);assert.equal(p.type,2,f+' is opaque RGB (iOS shows transparency as black)');assert.ok(p.size<200*1024,f+' stays small');}
 const man=JSON.parse(read('manifest.webmanifest'));for(const i of man.icons)assert.ok(i.src.endsWith('?v=suitcase'),'manifest icon cache-busted '+i.src);assert.ok(man.icons.some(i=>i.purpose==='maskable'));
 const idx=read('index.html');assert.ok(idx.includes('href="icon-192.png?v=suitcase"'));assert.ok(idx.includes('href="apple-touch-icon.png?v=suitcase"'));
 for(const f of ['account.html','device-check.html','groups.html','operator.html','privacy.html','shared.html','terms.html'])assert.ok(read(f).includes('rel="apple-touch-icon" href="apple-touch-icon.png?v=suitcase"'),f+' uses the suitcase touch icon');
 for(const f of ['icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png'])assert.ok(sw.includes(`'${f}?v=suitcase'`),'sw precaches new '+f);
 for(const f of ['index.html','manifest.webmanifest','sw.js'])assert.ok(!read(f).includes('?v=0.4.0'),f+' has no stale icon version');
 console.log('PASS: silver suitcase app icon at all five sizes, opaque, and cache-busted in html, manifest and service worker');}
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
 assert.ok(a.includes("firstSession && requested!=='/welcome' && Object.hasOwn(routes, requested.split('?')[0])"),'deep link to #/trip survives first sign-in');
 assert.ok(a.includes("dot.hidden=!inviteCount"),'invite count badge on 길동무');
 for(const f of ['shared.html','groups.html'])assert.ok(read(f).includes('<script defer src="trip-subnav.js?v=0.6.84"></script>'));assert.ok(sw.includes("'trip-subnav.js?v=0.6.84'"));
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
 for(const f of ['shared.html','groups.html','account.html','operator.html']){const h=read(f);const i=h.indexOf('<script src="page-theme.js?v=0.6.84"></script>');assert.ok(i>0,f+' loads page-theme.js without defer');assert.ok(i<h.indexOf('<link rel="stylesheet"'),f+' sets the theme before styles to avoid a flash');assert.ok(h.includes('name="theme-color"'),f+' has a browser bar colour');}
 assert.ok(sw.includes("'page-theme.js?v=0.6.84'"));assert.ok(sw.includes("'account.css?v=0.6.84'"));
 for(const f of ['account.html','operator.html'])assert.ok(read(f).includes('account.css?v=0.6.84'));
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

{const r=read('README.md');assert.ok(r.includes('https://logincj74-bit.github.io/travel-app/'));assert.ok(r.includes('- 운영 주소: https://trip.icheong.com/'));assert.ok(r.includes('나의 여행 / 함께 여행 / 길동무'));assert.ok(r.includes('사용자 승인 후 PR'));assert.ok(r.includes('0.6.47'));assert.ok(r.includes('개인 데이터의 기기 간 자동 동기화는 보장하지 않는다'));console.log('PASS: current README and approval-based handoff rules');}

{const a=read('app.js'),s=read('shared.js');assert.ok(a.includes('decoding="async" fetchpriority="high"'));assert.ok(a.includes("preloadPhoto(seasonalPhoto(memberSession?'home':'welcome'))"));assert.ok(a.includes('targets.slice(0,1)'));assert.ok(s.includes('const [expensesResult,completionResult,coverResult,periodResult,diaryPhotoResult,photoResult]=await Promise.all'));assert.ok(s.includes('if(sequence!==refreshSequence)return;'));assert.ok(s.includes('participantReading=true'));assert.ok(s.includes('!panel.isConnected'));assert.ok(s.includes('void refreshParticipants(view)'));assert.ok(!s.includes('void refresh(); void refreshParticipants();'));console.log('PASS: reduced image decoding and animation work, concurrent reads, stale response and duplicate polling guards (static)');}

{const a=read('app.js'),p=read('page-theme.js');const src=a.slice(a.indexOf('function vFeatureEmpty('),a.indexOf('// ---------- 내 여행 ----------'));const pastLinkSrc=a.slice(a.indexOf('const pastLink = '),a.indexOf('\n',a.indexOf('const pastLink = ')));const run=vm.runInNewContext(pastLinkSrc+';('+src.trim()+')',{telephoneURL:v=>'tel:'+v,D:{consular:'+82-2-3210-0404'},archivedTrips:()=>[],dateRange:()=>'',svg:()=>'',art:()=>'',esc:String,mobileMaps:false,naverAppURL:()=>'',tripNav:()=>'',tabs:()=>''});assert.ok(!run('money').includes('data-act="start"'));assert.ok(run('money').includes('shared.html?view=claims'));assert.ok(run('trip').includes('data-act="start"'));assert.ok(a.includes('class="theme-button" data-theme-toggle'));assert.ok(!a.includes('class="theme-button" href="#/my"'));const cut=s=>s.slice(s.indexOf('  function effectiveTheme('),s.indexOf('  }\n',s.indexOf('    return {...auto,manual:false};'))+4);assert.equal(cut(a),cut(p));const auto='dark';const ctx={seasonalTheme:()=>({mode:auto,hours:'test'}),Date,sessionStorage:{getItem:()=>JSON.stringify({mode:'light',until:Date.now()+60000})}};const fn=vm.runInNewContext(cut(a)+';effectiveTheme',ctx);assert.equal(fn().mode,'light');ctx.sessionStorage.getItem=()=>JSON.stringify({mode:'light',until:Date.now()-1});assert.equal(fn().mode,'dark');console.log('PASS: theme button no navigation, temporary shared theme override, expense screen has no create trip action');}

{const a=read('app.js');const nav=a.slice(a.indexOf('  function go(hash,'),a.indexOf('  const archiveFromHash='));const actions=a.slice(a.indexOf('    openArchive(id)'),a.indexOf('    archivePDF(id)'));for(const route of ['/money','/trip','/archive']){let renders=0;const entries=['#/home','#'+route];let at=1;const location={hash:entries[at]};const ctx={location,swipeDirection:0,position:1,trail:{end:1,id:'test'},navigation:{push:hash=>{entries.splice(++at);entries.push(hash);location.hash=hash;}},sessionStorage:{setItem(){}},historyKey:'test',render:()=>renders++,window:{scrollTo(){}},archivedTrips:()=>[{id:'seoul'},{id:'busan'}],tripDay:7};const fn=vm.runInNewContext(nav+';({go,actions:{'+actions+'}})',ctx);const action=route==='/trip'?'openArchive':'archiveMoney';fn.actions[action]('missing');assert.equal(renders,0);fn.actions[action]('seoul');assert.equal(entries.length,3);assert.equal(entries[2],(route==='/trip'?'#/trip':'#/money')+'?archive=seoul');assert.equal(entries[1],'#'+route);fn.actions[action]('busan');assert.equal(entries.length,4);assert.ok(entries[3].endsWith('archive=busan'));fn.go(entries[3]);assert.equal(renders,2);if(route==='/trip')assert.equal(ctx.tripDay,0);}assert.ok(a.includes("location.hash.split('?')[1]"));assert.ok(a.includes('historyBack:direction=>'));assert.ok(a.includes('return navigation.step(direction)'));assert.ok(read('menu-swipe.js').includes('if(historyBack?.(historyDirection(dir)))'));console.log('PASS: archive detail uses unique history entry, back/forward and swipe restore previous screen');}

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
 for(const f of ['shared.html','groups.html']){const h=read(f);assert.ok(h.indexOf('member-invite.js?v=0.6.84')>0&&h.indexOf('member-invite.js?v=0.6.84')<h.indexOf(f==='shared.html'?'shared.js?v=':'groups.js?v='));}
 assert.ok(read('sw.js').includes("'member-invite.js?v=0.6.84'"));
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
  for(const f of ['shared.html','groups.html'])assert.ok(read(f).includes('member-invite.js?v=0.6.84'));}
 {const r=read('member-invite.js'),sh=read('shared.js'),ap=read('app.js'),sql=read('db-drafts/trip-direct-invite.sql').replace(/^--.*$/gm,'');
  // v0.6.67: name search → one invite button; extras folded away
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
  console.log('PASS: v0.6.67 name search → one invite: SMS when allowed, in-app otherwise; trip in-app invite RPC, inbox, badge');}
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
 for(const p of ['index.html','shared.html','groups.html','sw.js'])assert.ok(read(p).includes('menu-swipe.js?v=0.6.84'));
 console.log('PASS: v0.6.57 menu swipe: slow/fast both ways, spring back, vertical/diagonal/reverse, ends, cancel, multitouch, exclusions, unsaved input, edge zone, consecutive, cache wiring');}

{const code=read('member-invite.js');const start=code.indexOf("const KNOWN_KEY"),end=code.indexOf("async function pickContact()",start);const memory=new Map();const ctx={localStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)},localPhone:v=>String(v||''),JSON,Object,Math,Array};const make=vm.runInNewContext(code.slice(start,end)+';knownFor',ctx);const a=make('account-a'),b=make('account-b'),guest=make(null);a.set('member','01012345678');assert.equal(a.get('member'),'01012345678');assert.equal(b.get('member'),'');guest.set('member','01098765432');assert.equal(guest.get('member'),'');b.set('member','01098765432');a.del('member');assert.equal(b.get('member'),'01098765432');assert.ok(!memory.has('travel-invite-known-phones-v1'));assert.ok(code.includes("state.src[k] === 'server'"));for(const p of ['shared.js','groups.js'])assert.ok(read(p).includes('accountId: memberId'));console.log('PASS: linked contacts isolated by authenticated account, server phone cleared on new search');}

{const s=read('shared.js'),a=read('app.js'),g=read('groups.js');const line=s.split('\n').find(x=>x.includes('const selectTravelList ='));const select=vm.runInNewContext(line+';selectTravelList');const rows=[{id:'family',room:null,audience:'family'},{id:'group',room:'r1',audience:'friends'},{id:'group-family',room:'r2',audience:'family'},{id:'legacy',room:null,audience:'friends'},{id:'unknown',audience:'family'},null];assert.deepEqual(Array.from(select(rows,'family'),x=>x.id),['family']);assert.deepEqual(Array.from(select(rows,'friends'),x=>x.id),['legacy']);assert.deepEqual(Array.from(select(rows,'all'),x=>x.id),['family','group','group-family','legacy','unknown']);assert.ok(s.includes("selectedView ? 'all' : legacyFriends ? 'friends' : 'family'"));assert.ok(s.includes("fields.audience='family'"));{const w={};vm.runInNewContext(read('past-trips.js'),{window:w,Intl,Date,Promise});const m=w.travelPastTrips.classify({trips:rows.filter(Boolean),tripStates:{legacy:{completed_at:'2026-01-02T00:00:00Z'}},rooms:[],groupStates:{}},'2026-12-08');assert.deepEqual(Array.from(m.legacyDone,x=>x.id),['legacy'],'legacy friends trips stay reachable from 지난 여행 › 길동무');assert.ok(g.includes('href="./#/past?tab=groups"'));assert.ok(s.includes("legacyFriends ? 'friends'"));}assert.ok(a.includes("Object.hasOwn(t,'room') && !t.room && t.audience === 'family'"));console.log('PASS: family and group travel separation, legacy friends access, shared feature picker, family creation');}

{const g=read('groups.js'),s=read('shared.js');const start=g.indexOf('const inviteMembers ='),end=g.indexOf('const chosen=',start);const panel=g.slice(start,end);const render=vm.runInNewContext('(view,open,actionForm,field)=>{'+panel+';return inviteMembers;}');const owner=render({owner:true},()=>'',()=>'<form>fallback</form>',()=>''),member=render({owner:false},()=>'',()=>'',()=>'');assert.ok(owner.startsWith('<section class="group-section" id="group-member-search"'));assert.ok(owner.includes('<h2>이 모임에 초대</h2>'));assert.ok(owner.includes('id="member-invite-group-search"'));assert.ok(owner.includes('id="group-share-result"'));assert.equal(member,'');assert.ok(g.includes("'</div></details></div>'+inviteMembers+"));assert.ok(!g.includes('member-invite-group-manage'));assert.ok(g.includes("window.travelMemberInvite.mount(area.querySelector('#member-invite-group-search')"));assert.ok(s.includes("window.travelMemberInvite.mount(content.querySelector('#member-invite-trip')"));assert.ok(g.includes("directInvite: target => directory('invite', { target })"));assert.ok(!g.includes('search.open = true'));console.log('PASS: visible single group invite panel outside settings, owner only, same SMS/app component, legacy link and approval preserved');}

{const r=read('member-invite.js');const ready=r.slice(r.indexOf('  const readyHref ='),r.indexOf('  function contactButtons('));const prep=r.slice(r.indexOf('  async function prepare(person)'),r.indexOf('\n  render();\n  void loadSent();'));for(const mode of ['consented','unconsented','linked','revoked','empty']){const state={links:{},phones:mode==='linked'?{p:'01012341234'}:{},src:{},busy:{},failed:{},selected:'p',waiting:null,rerender(){}};let calls=0,links=0;const options={title:'여행',scope:'trip',createLink:async()=>{links++;return 'https://example.com/#invite=abc';}};const ctx={state,options,personLabel:p=>p.name,inviteMessage:(n,t,s,l)=>n+' '+l,smsHref:(p,b)=>'sms:'+p+'?body='+encodeURIComponent(b),localPhone:v=>v||'',status(){},call:async()=>{calls++;if(mode==='revoked')throw Error('consent revoked');return {phone:mode==='consented'?'01012341234':''};}};const fn=vm.runInNewContext(ready+prep+';({readyHref,prepare})',ctx);const person={id:'p',name:'회원',sms:['consented','revoked','empty'].includes(mode)};await fn.prepare(person);assert.equal(calls,['consented','revoked','empty'].includes(mode)?1:0,mode+' phone permission');assert.equal(links,1);assert.ok(fn.readyHref(person).startsWith(['consented','linked'].includes(mode)?'sms:01012341234?body=':'sms:?body='),mode);assert.ok(decodeURIComponent(fn.readyHref(person)).includes('https://example.com/#invite=abc'));await fn.prepare(person);assert.equal(links,1);}assert.ok(r.includes('if (textable || !person.guest)'));assert.ok(r.includes('문자 앱 · 받는 사람 직접 선택'));assert.ok(r.includes("if (!person.guest && person.sms && !state.phones[id])"));console.log('PASS: v0.6.67 all members have SMS, no number lookup without consent, blank recipient fallback, same invite link');}

{const a=read('account-native.js'),app=read('app.js');const start=a.indexOf('  const inviteChoice ='),end=a.indexOf('  const returnURL=',start);const fn=vm.runInNewContext(a.slice(start,end)+';({inviteChoice,readInviteChoice})');const html=fn.inviteChoice();assert.equal((html.match(/type="radio"/g)||[]).length,4);assert.equal((html.match(/ required/g)||[]).length,4);assert.ok(!html.includes('checked'));for(const [s,m] of [['yes','yes'],['yes','no'],['no','no']]){const r=fn.readInviteChoice(new Map([['search_choice',s],['sms_choice',m]]));assert.equal(r.allow,m==='yes');assert.equal(r.searchable,s==='yes');}for(const [s,m] of [['','yes'],['yes',''],['no','yes']])assert.throws(()=>fn.readInviteChoice(new Map([['search_choice',s],['sms_choice',m]])));assert.ok(a.indexOf('const choice=readInviteChoice(data)')<a.indexOf('client.auth.signUp'));assert.ok(a.includes('await saveInviteChoice(choice)'));assert.ok(a.includes('if(smsConsent!==null&&!consentAnswered)return;'));assert.ok(app.includes("{action:'set',allow:false,searchable:!!state.searchable}"));assert.ok(app.includes("if(r.error||r.data?.answered!==true)"));console.log('PASS: explicit signup consent answers, both refusal and acceptance allowed, existing-member one-time prompt, save retry');}

{const r=read('member-invite.js');assert.ok(r.includes('앱 초대 취소하기'));assert.ok(read('shared.js').includes("cancelInvite: target => tripDirect('cancel', { trip: active, target })"));assert.ok(read('groups.js').includes("cancelInvite: target => directory('cancel', { target })"));assert.ok(read('groups.js').includes("await directory('sent')"));const src=r.slice(r.indexOf('  async function cancelApp('),r.indexOf('  async function loadSent('));for(const mode of ['success','failure','dismiss']){const state={sending:{},sent:{p:true},serverSent:new Set(['p']),rerender(){}};let calls=0,deleted=0;const fn=vm.runInNewContext(src+';cancelApp',{state,isSent:()=>true,personLabel:p=>p.name,confirm:()=>mode!=='dismiss',options:{cancelInvite:async()=>{calls++;return {ok:mode==='success'}}},sentLocal:{del(){deleted++}},status(){}});await fn({id:'p',name:'회원'});assert.equal(calls,mode==='dismiss'?0:1);assert.equal(state.serverSent.has('p'),mode!=='success');assert.equal(deleted,mode==='success'?1:0);}console.log('PASS: v0.6.67 direct invite cancellation, server status, retry and confirmation');}

{const w={};vm.runInNewContext(read('bulk-invite.js'),{window:w});const b=w.travelBulkInvite;const i=b.info('부산',{start:'2027-01-16',end:'2027-01-17'},[{kind:'plan',day:'2027-01-17',name:'귀가'},{kind:'plan',day:'2027-01-16',at_time:'09:00:00',name:'출발'},{kind:'pack',name:'옷'}]);assert.equal(i.date,'2027-01-16 ~ 2027-01-17');assert.equal(i.plan,'2027-01-16 09:00 출발\n2027-01-17 귀가');assert.ok(b.message({mode:'fixed',name:'인우회',dest:i.title,date:i.date,plan:i.plan},'https://example.com').includes('09:00 출발'));assert.ok(b.message({mode:'proposal',name:'친구'},'link').includes('협의 후 결정'));for(const p of ['shared','groups']){assert.ok(read(p+'.html').includes('bulk-invite.js?v=0.6.84'));assert.ok(read(p+'.js').includes('multi_use:true'));assert.ok(read(p+'.js').includes('travelBulkInvite.mount'));}assert.ok(read('sw.js').includes('bulk-invite.js?v=0.6.84'));console.log('PASS: bulk invitation templates, chronological plan, both screens and offline cache');}
{const g=read('groups.js');const list=g.slice(g.indexOf('function showList()'),g.indexOf('function showRoom()'));assert.ok(!list.includes('공동 여행 휴지통')&&!list.includes('shared.html?trash=1'),'길동무 has only the group trash');for(const k of ['진행 중인 모임','새 모임 만들기','notifications.settingsMarkup()','manager.trashLink','href="./#/past?tab=groups"'])assert.ok(list.includes(k),k);assert.ok(!list.includes('기존 친구여행 보기')&&!list.includes('shared.html?friends=1')&&!list.includes('group-archive-panel'),'v0.6.70: 기존 친구여행·모임 보관함은 지난 여행 › 길동무로');assert.ok(read('shared.js').includes("new URLSearchParams(location.search).has('trash')"),'함께 여행 trash kept');console.log('PASS: 길동무 menu: no shared-trip trash, no 기존 친구여행 button, archive via 지난 여행; 함께 여행 trash kept');}
// v0.6.70: 내 여행 하위 메뉴 4개 · 지난 여행 통합 · 생존 키트 완료 여행 자동 선택 제거
{const w={};vm.runInNewContext(read('past-trips.js'),{window:w,Intl,Date,Promise});const P=w.travelPastTrips;const ids=l=>Array.from(l,x=>x.id);
 const raw={trips:[{id:'f1',title:'제주',audience:'family',room:null,owner:true},{id:'f2',title:'부산',audience:'family',room:null},{id:'f3',title:'속초',audience:'family',room:null},{id:'f4',title:'진행',audience:'family',room:null},
  {id:'g1',title:'산행',audience:'friends',room:'r1'},{id:'g2',title:'모임 진행',audience:'friends',room:'r1'},{id:'l1',title:'옛 친구',audience:'friends',room:null,owner:true},{id:'l2',title:'옛 진행',audience:'friends',room:null},{id:'x',title:'room 없음',audience:'family'},null],
  tripStates:{f1:{completed_at:'2026-10-03T01:00:00Z',owner:true},f2:{planned_end:'2026-11-30'},f3:{completed_at:'2026-12-01T00:00:00Z',planned_end:'2026-08-02'},f4:{planned_end:'2026-12-20'},g1:{completed_at:'2026-09-01T00:00:00Z'},l1:{completed_at:'2025-05-05T00:00:00Z'},x:{completed_at:'2026-01-01T00:00:00Z'}},
  rooms:[{id:'r1',title:'토요 산악회',owner:true},{id:'r2',title:'진행 모임'},{id:'r3',title:'끝난 모임'}],groupStates:{r1:{completed_at:'2026-09-02T00:00:00Z',owner:true},r3:{completed_at:'2026-11-11T00:00:00Z',owner:false}}};
 const m=P.classify(raw,'2026-12-08');
 assert.deepEqual(ids(m.shared),['f2','f1','f3'],'family: completed or past end date, newest trip end date first (f3 ended 08-02 though archived 12-01), ongoing excluded');
 assert.deepEqual(ids(m.groupTrips),['g1'],'only completed group trips');assert.equal(m.groupTrips[0].roomTitle,'토요 산악회');
 assert.deepEqual(ids(m.groups),['r3','r1'],'completed groups (the group itself), newest first; ongoing group excluded');assert.equal(m.groups.find(g=>g.id==='r1').trips,2);
 assert.deepEqual(ids(m.legacyDone),['l1']);assert.deepEqual(ids(m.legacyOngoing),['l2'],'ongoing legacy friends trip kept separate, not completed');assert.equal(m.legacyOngoing[0].done,false);
 assert.ok(!JSON.stringify(m).includes('"x"'),'rows without a room field are not guessed');assert.equal(m.shared.find(t=>t.id==='f1').owner,true);assert.equal(m.shared.find(t=>t.id==='f2').owner,false);
 const empty=P.classify({trips:[],tripStates:{},rooms:[],groupStates:{}});for(const k of Object.keys(empty))assert.equal(empty[k].length,0);
 const shared=P.sharedMarkup({model:m});assert.ok(shared.includes('href="shared.html?trip=f1"')&&shared.includes('href="shared.html?trip=f1&view=plan"')&&shared.includes('&view=report"')&&shared.includes('&view=diary"'),'links only to real shared-trip views');
 assert.equal((shared.match(/data-past-reopen="trip"/g)||[]).length,1,'reopen only for the owner trip');assert.equal((shared.match(/data-past-trash="trip"/g)||[]).length,1,'trash only for the owner trip');
 const groups=P.groupsMarkup({model:m});assert.ok(groups.includes('href="groups.html?room=r1"')&&groups.includes('groups.html?room=r1&chat=1'),'group: room and chat');assert.equal((groups.match(/data-past-reopen="group"/g)||[]).length,1,'group reopen for the group owner only');
 assert.ok(groups.includes('완료된 모임')&&groups.includes('완료된 모임 여행')&&groups.includes('기존 친구여행 · 진행 중'),'group, group trip and legacy are separate blocks');
 const ongoingBlock=groups.slice(groups.indexOf('data-past-block="legacy-ongoing"'));assert.ok(ongoingBlock.includes('>진행 중</span>')&&!ongoingBlock.includes('data-past-reopen'),'ongoing legacy: labelled, no reopen');
 assert.ok(P.sharedMarkup(null).includes('불러오는 중')&&P.groupsMarkup(null).includes('불러오는 중'));assert.ok(P.sharedMarkup({error:true}).includes('data-past-retry'));assert.ok(P.groupsMarkup({expired:true}).includes('href="account.html"'));
 assert.ok(!P.sharedMarkup({model:P.classify({trips:[{id:'<b>',title:'<img src=x onerror=alert(1)>',audience:'family',room:null}],tripStates:{'<b>':{completed_at:'2026-01-01'}}})}).includes('<img'),'titles are escaped');
 assert.equal(P.tabOf('groups'),'groups');assert.equal(P.tabOf('x'),'all');
 // load(): reads only existing list functions; failed completion state never turns ongoing trips into past ones; expired login is reported
 const client=(fail={})=>{const calls=[];return {calls,rpc:async(name,{input})=>{calls.push([name,input]);if(fail[name]==='throw')throw new Error('offline');if(fail[name])return {error:fail[name]};
   return {data:{travel_shared_action:raw.trips,travel_trip_completion:raw.tripStates,travel_group_action:{rooms:raw.rooms,pending:[]},travel_group_completion:raw.groupStates}[name]};}};};
 let c=client();let r=await P.load(c);assert.deepEqual(c.calls.map(x=>x[0]).sort(),['travel_group_action','travel_group_completion','travel_shared_action','travel_trip_completion']);assert.ok(c.calls.every(([,i])=>i.action==='list'),'read-only list actions');assert.ok(r.shared.model&&r.groups.model);
 r=await P.load(client({travel_trip_completion:{code:'500'}}));assert.ok(r.shared.error&&r.groups.error,'no completion state → error, not misclassified');
 r=await P.load(client({travel_group_completion:'throw'}));assert.ok(r.shared.model&&r.groups.error,'group failure keeps shared trips');
 r=await P.load(client({travel_shared_action:{status:401,code:'PGRST301',message:'JWT expired'}}));assert.ok(r.shared.expired&&r.groups.expired,'expired login');
 c=client();await P.act(c,'reopen','trip','f1');await P.act(c,'reopen','group','r1');await P.act(c,'trash','trip','f1');await P.act(c,'trash','group','r1');
 assert.deepEqual(JSON.parse(JSON.stringify(c.calls)),[['travel_trip_completion',{action:'reopen',trip:'f1'}],['travel_group_completion',{action:'reopen',room:'r1'}],['travel_collection_action',{kind:'trip',action:'move',id:'f1'}],['travel_collection_action',{kind:'group',action:'move',id:'r1'}]],'same server functions and permissions as the existing screens');
 console.log('PASS: v0.6.70 지난 여행 classification (mine/shared/groups/legacy), sorting, owner-only actions, load failures and expiry');}
{const a=read('app.js'),sub=read('trip-subnav.js'),g=read('groups.js'),s=read('shared.js'),css=read('premium.css'),sw=read('sw.js');
 // sub menu: 4 items on every 내 여행 screen, current one highlighted; bottom menu unchanged (6)
 const navSrc=a.slice(a.indexOf("const tripNav = (active='mine') =>"),a.indexOf('\n',a.indexOf("const tripNav = (active='mine') =>")));const tripNav=vm.runInNewContext(navSrc+';tripNav');
 for(const [key,href] of [['mine','#/trip'],['past','#/past']]){const html=tripNav(key);assert.equal((html.match(/<a /g)||[]).length,4);assert.equal((html.match(/aria-current="page"/g)||[]).length,1);assert.ok(html.includes('<a href="'+href+'" aria-current="page">'));for(const l of ['나의 여행','함께 여행','길동무','지난 여행'])assert.ok(html.includes('>'+l),l);assert.ok(html.includes('data-invite-dot')&&html.includes('data-trip-invite-dot'),'invite badges kept');}
 assert.ok(sub.includes("['./#/past','지난 여행','past']")&&sub.includes("query.has('friends')?'past'"),'shared/groups pages show the same 4 items');
 assert.ok(a.includes("const menus = [['home', '홈'], ['trip', '내 여행'], ['kit', '생존 키트'], ['money', '경비'], ['diary', '세줄일기'], ['my', '마이']];"),'bottom menu stays 6');assert.ok(!a.includes("['past', '지난 여행']"));
 assert.ok(css.includes('.trip-subnav{grid-template-columns:repeat(4,minmax(0,1fr))'),'4 columns');
 // routes, swipe and history
 assert.ok(a.includes("'/archive': vArchive, '/past': vPast"));assert.ok(a.includes('canNavigate:direction=>navigation.can(direction)'),'all routes use history');assert.ok(a.includes("go('#/past?tab=mine')"),'finishing a trip opens 지난 여행');
 assert.ok(a.includes('href="#/past${k===\'all\'?\'\':\'?tab=\'+k}"'),'category is kept in the address (back/forward restore it)');
 assert.ok(sub.includes('historyBack:direction=>navigation.step(direction)'),'all shared/group screens use history');assert.ok(a.includes('navigation.push(hash)'));
 // account isolation
 assert.ok(a.includes('const data=pastOwner===accountId?pastServer:null;'),'never paints another account\'s records');assert.ok(a.includes('if(epoch!==pastEpoch||auth!==authEpoch||owner!==accountId||!memberSession)return;'),'late answers after sign-out/switch are dropped');assert.ok(a.includes('pastServer=null; pastOwner=null; pastAt=0; pastEpoch++;'),'cleared on sign-out');
 // survival kit: no automatic completed trip
 const kit=a.slice(a.indexOf('function vKit()'),a.indexOf('// ---------- 앱 모음'));assert.ok(!kit.includes('archivedTrips()[0]')&&!kit.includes('viewingArchive=t.id'),'kit never picks a completed trip');assert.ok(kit.includes("activeTrips().find(x=>x.id===store.currentId)"));assert.ok(kit.includes('${activeTrips().map(x=>'),'kit selector lists ongoing/upcoming trips only');
 assert.ok(a.includes("if(e.target.id==='kitTripSelect'){const t=activeTrips().find("),'kit selector cannot select a completed trip');
 assert.ok(a.includes("    viewingArchive=['/trip','/money'].includes(route)&&archivedTrips().some(t=>t.id===archiveId)?archiveId:null;"),'leaving an archived detail for the kit drops the archived trip');
 // 길동무 / 함께 여행: current only, past via 지난 여행
 assert.ok(!g.includes('기존 친구여행 보기')&&!g.includes('id="group-archive"'));assert.ok(s.includes("const pastLink=document.querySelector('#shared-past-link [data-past-count]');"));
 assert.ok(read('index.html').indexOf('past-trips.js?v=0.6.84')>0&&read('index.html').indexOf('past-trips.js?v=0.6.84')<read('index.html').indexOf('app.js?v=0.6.84'));assert.ok(sw.includes("'past-trips.js?v=0.6.84'")&&sw.includes("const VERSION = 'v0.6.84-nav1'"));
 console.log('PASS: v0.6.70 4-item sub menu, 지난 여행 route/history/swipe, account isolation, kit without completed trips, current-only lists');}
{// 지난 여행 screen actually rendered from app.js source with real past-trips.js
 const a=read('app.js');const w={};vm.runInNewContext(read('past-trips.js'),{window:w,Intl,Date,Promise});
 const pick=(from,to)=>a.slice(a.indexOf(from),a.indexOf(to));const src=pick('  const pastTab=','  // 예전 주소(#/archive');
 const navSrc=a.slice(a.indexOf("const tripNav = (active='mine') =>"),a.indexOf('\n',a.indexOf("const tripNav = (active='mine') =>")));
 const ctx=(trips,hash,owner='me',server=null)=>({window:w,location:{hash},URLSearchParams,esc:x=>String(x).replace(/</g,'&lt;'),art:()=>'',brand:()=>'',tabs:k=>'<nav class="tabs" data-tab="'+k+'"></nav>',dateRange:t=>t.start||'',archivedTrips:()=>trips.filter(t=>t.completedAt),accountId:'me',pastOwner:owner,pastServer:server});
 const trips=[{id:'a',dest:'서울',start:'2026-11-01',end:'2026-11-03',people:2,completedAt:'2026-11-04'},{id:'b',dest:'오사카',start:'2026-10-01',end:'2026-10-03',people:2,completedAt:'2026-10-04'},{id:'c',dest:'진행 중',start:'2026-12-20',people:1}];
 const run=(trips,hash,owner,server)=>vm.runInNewContext(navSrc+';'+src+';vPast()',ctx(trips,hash,owner,server));
 let html=run(trips,'#/past?tab=mine');assert.ok(html.indexOf('서울')<html.indexOf('오사카'),'newest first');assert.ok(!html.includes('진행 중</strong>'),'ongoing personal trip not in 지난 여행');
 for(const act of ['openArchive','archiveMoney','archivePDF','reopenArchive','delTrip'])assert.ok(html.includes('data-act="'+act+'" data-v="a"'),act);assert.ok(html.includes('세줄일기 · 날짜별')&&html.includes('날짜별로 저장돼요'),'diary is not presented as per-trip');
 assert.ok(!html.includes('data-past-slot'),'mine tab: no server section');assert.ok(html.includes('data-tab="trip"'),'bottom menu: 내 여행');assert.ok(html.includes('<a href="#/past?tab=mine" aria-current="page">나의 여행</a>'));
 html=run(trips,'#/past');for(const k of ['mine','shared','groups'])assert.ok(html.includes('data-past-section="'+k+'"'),k);assert.ok(html.includes('불러오는 중'),'server part loads after the screen appears');
 const server={shared:{model:w.travelPastTrips.classify({trips:[{id:'s',title:'가족 제주',audience:'family',room:null}],tripStates:{s:{completed_at:'2026-01-01'}}})},groups:{error:true}};
 html=run(trips,'#/past?tab=shared','me',server);assert.ok(html.includes('가족 제주')&&!html.includes('data-past-section="mine"'));
 html=run(trips,'#/past?tab=shared','someone-else',server);assert.ok(!html.includes('가족 제주'),'another account\'s cached records are not shown');
 html=run([],'#/past');assert.ok(html.includes('아직 완료한 개인 여행이 없어요'),'no records at all');
 console.log('PASS: v0.6.70 지난 여행 screen rendering per tab, personal actions, diary wording, empty state and account-scoped cache');}

{const memory=new Map(),entries=[{url:'https://example.test/travel-app/#/home',state:null}];let at=0,ctx;function load(){const listeners={};const location={get href(){return entries[at].url},get origin(){return new URL(this.href).origin},get pathname(){return new URL(this.href).pathname},assign(url){entries.splice(at+1);entries.push({url:new URL(url,this.href).href,state:null});at++;},replace(url){entries[at]={url:new URL(url,this.href).href,state:null};}};const history={get state(){return entries[at].state},replaceState(s,title,url){entries[at].state=s;if(url)entries[at].url=new URL(url,location.href).href;},pushState(s,title,url){entries.splice(at+1);entries.push({url:new URL(url,location.href).href,state:s});at++;},go(d){at+=d;}};const window={addEventListener(k,fn){listeners[k]=fn}};vm.runInNewContext(read('travel-history.js'),{window,location,history,URL,Date,Math,Number,JSON,sessionStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)},document:{addEventListener(){},dispatchEvent(){}},Event:class{},setTimeout(){}});return window.travelHistory;}let n=load();assert.equal(n.can(-1),false);n.push('#/trip');n.push('#/past?tab=groups');n.navigate('groups.html?room=abc');n=load();assert.ok(n.can(-1));n.navigate('shared.html?trip=xyz');n=load();assert.ok(n.step(-1));n=load();assert.ok(entries[at].url.endsWith('groups.html?room=abc'));assert.ok(n.step(-1));n=load();assert.ok(entries[at].url.endsWith('#/past?tab=groups'));assert.ok(n.step(1));n=load();assert.ok(entries[at].url.endsWith('groups.html?room=abc'));n.navigate('account.html');n=load();assert.equal(n.can(1),false);assert.ok(n.step(-1));n=load();assert.ok(entries[at].url.endsWith('groups.html?room=abc'));assert.ok(n.can(1));console.log('PASS: common history across app, group, shared, account, back/forward and branch truncation');}
// v0.6.71: 이용약관 · 개인정보 처리방침 · 가입 필수 동의 · 탈퇴 시 이 기기 기록 정리
{const privacy=read('privacy.html'),terms=read('terms.html'),acc=read('account-native.js'),accHtml=read('account.html'),a=read('app.js'),sw=read('sw.js');
 for(const h of ['1. 처리 목적','2. 처리하는 개인정보 항목','3. 보유 및 이용 기간','4. 제3자 제공','5. 처리 위탁 및 국외 이전','6. 파기 절차 및 방법','7. 정보주체의 권리와 행사 방법','8. 만 14세 미만 아동','9. 안전성 확보 조치','10. 자동 수집 장치','11. 개인정보 보호책임자','12. 권익 침해 구제 방법','13. 처리방침의 변경'])assert.ok(privacy.includes('<h2>'+h),'privacy section '+h);
 // the policy must describe what the code actually does
 assert.ok(read('place-links.js').includes('photon.komoot.io')&&privacy.includes('komoot'),'place search provider disclosed');assert.ok(read('index.html').includes('fonts.googleapis.com')&&privacy.includes('Google Fonts'),'font provider disclosed');
 assert.ok(read('group-notifications.js').includes('pushManager.subscribe')&&privacy.includes('푸시 구독 정보'),'push subscription disclosed');assert.ok(acc.includes('travel_signup_phone: phone, travel_real_name: name')&&privacy.includes('성명, 휴대폰 번호, 이메일 주소, 비밀번호'),'signup items disclosed');
 assert.ok(privacy.includes('이 기기에만 저장되는 정보')&&terms.includes('제9조 기기에 저장되는 기록'),'device-only records disclosed');assert.ok(privacy.includes('하루 5회'),'SMS number use disclosed');
 for(const t of ['제1조 목적','제4조 회원 가입','제6조 회원의 의무','제8조 경비와 정산','제11조 탈퇴와 이용 제한','제12조 책임의 제한','제13조 준거법과 분쟁 해결'])assert.ok(terms.includes(t),t);
 for(const f of [privacy,terms]){assert.ok(f.includes('data-policy-officer')&&f.includes('data-policy-email')&&f.includes('data-policy-date'));assert.ok(f.includes('page-theme.js?v=0.6.84')&&f.includes('account.css?v=0.6.84'));assert.ok(!/<script(?![^>]*src=)/.test(f),'no inline script');}
 assert.ok(sw.includes("'privacy.html', 'terms.html'"),'offline');for(const doc of [privacy,terms]){assert.ok(!/\[(운영자 이름|문의 이메일|시행일)\]/.test(doc),'operator filled');assert.ok(doc.includes('href="mailto:logincj74@gmail.com"')&&doc.includes('data-policy-officer>이청(以聽) Trip 운영자<'),'contact');}assert.ok(accHtml.includes('href="privacy.html"')&&accHtml.includes('href="terms.html"'));assert.ok(a.includes('<a href="privacy.html"><b>개인정보 처리방침</b></a>'),'welcome link');assert.ok(a.includes('<a class="item" href="privacy.html">'),'마이 link');
 // signup: three required agreements, recorded with version and time
 const pick=(from,to)=>acc.slice(acc.indexOf(from),acc.indexOf(to));const src=pick('  const TERMS_VERSION =','  function readInviteChoice(data) {');
 const ctx={Date};const f=vm.runInNewContext(src+';({termsFields,readTerms,TERMS_VERSION})',ctx);const form=v=>({get:k=>v[k]??null});
 const html=f.termsFields();for(const n of ['age14','terms','privacy'])assert.ok(html.includes('name="'+n+'" value="yes" data-terms-item required'),n);assert.ok(html.includes('href="terms.html"')&&html.includes('href="privacy.html"'));
 for(const miss of ['age14','terms','privacy'])assert.throws(()=>f.readTerms(form(Object.fromEntries(['age14','terms','privacy'].filter(k=>k!==miss).map(k=>[k,'yes'])))),/모두 동의/,'missing '+miss);
 const ok=f.readTerms(form({age14:'yes',terms:'yes',privacy:'yes'}));assert.equal(ok.travel_terms_version,'2026-12');assert.ok(!isNaN(Date.parse(ok.travel_terms_agreed_at)));
 assert.ok(acc.includes('inviteChoice() + termsFields()')&&acc.includes('const agreed=readTerms(data);')&&acc.includes('travel_searchable: choice.searchable, ...agreed'),'signup requires and records agreement');
 assert.ok(acc.includes("if (box.matches('[data-terms-all]')) items.forEach(item => { item.checked = box.checked; });"),'select all');
 assert.ok(a.includes("const TERMS_VERSION='2026-12';")&&a.includes("user?.user_metadata?.travel_terms_version===TERMS_VERSION"),'existing members asked once per version (same version as signup)');assert.ok(a.includes('client.auth.updateUser({data:{travel_terms_version:TERMS_VERSION'));assert.ok(a.includes('termsAsked=false;')&&(a.match(/termsAsked=false;/g)||[]).length>=2,'reset on sign-out and account change');
 // withdraw: device records of that account only
 const clear=vm.runInNewContext(pick('  async function clearDevice(id) {','  async function run(action, data) {')+';clearDevice',(()=>{const id='11111111-2222-3333-4444-555555555555';const mk=o=>{const m=new Map(Object.entries(o));return new Proxy({},{ownKeys:()=>[...m.keys()],getOwnPropertyDescriptor:(t,k)=>m.has(k)?{enumerable:true,configurable:true,value:m.get(k)}:undefined,get:(t,k)=>k==='removeItem'?x=>m.delete(x):k==='__m'?m:m.get(k)});};
   const local=mk({['travel-app-v1:'+id]:'{}',['travel-invite-known-phones-v1:'+id]:'{}',['travel-my-groups-cover:'+id]:'x','travel-app-v1:99999999-8888-7777-6666-555555555555':'{}','travel-account-v3':'{}','travel-theme':'dark'});const deleted=[];
   globalThis.__v71={id,local,deleted};return {Object,Promise,localStorage:local,sessionStorage:mk({}),indexedDB:{deleteDatabase:n=>{deleted.push(n);const r={};setTimeout(()=>r.onsuccess&&r.onsuccess());return r;}}};})());
 const {id,local,deleted}=globalThis.__v71;assert.equal(await clear('not-an-id'),false);assert.equal(await clear(id),true);
 assert.deepEqual([...local.__m.keys()].sort(),['travel-account-v3','travel-app-v1:99999999-8888-7777-6666-555555555555','travel-theme'],'only this account\'s keys removed; other accounts kept');assert.deepEqual(deleted,['travel-diary:'+id]);
 assert.ok(acc.includes('name="local" value="yes" checked')&&acc.includes("const removed = data.get('local') === 'yes' ? await clearDevice(user?.id) : false;"),'withdraw clears device records by default');
 assert.ok(acc.indexOf("await clearDevice(user?.id)")<acc.indexOf("await client.auth.signOut({ scope: 'local' }).catch(() => {});\n      user = null;\n      profile = null; smsConsent = null; consentAnswered=false;"),'clears before forgetting the account id');
 console.log('PASS: v0.6.71 privacy policy/terms content matches the code, required signup agreements with version, existing-member notice, withdraw clears this device');}

// v0.6.72: 개인 여행·세줄일기 서버 자동 백업. 가짜 서버(personal-backup.sql과 같은 규칙)로 실제 동기화 흐름을 확인한다.
{const src=read('personal-sync.js');
 class FileReader{readAsDataURL(b){b.arrayBuffer().then(a=>{this.result='data:image/jpeg;base64,'+Buffer.from(a).toString('base64');this.onload();});}}
 // 기기마다 따로인 브라우저 저장소(localStorage)
 const load=(store=new Map())=>{const localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};const w={};vm.runInNewContext(src,{window:w,localStorage,FileReader,Blob,atob,setTimeout,clearTimeout,navigator:{onLine:true},Date,JSON,Map,Set,Promise,Uint8Array,Array,Error,String});w.travelPersonalSync.store=store;return w.travelPersonalSync;};
 const S=load();
 // merge: 이 기기 우선, 서버에만 있는 여행·휴지통 항목 추가, 이미 휴지통에 있는 id는 되살리지 않음
 const m=S.mergeDocs({trips:[{id:'a',dest:'로컬'}],trash:[{id:'t'}],currentId:'a'},{trips:[{id:'a',dest:'서버'},{id:'b'},{id:'t'}],trash:[{id:'x'}],currentId:'b',profile:{name:'p'}});
 assert.deepEqual(Array.from(m.trips,t=>t.id+':'+(t.dest||'')),['a:로컬','b:']);assert.deepEqual(Array.from(m.trash,t=>t.id),['t','x']);assert.equal(m.currentId,'a');assert.equal(m.profile.name,'p');
 assert.equal(S.classifyError({code:'PGRST202'}),'off');assert.equal(S.classifyError({message:'Could not find the function public.travel_personal_backup'}),'off');assert.equal(S.classifyError({code:'42501'}),'login');assert.equal(S.classifyError({code:'54000'}),'limit');assert.equal(S.classifyError({message:'fetch failed'}),'error');
 // 가짜 서버: 계정별 저장, rev 충돌, 오래된 일기 유지
 function server(){const db=new Map();let calls=[];const rec=u=>{if(!db.has(u))db.set(u,{trips:null,rev:0,diary:new Map()});return db.get(u);};
  const rpc=u=>async(name,{input})=>{calls.push(input.action);assert.equal(name,'travel_personal_backup');assert.equal(input.expected_owner,u);const r=rec(u);
   if(input.action==='status')return{data:{trips:r.rev?{rev:r.rev}:null,diary:[...r.diary.values()].map(e=>({date:e.date,saved_at:e.savedAt}))}};
   if(input.action==='get_trips')return{data:{rev:r.rev,doc:r.trips}};
   if(input.action==='put_trips'){if(input.base_rev!==r.rev)return{data:{conflict:true,rev:r.rev,doc:r.trips}};r.trips=JSON.parse(JSON.stringify(input.doc));r.rev++;return{data:{rev:r.rev}};}
   if(input.action==='put_diary'){assert.match(input.entry.photo,/^data:image\/jpeg;base64,/);const old=r.diary.get(input.date);if(old&&Date.parse(old.savedAt)>Date.parse(input.entry.savedAt))return{data:{kept:true}};r.diary.set(input.date,input.entry);return{data:{date:input.date}};}
   if(input.action==='get_diary')return{data:input.dates.filter(d=>r.diary.has(d)).map(d=>({date:d,entry:r.diary.get(d)}))};};
  return{db,rpc,calls:()=>calls,reset(){calls=[]}};}
 function device(srv,uid,doc,diaryEntries=[],shared=new Map()){let local=doc;const diary=new Map(diaryEntries.map(e=>[e.date,e]));const changes=[];
  const lib=load(shared);const sync=lib.create({accountId:uid,getClient:async()=>({rpc:srv.rpc(uid)}),readStore:()=>local,writeStore:d=>{local=d;},
   diary:{list:async()=>[...diary.values()].map(e=>({date:e.date,savedAt:e.savedAt||''})),get:async d=>diary.get(d)||null,put:async e=>{diary.set(e.date,e);}},onChange:c=>changes.push(c.kind)});
  return{sync,lib,get doc(){return local;},set doc(v){local=v;},diary,changes};}
 const photo=new Blob([Uint8Array.from([255,216,255,1,2,3])],{type:'image/jpeg'});
 const srv=server();
 // 1) 기존 기기(기록 있음, 백업 전) → 서버로 올림
 const A=device(srv,'u1',{trips:[{id:'a',dest:'서울'}],currentId:'a'},[{date:'2026-11-01',lines:['첫 일기'],photo}]);
 await A.sync.run();assert.equal(A.sync.state.status,'ok');assert.equal(srv.db.get('u1').rev,1);assert.equal(srv.db.get('u1').trips.trips[0].dest,'서울');
 const up=srv.db.get('u1').diary.get('2026-11-01');assert.equal(up.lines[0],'첫 일기');assert.ok(up.savedAt,'savedAt added before upload');assert.ok(A.diary.get('2026-11-01').savedAt,'savedAt kept on device');assert.ok(A.diary.get('2026-11-01').photo instanceof Blob);
 // 2) 새 기기(빈 기기) 로그인 → 서버 기록 복원(여행 + 일기 사진 Blob)
 const B=device(srv,'u1',{trips:[],currentId:null});await B.sync.run();
 assert.equal(B.doc.trips[0].dest,'서울');const got=B.diary.get('2026-11-01');assert.ok(got.photo instanceof Blob);assert.deepEqual([...new Uint8Array(await got.photo.arrayBuffer())],[255,216,255,1,2,3]);assert.ok(B.changes.includes('trips')&&B.changes.includes('diary'));
 assert.equal(srv.db.get('u1').rev,1,'restoring does not re-upload');
 // 3) 두 기기에서 따로 고침 → 여행별로 합쳐 어느 쪽도 잃지 않음
 A.doc={...A.doc,trips:[...A.doc.trips,{id:'c',dest:'부산'}]};A.sync.tripsChanged();
 B.doc={...B.doc,trips:[...B.doc.trips,{id:'d',dest:'제주'}]};B.sync.tripsChanged();
 await A.sync.run();await B.sync.run();await A.sync.run();
 const ids=d=>Array.from(d.trips,t=>t.id).sort().join();assert.equal(ids(srv.db.get('u1').trips),'a,c,d');assert.equal(ids(A.doc),'a,c,d');assert.equal(ids(B.doc),'a,c,d');
 // 4) 바뀐 게 없으면 status 1번만(여행·일기 재업로드 없음)
 srv.reset();await A.sync.run();assert.deepEqual(srv.calls(),['status']);
 // 5) 일기: 다른 기기에서 더 최근에 고친 날짜는 받아 오고, 오래된 쪽이 덮어쓰지 않음
 B.diary.set('2026-11-01',{...B.diary.get('2026-11-01'),lines:['고친 일기'],savedAt:new Date(Date.now()+1000).toISOString()});B.sync.diaryChanged('2026-11-01');await B.sync.run();
 await A.sync.run();assert.equal(A.diary.get('2026-11-01').lines[0],'고친 일기');
 // 6) 다른 계정은 서로의 기록을 보지 않음 (계정별 메타 키 분리)
 const C=device(srv,'u2',{trips:[],currentId:null},[],A.lib.store);await C.sync.run();assert.equal(C.doc.trips.length,0);assert.equal(C.diary.size,0);assert.ok(A.lib.store.has('travel-app-v1:sync:u1')&&A.lib.store.has('travel-app-v1:sync:u2'),'same phone, separate per-account backup state');
 // 7) 서버 함수가 없으면(SQL 적용 전) 'off', 기기 기록은 그대로, 오류 없음
 let local7={trips:[{id:'z'}]};const off=S.create({accountId:'u3',getClient:async()=>({rpc:async()=>({error:{code:'PGRST202',message:'Could not find the function'}})}),readStore:()=>local7,writeStore:d=>{local7=d;},diary:null});
 await off.run();assert.equal(off.state.status,'off');assert.equal(local7.trips[0].id,'z');assert.ok(off.dirty,'kept for upload once the server is ready');
 // 8) 로그인 만료·네트워크 오류는 상태만 바꾸고 기록은 그대로, 중지(stop) 뒤에는 쓰지 않음(계정 전환)
 const exp=S.create({accountId:'u4',getClient:async()=>({rpc:async()=>({error:{code:'PGRST301',message:'JWT expired'}})}),readStore:()=>({trips:[]}),writeStore:()=>{throw new Error('must not write');},diary:null});await exp.run();assert.equal(exp.state.status,'login');
 let wrote=false;const slow=S.create({accountId:'u5',getClient:async()=>({rpc:async(n,{input})=>{await new Promise(r=>setTimeout(r,20));return input.action==='status'?{data:{trips:{rev:3},diary:[]}}:{data:{rev:3,doc:{trips:[{id:'other'}]}}};}}),readStore:()=>({trips:[]}),writeStore:()=>{wrote=true;},diary:null});
 const p=slow.run();slow.stop();await p;assert.equal(wrote,false,'a stopped sync (signed out / switched account) never writes');
 // 9) 너무 큰 기록은 올리지 않고 'size'로 알림
 const big=S.create({accountId:'u6',getClient:async()=>({rpc:srv.rpc('u6')}),readStore:()=>({trips:[{id:'b',note:'x'.repeat(3100000)}]}),writeStore:()=>{},diary:null});await big.run();assert.equal(big.state.status,'size');assert.equal(srv.db.get('u6').rev,0);
 // 앱 연결
 const a=read('app.js'),idx=read('index.html'),sw=read('sw.js'),sql=read('db-drafts/personal-backup.sql'),privacy=read('privacy.html'),terms=read('terms.html'),diaryJs=read('diary.js');
 assert.ok(idx.indexOf('personal-sync.js?v=0.6.84')>0&&idx.indexOf('personal-sync.js?v=0.6.84')<idx.indexOf('app.js?v=0.6.84'));assert.ok(sw.includes("'personal-sync.js?v=0.6.84'"));
 assert.ok(a.includes("    store = next;\n    sync?.tripsChanged();\n    return true;"),'every local save marks the backup');
 assert.ok(a.includes("if(syncId!==user.id)startSync(user.id);void sync?.tick();"),'starts only after the server confirmed the session');
 assert.ok(a.includes("  function clearMember() {\n    authEpoch++;\n    stopSync();"),'sign-out stops the backup');
 assert.ok(a.includes('data-act="syncNow"')&&a.includes('data-sync-status'),'마이 shows backup status');
 assert.ok(diaryJs.includes("savedAt: new Date().toISOString() };")&&diaryJs.includes("onSaved?.(date);"),'diary marks the saved day');
 assert.ok(sql.includes('on delete cascade')&&sql.includes("revoke all on table travel_shared.personal_backups from public, anon, authenticated;")&&sql.includes('grant execute on function public.travel_personal_backup(jsonb) to authenticated;')&&sql.includes("auth.jwt()->>'session_id'"));
 assert.ok(privacy.includes('<b>서버 자동 백업</b>')&&privacy.includes('회원 본인만 조회')&&terms.includes('제9조 기기에 저장되는 기록과 서버 백업'),'policy matches backup');
 console.log('PASS: v0.6.72 personal trips/diary server backup — upload, restore on a new device, two-device merge, newer diary wins, per-account isolation, missing server function, expired login, stop on account switch, size limit');}

{const sql=read('db-drafts/personal-backup.sql');assert.ok(sql.includes('pg_advisory_xact_lock'));assert.ok(sql.includes("input->>'expected_owner' is distinct from me::text"));assert.ok(read('app.js').includes('const ownDiary = diary'));console.log('PASS: backup account binding and first-write serialization');}

// v0.6.73: 생존 키트 나라 확대 · 직접 입력한 여행지 이름으로 나라 찾기 · 내 여행 메뉴 안내
{const a=read('app.js'),w={};vm.runInNewContext(read('data.js'),{window:w});const D=w.DATA;
 const src=a.slice(a.indexOf('  function matchCountry(name) {'),a.indexOf('  function kitOf(t)'));const f=vm.runInNewContext(src+';({matchCountry,countryKey})',{D,Object,String});
 for(const [name,key] of [['바르셀로나','europe'],['하와이 호놀룰루','usa'],['괌 PIC','guam'],['세부 막탄','philippines'],['런던 근교','uk'],['시드니','australia'],['상하이 디즈니','china'],['홍콩 마카오','hongkong'],['발리 우붓','indonesia'],['나트랑','vietnam'],['삿포로 눈축제','japan'],['아이슬란드',null],['빈티지 마켓',null],['빈',  'europe']])assert.equal(f.matchCountry(name),key,name);
 assert.equal(f.countryKey({kind:'abroad',country:'other',dest:'뉴욕'}),'usa','existing typed trips use the name');assert.equal(f.countryKey({kind:'abroad',country:'japan',dest:'뉴욕'}),'japan','a chosen country wins');assert.equal(f.countryKey({kind:'home',country:'korea',dest:'괌'}),'korea');assert.equal(f.countryKey({kind:'abroad',dest:'아무데나'}),'other');
 for(const [key,list] of Object.entries(D.destinations)){assert.ok(D.kits[key],'kit for '+key);assert.ok(list.length>0);}
 for(const p of D.places.abroad)assert.ok(D.kits[p.country],p.name);
 for(const [key,k] of Object.entries(D.kits)){assert.ok(k.label&&Array.isArray(k.facts)&&k.facts.length>=2&&Array.isArray(k.apps),key);for(const app of k.apps)assert.ok(D.appSites[app],key+' app '+app);
  if(key!=='other'&&key!=='korea'){assert.ok(k.facts.some(([,v])=>/^[0-9]{3,4}$/.test(v)),key+' has a callable emergency number');assert.ok(a.includes(k.currency+": '"),key+' currency symbol');}}
 assert.ok(a.includes("draft.country = draft.kind === 'home' ? 'korea' : (matchCountry(draft.dest) || 'other');"),'typed destination matched on create');
 const g=read('menu-guide.js'),idx=read('index.html'),sw=read('sw.js');
 for(const f of ['index.html','shared.html','groups.html'])assert.ok(read(f).includes('menu-guide.js?v=0.6.84'),f);assert.ok(sw.includes("'menu-guide.js?v=0.6.84'"));
 assert.deepEqual(['나의 여행','함께 여행','길동무','지난 여행'].map(t=>g.includes("'"+t+"'")),[true,true,true,true]);assert.ok(a.includes('data-act="menuGuide"')&&a.includes("menuGuide() { window.travelMenuGuide?.reset(); go('#/trip'); },"));
 const b=read('tests/browser-checks.cjs');assert.ok(b.includes("nav: left swipe goes back to home")&&b.includes("guide: stays closed")&&b.includes("kit: '+dest+' → '+label"),'browser checks cover navigation, guide and kit');
 console.log('PASS: v0.6.73 survival kit 13 countries + typed destination matching, menu guide, behaviour navigation checks');}

// v0.6.76: 새 주소(trip.icheong.com) 이사 준비. 주소 전환은 GitHub Pages 설정에서 하고, 앱은 옛·새 주소 모두에서 그대로 동작해야 한다.
{const d=read('domain-move.js'),sw=read('sw.js');
 assert.ok(d.includes("const NEW_HOST = 'trip.icheong.com';"));for(const f of ['index.html','shared.html','groups.html'])assert.ok(read(f).includes('domain-move.js?v=0.6.84'),f);assert.ok(sw.includes("'domain-move.js?v=0.6.84'"));
 assert.ok(!fs.existsSync(new URL('CNAME',root)),'CNAME is set at cut-over in Pages settings, not by this release');
 // 앱이 옛 경로(/travel-app/)나 옛 주소를 직접 쓰지 않아야 새 주소 루트(/)에서 동작한다
 for(const f of fs.readdirSync(new URL('./',root)).filter(n=>/\.(js|html|webmanifest|json)$/.test(n)&&!n.startsWith('supabase-')&&n!=='domain-move.js'&&n!=='icheong-sso.js'))assert.ok(!/github\.io|\/travel-app\//.test(read(f)),f+' has no hard-coded old address');
 // icheong-sso.js 는 세 서비스 공통 SSO 복귀 주소 허용 목록(서버 icheong_sso_redirect_ok 와 같은 정확한 주소)만 담고, 자기 주소는 location 으로 정한다
 {const s=read('icheong-sso.js');assert.ok(s.includes("trip: ['https://logincj74-bit.github.io/travel-app/sso.html', 'https://trip.icheong.com/sso.html']"));assert.ok(s.includes('location.origin + location.pathname'));assert.equal((s.match(/github\.io/g)||[]).length,2);}
 const m=JSON.parse(read('manifest.webmanifest'));assert.equal(m.start_url,'./');assert.equal(m.scope,'./');
 const b=read('tests/browser-checks.cjs');assert.ok(b.includes("new address: app works at site root")&&b.includes("old address: move notice"));
 console.log('PASS: v0.6.76 domain move notice (old and new address), no hard-coded address, app runs at the new site root');}

{const icons=read('journey-icons.svg');for(const k of ['police','rescue','consular'])assert.ok(icons.includes('id="'+k+'"'));assert.ok(app.includes('emergency-grid')&&app.includes("art(key,48)")&&app.includes('emergency-wide'));assert.ok(read('premium.css').includes('grid-column:1/-1'));console.log('PASS: general emergency contact icons, full-width consular card and telephone links preserved');}

{const h=read('travel-history.js');for(const p of ['terms.html','privacy.html']){assert.ok(h.includes("'"+p+"'"));const d=read(p);assert.ok(d.includes('data-page-back')&&d.includes('data-page-forward')&&d.includes('policy-nav')&&d.includes('account-swipe.js?v=0.6.84'));}assert.ok(read('premium.css').includes('.policy-page .policy-nav{position:sticky'));console.log('PASS: policy documents are in app history, sticky navigation and swipe wiring');}

// v0.6.77: 비밀번호 변경·분실 복구(이메일 재설정, 운영자 일회용 복구 코드). 서버 SQL·Edge Function은 저장소에 두고 운영 적용은 ChatGPT가 검토 후 한다.
{const acc=read('account-native.js'),op=read('operator.js'),adm=read('password-admin.js'),opHtml=read('operator.html'),sql=read('db-drafts/password-recovery.sql'),edge=read('supabase/functions/travel-password/handler.js'),idx=read('supabase/functions/travel-password/index.ts'),ci=read('.github/workflows/travel-release-checks.yml');
 assert.ok(acc.includes("functions.invoke('travel-password'")&&acc.includes("action: 'change'")&&acc.includes("action: 'redeem'"));
 assert.ok(acc.includes('resetPasswordForEmail(email, { redirectTo })')&&acc.includes("'?recovery=email'")&&acc.includes("verifyOtp({ token_hash: tokenHash, type: 'recovery' })")&&acc.includes("signOut({ scope: 'others' })"),'email reset with PKCE code or token_hash, other sessions ended');
 assert.ok(acc.includes('recoverySession(data.session)'),'only a recovery session opens the new-password form (not an existing password login)');
 assert.ok(acc.includes('비밀번호를 잊으셨나요?')&&acc.includes('비밀번호 변경')&&acc.includes('data-match-note')&&acc.includes("aria-pressed"));
 assert.ok(acc.includes('가입 여부는 알리지 않는다'),'reset request does not reveal whether the email is registered');
 assert.ok(opHtml.indexOf('password-admin.js?v=0.6.84')>0&&opHtml.indexOf('password-admin.js?v=0.6.84')<opHtml.indexOf('operator.js?v=0.6.84'));assert.ok(op.includes('window.mountPasswordAdmin?.(panel, app)'));assert.ok(op.indexOf('mountPasswordAdmin')>op.indexOf('if (access.operator)'),'operator-only mount');
 assert.ok(sw.includes("'password-admin.js?v=0.6.84'")&&sw.includes("'account-native.js?v=0.6.84'"));
 assert.ok(adm.includes("app.rpc('travel_password_recovery'")&&adm.includes("confirmed: 'true'")&&!adm.includes('localStorage'),'code is never stored on the device');
 for(const f of fs.readdirSync(new URL('..',import.meta.url)).filter(f=>/\.(js|html)$/.test(f)&&!/^supabase-[0-9.]+\.js$/.test(f))){const t=read(f);assert.ok(!/service_role|sb_secret_|SERVICE_ROLE|c2VydmljZV9yb2xl/.test(t),f+' must not contain a service key');}
 assert.ok(/enable row level security/.test(sql)&&/revoke all on travel_shared\.password_recovery_codes from public, anon, authenticated/.test(sql)&&/grant execute on function public\.travel_password_service\(jsonb\) to service_role/.test(sql)&&!/grant execute on function public\.travel_password_service\(jsonb\) to authenticated/.test(sql));
 assert.ok(sql.includes("interval '15 minutes'")&&sql.includes('code_hash bytea')&&sql.includes('for update of r')&&sql.includes("revoked_reason = 'reissued'")&&sql.includes('attempts + 1 >= 5')&&sql.includes('travel_shared.app_operator'),'15 min, hash only, row lock, reissue, 5 tries, operator table');
 assert.ok(!/user_metadata|raw_user_meta_data/.test(sql.split('\n').filter(l=>!l.trim().startsWith('--')).join('\n'))&&!/user_metadata/.test(edge),'permissions never come from user_metadata');
 assert.ok(edge.includes("'https://logincj74-bit.github.io', 'https://trip.icheong.com'")&&idx.includes("Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')")&&idx.includes('--no-verify-jwt'));
 assert.ok(ci.includes('node tests/password-edge.test.mjs')&&ci.includes('node tests/password-checks.cjs')&&ci.includes('tests/sql/password-recovery.test.cjs'),'new checks run in CI');
 console.log('PASS: v0.6.77 password change, email reset, operator one-time recovery codes (server-checked, hashed, 15 min, single use)');}

// v0.6.78: 회원 복구 요청 → 운영자 기기 푸시 → 요청에서 바로 코드 발급 → 문자·공유·복사 → 회원 새 비밀번호 → 서버가 완료 기록 (정적 연결 검사)
{const acc=read('account-native.js'),inbox=read('recovery-inbox.js'),op=read('operator.js'),opHtml=read('operator.html'),sw=read('sw.js'),a=read('app.js'),sql=read('db-drafts/password-recovery.sql'),edge=read('supabase/functions/travel-password/handler.js'),idx=read('supabase/functions/travel-password/index.ts'),ci=read('.github/workflows/travel-release-checks.yml'),privacy=read('privacy.html');
 assert.ok(acc.includes("action: 'request'")&&acc.includes("'recovery-request'")&&acc.includes('travel-recovery-request'),'member request form and on-device pending marker');
 assert.ok(opHtml.indexOf('recovery-inbox.js?v=0.6.84')>0&&opHtml.indexOf('recovery-inbox.js?v=0.6.84')<opHtml.indexOf('operator.js?v=0.6.84')&&sw.includes("'recovery-inbox.js?v=0.6.84'"));
 assert.ok(op.indexOf('mountRecoveryInbox')>op.indexOf('if (access.operator)')&&op.includes("'account.html?return=operator'"),'operator-only inbox, login returns to the request');
 assert.ok(inbox.includes("action: 'issue', account: r.account, request: r.id")&&inbox.includes("data-send=\"sms\"")&&inbox.includes('navigator.share ?')&&inbox.includes("action: 'contacted'")&&!inbox.includes('localStorage'),'issue from the request, sms/share/copy, code never stored');
 assert.ok(sw.includes("['recovery', 'recovery-done', 'recovery-test'].includes(info.type)")&&sw.includes("new URL('operator.html', self.registration.scope)"),'push → operator page');
 assert.ok(a.includes("action:'pending'")&&a.includes('data-recovery-link'),'my menu pending count');
 assert.ok(/create table if not exists travel_shared\.password_recovery_requests/.test(sql)&&/revoke all on travel_shared\.recovery_alert_devices from public, anon, authenticated/.test(sql)&&sql.includes("elsif act = 'finish' then"));
 assert.ok(edge.includes("body.action === 'request'")&&edge.includes("action: 'finish'")&&edge.indexOf("action: 'finish'")>edge.indexOf('const saved = await setPassword')&&idx.includes("admin.rpc('travel_recovery_push_settings')"),'completion only after password saved; keys from the existing push settings (v0.6.80)');
 assert.ok(ci.includes('tests/recovery-edge.test.mjs')&&ci.includes('tests/sql/recovery-requests.test.cjs')&&ci.includes('tests/recovery-e2e.cjs'));
 assert.ok(privacy.includes('비밀번호 찾기 이용 시')&&privacy.includes('90일'),'privacy policy discloses recovery requests');
 console.log('PASS: v0.6.78 member recovery request → operator push → issue from request → SMS/share/copy → completion recorded server-side');}
// v0.6.79: 공동 일기 대표 사진 촬영·변경·삭제(서버 권한 확인), 날짜·시간 입력 넘침 방지
{const s=read('shared.js'),css=read('shared.css'),sql=read('db-drafts/diary-photo.sql'),ci=read('.github/workflows/travel-release-checks.yml');
 assert.ok(s.includes("app.rpc('travel_diary_photo'")&&s.includes("data-diary-photo=\"delete\"")&&s.includes("capture=\"environment\" data-diary-photo-input=\"camera\""),'diary photo controls');
 assert.ok(s.includes("const canDelete=!!photo&&!!state?.can_delete"),'delete button only when the server says so (hidden before SQL)');
 assert.ok(s.indexOf("await rpc('photo',{day,photo})")<s.indexOf("result='대표 사진을 저장했어요.'"),'screen changes only after the server saved');
 assert.ok(!s.includes("form('photo',field('대표 사진'"),'old file form replaced');
 assert.ok(/delete from travel_shared\.photos where trip = trip_id and day = day_value;/.test(sql)&&!/delete from travel_shared\.notes/.test(sql)&&/grant execute on function public\.travel_diary_photo\(jsonb\) to authenticated/.test(sql)&&/revoke all on function public\.travel_diary_photo\(jsonb\) from public, anon, authenticated/.test(sql),'delete only this day photo, members only');
 assert.ok(css.includes('.shared-screen input[type=date],.shared-screen input[type=time]{display:block;width:100%;min-width:0;max-width:100%'),'date/time inputs stay inside cards (shared + groups)');
 assert.ok(ci.includes('tests/diary-photo-checks.cjs')&&ci.includes('tests/sql/diary-photo.test.cjs'));
 console.log('PASS: v0.6.79 diary cover photo take/change/delete with server permission, date inputs inside cards');}
// v0.6.80: 복구 요청 알림이 기존 모임 알림 VAPID 키 쌍을 서버 안에서 재사용, 키 형식 정리(선행 0바이트), 결과 구분
{const idx=read('supabase/functions/travel-password/index.ts'),h=read('supabase/functions/travel-password/handler.js'),w=read('supabase/functions/travel-password/webpush.js'),sql=read('db-drafts/recovery-push-keys.sql'),inbox=read('recovery-inbox.js'),ci=read('.github/workflows/travel-release-checks.yml');
 assert.ok(!idx.includes("Deno.env.get('VAPID"),'no separate VAPID secrets needed');
 assert.ok(/grant execute on function public\.travel_recovery_push_settings\(\) to service_role;/.test(sql)&&/revoke all on function public\.travel_recovery_push_settings\(\) from public, anon, authenticated;/.test(sql)&&!/worker_token'/.test(sql.replace(/--[^\n]*/g,''))&&!/\b(insert|update|delete)\b/i.test(sql.replace(/--[^\n]*/g,'')),'service_role only, read only, no worker token');
 assert.ok(w.includes('if (d.length < 32) { const full = new Uint8Array(32); full.set(d, 32 - d.length); d = full; }')&&w.includes('export async function checkVapidPair'),'leading-zero private keys padded, pair verified');
 assert.ok(h.includes("out.expired === devices.length ? 'expired'")&&h.includes("'push_rejected'")&&!/log\([^)]*(privateKey|private_key)/.test(h),'result categories, keys never logged');
 for(const f of ['supabase/functions/travel-password/handler.js','supabase/functions/travel-password/webpush.js','supabase/functions/travel-password/index.ts','recovery-inbox.js'])assert.ok(!/[A-Za-z0-9_-]{43}\b/.test(read(f).replace(/https?:\/\/\S+/g,'')),f+' has no hard-coded key');
 assert.ok(inbox.includes('실제 수신을 보장하지 않아요')&&inbox.includes('기기 알림 권한 미허용'),'accepted is not shown as delivered');
 assert.ok(ci.includes('tests/sql/recovery-push-keys.test.cjs')&&ci.includes('for i in 1 2 3 4 5; do node tests/recovery-edge.test.mjs'));
 console.log('PASS: v0.6.80 recovery alerts reuse the existing group push key pair server-side (no secrets), leading-zero keys, accurate test results');}
// v0.6.81: 이 기기 점검 화면(실기기 점검을 휴대폰에서 직접, 결과는 이 기기에만 + 복사)
{const h=read('device-check.html'),j=read('device-check.js'),a=read('app.js'),sw=read('sw.js'),th=read('travel-history.js'),ci=read('.github/workflows/travel-release-checks.yml');
 assert.ok(h.includes('device-check.js?v=0.6.84')&&h.includes('shared.css?v=0.6.84')&&h.includes('data-page-nav'),'page wiring');
 assert.ok(sw.includes("'device-check.html', 'device-check.js?v=0.6.84'")&&th.includes("'device-check.html'")&&a.includes('href="device-check.html"'));
 assert.ok(!/\.rpc\(|functions\.invoke|fetch\(/.test(j),'device check sends nothing to the server');
 assert.ok(!/user\.email|user\.phone|\.email\b/.test(j),'report has no personal identity');
 assert.ok(ci.includes('node tests/device-check-checks.cjs'));
 console.log('PASS: v0.6.81 device check page (auto checks, one-tap manual checks, local results, copy report)');}
// v0.6.82: 사진 Storage(새 사진부터), 기존 base64 표시 유지, SQL 초안 롤백 주석 안전
{const ps=read('photo-store.js'),sh=read('shared.js'),a=read('app.js'),g=read('groups.js'),sql=read('db-drafts/photo-storage.sql'),sw=read('sw.js'),ci=read('.github/workflows/travel-release-checks.yml');
 for(const [f,next] of [['shared.html','shared.js'],['groups.html','groups.js'],['index.html','app.js']]){const h=read(f);assert.ok(h.indexOf('photo-store.js?v=0.6.84')>0&&h.indexOf('photo-store.js?v=0.6.84')<h.indexOf(next+'?v=0.6.84'),f+' loads photo-store before '+next);}
 assert.ok(sw.includes("'photo-store.js?v=0.6.84'"));
 assert.ok(ps.includes("upsert: false")&&ps.includes("folder + '/' + newId() + '.jpg'")&&ps.includes("createSignedUrls(need, TTL)"),'unique file names, never overwrite, batched signed URLs with cache');
 assert.ok(sh.indexOf("await store.upload(app,'trip-photos','trip/'+active+'/diary/'+day,photo);await photoRpc('diary-set'")>0&&sh.includes("else await rpc('photo',{day,photo});"),'diary: storage when ready, legacy otherwise');
 assert.ok(a.includes("ps.upload(client, 'personal-photos', accountId + '/profile', photo)")&&g.includes("photoStore.upload(api,'personal-photos',groupCoverId+'/group-cover'"));
 assert.ok(/create policy "travel photos read" on storage\.objects for select to authenticated/.test(sql)&&/create policy "travel photos upload" on storage\.objects for insert to authenticated/.test(sql)&&!/create policy[^;]*for (update|delete)/i.test(sql),'storage: read/upload only, no client update/delete');
 assert.ok(/values \('trip-photos', 'trip-photos', false, 1048576, array\['image\/jpeg'\]\)/.test(sql),'private 1MB JPEG buckets');
 assert.ok(!/\bdelete from travel_shared\.(photos|trip_covers)\b(?![^;]*where)/.test(sql)&&!/update travel_shared\.(photos|trip_covers) set photo = null(?![^;]*where)/.test(sql),'no mass deletes/updates of existing photos');
 // 모든 SQL 초안: "롤백" 안내 아래에 주석이 아닌 drop/delete/revoke 줄이 없어야 한다(주석이 실행문으로 바뀌는 사고 방지)
 for(const f of fs.readdirSync(new URL('db-drafts/',root)).filter(n=>n.endsWith('.sql'))){const lines=read('db-drafts/'+f).split('\n');const k=lines.findIndex(l=>/^--\s*롤백/.test(l));if(k<0)continue;for(const l of lines.slice(k+1))assert.ok(!/^\s*(drop|delete|revoke|truncate|alter)\b/i.test(l),f+': executable rollback line: '+l);}
 assert.ok(ci.includes('node tests/photo-storage-checks.cjs')&&ci.includes('tests/sql/photo-storage.test.cjs'));
 console.log('PASS: v0.6.82 photo storage (new photos), legacy display kept, read/upload-only policies, rollback comments stay comments');}


// v0.6.83 개인 세줄일기 사진 Storage (정적 검사. 동작은 tests/personal-photo-checks.cjs, SQL 규칙은 tests/sql/diary-photo-storage.test.cjs)
{const sync=read('personal-sync.js'),store=read('photo-store.js'),sql=read('db-drafts/diary-photo-storage.sql'),idx=read('index.html'),sw=read('sw.js'),ci=read('.github/workflows/travel-release-checks.yml'),appSrc=read('app.js'),dj=read('diary.js');
 for(const f of ['personal-sync.js','photo-store.js','diary.js','app.js'])assert.ok(idx.includes(f+'?v=0.6.84')&&sw.includes(f+'?v=0.6.84'),f+' cache version');
 assert.ok(sync.includes("'personal-photos', accountId + '/diary/' + date")&&sync.includes('store.uploadBlob')&&!sync.includes('scaleTravelPhoto'),'diary photos uploaded as-is (no re-compression) to the own folder');
 assert.ok(sync.includes('store.download(client, \'personal-photos\', path)')&&sync.includes("throw Object.assign(new Error('verify'), { code: 'verify_failed' })"),'uploaded file re-downloaded and hash-checked before recording');
 assert.ok(sync.includes('status?.photo_storage')&&sync.includes('putBase64'),'old server: base64 backup as before');
 assert.ok(store.includes('upsert: false')&&store.includes('const MAX = 1048576')&&store.includes('function clear()'),'unique files, 1MiB limit, cache clear');
 assert.ok(appSrc.includes('window.travelPhotoStore?.clear?.()'),'logout/account switch forgets signed URLs');
 assert.ok(dj.includes('draft.photo === draft.savedPhoto'),'text-only edit keeps the uploaded file');
 assert.ok(/legacy_body = coalesce\(travel_shared\.personal_backups\.legacy_body/.test(sql)&&sql.includes("raise exception 'photo mismatch'")&&sql.includes("pg_advisory_xact_lock"),'original base64 kept, hash check vs original, per-account lock kept');
 assert.ok(!/delete from (storage\.objects|travel_shared\.personal_backups)/i.test(sql.split('-- 롤백')[0])&&!/create policy/i.test(sql),'no deletes, storage policies unchanged');
 assert.ok(sql.includes("revoke all on function public.travel_personal_backup(jsonb) from public, anon;")&&sql.includes("revoke all on function public.travel_photo_storage_report() from public, anon, authenticated;"),'grants unchanged');
 assert.ok(ci.includes('node tests/personal-photo-checks.cjs')&&ci.includes('tests/sql/diary-photo-storage.test.cjs'));
 console.log('PASS: v0.6.83 diary photos to Storage (verified upload, original kept, old server compatible)');}



// Bulk sharing regression: exercise actual mounted handlers, not just markup.
{
 const assertShare=async(kind)=>{
  const nodes=new Map();const node=key=>{if(!nodes.has(key))nodes.set(key,{value:'',disabled:false,textContent:'',focus(){},select(){}});return nodes.get(key);};
  const editor={innerHTML:'',querySelector:node,querySelectorAll:()=>[]};
  const details={open:true},status={textContent:''};
  const host={innerHTML:'',querySelector:k=>k==='details'?details:k==='[data-bulk-editor]'?editor:status};
  const w={};let payload,clipboard='';
  const navigator={clipboard:{writeText:async v=>{clipboard=v;}}};
  if(kind!=='unsupported')navigator.share=async v=>{payload=v;if(kind==='abort')throw Object.assign(Error('cancel'),{name:'AbortError'});if(kind==='error')throw Error('share failed');};
  vm.runInNewContext(read('bulk-invite.js'),{window:w,navigator,crypto:{randomUUID:()=> '12345678-1234-1234-1234-123456789012'}});
  w.travelBulkInvite.mount(host,{title:'친구',load:async()=>({title:'',date:'',plan:''}),create:async()=>({url:'https://example.com/groups.html#invite=test',token:'test'})});
  await details.ontoggle();await node('[data-bulk-make]').onclick();await node('[data-bulk-share]').onclick();
  const feedback=node('[data-bulk-feedback]').textContent;assert.ok(feedback);
  if(kind==='unsupported')assert.ok(clipboard.includes('#invite=test'));else{assert.equal(payload.url,'https://example.com/groups.html#invite=test');assert.ok(!payload.text.includes('#invite=test'));}
  if(kind==='abort'||kind==='error')assert.ok(feedback.includes('복사'));
 };
 for(const kind of ['success','unsupported','abort','error'])await assertShare(kind);
 console.log('PASS: bulk share payload, unavailable share fallback and visible failures');
}
