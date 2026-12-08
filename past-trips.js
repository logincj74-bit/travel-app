/* v0.6.69 지난 여행: 함께 여행·길동무의 완료 기록을 한곳에서 연다.
   서버는 기존 목록·완료 상태 조회(travel_shared_action list, travel_trip_completion list,
   travel_group_action list, travel_group_completion list)만 읽는다. 다시 시작·휴지통 이동은
   각 화면이 이미 쓰는 같은 서버 함수를 같은 권한(여행장·모임장)으로 부른다. 데이터는 바꾸지 않는다. */
(() => {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const TABS = [['all', '전체'], ['mine', '나의 여행'], ['shared', '함께 여행'], ['groups', '길동무']];
  const tabOf = value => TABS.some(([key]) => key === value) ? value : 'all';
  const seoulToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
  // 함께 여행과 같은 완료 규칙(shared.js showList): 완료 시각이 있거나 정한 종료일이 지났으면 완료.
  const tripDone = (state, today) => !!(state && (state.completed_at || (state.planned_end && state.planned_end < today)));
  const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : '';
  const dot = value => value ? value.replace(/-/g, '.') : '';
  const newestFirst = (a, b) => (b.date || '').localeCompare(a.date || '') || String(a.title).localeCompare(String(b.title), 'ko');

  function classify(raw, today = seoulToday()) {
    const tripStates = raw.tripStates && typeof raw.tripStates === 'object' ? raw.tripStates : {};
    const groupStates = raw.groupStates && typeof raw.groupStates === 'object' ? raw.groupStates : {};
    const rooms = Array.isArray(raw.rooms) ? raw.rooms.filter(room => room && room.id) : [];
    const roomTitles = Object.fromEntries(rooms.map(room => [String(room.id), String(room.title || '')]));
    const out = { shared: [], groups: [], groupTrips: [], legacyDone: [], legacyOngoing: [] };
    const roomTrips = {};
    for (const t of Array.isArray(raw.trips) ? raw.trips : []) {
      if (!t || !t.id || !Object.hasOwn(t, 'room')) continue;
      const state = tripStates[t.id] || {};
      const done = tripDone(state, today);
      const end = day(state.planned_end), finished = day(state.completed_at);
      const item = {
        kind: 'trip', id: String(t.id), title: String(t.title || '함께 여행'), audience: t.audience, room: t.room ? String(t.room) : '',
        roomTitle: t.room ? roomTitles[t.room] || '' : '', owner: !!(state.owner || t.owner), done, end, finished,
        date: end && (!finished || end <= finished) ? end : finished || end
      };
      if (item.room) { roomTrips[item.room] = (roomTrips[item.room] || 0) + 1; if (done) out.groupTrips.push(item); }
      else if (t.audience === 'family') { if (done) out.shared.push(item); }
      else if (t.audience === 'friends') (done ? out.legacyDone : out.legacyOngoing).push(item);
    }
    for (const room of rooms) {
      const state = groupStates[room.id];
      if (!state?.completed_at) continue;
      out.groups.push({ kind: 'group', id: String(room.id), title: String(room.title || '모임'), owner: !!(state.owner ?? room.owner),
        finished: day(state.completed_at), date: day(state.completed_at), trips: roomTrips[room.id] || 0 });
    }
    for (const list of Object.values(out)) list.sort(newestFirst);
    return out;
  }

  // 함께 여행 상세 화면(shared.html?trip=…&view=…)이 실제로 여는 기능만 연결한다.
  const tripViews = [['plan', '일정표'], ['pack', '준비물'], ['expenses', '경비 · 정산'], ['claims', '비용 청구'], ['diary', '사진 · 일기'], ['report', 'PDF 저장 · 공유']];
  const tripURL = (id, view) => 'shared.html?trip=' + encodeURIComponent(id) + (view ? '&view=' + view : '');
  function tripCard(item, badge) {
    const when = item.done ? (item.end ? '종료일 ' + dot(item.end) : item.finished ? '완료 ' + dot(item.finished) : '여행 완료') : (item.end ? '종료 예정 ' + dot(item.end) : '종료일 미정');
    const owner = item.owner ? '<div class="between past-owner">' + (item.done ? '<button type="button" class="link" data-past-reopen="trip" data-id="' + esc(item.id) + '">여행 다시 시작</button>' : '<span></span>') +
      '<button type="button" class="link" data-past-trash="trip" data-id="' + esc(item.id) + '">휴지통 이동</button></div>' : '';
    return '<article class="card col past-card" data-past-kind="trip"><div class="between"><strong>' + esc(item.title) + '</strong><span class="pill' + (item.done ? '' : ' past-ongoing') + '">' + esc(badge) + '</span></div>' +
      '<span class="sub">' + esc(when) + (item.roomTitle ? ' · ' + esc(item.roomTitle) + ' 모임' : '') + '</span>' +
      '<a class="btn line past-open" href="' + tripURL(item.id) + '" data-past-leave>기록 열기 ›</a>' +
      '<div class="past-links">' + tripViews.map(([view, label]) => '<a class="btn line" href="' + tripURL(item.id, view) + '" data-past-leave>' + label + '</a>').join('') + '</div>' + owner + '</article>';
  }
  function groupCard(item) {
    const room = 'groups.html?room=' + encodeURIComponent(item.id);
    const owner = item.owner ? '<div class="between past-owner"><button type="button" class="link" data-past-reopen="group" data-id="' + esc(item.id) + '">모임 다시 시작</button>' +
      '<button type="button" class="link" data-past-trash="group" data-id="' + esc(item.id) + '">휴지통 이동</button></div>' : '';
    return '<article class="card col past-card" data-past-kind="group"><div class="between"><strong>' + esc(item.title) + '</strong><span class="pill">모임 완료</span></div>' +
      '<span class="sub">' + (item.finished ? '완료 ' + esc(dot(item.finished)) : '모임 완료') + (item.trips ? ' · 모임 여행 ' + Number(item.trips) + '개' : '') + '</span>' +
      '<a class="btn line past-open" href="' + room + '" data-past-leave>모임 열기 · 회원 · 모임 여행 ›</a>' +
      '<div class="past-links"><a class="btn line" href="' + room + '&chat=1" data-past-leave>모임 채팅</a></div>' + owner + '</article>';
  }
  const block = (title, items, render, empty, id) => '<section class="col past-block"' + (id ? ' data-past-block="' + id + '"' : '') + '><h3>' + esc(title) + ' <span class="sub">' + items.length + '</span></h3>' +
    (items.length ? items.map(render).join('') : '<p class="sub past-empty">' + esc(empty) + '</p>') + '</section>';

  // 서버 기록 영역. state: { model } | { error, expired } | null(불러오는 중)
  function sharedMarkup(state) {
    if (!state) return '<p class="sub past-loading">함께 여행 기록을 불러오는 중이에요…</p>';
    if (state.expired) return expiredMarkup();
    if (state.error || !state.model) return failedMarkup('함께 여행');
    return block('완료된 가족·친척 여행', state.model.shared, item => tripCard(item, '여행 완료'), '아직 완료한 함께 여행이 없어요.', 'shared');
  }
  function groupsMarkup(state) {
    if (!state) return '<p class="sub past-loading">길동무 기록을 불러오는 중이에요…</p>';
    if (state.expired) return expiredMarkup();
    if (state.error || !state.model) return failedMarkup('길동무');
    const m = state.model;
    return block('완료된 모임', m.groups, groupCard, '아직 완료한 모임이 없어요.', 'groups') +
      block('완료된 모임 여행', m.groupTrips, item => tripCard(item, '모임 여행 완료'), '아직 완료한 모임 여행이 없어요.', 'group-trips') +
      (m.legacyDone.length || m.legacyOngoing.length ? block('기존 친구여행', m.legacyDone, item => tripCard(item, '여행 완료'), '완료한 기존 친구여행이 없어요.', 'legacy') : '') +
      (m.legacyOngoing.length ? '<section class="col past-block" data-past-block="legacy-ongoing"><h3>기존 친구여행 · 진행 중 <span class="sub">' + m.legacyOngoing.length + '</span></h3>' +
        '<p class="sub">아직 완료 처리되지 않은 이전 친구여행이에요. 완료 상태는 바꾸지 않았어요.</p>' + m.legacyOngoing.map(item => tripCard(item, '진행 중')).join('') + '</section>' : '');
  }
  const failedMarkup = what => '<div class="card col past-error" role="alert"><b>' + what + ' 기록을 불러오지 못했어요.</b><span class="sub">연결 상태를 확인한 뒤 다시 시도해 주세요. 기록은 지워지지 않았어요.</span><button type="button" class="btn line" data-past-retry>다시 시도</button></div>';
  const expiredMarkup = () => '<div class="card col past-error" role="alert"><b>로그인이 만료됐어요.</b><span class="sub">다시 로그인하면 함께 여행과 길동무 기록을 볼 수 있어요.</span><a class="btn primary" href="account.html">다시 로그인</a></div>';

  const isExpired = error => !!error && (error.status === 401 || error.code === 'PGRST301' || /jwt|expired|not authenticated/i.test(String(error.message || '')));
  async function load(client) {
    const call = (name, input) => Promise.resolve().then(() => client.rpc(name, { input })).then(r => r || { error: true }, error => ({ error: error || true }));
    const [trips, tripStates, rooms, groupStates] = await Promise.all([
      call('travel_shared_action', { action: 'list' }), call('travel_trip_completion', { action: 'list' }),
      call('travel_group_action', { action: 'list', room: null }), call('travel_group_completion', { action: 'list' })
    ]);
    const expired = [trips, tripStates, rooms, groupStates].some(r => isExpired(r.error));
    // 완료 상태를 못 읽으면 진행 중인 기록을 지난 여행으로 잘못 보이지 않도록 해당 영역 전체를 실패로 둔다.
    const sharedOk = !trips.error && Array.isArray(trips.data) && !tripStates.error;
    const groupsOk = sharedOk && !rooms.error && Array.isArray(rooms.data?.rooms) && !groupStates.error;
    const model = classify({ trips: sharedOk ? trips.data : [], tripStates: tripStates.data || {}, rooms: groupsOk ? rooms.data.rooms : [], groupStates: groupStates.data || {} });
    return {
      shared: expired ? { expired } : sharedOk ? { model } : { error: true },
      groups: expired ? { expired } : groupsOk ? { model } : { error: true }
    };
  }

  const prompts = {
    'reopen:trip': '보관한 여행을 다시 시작할까요?',
    'reopen:group': '모임을 다시 시작할까요?',
    'trash:trip': '이 공유 여행을 휴지통으로 옮길까요? 복원할 때까지 멤버도 여행을 열 수 없어요.',
    'trash:group': '이 모임을 휴지통으로 옮길까요? 복원할 때까지 멤버와 연결된 여행도 이용할 수 없어요.'
  };
  async function act(client, action, kind, id) {
    const call = action === 'reopen'
      ? (kind === 'group' ? ['travel_group_completion', { action: 'reopen', room: id }] : ['travel_trip_completion', { action: 'reopen', trip: id }])
      : ['travel_collection_action', { kind, action: 'move', id }];
    const { error } = await client.rpc(call[0], { input: call[1] });
    if (error) throw error;
    return action === 'reopen' ? (kind === 'group' ? '모임을 다시 시작했어요.' : '여행을 다시 시작했어요.') : '휴지통으로 옮겼어요.';
  }

  window.travelPastTrips = { TABS, tabOf, tripDone, classify, sharedMarkup, groupsMarkup, load, act, prompts };
})();
