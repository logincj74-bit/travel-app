(() => {
  'use strict';
  const app = window.travelAuth;
  const content = document.querySelector('#content');
  const message = document.querySelector('#message');
  const requestedView = new URLSearchParams(location.search).get('view');
  const views = {plan:'공동 일정',pack:'공동 준비물',expenses:'공동 경비 · 정산',claims:'비용 청구 · 입금',report:'여행 PDF',diary:'공동 일기'};
  const selectedView = Object.hasOwn(views,requestedView) ? requestedView : '';
  const tripIcons={plan:['#5795dc','<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18M8 14h2m4 0h2m-8 3h2m4 0h2"/>'],pack:['#54ad79','<rect x="5" y="5" width="14" height="17" rx="2"/><rect x="9" y="2" width="6" height="5" rx="1"/><path d="m8 14 3 3 5-6"/>'],expenses:['#c89538','<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8v4H8zM8 14h1m3 0h1m3 0h1M8 18h1m3 0h1m3 0h1"/>'],claims:['#419da9','<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 13h7m-7 3h4m5-3h2m-2 3h2"/>'],report:['#d47c75','<path d="M6 2h8l5 5v15H6zM14 2v6h5M9 13h7m-7 4h7"/>'],diary:['#a77bcf','<rect x="5" y="3" width="15" height="19" rx="2"/><path d="M5 18h15M9 9c0-3 4-3 4 0 0-3 4-3 4 0 0 2-4 5-4 5s-4-3-4-5z"/>'],manage:['#719c7f','<path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/>']};
  const tripIcon=key=>'<svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="'+tripIcons[key][0]+'" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+tripIcons[key][1]+'</svg>';
  let focusedView = false;
  let currentView=requestedView==='manage'?'manage':selectedView||'plan';
  const localId = new URLSearchParams(location.search).get('local');
  const legacyFriends = new URLSearchParams(location.search).has('friends');
  // Keep common feature pickers cross-category; normal family list never shows group trips.
  const selectTravelList = (rows, mode) => (Array.isArray(rows) ? rows : []).filter(t => t && t.id && (mode === 'all' || (Object.hasOwn(t,'room') && !t.room && (mode === 'friends' ? t.audience === 'friends' : t.audience === 'family'))));
  const audienceName = { family: '가족여행', friends: '친구여행' };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
  const dateOnly = date => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,10);
  let day = dateOnly(new Date());
  let active = new URLSearchParams(location.search).get('trip');
  let pending = false;
  let lastView = '';
  let inviteToken;
  let draft;
  let unsaved = false;
  let memberId;
  let expenseData;
  let claimAttempt;
  let expenseAttempt;
  const say = text => { message.textContent = text; };
  const input = (name, value = '', type = 'text', extra = '') =>
    '<input name="' + name + '" type="' + type + '" value="' + escape(value) + '" ' + extra + '>';
  const field = (label, control) => '<label>' + label + control + '</label>';
  const button = text => '<button class="btn primary" type="submit">' + text + '</button>';
  const form = (action, fields) => '<form data-action="' + action + '">' + fields + '</form>';
  const section = (title, body, id='') => '<section'+(id?' id="'+id+'" tabindex="-1"':'')+'><h2>' + title + '</h2>' + body + '</section>';

  function readLocal(id) {
    try { return JSON.parse(localStorage.getItem('travel-app-v1'))?.trips?.find(trip => trip.id === id); }
    catch { return undefined; }
  }

  function copyItems(trip) {
    if (!trip) return [];
    const presets = window.DATA.pack;
    const pack = Array.isArray(trip.packList) ? trip.packList : [
      ...presets.base[trip.kind === 'home' ? 'home' : 'abroad'],
      ...Object.keys(trip.who || {}).filter(name => trip.who[name]).flatMap(name => presets[name] || []),
      ...(trip.packExtra || [])
    ];
    const items = [];
    for (const [offset, plans] of Object.entries(trip.plan || {})) {
      if (!Array.isArray(plans)) continue;
      const date = trip.start ? new Date(trip.start + 'T12:00:00') : null;
      if (date) date.setDate(date.getDate() + Number(offset));
      for (const plan of plans) items.push({
        kind:'plan', name:String(plan.place || '').slice(0,160), day:date && !isNaN(date) ? dateOnly(date) : '',
        time:/^\d{2}:\d{2}$/.test(plan.time) ? plan.time : '', done:!!plan.done
      });
    }
    for (const name of new Set(pack)) if (typeof name === 'string') items.push({
      kind:'pack', name:name.slice(0,160), done:!!trip.packDone?.[name]
    });
    return items.filter(item => item.name.trim());
  }

  async function rpc(action, fields = {}) {
    const trashActions=['item-trash','expense-trash','claim-trash','line-trash','restore','purge','trash-list'];
    const {data,error} = await app.rpc(trashActions.includes(action)?'travel_record_trash':'travel_shared_action', {input:{action:action==='trash-list'?'list':action,trip:active,...fields}});
    if (error) throw error;
    return data;
  }

  function itemEditor(kind,item) {
    const values = item || {};
    return form(item ? 'edit' : 'add',
      input('kind',kind,'hidden') + input('id',values.id,'hidden') + input('version',values.version,'hidden') +
      field(kind === 'plan' ? '일정 이름' : '준비물 이름',input('name',values.name,'text','required maxlength="160"')) +
      (kind === 'plan' ? field('날짜',input('day',values.day,'date')) +
        field('시간',input('time',values.at_time?.slice(0,5),'time')) : '') +
      (item ? '<label class="shared-check"><input name="done" type="checkbox" ' + (item.done ? 'checked' : '') + '> 완료</label>' : '') +
      button(item ? '수정 저장' : '추가'));
  }

  function placeDetails(item) {
    const link = window.travelPlaces.mapLink(item.place_url);
    if (!link) return '';
    return (item.place_address ? '<small>' + escape(item.place_address) + '</small>' : '') +
      '<a href="' + escape(link.url) + '" target="_blank" rel="noopener noreferrer">' +
      window.travelPlaces.providers[link.provider].name + '에서 열기</a>';
  }

  function collection(items,kind) {
    return items.filter(item => item.kind===kind).map(item => '<article><strong>' + escape(item.name) + '</strong><small>' +
      escape([item.day,item.at_time?.slice(0,5),item.done ? '완료' : '',item.edited_by + ' 님 수정'].filter(Boolean).join(' · ')) +
      '</small>' + placeDetails(item) + '<details><summary>편집</summary>' + itemEditor(kind,item) + form('item-trash',input('id',item.id,'hidden')+input('version',item.version,'hidden')+button('휴지통 이동')) + '</details></article>').join('') +
      '<details><summary>' + (kind==='plan' ? '일정 추가' : '준비물 추가') + '</summary>' + itemEditor(kind) + '</details>';
  }

  let completion=null;
  async function completionRpc(action,fields={}){const {data,error}=await app.rpc('travel_trip_completion',{input:{action,trip:active,...fields}});if(error)throw error;return data;}
  function completionMarkup(){if(!completion)return '';return '<section class="completion-panel"><p><strong>'+(completion.completed_at?'여행 완료 · 보관 중':'진행 중인 여행')+'</strong>'+(completion.planned_end?' · 종료일 '+escape(completion.planned_end):'')+'</p>'+(completion.owner?'<details><summary>여행 마무리 설정</summary><label>여행 종료일<input id="completion-date" type="date" value="'+escape(completion.planned_end||'')+'"></label><button type="button" class="btn line" data-completion="end-date">종료일 저장</button><button type="button" class="btn primary" data-completion="'+(completion.completed_at?'reopen':'finish')+'">'+(completion.completed_at?'여행 다시 시작':'여행 마무리 · 보관')+'</button></details>':'')+'</section>';}
  let cover=null;
  // v0.6.82 사진 Storage: photoInfo = travel_photo('trip-get') 결과(경로만), photoUrls = 경로 → 보기 주소.
  // photoReady: null(모름) · true(Storage 사용) · false(서버 준비 전 → 기존 base64 방식 그대로)
  const store=window.travelPhotoStore;
  let photoInfo=null, photoUrls={}, photoReady=null;
  async function photoRpc(action,fields={}){
    if(!store)throw Object.assign(Error('no store'),{code:'not_ready'});
    try{return await store.rpc(app,{action,trip:active,...fields});}
    catch(error){if(error.code==='not_ready')photoReady=false;throw error;}
  }
  async function loadPhotoUrls(){
    const paths=[photoInfo?.cover?.path,photoInfo?.diary?.path].filter(Boolean);
    photoUrls=paths.length&&store?await store.urls(app,'trip-photos',paths).catch(()=>({})):{};
  }
  const coverSrc=value=>{const path=photoInfo?.cover?.path;if(path)return photoUrls[path]||'';return /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value?.photo||'')?value.photo:'';};
  const hasCover=value=>!!(photoInfo?.cover?.path||coverSrc(value));
  async function coverRpc(action,photo){
    const {data,error}=await app.rpc('travel_trip_cover',{input:{action,trip:active,photo}});
    if(error)throw error;return data;
  }
  function coverMarkup(value){
    const photo=hasCover(value);const src=coverSrc(value);
    return (src?'<img class="trip-cover-image" src="'+escape(src)+'" alt="공동 여행 대표 사진">':'')+
      (value?.owner?'<div class="trip-cover-controls"><button type="button" data-cover="camera">사진 촬영</button><button type="button" data-cover="library">'+(photo?'사진 변경':'사진 추가')+'</button>'+(photo?'<button type="button" data-cover="delete">사진 삭제</button>':'')+'</div><input hidden type="file" accept="image/*" capture="environment" data-cover-input="camera"><input hidden type="file" accept="image/*" data-cover-input="library">':'');
  }
  function bindCover(){
    const hero=content.querySelector('.trip-cover-hero');if(!hero)return;
    const status=hero.nextElementSibling;
    async function change(action,file){
      if(pending)return;pending=true;
      hero.querySelectorAll('button').forEach(b=>b.disabled=true);
      status.textContent='처리 중…';
      try{
        const photo=file?await compressPhoto(file):undefined;
        if(photo&&photo.length>1000000)throw Error('photo too large');
        if(photoReady){
          // Storage: 새 파일을 올린 뒤 경로를 기록하고, 기록까지 성공해야 화면을 바꾼다.
          if(action==='delete')await photoRpc('cover-delete');
          else{const path=await store.upload(app,'trip-photos','trip/'+active+'/cover',photo);await photoRpc('cover-set',{path});}
          [cover,photoInfo]=await Promise.all([coverRpc('get'),photoRpc('trip-get',{day})]);await loadPhotoUrls();
        }else cover=await coverRpc(action,photo);
        hero.querySelectorAll('.trip-cover-image,.trip-cover-controls,[data-cover-input]').forEach(n=>n.remove());
        hero.insertAdjacentHTML('beforeend',coverMarkup(cover));
        status.textContent=action==='delete'?'대표 사진을 삭제했어요.':'대표 사진을 저장했어요.';
      }catch(error){status.textContent=error?.code==='forbidden'||/owner only/.test(String(error?.message))?'여행장만 대표 사진을 바꿀 수 있어요. 기존 사진은 그대로예요.':'대표 사진을 변경하지 못했어요. 기존 사진은 그대로예요. 다시 시도해 주세요.';}
      finally{pending=false;hero.querySelectorAll('button').forEach(b=>b.disabled=false);}
    }
    hero.onclick=e=>{const b=e.target.closest('[data-cover]');if(!b||pending)return;const action=b.dataset.cover;if(action==='delete'){if(confirm('대표 사진을 삭제할까요? 기존 일기 사진은 유지됩니다.'))void change('delete');}else hero.querySelector('[data-cover-input="'+action+'"]')?.click();};
    hero.onchange=e=>{if(e.target.matches('[data-cover-input]')&&e.target.files?.[0]){const file=e.target.files[0];e.target.value='';void change('save',file);}};
  }
  // v0.6.79 공동 일기 대표 사진: 촬영·변경·삭제. 저장·변경은 기존 travel_shared_action('photo'),
  // 상태 확인·삭제는 travel_diary_photo(db-drafts/diary-photo.sql). 함수가 없으면(null) 삭제 버튼만 숨긴다.
  let diaryPhoto=null;
  async function diaryPhotoRpc(action){
    const {data,error}=await app.rpc('travel_diary_photo',{input:{action,trip:active,day}});
    if(error)throw error;return data;
  }
  function diaryPhotoMarkup(src){
    // 경로는 있는데 보기 주소를 못 받은 경우도 "사진 있음"으로 본다(버튼이 '사진 추가'로 바뀌지 않게)
    const photo=!!src||!!(photoInfo?.day===day&&photoInfo?.diary?.path);
    const state=diaryPhoto&&diaryPhoto.day===day?diaryPhoto:null;
    const canChange=!photo||!state||state.can_change;
    const canDelete=!!photo&&!!state?.can_delete;
    return (src?'<img class="shared-photo" alt="'+escape(day)+' 공동 일기 대표 사진" src="'+escape(src)+'">':photo?'<p class="diary-photo-empty">사진을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.</p>':'<p class="diary-photo-empty">오늘의 대표 사진을 남겨보세요.</p>')+
      (canChange||canDelete?'<div class="trip-cover-controls diary-photo-controls">'+
        (canChange?'<button type="button" data-diary-photo="camera">사진 촬영</button><button type="button" data-diary-photo="library">'+(photo?'사진 변경':'사진 추가')+'</button>':'')+
        (canDelete?'<button type="button" data-diary-photo="delete">사진 삭제</button>':'')+'</div>'+
        '<input hidden type="file" accept="image/*" capture="environment" data-diary-photo-input="camera"><input hidden type="file" accept="image/*" data-diary-photo-input="library">'
        :'<p class="diary-photo-note">사진을 올린 사람과 여행장만 바꾸거나 지울 수 있어요.</p>')+
      '<p class="trip-cover-status diary-photo-status" role="status" aria-live="polite"></p>';
  }
  function bindDiaryPhoto(){
    const box=content.querySelector('[data-diary-photo-box]');if(!box)return;
    const done=async text=>{await refresh(true);const status=content.querySelector('.diary-photo-status');if(status)status.textContent=text;};
    async function change(action,file){
      if(pending)return;pending=true;
      const status=box.querySelector('.diary-photo-status');
      box.querySelectorAll('button').forEach(b=>b.disabled=true);
      status.textContent=action==='delete'?'삭제하는 중…':'사진을 저장하는 중…';
      let result='';
      try{
        if(action==='delete'){
          const r=await diaryPhotoRpc('delete');
          result=r?.deleted?'이 날짜의 대표 사진을 삭제했어요. 일기 글은 그대로예요.':'이미 삭제된 사진이에요.';
        }else{
          // 새 사진을 서버에 저장한 뒤에만 화면의 사진을 바꾼다. 실패하면 기존 사진이 그대로 남는다.
          const photo=await compressPhoto(file);
          if(photo.length>1000000)throw Error('photo too large');
          if(photoReady){const path=await store.upload(app,'trip-photos','trip/'+active+'/diary/'+day,photo);await photoRpc('diary-set',{day,path});}
          else await rpc('photo',{day,photo});
          result='대표 사진을 저장했어요.';
        }
      }catch(error){
        const text=String(error?.message||'');
        status.textContent=/photo already set|access denied/.test(text)||error?.code==='forbidden'?'사진을 올린 사람과 여행장만 바꾸거나 지울 수 있어요. 기존 사진은 그대로예요.'
          :/too large/.test(text)?'사진이 너무 커요. 다른 사진을 골라 주세요. 기존 사진은 그대로예요.'
          :'사진을 '+(action==='delete'?'삭제':'저장')+'하지 못했어요. 기존 사진은 그대로예요. 다시 시도해 주세요.';
        box.querySelectorAll('button').forEach(b=>b.disabled=false);
        pending=false;return;
      }
      pending=false;
      await done(result);
    }
    box.onclick=e=>{const b=e.target.closest('[data-diary-photo]');if(!b||pending)return;const action=b.dataset.diaryPhoto;
      if(action==='delete'){if(confirm(day+' 공동 일기의 대표 사진을 삭제할까요?\n이 날짜의 사진만 지워지고, 일기 글과 다른 날짜 사진은 그대로예요.'))void change('delete');}
      else box.querySelector('[data-diary-photo-input="'+action+'"]')?.click();};
    box.onchange=e=>{if(e.target.matches('[data-diary-photo-input]')&&e.target.files?.[0]){const file=e.target.files[0];e.target.value='';void change('save',file);}};
  }
  let tripPeriod=null;
  async function periodRpc(action,fields={},trip=active){
    const {data,error}=await app.rpc('travel_trip_period',{input:{action,trip,...fields}});
    if(error)throw error;return data;
  }
  function validPeriod(start,end){
    const valid=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    return valid(start)&&valid(end)&&start<=end;
  }
  function periodLabel(start,end){
    if(!validPeriod(start,end))return '';
    const days=Math.round((Date.parse(end)-Date.parse(start))/86400000)+1;
    const fmt=d=>d.replaceAll('-','.');
    return fmt(start)+(start===end?'':' ~ '+fmt(end))+' · '+(days===1?'당일 여행':(days-1)+'박 '+days+'일');
  }
  function periodFields(start='',end='',required=true){
    return '<div class="trip-period-grid">'+field('여행 시작일',input('start',start,'date',required?'required':''))+field('여행 종료일',input('end',end,'date',required?'required':''))+'</div>';
  }
  function periodPanel(view){
    if(!tripPeriod)return '';
    const saved=validPeriod(tripPeriod.start,tripPeriod.end);
    const warning=saved&&(view.items||[]).some(i=>i.kind==='plan'&&i.day&&(i.day<tripPeriod.start||i.day>tripPeriod.end))?'<p class="trip-period-warning">여행 기간을 벗어난 일정이 있어요. 공동 일정에서 확인해 주세요. 기존 일정 날짜는 그대로 유지됩니다.</p>':'';
    if(!tripPeriod.owner)return warning;
    return '<section class="trip-period-panel"><details id="trip-period-editor"'+(saved?'':' open')+'><summary>▦ '+(saved?'여행 날짜 수정':'여행 날짜 설정')+'</summary>'+form('period-save',periodFields(tripPeriod.start||'',tripPeriod.end||'')+button(saved?'변경된 여행 날짜 저장':'여행 날짜 저장'))+'</details><p id="trip-period-status" role="status" aria-live="polite"></p>'+warning+'</section>';
  }
  function sharedTripDateLabel(items,plannedEnd){
    const valid=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    const dates=(items||[]).filter(i=>i.kind==='plan'&&valid(i.day)).map(i=>i.day).sort();
    const fmt=d=>d.replaceAll('-','.');
    const end=valid(plannedEnd)?plannedEnd:null;
    if(!dates.length)return end?'종료일 '+fmt(end):'여행 날짜 미설정';
    const first=dates[0],last=dates[dates.length-1];
    const finish=end&&end>last?end:last;
    return first===finish?fmt(first):fmt(first)+' ~ '+fmt(finish);
  }
  function participantMarkup(view){
    const members = (view.members || []).map(m => form('remove',input('member',m.id,'hidden')+'<span>'+escape(m.label)+' · 참여 중</span>'+button('공유 중지'))).join('');
    const invites = (view.invites || []).map(label => form('revoke',input('label',label,'hidden')+'<span>'+escape(label)+' · 초대 대기 중</span>'+button('초대 취소'))).join('');
    const requests = (view.requests || []).map(r => '<article><b>' + escape(r.label) + '</b><small>승인 대기 중</small>' +
      form('approve',input('member',r.id,'hidden')+button('이 여행 공유 승인')) +
      form('decline',input('member',r.id,'hidden')+button('신청 거절')) + '</article>').join('');
    return requests+members+invites;
  }
  let participantSignature='';
  let participantReading=false;
  async function refreshParticipants(existingView){
    const panel=content.querySelector('#shared-participants');
    if(!active||!panel||pending||document.hidden||participantReading)return;
    participantReading=true;
    try{const view=existingView||await rpc('get',{day});if(!view.owner||view.room||!panel.isConnected)return;const html=participantMarkup(view);if(html!==participantSignature&&!pending&&!panel.contains(document.activeElement)){panel.innerHTML=html;participantSignature=html;}}catch{}finally{participantReading=false;}
  }
  function renderTrip(view) {
    const ownLine = view.lines.find(line => line.mine);
    const diaryPath = photoInfo?.day===day ? photoInfo?.diary?.path : null;
    const safePhoto = diaryPath ? (photoUrls[diaryPath] || '') : /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(view.photo || '') ? view.photo : '';
    const lines = view.lines.map(line => '<div class="journal-line">' + escape(line.line) + '<small>' + escape(line.name) + '</small></div>').join('');
    const byDay = '<form id="note-date">' + field('날짜',input('day',day,'date','required')) + button('날짜 보기') + '</form>';
    const friendsDetail = !!view.room || view.audience === 'friends';
    document.querySelector('main h1').textContent = friendsDetail ? '길동무 여행' : '함께 여행';
    document.title = (friendsDetail ? '길동무 여행' : '함께 여행') + ' · 이청 TRIP';
    const subnav = document.querySelector('.trip-subnav');
    if(subnav) subnav.querySelectorAll('a').forEach(a=>{if(a.getAttribute('href')===(friendsDetail?'groups.html':'shared.html'))a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
    content.innerHTML = '<p>' + (view.room ? '<a href="groups.html?room=' + encodeURIComponent(view.room) + '">모임으로 돌아가기</a>' : friendsDetail ? '<a href="./#/past?tab=groups">지난 여행 › 길동무</a>' : '<a href="shared.html">함께 여행</a>') + '</p>' +
      '<section class="premium-landscape premium-trip-hero trip-cover-hero"><span class="premium-eyebrow">'+escape(audienceName[view.audience])+'</span><h2>'+escape(view.title)+'</h2><p class="trip-cover-date"><span aria-hidden="true">▦</span> '+escape(periodLabel(tripPeriod?.start,tripPeriod?.end)||sharedTripDateLabel(view.items,completion?.planned_end))+'</p><p>함께 만드는 여행 기록</p>'+coverMarkup(cover)+'</section><p class="trip-cover-status" role="status" aria-live="polite"></p>' +
      '<section aria-label="공동 여행 바로가기"><div class="grid2 trip-feature-grid">'+Object.entries(views).map(([key,label])=>'<button type="button" class="btn line trip-feature-card" data-view="'+key+'">'+tripIcon(key)+'<span>'+label+'</span></button>').join('')+'</div></section>' +
      ((view.owner||tripPeriod?.owner||completion?.owner)?'<section><button type="button" class="btn line trip-manage-card" data-view="manage">'+tripIcon('manage')+'<span><strong>여행 관리</strong><small>회원 초대 · 참여 관리 · 마무리</small></span><span aria-hidden="true">›</span></button></section>':'') +
      '<div id="view-manage" tabindex="-1" hidden><h2>여행 관리</h2>'+periodPanel(view) + completionMarkup()+
      (view.owner && !view.room ? section('이 여행에만 초대', '<div id="bulk-invite-trip"></div><div id="member-invite-trip" hidden></div><p class="mi-or">회원이 아니거나 이름을 모를 때는 초대 링크를 만들어 보내세요.</p>' + form('invite',field('초대할 사람 이름',input('label','','text','required maxlength="40"')) + button('초대 링크 만들기')) +
        '<div id="invite-link"></div><details><summary>참여 신청과 공유 중인 길동무</summary><button type="button" class="btn line" id="refresh-participants">참여 상태 새로고침</button><div id="shared-participants">' + participantMarkup(view) + '</div></details>') : '') + '</div>' +
      '<section><button type="button" class="btn line" id="record-trash">공동 기록 휴지통</button></section>' +
      '<section id="view-report" tabindex="-1"><h2>여행 기록</h2><button type="button" class="btn line" id="trip-report">여행 보고서 · PDF 저장</button></section>' +
      section('공동 일정표',collection(view.items,'plan'),'view-plan') + section('공동 준비물',collection(view.items,'pack'),'view-pack') +
      (expenseData ? window.travelExpenseMarkup(expenseData,memberId,view.owner) : section('공동 경비','<p>경비를 불러올 수 없어요. 새로고침해 주세요.</p>','view-expenses')) +
      (view.room && expenseData ? '<section><button type="button" class="btn line" id="settlement-sms">정산 문자 보내기 · 모임장 전용</button></section>' : '') +
      section('함께 쓰는 세줄일기',byDay + '<article>' +
        '<div class="diary-photo" data-diary-photo-box>' + diaryPhotoMarkup(safePhoto) + '</div>' +
        lines + '</article>' +
        (ownLine || view.lines.length < 3 ? form('line',field('내 한 줄',input('line',ownLine?.line,'text','maxlength="120" required')) + button('한 줄 저장')) + (ownLine ? form('line-trash', input('expected_line', ownLine.line, 'hidden') + '<button type="submit" class="btn line">내 한 줄 삭제</button>') : '') : '<p>오늘의 세 줄이 모두 채워졌어요.</p>'),'view-diary');
    bindCover();
    bindDiaryPhoto();
    participantSignature=participantMarkup(view);
    const refreshButton=content.querySelector('#refresh-participants');if(refreshButton)refreshButton.onclick=()=>void refreshParticipants();
    content.querySelectorAll('[data-completion]').forEach(b=>b.onclick=async()=>{const action=b.dataset.completion;if(action!=='end-date'&&!confirm(action==='finish'?'공동 여행을 마무리하고 보관할까요? 정산과 기록 편집은 계속 가능합니다.':'공동 여행을 다시 시작할까요? 기존 종료일 설정은 해제됩니다.'))return;b.disabled=true;try{await completionRpc(action,action==='end-date'?{end:content.querySelector('#completion-date').value}:{});await refresh(true);say('여행 상태를 저장했어요.');}catch{say('여행 상태를 저장하지 못했어요.');}finally{b.disabled=false;}});
    // v0.6.82: PDF에는 그림 데이터가 필요하므로 Storage 사진은 받아서 넣는다(기존 base64 사진은 그대로).
    const reportRpc=async(action,fields)=>{const v=await rpc(action,fields);
      if(action==='get'&&photoReady&&fields?.day){try{const info=await photoRpc('trip-get',{day:fields.day});if(info?.diary?.path){const data=await store.dataUrl(app,'trip-photos',info.diary.path);if(data)v.photo=data;}}catch{}}
      return v;};
    content.querySelector('#trip-report').onclick = () => window.travelReport({rpc:reportRpc,view,day,expenses:expenseData,say});
    if (view.owner && !view.room && window.travelBulkInvite) window.travelBulkInvite.mount(content.querySelector('#bulk-invite-trip'),{
      title:view.title,load:async()=>window.travelBulkInvite.info(view.title,tripPeriod,view.items),
      create:async label=>{const r=await rpc('invite',{label,multi_use:true});const url=new URL('shared.html',location.href);url.hash='invite='+encodeURIComponent(r.token);return {url:url.href,token:r.token};},
      revoke:async label=>{await rpc('revoke',{label});}
    });
    if (view.owner && !view.room && window.travelMemberInvite) window.travelMemberInvite.mount(content.querySelector('#member-invite-trip'), {
      api: app, accountId: memberId, scope: 'trip', id: active, title: view.title,
      createLink: async label => { const result = await rpc('invite', { label }); const link = new URL('shared.html', location.href); link.hash = 'invite=' + encodeURIComponent(result.token); return link.href; },
      // v0.6.67: 함께 여행 전용 앱 내부 초대(모임 초대 기능과 분리된 travel_trip_direct_invite)
      directInvite: target => tripDirect('invite', { trip: active, target }),
      sentTargets: async () => (await tripDirect('sent', { trip: active }))?.targets || [],
      cancelInvite: target => tripDirect('cancel', { trip: active, target }),
    });
    content.querySelector('#record-trash').onclick=async()=>{
      try{
        const data=await rpc('trash-list');
        if(document.querySelector('.record-trash-dialog[open]'))return;
        const dialog=document.createElement('dialog');dialog.className='record-trash-dialog';dialog.setAttribute('aria-labelledby','record-trash-title');
        const rows=Array.isArray(data.rows)?data.rows:[];
        dialog.innerHTML='<header class="trash-header"><h2 id="record-trash-title">공동 기록 휴지통</h2><button type="button" class="trash-x" data-close aria-label="닫기">×</button></header>'+
          (rows.length?'<p class="trash-hint">복원하거나 삭제할 기록을 선택하세요.</p><div class="trash-toolbar"><label><input type="checkbox" data-all> 전체 선택</label><span data-count>0개 선택</span></div><div class="trash-rows" data-rows></div><p class="trash-status" data-trash-status role="status"></p><div class="trash-actions"><button type="button" class="trash-primary" data-restore disabled>선택 복원</button>'+(data.owner?'<button type="button" class="trash-danger" data-purge disabled>영구 삭제</button>':'')+'</div>'+(data.owner?'<p class="trash-warning">영구 삭제한 기록은 복원할 수 없어요.</p>':''):'<div class="trash-empty"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M5 6l1 14h12l1-14M10 10v6m4-6v6"/></svg><strong>휴지통이 비어 있어요</strong><p>삭제한 공동 기록이 여기에 표시됩니다.</p></div>')+
          '<button type="button" class="'+(rows.length?'trash-close':'trash-primary')+'" data-close>닫기</button>';
        if(rows.length){
          for(const row of rows){const label=document.createElement('label'),check=document.createElement('input'),info=document.createElement('span'),name=document.createElement('strong'),date=document.createElement('small');label.className='trash-row';check.type='checkbox';check.value=row.id;check.dataset.record='';name.textContent=row.title||'공동 기록';date.textContent=new Date(row.removed_at).toLocaleString('ko-KR');info.append(name,date);label.append(check,info);dialog.querySelector('[data-rows]').append(label);}
          const checks=[...dialog.querySelectorAll('[data-record]')],all=dialog.querySelector('[data-all]'),actions=[...dialog.querySelectorAll('[data-restore],[data-purge]')];let working=false;
          const sync=()=>{const n=checks.filter(x=>x.checked).length;all.checked=n===checks.length;all.indeterminate=n>0&&n<checks.length;dialog.querySelector('[data-count]').textContent=n+'개 선택';actions.forEach(b=>b.disabled=working||!n);};
          all.onchange=()=>{checks.forEach(x=>x.checked=all.checked);sync();};checks.forEach(x=>x.onchange=sync);
          for(const action of ['restore','purge']){const b=dialog.querySelector('[data-'+action+']');if(b)b.onclick=async()=>{if(working)return;const ids=checks.filter(x=>x.checked).map(x=>x.value);if(!ids.length||!confirm(action==='purge'?'선택한 '+ids.length+'개 기록을 영구 삭제할까요? 복원할 수 없습니다.':'선택한 '+ids.length+'개 기록을 복원할까요?'))return;working=true;sync();try{await rpc(action,{ids});dialog.close();await refresh(true);say(action==='purge'?'기록을 영구 삭제했어요.':'기록을 복원했어요.');}catch{dialog.querySelector('[data-trash-status]').textContent='처리하지 못했어요. 권한과 연결 상태를 확인해 주세요.';}finally{working=false;sync();}};}
        }
        dialog.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>dialog.close());dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
      }catch{say('휴지통을 불러오지 못했어요.');}
    };
    const sms=content.querySelector('#settlement-sms');
    if(sms){const claims=document.getElementById('view-claims');if(claims)claims.insertAdjacentElement('afterend',sms.parentElement);}
    if(sms){sms.hidden=true;app.rpc('travel_settlement_sms_allowed',{trip_id:active}).then(({data,error})=>{if(!error&&data===true&&sms.isConnected)sms.hidden=false;}).catch(()=>{});sms.onclick=()=>window.travelSettlementSms({api:app,tripId:active,title:view.title,data:expenseData,me:memberId,say});}
    const focus = (key,scroll=true) => {
      if(key==='manage'&&!(view.owner||tripPeriod?.owner||completion?.owner))key='plan';
      currentView=key;
      for(const name of ['plan','pack','expenses','report','diary','manage']){const el=document.getElementById('view-'+name);if(el)el.hidden=name!==key&&!(name==='expenses'&&key==='claims');}
      content.querySelectorAll('[data-view]').forEach(b=>{b.classList.toggle('primary',b.dataset.view===key);b.classList.toggle('line',b.dataset.view!==key);b.setAttribute('aria-pressed',String(b.dataset.view===key));});
      const el=document.getElementById('view-'+key)||document.getElementById('view-expenses');if(el&&scroll){el.scrollIntoView({block:'start'});}
    };
    content.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{const url=new URL(location.href);url.searchParams.set('view',b.dataset.view);window.travelHistory.push(url.href);focus(b.dataset.view);});
    window.onpopstate=()=>{const key=new URLSearchParams(location.search).get('view');focus(Object.hasOwn(views,key)||key==='manage'?key:'plan',false);};
    focus(currentView,false);if(selectedView&&!focusedView){focusedView=true;if(selectedView==='report')content.querySelector('#trip-report').click();}
  }

  let refreshSequence=0, refreshReading=false;
  async function refresh(force = false) {
    if (!active) return;
    if (!force && (refreshReading || window.travelMenuSwipe?.dragging?.() || document.hidden || document.querySelector('dialog[open]') || pending || unsaved || content.contains(document.activeElement) || content.querySelector('#invite-link input, details[open], .member-invite[data-active]'))) { if(!refreshReading)void refreshParticipants(); return; }
    const sequence=++refreshSequence;refreshReading=true;
    try {
      const view = await rpc('get',{day});
      const [expensesResult,completionResult,coverResult,periodResult,diaryPhotoResult,photoResult]=await Promise.all([
        rpc('expenses').catch(()=>null),completionRpc('get').catch(()=>null),coverRpc('get').catch(()=>null),periodRpc('get').catch(()=>null),
        diaryPhotoRpc('state').catch(()=>null),
        photoReady===false?null:photoRpc('trip-get',{day}).then(r=>{photoReady=true;return r;},()=>null)
      ]);
      if(sequence!==refreshSequence)return;
      if(!force&&(window.travelMenuSwipe?.dragging?.()||pending||unsaved||document.hidden||document.querySelector('dialog[open]')||content.contains(document.activeElement)||content.querySelector('#invite-link input, details[open], .member-invite[data-active]'))){void refreshParticipants(view);return;}
      expenseData=expensesResult;completion=completionResult;cover=coverResult;tripPeriod=periodResult;diaryPhoto=diaryPhotoResult;photoInfo=photoResult;
      // 보기 주소는 경로별로 기억해 두므로, 경로가 같으면 다시 받지 않는다. 비교는 경로로 한다(주소가 바뀌어도 다시 그리지 않음).
      await loadPhotoUrls();
      if(sequence!==refreshSequence)return;
      const signature = JSON.stringify([view,expenseData,completion,cover,tripPeriod,diaryPhoto,photoInfo,Object.keys(photoUrls)]);
      if (force || signature !== lastView) { lastView = signature; renderTrip(view); }
    } catch {
      if(sequence===refreshSequence&&(force||!lastView))content.textContent='공유 여행을 볼 수 없어요. 여행 접근 권한과 인터넷 연결을 확인해 주세요.';
    } finally {if(sequence===refreshSequence)refreshReading=false;}
  }

  // v0.6.67: 함께 여행 앱 내부 초대(받은 초대 → 참여하기/거절). 서버 함수가 없으면 조용히 숨긴다.
  async function tripDirect(action, fields = {}) {
    const { data, error } = await app.rpc('travel_trip_direct_invite', { input: { action, ...fields } });
    if (error) throw error;
    return data;
  }
  let focusTripInbox = new URLSearchParams(location.search).has('inbox');
  async function showTripInbox() {
    const box = content.querySelector('#trip-inbox');
    if (!box) return;
    let items;
    try { items = await tripDirect('inbox'); } catch { box.hidden = true; return; }
    if (!content.contains(box)) return;
    items = Array.isArray(items) ? items : [];
    box.hidden = !items.length && !focusTripInbox;
    box.innerHTML = '<h2>받은 여행 초대' + (items.length ? ' <span class="trip-invite-count">' + items.length + '</span>' : '') + '</h2>' +
      (items.length ? items.map(item => '<article class="trip-invite-card"><div class="trip-invite-text"><strong>' + escape(item.title) + '</strong><small>' + escape(item.owner_label) + '님이 함께 여행에 초대했어요</small></div>' +
        '<div class="trip-invite-actions"><button type="button" class="btn primary" data-trip-accept="' + escape(item.trip) + '">참여하기</button>' +
        '<button type="button" class="btn line" data-trip-decline="' + escape(item.trip) + '">거절</button></div></article>').join('') : '<p>확인할 여행 초대가 없어요.</p>');
    box.querySelectorAll('[data-trip-accept],[data-trip-decline]').forEach(button => button.onclick = async () => {
      const accept = button.hasAttribute('data-trip-accept');
      const trip = button.dataset.tripAccept || button.dataset.tripDecline;
      if (!accept && !confirm('이 여행 초대를 거절할까요?')) return;
      box.querySelectorAll('button').forEach(b => b.disabled = true);
      try {
        await tripDirect(accept ? 'accept' : 'decline', { trip });
        if (accept) { window.travelHistory.navigate('shared.html?trip=' + encodeURIComponent(trip)); return; }
        say('초대를 거절했어요.');
        await showTripInbox(); await showList();
      } catch {
        box.querySelectorAll('button').forEach(b => b.disabled = false);
        say(accept ? '참여하지 못했어요. 초대가 취소되었거나 여행이 보관되었을 수 있어요.' : '거절하지 못했어요. 잠시 뒤 다시 시도해 주세요.', true);
        await showTripInbox();
      }
    });
    if (focusTripInbox) { focusTripInbox = false; box.focus(); box.scrollIntoView?.({ block: 'start' }); }
  }

  const manager = window.createCollectionManager({ kind:'trip', content, say, refresh: showList });
  // v0.6.50: 모임에서 만든 함께 여행에 모임 이름표. 기존 모임 목록(travel_group_action list)에서 이름만 읽는다. 2분 동안 다시 쓰고, 실패하면 이름표를 숨긴다.
  let roomTitles = {}, roomTitlesAt = 0;
  async function loadRoomTitles() {
    if (Date.now() - roomTitlesAt < 120000) return roomTitles;
    roomTitlesAt = Date.now();
    try {
      const { data, error } = await app.rpc('travel_group_action', { input: { action: 'list', room: null } });
      if (error || !Array.isArray(data?.rooms)) return roomTitles;
      const titles = {};
      for (const room of data.rooms) if (room && room.id) titles[room.id] = String(room.title || '');
      roomTitles = titles;
    } catch { roomTitlesAt = 0; }
    return roomTitles;
  }
  function reorderSharedTripSections(root, hasOngoing) {
    const create=root.querySelector('#shared-create-panel');
    const current=root.querySelector('#shared-current-panel');
    if(!create||!current||create.parentNode!==current.parentNode)return;
    const first=hasOngoing?current:create;
    const second=hasOngoing?create:current;
    if(first.nextElementSibling!==second)first.parentNode.insertBefore(first,second);
  }

  async function showList() {
    const trips = selectTravelList(await rpc('list'), selectedView ? 'all' : legacyFriends ? 'friends' : 'family');
    const list = document.querySelector('#shared-trip-list');
    let states={};try{states=await completionRpc('list');}catch{}
    const titles=trips.some(t=>t&&t.room)?await loadRoomTitles():{};
    const groupTag=t=>t.room&&titles[t.room]?'<span class="trip-group-tag">'+escape(titles[t.room])+' 모임</span>':'';
    const done=t=>!!(states[t.id]?.completed_at||(states[t.id]?.planned_end&&states[t.id].planned_end<new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date())));
    const entries=rows=>rows.map(t=>{
      if(selectedView)return '<a class="btn line" href="shared.html?trip='+encodeURIComponent(t.id)+'&amp;view='+selectedView+'">'+escape(t.title)+' · '+views[selectedView]+'</a>';
      const entry=manager.entry(t,audienceName[t.audience]+' · '+t.title).replace('<article class="collection-entry">','<article class="collection-entry">'+groupTag(t));
      if(!states[t.id]?.owner&&!t.owner)return entry;
      return entry.replace('<div class="collection-actions">','<div class="collection-actions"><button type="button" class="btn line trip-finish-shortcut" data-list-completion="'+(done(t)?'reopen':'finish')+'" data-trip-id="'+escape(t.id)+'">'+(done(t)?'여행 다시 시작':'여행 마무리')+'</button>');
    }).join('');
    const ongoing=trips.filter(t=>!done(t)),archive=trips.filter(done);
    const pastLink=document.querySelector('#shared-past-link [data-past-count]');
    if(pastLink){
      // 기본 함께 여행 화면: 진행 중·예정만. 완료한 여행 수는 지난 여행 바로가기에 표시한다.
      pastLink.textContent=archive.length+'개';
      list.innerHTML=ongoing.length?entries(ongoing):'<p>진행 중인 여행이 없어요.</p>';
      reorderSharedTripSections(content,ongoing.length>0);
      bindListCompletion(list,null);
      return;
    }
    const archiveRoot=document.querySelector('#shared-archive-list');
    const wasOpen=(archiveRoot||list).querySelector('#shared-archive-panel')?.open;
    const archiveMarkup='<details id="shared-archive-panel"'+(wasOpen?' open':'')+'><summary>공동 여행 보관함 ('+archive.length+')</summary>'+(archive.length?entries(archive):'<p>아직 완료한 여행이 없어요.</p>')+'</details>';
    list.innerHTML=ongoing.length?entries(ongoing):'<p>진행 중인 여행이 없어요.</p>';
    if(archiveRoot)archiveRoot.innerHTML=archiveMarkup;else list.insertAdjacentHTML('beforeend',archiveMarkup);
    reorderSharedTripSections(content,ongoing.length>0);
    bindListCompletion(list,archiveRoot);
  }
  function bindListCompletion(list,archiveRoot){
    const completionButtons=()=>[...list.querySelectorAll('[data-list-completion]'),...(archiveRoot?[...archiveRoot.querySelectorAll('[data-list-completion]')]:[])];
    completionButtons().forEach(button=>button.onclick=async()=>{
      const action=button.dataset.listCompletion;
      if(!confirm(action==='finish'?'여행을 마무리하고 지난 여행으로 옮길까요? 일정, 사진, 일기, 경비와 정산 기록은 그대로 유지됩니다.':'보관한 여행을 다시 시작할까요?'))return;
      const buttons=completionButtons();buttons.forEach(b=>b.disabled=true);
      try{
        await completionRpc(action,{trip:button.dataset.tripId});
        await showList();
        if(action==='finish'){const panel=(archiveRoot||list).querySelector('#shared-archive-panel');if(panel)panel.open=true;}
        say(action==='finish'?(document.querySelector('#shared-past-link')?'여행을 마무리했어요. 지난 여행 › 함께 여행에서 볼 수 있어요.':'여행을 보관함에 옮겼어요.'):'여행을 다시 시작했어요.');
      }catch{say('여행 상태를 변경하지 못했어요. 권한과 연결 상태를 확인해 주세요.',true);}
      finally{buttons.forEach(b=>b.disabled=false);}
    });
  }

  async function start() {
    try {
      inviteToken = new URLSearchParams(location.hash.slice(1)).get('invite') || sessionStorage.getItem('travel-share-invite');
      if (inviteToken) sessionStorage.setItem('travel-share-invite',inviteToken);
      if (localId) sessionStorage.setItem('travel-share-local',localId);
    } catch {}
    const auth = await app.auth.getUser();
    if (!auth.data.user || auth.data.user.is_anonymous) {
      try { sessionStorage.setItem('travel-share-return','yes'); } catch {}
      content.innerHTML = '<p>로그인하면 공유 여행을 열거나 초대를 수락할 수 있어요.</p><a class="btn primary" href="account.html">로그인 또는 회원가입</a>';
      return;
    }
    memberId = auth.data.user.id;
    try { sessionStorage.removeItem('travel-share-return'); } catch {}
    if (inviteToken) {
      content.innerHTML = section('받은 여행 초대', '<p>신청하면 여행장이 확인하고 승인한 뒤 이 여행을 볼 수 있어요.</p>' + form('join',button('참여 신청')));
      return;
    }
    if (active) { await refresh(true); try{if(sessionStorage.getItem('travel-period-create-error')){sessionStorage.removeItem('travel-period-create-error');const status=content.querySelector('#trip-period-status');if(status)status.textContent='여행은 생성됐지만 날짜를 저장하지 못했어요. 날짜를 다시 설정해 주세요.';else say('여행은 생성됐지만 날짜 저장에 실패했어요.');}}catch{} return; }
    if (new URLSearchParams(location.search).has('trash')) { await manager.showTrash(); return; }
    let savedId;
    try { savedId = sessionStorage.getItem('travel-share-local'); sessionStorage.removeItem('travel-share-local'); } catch {}
    const localTrip = readLocal(localId || savedId);
    draft = copyItems(localTrip);
    if (new URLSearchParams(location.search).has('pending')) say('참여를 신청했어요. 여행장이 승인하면 아래 공유 여행 목록에 표시됩니다.');
    if(legacyFriends&&!selectedView){document.querySelector('main h1').textContent='기존 친구여행';content.innerHTML=section('기존 친구·지인 여행', '<p>이전에 별도로 만든 친구여행입니다. 새 친구·지인 모임은 길동무에서 만들어 주세요.</p><a class="btn line" href="./#/past?tab=groups">지난 여행 › 길동무에서 보기</a><div id="shared-trip-list"></div>');await showList();return;}
    if(selectedView){content.innerHTML=section(views[selectedView]+' · 여행 선택','<p>참여 중인 여행을 선택하세요.</p><div id="shared-trip-list"></div><a class="btn line" href="groups.html">내 모임으로</a>');await showList();return;}
    content.innerHTML = '<section id="trip-inbox" class="trip-inbox" tabindex="-1" hidden></section>' + section('가족·친척 여행 만들기',
      '<p>선택한 여행의 일정 이름·날짜·시작 시간과 준비물을 복사해요. 개인 일기와 경비는 복사하지 않아요.</p>' +
      form('create',field('여행 이름', input('title',localTrip?.dest,'text','required maxlength="100"')) +
        field('누구와 공유하나요?','<input type="hidden" name="audience" value="family"><span>가족·친척 여행 · 초대한 회원만 참여</span><p><a class="link" href="groups.html">친구·지인 여행은 길동무에서 만들기</a></p>') +
        periodFields(localTrip?.start||'',localTrip?.end||'',false)+button('가족·친척 여행 만들기')),'shared-create-panel') +
      section('진행 중 · 예정', '<div id="shared-trip-list"></div>','shared-current-panel') +
      // v0.6.70: 완료한 함께 여행은 지난 여행 › 함께 여행에서 연다(보관함 패널 대신 바로가기).
      '<section id="shared-storage-panel"><a class="btn line past-link" id="shared-past-link" href="./#/past?tab=shared"><span>지난 함께 여행 <b data-past-count></b></span><small>완료한 가족·친척 여행 · 지난 여행에서 열기</small></a>'+manager.trashLink+'</section>';
    await Promise.all([showList(), showTripInbox()]);
  }

  function compressPhoto(file) {
    return new Promise((resolve,reject) => {
      const temporary = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const size = Math.min(1, 720 / Math.max(image.naturalWidth,image.naturalHeight));
          canvas.width = Math.max(1,Math.round(image.naturalWidth * size));
          canvas.height = Math.max(1,Math.round(image.naturalHeight * size));
          const context = canvas.getContext('2d');
          context.fillStyle = '#fff';
          context.fillRect(0,0,canvas.width,canvas.height);
          context.drawImage(image,0,0,canvas.width,canvas.height);
          resolve(canvas.toDataURL('image/jpeg',0.72));
        } catch (error) { reject(error); }
        finally { URL.revokeObjectURL(temporary); }
      };
      image.onerror = () => { URL.revokeObjectURL(temporary); reject(new Error('unsupported photo')); };
      image.src = temporary;
    });
  }

  content.addEventListener('input', event => { if (event.target.closest('form')) unsaved = true; });
  content.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending) return;
    const target = event.target;
    const fields = Object.fromEntries(new FormData(target));
    const action = target.dataset.action;
    pending = true;
    const buttons = [...target.querySelectorAll('button')];
    buttons.forEach(button => { button.disabled = true; });
    say('');
    try {
      if (target.id === 'note-date') {
        unsaved = false;
        day = fields.day;
        await refresh(true);
        return;
      }
      if (action === 'period-save') {
        const status=content.querySelector('#trip-period-status');
        if(!validPeriod(fields.start,fields.end)){status.textContent='종료일은 시작일과 같거나 이후여야 합니다.';return;}
        try{
          tripPeriod=await periodRpc('save',{start:fields.start,end:fields.end});
          unsaved=false;await refresh(true);
          const updated=content.querySelector('#trip-period-status');
          if(updated)updated.textContent='여행 날짜를 저장했어요.';
        }catch{status.textContent='여행 날짜를 저장하지 못했어요. 다시 시도해 주세요.';}
        return;
      }
      let createPeriod=null;
      if (action === 'create') {
        if(fields.start||fields.end){
          if(!validPeriod(fields.start,fields.end)){say('시작일과 종료일을 모두 입력하고 날짜 순서를 확인해 주세요.');return;}
          createPeriod={start:fields.start,end:fields.end};
        }
        fields.audience='family';delete fields.start;delete fields.end;fields.items=draft;
      }
      if (action === 'join') fields.token = inviteToken;
      if (action === 'edit') fields.done = fields.done === 'on';
      if (action === 'line' || action === 'line-trash' || action === 'photo') fields.day = day;
      if (['expense-trash','item-trash','claim-trash','line-trash'].includes(action) && !confirm('이 기록을 휴지통으로 이동할까요?')) return;
      if (action === 'expense-claim' && !confirm('이 회원에게 정산 내역을 청구할까요?')) return;
      if (action === 'expense-save') {
        // 부담자: 모두 선택하면 null(전원, 나중에 합류한 회원 포함), 일부면 그 회원 id 목록
        const boxes = [...target.querySelectorAll('input[name="participants"]')], picked = boxes.filter(b => b.checked).map(b => b.value);
        if (boxes.length && !picked.length) { say('함께 부담한 사람을 한 명 이상 선택해 주세요.'); return; }
        fields.participants = boxes.length && picked.length < boxes.length ? picked : null;
      }
      if (action === 'expense-claim' || (action === 'expense-save' && !fields.id)) {
        const key = JSON.stringify(fields);
        const old = action === 'expense-claim' ? claimAttempt : expenseAttempt;
        const attempt = old?.key === key ? old : {key,id:crypto.randomUUID()};
        if (action === 'expense-claim') claimAttempt = attempt; else expenseAttempt = attempt;
        fields.id = attempt.id;
      }
      if (action === 'expense-save' && !fields.version) delete fields.version;
      const result = await rpc(action,fields);
      if (action === 'expense-claim') claimAttempt = null;
      if (action === 'expense-save') expenseAttempt = null;
      if (action === 'create' || action === 'join') {
        if(action==='create'&&createPeriod){
          try{await periodRpc('save',createPeriod,result.id);}
          catch{try{sessionStorage.setItem('travel-period-create-error','yes');}catch{}}
        }
        if (action === 'join') sessionStorage.removeItem('travel-share-invite');
        window.travelHistory.navigate(action === 'join' && !result.joined ? 'shared.html?pending=1' :
          'shared.html?trip=' + encodeURIComponent(result.id));
        return;
      }
      if (action === 'invite') {
        const link = new URL('shared.html',location.href);
        link.hash = 'invite=' + encodeURIComponent(result.token);
        const area = document.querySelector('#invite-link');
        area.innerHTML = field('이 주소를 초대한 사람에게만 보내주세요',input('link',link.href,'url','readonly')) +
          '<button class="btn line invite-copy-button" type="button" id="copy-invite">링크 복사</button><p class="invite-copy-status" role="status" aria-live="polite"></p>';
        window.bindTravelInviteCopy(area.querySelector('#copy-invite'),area.querySelector('input'),area.querySelector('.invite-copy-status'));
        window.bindTravelInviteShare(area,link.href,fields.label,'공동 여행');
        unsaved=false;
        say('48시간 동안 유효한 초대 링크를 만들었어요.');
        return;
      }
      unsaved = false;
      await refresh(true);
      say(action === 'line-trash' ? '내 한 줄을 공동 기록 휴지통으로 옮겼어요.' : '저장했어요.');
    } catch (error) {
      say(error.code === '40001' ? '다른 사람이 먼저 수정했어요. 최신 항목을 불러온 뒤 다시 수정해 주세요.' :
        action === 'join' ? '사용했거나 만료된 링크예요. 여행장에게 새 초대 링크를 요청해 주세요.' :
        error.message === 'three lines full' ? '다른 일행이 먼저 기록해 오늘의 세 줄이 모두 찼어요.' :
        '저장할 수 없어요. 입력 내용과 연결 상태를 확인해 주세요.');
      if (error.code === '40001') { unsaved = false; await refresh(true); }
    } finally {
      pending = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  });
  setInterval(() => { void refresh(); },15000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshParticipants();});
  void start().catch(() => { content.textContent = '공유 여행을 불러오는 중 문제가 생겼어요.'; });
})();
