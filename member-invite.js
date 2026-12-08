/* v0.6.55 회원 검색 → 선택 → 초대 링크 → 기본 문자 앱. 문자는 사용자가 문자 앱에서 직접 보낸다. (v0.6.58 한 번에 보내기, v0.6.60 이름 검색 → 바로 초대) */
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

// v0.6.60: 앱 초대를 보낸 대상 표시. 서버가 보낸 목록을 주면(함께 여행) 그것을, 아니면(길동무) 이 기기·계정에 남긴 기록을 쓴다.
const SENT_KEY = 'travel-invite-app-sent-v1';
function sentFor(accountId, scope, id) {
  const key = typeof accountId === 'string' && accountId ? SENT_KEY + ':' + accountId : null;
  const ref = scope + ':' + id;
  const read = () => { try { const v = JSON.parse(key ? localStorage.getItem(key) || '{}' : '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
  return {
    has(target) { const at = read()[ref + ':' + target]; return typeof at === 'number' && Date.now() - at < 30 * 86400000; },
    del(target) { if (!key) return; try { const all=read(); delete all[ref + ':' + target]; localStorage.setItem(key,JSON.stringify(all)); } catch {} },
    add(target) { if (!key) return; try { const all = read(); all[ref + ':' + target] = Date.now(); const keys = Object.keys(all); for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete all[k]; localStorage.setItem(key, JSON.stringify(all)); } catch {} },
  };
}

/* options: { api, accountId, scope:'trip'|'group', id, title, createLink(label)→url,
              directInvite?(personId)→{status?}, sentTargets?()→[personId], cancelInvite?(personId)→{ok} }
   v0.6.60 기본 절차: 이름 검색 → (1명이면 자동 선택) → 초대 버튼 한 번.
   - 문자 번호 제공에 동의한 회원, 또는 이 계정에서 번호를 연결해 둔 회원: '초대 문자 보내기'(진짜 sms: 링크, 받는 사람·문구·링크 자동 입력)
   - 그 밖의 회원도 '초대 문자 보내기': 번호는 비워 두고 문구·링크만 넣어 문자 앱에서 받는 사람을 선택한다.
   - 모든 검색된 회원: '앱으로 초대하기'(상대 앱의 받은 초대·배지로 알림, 수락하면 참여)
   초대 문구·링크 복사·번호 연결·전화번호/연락처 검색은 '더보기'로 접어 둔다. */
function mount(host, options) {
  if (!host) return;
  if (unavailable) { host.hidden = true; host.innerHTML = ''; return; }
  const known = knownFor(options.accountId);
  const sentLocal = sentFor(options.accountId, options.scope, options.id);
  const key = (options.accountId || '') + ':' + options.scope + ':' + options.id + ':' + (host.id || '');
  const state = states.get(key) || { by: 'name', query: '', people: null, note: '', selected: null, links: {}, phones: {}, guest: '', busy: {}, failed: {}, waiting: null, src: {}, match: {},
    sent: {}, sending: {}, serverSent: null, directOff: false, more: false, other: false };
  states.set(key, state);
  host.hidden = false;
  host.classList.add('member-invite');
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
  const canText = person => !!person && (!!state.phones[person.id] || (!person.guest && !!person.sms));
  const canApp = person => !!person && !person.guest && typeof options.directInvite === 'function' && !state.directOff;
  const isSent = person => !!person && !person.guest && (state.serverSent ? state.serverSent.has(person.id) : !!state.sent[person.id] || sentLocal.has(person.id));
  const toText = person => state.src[person.id] === 'server' || (!state.src[person.id] && person.phone_masked) ? (person.phone_masked || '') : pretty(state.phones[person.id]);
  const readyHref = person => {
    const link = state.links[person.id], phone = state.phones[person.id];
    return link && (phone || (!person.guest && !person.sms)) ? smsHref(phone || '', inviteMessage(personLabel(person), options.title, options.scope, link)) : '';
  };

  function contactButtons(where) {
    const pick = canPickContact(), paste = canPaste();
    return (pick || paste ? '<div class="mi-row mi-contact-row">' +
      (pick ? '<button type="button" class="btn line" data-mi-pick="' + where + '">연락처에서 선택</button>' : '') +
      (paste ? '<button type="button" class="btn line" data-mi-paste="' + where + '">번호 붙여넣기</button>' : '') + '</div>' : '') +
      (!pick && isIos() ? '<p class="mi-hint">iPhone 웹앱은 연락처 목록을 열 수 없어요. 연락처 앱에서 번호를 길게 눌러 복사한 뒤 붙여넣기를 누르세요.</p>' : '');
  }

  function personRow(p, duplicate) {
    const sent = isSent(p);
    return '<li><label class="mi-person' + (state.selected === p.id ? ' is-selected' : '') + '">' +
      '<input type="radio" name="mi-person" value="' + esc(p.id) + '"' + (state.selected === p.id ? ' checked' : '') + '>' +
      '<span class="mi-person-text"><strong>' + esc(personLabel(p)) + (p.nickname && p.nickname !== p.name ? ' <span class="mi-nick">' + esc(p.nickname) + '</span>' : '') + '</strong>' +
      (duplicate && p.phone_masked ? '<small>' + esc(p.phone_masked) + '</small>' : '') + '</span>' +
      (sent ? '<span class="mi-done">앱 초대 보냄</span>' : '') + '</label></li>';
  }

  function render() {
    const people = state.people || [];
    const names = people.map(p => p.name);
    const duplicate = names.some((n, i) => n && names.indexOf(n) !== i);
    const phoneDigits = localPhone(state.query);
    let list = '';
    if (state.people) {
      list = people.length
        ? '<ul class="mi-results">' + people.map(p => personRow(p, duplicate)).join('') + '</ul>'
        : '<p class="mi-empty">' + (state.by === 'phone' ? '이 번호로 찾은 회원이 없어요.' : '찾은 회원이 없어요. 이름이나 닉네임을 정확히 입력해 주세요.') + '</p>' +
          (state.by === 'phone' && phoneDigits ? '<div class="mi-guest-box"><label class="mi-guest"><span>회원이 아니면 받는 분 이름을 적고 문자로 초대하세요</span><input name="mi-guest" maxlength="40" value="' + esc(state.guest) + '" placeholder="예: 김여행"></label>' +
            '<button type="button" class="btn line" data-mi-guest>이 번호로 초대 문자 준비</button></div>' : '');
    }
    const person = selectedPerson();
    let compose = '';
    if (person && (!person.guest || person.name)) {
      const link = state.links[person.id];
      const shown = toText(person);
      const textable = canText(person), app = canApp(person), sent = isSent(person);
      let buttons = '';
      if (textable || !person.guest) {
        const href = readyHref(person);
        const sub = '<small class="mi-send-to">' + (textable ? '문자 앱 · 받는 사람 ' + esc(shown || personLabel(person)) : '문자 앱 · 받는 사람 직접 선택') + '</small>';
        if (href) buttons += '<a class="btn mi-send" data-mi-send href="' + esc(href) + '">초대 문자 보내기' + sub + '</a>';
        else if (state.failed[person.id]) buttons += '<button type="button" class="btn" data-mi-prepare>초대 문자 다시 준비</button>';
        else buttons += '<button type="button" class="btn mi-send" data-mi-wait aria-busy="true">' + (state.waiting === person.id ? '준비되면 문자 앱을 열어요…' : '초대 문자 준비 중…') + sub + '</button>';
      }
      if (app) {
        buttons += sent
          ? '<p class="mi-sent" role="status"><b>✓ 앱 초대 보냄</b><span>' + esc(personLabel(person)) + '님 앱의 받은 초대에 표시돼요. 수락하면 바로 참여해요.</span></p>' + (typeof options.cancelInvite === 'function' ? '<button type="button" class="btn line" data-mi-cancel' + (state.sending[person.id] ? ' disabled aria-busy="true"' : '') + '>앱 초대 취소하기</button>' : '')
          : '<button type="button" class="btn ' + ((textable || !person.guest) ? 'line ' : '') + 'mi-app" data-mi-app' + (state.sending[person.id] ? ' disabled aria-busy="true"' : '') + '>' +
            (state.sending[person.id] ? '앱 초대 보내는 중…' : '앱으로 초대하기') + '<small class="mi-send-to">문자 없이 상대 앱에 초대 알림</small></button>';
      }
      if (person.guest && !textable && !app) buttons += link ? '' : '<button type="button" class="btn" data-mi-link>초대 링크 만들기</button>';
      const mine = state.src[person.id] === 'mine' && !person.guest;
      const linkTools = !person.guest && (mine
        ? '<p class="mi-hint">이 계정에서 연결한 번호 ' + esc(pretty(state.phones[person.id])) + (state.match[person.id] === true ? ' · 회원 정보와 일치' : state.match[person.id] === false ? ' · 회원 정보로 확인되지 않은 번호' : '') +
          ' <button type="button" class="mi-textbtn" data-mi-unlink>번호 바꾸기</button></p>'
        : !textable ? '<p class="mi-hint">내 연락처에 이 분 번호가 있으면 연결해 문자로도 보낼 수 있어요.</p>' +
          '<div class="mi-phone-row"><input name="mi-link-phone" inputmode="tel" autocomplete="tel" maxlength="16" placeholder="010-1234-5678" aria-label="받는 분 휴대폰 번호" value="' + esc(state.linkDraft || '') + '">' +
          '<button type="button" class="btn line" data-mi-use-phone>번호 연결</button></div>' + contactButtons('link') : '');
      const shareRow = link ? '<div class="mi-row"><button type="button" class="btn line" data-mi-copy>문구 복사</button><button type="button" class="btn line" data-mi-copy-link>링크 복사</button>' +
        (typeof navigator.share === 'function' ? '<button type="button" class="btn line" data-mi-share>공유하기</button>' : '') + '</div>' : '<button type="button" class="btn line" data-mi-link>초대 링크 만들기</button>';
      compose = '<div class="mi-compose"><div class="mi-actions">' + buttons + '</div>' +
        '<details class="mi-more" data-mi-more' + (state.more ? ' open' : '') + '><summary>더보기 · 초대 문구, 링크' + (!person.guest ? ', 번호 연결' : '') + '</summary><div class="mi-more-body">' +
        '<pre class="mi-preview" data-mi-preview>' + esc(inviteMessage(personLabel(person), options.title, options.scope, link || '(초대 링크가 이 자리에 들어가요)')) + '</pre>' +
        shareRow + (link ? '<p class="mi-hint">링크는 48시간 동안 쓸 수 있어요. 링크로 들어온 분은 승인 후 참여해요.</p>' : '') + (linkTools || '') + '</div></details></div>';
    }
    host.innerHTML = '<div class="mi-head"><strong>회원 찾아 초대</strong></div>' +
      '<form class="mi-search" data-mi-search novalidate><input name="mi-query" maxlength="40" autocomplete="off" enterkeyhint="search" aria-label="회원 이름 또는 닉네임" placeholder="회원 이름 또는 닉네임" value="' + esc(state.by === 'name' ? state.query : '') + '"><button type="submit" class="btn">검색</button></form>' +
      '<p class="mi-status" data-mi-status role="status" aria-live="polite" data-tone="' + esc(state.tone || '') + '">' + esc(state.note) + '</p>' + list + compose +
      '<details class="mi-other" data-mi-other' + (state.other ? ' open' : '') + '><summary>전화번호·연락처로 찾기</summary><div class="mi-more-body">' +
      '<form class="mi-search" data-mi-phone-search novalidate><input name="mi-phone-query" inputmode="tel" autocomplete="off" maxlength="16" aria-label="전화번호" placeholder="010-1234-5678" value="' + esc(state.by === 'phone' ? state.query : '') + '"><button type="submit" class="btn line">번호로 찾기</button></form>' +
      contactButtons('search') + '<p class="mi-hint">내가 아는 번호로 찾으면 그 번호가 문자 받는 사람에 들어가요.</p></div></details>' +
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
    if (person && (canText(person) || !person.guest)) void prepare(person);
  }

  function bind() {
    const clear = host.querySelector('[data-mi-clear]');
    if (clear) clear.onclick = () => { Object.assign(state, { by: 'name', query: '', people: null, selected: null, note: '', tone: '', guest: '', waiting: null }); render(); host.querySelector('[name="mi-query"]')?.focus(); };
    const form = host.querySelector('[data-mi-search]');
    form.querySelector('input').oninput = event => { state.by = 'name'; state.query = event.target.value; };
    form.onsubmit = event => { event.preventDefault(); state.by = 'name'; state.query = form.querySelector('input').value; void search(); };
    const phoneForm = host.querySelector('[data-mi-phone-search]');
    phoneForm.onsubmit = event => { event.preventDefault(); const raw = phoneForm.querySelector('input').value; const phone = phoneIn(raw); if (!phone) { status('휴대폰 번호 11자리를 입력해 주세요. 예: 010-1234-5678', 'error'); return; } void searchPhone(phone, ''); };
    const more = host.querySelector('[data-mi-more]'); if (more) more.ontoggle = () => { state.more = more.open; };
    const other = host.querySelector('[data-mi-other]'); if (other) other.ontoggle = () => { state.other = other.open; };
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
    if (unlink) unlink.onclick = () => { known.del(person.id); delete state.phones[person.id]; delete state.src[person.id]; delete state.match[person.id]; state.linkDraft = ''; state.more = true; status(''); render(); host.querySelector('[name="mi-link-phone"]')?.focus(); };
    const retry = host.querySelector('[data-mi-prepare]');
    if (retry) retry.onclick = () => { delete state.failed[person.id]; render(); void prepare(person); };
    const wait = host.querySelector('[data-mi-wait]');
    if (wait) wait.onclick = () => { state.waiting = person.id; render(); };
    const app = host.querySelector('[data-mi-app]');
    if (app) app.onclick = () => void sendApp(person);
    const cancel = host.querySelector('[data-mi-cancel]');
    if (cancel) cancel.onclick = () => void cancelApp(person);
    host.querySelectorAll('[data-mi-link]').forEach(makeLink => makeLink.onclick = async () => {
      makeLink.disabled = true; status('초대 링크를 만드는 중…');
      try { state.links[person.id] = await options.createLink(personLabel(person).slice(0, 40)); state.more = true; status('초대 링크를 만들었어요.', 'success'); render(); }
      catch { makeLink.disabled = false; status('초대 링크를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'error'); }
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

  // 앱 내부 초대: 상대 앱의 '받은 초대'와 배지로 알린다. 문자는 보내지 않는다.
  async function sendApp(person) {
    const id = person.id;
    if (state.sending[id] || isSent(person)) return;
    state.sentRequest=(state.sentRequest||0)+1;state.sending[id] = true; state.rerender();
    try {
      const result = await options.directInvite(id);
      if (result?.status === 'limited') { status('앱 초대를 너무 많이 보냈어요. 잠시 뒤 다시 시도해 주세요.', 'error'); return; }
      state.sent[id] = true; sentLocal.add(id); state.serverSent?.add(id);
      status(result?.status === 'already' ? personLabel(person) + '님에게는 이미 앱 초대를 보냈어요.' : personLabel(person) + '님에게 앱 초대를 보냈어요.', 'success');
    } catch (error) {
      if (missing(error)) { state.directOff = true; status('앱 초대는 아직 준비 중이에요. 초대 문자나 링크를 이용해 주세요.', 'error'); }
      else status('앱 초대를 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'error');
    } finally { delete state.sending[id]; state.rerender(); }
  }

  async function cancelApp(person) {
    const id=person.id;
    if(state.sending[id]||!isSent(person)||!confirm(personLabel(person)+'님에게 보낸 앱 초대를 취소할까요?'))return;
    state.sentRequest=(state.sentRequest||0)+1;state.sending[id]=true; state.rerender();
    try {
      const result=await options.cancelInvite(id);
      if(result?.ok!==true)throw Error('cancel failed');
      delete state.sent[id]; sentLocal.del(id); state.serverSent?.delete(id);
      status(personLabel(person)+'님에게 보낸 앱 초대를 취소했어요.','success');
    } catch {status('앱 초대를 취소하지 못했어요. 다시 시도해 주세요.','error');}
    finally {delete state.sending[id];state.rerender();}
  }
  async function loadSent() {
    if (typeof options.sentTargets !== 'function' || Object.keys(state.sending).length) return;
    const request=(state.sentRequest||0)+1;state.sentRequest=request;
    try { const ids = await options.sentTargets(); if (state.sentRequest===request && !Object.keys(state.sending).length && Array.isArray(ids)) { state.serverSent = new Set(ids.map(String)); state.rerender(); } }
    catch (error) { if (missing(error)) state.directOff = true; state.rerender(); }
  }

  async function searchPhone(phone, name) {
    Object.assign(state, { by: 'phone', query: pretty(phone), people: null, selected: null, waiting: null, guest: name || '', guestFromContact: !!name });
    render();
    await search();
    if (state.people && !state.people.length && !name) host.querySelector('[name="mi-guest"]')?.focus();
  }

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
    } else if (raw.length < 2) { status('이름이나 닉네임을 2자 이상 정확히 입력해 주세요.', 'error'); return; }
    host.querySelectorAll('form.mi-search button').forEach(b => b.disabled = true); status('검색 중…');
    try {
      const data = await call('travel_invite_member_search', { by: state.by, query });
      if (data?.limited) { state.people = null; status('검색 횟수가 많아요. 1분 뒤 다시 시도해 주세요.', 'error'); render(); return; }
      // Never reuse a server-provided number from an earlier search; the server must check current consent.
      for (const k of Object.keys(state.src)) if (state.src[k] === 'server') { delete state.phones[k]; delete state.src[k]; }
      state.people = Array.isArray(data?.people) ? data.people : [];
      state.selected = null; state.waiting = null; state.more = false;
      state.note = state.people.length > 1 ? state.people.length + '명을 찾았어요. 초대할 분을 고르세요.' : '';
      state.tone = '';
      if (state.by === 'phone') for (const p of state.people) { state.phones[p.id] = query; state.src[p.id] = 'search'; }
      state.guestFromContact = state.guestFromContact && !state.people.length;
      if (state.guestFromContact && state.guest.trim()) { state.phones.guest = query; delete state.links.guest; select('guest'); state.guestFromContact = false; return; }
      if (state.people.length === 1) select(state.people[0].id); else render();
      void loadSent();
    } catch (error) {
      if (error?.quiet) return;
      host.querySelectorAll('form.mi-search button').forEach(b => b.disabled = false);
      status(error?.code === '42501' ? '이 여행이나 모임의 초대 권한을 확인하지 못했어요. 다시 로그인해 주세요.' : '검색하지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.', 'error');
    }
  }

  // 모든 회원의 문자 문구와 링크를 준비한다. 등록 번호 조회는 동의한 회원만 가능하며 그 외에는 받는 사람을 비운다.
  async function prepare(person) {
    const id = person.id;
    if (state.busy[id] || readyHref(person)) return;
    state.busy[id] = true; delete state.failed[id];
    try {
      if (!person.guest && person.sms && !state.phones[id]) {
        let data;
        try { data = await call('travel_invite_member_prepare_sms', { target: id }); }
        catch (error) {
          if (!error?.quiet && /consent/i.test(error?.message || '')) person.sms = false;
          else throw error;
        }
        if (data?.limited) { state.failed[id] = true; if (state.selected === id) status('문자 초대가 너무 많아요. 잠시 뒤 다시 시도해 주세요.', 'error'); return; }
        const phone = localPhone(data?.phone);
        if (!phone) person.sms = false;
        else { state.phones[id] = phone; state.src[id] = 'server'; }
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
  void loadSent();
}

window.travelMemberInvite = {
  mount,
  message: inviteMessage,
  smsHref,
  isActive: host => !!host && host.hasAttribute('data-active'),
};
})();
