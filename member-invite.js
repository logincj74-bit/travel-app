/* v0.6.55 회원 검색 → 선택 → 초대 링크 → 기본 문자 앱. 문자는 사용자가 문자 앱에서 직접 보낸다. */
(() => {
'use strict';
const states = new Map();
let unavailable = false;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const digitsOf = value => String(value || '').replace(/[^0-9]/g, '');
const localPhone = value => { const d = digitsOf(value); return /^010[0-9]{8}$/.test(d) ? d : /^8210[0-9]{8}$/.test(d) ? '0' + d.slice(2) : ''; };
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const smsHref = (phone, body) => 'sms:' + (phone || '') + (isIos() ? '&' : '?') + 'body=' + encodeURIComponent(body);
const missing = error => !!error && (error.code === 'PGRST202' || error.code === '42883' || error.status === 404 ||
  /could not find the function|does not exist/i.test(error.message || ''));

function inviteMessage(name, title, kind, link) {
  const what = kind === 'group' ? "'" + title + "' 모임에 초대합니다." : "'" + title + "'에 초대합니다.";
  return '[이청(以聽) Trip 여행 초대]\n\n' + name + '님, 안녕하세요.\n\n함께하는 즐거움과 소중한 추억을 기록할 이청 Trip의 ' + what +
    '\n\n아래 링크를 눌러 ' + (kind === 'group' ? '모임' : '여행') + ' 참여를 신청해 주세요.\n\n' + link +
    '\n\n함께 떠나고, 오래 남기는 여행 기록.\n이청(以聽) Trip';
}

async function copyText(text) {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; } } catch {}
  try {
    const area = document.createElement('textarea'); area.value = text; area.setAttribute('readonly', '');
    area.style.position = 'fixed'; area.style.opacity = '0'; document.body.append(area); area.select();
    const ok = document.execCommand('copy'); area.remove(); return ok === true;
  } catch { return false; }
}

