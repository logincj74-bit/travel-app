(() => {
  'use strict';
  const app = window.travelAuth;
  const content = document.querySelector('#content');
  const message = document.querySelector('#message');
  const callPanel = document.querySelector('#travel-call');
  const callFrame = callPanel.querySelector('iframe');
  const callTitle = callPanel.querySelector('h2');
  function closeCall() {
    callFrame.removeAttribute('src');
    callPanel.hidden = true;
  }
  callPanel.querySelector('button').addEventListener('click', closeCall);

  async function joinCall(mode) {
    const {data,error} = await app.functions.invoke('travel-group-call', {body:{trip:active,mode}});
    if (error) throw error;
    const url = new URL(data.url);
    if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.daily\.co$/i.test(url.hostname)) throw new Error('incorrect call link');
    callTitle.textContent = mode === 'audio' ? '음성으로 단체 통화' : '영상으로 단체 통화';
    callFrame.allow = mode === 'audio' ? 'microphone; autoplay' : 'camera; microphone; autoplay';
    callFrame.src = url.href;
    callPanel.hidden = false;
    callPanel.scrollIntoView({block:'start'});
  }
  const localId = new URLSearchParams(location.search).get('local');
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
  const say = text => { message.textContent = text; };
  const input = (name, value = '', type = 'text', extra = '') =>
    '<input name="' + name + '" type="' + type + '" value="' + escape(value) + '" ' + extra + '>';
  const field = (label, control) => '<label>' + label + control + '</label>';
  const button = text => '<button class="btn primary" type="submit">' + text + '</button>';
  const form = (action, fields) => '<form data-action="' + action + '">' + fields + '</form>';
  const section = (title, body) => '<section><h2>' + title + '</h2>' + body + '</section>';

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
    const {data,error} = await app.rpc('travel_shared_action', {input:{action,trip:active,...fields}});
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

  function collection(items,kind) {
    return items.filter(item => item.kind===kind).map(item => '<article><strong>' + escape(item.name) + '</strong><small>' +
      escape([item.day,item.at_time?.slice(0,5),item.done ? '완료' : '',item.edited_by + ' 님 수정'].filter(Boolean).join(' · ')) +
      '</small><details><summary>편집</summary>' + itemEditor(kind,item) + '</details></article>').join('') +
      '<details><summary>' + (kind==='plan' ? '일정 추가' : '준비물 추가') + '</summary>' + itemEditor(kind) + '</details>';
  }

  function renderTrip(view) {
    const ownLine = view.lines.find(line => line.mine);
    const safePhoto = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(view.photo || '') ? view.photo : '';
    const lines = view.lines.map(line => '<div class="journal-line">' + escape(line.line) + '<small>' + escape(line.name) + '</small></div>').join('');
    const byDay = '<form id="note-date">' + field('날짜',input('day',day,'date','required')) + button('날짜 보기') + '</form>';
    const members = (view.members || []).map(m => form('remove',input('member',m.id,'hidden')+'<span>'+escape(m.label)+'</span>'+button('공유 중지'))).join('');
    const invites = (view.invites || []).map(label => form('revoke',input('label',label,'hidden')+'<span>'+escape(label)+'</span>'+button('초대 취소'))).join('');
    const requests = (view.requests || []).map(r => '<article><b>' + escape(r.label) + '</b><small>초대 링크로 참여 신청</small>' +
      form('approve',input('member',r.id,'hidden')+button('이 여행 공유 승인')) +
      form('decline',input('member',r.id,'hidden')+button('신청 거절')) + '</article>').join('');
    const callOptions = '<form data-action="call"><div class="shared-call-actions">' +
      '<button class="btn primary" type="submit" name="mode" value="video">영상으로 참여</button>' +
      '<button class="btn line" type="submit" name="mode" value="audio">음성으로 참여</button>' +
      (view.owner ? '<button class="btn line" type="submit" name="mode" value="end">통화방 닫기</button>' : '') + '</div></form>';
    content.innerHTML = '<p><a href="shared.html">모든 공유 여행</a>' +
      (view.room ? ' · <a href="groups.html?room=' + encodeURIComponent(view.room) + '">모임으로 돌아가기</a>' : '') + '</p>' +
      '<section><span class="tag">' + audienceName[view.audience] + '</span><h2>' + escape(view.title) + '</h2></section>' +
      (view.owner && !view.room ? section('이 여행에만 초대', form('invite',field('초대할 사람 이름',input('label','','text','required maxlength="40"')) + button('초대 링크 만들기')) +
        '<div id="invite-link"></div><details><summary>참여 신청과 공유 중인 사람</summary>' + requests + members + invites + '</details>') : '') +
      section('일행과 단체 통화',callOptions) + section('공동 일정표',collection(view.items,'plan')) + section('공동 준비물',collection(view.items,'pack')) +
      section('함께 쓰는 세줄일기',byDay + '<article>' +
        (safePhoto ? '<img class="shared-photo" alt="이날의 대표 사진" src="' + safePhoto + '">' : '<p>오늘의 대표 사진을 남겨보세요.</p>') +
        lines + '</article>' +
        form('photo',field('대표 사진',input('photo','','file','accept="image/*" required')) + button('사진 저장')) +
        (ownLine || view.lines.length < 3 ? form('line',field('내 한 줄',input('line',ownLine?.line,'text','maxlength="120" required')) + button('한 줄 저장')) : '<p>오늘의 세 줄이 모두 채워졌어요.</p>'));
  }

  async function refresh(force = false) {
    if (!active) return;
    if (!force && (document.hidden || pending || unsaved || content.contains(document.activeElement) || content.querySelector('#invite-link input, details[open]'))) return;
    try {
      const view = await rpc('get',{day});
      const signature = JSON.stringify(view);
      if (force || signature !== lastView) { lastView = signature; renderTrip(view); }
    } catch {
      closeCall();
      content.textContent='공유 여행을 볼 수 없어요. 여행 접근 권한과 인터넷 연결을 확인해 주세요.';
    }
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
    try { sessionStorage.removeItem('travel-share-return'); } catch {}
    if (inviteToken) {
      content.innerHTML = section('받은 여행 초대', '<p>신청하면 여행장이 확인하고 승인한 뒤 이 여행을 볼 수 있어요.</p>' + form('join',button('참여 신청')));
      return;
    }
    if (active) { await refresh(true); return; }
    let savedId;
    try { savedId = sessionStorage.getItem('travel-share-local'); sessionStorage.removeItem('travel-share-local'); } catch {}
    const localTrip = readLocal(localId || savedId);
    draft = copyItems(localTrip);
    const trips = await rpc('list');
    if (new URLSearchParams(location.search).has('pending')) say('참여를 신청했어요. 여행장이 승인하면 아래 공유 여행 목록에 표시됩니다.');
    content.innerHTML = section('공유 여행 만들기',
      '<p>선택한 여행의 일정 이름·날짜·시작 시간과 준비물을 복사해요. 개인 일기와 경비는 복사하지 않아요.</p>' +
      form('create',field('여행 이름', input('title',localTrip?.dest,'text','required maxlength="100"')) +
        field('누구와 공유하나요?','<select name="audience" required><option value="">선택해 주세요</option><option value="family">가족여행 · 초대한 가족만</option><option value="friends">친구여행 · 초대한 친구만</option></select>') +
        button('공유 여행 만들기'))) +
      section('내가 참여한 공유 여행',trips.length ? trips.map(t => '<a class="btn line" href="?trip=' + encodeURIComponent(t.id) + '">' +
        escape(audienceName[t.audience]) + ' · ' + escape(t.title) + '</a>').join('') : '<p>아직 공유 여행이 없어요.</p>');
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
      if (action === 'call') {
        const mode = event.submitter?.value || 'audio';
        if (mode === 'end') {
          if (!confirm('일행 전체의 통화방을 닫을까요?')) return;
          const {error} = await app.functions.invoke('travel-group-call', {body:{trip:active,mode}});
          if (error) throw error;
          closeCall();
          say('통화방을 닫았어요.');
          return;
        }
        if (!callPanel.hidden) { say('참여 방식을 바꾸려면 통화에서 먼저 나가주세요.'); return; }
        await joinCall(mode);
        return;
      }
      if (target.id === 'note-date') {
        unsaved = false;
        day = fields.day;
        await refresh(true);
        return;
      }
      if (action === 'create') fields.items = draft;
      if (action === 'join') fields.token = inviteToken;
      if (action === 'edit') fields.done = fields.done === 'on';
      if (action === 'line' || action === 'photo') fields.day = day;
      if (action === 'photo') fields.photo = await compressPhoto(fields.photo);
      const result = await rpc(action,fields);
      if (action === 'create' || action === 'join') {
        if (action === 'join') sessionStorage.removeItem('travel-share-invite');
        location.assign(action === 'join' && !result.joined ? 'shared.html?pending=1' :
          'shared.html?trip=' + encodeURIComponent(result.id));
        return;
      }
      if (action === 'invite') {
        const link = new URL('shared.html',location.href);
        link.hash = 'invite=' + encodeURIComponent(result.token);
        const area = document.querySelector('#invite-link');
        area.innerHTML = field('이 주소를 초대한 사람에게만 보내주세요',input('link',link.href,'url','readonly')) +
          '<button class="btn line" type="button" id="copy-invite">링크 복사</button>';
        area.querySelector('#copy-invite').addEventListener('click',async () => {
          try { await navigator.clipboard.writeText(link.href); say('초대 링크를 복사했어요.'); }
          catch { area.querySelector('input').select(); say('선택된 링크를 복사해 주세요.'); }
        });
        say('48시간 동안 유효한 초대 링크를 만들었어요.');
        return;
      }
      unsaved = false;
      await refresh(true);
      say('저장했어요.');
    } catch (error) {
      say(error.code === '40001' ? '다른 사람이 먼저 수정했어요. 최신 항목을 불러온 뒤 다시 수정해 주세요.' :
        action === 'join' ? '사용했거나 만료된 링크예요. 여행장에게 새 초대 링크를 요청해 주세요.' :
        error.message === 'three lines full' ? '다른 일행이 먼저 기록해 오늘의 세 줄이 모두 찼어요.' :
        action === 'call' ? '지금은 단체 통화에 연결할 수 없어요.' :
        '저장할 수 없어요. 입력 내용과 연결 상태를 확인해 주세요.');
      if (error.code === '40001') { unsaved = false; await refresh(true); }
    } finally {
      pending = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  });
  setInterval(() => { void refresh(); },15000);
  void start().catch(() => { content.textContent = '공유 여행을 불러오는 중 문제가 생겼어요.'; });
})();
