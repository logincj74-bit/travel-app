/* v0.6.55 회원 검색 → 선택 → 초대 링크 → 기본 문자 앱. 문자는 사용자가 문자 앱에서 직접 보낸다. (v0.6.58 한 번에 보내기) */
(() => {
'use strict';
const states = new Map();
let unavailable = false;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const digitsOf = value => String(value || '').replace(/[^0-9]/g, '');
const localPhone = value => { const d = digitsOf(value); return /^010[0-9]{8}$/.test(d) ? d : /^8210[0-9]{8}$/.test(d) ? '0' + d.slice(2) : ''; };
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const smsHref = (phone, body) => 'sms:' + (phone || '') + (isIos() ? '&' : '?') + 'body=' + encodeURIComponent(body);
// v0.6.59: 내가 아는 번호(내 연락처·직접 입력·붙여넣기)로 보내기. 휴대폰 연락처 목록은 Android Chrome만 열 수 있고(Contact Picker API),
// iPhone Safari·홈 화면 앱은 기본으로 지원하지 않아 '붙여넣기'로 대신한다. 연결한 번호는 이 기기에만 저장한다.
const canPickContact = () => !!(navigator.contacts && typeof navigator.contacts.select === 'function');
const canPaste = () => !!(navigator.clipboard && typeof navigator.clipboard.readText === 'function');
const pretty = digits => String(digits || '').replace(/^(\d{3})(\d{4})(\d{4})$/, '$1-$2-$3');
const phoneIn = text => { const m = String(text || '').match(/(?:\+?82[\s.-]*)?0?1[016789][\s.-]*\d{3,4}[\s.-]*\d{4}/); return m ? localPhone(m[0].replace(/^\+?82[\s.-]*(?=1)/, '82')) : localPhone(text); };
const KNOWN_KEY = 'travel-invite-known-phones-v1';
function knownFor(accountId) {
  const key = typeof accountId === 'string' && accountId ? KNOWN_KEY + ':' + accountId : null;
  return {
    all() { try { const v = JSON.parse(key ? localStorage.getItem(key) || '{}' : '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } },
    get(id) { return localPhone(this.all()[id]); },
    set(id, phone) { if (!key) return; try { const all = this.all(); delete all[id]; all[id] = phone; const keys = Object.keys(all); for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete all[k]; localStorage.setItem(key, JSON.stringify(all)); } catch {} },
    del(id) { if (!key) return; try { const all = this.all(); delete all[id]; localStorage.setItem(key, JSON.stringify(all)); } catch {} },
  };
}
async function pickContact() {
  const list = await navigator.contacts.select(['name', 'tel'], { multiple: false });
  const c = list && list[0];
  if (!c) return null;
  const phones = (c.tel || []).map(phoneIn).filter(Boolean);
  return { name: String((c.name || [])[0] || '').trim().slice(0, 40), phone: phones[0] || '', rawCount: (c.tel || []).length };
}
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

/* options: { api, scope:'trip'|'group', id, title, createLink(label)→url, directInvite?(personId) }
   v0.6.58: 검색 → 회원 선택 → (선택하는 순간 번호와 초대 링크를 미리 준비) → '초대 문자 보내기' 한 번.
   버튼은 진짜 <a href="sms:번호&body=…"> 링크라서 iPhone 홈 화면 앱에서도 누르는 즉시 문자 앱이 열린다.
   번호는 회원이 회원가입·계정 설정에서 미리 동의(검색 허용 + 문자 초대 번호 사용)했을 때만 서버가 준다. */
function mount(host, options) {
  if (!host) return;
  if (unavailable) { host.hidden = true; host.innerHTML = ''; return; }
  const known = knownFor(options.accountId);
  const key = (options.accountId || '') + ':' + options.scope + ':' + options.id + ':' + (host.id || '');
  const state = states.get(key) || { by: 'name', query: '', people: null, note: '', selected: null, links: {}, phones: {}, guest: '', busy: {}, failed: {}, waiting: null, src: {}, match: {} };
  states.set(key, state);
  host.hidden = false;
  host.classList.add('member-invite');
  // 여행·모임 화면이 새로 그려져 패널이 다시 붙어도, 준비가 끝나면 지금 보이는 패널을 다시 그린다.
  state.rerender = () => { if (host.isConnected) render(); };

  async function call(name, input) {
    const { data, error } = await options.api.rpc(name, { input: { scope: options.scope, id: options.id, ...input } });
    if (missing(error)) { unavailable = true; host.hidden = true; host.innerHTML = ''; throw Object.assign(new Error('unavailable'), { quiet: true }); }
    if (error) throw error;
    return data;
  }
  const status = (text, tone = '') => { const line = host.querySelector('[data-mi-status]'); if (line) { line.textContent = text; line.dataset.tone = tone; } state.note = text; state.tone = tone; };
  const active = () => { if (state.people || state.selected) host.dataset.active = ''; else delete host.dataset.active; };

  function personLabel(person) { return person.name || person.nickname || '회원'; }
  function selectedPerson() {
    if (state.selected === 'guest') return { id: 'guest', name: state.guest.trim(), guest: true, sms: true };
    return (state.people || []).find(p => p.id === state.selected) || null;
  }
  // 문자 앱 받는 사람에 번호를 넣을 수 있는 대상: 미리 동의한 회원, 전화번호로 찾은 회원, 전화번호를 입력한 비회원.
  const canText = person => !!person && (!!state.phones[person.id] || (!person.guest && !!person.sms));
  // 받는 사람 번호 표시: 서버가 준 번호는 가린 번호만, 내가 입력·선택한 번호는 그대로 보여 준다.
  const toText = person => state.src[person.id] === 'server' || (!state.src[person.id] && person.phone_masked) ? (person.phone_masked || '') : pretty(state.phones[person.id]);
  const readyHref = person => {
    const link = state.links[person.id], phone = state.phones[person.id];
    return link && phone ? smsHref(phone, inviteMessage(personLabel(person), options.title, options.scope, link)) : '';
  };

  // 번호 입력 도구: 연락처에서 선택(Android) · 붙여넣기 · 직접 입력. where = 'link'(선택한 회원에 번호 연결)
  function phoneTools(where) {
    return '<div class="mi-phone-row"><input name="mi-link-phone" inputmode="tel" autocomplete="tel" maxlength="16" placeholder="010-1234-5678" aria-label="받는 분 휴대폰 번호" value="' + esc(state.linkDraft || '') + '">' +
      '<button type="button" class="btn" data-mi-use-phone>번호 연결</button></div>' + contactButtons(where);
  }
  function contactButtons(where) {
    const pick = canPickContact(), paste = canPaste();
    return (pick || paste ? '<div class="mi-row mi-contact-row">' +
      (pick ? '<button type="button" class="btn line" data-mi-pick="' + where + '">연락처에서 선택</button>' : '') +
      (paste ? '<button type="button" class="btn line" data-mi-paste="' + where + '">번호 붙여넣기</button>' : '') + '</div>' : '') +
      (!pick && isIos() ? '<p class="mi-hint">iPhone 웹앱은 연락처 목록을 직접 열 수 없어요. 연락처 앱에서 번호를 길게 눌러 복사한 뒤 <b>번호 붙여넣기</b>를 누르세요.</p>' : '');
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
          (p.sms ? '' : '<small class="mi-badge">' + (p.phone_masked ? '번호 자동 입력 동의 전 · 내가 아는 번호를 연결해 보낼 수 있어요' : '등록된 휴대폰 번호가 없어요 · 내가 아는 번호를 연결해 보낼 수 있어요') + '</small>') +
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
      const preview = inviteMessage(personLabel(person), options.title, options.scope, link || '(초대 링크가 이 자리에 들어가요)');
      const shareRow = link ? '<div class="mi-row"><button type="button" class="btn line" data-mi-copy>문구 복사</button><button type="button" class="btn line" data-mi-copy-link>링크 복사</button>' +
        (typeof navigator.share === 'function' ? '<button type="button" class="btn line" data-mi-share>공유하기</button>' : '') + '</div>' : '';
      const shown = toText(person);
      const to = '<small class="mi-send-to">받는 사람 ' + esc(personLabel(person)) + (shown ? ' · ' + esc(shown) : '') + '</small>';
      const mine = state.src[person.id] === 'mine' && !person.guest;
      const mineNote = mine ? '<p class="mi-hint mi-mine">' + (state.match[person.id] === true ? '내가 연결한 번호가 회원 정보와 일치해요.' : state.match[person.id] === false ? '이 번호를 회원 정보로 확인하지 못했어요. 받는 분 번호가 맞는지 확인하고 보내 주세요.' : '내가 연결한 번호로 보내요.') +
        ' <button type="button" class="mi-textbtn" data-mi-unlink>번호 바꾸기</button></p>' : '';
      let action = '';
      if (canText(person)) {
        const href = readyHref(person);
        if (href) action = '<a class="btn mi-send" data-mi-send href="' + esc(href) + '">초대 문자 보내기' + to + '</a>' + mineNote + shareRow +
          '<p class="mi-hint">문자 앱에 받는 사람과 초대 문구가 들어가 있어요. 전송 버튼만 누르면 돼요. 링크는 48시간 동안 쓸 수 있어요.</p>';
        else if (state.failed[person.id]) action = '<button type="button" class="btn" data-mi-prepare>다시 준비하기</button>';
        else action = '<button type="button" class="btn mi-send" data-mi-wait aria-busy="true">' + (state.waiting === person.id ? '준비되면 문자 앱을 열어요…' : '초대 문자 준비 중…') + to + '</button>';
      } else {
        action = '<div class="mi-linkbox"><p class="mi-note">' + (person.phone_masked
          ? '이 회원의 등록 번호는 본인 동의가 없어 넣어 드릴 수 없어요. 내 휴대폰 연락처에 있거나 알고 있는 번호를 연결하면 바로 보낼 수 있어요.'
          : '이 회원은 등록된 휴대폰 번호가 없어요. 알고 있는 번호를 연결하면 바로 보낼 수 있어요.') + '</p>' + phoneTools('link') + '</div>' +
          (!person.guest && options.directInvite ? '<button type="button" class="btn" data-mi-direct>앱 안에서 초대 보내기</button>' : '') +
          (link ? shareRow + '<p class="mi-hint">복사한 링크를 카카오톡 등으로 보내 주세요. 링크는 48시간 동안 쓸 수 있어요.</p>' : '<button type="button" class="btn line" data-mi-link>초대 링크 만들기</button>');
      }
      compose = '<div class="mi-compose"><h3>' + esc(personLabel(person)) + '님에게 보낼 초대 문자</h3>' +
        '<pre class="mi-preview" data-mi-preview>' + esc(preview) + '</pre>' + action +
        (canText(person) && !person.guest && options.directInvite ? '<button type="button" class="btn line" data-mi-direct>문자 없이 앱 안에서 초대 보내기</button>' : '') +
        '</div>';
    }
    host.innerHTML = '<div class="mi-head"><strong>회원 찾아 문자로 초대</strong><small>회원가입 때 입력한 실명·닉네임 또는 휴대폰 번호로 찾아요.</small></div>' +
      '<div class="mi-toggle" role="group" aria-label="검색 방법">' +
      [['name', '실명·닉네임'], ['phone', '전화번호']].map(([v, l]) => '<button type="button" data-mi-by="' + v + '" aria-pressed="' + (state.by === v) + '">' + l + '</button>').join('') + '</div>' +
      '<form class="mi-search" data-mi-search novalidate><input name="mi-query" ' + (state.by === 'phone' ? 'inputmode="tel" autocomplete="off" maxlength="16"' : 'maxlength="40" autocomplete="off"') +
      ' aria-label="' + (state.by === 'phone' ? '전화번호' : '실명 또는 닉네임') + '" placeholder="' + placeholder + '" value="' + esc(state.query) + '"><button type="submit" class="btn">검색</button></form>' +
      (!state.people ? contactButtons('search') : '') +
      '<p class="mi-status" data-mi-status role="status" aria-live="polite" data-tone="' + esc(state.tone || '') + '">' + esc(state.note) + '</p>' + list + compose +
      (state.people ? '<button type="button" class="mi-clear" data-mi-clear>검색 지우기</button>' : '');
    active();
    bind();
  }

  function select(id) {
    state.selected = id; state.waiting = null; state.linkDraft = '';
    const chosen = (state.people || []).find(p => p.id === id);
    if (chosen && !chosen.sms && !state.phones[id]) { const saved = known.get(id); if (saved) { state.phones[id] = saved; state.src[id] = 'mine'; } }
    status('');
    render();
    host.querySelector('.mi-compose')?.scrollIntoView?.({ block: 'nearest' });
    const person = selectedPerson();
    if (canText(person)) void prepare(person);
  }

  function bind() {
    host.querySelectorAll('[data-mi-by]').forEach(button => button.onclick = () => {
      if (state.by === button.dataset.miBy) return;
      Object.assign(state, { by: button.dataset.miBy, query: '', people: null, selected: null, note: '', tone: '', guest: '', waiting: null });
      render(); host.querySelector('[name="mi-query"]')?.focus();
    });
    const clear = host.querySelector('[data-mi-clear]');
    if (clear) clear.onclick = () => { Object.assign(state, { query: '', people: null, selected: null, note: '', tone: '', guest: '', waiting: null }); render(); };
    const form = host.querySelector('[data-mi-search]');
    form.querySelector('input').oninput = event => { state.query = event.target.value; };
    form.onsubmit = event => { event.preventDefault(); void search(); };
    host.querySelectorAll('[name="mi-person"]').forEach(radio => radio.onchange = () => select(radio.value));
    const guest = host.querySelector('[name="mi-guest"]');
    if (guest) guest.oninput = () => { state.guest = guest.value; };
    const guestButton = host.querySelector('[data-mi-guest]');
    if (guestButton) guestButton.onclick = () => {
      const name = state.guest.trim();
      if (name.length < 1) { status('받는 분 이름을 입력해 주세요.', 'error'); guest?.focus(); return; }
      state.phones.guest = localPhone(state.query); delete state.links.guest; delete state.failed.guest;
      select('guest');
    };
    const person = selectedPerson();
    const draft = host.querySelector('[name="mi-link-phone"]');
    if (draft) draft.oninput = () => { state.linkDraft = draft.value; };
    const use = host.querySelector('[data-mi-use-phone]');
    if (use) use.onclick = () => { const phone = phoneIn(draft?.value); if (!phone) { status('휴대폰 번호 11자리를 입력해 주세요. 예: 010-1234-5678', 'error'); draft?.focus(); return; } void linkPhone(person, phone); };
    host.querySelectorAll('[data-mi-pick]').forEach(button => button.onclick = async () => {
      let picked;
      try { picked = await pickContact(); } catch { status('연락처를 열지 못했어요. 번호를 붙여넣거나 직접 입력해 주세요.', 'error'); return; }
      if (!picked) return;
      if (!picked.phone) { status('고른 연락처에 휴대폰 번호(010)가 없어요.', 'error'); return; }
      if (button.dataset.miPick === 'link') void linkPhone(person, picked.phone);
      else void searchPhone(picked.phone, picked.name);
    });
    host.querySelectorAll('[data-mi-paste]').forEach(button => button.onclick = async () => {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { status('붙여넣기를 허용하지 않았어요. 입력칸을 길게 눌러 붙여넣어 주세요.', 'error'); return; }
      const phone = phoneIn(text);
      if (!phone) { status('복사한 내용에서 휴대폰 번호를 찾지 못했어요. 연락처 앱에서 번호를 길게 눌러 복사해 주세요.', 'error'); return; }
      if (button.dataset.miPaste === 'link') void linkPhone(person, phone);
      else void searchPhone(phone, '');
    });
    const unlink = host.querySelector('[data-mi-unlink]');
    if (unlink) unlink.onclick = () => { known.del(person.id); delete state.phones[person.id]; delete state.src[person.id]; delete state.match[person.id]; state.linkDraft = ''; status(''); render(); host.querySelector('[name="mi-link-phone"]')?.focus(); };
    const retry = host.querySelector('[data-mi-prepare]');
    if (retry) retry.onclick = () => { delete state.failed[person.id]; render(); void prepare(person); };
    const wait = host.querySelector('[data-mi-wait]');
    if (wait) wait.onclick = () => { state.waiting = person.id; render(); };
    const makeLink = host.querySelector('[data-mi-link]');
    if (makeLink) makeLink.onclick = async () => {
      makeLink.disabled = true; status('초대 링크를 만드는 중…');
      try { state.links[person.id] = await options.createLink(personLabel(person).slice(0, 40)); status('초대 링크를 만들었어요.', 'success'); render(); }
      catch { makeLink.disabled = false; status('초대 링크를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'error'); }
    };
    host.querySelectorAll('[data-mi-direct]').forEach(direct => direct.onclick = async () => {
      direct.disabled = true;
      try { await options.directInvite(person.id); status(personLabel(person) + '님에게 앱 안에서 초대를 보냈어요.', 'success'); direct.textContent = '초대 보냄'; }
      catch { direct.disabled = false; status('앱 안 초대를 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'error'); }
    });
    const link = person && state.links[person.id];
    if (!link) return;
    const message = inviteMessage(personLabel(person), options.title, options.scope, link);
    const send = host.querySelector('[data-mi-send]');
    // 기본 동작(문자 앱 열기)은 막지 않는다. iPhone에서 본문이 비는 드문 경우를 위해 문구만 복사해 둔다.
    if (send) send.onclick = () => {
      if (isIos()) void copyText(message);
      status('문자 앱을 열었어요. 받는 사람과 내용을 확인하고 전송 버튼을 눌러 주세요.', 'success');
    };
    const copy = host.querySelector('[data-mi-copy]');
    if (copy) copy.onclick = async () => status(await copyText(message) ? '초대 문구를 복사했어요. 문자나 카카오톡에 붙여넣어 보내세요.' : '자동 복사가 되지 않았어요. 미리보기 글을 길게 눌러 복사해 주세요.', 'success');
    const copyLink = host.querySelector('[data-mi-copy-link]');
    if (copyLink) copyLink.onclick = async () => status(await copyText(link) ? '초대 링크를 복사했어요.' : '자동 복사가 되지 않았어요.', 'success');
    const share = host.querySelector('[data-mi-share]');
    if (share) share.onclick = async () => { try { await navigator.share({ title: '이청 Trip 초대', text: message }); status('공유 창을 열었어요.', 'success'); } catch (error) { if (error?.name !== 'AbortError') status('공유하지 못했어요. 문구 복사를 이용해 주세요.', 'error'); } };
  }

  // 연락처·붙여넣기로 얻은 번호로 회원을 찾는다. 회원이면 그 회원을, 아니면 연락처 이름으로 비회원 초대를 바로 준비한다.
  async function searchPhone(phone, name) {
    Object.assign(state, { by: 'phone', query: pretty(phone), people: null, selected: null, waiting: null, guest: name || '', guestFromContact: !!name });
    render();
    await search();
    if (state.people && !state.people.length && !name) host.querySelector('[name="mi-guest"]')?.focus();
  }

  // 선택한 회원에 내가 아는 번호를 연결한다. 회원 정보와 맞는지는 전화번호 검색과 같은 규칙으로만 확인한다(번호를 받아 오지 않음).
  async function linkPhone(person, phone) {
    if (!person || person.guest) return;
    const id = person.id;
    state.phones[id] = phone; state.src[id] = 'mine'; delete state.match[id]; state.linkDraft = '';
    known.set(id, phone);
    status('');
    render();
    void prepare(person);
    try {
      const data = await call('travel_invite_member_search', { by: 'phone', query: phone });
      if (!data?.limited && Array.isArray(data?.people) && state.phones[id] === phone) { state.match[id] = data.people.some(p => p.id === id); state.rerender(); }
    } catch {}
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
      // Never reuse a server-provided number from an earlier search; the server must check current consent.
      for (const k of Object.keys(state.src)) if (state.src[k] === 'server') { delete state.phones[k]; delete state.src[k]; }
      state.people = Array.isArray(data?.people) ? data.people : [];
      state.selected = null; state.waiting = null;
      state.note = state.people.length > 1 ? state.people.length + '명을 찾았어요. 초대할 회원을 선택하세요.' : '';
      state.tone = '';
      // 전화번호로 찾으면 검색에 쓴 번호(내가 아는 번호)를 그대로 받는 사람에 넣는다. 서버 번호는 받지 않는다.
      if (state.by === 'phone') for (const p of state.people) { state.phones[p.id] = query; state.src[p.id] = 'search'; }
      state.guestFromContact = state.guestFromContact && !state.people.length;
      if (state.guestFromContact && state.guest.trim()) { state.phones.guest = query; delete state.links.guest; select('guest'); state.guestFromContact = false; return; }
      if (state.people.length === 1) select(state.people[0].id); else render();
    } catch (error) {
      if (error?.quiet) return;
      button.disabled = false;
      status(error?.code === '42501' ? '이 여행이나 모임의 초대 권한을 확인하지 못했어요. 다시 로그인해 주세요.' : '검색하지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.', 'error');
    }
  }

  // 선택하는 순간 번호(서버)와 초대 링크를 준비한다. 같은 사람은 한 번만 준비한다.
  async function prepare(person) {
    const id = person.id;
    if (state.busy[id] || readyHref(person)) return;
    state.busy[id] = true; delete state.failed[id];
    try {
      if (!person.guest && !state.phones[id]) {
        let data;
        try { data = await call('travel_invite_member_prepare_sms', { target: id }); }
        catch (error) {
          if (!error?.quiet && /consent/.test(error?.message || '')) { person.sms = false; return; }
          throw error;
        }
        if (data?.limited) { state.failed[id] = true; if (state.selected === id) status('문자 초대가 너무 많아요. 잠시 뒤 다시 시도해 주세요.', 'error'); return; }
        const phone = localPhone(data?.phone);
        if (!phone) { person.sms = false; return; }
        state.phones[id] = phone; state.src[id] = 'server';
      }
      if (!state.links[id]) state.links[id] = await options.createLink(personLabel(person).slice(0, 40));
      if (state.selected === id && state.waiting === id) {
        state.waiting = null;
        const href = readyHref(person);
        state.rerender();
        if (href) location.href = href;
        return;
      }
    } catch (error) {
      if (error?.quiet) return;
      state.failed[id] = true;
      if (state.selected === id) status('초대 문자를 준비하지 못했어요. 연결 상태를 확인하고 다시 준비해 주세요.', 'error');
    } finally {
      delete state.busy[id];
      if (state.selected === id) state.rerender();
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