/* options: { api, scope:'trip'|'group', id, title, createLink(label)→url, directInvite?(personId) } */
function mount(host, options) {
  if (!host) return;
  if (unavailable) { host.hidden = true; host.innerHTML = ''; return; }
  const key = options.scope + ':' + options.id + ':' + (host.id || '');
  const state = states.get(key) || { by: 'name', query: '', people: null, note: '', selected: null, links: {}, phones: {}, guest: '' };
  states.set(key, state);
  host.hidden = false;
  host.classList.add('member-invite');

  async function call(name, input) {
    const { data, error } = await options.api.rpc(name, { input: { scope: options.scope, id: options.id, ...input } });
    if (missing(error)) { unavailable = true; host.hidden = true; host.innerHTML = ''; throw Object.assign(new Error('unavailable'), { quiet: true }); }
    if (error) throw error;
    return data;
  }
  const status = (text, tone = '') => { const line = host.querySelector('[data-mi-status]'); if (line) { line.textContent = text; line.dataset.tone = tone; } state.note = text; state.tone = tone; };
  const active = () => { if (state.people || state.selected) host.dataset.active = ''; else delete host.dataset.active; };

  // v0.6.58: a member found by search and picked here gets their registered number in the SMS app's recipient field.
  const hasPhone = person => !!(person && (person.sms || person.phone_masked));
  function personLabel(person) { return person.name || person.nickname || '회원'; }
  function selectedPerson() {
    if (state.selected === 'guest') return { id: 'guest', name: state.guest.trim(), guest: true, sms: true };
    return (state.people || []).find(p => p.id === state.selected) || null;
  }

  function render() {
    const placeholder = state.by === 'phone' ? '010-1234-5678' : '회원가입 때 입력한 실명 또는 닉네임';
    const people = state.people || [];
    const names = people.map(p => p.name);
    const duplicate = names.some((n, i) => n && names.indexOf(n) !== i);
    const phoneDigits = localPhone(state.query);
    let list = '';
    if (state.people) {
      list = people.length ? (duplicate ? '<p class="mi-hint">같은 이름의 회원이 여러 명이에요. 닉네임과 전화번호 끝자리로 확인해 주세요.</p>' : '') +
        '<ul class="mi-results">' + people.map(p => '<li><label class="mi-person' + (state.selected === p.id ? ' is-selected' : '') + '">' +
          '<input type="radio" name="mi-person" value="' + esc(p.id) + '"' + (state.selected === p.id ? ' checked' : '') + '>' +
          '<span class="mi-person-text"><strong>' + esc(personLabel(p)) + '</strong>' +
          (p.nickname && p.nickname !== p.name ? '<small>닉네임: ' + esc(p.nickname) + '</small>' : '') +
          (p.phone_masked ? '<small>' + esc(p.phone_masked) + '</small>' : '') +
          (hasPhone(p) ? '' : '<small class="mi-badge">등록된 휴대폰 번호가 없어요 · 받는 사람은 문자 앱에서 직접 선택</small>') +
          '</span></label></li>').join('') + '</ul>'
        : '<p class="mi-empty">' + (state.by === 'phone'
          ? '이 번호로 초대를 허용한 회원이 없어요. 아직 회원이 아니라면 아래에서 이 번호로 초대 문자를 보낼 수 있어요.'
          : '이 이름이나 닉네임으로 초대를 허용한 회원이 없어요. 철자를 확인하거나 전화번호로 찾아보세요.') + '</p>' +
          (state.by === 'phone' && phoneDigits ? '<label class="mi-guest"><span>받는 분 이름</span><input name="mi-guest" maxlength="40" value="' + esc(state.guest) + '" placeholder="예: 김여행"></label>' +
            '<button type="button" class="btn line" data-mi-guest>이 번호로 초대 문자 준비</button>' : '');
    }
    const person = selectedPerson();
    let compose = '';
    if (person && (!person.guest || person.name)) {
      const link = state.links[person.id];
      const preview = inviteMessage(personLabel(person), options.title, options.scope, link || '(초대 링크는 다음 단계에서 만들어져요)');
      const phone = state.phones[person.id] || '';
      compose = '<div class="mi-compose"><h3>' + esc(personLabel(person)) + '님에게 보낼 초대 문자</h3>' +
        '<pre class="mi-preview" data-mi-preview>' + esc(preview) + '</pre>' +
        (link
          ? '<a class="btn mi-send" data-mi-send href="' + esc(smsHref(phone, inviteMessage(personLabel(person), options.title, options.scope, link))) + '">' +
            (phone ? esc(personLabel(person)) + '님에게 문자 보내기' + (person.phone_masked ? '<small class="mi-send-to">받는 사람 ' + esc(person.phone_masked) + '</small>' : '') : '문자 앱 열기 · 받는 사람 직접 선택') + '</a>' +
            '<div class="mi-row"><button type="button" class="btn line" data-mi-copy>문구 복사</button><button type="button" class="btn line" data-mi-copy-link>링크 복사</button>' +
            (typeof navigator.share === 'function' ? '<button type="button" class="btn line" data-mi-share>공유하기</button>' : '') + '</div>' +
            '<p class="mi-hint">' + (phone ? '문자 앱에 받는 사람과 내용이 들어가 있어요. 확인한 뒤 전송 버튼만 눌러 주세요.' : '문자 앱이 열리면 받는 사람과 내용을 확인한 뒤 직접 전송 버튼을 눌러 주세요.') + ' 링크는 48시간 동안 쓸 수 있어요.</p>'
          : '<button type="button" class="btn" data-mi-prepare>' + (hasPhone(person) ? esc(personLabel(person)) + '님에게 보낼 문자 준비' : '초대 링크 만들고 문자 준비') + '</button>') +
        (!person.guest && options.directInvite && !link ? '<button type="button" class="btn line" data-mi-direct>문자 없이 앱 안에서 초대 보내기</button>' : '') +
        '</div>';
    }
    host.innerHTML = '<div class="mi-head"><strong>회원 찾아 문자로 초대</strong><small>회원가입 때 입력한 실명·닉네임 또는 휴대폰 번호로 찾아요.</small></div>' +
      '<div class="mi-toggle" role="group" aria-label="검색 방법">' +
      [['name', '실명·닉네임'], ['phone', '전화번호']].map(([v, l]) => '<button type="button" data-mi-by="' + v + '" aria-pressed="' + (state.by === v) + '">' + l + '</button>').join('') + '</div>' +
      '<form class="mi-search" data-mi-search novalidate><input name="mi-query" ' + (state.by === 'phone' ? 'inputmode="tel" autocomplete="off" maxlength="16"' : 'maxlength="40" autocomplete="off"') +
      ' aria-label="' + (state.by === 'phone' ? '전화번호' : '실명 또는 닉네임') + '" placeholder="' + placeholder + '" value="' + esc(state.query) + '"><button type="submit" class="btn">검색</button></form>' +
      '<p class="mi-status" data-mi-status role="status" aria-live="polite" data-tone="' + esc(state.tone || '') + '">' + esc(state.note) + '</p>' + list + compose +
      (state.people ? '<button type="button" class="mi-clear" data-mi-clear>검색 지우기</button>' : '');
    active();
    bind();
  }

  function bind() {
    host.querySelectorAll('[data-mi-by]').forEach(button => button.onclick = () => {
      if (state.by === button.dataset.miBy) return;
      Object.assign(state, { by: button.dataset.miBy, query: '', people: null, selected: null, note: '', tone: '', guest: '' });
      render(); host.querySelector('[name="mi-query"]')?.focus();
    });
    const clear = host.querySelector('[data-mi-clear]');
    if (clear) clear.onclick = () => { Object.assign(state, { query: '', people: null, selected: null, note: '', tone: '', guest: '' }); render(); };
    const form = host.querySelector('[data-mi-search]');
    form.querySelector('input').oninput = event => { state.query = event.target.value; };
    form.onsubmit = event => { event.preventDefault(); void search(); };
    host.querySelectorAll('[name="mi-person"]').forEach(radio => radio.onchange = () => { state.selected = radio.value; status(''); render(); host.querySelector('.mi-compose')?.scrollIntoView?.({ block: 'nearest' }); });
    const guest = host.querySelector('[name="mi-guest"]');
    if (guest) guest.oninput = () => { state.guest = guest.value; };
    const guestButton = host.querySelector('[data-mi-guest]');
    if (guestButton) guestButton.onclick = () => {
      const name = state.guest.trim();
      if (name.length < 1) { status('받는 분 이름을 입력해 주세요.', 'error'); guest?.focus(); return; }
      state.selected = 'guest'; state.phones.guest = localPhone(state.query); delete state.links.guest; render();
    };
    const prepare = host.querySelector('[data-mi-prepare]');
    if (prepare) prepare.onclick = () => void prepareSms(prepare);
    const direct = host.querySelector('[data-mi-direct]');
    if (direct) direct.onclick = async () => {
      const person = selectedPerson(); if (!person) return;
      direct.disabled = true;
      try { await options.directInvite(person.id); status(personLabel(person) + '님에게 앱 안에서 초대를 보냈어요.', 'success'); direct.textContent = '초대 보냄'; }
      catch { direct.disabled = false; status('앱 안 초대를 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'error'); }
    };
    const person = selectedPerson();
    const link = person && state.links[person.id];
    if (!link) return;
    const message = inviteMessage(personLabel(person), options.title, options.scope, link);
    const send = host.querySelector('[data-mi-send]');
    send.onclick = () => {
      if (isIos()) { void copyText(message); status('문자 앱을 열었어요. 내용이 비어 있으면 붙여넣기 해 주세요(문구를 복사해 두었어요).', 'success'); }
      else status('문자 앱을 열었어요. 받는 사람과 내용을 확인하고 전송해 주세요.', 'success');
    };
    host.querySelector('[data-mi-copy]').onclick = async () => status(await copyText(message) ? '초대 문구를 복사했어요. 문자나 카카오톡에 붙여넣어 보내세요.' : '자동 복사가 되지 않았어요. 미리보기 글을 길게 눌러 복사해 주세요.', 'success');
    host.querySelector('[data-mi-copy-link]').onclick = async () => status(await copyText(link) ? '초대 링크를 복사했어요.' : '자동 복사가 되지 않았어요.', 'success');
    const share = host.querySelector('[data-mi-share]');
    if (share) share.onclick = async () => { try { await navigator.share({ title: '이청 Trip 초대', text: message }); status('공유 창을 열었어요.', 'success'); } catch (error) { if (error?.name !== 'AbortError') status('공유하지 못했어요. 문구 복사를 이용해 주세요.', 'error'); } };
  }

  async function search() {
    const raw = state.query.trim();
    let query = raw;
    if (state.by === 'phone') {
      query = localPhone(raw);
      if (!query) { status('휴대폰 번호 11자리를 입력해 주세요. 예: 010-1234-5678', 'error'); return; }
    } else if (raw.length < 2) { status('실명이나 닉네임을 2자 이상 정확히 입력해 주세요.', 'error'); return; }
    const button = host.querySelector('[data-mi-search] button');
    button.disabled = true; status('검색 중…');
    try {
      const data = await call('travel_invite_member_search', { by: state.by, query });
      if (data?.limited) { state.people = null; status('검색 횟수가 많아요. 1분 뒤 다시 시도해 주세요.', 'error'); render(); return; }
      state.people = Array.isArray(data?.people) ? data.people : [];
      state.selected = state.people.length === 1 ? state.people[0].id : null;
      state.note = state.people.length ? state.people.length + '명을 찾았어요. 초대할 회원을 선택하세요.' : '';
      state.tone = '';
      if (state.by === 'phone') for (const p of state.people) if (hasPhone(p)) state.phones[p.id] = query;
      render();
    } catch (error) {
      if (error?.quiet) return;
      button.disabled = false;
      status(error?.code === '42501' ? '이 여행이나 모임의 초대 권한을 확인하지 못했어요. 다시 로그인해 주세요.' : '검색하지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.', 'error');
    }
  }

  async function prepareSms(button) {
    const person = selectedPerson();
    if (!person) return;
    button.disabled = true; status('초대 링크를 만드는 중…');
    try {
      if (!person.guest && hasPhone(person) && !state.phones[person.id]) {
        let data = null;
        try { data = await call('travel_invite_member_prepare_sms', { target: person.id }); }
        catch (error) {
          // A server still on the v0.6.55 consent rule refuses here: keep going with a link and a blank recipient.
          if (error?.quiet || !/consent|searchable/.test(error?.message || '')) throw error;
          person.sms = false; person.phone_masked = '';
        }
        if (data?.limited) { button.disabled = false; status('문자 초대가 너무 많아요. 잠시 뒤 다시 시도해 주세요.', 'error'); return; }
        const phone = localPhone(data?.phone);
        if (phone) state.phones[person.id] = phone;
      }
      state.links[person.id] = await options.createLink(personLabel(person).slice(0, 40));
      status(state.phones[person.id] ? '초대 링크를 만들었어요. 아래 버튼을 누르면 문자 앱이 열려요.' : '초대 링크를 만들었어요. 문자 앱에서 받는 사람을 직접 선택해 주세요.', 'success');
      render();
      host.querySelector('[data-mi-send]')?.focus();
    } catch (error) {
      if (error?.quiet) return;
      button.disabled = false;
      status('초대 링크를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'error');
    }
  }

  render();
}

window.travelMemberInvite = {
  mount,
  message: inviteMessage,
  smsHref,
  isActive: host => !!host && host.hasAttribute('data-active'),
};
})();
