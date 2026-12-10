(() => {
  'use strict';
  const api = window.travelAuth;
  const places = window.travelPlaces;
  let memberId;
  let roomTrips = [];
  let workspace;
  let workspaceState='loading';
  let workspaceChecked=false;
  let selectedPlace;
  let replyTarget;
  let placeSearch;
  let lastSearchAt = 0;
  let placeMode = false;
  let messageDraft = '';
  let placeDraft = '';
  const content = document.querySelector('#group-content');
  const title = document.querySelector('#group-heading');
  const status = document.querySelector('#message');
  const back = document.querySelector('#group-back');
  const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
  const params = new URLSearchParams(location.search);
  const room = params.get('room');
  const tokenFromURL = new URLSearchParams(location.hash.slice(1)).get('invite');
  const sessionKey = 'travel-group-invite';
  let invite = uuid.test(tokenFromURL || '') ? tokenFromURL : null;
  let busy = false;
  let readingChat = false;
  let roomRead = 0;
  let roomReading = false;
  let lastRoom = '';
  let lastInbox = '';
  let focusInbox = params.has('inbox');
  let lastList = '';
  let messageAttempt;
  let timer;
  const batchSize = 40;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
  const timeFormat = new Intl.DateTimeFormat('ko-KR', { month:'numeric', day:'numeric', hour:'numeric', minute:'2-digit' });
  const field = (label, name, max) => '<label>' + label + '<input name="' + name + '" maxlength="' + max + '" required></label>';
  const button = (label, style = 'line') => '<button type="submit" class="btn ' + style + '">' + label + '</button>';
  function say(text, error = false) {
    status.textContent = text;
    status.toggleAttribute('data-error', error);
  }

  function actionForm(action, inner, label, value = '', fieldName = '') {
    const input = fieldName ? '<input type="hidden" name="' + fieldName + '" value="' + escape(value) + '">' : '';
    return '<form data-action="' + action + '">' + input + inner + button(label) + '</form>';
  }

  async function rpc(action, fields = {}) {
    const { data, error } = await api.rpc('travel_group_action', { input:{ action, room, ...fields } });
    if (error) throw error;
    return data;
  }

  async function directory(action, fields = {}) {
    const { data, error } = await api.rpc('travel_member_directory', { input: { action, room, ...fields } });
    if (error) throw error;
    return data;
  }

  async function refreshInbox() {
    const box = document.querySelector('#direct-inbox');
    if (!box || (!busy && box.contains(document.activeElement))) return;
    const items = await directory('inbox');
    const signature = JSON.stringify(items);
    if (signature === lastInbox) return;
    lastInbox = signature;
    box.hidden = !items.length && !focusInbox;
    box.innerHTML = '<h2>받은 모임 초대</h2>' + items.map(item =>
      '<article class="group-card"><span>' + escape(item.title) + '</span><div class="group-actions">' +
      actionForm('direct-accept', '', '참여', item.room, 'room') +
      actionForm('direct-decline', '', '거절', item.room, 'room') + '</div></article>').join('');
    if (focusInbox) {
      focusInbox = false;
      if (!items.length) box.insertAdjacentHTML('beforeend', '<p>확인할 초대가 없어요.</p>');
      box.focus();
    }
  }

  function renderMatches(result) {
    const box = document.querySelector('#member-matches');
    if (!box) return;
    box.innerHTML = result.limited ? '<p>검색 횟수가 많아요. 1분 뒤 다시 시도해 주세요.</p>' :
      result.length ? result.map(person => '<article class="group-card"><span>' + escape(person.label) +
        (person.nickname && person.nickname !== person.label ? ' · ' + escape(person.nickname) : '') + '</span>' +
        actionForm('direct-invite', '', '초대', person.id, 'target') + '</article>').join('') :
        '<p>찾은 회원이 없어요. 이름을 확인하거나 기존 초대 링크를 이용해 주세요.</p>';
  }

  function roomLink(id) {
    return 'groups.html?room=' + encodeURIComponent(id);
  }

  async function groupCompletion(action, id=room){const {data,error}=await api.rpc('travel_group_completion',{input:{action,room:id}});if(error)throw error;return data;}
  // v0.6.50: 모임마다 '함께 여행 N개'. 기존 함께 여행 목록(travel_shared_action list)의 room 값으로 센다. 2분 동안 다시 쓰고, 실패하면 숫자를 숨긴다.
  let roomTripCounts = {}, roomTripCountsAt = 0;
  async function loadRoomTripCounts() {
    if (Date.now() - roomTripCountsAt < 120000) return roomTripCounts;
    roomTripCountsAt = Date.now();
    try {
      const { data, error } = await api.rpc('travel_shared_action', { input: { action: 'list' } });
      if (error || !Array.isArray(data)) return roomTripCounts;
      const counts = {};
      for (const trip of data) if (trip && trip.room) counts[trip.room] = (counts[trip.room] || 0) + 1;
      roomTripCounts = counts;
    } catch { roomTripCountsAt = 0; }
    return roomTripCounts;
  }
  async function refreshList(force = false) {
    const list = await rpc('list');
    const active = document.querySelector('#group-list');
    const pending = document.querySelector('#group-pending');
    if (!active || !pending) return;
    const archive=document.querySelector('#group-archive');
    let states={};try{states=await groupCompletion('list');}catch{}
    const tripCounts = await loadRoomTripCounts();
    const signature = JSON.stringify([list,states,tripCounts]);
    if (!force && (signature === lastList || active.contains(document.activeElement) || active.querySelector('details[open]') || archive?.contains(document.activeElement))) return;
    lastList = signature;
    const ongoing=list.rooms.filter(e=>!states[e.id]?.completed_at),done=list.rooms.filter(e=>states[e.id]?.completed_at);
    const entryMarkup=(entry,completed)=>manager.entry(entry,entry.title+(entry.owner?' · 모임장':'')+(completed?' · 완료':'')).replace('<article class="collection-entry">','<article class="collection-entry premium-group-entry"><div class="premium-group-meta"><span class="premium-eyebrow">'+(completed?'ARCHIVED JOURNEY':'TOGETHER')+'</span><span class="premium-group-badges">'+(tripCounts[entry.id]>0?'<span class="premium-group-trips">함께 여행 '+Number(tripCounts[entry.id])+'개</span>':'')+'<span class="premium-state">'+(completed?'완료':'진행 중')+'</span></span></div>');
    active.innerHTML=ongoing.length?ongoing.map(e=>entryMarkup(e,false)).join(''):'<p>진행 중인 모임이 없어요.</p>';
    if(archive)archive.innerHTML=done.length?done.map(e=>entryMarkup(e,true)).join(''):'<p>보관한 모임이 없어요.</p>';
    const pastCount=document.querySelector('#archive-count');if(pastCount)pastCount.textContent=String(done.length);
    pending.innerHTML = list.pending.map(entry =>
      '<p>' + escape(entry.title) + ' · 가입 승인 대기 중</p>').join('');
  }

  const notifications = window.createGroupNotifications({api,room,content,say});
  let nextSettingsCheck = 0;
  const manager = window.createCollectionManager({ kind:'group', content, say, refresh: () => refreshList(true) });

  let groupCoverKey='';
  // v0.6.82 길동무 화면 대표 사진: 서버 Storage(본인만)에 있으면 그 사진(다른 기기에서도 같음), 없으면 이 기기에 있던 기존 사진.
  const photoStore=window.travelPhotoStore;
  let groupCoverId='', groupCoverPath=null, groupCoverUrl='', groupCoverReady=null, groupCoverDeleted=false;
  async function loadGroupCover(migrate = false){
    if(!photoStore||!groupCoverId)return;
    try{
      const member = groupCoverId;
      let data = await photoStore.rpc(api, {action:'me-get'});
      const local = readGroupCover();
      if (migrate && data?.migration && !data.group_cover?.path && !data.group_cover_deleted && local) {
        try {
          if (await photoStore.migratePersonal(api, member, 'group-cover', local,
            () => member === groupCoverId && readGroupCover() === local)) {
            data = await photoStore.rpc(api, {action:'me-get'});
          }
        } catch { /* Keep the original on this device. */ }
      }
      if (member !== groupCoverId) return;
      groupCoverPath=data?.group_cover?.path||null;
      groupCoverDeleted=data?.group_cover_deleted===true;
      groupCoverUrl=groupCoverPath?await photoStore.url(api,'personal-photos',groupCoverPath):'';
      groupCoverReady=true;
    }catch(error){if(error?.code==='not_ready')groupCoverReady=false;}
  }
  function groupCoverMarkup(photo){
    const safe=groupCoverPath?groupCoverUrl:!groupCoverDeleted&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo||'')?photo:'';
    const has=!!(groupCoverPath||safe);
    return (safe?'<img class="trip-cover-image" src="'+escape(safe)+'" alt="내 모임 대표 사진">':'')+
      '<div class="trip-cover-controls"><button type="button" data-group-cover="camera">사진 촬영</button><button type="button" data-group-cover="library">'+(has?'사진 변경':'사진 첨부')+'</button>'+(has?'<button type="button" data-group-cover="delete">사진 삭제</button>':'')+'<button type="button" data-group-cover="files">파일에서 첨부</button></div><input hidden type="file" accept="image/*" capture="environment" data-group-cover-input="camera"><input hidden type="file" accept="image/*" data-group-cover-input="library"><input hidden type="file" data-group-cover-input="files">';
  }
  function readGroupCover(){
    try{return groupCoverKey?localStorage.getItem(groupCoverKey)||'':'';}catch{return '';}
  }
  function encodeGroupCover(file){
    return new Promise((resolve,reject)=>{
      if(!file || !file.size){reject(Error('empty photo'));return;}
      const url=URL.createObjectURL(file),img=new Image();
      img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('unsupported photo'));};
      img.onload=()=>{try{
        const ratio=Math.min(1,1280/Math.max(img.naturalWidth,img.naturalHeight));
        const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));
        const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
        let photo=canvas.toDataURL('image/jpeg',.85);if(photo.length>1000000)photo=canvas.toDataURL('image/jpeg',.65);
        if(photo.length>1000000)throw Error('photo too large');resolve(photo);
      }catch(e){reject(e);}finally{URL.revokeObjectURL(url);}};
      img.src=url;
    });
  }
  function bindGroupCover(){
    const hero=content.querySelector('#my-groups-cover'),notice=content.querySelector('#my-groups-cover-status');if(!hero||!notice||!groupCoverKey)return;
    let working=false;
    const update=async(file,remove=false)=>{
      if(working)return;working=true;hero.querySelectorAll('button').forEach(b=>b.disabled=true);notice.textContent='처리 중…';
      try{
        if(groupCoverReady&&photoStore){
          // Storage에 올리고 경로 기록까지 성공해야 바뀐다. 성공하면 이 기기의 예전 사본은 지운다(서버 사진이 우선).
          if(remove)await photoStore.rpc(api,{action:'me-delete',kind:'group-cover'});
          else{const path=await photoStore.upload(api,'personal-photos',groupCoverId+'/group-cover',await encodeGroupCover(file));await photoStore.rpc(api,{action:'me-set',kind:'group-cover',path});}
          try{localStorage.removeItem(groupCoverKey);}catch{}
          await loadGroupCover();
        }
        else if(remove)localStorage.removeItem(groupCoverKey);
        else localStorage.setItem(groupCoverKey,await encodeGroupCover(file));
        hero.querySelectorAll('.trip-cover-image,.trip-cover-controls,[data-group-cover-input]').forEach(n=>n.remove());
        hero.insertAdjacentHTML('beforeend',groupCoverMarkup(readGroupCover()));
        notice.textContent=remove?'대표 사진을 삭제했어요.':'대표 사진을 저장했어요.';
      }catch{notice.textContent='사진을 처리하지 못했어요. 사진 앱에서 원본을 먼저 열거나 파일에서 첨부를 이용해 주세요. 기존 사진은 유지됩니다.';}
      finally{working=false;hero.querySelectorAll('button').forEach(b=>b.disabled=false);}
    };
    hero.onclick=e=>{const b=e.target.closest('[data-group-cover]');if(!b||working)return;const action=b.dataset.groupCover;if(action==='delete'){if(confirm('내 모임 대표 사진을 삭제할까요?'))void update(null,true);}else hero.querySelector('[data-group-cover-input="'+action+'"]')?.click();};
    hero.onchange=e=>{if(e.target.matches('[data-group-cover-input]')&&e.target.files?.[0]){const file=e.target.files[0];void update(file).finally(()=>{e.target.value='';});}};
  }
  function showList() {
    content.innerHTML = '<section id="direct-inbox" class="group-section" tabindex="-1" hidden></section>' +
      '<section id="my-groups-cover" class="premium-landscape premium-group-hero trip-cover-hero"><span class="premium-eyebrow">MY GROUP</span><h2>길동무</h2><p>좋은 사람들과, 더 특별한 여정을.</p>'+groupCoverMarkup(readGroupCover())+'</section><p id="my-groups-cover-status" class="trip-cover-status" role="status" aria-live="polite"></p><section class="group-section"><h2>진행 중인 모임</h2><div id="group-list"></div><div id="group-pending"></div></section>' +
      '<section class="premium-create"><details><summary>＋ 새 모임 만들기</summary>' +
      actionForm('create', field('모임 이름','title',80) + field('내가 쓸 이름','label',40), '새 모임 만들기') + '</details></section>' +
      // v0.6.70: 완료한 모임·모임 여행·기존 친구여행은 지난 여행 › 길동무에서 연다(기록은 그대로).
      '<section><a class="btn line past-link" id="group-past-link" href="./#/past?tab=groups"><span>지난 모임 <b id="archive-count">0</b>개</span><small>완료한 모임 · 모임 여행 · 기존 친구여행 · 지난 여행에서 열기</small></a></section>'+notifications.settingsMarkup() + '<section>'+manager.trashLink+'</section>';
  }

  function showRoom() {
    back.hidden = false;
    back.href = 'groups.html';
    back.textContent = '‹ 내 모임 목록';
    content.innerHTML = '<div id="group-room-details"></div><section class="group-chat" aria-labelledby="group-chat-heading"><h2 id="group-chat-heading" tabindex="-1">모임 채팅</h2>' +
      '<button class="btn line" id="older-messages" type="button" hidden>이전 대화 보기</button>' +
      '<div class="group-messages" id="group-messages" role="log" aria-label="모임 대화" aria-live="polite"></div>' +
      '<p id="empty-chat" class="muted">첫 대화를 남겨보세요.</p>' +
      '<form id="group-composer" data-action="send"><div id="reply-draft" class="group-quote" hidden><div></div><button type="button" data-cancel-reply aria-label="답장 취소">×</button></div>' +
      '<div id="place-preview" class="group-quote" hidden></div>' +
      '<div class="group-send"><button id="place-toggle" type="button" class="btn line" aria-label="현재 메시지 모드, 장소 검색으로 전환" data-mode="message">메시지</button>' +
      '<textarea id="group-message" name="body" rows="1" maxlength="1000" placeholder="메시지 입력" aria-label="메시지" required></textarea>' +
      '<button id="composer-submit" type="submit" class="btn primary">보내기</button></div>' +
      '<details id="place-providers" hidden><summary>지도 앱에서 찾기</summary><div class="place-provider-buttons">' +
      Object.entries(places.providers).map(([key,provider]) =>
        '<button type="button" class="btn line" data-place-search="' + key + '">' + provider.name + '</button>').join('') + '</div></details>' +
      '</form><p id="place-search-status" class="muted" role="status" hidden></p><div id="place-results"></div></section>' +
      '<dialog id="place-schedule"><h2>모임 여행 일정에 추가</h2><form data-action="place-schedule">' +
      '<label>모임 여행<select name="trip" required></select></label><label>일정 이름<input name="name" maxlength="160" required></label>' +
      '<label>날짜<input name="day" type="date" required></label><label>시간 (선택)<input name="time" type="time"></label>' +
      '<p data-place-error class="group-status" role="status" data-error></p><div class="group-actions">' +
      '<button class="btn primary" type="submit">일정에 저장</button><button type="button" class="btn line" data-close-place>취소</button></div></form></dialog>';
  }

  function renderDetails(view) {
    roomTrips = view.trips;
    const memberList = view.members.map(member => '<li class="group-card"><span>' + escape(member.label) + '</span>' +
      (view.owner ? '<div class="group-actions">' + actionForm('remove','','내보내기',member.id,'member') + '</div>' : '') + '</li>').join('');
    const requests = view.requests.map(request => '<div class="group-card"><span>' + escape(request.label) + '</span>' +
      '<div class="group-actions">' + actionForm('approve','','승인',request.id,'member') +
      actionForm('decline','','거절',request.id,'member') + '</div></div>').join('');
    const invites = view.invites.map(entry => '<div class="group-card"><span>' + escape(entry.label) + '</span><div class="group-actions">' +
      actionForm('share','','링크 보기',entry.id,'token') + actionForm('revoke','','초대 취소',entry.id,'token') + '</div></div>').join('');
    title.textContent = view.title;
    const area = document.querySelector('#group-room-details');
    const opened = new Set([...area.querySelectorAll('details[open]')].map(detail => detail.id));
    const open = id => opened.has(id) ? ' open' : '';
    const inviteMembers = view.owner ? '<section class="group-section" id="group-member-search" tabindex="-1"><h2>이 모임에 초대</h2><div id="bulk-invite-group"></div><div id="member-invite-group-search" hidden></div>' +
      '<p class="mi-or">회원이 아니거나 이름을 모를 때는 초대 링크를 만들어 보내세요.</p>' + actionForm('invite',field('초대할 사람 이름','label',40),'초대 링크 만들기') + '<div id="group-share-result" class="group-share-result" hidden></div>' +
      '<details id="group-direct-only"' + open('group-direct-only') + '><summary>문자 없이 앱 알림으로만 초대</summary>' +
      actionForm('direct-search', '<label>성명 또는 닉네임<input name="query" minlength="2" maxlength="40" required></label>', '검색') +
      '<div id="member-matches" aria-live="polite"></div></details></section>' : '';
    const chosen=view.trips.find(t=>t.id===workspace&&!t.completed)||view.trips.find(t=>!t.completed)||view.trips[0];
    const other=view.trips.filter(t=>t.id!==chosen?.id);
    const shortcuts=chosen?'<nav class="room-quick" aria-label="공동 여행 기능">'+[['plan','일정','calendar'],['pack','준비물','case'],['expenses','경비','wallet'],['claims','정산·문자','send'],['diary','일기','book'],['report','PDF','file']].map(([key,label,icon])=>'<a href="shared.html?trip='+encodeURIComponent(chosen.id)+'&amp;view='+key+'"><span class="room-symbol">'+({calendar:'▦',case:'▣',wallet:'▤',send:'↗',book:'▥',file:'▧'}[icon])+'</span><span>'+label+'</span></a>').join('')+'</nav>':'<p class="muted">'+(workspaceState==='archived'?'공동 여행이 휴지통에 있어요. 여행 휴지통에서 복원해 주세요.':workspaceState==='restricted'?'공동 여행 생성 권한이 제한되어 있어요.':workspaceState==='error'?'공동 여행을 불러오지 못했어요. 새로고침해 주세요.':'공동 여행을 준비하고 있어요.')+'</p>';
    area.innerHTML='<div class="room-summary"><span>'+ (view.members.length+1)+'명 참여</span><details id="room-settings"'+(open('room-settings')?' open':'')+'><summary>⚙ 모임 설정</summary><div class="room-settings-body">'+notifications.settingsMarkup()+
      '<section class="group-section"><h2>멤버</h2><ul><li>' + escape(view.owner_label) + ' · 모임장</li>' + memberList + '</ul>' +
      (view.owner ? '<details id="group-manage"' + open('group-manage') + '><summary>초대와 참여 승인</summary>' +
        
        '<h3>참여 신청</h3>' + (requests || '<p>승인 대기 중인 신청이 없어요.</p>') +
        '<h3>보낸 초대</h3>' + (invites || '<p>아직 사용하지 않은 초대가 없어요.</p>') + '</details>' +
        '<details id="group-rename"' + open('group-rename') + '><summary>모임 이름 수정</summary>' +
        actionForm('rename','<label>모임 이름<input name="title" maxlength="80" value="' + escape(view.title) + '" required></label>','이름 저장') + '</details>'
        : actionForm('leave','','모임 나가기')) + '</section>'+'</div></details></div>'+inviteMembers+(chosen?.completed?'<p class="muted">여행 완료 · 보관 중 (정산과 기록은 계속 이용할 수 있어요)</p>':'')+shortcuts+(other.length?'<details><summary>다른 공동 여행</summary>'+other.map(t=>'<a class="btn line" href="shared.html?trip='+encodeURIComponent(t.id)+'">'+escape(t.title)+'</a>').join('')+'</details>':'');
    area.insertAdjacentHTML('afterbegin','<div class="between"><span class="muted">'+(view.completion?.completed_at?'모임 완료 · 보관 중':'진행 중인 모임')+'</span>'+(view.completion?.owner?'<button type="button" class="btn line" data-group-completion="'+(view.completion.completed_at?'reopen':'finish')+'">'+(view.completion.completed_at?'모임 다시 시작':'모임 마무리')+'</button>':'')+'</div>');
    const finish=area.querySelector('[data-group-completion]');if(finish)finish.onclick=async()=>{const action=finish.dataset.groupCompletion;if(!confirm(action==='finish'?'모임을 완료하고 지난 여행 › 길동무로 옮길까요? 모든 기록과 회원은 유지됩니다.':'모임을 다시 시작할까요?'))return;finish.disabled=true;try{await groupCompletion(action);if(action==='finish')window.travelHistory.navigate('groups.html');else await refreshRoom(true);}catch{say('모임 상태를 저장하지 못했어요.',true);}finally{finish.disabled=false;}};
    if(view.owner&&window.travelBulkInvite)window.travelBulkInvite.mount(area.querySelector('#bulk-invite-group'),{
      title:view.title,load:async()=>{if(!chosen)return window.travelBulkInvite.info('',null,[]);const [d,p]=await Promise.all([api.rpc('travel_shared_action',{input:{action:'get',trip:chosen.id}}),api.rpc('travel_trip_period',{input:{action:'get',trip:chosen.id}})]);if(d.error||p.error)throw Error('load');return window.travelBulkInvite.info(d.data.title,p.data,d.data.items);},
      create:async label=>{const r=await rpc('invite',{label,multi_use:true});const url=new URL('groups.html',location.href);url.hash='invite='+encodeURIComponent(r.token);return {url:url.href,token:r.token};},
      revoke:async(label,token)=>{await rpc('revoke',{token});}
    });
    if (view.owner && window.travelMemberInvite) window.travelMemberInvite.mount(area.querySelector('#member-invite-group-search'), {
      api, accountId: memberId, scope: 'group', id: room, title: view.title,
      createLink: async label => { const result = await rpc('invite', { label }); const link = new URL('groups.html', location.href); link.hash = 'invite=' + encodeURIComponent(result.token); return link.href; },
      directInvite: target => directory('invite', { target }),
      sentTargets: async () => (await directory('sent'))?.targets || [],
      cancelInvite: target => directory('cancel', { target }),
    });
    notifications.attach();
    if(!workspaceChecked){workspaceChecked=true;void notifications.prepare().catch(()=>{});}else{void notifications.refreshSettings().catch(()=>{});}

  }

  async function refreshRoom(force = false) {
    const details = document.querySelector('#group-room-details');
    if (!details || (!force && (roomReading || busy || window.travelMenuSwipe?.dragging?.() || details.contains(document.activeElement) ||
      details.querySelector('form[data-dirty],#group-share-result:not([hidden]),#group-direct-only[open],.member-invite[data-active],.bulk-invite[open]')))) return;
    const request = ++roomRead;
    roomReading = true;
    try {
      let view = await rpc('detail');
      let completion=null;try{completion=await groupCompletion('get');}catch{}
      if(!view.trips.length && !workspace&&!completion?.completed_at){
        try{const {data,error}=await api.rpc('travel_group_workspace',{room_id:room});if(error)throw error;workspace=data.id;workspaceState=data.status;if(workspace)view=await rpc('detail');}catch{workspaceState='error';}
      }
      if (request !== roomRead || !details.isConnected) return;
      let completionStates={};try{const {data,error}=await api.rpc('travel_trip_completion',{input:{action:'list'}});if(!error)completionStates=data||{};}catch{}
      view={...view,completion,trips:view.trips.map(t=>({...t,completed:!!completionStates[t.id]?.completed_at||!!(completionStates[t.id]?.planned_end&&completionStates[t.id].planned_end<new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date()))}))};
      const signature = JSON.stringify([view,workspaceState]);
      if (force || (lastRoom !== signature && !window.travelMenuSwipe?.dragging?.() && !details.contains(document.activeElement) && !busy && !details.querySelector('form[data-dirty]'))) {
        renderDetails(view);
        lastRoom = signature;
      }
    } finally { if (request === roomRead) roomReading = false; }
  }

  function quoteText(body) {
    const place = places.fromMessage(body);
    return place ? '장소 · ' + place.name : body.replace(/\s+/g,' ').slice(0,120);
  }

  function selectReply(id,label,body) {
    replyTarget = id ? {id,label,body} : null;
    const draft = content.querySelector('#reply-draft');
    draft.hidden = !replyTarget;
    draft.firstElementChild.textContent = replyTarget ? label + ' 님에게 답장 · ' + quoteText(body) : '';
    if (replyTarget) {const input=content.querySelector('#group-message');input.focus({preventScroll:true});input.scrollIntoView({block:'nearest'});}
  }

  function renderMessage(message) {
    const item = document.createElement('article');
    item.dataset.mid = message.id;
    item.tabIndex=0;
    item.setAttribute('aria-label',message.label+' 님 메시지. 길게 누르거나 메뉴 키로 동작 선택');
    const reply=()=>selectReply(message.id,message.label,message.body);
    function openActions(){
      if(document.querySelector('.message-actions-dialog[open]')||!item.isConnected)return;
      const dialog=document.createElement('dialog');dialog.className='message-actions-dialog';
      const heading=document.createElement('h2');heading.textContent='메시지 선택';dialog.append(heading);
      const preview=document.createElement('p');preview.textContent=quoteText(message.body);dialog.append(preview);
      const add=(label,fn,danger=false)=>{const button=document.createElement('button');button.type='button';button.className='btn line'+(danger?' message-danger':'');button.textContent=label;button.onclick=fn;dialog.append(button);return button;};
      add('답장',()=>{dialog.close();reply();});
      add('복사',async()=>{try{await navigator.clipboard.writeText(message.body);dialog.close();say('메시지를 복사했어요.');}catch{say('복사하지 못했어요.',true);}});
      if(message.mine)for(const [action,label] of [['message-delete-mine','나에게만 삭제'],['message-delete-all','모두에게 삭제']]){
        add(label,async()=>{if(!confirm(label+'할까요?'))return;dialog.close();try{await rpc(action,{message_id:message.id});item.remove();if(replyTarget?.id===message.id)selectReply(null);document.querySelector('#empty-chat').hidden=!!document.querySelector('#group-messages').children.length;say('메시지를 삭제했어요.');}catch(error){fail(error,action);}},true);
      }
      add('취소',()=>dialog.close());
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});
      document.body.append(dialog);dialog.showModal();
    }
    let gesture=null,timer=null,suppress=0;
    const clear=()=>{clearTimeout(timer);timer=null;gesture=null;item.style.transform='';item.classList.remove('reply-swipe');};
    const begin=(id,x,y)=>{clear();gesture={id,x,y,axis:null};timer=setTimeout(()=>{if(!gesture||!item.isConnected)return;suppress=Date.now()+900;clear();openActions();},500);};
    const move=(id,x,y,event)=>{if(!gesture||gesture.id!==id)return;const dx=x-gesture.x,dy=y-gesture.y;
      if(Math.abs(dx)>8||Math.abs(dy)>8){clearTimeout(timer);timer=null;}
      if(!gesture.axis&&Math.max(Math.abs(dx),Math.abs(dy))>10){gesture.axis=(-dx>Math.abs(dy)*1.2)?'left':'other';}
      if(gesture.axis==='other'){clear();return;}
      if(gesture.axis==='left'){if(event.cancelable)event.preventDefault();item.style.transform='translateX('+Math.max(-68,Math.min(0,dx))+'px)';item.classList.add('reply-swipe');}
    };
    const end=(id,x,y,event)=>{if(!gesture||gesture.id!==id)return;const dx=x-gesture.x,dy=y-gesture.y;const trigger=gesture.axis!=='other'&&dx<=-35&&-dx>Math.abs(dy)*1.2;clear();if(trigger){if(event.cancelable)event.preventDefault();suppress=Date.now()+700;reply();}};
    const interactive=e=>e.target.closest('a,button,input,textarea,select');
    item.addEventListener('touchstart',e=>{if(e.touches.length!==1||interactive(e)){clear();return;}const t=e.changedTouches[0];begin(t.identifier,t.clientX,t.clientY);},{passive:true});
    item.addEventListener('touchmove',e=>{if(e.touches.length!==1){clear();return;}const t=[...e.changedTouches].find(t=>t.identifier===gesture?.id);if(t)move(t.identifier,t.clientX,t.clientY,e);},{passive:false});
    item.addEventListener('touchend',e=>{const t=[...e.changedTouches].find(t=>t.identifier===gesture?.id);if(t)end(t.identifier,t.clientX,t.clientY,e);},{passive:false});
    item.addEventListener('touchcancel',clear);
    item.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'||!e.isPrimary||e.button!==0||interactive(e))return;begin(e.pointerId,e.clientX,e.clientY);try{item.setPointerCapture(e.pointerId);}catch{}});
    item.addEventListener('pointermove',e=>{if(e.pointerType!=='touch')move(e.pointerId,e.clientX,e.clientY,e);});
    item.addEventListener('pointerup',e=>{if(e.pointerType!=='touch')end(e.pointerId,e.clientX,e.clientY,e);});
    item.addEventListener('pointercancel',e=>{if(e.pointerType!=='touch')clear();});
    item.addEventListener('click',e=>{if(Date.now()<suppress){e.preventDefault();e.stopPropagation();}},true);
    item.addEventListener('contextmenu',e=>{if(e.target.closest('a,button'))return;e.preventDefault();clear();openActions();});
    item.addEventListener('keydown',e=>{if(e.target!==item)return;if(e.key==='Enter'||e.key===' '||e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();openActions();}});
    item.classList.toggle('mine', message.mine);
    const label = document.createElement('strong');
    label.textContent = message.mine ? message.label + ' · 나' : message.label;
    const body = document.createElement('div');
    body.className = 'group-message-body';
    const place = places.fromMessage(message.body);
    if (place) {
      const heading = document.createElement('b');
      heading.textContent = place.name;
      const address = document.createElement('span');
      address.textContent = place.address;
      const link = document.createElement('a');
      link.href = place.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'group-place-link';
      const mapLabel = document.createElement('span');
      mapLabel.className = 'group-place-map-label';
      mapLabel.textContent = places.providers[place.provider].name + (place.search ? ' 검색 결과 보기' : '에서 열기');
      link.append(heading);
      if (place.address) link.append(address);
      link.append(mapLabel);
      const schedule = document.createElement('button');
      schedule.type = 'button';
      schedule.className = 'btn line';
      schedule.textContent = '여행 일정에 추가';
      schedule.addEventListener('click', () => openPlaceSchedule(place));
      body.classList.add('group-place-card');
      body.append(link);
      const coordinates = new URL(place.url).searchParams.get('query');
      if (place.provider === 'google' && /^-?\d{1,2}\.\d+,-?\d{1,3}\.\d+$/.test(coordinates || '')) {
        for (const [text,url] of [
          ['네이버지도에서 검색',places.providers.naver.search([place.name,place.address].filter(Boolean).join(' '))],
          ['카카오맵에서 열기','https://map.kakao.com/link/map/' + encodeURIComponent(place.name) + ',' + coordinates],
        ]) {
          const map = document.createElement('a');
          map.href = url;
          map.target = '_blank';
          map.rel = 'noopener noreferrer';
          map.textContent = text;
          body.append(map);
        }
      }
      body.append(schedule);
    } else {
      body.textContent = message.body;
    }
    const time = document.createElement('small');
    time.textContent = timeFormat.format(new Date(message.at));
    const meta = document.createElement('div');
    meta.className = 'group-message-meta';
    const unread = document.createElement('span');
    unread.className = 'group-unread';
    unread.dataset.unread = '';
    unread.hidden = true;
    meta.append(unread,time);
    item.append(label);
    if (message.reply) {
      const quote = document.createElement('blockquote');
      quote.className = 'group-quote';
      const author = document.createElement('b');
      author.textContent = message.reply.label + ' 님에게 답장';
      const preview = document.createElement('span');
      preview.textContent = quoteText(message.reply.body);
      quote.append(author,preview);
      item.append(quote);
    }
    item.append(body,meta);
    return item;
  }

  async function readChat(direction = 'new') {
    if (readingChat) return;
    const list = document.querySelector('#group-messages');
    if (!list) return;
    const older = document.querySelector('#older-messages');
    const first = list.firstElementChild?.dataset.mid;
    const last = list.lastElementChild?.dataset.mid;
    const previous = direction === 'older';
    readingChat = true;
    try {
      const batch = await rpc('messages', previous ? {before:first} : (last ? {after:last} : {}));
      if (!list.isConnected) return;
      const stick = list.scrollHeight - list.clientHeight - list.scrollTop < 80;
      const previousHeight = list.scrollHeight;
      const existing = [...list.children].map(el => el.dataset.mid).filter(Boolean);
      for (let offset=0; offset<existing.length; offset+=250) {
        const hidden = await rpc('message-visibility',{ids:existing.slice(offset,offset+250)});
        const removed = new Set(hidden.map(String));
        for (const el of [...list.children]) if (removed.has(el.dataset.mid)) el.remove();
      }
      const rendered = batch.map(renderMessage);
      if (previous) list.prepend(...rendered);
      else list.append(...rendered);
      if (previous || !first) older.hidden = batch.length < batchSize;
      if (previous) list.scrollTop += list.scrollHeight - previousHeight;
      else if (stick || !first || batch.some(message => message.mine)) list.scrollTop = list.scrollHeight;
      document.querySelector('#empty-chat').hidden = list.children.length > 0;
      notifications.scheduleReceipts();
    } finally { readingChat = false; }
  }

  function showInvite(inviteToken,name='') {
    const output = document.querySelector('#group-share-result');
    const link = new URL('groups.html',location.href);
    link.hash = new URLSearchParams({invite:inviteToken}).toString();
    output.innerHTML = '<label>초대 링크<input readonly></label><div class="group-actions">' +
      '<button type="button" class="btn line invite-copy-button" id="copy-group-link">링크 복사</button>' +
      (typeof navigator.share === 'function' ? '<button type="button" class="btn line" id="send-group-link">초대 보내기</button>' : '') +
      '<button type="button" class="btn line" id="hide-group-link">닫기</button></div><p class="invite-copy-status" role="status" aria-live="polite"></p>';
    const input = output.querySelector('input');
    input.value = link.href;
    output.hidden = false;
    window.bindTravelInviteCopy(output.querySelector('#copy-group-link'),input,output.querySelector('.invite-copy-status'));
    output.querySelector('#hide-group-link').onclick = () => { output.hidden = true; say(''); };
    window.bindTravelInviteShare(output,link.href,name,'길동무 모임');
    const share = output.querySelector('#send-group-link');
    if (share) share.onclick = async () => {
      try { await navigator.share({title:'이청 Trip 모임 초대',url:link.href}); }
      catch (error) { if (error.name !== 'AbortError') say('링크 복사로 초대를 보낼 수 있어요.'); }
    };
  }

  function fail(error, action) {
    if (error.code === '42501' && ['messages','detail'].includes(action)) {
      clearTimeout(timer);
      content.textContent = '';
      say('이 모임을 열 수 없어요. 참여 승인과 로그인 상태를 확인해 주세요.',true);
    } else if (action === 'join' && error.code === '42501') {
      say('사용했거나 만료된 링크예요. 모임장에게 새 링크를 요청해 주세요.',true);
    } else if (action === 'trip' && error.code === '42501') {
      say('공유 여행 만들기 권한을 확인해 주세요.',true);
    } else say('처리하지 못했어요. 잠시 후 다시 시도해 주세요.',true);
  }

  async function poll() {
    if (document.hidden || !navigator.onLine) return;
    if (room) {
      await readChat().catch(error => fail(error,'messages'));
      if (Date.now()>=nextSettingsCheck) {
        nextSettingsCheck = Date.now()+60000;
        void notifications.refreshSettings().catch(() => {});
      }
      if (document.querySelector('#group-room-details')) await refreshRoom().catch(error => fail(error,'detail'));
    } else if (!invite && !busy) await Promise.allSettled([refreshList(), refreshInbox()]);
    if (!room && Date.now() >= nextSettingsCheck) {
      nextSettingsCheck = Date.now() + 60000;
      void notifications.refreshSettings().catch(() => {});
    }
  }

  function openPlaceSchedule(place) {
    if (!roomTrips.length) {
      say('먼저 이 모임에 공동 여행을 만들어 주세요.',true);
      document.querySelector('#group-add-trip')?.scrollIntoView({block:'center'});
      return;
    }
    const dialog = document.querySelector('#place-schedule');
    const form = dialog.querySelector('form');
    form.reset();
    form.elements.trip.replaceChildren(...roomTrips.map(trip => new Option(trip.title,trip.id)));
    form.elements.name.value = place.name;
    const now = new Date();
    form.elements.day.value = new Date(now - now.getTimezoneOffset()*60000).toISOString().slice(0,10);
    dialog.querySelector('[data-place-error]').textContent = '';
    selectedPlace = {...place,requestId:crypto.randomUUID()};
    dialog.showModal();
  }

  async function searchPlaces(query) {
    const statusLine = content.querySelector('#place-search-status');
    const results = content.querySelector('#place-results');
    if (Date.now()-lastSearchAt < 1000) return;
    lastSearchAt = Date.now();
    placeSearch?.abort();
    const controller = new AbortController();
    placeSearch = controller;
    const timeout = setTimeout(() => controller.abort(),8000);
    results.replaceChildren();
    statusLine.hidden = false;
    statusLine.textContent = '장소를 찾고 있어요.';
    try {
      const found = await places.search(query,controller.signal);
      if (placeSearch !== controller) return;
      statusLine.hidden = found.length > 0;
      statusLine.textContent = found.length ? '' : '앱 안에서 찾지 못했어요. "지도 앱에서 찾기"를 눌러 같은 검색어로 찾아보세요.';
      if (!found.length) return;
      for (const place of found) {
        const result = document.createElement('article');
        result.className = 'group-card';
        const title = document.createElement('b');
        title.textContent = place.name;
        const address = document.createElement('small');
        address.textContent = place.address;
        const form = document.createElement('form');
        form.dataset.action = 'send-place';
        form.innerHTML = '<input type="hidden" name="name"><input type="hidden" name="address"><input type="hidden" name="url">' +
          '<button type="submit" class="btn line">채팅에 올리기</button>';
        form.elements.name.value = place.name;
        form.elements.address.value = place.address;
        form.elements.url.value = place.url;
        result.append(title,address,form);
        results.append(result);
      }
      const credit = document.createElement('a');
      credit.href = 'https://www.openstreetmap.org/copyright';
      credit.target = '_blank';
      credit.rel = 'noopener noreferrer';
      credit.className = 'muted';
      credit.textContent = '© OpenStreetMap 기여자';
      results.append(credit);
    } catch {
      if (placeSearch === controller) statusLine.textContent = '장소를 불러오지 못했어요. "지도 앱에서 찾기"를 눌러 같은 검색어로 찾아보세요.';
    } finally {
      clearTimeout(timeout);
    }
  }

  function updateComposer() {
    const input = content.querySelector('#group-message');
    const value = input.value.trim();
    const link = placeMode && places.fromSharedText(value);
    const preview = content.querySelector('#place-preview');
    const providers = content.querySelector('#place-providers');
    content.querySelector('#composer-submit').textContent = placeMode ? (link ? '공유' : '검색') : '보내기';
    if (placeMode) input.enterKeyHint = link ? 'go' : 'search';
    else input.removeAttribute('enterkeyhint');
    providers.hidden = !placeMode || Boolean(link) || !value;
    if (providers.hidden) providers.open = false;
    preview.hidden = !link;
    preview.textContent = link ? [link.name || places.providers[link.provider].name + ' 링크',link.address].filter(Boolean).join(' · ') : '';
    placeSearch?.abort();
    placeSearch = null;
    content.querySelector('#place-search-status').hidden = true;
    content.querySelector('#place-results').replaceChildren();
  }

  function setPlaceMode(enabled) {
    const input = content.querySelector('#group-message');
    const toggle = content.querySelector('#place-toggle');
    if (placeMode) placeDraft = input.value;
    else messageDraft = input.value;
    placeMode = enabled;
    input.value = enabled ? placeDraft : messageDraft;
    input.maxLength = enabled ? 1500 : 1000;
    input.placeholder = enabled ? '장소 이름 또는 지도 링크' : '메시지 입력';
    input.setAttribute('aria-label', enabled ? '장소 이름, 주소 또는 지도 링크' : '메시지');
    toggle.dataset.mode = enabled ? 'place' : 'message';
    toggle.textContent = enabled ? '장소' : '메시지';
    toggle.setAttribute('aria-label', enabled ? '현재 장소 모드, 메시지 작성으로 전환' : '현재 메시지 모드, 장소 검색으로 전환');
    updateComposer();
  }

  function validPlaceQuery(input) {
    const query = input.value.trim();
    if (query.length >= 2 && query.length <= 100 && !/https?:\/\//i.test(query)) return query;
    input.setCustomValidity('장소 이름이나 주소를 2~100자로 적거나 지도 링크를 붙여넣어 주세요.');
    input.reportValidity();
    input.setCustomValidity('');
    return '';
  }

  content.addEventListener('click', event => {
    if (event.target.closest('[data-cancel-reply]')) selectReply(null);
    const toggle = event.target.closest('#place-toggle');
    if (toggle && !busy) {
      setPlaceMode(!placeMode);
      content.querySelector('#group-message').focus();
    }
    const search = event.target.closest('[data-place-search]');
    if (search && !busy) {
      const query = validPlaceQuery(search.form.elements.body);
      if (query) window.open(places.providers[search.dataset.placeSearch].search(query),'_blank','noopener,noreferrer');
    }
    if (event.target.closest('[data-close-place]') && !busy) document.querySelector('#place-schedule').close();
    if (event.target.closest('#older-messages')) void readChat('older').catch(error => fail(error,'messages'));
  });

  content.addEventListener('keydown', event => {
    if (!placeMode || event.target.id !== 'group-message' || event.key !== 'Enter' ||
      event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    event.target.form.requestSubmit(content.querySelector('#composer-submit'));
  });

  content.addEventListener('input', event => {
    if (event.target.id === 'group-message' && placeMode) updateComposer();
    const form = event.target.closest('#group-room-details form');
    if (form) form.toggleAttribute('data-dirty', Array.from(form.elements).some(input =>
      (input.type === 'text' && input.value !== input.defaultValue) ||
      (input.tagName === 'SELECT' && input.selectedIndex !== 0)));
  });

  content.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const form = event.target;
    const fields = Object.fromEntries(new FormData(form));
    const composer = form.id === 'group-composer';
    const placeInput = composer && placeMode;
    let action = form.dataset.action;
    if (placeInput) {
      if (places.fromSharedText(fields.body)) {
        action = 'send-place';
        Object.assign(fields,{url:fields.body,name:'',address:''});
      } else {
        const query = validPlaceQuery(form.elements.body);
        if (query) void searchPlaces(query);
        return;
      }
    }
    const sending = action === 'send' || action === 'send-place';
    if (action === 'send-place') {
      const entered = fields.url.trim();
      const name = fields.name.trim();
      const link = places.fromSharedText(entered);
      if (!link) {
        const input = placeInput ? form.elements.body : form.elements.url;
        input.setCustomValidity('네이버지도, 카카오맵 또는 구글 지도의 공유 링크를 붙여넣어 주세요.');
        input.reportValidity();
        input.setCustomValidity('');
        return;
      }
      fields.body = places.encodePlace({
        url:link.url,
        name:name || link.name || places.providers[link.provider].name + ' 장소',
        address:fields.address.trim() || link.address,
        search:false,
      });
      if (!fields.body) {
        const input = placeInput ? form.elements.body : form.elements.url;
        input.setCustomValidity('장소 카드가 너무 길어요. 지도 앱에서 짧은 공유 링크를 복사해 주세요.');
        input.reportValidity();
        input.setCustomValidity('');
        return;
      }
    }
    if (sending) {
      fields.body = fields.body.trim();
      if (!fields.body) return;
      fields.reply_to = replyTarget?.id ?? null;
      if (messageAttempt?.body !== fields.body || messageAttempt.reply !== fields.reply_to) {
        messageAttempt = {body:fields.body,reply:fields.reply_to,id:crypto.randomUUID()};
      }
      fields.client_message_id = messageAttempt.id;
    }
    if (action === 'remove' && !confirm('이 멤버를 모임과 모임 여행에서 내보낼까요?')) return;
    if (action === 'leave' && !confirm('이 모임과 이 모임의 여행에서 나갈까요?')) return;
    if (action === 'share') { showInvite(fields.token); return; }
    if (action === 'join') fields.token = invite;
    busy = true;
    const submit = event.submitter;
    const chatInput = sending ? content.querySelector('#group-message') : null;
    if (submit) submit.disabled = true;
    if (chatInput) chatInput.readOnly = true;
    say('');
    try {
      if (action.startsWith('direct-')) {
        const directAction = action.slice(7);
        const result = await directory(directAction, fields);
        if (directAction === 'search') renderMatches(result);
        if (directAction === 'invite') {
          form.innerHTML = '<span>초대 보냄</span>';
          say('상대의 내 모임에 초대를 보냈어요.');
        }
        if (directAction === 'accept') window.travelHistory.navigate(roomLink(fields.room));
        if (directAction === 'decline') await refreshInbox();
        return;
      }
      if (action === 'place-schedule') {
        const errorLine = form.querySelector('[data-place-error]');
        errorLine.textContent = '';
        const {error} = await api.rpc('travel_shared_action',{input:{
          ...fields,action:'place-add',source_room:room,place_url:selectedPlace.url,
          place_address:selectedPlace.address,request_id:selectedPlace.requestId,
        }});
        if (error) {
          errorLine.textContent = '일정을 저장할 수 없어요. 여행 권한과 연결 상태를 확인한 뒤 다시 시도해 주세요.';
        } else {
          form.closest('dialog').close();
          say('공동 일정표에 장소를 추가했어요.');
        }
        return;
      }
      const result = sending
        ? await rpc('send',{body:fields.body,client_message_id:fields.client_message_id,reply_to:fields.reply_to})
        : await rpc(action,fields);
      if (action === 'create') { window.travelHistory.navigate(roomLink(result.id) + '&invite=1'); return; }
      if (action === 'trip') { window.travelHistory.navigate('shared.html?trip=' + encodeURIComponent(result.id)); return; }
      if (action === 'leave' || action === 'join') {
        try { sessionStorage.removeItem(sessionKey); } catch {}
        window.travelHistory.navigate(result.joined ? roomLink(result.id) : 'groups.html' + (action === 'join' ? '?pending=1' : ''));
        return;
      }
      if (sending) {
        form.reset();
        if (action === 'send-place') {
          chatInput.value = '';
          setPlaceMode(false);
        }
        selectReply(null);
        messageAttempt = null;
        await readChat().catch(error => fail(error,'messages'));
        if (action === 'send') chatInput.focus();
        return;
      }
      await refreshRoom(true);
      if (action === 'invite') {
        showInvite(result.token,fields.label);
        say('48시간 동안 한 번 쓸 수 있는 초대 링크를 만들었어요.');
      } else if (action === 'approve') say('모임 참여를 승인했어요.');
    } catch (error) { fail(error,action); }
    finally {
      if (submit) submit.disabled = false;
      if (chatInput) chatInput.readOnly = false;
      busy = false;
    }
  });

  async function start() {
    try {
      if (invite) {
        sessionStorage.setItem(sessionKey,invite);
        history.replaceState(history.state,'',location.pathname + location.search);
      } else if (!room && !params.has('pending')) invite = sessionStorage.getItem(sessionKey);
    } catch {}
    if (!uuid.test(invite || '')) invite = null;
    const { data } = await api.auth.getUser();
    if (!data.user || data.user.is_anonymous) {
      content.innerHTML = '<p>로그인하면 모임을 만들거나 초대를 받을 수 있어요.</p>' +
        '<a class="btn primary" href="account.html?return=groups">로그인 또는 회원가입</a>';
      say('');
      return;
    }
    memberId = data.user.id;
    say('');
    if (invite) {
      content.innerHTML = '<section><h2>모임에 초대받았어요</h2><p>모임장이 승인하면 대화와 모임 여행을 볼 수 있어요.</p>' +
        actionForm('join','','참여 신청') + '<button type="button" class="btn line" id="ignore-invite">나중에 하기</button></section>';
      document.querySelector('#ignore-invite').onclick = () => {
        try { sessionStorage.removeItem(sessionKey); } catch {}
        window.travelHistory.navigate('groups.html',true);
      };
      return;
    }
    if (room) {
      showRoom();
      await refreshRoom(true);
      if (params.has('invite')) {
        const search = document.querySelector('#group-member-search');
        if (search) { search.scrollIntoView({ block:'center' }); }
      }
      await readChat();
      if (params.has('chat')) {
        const chatHeading = document.querySelector('#group-chat-heading');
        chatHeading.focus({ preventScroll:true });
        chatHeading.scrollIntoView({ block:'start' });
      }
    } else {
      if (params.has('trash')) { await manager.showTrash(); return; }
      groupCoverKey='travel-my-groups-cover:'+data.user.id;
      groupCoverId=data.user.id;
      showList();
      bindGroupCover();
      // 서버 사진은 목록을 먼저 보여 준 뒤 불러와 그 부분만 바꾼다(느린 연결에서도 화면이 늦지 않게)
      void loadGroupCover(true).then(()=>{const hero=content.querySelector('#my-groups-cover');if(!hero||(!groupCoverPath&&!groupCoverDeleted)||hero.querySelector('button[disabled]'))return;
        hero.querySelectorAll('.trip-cover-image,.trip-cover-controls,[data-group-cover-input]').forEach(n=>n.remove());hero.insertAdjacentHTML('beforeend',groupCoverMarkup(readGroupCover()));});
      notifications.attach();
      void notifications.prepare().catch(() => {});
      if (params.has('alerts')) document.querySelector('#group-alert-settings').open = true;
      await Promise.all([refreshList(), refreshInbox().catch(() => {})]);
      void directory('profile').then(profile => {
        const label = content.querySelector('form[data-action="create"] input[name="label"]');
        if (label && !label.value) label.value = profile.nickname || profile.name || '';
      }).catch(() => {});
      if (params.has('pending')) say('참여를 신청했어요. 모임장이 승인하면 목록에 나타나요.');
    }
    const tick = async () => {
      await poll();
      if (document.querySelector('#group-list,#group-room-details')) timer = setTimeout(tick,5000);
    };
    timer = setTimeout(tick,5000);
  }
  void start().catch(error => fail(error,room ? 'detail' : 'list'));
})();
