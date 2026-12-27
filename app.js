(function () {
  'use strict';
  const D = window.DATA;
  const LEGACY_KEY = 'travel-app-v1';
  let accountId = null;
  const accountKey = () => accountId ? LEGACY_KEY + ':' + accountId : null;
  function seasonalTheme(date = new Date()) {
    const month = date.getMonth() + 1;
    const summer = month >= 6 && month <= 8;
    const winter = month === 12 || month <= 2;
    const start = winter ? 7 : 6;
    const end = summer ? 19 : 18;
    const hour = date.getHours();
    return {
      mode: hour >= start && hour < end ? 'light' : 'dark',
      hours: (summer ? '하절기' : winter ? '동절기' : '봄·가을') + ' ' +
        String(start).padStart(2, '0') + ':00–' + String(end).padStart(2, '0') + ':00'
    };
  }
  // Manual choice lasts until the next scheduled light/dark transition, within this tab.
  function effectiveTheme(date = new Date()) {
    const auto = seasonalTheme(date);
    try {
      const choice=JSON.parse(sessionStorage.getItem('travel-theme-override')||'null');
      if(choice && (choice.mode==='light'||choice.mode==='dark') && choice.until>Date.now())return {...auto,mode:choice.mode,manual:true};
    } catch {}
    return {...auto,manual:false};
  }
  let theme = effectiveTheme();
  let themeTimer;
  const themeStatus = () => (theme.manual?'수동 · 다음 자동 전환까지':'자동') + ' · ' + (theme.mode === 'dark' ? '어두운 화면' : '밝은 화면');
  const themeIcon = () => svg(theme.mode === 'dark' ? 'moon' : 'sun', 19);
  // 시작 화면(비회원)은 사진이 맨 위까지 이어지도록 브라우저 상단 색을 어두운 포레스트 톤으로 맞춰요.
  function syncBarColor(){const guest=document.getElementById('app')?.classList.contains('guest-app');document.querySelector('meta[name="theme-color"]').content=guest?'#1C2E25':(theme.mode==='dark'?'#202724':'#F3F1E9');}
  function applyTheme() {
    theme = effectiveTheme();
    document.documentElement.dataset.theme = theme.mode;
    syncBarColor();
    document.querySelectorAll('[data-theme-status]').forEach(node => { node.textContent = themeStatus(); });
    document.querySelectorAll('[data-theme-hours]').forEach(node => { node.textContent = theme.hours; });
    document.querySelectorAll('[data-theme-icon]').forEach(node => { node.innerHTML = themeIcon(); if(node.matches('button'))node.setAttribute('aria-label',theme.mode==='dark'?'밝은 화면으로 전환':'어두운 화면으로 전환'); });
    clearTimeout(themeTimer);
    themeTimer = setTimeout(applyTheme, 60000 - Date.now() % 60000);
  }
  document.addEventListener('click',event=>{
    if(!event.target.closest('[data-theme-toggle]'))return;
    event.preventDefault();
    const now=new Date(),auto=seasonalTheme(now).mode;
    const mode=theme.mode==='dark'?'light':'dark';
    let boundary=new Date(now);boundary.setSeconds(0,0);
    for(let i=0;i<1500;i++){boundary.setMinutes(boundary.getMinutes()+1);if(seasonalTheme(boundary).mode!==auto)break;}
    try{if(mode===auto)sessionStorage.removeItem('travel-theme-override');else sessionStorage.setItem('travel-theme-override',JSON.stringify({mode,until:boundary.getTime()}));}catch{}
    applyTheme();
  });
  applyTheme();
  window.addEventListener('pageshow', applyTheme);
  window.addEventListener('focus', applyTheme);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) applyTheme();
  });
  const $app = document.getElementById('app');

  // ---------- 저장 ----------
  let store = { trips: [], currentId: null };
  function load() {
    try { return JSON.parse(accountKey() && localStorage.getItem(accountKey())) || { trips: [], currentId: null }; }
    catch (e) { return { trips: [], currentId: null }; }
  }
  function save(next = store) {
    if (!accountKey() || !memberSession) return false;
    try { localStorage.setItem(accountKey(), JSON.stringify(next)); }
    catch (e) { toast('저장 공간이 부족해요'); return false; }
    store = next;
    sync?.tripsChanged();
    return true;
  }
  // v0.6.72: 개인 여행·세줄일기 서버 자동 백업(personal-sync.js). 로그인이 서버에서 확인된 계정만 켠다.
  let sync = null, syncId = null;
  function startSync(id) {
    sync?.stop(); sync = null; syncId = id;
    if (!id || !window.travelPersonalSync) return;
    const ownDiary = diary;
    sync = window.travelPersonalSync.create({
      accountId: id,
      getClient: loadAccountClient,
      readStore: () => store,
      // 서버(다른 기기)에서 받은 내용은 이 기기에 저장만 하고 다시 올릴 대상으로 표시하지 않는다.
      writeStore: doc => { if (accountId !== id || !memberSession) return; store = doc; try { localStorage.setItem(accountKey(), JSON.stringify(doc)); } catch {} },
      diary: { list: () => ownDiary.list(), get: date => ownDiary.get(date), put: entry => ownDiary.put(entry) },
      onChange: syncChanged
    });
  }
  function stopSync() { sync?.stop(); sync = null; syncId = null; window.travelPhotoStore?.clear?.(); }
  const SYNC_TEXT = {
    idle: '서버 백업을 확인하고 있어요', syncing: '서버에 백업하는 중이에요',
    off: '서버 백업 준비 중 · 지금은 이 기기에만 저장돼요', offline: '오프라인 · 연결되면 자동으로 백업해요',
    login: '로그인을 다시 확인한 뒤 백업해요', limit: '잠시 뒤 이어서 백업해요',
    size: '기록이 너무 커서 서버에 올리지 못했어요 · 데이터 내보내기로 보관해 주세요', error: '백업하지 못했어요 · 눌러서 다시 시도'
  };
  function syncText() {
    const st = sync?.state;
    if (!st) return SYNC_TEXT.idle;
    if (st.status === 'ok') { const d = new Date(st.at); return '자동 백업 켜짐 · 마지막 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
    return SYNC_TEXT[st.status] || SYNC_TEXT.idle;
  }
  // v0.6.83: 세줄일기 사진 저장 상태(서버가 사진 파일 저장을 지원할 때만 보임)
  function photoText() {
    const st = sync?.state, ph = st?.photos;
    if (!ph || !ph.ready || !ph.total) return '';
    const counts = `세줄일기 사진 ${ph.total}장 · 서버 저장 ${ph.saved}` + (ph.waiting ? ` · 대기 ${ph.waiting}` : '') + (ph.failed ? ` · 실패 ${ph.failed}` : '') + (ph.kept ? ` · 기존 방식 백업 ${ph.kept}` : '');
    let head;
    if (st.status === 'offline' && (ph.waiting || ph.failed)) head = '인터넷에 다시 연결되면 저장을 계속합니다';
    else if (st.status === 'syncing' && ph.waiting) head = '여행 사진을 서버에 저장하고 있어요';
    else if (ph.failed) head = '일부 사진을 저장하지 못했어요 · 눌러서 다시 시도해 주세요';
    else if (ph.waiting) head = '여행 사진을 서버에 저장하고 있어요';
    else head = '소중한 사진이 안전하게 저장되었어요';
    return head + '\n' + counts + ((ph.waiting || ph.failed) ? '\n기존 사진은 이 기기에 안전하게 보존되어 있어요' : '');
  }
  const syncFooter = () => sync?.state.status === 'ok' || (sync?.state.at && sync.state.status !== 'off') ? '개인 여행·세줄일기는 이 기기와 내 계정 서버 백업에 저장돼요' : '개인 여행 데이터는 이 기기에 저장돼요';
  const diaryNote = () => sync?.state.status === 'ok' ? (sync.state.photos?.ready ? '일기와 사진은 이 기기에 저장되고, 내 계정 서버에도 안전하게 저장돼요. 다른 기기에서 로그인해도 같은 일기를 볼 수 있어요.' : '일기와 사진은 이 기기에 저장되고 내 계정으로 서버에 자동 백업돼요.') : '일기와 사진은 이 기기의 브라우저에 저장돼요.';
  function syncChanged({ kind }) {
    if (kind === 'state') {
      for (const node of $app.querySelectorAll('[data-sync-status]')) node.textContent = syncText();
      for (const node of $app.querySelectorAll('[data-sync-footer]')) node.textContent = syncFooter();
      for (const node of $app.querySelectorAll('[data-sync-photos]')) { node.textContent = photoText(); node.hidden = !node.textContent; }
      diary.note?.();
      return;
    }
    if (kind === 'diary') { diary.refresh?.(); return; }
    // 다른 기기에서 바뀐 개인 여행: 입력 중이 아니면 지금 화면을 다시 그린다(입력 중이면 다음 화면 전환 때 반영).
    if (kind === 'trips' && !draft && !document.activeElement?.matches?.('input,textarea,select')) render();
  }
  const trashedTrips = (data = store) => Array.isArray(data.trash) ? data.trash : [];
  let viewingArchive=null;
  const archivedTrips=()=>store.trips.filter(t=>t.completedAt);
  const activeTrips=()=>store.trips.filter(t=>!t.completedAt);
  const trip = () => store.trips.find(t=>t.id===(viewingArchive||store.currentId)) || null;
  function reconcileTrips(){
    const now=today(), stamp=new Date().toISOString();
    let changed=false;
    const trips=store.trips.map(t=>{const end=parseDate(t.end);if(!t.completedAt&&!t.manualReopen&&end&&!isNaN(end)&&now>end){changed=true;return {...t,completedAt:stamp};}return t;});
    const active=trips.filter(t=>!t.completedAt);
    const id=active.some(t=>t.id===store.currentId)?store.currentId:(active.slice().sort((a,b)=>(a.start||'9999').localeCompare(b.start||'9999'))[0]?.id||null);
    if(changed||id!==store.currentId)save({...store,trips,currentId:id});
    if(viewingArchive&&!store.trips.some(t=>t.id===viewingArchive&&t.completedAt))viewingArchive=null;
  }

  // ---------- 도구 ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const num = (n) => Math.round(n).toLocaleString('ko-KR');
  const ICON_COLORS = ['#DCE6DB', '#DDE7EB', '#E9E0D3', '#E6E1EC', '#E4E7D5', '#ECDDDA'];
  const iconColor = (name) => ICON_COLORS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % ICON_COLORS.length];
  const appIcon = (name, cls) => `<span class="icon ${cls || ''}" style="background:${iconColor(name)}" aria-hidden="true">${esc([...name][0])}</span>`;
  function parseDate(s) { if (!s) return null; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function today() { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); }
  const DAY = 86400000;
  function nights(t) { const a = parseDate(t.start), b = parseDate(t.end); return a && b && b >= a ? Math.round((b - a) / DAY) : null; }
  function dayCount(t) { const n = nights(t); return n == null ? 3 : Math.min(n + 1, 30); }
  function stageOf(t) {
    if(t.completedAt)return 'after';
    const a = parseDate(t.start), b = parseDate(t.end), now = today();
    if (!a) return 'prep';
    if (now < a) return (a - now) / DAY <= 1 ? 'depart' : 'prep';
    if (!b || now <= b) return 'onsite';
    return 'after';
  }
  function dday(t) {
    if(t.completedAt)return '여행 완료';
    const a = parseDate(t.start); if (!a) return '';
    const diff = Math.round((a - today()) / DAY);
    if (diff > 0) return 'D-' + diff;
    if (diff === 0) return 'D-DAY';
    const b = parseDate(t.end);
    if (b && today() <= b) return Math.round((today() - a) / DAY) + 1 + '일차';
    return '다녀옴';
  }
  // v0.6.73: 직접 입력한 해외 여행지('other')는 이름으로 나라를 찾는다(D.destinations). 기존 여행도 다시 저장하지 않고 바로 적용된다.
  function matchCountry(name) {
    const text = String(name || '').trim(); if (!text) return null;
    const words = text.split(/[\s,·/()]+/); let best = null, size = 0;
    for (const [key, list] of Object.entries(D.destinations || {})) for (const word of list) {
      const hit = (word.length < 2 || word === '나라' || word === '니스' || word === '빈' || word === 'LA') ? words.some(part=>part.toUpperCase()===word.toUpperCase()) : text.includes(word);
      if (hit && word.length > size) { best = key; size = word.length; }
    }
    return best;
  }
  function countryKey(t) {
    if (t.kind === 'home') return 'korea';
    if (t.country && t.country !== 'other' && D.kits[t.country]) return t.country;
    return matchCountry(t.dest) || 'other';
  }
  function kitOf(t) { return D.kits[countryKey(t)]; }

  // Only allowlisted country codes and generic topics leave Trip. Never share trip IDs, dates, or addresses.
  function talkLink(t, stage) {
    if (t.kind === 'home') return '';
    const codes = {japan:'JP', china:'CN', taiwan:'TW', usa:'US', uk:'GB', australia:'AU', singapore:'SG'};
    const code = codes[countryKey(t)];
    const url = new URL('https://icheong-japanese.logincj.chatgpt.site/');
    if (code) {
      url.searchParams.set('country', code);
      url.searchParams.set('topic', stage === 'prep' || stage === 'depart' ? 'airport' : 'transit');
    }
    return externalLink(url.href, '🗣 여행 회화 연습 · 이청 Talk', 'btn line');
  }
  const mobileMaps = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
    || (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  function naverAppURL(query = '') {
    const appname = encodeURIComponent(location.host);
    return query ? `nmap://search?query=${encodeURIComponent(query)}&appname=${appname}` : `nmap://map?appname=${appname}`;
  }
  const taxiGuide = 'https://www.kakaomobility.com/service-kakaot/taxi';
  const naverWebMap = (query) => 'https://map.naver.com/p/search/' + encodeURIComponent(query);
  const naverWebSearch = (query) => 'https://search.naver.com/search.naver?query=' + encodeURIComponent(query);
  function appLink(name) {
    if (name === '카카오T') return mobileMaps ? 'kakaot://taxi?' : taxiGuide;
    if (name === '네이버지도' && mobileMaps) return naverAppURL();
    return Object.hasOwn(D.appSites, name) ? D.appSites[name] : 'https://www.google.com/search?q=' + encodeURIComponent(name);
  }
  function websiteURL(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try {
      const url = new URL(/^www\./i.test(raw) ? 'https://' + raw : raw);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch (e) { return ''; }
  }
  function telephoneURL(value) {
    const raw = String(value || '').trim();
    if (!/^\+?[0-9() .-]+$/.test(raw)) return '';
    const number = raw.replace(/[^+\d]/g, '');
    return /^\+?\d{3,15}$/.test(number) ? 'tel:' + number : '';
  }
  function externalLink(url, label, cssClass = 'text-link') {
    return `<a class="${cssClass}" href="${esc(url)}" ${externalTarget(url)}>${esc(label)}</a>`;
  }
  function externalTarget(url) {
    return url.startsWith('nmap://') || url.startsWith('kakaot://') ? '' : 'target="_blank" rel="noopener noreferrer"';
  }
  function appTile(name) {
    const url = appLink(name);
    const label = name === '카카오T' ? '카카오 T 택시' : name;
    return `<a class="tile" href="${esc(url)}" ${externalTarget(url)}>${appIcon(name)}${esc(label)}</a>`;
  }
  function telephoneLink(value, label = value, cssClass = 'text-link') {
    const url = telephoneURL(value);
    return url ? `<a class="${cssClass}" href="${url}">${esc(label)}</a>` : esc(label);
  }
  function linkedMemo(value) {
    const memo = String(value || '');
    const pattern = /(?:https?:\/\/|www\.)[^\s<>"']+|(?<![\w+-])(?:(?:\+\d{1,3}[- ]\d{1,4}|0\d{1,3})[- ]\d{3,4}[- ]\d{4}|1[568]\d{2}[- ]\d{4})(?![\d-])/gi;
    let output = '', offset = 0;
    for (const match of memo.matchAll(pattern)) {
      const label = match[0].replace(/[.,!?;，。…]+$/, '');
      const url = websiteURL(label);
      output += esc(memo.slice(offset, match.index));
      output += url ? externalLink(url, label) : telephoneLink(label);
      offset = match.index + label.length;
    }
    return output + esc(memo.slice(offset));
  }
  let toastTimer;
  function toast(msg) {
    document.querySelectorAll('.toast').forEach((n) => n.remove());
    const n = document.createElement('div'); n.className = 'toast'; n.textContent = msg; n.setAttribute('role', 'status');
    document.body.appendChild(n); clearTimeout(toastTimer); toastTimer = setTimeout(() => n.remove(), 1800);
  }

  // ---------- 아이콘 ----------
  const SVG = {
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    trip: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>',
    kit: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    money: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M16 13h2M3 10h18"/>',
    my: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
    camera: '<path d="M4 7h4l2-3h4l2 3h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/><circle cx="12" cy="13" r="3.5"/>',
    forward: '<path d="m9 5 7 7-7 7"/>',
    diary: '<rect x="5" y="3" width="15" height="18" rx="2"/><path d="M9 8h7m-7 4h7m-7 4h4M3 7h4m-4 5h4m-4 5h4"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    moon: '<path d="M21 13a9 9 0 0 1-10-10 9 9 0 1 0 10 10z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
    pin: '<path d="M20 10c0 5-8 10-8 10S4 15 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2"/>',
    plane: '<path d="M2 16l20-8-8 14-2-6z"/><path d="M12 16l10-8"/>'
  };
  const svg = (k, s) => `<svg width="${s || 24}" height="${s || 24}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG[k]}</svg>`;
  const art = (k,s=40) => `<svg class="journey-art" width="${s}" height="${s}" viewBox="0 0 48 48" aria-hidden="true"><use href="journey-icons.svg?v=0.6.86#${k}"></use></svg>`;
  const menus = [['home', '홈'], ['trip', '내 여행'], ['kit', '생존 키트'], ['money', '경비'], ['diary', '세줄일기'], ['my', '마이']];
  function tabs(active) {
    return `<nav class="tabs" aria-label="메뉴">${menus.map(([k, l]) => `<a href="#/${k}" class="${k === active ? 'on' : ''}" ${k === active ? 'aria-current="page"' : ''}><span class="tab-art">${art(k,29)}</span><span class="tab-label">${l}</span></a>`).join('')}</nav>`;
  }

  function brand(backToHome = true) {
    const mark = `<span class="brand-mark">${svg('plane', 19)}</span><span>${esc(D.appName)}</span>`;
    return `<header class="app-header">${backToHome ? `<a class="brand" href="#/home">${mark}</a>` : `<div class="brand">${mark}</div>`}
      <button type="button" class="theme-button" data-theme-toggle aria-label="${theme.mode==='dark'?'밝은 화면으로 전환':'어두운 화면으로 전환'}" data-theme-icon>${themeIcon()}</button></header>`;
  }

  // ---------- 시작 화면 ----------
  let draft = null;
  function newDraft() { draft = { kind: 'abroad', dest: '도쿄', country: 'japan', start: '', end: '', people: 2, who: { '친구': true } }; }

  const inviteBanner = '<div data-invite-banner hidden><a class="btn primary" href="groups.html?inbox=1"></a></div>';

  let memberSession = false;
  let authReady = false;
  let operatorCheckedAt = 0;
  let authEpoch = 0;
  let operatorAccess = false;
  // v0.6.78: 운영자에게만 마이 메뉴에 비밀번호 복구 요청 미처리 건수를 보여 준다(null = 아직 모름·서버 기능 없음).
  let recoveryCount = null;
  const recoveryText = () => recoveryCount === null ? '회원이 보낸 요청 확인·처리' : recoveryCount ? '미처리 ' + recoveryCount + '건 · 눌러서 처리하기' : '미처리 요청 없음';
  function showRecoveryCount() {
    const link=$app.querySelector('[data-recovery-link]');if(!link)return;
    link.hidden=!operatorAccess;
    link.querySelector('[data-recovery-count]').textContent=recoveryText();
    const badge=link.querySelector('[data-recovery-badge]');badge.hidden=!recoveryCount;badge.textContent=recoveryCount>99?'99+':String(recoveryCount||'');
    link.setAttribute('aria-label','비밀번호 복구 요청, '+recoveryText());
  }
  // v0.6.54: 내 여행 하위 메뉴. v0.6.70: 지난 여행을 네 번째로 추가 (나의 여행 · 함께 여행 · 길동무 · 지난 여행).
  // 이 화면(index.html)에서는 나의 여행과 지난 여행만 현재 메뉴가 된다. 함께 여행·길동무는 trip-subnav.js가 표시한다.
  const tripNav = (active='mine') => { const cur = key => key === active ? ' aria-current="page"' : ''; return `<nav class="trip-subnav" aria-label="내 여행 메뉴"><a href="#/trip"${cur('mine')}>나의 여행</a><a href="shared.html">함께 여행<span class="trip-subnav-dot" data-trip-invite-dot hidden></span></a><a href="groups.html">길동무<span class="trip-subnav-dot" data-invite-dot hidden></span></a><a href="#/past"${cur('past')}>지난 여행</a></nav>`; };
  // v0.6.70: 완료한 기록은 지난 여행(#/past)에서 연다. tab: all · mine · shared · groups
  const pastLink = (tab,title,sub) => `<a class="btn line archive-banner past-link" href="#/past${tab&&tab!=='all'?'?tab='+tab:''}">${art("archive")}<span>${title}<small>${sub}</small></span><span aria-hidden="true">›</span></a>`;
  const sharedNowSlot = '<div data-shared-now hidden></div>';
  function showMemberSession() {
    $app.querySelectorAll('[data-account-link]').forEach(a=>a.textContent=memberSession?'내 계정':'로그인 · 회원가입');
    $app.querySelectorAll('[data-member-title]').forEach(a=>a.textContent=memberSession?'함께 떠나는 여행':'다음 여행을 준비해 볼까요?');
    $app.querySelectorAll('[data-signup-link]').forEach(a=>a.hidden=memberSession);
  }
  let welcomeConfig=window.travelWelcomePhotos.defaults(), welcomeChoice=null, homeChoice=null;
  function seasonalPhoto(kind){
    const options={wide:window.innerWidth>window.innerHeight,storage:localStorage};
    if(kind==='welcome'){
      if(!welcomeChoice)welcomeChoice=window.travelWelcomePhotos.choose(welcomeConfig,options);
      return window.travelWelcomePhotos.src(welcomeChoice);
    }
    if(!homeChoice){
      const config={...welcomeConfig,mode:'seasonal',noRepeat:true,photos:welcomeConfig.photos.map(p=>p.id==='photos/winter-03.jpg'?{...p,enabled:true}:p)};
      homeChoice=window.travelWelcomePhotos.choose(config,{...options,scope:'home'});
    }
    return window.travelWelcomePhotos.src(homeChoice);
  }
  const preloadedPhotos=new Map();
  function preloadPhoto(src){
    if(!preloadedPhotos.has(src)){const img=new Image();img.src=src;preloadedPhotos.set(src,img);if(img.decode)img.decode().catch(()=>{});}
    return preloadedPhotos.get(src);
  }
  function cinematicLayer(kind='home'){
    return '<div class="cinematic-media photo-media" aria-hidden="true"><img alt="" decoding="async" fetchpriority="high" src="'+esc(seasonalPhoto(kind))+'"></div>';
  }
  function cinematicControls(kind){return kind==="welcome"&&!welcomeConfig.credit?"":'<span class="photo-credit">Photography by 이청(以聽)</span>';}
  function mountCinematic(){for(const img of $app.querySelectorAll('.photo-media img')){img.addEventListener('error',()=>img.hidden=true,{once:true});if(img.complete&&!img.naturalWidth)img.hidden=true;}}
  function vWelcome() {
    return `<div class="welcome"><div class="photo-stage welcome-stage" data-cinematic>${cinematicLayer("welcome")}<div class="cinematic-shade"></div>
      <section class="cinematic-welcome welcome-refined"><div class="cinematic-brand"><img class="welcome-brand-icon" src="welcome-brand.svg?v=0.6.86" alt="" width="112" height="112"><div class="welcome-copy"><h1 class="welcome-wordmark"><span>이청(以聽)</span> <em>Trip</em></h1><span class="cinematic-kicker">JOURNEY &amp; MEMORIES</span><p>함께 떠나고,<br>오래 남기는 여행 기록.</p></div></div><div class="cinematic-actions"><a class="cinematic-primary" href="account.html?view=signup">무료로 시작하기 · 회원가입</a><a class="cinematic-secondary" href="account.html">로그인</a>${cinematicControls("welcome")}<p class="welcome-policy"><a href="terms.html">이용약관</a> · <a href="privacy.html"><b>개인정보 처리방침</b></a></p></div></section></div></div>`;
  }

  function stepHead(step, back) {
    return `<div class="row" style="padding-top:8px"><a class="back" href="${back}" aria-label="뒤로">${svg('back', 22)}</a>
      <div class="progress"><i style="width:${step * 50}%"></i></div><span class="sub">${step}/2</span></div>`;
  }

  function vPlace() {
    if (!draft) newDraft();
    const list = D.places[draft.kind];
    return `<div class="screen">
      ${stepHead(1, '#/trip')}
      <div class="col" style="gap:6px"><h1 style="font-size:26px">어디로 떠나세요?</h1><p class="sub" style="font-size:14px">여행지에 맞는 생존 키트와 앱을 준비해 드려요</p></div>
      <div class="seg" role="group" aria-label="여행 종류">
        <button class="${draft.kind === 'abroad' ? 'on' : ''}" data-act="kind" data-v="abroad">해외</button>
        <button class="${draft.kind === 'home' ? 'on' : ''}" data-act="kind" data-v="home">국내</button>
      </div>
      <label class="field">직접 입력
        <input class="input" id="destInput" type="text" maxlength="30" placeholder="${draft.kind === 'abroad' ? '예: 파리, 하노이' : '예: 속초, 통영'}" value="${list.some((p) => p.name === draft.dest) ? '' : esc(draft.dest)}">
      </label>
      <div class="col" style="gap:10px"><b style="font-size:13px">많이 가는 곳</b>
        <div class="grid3">${list.map((p) => `<button class="chip ${p.name === draft.dest ? 'on' : ''}" style="border-radius:14px;min-height:64px;display:flex;flex-direction:column;align-items:center;justify-content:center" data-act="pick" data-v="${esc(p.name)}"><b style="font-size:16px">${esc(p.name)}</b><span style="font-size:12px;opacity:.8">${esc(p.sub)}</span></button>`).join('')}</div>
      </div>
      <div class="col" style="margin-top:auto;gap:6px">
        <button class="btn primary" data-act="toWhen">다음 · <span id="destLabel">${esc(draft.dest || '여행지 선택')}</span></button>
      </div>
    </div>`;
  }

  function vWhen() {
    if (!draft) { newDraft(); }
    return `<div class="screen">
      ${stepHead(2, '#/start/place')}
      <div class="col" style="gap:6px"><h1 style="font-size:26px">언제, 누구와 가세요?</h1><p class="sub" style="font-size:14px">일정과 준비물을 일행에 맞춰 만들어 드려요</p></div>
      <div class="grid2 trip-date-fields" style="gap:10px;grid-template-columns:repeat(2,minmax(0,1fr))">
        <label class="field" style="min-width:0">가는 날<input class="input" type="date" id="startIn" style="width:100%;min-width:0;max-width:100%;box-sizing:border-box" aria-label="가는 날" value="${esc(draft.start)}"></label>
        <label class="field" style="min-width:0">오는 날<input class="input" type="date" id="endIn" style="width:100%;min-width:0;max-width:100%;box-sizing:border-box" aria-label="오는 날" min="${esc(draft.start)}" value="${esc(draft.end)}"></label>
      </div>
      <div class="card between">
        <span class="col" style="gap:1px"><b>함께 가는 사람</b><span class="sub" style="font-size:12px">나를 포함한 인원</span></span>
        <span class="row" style="gap:6px">
          <button class="icon" style="background:var(--line);color:var(--text);width:44px;height:44px" data-act="people" data-v="-1" aria-label="한 명 빼기">−</button>
          <b style="width:44px;text-align:center;font-size:18px">${draft.people}명</b>
          <button class="icon" style="background:var(--line);color:var(--text);width:44px;height:44px" data-act="people" data-v="1" aria-label="한 명 더하기">+</button>
        </span>
      </div>
      <div class="col" style="gap:10px"><b style="font-size:13px">누구와 가나요? <span class="muted" style="font-weight:400">· 여러 개 선택</span></b>
        <div class="chips">${D.whoOptions.map((w) => `<button class="chip ${draft.who[w] ? 'on' : ''}" data-act="draftWho" data-v="${w}" aria-pressed="${!!draft.who[w]}">${w}</button>`).join('')}</div>
      </div>
      <div class="col" style="margin-top:auto;gap:6px">
        <button class="btn primary" data-act="create">여행 만들기</button>
      </div>
    </div>`;
  }

  // ---------- 홈 ----------
  function todosFor(t) {
    const st = stageOf(t), kind = t.kind === 'home' ? 'home' : 'abroad';
    return { st, list: t.todoLists?.[st] ?? D.todos[st][kind] };
  }
  function vHome() {
    const t = trip(); if (!t) return vNoTrip('home');
    const { st, list } = todosFor(t);
    const order = ['prep', 'depart', 'onsite', 'after'];
    const names = t.kind === 'home' ? ['준비', '출발', '여행 중', '여행 후'] : ['준비', '출국', '현지', '귀국'];
    const si = order.indexOf(st);
    const done = (t.todosDone[st] || {});
    const doneN = list.filter((x) => done[x[0]]).length;
    const n = nights(t);
    const appNames = kitOf(t).apps;
    const start = parseDate(t.start);
    const focusDay = Math.max(0, start ? Math.round((today() - start) / DAY) : 0);
    const nextDay = Object.keys(t.plan).map(Number).filter((day) => day >= focusDay && day < dayCount(t))
      .sort((a, b) => a - b).find((day) => orderedPlan(t, day).some((p) => !p.done));
    const next = nextDay == null ? null : orderedPlan(t, nextDay).find((p) => !p.done);
    return `<div class="screen dashboard"><div class="photo-stage" data-cinematic>${cinematicLayer()}<div class="cinematic-shade"></div>
      ${brand()}
      ${inviteBanner}
      <div class="between dashboard-title"><div><span class="premium-eyebrow">YOUR JOURNEY</span><h1>여행 홈</h1></div><div class="inline-tools"><button class="link" data-act="editTrip">여행 편집</button><a class="link" href="#/my">여행 바꾸기</a></div></div>
      <section class="hero dashboard-hero premium-landscape cinematic-home">
        <div class="between" style="align-items:flex-start">
          <div class="col" style="gap:4px">
            <span class="pill">${t.kind === 'home' ? '국내' : '해외'} · ${t.people}명</span>
            <h2>${esc(t.dest)}</h2>
            <span class="sub">${esc(dateRange(t))}${n === 0 ? ' · 당일치기' : n == null ? '' : ` · ${n}박 ${n + 1}일`}</span>
          </div>
          <div style="text-align:right"><div style="font-size:30px;font-weight:900;letter-spacing:-0.02em;line-height:1">${dday(t) || '-'}</div></div>
        </div>
        <div class="stages">${names.map((nm, i) => `<div class="${i === si ? 'on' : i < si ? 'past' : ''}">${nm}</div>`).join('')}</div>${cinematicControls()}
      </section>
      <div class="premium-home-actions"><a class="btn primary" href="#/trip">여행 일정 보기 ${svg("forward",18)}</a><button class="btn line" data-act="finishTrip">여행 마무리</button></div></div>
      ${sharedNowSlot}
      ${talkLink(t, st)}
      <a class="btn line archive-banner" href="#/past">${art("archive")}<span>지난 여행 · 나의 여행 ${archivedTrips().length}개<small>나의 여행 · 함께 여행 · 길동무 기록과 사진</small></span><span aria-hidden="true">›</span></a>
      <section class="col dashboard-next">
        <div class="between"><h2>다음 일정</h2><button class="link" data-act="openPlan" data-v="${nextDay ?? Math.min(focusDay, dayCount(t) - 1)}">일정표 보기</button></div>
        ${next ? `<div class="card col"><span class="sub">${esc(dayLabel(t, nextDay))} · ${esc(planTime(next))}</span><strong>${esc(next.place)}</strong>${next.memo ? `<div class="sub schedule-note">${linkedMemo(next.memo)}</div>` : ''}${planLinks(t, next)}</div>`
          : `<div class="card col"><span class="sub">${st === 'after' ? '여행 기간이 지났어요.' : '예정된 일정이 없어요.'}</span>${st === 'after' ? '' : `<button class="btn line" data-act="openPlan" data-v="${Math.min(focusDay, dayCount(t) - 1)}">일정 등록하기</button>`}</div>`}
      </section>
      <section class="col dashboard-todos" style="gap:10px">
        <div class="between"><h2>지금 할 일</h2><div class="inline-tools"><span class="sub">${doneN}/${list.length} 완료</span><button class="link" data-act="editTodos">편집</button></div></div>
        <div class="list">${list.map(([title, sub, app]) => `<div class="todo-item">
          <button class="item ${done[title] ? 'done' : ''}" data-act="todo" data-v="${esc(title)}" aria-pressed="${!!done[title]}">
            <span class="check"></span><span class="grow"><span class="title">${esc(title)}</span><span class="sub">${esc(sub)}</span></span>
          </button>
          ${app ? externalLink(appLink(app), app, 'text-link todo-link') : ''}
        </div>`).join('')}</div>
      </section>
      <section class="col dashboard-apps" style="gap:10px">
        <div class="between"><h2>이번 여행에 필요한 앱</h2><a class="link" href="#/apps">전체 보기</a></div>
        <div class="grid4">${appNames.map(appTile).join('')}</div>
      </section>
    </div>${tabs('home')}`;
  }
  function vNoTrip(active) {
    if(active!=='home')return vFeatureEmpty(active);
    return `<div class="screen premium-empty-home"><div class="photo-stage" data-cinematic>${cinematicLayer()}<div class="cinematic-shade"></div>${brand()}${inviteBanner}<section class="premium-landscape premium-empty-hero cinematic-home"><span class="premium-eyebrow">NEXT JOURNEY</span><h1>다음에는 어디까지 가볼까요?</h1><p>여행은 끝나도 추억은 계속됩니다.</p>${cinematicControls()}</section></div><a class="btn line archive-banner" href="#/past">${art("archive")}<span>지난 여행 · 나의 여행 ${archivedTrips().length}개<small>나의 여행 · 함께 여행 · 길동무 기록과 사진</small></span><span aria-hidden="true">›</span></a>
      ${sharedNowSlot}<button class="btn primary journey-create" data-act="start">${art("plus",32)}<span>새 개인 여행 만들기</span></button></div>${tabs(active)}`;
  }

  function vFeatureEmpty(active){
    const archived=archivedTrips().slice().sort((a,b)=>(b.end||b.completedAt||'').localeCompare(a.end||a.completedAt||''));
    const head=(title,subtitle)=>`<header class="feature-heading"><span class="premium-icon">${art(active,48)}</span><div><h1>${title}</h1><p class="sub">${subtitle}</p></div></header>`;
    let content='';
    if(active==='trip'){
      content=head('내 여행','여행을 계획하고 지난 여정을 다시 만나보세요.')+`${tripNav()}<button class="btn primary journey-create" data-act="start">${art("plus",32)}<span>새 개인 여행 만들기</span></button><section class="col"><h2>진행 중 · 예정 여행</h2><div class="card empty illustrated-empty">${art("map",44)}<div>아직 진행 중인 여행이 없어요.<small>지금 새로운 여행을 계획해 보세요.</small></div></div></section>${pastLink('all','지난 여행 보기','나의 여행 '+archived.length+'개 · 함께 여행 · 길동무 기록')}`;
    }else if(active==='kit'){
      content=head('생존 키트','여행에 필요한 도구와 안전 정보를 모았어요.')+`<section class="card col general-kit"><h2>일반 생존 키트</h2><p class="sub">진행 중이거나 예정된 개인 여행이 없어 기본 안전 정보를 보여 드려요.</p><div class="grid2 emergency-grid">${[['경찰','112','police'],['화재 · 구급','119','rescue'],['영사콜센터 (해외 24시간)',D.consular,'consular']].map(([label,value,key])=>`<a class="card contact-card emergency-card ${key==='consular'?'emergency-wide':''}" href="${telephoneURL(value)}" aria-label="${esc(label)} ${esc(value)} 전화">${art(key,48)}<span class="emergency-copy"><span class="sub">${esc(label)}</span><b>${esc(value)}</b><span class="contact-action">전화</span></span></a>`).join('')}</div></section><div class="feature-grid"><a class="card col" href="#/apps">${art("map",48)}<b>여행 필수 앱</b><span class="sub">지도 · 번역 · 교통</span></a><a class="card col" href="tel:1330">${art("phone",48)}<b>관광 안내 1330</b><span class="sub">국내 여행 도움</span></a><a class="card col" href="https://www.0404.go.kr/" target="_blank" rel="noopener">${art("globe",48)}<b>해외안전여행</b><span class="sub">외교부 안전 정보</span></a><a class="card col" href="${esc(mobileMaps ? naverAppURL() : "https://map.naver.com/")}" ${mobileMaps ? 'data-naver-launch' : 'target="_blank" rel="noopener noreferrer"'}>${art("map",48)}<b>길찾기</b><span class="sub">네이버 지도</span></a></div><section class="card col packing-banner"><h2>여행지 맞춤 준비물</h2><p class="sub">여행을 만들면 국가별 준비물과<br>필수 정보를 확인할 수 있어요.</p><a class="btn primary" href="#/trip">내 여행에서 계획하기</a></section>${pastLink('mine','지난 여행 준비물 · 체크 기록','완료한 여행 '+archived.length+'개 · 지난 여행에서 열기')}`;
    }else if(active==='money'){
      content=head('경비','지출을 기록하고 함께 쓴 비용을 정산하세요.')+`<section class="feature-summary expense-overview">${art("money",72)}<span>진행 중인 여행</span><strong>없음</strong><p>여행을 선택해 총지출과 1인당 경비를 확인하세요.</p></section><a class="btn line claim-banner" href="shared.html?view=claims">${art("group",32)}<span>공동 여행 비용 청구 · 입금</span><span aria-hidden="true">›</span></a>${pastLink('mine','지난 여행 경비 · 정산','완료한 여행 '+archived.length+'개 · 지난 여행에서 열기')}`;
    }
    return `<div class="screen feature-screen feature-${active}">${content}</div>${tabs(active)}`;
  }

  // ---------- 내 여행 ----------
  let tripTab = 'plan', tripDay = 0;
  const dateFormatter = new Intl.DateTimeFormat('ko-KR', {month: 'numeric', day: 'numeric', weekday: 'short'});
  function dateRange(t) {
    if (!t.start) return '날짜 미정';
    const start = t.start.replace(/-/g, '.');
    return t.end && t.end !== t.start ? start + ' ~ ' + t.end.replace(/-/g, '.') : start;
  }
  function dayLabel(t, day) {
    const date = parseDate(t.start);
    if (!date) return `${day + 1}일차`;
    date.setDate(date.getDate() + day);
    return dateFormatter.format(date);
  }
  function orderedPlan(t, day) {
    return (t.plan[day] || []).slice().sort((a, b) => (a.time || '24:00').localeCompare(b.time || '24:00'));
  }
  function planTime(p) {
    return p.time ? [p.time, p.end].filter(Boolean).join(' ~ ') : '시간 미정';
  }
  function mapLink(t, p) {
    if (!p.destination) return '';
    const query = encodeURIComponent(p.destination);
    const domestic = t.kind === 'home';
    const url = domestic ? 'https://map.naver.com/p/search/' + query : 'https://www.google.com/maps/search/?api=1&query=' + query;
    if (domestic && mobileMaps) {
      return `<a class="map-link" href="${naverAppURL(p.destination)}">${svg('pin', 16)} 네이버지도 앱</a>`
        + externalLink(url, '웹 지도', 'map-link');
    }
    return `<a class="map-link" href="${url}" target="_blank" rel="noopener noreferrer">${svg('pin', 16)} ${domestic ? '네이버지도 웹' : '구글지도'}</a>`;
  }
  function planLinks(t, p) {
    const website = websiteURL(p.website);
    const map = mapLink(t, p);
    const phone = telephoneURL(p.phone);
    if (!map && !website && !phone) return '';
    return `<div class="plan-links">${map}${website ? externalLink(website, '웹사이트', 'map-link') : ''}
      ${phone ? telephoneLink(p.phone, p.phone + ' 전화', 'map-link') : ''}</div>`;
  }
  function packList(t) {
    if (Array.isArray(t.packList)) return t.packList.map((label) => [label, '']);
    const base = D.pack.base[t.kind === 'home' ? 'home' : 'abroad'].map((l) => [l, '']);
    const extra = Object.keys(t.who).filter((w) => t.who[w]).flatMap((w) => (D.pack[w] || []).map((l) => [l, w === '혼자 여행' ? '혼자' : w]));
    const regional={japan:['일본 교통카드 준비'],vietnam:['모기 기피제'],thailand:['모기 기피제'],taiwan:['현지 교통카드 준비'],usa:['ESTA 승인 확인','팁용 소액 달러'],guam:['자외선 차단제','입국 허가(G-CNMI ETA·ESTA·비자) 확인'],china:['알리페이·위챗페이 등록','지도·번역 앱 미리 설치'],hongkong:['G타입 어댑터'],singapore:['G타입 어댑터'],philippines:['모기 기피제'],indonesia:['모기 기피제'],europe:['소매치기 방지 가방'],uk:['G타입 어댑터','영국 ETA 승인 확인'],australia:['I타입 어댑터','호주 ETA 승인 확인','자외선 차단제']};
    const month=parseDate(t.start)?.getMonth();const seasonal=t.kind==='home'||countryKey(t)==='japan'? (month===11||month===0||month===1?['방한용품']:month>=5&&month<=7?['자외선 차단제']:[]):[];
    const list=base.concat(extra,(regional[countryKey(t)]||[]).map(l=>[l,'여행지']),seasonal.map(l=>[l,'계절']),(t.packExtra||[]).map(l=>[l,'직접 추가']));return list.filter(([l],i)=>list.findIndex(([x])=>x===l)===i);
  }
  function vTrip() {
    const t = trip(); if (!t) return vNoTrip('trip');
    const days = dayCount(t);
    if (tripDay >= days) tripDay = 0;
    const plan = orderedPlan(t, tripDay);
    const pack = packList(t), got = t.packDone || {};
    const n = nights(t);
    return `<div class="screen feature-screen feature-trip">
      ${brand()}
      <div class="between feature-heading active-heading"><div class="row">${art("trip",44)}<h1>내 여행</h1></div><div class="inline-tools"><button class="link" data-act="editTrip">편집</button><button class="btn primary sm" data-act="start">+ 새 여행</button></div></div>
      ${tripNav()}
      <a class="btn line" href="shared.html?local=${encodeURIComponent(t.id)}">함께 여행으로 공유 · 가족·친척</a><button class="btn line" data-act="localReport">개인 여행 PDF 저장 · 공유</button>
      <section class="feature-trip-summary premium-trip-hero"><span class="premium-eyebrow">MY JOURNEY</span><h2>${esc(t.dest)}</h2><p>${esc(dateRange(t))}</p></section><div class="card grid3 premium-trip-facts" style="padding:14px 16px">
        <div class="col" style="gap:2px"><span class="sub" style="font-size:12px">여행지</span><b>${esc(t.dest)}</b></div>
        <div class="col" style="gap:2px"><span class="sub" style="font-size:12px">기간</span><b>${n != null ? `${n}박 ${n + 1}일` : '미정'}</b></div>
        <div class="col" style="gap:2px"><span class="sub" style="font-size:12px">일행</span><b>${t.people}명</b></div>
      </div>
      <div class="col"><b style="font-size:13px">누구와 가나요? <span class="muted" style="font-weight:400">· 여러 개 선택</span></b>
        <div class="chips">${D.whoOptions.map((w) => `<button class="chip ${t.who[w] ? 'on' : ''}" data-act="tripWho" data-v="${w}" aria-pressed="${!!t.who[w]}">${w}</button>`).join('')}</div></div>
      <div class="seg" role="group" aria-label="보기">
        <button class="${tripTab === 'plan' ? 'on' : ''}" data-act="tripTab" data-v="plan">일정표</button>
        <button class="${tripTab === 'pack' ? 'on' : ''}" data-act="tripTab" data-v="pack">준비물</button>
      </div>
      ${tripTab === 'plan' ? `
        ${days > 1 ? `<div class="row day-picker" aria-label="일정 날짜">${Array.from({ length: days }, (_, i) => `<button class="chip ${i === tripDay ? 'on' : ''}" aria-pressed="${i === tripDay}" data-act="day" data-v="${i}">${esc(dayLabel(t, i))}</button>`).join('')}</div>` : ''}
        <div class="between"><h2>${esc(dayLabel(t, tripDay))} 일정</h2><button class="btn primary sm" data-act="editPlan">+ 일정 추가</button></div>
        ${plan.length ? `<div class="list premium-timeline">${plan.map((p) => `<article class="item schedule-item ${p.done ? 'done' : ''}">
            <button class="schedule-check" data-act="togglePlan" data-v="${esc(p.id)}" aria-pressed="${!!p.done}" aria-label="${esc(p.place)} 완료 표시"><span class="check"></span></button>
            <div class="grow">
              <span class="schedule-time">${esc(planTime(p))}</span>
              <b class="title">${esc(p.place)}</b>
              ${p.memo ? `<span class="sub schedule-note">${linkedMemo(p.memo)}</span>` : ''}
              ${planLinks(t, p)}
            </div>
            <div class="schedule-actions">
              <button class="link schedule-edit" data-act="editPlan" data-v="${esc(p.id)}" aria-label="${esc(p.place)} 일정 수정">수정</button>
              <button class="link schedule-edit danger-text" data-act="delPlan" data-v="${esc(p.id)}" aria-label="${esc(p.place)} 일정 삭제">삭제</button>
            </div>
          </article>`).join('')}</div>` : '<div class="card empty">이 날은 아직 일정이 없어요</div>'}` : `
        <div class="between"><span class="sub">준비물 ${pack.filter(([l]) => got[l]).length}/${pack.length} 완료</span><button class="link" data-act="editPack">준비물 편집</button></div>
        <div class="list">${pack.map(([l, tag]) => `<button class="item ${got[l] ? 'done' : ''}" style="min-height:44px;padding:8px 14px" data-act="pack" data-v="${esc(l)}" aria-pressed="${!!got[l]}">
          <span class="check box"></span><span class="grow"><span class="label">${esc(l)}</span></span>${tag ? `<span class="small" style="color:var(--accent)">${esc(tag)}</span>` : ''}</button>`).join('')}</div>
        <button class="btn line" data-act="addPack">+ 준비물 추가</button>`}
    </div>${tabs('trip')}`;
  }

  // ---------- 생존 키트 ----------
  function vKit() {
    // v0.6.70: 완료한 여행은 자동으로 고르지 않는다. 진행 중이거나 예정된 개인 여행만 (완료 기록은 지난 여행에서).
    const t = activeTrips().find(x=>x.id===store.currentId) || null; if (!t) return vNoTrip('kit');
    const k = kitOf(t);
    const pack=packList(t), got=t.packDone||{};
    const domestic = t.kind === 'home';
    const hotline = domestic ? '1330' : D.consular;
    const guide = domestic ? D.domesticHelp : D.appSites['해외안전여행'];
    const localLinks = domestic ? {
      '여행 지원금': [naverWebSearch(t.dest + ' 지자체 여행 지원금 공고'), '지역 공고 검색'],
      '지역 축제': ['https://www.mcst.go.kr/site/s_culture/festival/festivalList.jsp', '지역 축제 일정 보기'],
      '공영주차장': [naverWebMap(t.dest + ' 공영주차장'), '네이버지도에서 검색']
    } : {};
    return `<div class="screen feature-screen feature-kit">
      <header class="feature-heading">${art("kit",48)}<div><h1>생존 키트</h1><p class="sub">${esc(t.dest)} · ${esc(k.label)}에서 꼭 알아야 할 것</p></div></header>
      <section class="card col"><label class="field">준비할 개인 여행<select class="input" id="kitTripSelect">${activeTrips().map(x=>`<option value="${esc(x.id)}" ${x.id===t.id?"selected":""}>${esc(x.dest)} · ${esc(dateRange(x))}</option>`).join("")}</select></label><p class="sub">${esc(dateRange(t))} · ${t.people}명 · ${esc(Object.keys(t.who||{}).filter(w=>t.who[w]).join(" · "))}</p></section>
       <section class="card col"><div class="between"><h2>여행지 맞춤 준비물</h2><span class="sub">${pack.filter(([l])=>got[l]).length}/${pack.length} 완료</span></div><div class="list">${pack.map(([l,tag])=>`<button class="item ${got[l]?"done":""}" data-act="pack" data-v="${esc(l)}" aria-pressed="${!!got[l]}"><span class="check box"></span><span class="grow">${esc(l)}</span><span class="small">${esc(tag)}</span></button>`).join("")}</div><button class="btn line" data-act="openPacking">준비물 편집</button></section>
       <div class="grid2">${k.facts.map(([label, value]) => {
        const number = /^[0-9]{3,4}$/.test(value) ? telephoneURL(value) : '';
        const link = localLinks[label];
        if (link) return `<a class="card col contact-card" href="${esc(link[0])}" ${externalTarget(link[0])}><span class="sub">${esc(label)}</span><b>${esc(link[1])}</b></a>`;
        const content = `<span class="sub">${esc(label)}</span><b>${esc(value)}</b>`;
        return number ? `<a class="card col contact-card" href="${number}" aria-label="${esc(label)} ${esc(value)} 전화">${content}<span class="contact-action">전화</span></a>`
          : `<div class="card col contact-card">${content}</div>`;
      }).join('')}</div>
      <div class="bluecard" style="flex-direction:row;align-items:center;justify-content:space-between;padding:14px 16px;border-radius:14px">
        <span class="col" style="gap:2px"><span style="font-size:12px;font-weight:500">${domestic ? '관광 통역·안내 (한국관광공사)' : '외교부 영사안전콜센터 (24시간)'}</span><b>${telephoneLink(hotline)}</b></span>
        ${telephoneLink(hotline, '전화', 'btn primary sm')}
      </div>
      <section class="col" style="gap:10px">
        <div class="between"><h2>이 지역 필수 앱</h2><a class="link" href="#/apps">전체 앱 보기</a></div>
        <div class="grid4">${k.apps.map(appTile).join('')}</div>
        ${k.apps.includes('카카오T') && mobileMaps ? `<p class="small">${externalLink(taxiGuide, '카카오 T 택시 이용 안내')}</p>` : ''}
      </section>
      <section class="col">
        <div class="between"><h2>내 연락처와 링크</h2><button class="link" data-act="editContact">추가</button></div>
        ${(t.contacts || []).map(contact => `<article class="card between">
          <div class="col"><b>${esc(contact.name)}</b>${planLinks(t, contact)}</div>
          <button class="link" data-act="editContact" data-v="${esc(contact.id)}" aria-label="${esc(contact.name)} 연락처 수정">수정</button>
        </article>`).join('')}
      </section>
      <p class="small muted">${externalLink(guide, domestic ? '한국관광공사 여행 안내' : '외교부 해외안전여행')}에서 최신 안내를 확인할 수 있어요.</p>
      ${archivedTrips().length?pastLink('mine','지난 여행 준비물 · 체크 기록','완료한 여행 '+archivedTrips().length+'개 · 지난 여행에서 열기'):''}
    </div>${tabs('kit')}`;
  }

  // ---------- 앱 모음 ----------
  let appRegion = '전체';
  function vApps() {
    const keep = (r) => appRegion === '전체' || r === appRegion || r === '공통';
    const cats = [...new Set(D.apps.map((a) => a.cat))];
    return `<div class="screen">
      <a class="link" href="#/kit" style="padding-top:10px">‹ 생존 키트</a>
      <div class="col" style="gap:4px"><h1>여행 필수 앱</h1><p class="sub">앱 또는 서비스 페이지로 연결돼요</p></div>
      <div class="chips">${['전체', '국내', '해외'].map((r) => `<button class="chip ${r === appRegion ? 'on' : ''}" data-act="region" data-v="${r}">${r}</button>`).join('')}</div>
      ${cats.map((c) => {
        const list = D.apps.filter((a) => a.cat === c && keep(a.region));
        if (!list.length) return '';
        return `<section class="col"><h2 style="font-size:16px">${esc(c)}</h2><div class="list">${list.map((a) => `<a class="item" href="${esc(appLink(a.name))}" ${externalTarget(appLink(a.name))}>
          ${appIcon(a.name, 's')}<span class="grow"><span class="title">${esc(a.name)}</span><span class="sub" style="font-size:12px">${esc(a.desc)}</span></span><span class="tag ${a.region}">${a.region}</span></a>`).join('')}</div></section>`;
      }).join('')}
    </div>${tabs('kit')}`;
  }

  // ---------- 경비 ----------
  // v0.6.85 개인 여행 정산: PDF·공동 여행과 같은 계산(통화 최소 단위 정수, 나머지 1단위씩 배분)을 쓴다.
  // 이전에는 소수 계산 후 0.5 미만 차이를 버려 화면과 PDF 결과가 다를 수 있었다.
  function settle(t) {
    const r = window.travelSettlement(t.members.map((label, i) => ({ id: String(i), label })),
      t.expenses.map((x) => ({ payer: String(x.payer), amount: x.amount, currency: x.cur, participants: x.share?.map(String) })));
    return { moves: r.moves.map((m) => ({ from: m.fromLabel, to: m.toLabel, amt: m.amount, cur: m.currency })), totals: r.totals, warnings: r.warnings };
  }
  const cash = (n, cur) => Number(n).toLocaleString('ko-KR', { maximumFractionDigits: (window.travelCurrencyScale?.(cur) ?? 1) === 1 ? 0 : 2 });
  const curSym = (cur) => ({ KRW: '₩', JPY: '¥', USD: '$', EUR: '€', VND: '₫', THB: '฿', TWD: 'NT$', CNY: 'CN¥', HKD: 'HK$', SGD: 'S$', PHP: '₱', IDR: 'Rp ', GBP: '£', AUD: 'A$' }[cur] || cur + ' ');
  function vMoney() {
    const t = trip(); if (!t) return vNoTrip('money');
    const result = settle(t), moves = result.moves;
    return `<div class="screen feature-screen feature-money">
      <div class="between feature-heading active-heading" style="align-items:center">${art("money",44)}
        <div class="col" style="gap:4px"><h1>경비</h1><p class="sub">${esc(t.dest)} · ${t.members.length}명</p></div>
        <button class="btn primary sm" data-act="editExp">+ 지출 추가</button>
      </div>
      <section class="bluecard">
        <span style="font-size:12px;opacity:.85">총 지출 · 1인당</span>
        ${result.totals.length ? result.totals.map((x) => `<div class="between"><span class="big accent">${curSym(x.currency)}${cash(x.total, x.currency)}</span><b>${x.partial ? '' : curSym(x.currency) + cash(x.minimum, x.currency) + (x.minimum !== x.maximum ? ' ~ ' + cash(x.maximum, x.currency) : '')}</b></div>${x.partial ? `<span style="font-size:12px">${x.shares.map((p) => esc(p.label) + ' ' + curSym(x.currency) + cash(p.amount, x.currency)).join(' · ')}</span>` : ''}`).join('') : '<span class="big accent">0</span>'}
      </section>
      <section class="col"><h2>지출 내역</h2>
        ${t.expenses.length ? `<div class="list">${t.expenses.slice().reverse().map((e) => `<div class="item">
          <span class="grow"><span class="title">${esc(e.title)}</span><span class="sub" style="font-size:12px">${esc(t.members[e.payer] || '')} 결제${e.share?.length ? ' · 부담 ' + esc(e.share.map((i) => t.members[i] || '').join(', ')) : ''}</span></span>
          <b>${curSym(e.cur)}${cash(e.amount, e.cur)}</b><button class="link" data-act="editExp" data-v="${esc(e.id)}" aria-label="${esc(e.title)} 지출 수정">수정</button></div>`).join('')}</div>`
          : '<div class="card empty">쓴 돈을 적으면 누가 얼마 보낼지 계산해 드려요</div>'}
      </section>
      <a class="btn line claim-banner" href="shared.html?view=claims">${art("group",32)}<span>공동 여행 비용 청구 · 입금</span><span aria-hidden="true">›</span></a><button class="btn line" data-act="localReport">개인 여행 PDF 저장 · 공유</button>${!viewingArchive&&archivedTrips().length?pastLink('mine','지난 여행 경비 · 정산','완료한 여행 '+archivedTrips().length+'개 · 지난 여행에서 열기'):''}<section class="col"><div class="between"><h2>정산하기</h2><button class="link" data-act="names">이름 바꾸기</button></div>
        ${moves.length ? moves.map((m) => `<div class="card between" style="padding:12px 14px"><span><b>${esc(m.from)}</b> → <b>${esc(m.to)}</b></span><b style="color:var(--accent)">${curSym(m.cur)}${cash(m.amt, m.cur)}</b></div>`).join('')
          : `<div class="card empty">${t.expenses.length ? '모두 똑같이 냈어요. 보낼 돈이 없어요' : '아직 정산할 지출이 없어요'}</div>`}
      </section>
    </div>${tabs('money')}`;
  }

  // ---------- 마이 ----------
  function profilePhoto(value) {
    return typeof value === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value) ? value : '';
  }
  // v0.6.82 프로필 사진: 서버 Storage 경로가 있으면 그 사진(다른 기기에서도 같음), 없으면 이 기기에 있던 기존 사진.
  let myPhotos = null, myPhotoUrl = '', myPhotosReady = null, myPhotosAt = 0;
  function currentAvatar() { return myPhotos?.profile?.path ? myPhotoUrl : myPhotos?.profile_deleted ? '' : profilePhoto(store.profile?.photo); }
  async function refreshMyPhotos(client, epoch, uid, force = false) {
    const ps = window.travelPhotoStore;
    if (!ps || myPhotosReady === false || (!force && Date.now() - myPhotosAt < 300000)) return;
    try {
      let data = await ps.rpc(client, { action: 'me-get' });
      if (!force && data?.migration && !data.profile?.path && !data.profile_deleted && epoch === authEpoch && accountId === uid) {
        const local = profilePhoto(store.profile?.photo);
        try {
          const backup = await client.rpc('travel_personal_backup', { input: { action: 'get_trips' } });
          const remote = backup.data?.doc?.profile;
          const hasLocal = Object.hasOwn(store.profile || {}, 'photo');
          const remotePhoto = profilePhoto(remote?.photo);
          const source = hasLocal ? local : remotePhoto;
          const isCurrent = () => epoch === authEpoch && accountId === uid && profilePhoto(store.profile?.photo) === local;
          if (!backup.error && (!remote || !Object.hasOwn(remote, 'photo') || remotePhoto === source) && await ps.migratePersonal(client, uid, 'profile', source, isCurrent)) {
            data = await ps.rpc(client, { action: 'me-get' });
          }
        } catch { /* Original photo remains available. */ }
      }
      if (!force && data?.migration && !data.group_cover?.path && !data.group_cover_deleted) {
        const key = 'travel-my-groups-cover:' + uid;
        try {
          const source = localStorage.getItem(key);
          const isCurrent = () => epoch === authEpoch && accountId === uid && localStorage.getItem(key) === source;
          await ps.migratePersonal(client, uid, 'group-cover', source, isCurrent);
        } catch { /* Original photo remains available. */ }
      }
      const url = data?.profile?.path ? await ps.url(client, 'personal-photos', data.profile.path) : '';
      if (epoch !== authEpoch || accountId !== uid) return;
      myPhotos = data; myPhotoUrl = url; myPhotosReady = true; myPhotosAt = Date.now();
      $app.querySelectorAll('.journey-profile .profile-avatar-image').forEach(el => { el.innerHTML = avatar(currentAvatar()); });
    } catch (error) { if (error?.code === 'not_ready') myPhotosReady = false; }
  }
  function avatar(photo) {
    return photo ? `<img src="${esc(photo)}" alt="프로필 사진">` : svg('my', 25);
  }
  function asDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  function vMy() {
    const n = store.trips.length;
    const dom = store.trips.filter((t) => t.kind === 'home').length;
    return `<div class="screen feature-screen feature-my">
      ${inviteBanner}
      <div class="row account-profile journey-profile">
        <button class="profile-avatar" data-act="editProfile" aria-label="프로필 사진 편집">
          <span class="profile-avatar-image">${avatar(currentAvatar())}</span><span class="profile-camera">${svg('camera', 15)}</span>
        </button>
        <div class="col account-name"><h1>${esc((typeof store.profile?.name === 'string' && store.profile.name.trim()) || '여행자님')}</h1>
        <span class="sub">여행 ${n}번 · 국내 ${dom} · 해외 ${n - dom}</span></div>
        <button class="link" data-act="editProfile">프로필 편집</button>
      </div>
      <section class="col"><h2>계정</h2><div class="list">
        <a class="item my-link" href="account.html">${art("my",36)}<span class="title" data-account-link>로그인 · 내 계정</span></a>
        <a class="item" data-signup-link href="account.html?view=signup"><span class="title">회원가입</span></a>
        <a class="item" data-operator-link href="operator.html" ${operatorAccess?'':'hidden'}><span class="title">앱 운영 · 회원 권한</span></a>
        <a class="item recovery-my-link" data-recovery-link href="operator.html?requests=1" ${operatorAccess?'':'hidden'}><span class="grow"><span class="title">🙋 비밀번호 복구 요청</span><span class="sub" style="font-size:12px" data-recovery-count>${esc(recoveryText())}</span></span><span class="recovery-my-badge" data-recovery-badge ${recoveryCount?'':'hidden'}>${recoveryCount>99?'99+':recoveryCount||''}</span></a>
      </div></section>
      <section class="col"><h2>내 여행 목록</h2>
        <a class="btn line my-link" href="groups.html?alerts=1">${art("bell",36)}<span>모임 초대 알림 설정</span></a>
        ${activeTrips().length ? `<div class="list">${activeTrips().slice().reverse().map((t) => `<div class="item">
          <button class="grow" style="text-align:left" data-act="switch" data-v="${esc(t.id)}"><span class="title">${esc(t.dest)}${t.id === store.currentId ? ' <span class="current-trip small">· 지금 여행</span>' : ''}</span>
          <span class="sub" style="font-size:12px">${t.start ? esc(t.start.replace(/-/g, '.')) : '날짜 미정'} · ${t.people}명</span></button>
          <button class="link" data-act="editTrip" data-v="${esc(t.id)}" aria-label="${esc(t.dest)} 여행 편집">편집</button>
          <button class="small muted" style="padding:6px" data-act="delTrip" data-v="${esc(t.id)}" aria-label="${esc(t.dest)} 여행 휴지통으로 이동">삭제</button></div>`).join('')}</div>` : `<div class="card empty illustrated-empty">${art("archive",44)}<div>아직 여행이 없어요<small>지금 첫 여행을 만들어 보세요.</small></div></div>`}
        <button class="btn primary journey-create" data-act="start">${art("plus",32)}<span>새 여행 만들기</span></button>
        <a class="btn line archive-banner" href="#/past">${art("archive")}<span>지난 여행 · 나의 여행 ${archivedTrips().length}개<small>나의 여행 · 함께 여행 · 길동무 기록과 사진</small></span><span aria-hidden="true">›</span></a>
         <a class="btn line my-link" href="#/trash">${art("trash",36)}<span>여행 휴지통 (${trashedTrips().length})</span></a>
      </section>
      <section class="col"><h2>설정</h2>
        <div class="list">
          <div class="item"><span class="grow"><span class="title">화면 색상</span><span class="sub" data-theme-status>${themeStatus()}</span><span class="sub small" data-theme-hours>${esc(theme.hours)}</span></span><span data-theme-icon aria-hidden="true">${themeIcon()}</span></div>
          <button class="item" data-act="syncNow"><span class="grow"><span class="title">서버 자동 백업</span><span class="sub" style="font-size:12px" data-sync-status>${esc(syncText())}</span><span class="sub sync-photos" style="font-size:12px;white-space:pre-line" data-sync-photos ${photoText() ? '' : 'hidden'}>${esc(photoText())}</span></span></button>
          <button class="item" data-act="backup"><span class="grow"><span class="title">데이터 내보내기</span><span class="sub" style="font-size:12px">개인 여행을 백업 파일로 따로 보관</span></span></button>
          <button class="item" data-act="restore"><span class="grow"><span class="title">데이터 불러오기</span></span></button>
          <button class="item" data-act="reset"><span class="grow"><span class="title" style="color:var(--danger)">모든 데이터 지우기</span></span></button>
          <a class="item" href="device-check.html"><span class="grow"><span class="title">📋 이 기기 점검</span><span class="sub" style="font-size:12px">알림·사진·문자·저장이 이 휴대폰에서 되는지 확인</span></span></a>
          <button class="item" data-act="menuGuide"><span class="grow"><span class="title">내 여행 메뉴 안내</span><span class="sub" style="font-size:12px">나의 여행 · 함께 여행 · 길동무 · 지난 여행 차이</span></span></button>
          <a class="item" href="terms.html"><span class="grow"><span class="title">이용약관</span></span></a>
          <a class="item" href="privacy.html"><span class="grow"><span class="title">개인정보 처리방침</span><span class="sub" style="font-size:12px">수집 항목 · 보관 기간 · 서버 백업과 기기 저장</span></span></a>
        </div>
        <p class="small muted" style="text-align:center">${esc(D.appName)} · 버전 0.6.86 · <span data-sync-footer>${esc(syncFooter())}</span></p>
      </section>
    </div>${tabs('my')}`;
  }

  // v0.6.70: 지난 여행. 나의 여행(이 기기에 저장된 완료 여행) + 함께 여행·길동무(서버 기록, past-trips.js).
  const pastTab=()=>window.travelPastTrips.tabOf(new URLSearchParams(location.hash.split('?')[1]||'').get('tab'));
  const pastMine=t=>`<article class="card col past-card" data-past-kind="mine"><div class="between"><strong>${esc(t.dest)}</strong><span class="pill">여행 완료</span></div><span class="sub">${esc(dateRange(t))} · ${esc(t.people)}명</span><div class="past-links"><button class="btn line" data-act="openArchive" data-v="${esc(t.id)}">일정 · 준비물</button><button class="btn line" data-act="archiveMoney" data-v="${esc(t.id)}">경비 · 정산</button><button class="btn line" data-act="archivePDF" data-v="${esc(t.id)}">PDF 저장 · 공유</button><a class="btn line" href="#/diary">세줄일기 · 날짜별</a></div><div class="between past-owner"><button class="link" data-act="reopenArchive" data-v="${esc(t.id)}">여행 다시 시작</button><button class="link" data-act="delTrip" data-v="${esc(t.id)}">휴지통 이동</button></div></article>`;
  function vPast(forced){
    const P=window.travelPastTrips, tab=forced||pastTab(), show=k=>tab==='all'||tab===k;
    const day=t=>t.end||t.start||String(t.completedAt||'').slice(0,10);
    const mine=archivedTrips().slice().sort((a,b)=>day(b).localeCompare(day(a)));
    const data=pastOwner===accountId?pastServer:null;
    return `<div class="screen feature-screen feature-past">
      ${brand()}
      <header class="feature-heading"><span class="premium-icon">${art("archive",48)}</span><div><h1>지난 여행</h1><p class="sub">완료한 여행과 모임의 기록을 다시 열어 보세요.</p></div></header>
      ${tripNav('past')}
      <nav class="past-tabs" aria-label="지난 여행 분류">${P.TABS.map(([k,l])=>`<a href="#/past${k==='all'?'':'?tab='+k}"${k===tab?' aria-current="page"':''}>${l}</a>`).join('')}</nav>
      ${show('mine')?`<section class="col past-section" data-past-section="mine"><h2>나의 여행 <span class="sub">${mine.length}</span></h2>${mine.length?`<p class="small muted">개인 세줄일기는 여행별이 아니라 날짜별로 저장돼요. 세줄일기에서 여행 기간의 날짜를 골라 보세요.</p>${mine.map(pastMine).join('')}`:'<div class="card empty">아직 완료한 개인 여행이 없어요.</div>'}</section>`:''}
      ${show('shared')?`<section class="col past-section" data-past-section="shared"><h2>함께 여행</h2><div data-past-slot="shared">${P.sharedMarkup(data?.shared||null)}</div></section>`:''}
      ${show('groups')?`<section class="col past-section" data-past-section="groups"><h2>길동무</h2><div data-past-slot="groups">${P.groupsMarkup(data?.groups||null)}</div></section>`:''}
    </div>${tabs('trip')}`;
  }
  // 예전 주소(#/archive, 나의 여행 보관함)는 지난 여행의 나의 여행 분류로 연다.
  function vArchive(){return vPast('mine');}
  // 서버 기록은 계정별로 1분 동안 다시 쓰고, 다른 계정이나 로그아웃 뒤 도착한 응답은 버린다.
  let pastServer=null, pastOwner=null, pastAt=0, pastEpoch=0, pastLoading=null;
  function paintPast(){
    const P=window.travelPastTrips, data=pastOwner===accountId?pastServer:null;
    const shared=$app.querySelector('[data-past-slot="shared"]'), groups=$app.querySelector('[data-past-slot="groups"]');
    if(shared)shared.innerHTML=P.sharedMarkup(data?.shared||null);
    if(groups)groups.innerHTML=P.groupsMarkup(data?.groups||null);
  }
  function refreshPast(force=false){
    if(!memberSession||!accountId)return null;
    if(!force&&pastOwner===accountId&&Date.now()-pastAt<60000)return null;
    if(pastLoading)return pastLoading;
    const owner=accountId, epoch=pastEpoch, auth=authEpoch;
    pastLoading=(async()=>{
      let result;
      try{result=await window.travelPastTrips.load(await loadAccountClient());}
      catch{result={shared:{error:true},groups:{error:true}};}
      if(epoch!==pastEpoch||auth!==authEpoch||owner!==accountId||!memberSession)return;
      pastServer=result;pastOwner=owner;pastAt=Date.now();
      paintPast();
    })().finally(()=>{pastLoading=null;});
    return pastLoading;
  }
  async function pastAction(button){
    const P=window.travelPastTrips, action=button.dataset.pastReopen?'reopen':'trash', kind=button.dataset.pastReopen||button.dataset.pastTrash, id=button.dataset.id;
    if(!id||!confirm(P.prompts[action+':'+kind]))return;
    const owner=accountId;
    button.disabled=true;
    try{const message=await P.act(await loadAccountClient(),action,kind,id);if(owner!==accountId)return;toast(message);}
    catch(error){toast(error?.code==='42501'?'권한이 없거나 목록이 바뀌었어요':'변경하지 못했어요. 연결 상태를 확인해 주세요');}
    finally{button.disabled=false;}
    pastEpoch++;pastLoading=null;await refreshPast(true);
  }
  function vTrash() {
    const trips = trashedTrips();
    return `<div class="screen">
      <div class="between"><h1>여행 휴지통</h1><a class="link" href="#/my">내 여행 목록</a></div>
      ${trips.length ? `<form id="trip-trash" class="col">
        <div class="between card">
          <label class="row trash-check"><input type="checkbox" data-trash-all>전체 선택</label>
          <button class="btn sm outline trash-delete" type="submit" disabled>선택 영구 삭제</button>
        </div>
        <div class="list">${trips.slice().reverse().map((t) => `<div class="item">
          <label class="row trash-check">
            <input type="checkbox" name="trip" value="${esc(t.id)}" aria-label="${esc(t.dest)} 여행 선택">
            <span class="grow"><span class="title">${esc(t.dest)}</span>
              <span class="sub">${t.start ? esc(t.start.replace(/-/g, '.')) : '날짜 미정'} · ${esc(t.people)}명</span></span>
          </label>
          <button class="link" type="button" data-act="restoreTrip" data-v="${esc(t.id)}" aria-label="${esc(t.dest)} 여행 복원">복원</button>
        </div>`).join('')}</div>
      </form>` : '<div class="card empty">휴지통이 비어 있어요</div>'}
    </div>${tabs('my')}`;
  }

  // ---------- 입력 창 ----------
  function sheet(html, onSubmit) {
    const bg = document.createElement('div'); bg.className = 'sheet-bg';
    bg.innerHTML = `<form class="sheet" role="dialog" aria-modal="true">${html}
      <div class="grid2"><button type="button" class="btn ghost" data-close>취소</button><button class="btn primary">저장</button></div></form>`;
    document.body.appendChild(bg);
    const form = bg.querySelector('form');
    const previousFocus = document.activeElement;
    const close = () => { bg.remove(); if (previousFocus?.isConnected) previousFocus.focus(); };
    form.setAttribute('aria-label', form.querySelector('h2').textContent);
    bg.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    bg.addEventListener('click', (e) => { if (e.target === bg || e.target.hasAttribute('data-close')) close(); });
    let saving = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (saving) return;
      saving = true;
      try { if (await onSubmit(new FormData(form)) !== false) close(); }
      finally { saving = false; }
    });
    const first = form.querySelector('input:not([hidden])'); if (first) setTimeout(() => first.focus(), 50);
    return form;
  }

  function editList(title, labels, onSave) {
    sheet(`<h2>${title}</h2><label class="field">한 줄에 항목 하나씩<textarea class="input" rows="7" name="items" maxlength="2500">${esc(labels.join('\n'))}</textarea></label>`, (f) => {
      const list = [...new Set(f.get('items').split(/\r?\n/).map((item) => item.trim()).filter(Boolean))];
      onSave(list);
      save(); render();
    });
  }

  let accountClient;
  function loadAccountClient() {
    if (window.travelAuth) return Promise.resolve(window.travelAuth);
    if (!accountClient) {
      const script = (src) => new Promise((resolve, reject) => {
        const node = document.createElement('script');
        node.src = src;
        node.onload = resolve;
        node.onerror = reject;
        document.head.append(node);
      });
      accountClient = script('supabase-2.120.0.js').then(() => script('auth-client.js?v=0.6.7'))
        .then(() => window.travelAuth).catch((error) => { accountClient = null; throw error; });
    }
    return accountClient;
  }

  let inviteCount = 0;
  let tripInviteCount = 0; // v0.6.67: 받은 함께 여행 앱 초대(travel_trip_direct_invite inbox)
  let inviteRequest = false;
  // v0.6.54: 홈의 '함께 여행 중' 한 줄. 기존 조회 함수만 쓰고, 2분에 한 번만 새로 읽는다.
  let sharedNow = null, sharedNowAt = 0, sharedNowOwner = null;
  const audienceLabel = { family: '가족여행', friends: '친구여행' };
  function showSharedNow() {
    $app.querySelectorAll('[data-shared-now]').forEach(slot=>{
      const trip = sharedNowOwner===accountId ? sharedNow?.first : null;
      slot.hidden = !trip;
      slot.innerHTML = trip ? `<a class="btn line archive-banner shared-now" href="shared.html?trip=${encodeURIComponent(trip.id)}">${art("group")}<span>함께 여행 중 · ${esc(trip.title)}<small>${esc([audienceLabel[trip.audience], sharedNow.count>1 ? `진행 중인 함께 여행 ${sharedNow.count}개` : ''].filter(Boolean).join(' · ') || '일정 · 경비 정산 · 기록')}</small></span><span aria-hidden="true">›</span></a>` : '';
    });
  }
  async function refreshSharedNow(client, epoch, userId) {
    if (Date.now() - sharedNowAt < 120000 && sharedNowOwner === userId) return;
    sharedNowAt = Date.now();
    try {
      const [list, states] = await Promise.all([
        client.rpc('travel_shared_action', { input: { action: 'list' } }),
        client.rpc('travel_trip_completion', { input: { action: 'list' } })
      ]);
      if (epoch !== authEpoch || accountId !== userId) return;
      if (list.error || !Array.isArray(list.data)) { sharedNow = null; sharedNowOwner = userId; showSharedNow(); return; }
      const st = states.error ? {} : (states.data || {});
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
      const ongoing = list.data.filter(t => t && t.id && Object.hasOwn(t,'room') && !t.room && t.audience === 'family' && !(st[t.id]?.completed_at || (st[t.id]?.planned_end && st[t.id].planned_end < today)));
      sharedNow = ongoing.length ? { count: ongoing.length, first: { id: String(ongoing[0].id), title: String(ongoing[0].title || '함께 여행'), audience: ongoing[0].audience } } : null;
      sharedNowOwner = userId;
      showSharedNow();
    } catch { sharedNowAt = 0; }
  }

  function showInviteCount() {
    $app.querySelectorAll('[data-invite-dot]').forEach(dot=>{dot.hidden=!inviteCount;dot.textContent=inviteCount?String(inviteCount):'';});
    $app.querySelectorAll('[data-trip-invite-dot]').forEach(dot=>{dot.hidden=!tripInviteCount;dot.textContent=tripInviteCount?String(tripInviteCount):'';});
    const area = $app.querySelector('[data-invite-banner]');
    if (!area) return;
    const total = inviteCount + tripInviteCount;
    area.hidden = !total;
    if (!total) return;
    const link = area.querySelector('a');
    link.href = tripInviteCount ? 'shared.html?inbox=1' : 'groups.html?inbox=1';
    link.textContent = tripInviteCount && inviteCount ? '받은 초대 ' + total + '건 · 여행 ' + tripInviteCount + ' · 모임 ' + inviteCount
      : tripInviteCount ? '받은 여행 초대 ' + tripInviteCount + '건' : '받은 모임 초대 ' + inviteCount + '건';
  }

  function clearMember() {
    authEpoch++;
    stopSync();
    const changed=memberSession || !authReady;
    diary.mount(null);
    memberSession=false; authReady=true; accountId=null; operatorAccess=false; recoveryCount=null; inviteCount=0; tripInviteCount=0; operatorCheckedAt=0; inviteConsentAsked=false; termsAsked=false;
    myPhotos=null; myPhotoUrl=''; myPhotosReady=null; myPhotosAt=0;
    sharedNow=null; sharedNowAt=0; sharedNowOwner=null; pastServer=null; pastOwner=null; pastAt=0; pastEpoch++;
    store={trips:[],currentId:null}; viewingArchive=null; draft=null;
    document.querySelector('.sheet-bg')?.remove();
    if(changed) { history.replaceState(history.state,'','#/welcome'); render(); }
  }
  async function refreshInviteCount() {
    if (inviteRequest || document.hidden) return;
    let storedSession;
    try { storedSession=localStorage.getItem('travel-account-v3'); } catch {}
    if(!storedSession){clearMember();return;}
    inviteRequest=true;
    const epoch=authEpoch;
    try {
      const client=await loadAccountClient();
      const verified=await client.auth.getUser();
      if(epoch!==authEpoch || localStorage.getItem('travel-account-v3')===null)return;
      const user=verified.data?.user;
      if(verified.error || !user || user.is_anonymous){clearMember();return;}
      const changed=!memberSession || accountId!==user.id;
      const firstSession=!memberSession && accountId===null;
      if(changed){
        stopSync();
        accountId=user.id; memberSession=true; authReady=true; operatorAccess=false; recoveryCount=null; termsAsked=false;
        myPhotos=null; myPhotoUrl=''; myPhotosReady=null; myPhotosAt=0;
        store=load(); viewingArchive=null; draft=null;
        diary=makeDiary(accountId);
        const requested=location.hash.slice(1);
        if(!(firstSession && requested!=='/welcome' && Object.hasOwn(routes, requested.split('?')[0])))history.replaceState(history.state,'','#/home');
        render();
      }
      authReady=true; // also confirms a session that was shown optimistically at start-up
      // operator status only decides whether the 운영 link shows (the server checks every operator action),
      // so it is re-read every 5 minutes or on a new session instead of on every 15-second check.
      if(changed||Date.now()-operatorCheckedAt>300000){
        const status=await client.rpc('travel_operator',{action:'status'});
        if(epoch!==authEpoch || accountId!==user.id)return;
        operatorAccess=!status.error && status.data?.operator===true;operatorCheckedAt=Date.now();
      }
      const operatorLink=$app.querySelector('[data-operator-link]');if(operatorLink)operatorLink.hidden=!operatorAccess;
      if(operatorAccess){const pending=await client.rpc('travel_password_recovery',{input:{action:'pending'}}).then(r=>r,()=>({error:true}));
        if(epoch!==authEpoch || accountId!==user.id)return;recoveryCount=!pending.error&&Number.isInteger(pending.data?.count)?pending.data.count:null;}
      else recoveryCount=null;
      showRecoveryCount();
      // Legacy records lack an owner. Only the verified operator may explicitly claim them.
      if(operatorAccess && !localStorage.getItem(accountKey()) && !localStorage.getItem(LEGACY_KEY+':migration-reviewed:'+accountId) && localStorage.getItem(LEGACY_KEY)){
        localStorage.setItem(LEGACY_KEY+':migration-reviewed:'+accountId,'yes');
        if(confirm('이 기기에 이전 버전의 개인 여행 기록이 있습니다. 현재 운영자 계정에 복사하시겠어요? 원본은 삭제하지 않습니다.')){
          const old=JSON.parse(localStorage.getItem(LEGACY_KEY));
          if(Array.isArray(old?.trips)){save(old);render();}
        }
      }
      const [result,tripResult]=await Promise.all([client.rpc('travel_member_directory',{input:{action:'inbox'}}),
        client.rpc('travel_trip_direct_invite',{input:{action:'inbox'}}).then(r=>r,()=>({error:true}))]);
      if(epoch===authEpoch && accountId===user.id){inviteCount=!result.error&&Array.isArray(result.data)?result.data.length:0;
        tripInviteCount=!tripResult.error&&Array.isArray(tripResult.data)?tripResult.data.length:0;showInviteCount();showMemberSession();void refreshSharedNow(client,epoch,user.id);}
      if(epoch===authEpoch && accountId===user.id)void askInviteConsent(client,epoch,user.id);
      if(epoch===authEpoch && accountId===user.id)askTerms(client,epoch,user);
      if(epoch===authEpoch && accountId===user.id){if(syncId!==user.id)startSync(user.id);void sync?.tick();}
      if(epoch===authEpoch && accountId===user.id)void refreshMyPhotos(client,epoch,user.id);
    }catch{clearMember();}
    finally{inviteRequest=false;}
  }
  // v0.6.58: 기존 회원에게 회원 검색·문자 초대 동의를 한 번만 묻는다. 서버가 답한 시각(answered)을 알려 줄 때만
  // (v0.6.58 SQL 적용 후) 묻고, 답하면 서버에 시각이 남아 다른 기기에서도 다시 묻지 않는다. 초대할 때는 묻지 않는다.
  let inviteConsentAsked=false;
  async function askInviteConsent(client,epoch,uid){
    if(inviteConsentAsked)return;
    inviteConsentAsked=true;
    let state;
    try{const r=await client.rpc('travel_invite_contact_consent',{input:{action:'get'}});if(r.error)return;state=r.data;}catch{return;}
    if(!state||typeof state.answered!=='boolean'||state.answered)return;
    const open=()=>{
      if(epoch!==authEpoch||accountId!==uid||!memberSession)return;
      if(document.querySelector('.sheet-bg')||location.hash==='#/welcome'||document.hidden){setTimeout(open,4000);return;}
      const bg=document.createElement('div');bg.className='sheet-bg';
      bg.innerHTML=`<div class="sheet consent-sheet" role="dialog" aria-modal="true" aria-labelledby="invite-consent-title">
        <h2 id="invite-consent-title">회원 검색·문자 초대 동의 안내</h2>
        <p>가입 때 등록한 번호로 문자 초대를 받을지 한 번만 선택해 주세요. 동의하지 않아도 앱을 이용할 수 있어요.</p>
        <ul class="consent-list">
          <li>다른 회원이 내 <b>실명·닉네임·휴대폰 번호</b>로 나를 찾아 여행·모임에 초대할 수 있어요.</li>
          <li>나를 찾아 초대하는 여행장·모임장의 <b>문자 앱 받는 사람에 내 휴대폰 번호가 자동으로 들어가요</b>. 초대자는 문자 앱에서 번호를 볼 수 있어요.</li>
          <li>번호는 초대 문자에만 쓰이고, 한 사람이 받는 초대 문자 준비는 하루 5번까지로 제한돼요.</li>
          <li>동의하지 않아도 앱은 그대로 쓸 수 있어요. 마이 › 프로필 편집에서 언제든 바꿀 수 있어요.</li>
        </ul>
        <div class="grid2"><button type="button" class="btn ghost" data-consent="no">문자 초대 미동의</button><button type="button" class="btn primary" data-consent="yes">검색·문자 초대 동의</button></div>
      </div>`;
      document.body.appendChild(bg);
      bg.querySelector('.consent-sheet').setAttribute('tabindex','-1');bg.querySelector('.consent-sheet').focus();
      bg.addEventListener('click',async e=>{
        const b=e.target.closest('[data-consent]');if(!b)return;
        const yes=b.dataset.consent==='yes';
        bg.querySelectorAll('button').forEach(x=>x.disabled=true);
        const input=yes?{action:'set',allow:true,searchable:true}:{action:'set',allow:false,searchable:!!state.searchable};
        let r;try{r=await client.rpc('travel_invite_contact_consent',{input});}catch{r={error:true};}
        if(epoch!==authEpoch||accountId!==uid){bg.remove();return;}
        if(r.error||r.data?.answered!==true){bg.querySelectorAll('button').forEach(x=>x.disabled=false);toast('초대 설정을 저장하지 못했어요. 다시 선택해 주세요');return;}
        bg.remove();
        toast(yes?'회원 검색·문자 초대에 동의했어요':'문자 초대에 동의하지 않았어요. 마이에서 언제든 바꿀 수 있어요');
      });
    };
    open();
  }
  // v0.6.71: 이용약관·개인정보 처리방침 시행 안내. 동의한 판이 지금 판과 다른 회원(기존 회원)에게 한 번 묻고, 계정 정보에 판과 시각을 남긴다.
  const TERMS_VERSION='2026-12';
  let termsAsked=false;
  function askTerms(client,epoch,user){
    if(termsAsked||user?.user_metadata?.travel_terms_version===TERMS_VERSION)return;
    termsAsked=true;
    const uid=user.id;
    const open=()=>{
      if(epoch!==authEpoch||accountId!==uid||!memberSession)return;
      if(document.querySelector('.sheet-bg')||location.hash==='#/welcome'||document.hidden){setTimeout(open,4000);return;}
      const bg=document.createElement('div');bg.className='sheet-bg';
      bg.innerHTML=`<div class="sheet consent-sheet" role="dialog" aria-modal="true" aria-labelledby="terms-title" tabindex="-1">
        <h2 id="terms-title">이용약관 · 개인정보 처리방침 안내</h2>
        <p>이청(以聽) Trip의 이용약관과 개인정보 처리방침을 마련했어요. 수집하는 정보, 보관 기간, 이 기기에만 저장되는 기록, 문자 초대 번호 사용 방식을 정리했어요.</p>
        <div class="grid2 terms-links"><a class="btn line" href="terms.html">이용약관</a><a class="btn line" href="privacy.html">처리방침</a></div>
        <p class="small muted">동의하지 않으면 마이 › 로그인 · 내 계정에서 언제든 탈퇴할 수 있어요.</p>
        <div class="grid2"><a class="btn ghost" href="account.html">내 계정 보기</a><button type="button" class="btn primary" data-terms-agree>동의하고 계속하기</button></div>
      </div>`;
      document.body.appendChild(bg);bg.querySelector('.consent-sheet').focus();
      bg.addEventListener('click',async e=>{
        const b=e.target.closest('[data-terms-agree]');if(!b)return;
        b.disabled=true;
        let r;try{r=await client.auth.updateUser({data:{travel_terms_version:TERMS_VERSION,travel_terms_agreed_at:new Date().toISOString()}});}catch{r={error:true};}
        if(epoch!==authEpoch||accountId!==uid){bg.remove();return;}
        if(r.error){b.disabled=false;toast('동의를 저장하지 못했어요. 다시 눌러 주세요');return;}
        bg.remove();toast('이용약관과 개인정보 처리방침에 동의했어요');
      });
    };
    open();
  }
  function checkAuth(){
    if(!localStorage.getItem('travel-account-v3'))clearMember();
    else void refreshInviteCount();
  }
  window.addEventListener('pageshow',checkAuth);
  window.addEventListener('online',checkAuth);
  window.addEventListener('focus',checkAuth);
  window.addEventListener('storage',event=>{if(event.key==='travel-account-v3'||event.key===null){clearMember();checkAuth();}});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkAuth();else void sync?.flush();});
  window.addEventListener('pagehide',()=>{void sync?.flush();});
  setInterval(checkAuth,15000);

  // ---------- 동작 ----------
  const actions = {
    finishTrip(){const t=trip();if(!t||t.completedAt||!confirm('여행을 마무리하고 지난 여행에 저장할까요? 경비와 일기는 계속 이용할 수 있어요.'))return;if(save({...store,trips:store.trips.map(x=>x.id===t.id?{...x,completedAt:new Date().toISOString()}:x),currentId:null})){viewingArchive=null;reconcileTrips();go('#/past?tab=mine');}},
    openArchive(id){if(!archivedTrips().some(t=>t.id===id))return;tripDay=0;go('#/trip?archive='+encodeURIComponent(id),true);},
    archiveMoney(id){if(!archivedTrips().some(t=>t.id===id))return;go('#/money?archive='+encodeURIComponent(id),true);},
    archivePDF(id){if(!archivedTrips().some(t=>t.id===id))return;viewingArchive=id;try{actions.localReport();}finally{viewingArchive=null;}},
    reopenArchive(id){const t=archivedTrips().find(x=>x.id===id);if(!t)return;if(!confirm('진행 중인 여행으로 되돌릴까요? 종료일이 지난 여행은 종료일을 수정할 때까지 자동 보관하지 않아요.'))return;if(save({...store,trips:store.trips.map(x=>x.id===id?{...x,completedAt:null,manualReopen:true}:x),currentId:id})){viewingArchive=null;go('#/home');}},

    localReport() {
      const t=trip();if(!t){toast('개인 여행을 먼저 선택해 주세요');return;}
      const date=(d)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
      const items=Object.entries(t.plan||{}).flatMap(([offset,plans])=>{const d=parseDate(t.start);if(d)d.setDate(d.getDate()+Number(offset));return plans.map(p=>({kind:'plan',day:d?date(d):'',at_time:p.time,name:[p.place,p.memo].filter(Boolean).join(' · ')}));});
      const members=t.members.map((label,i)=>({id:String(i),label}));
      const expenses={members,expenses:t.expenses.map(x=>({payer:String(x.payer),payer_label:t.members[x.payer],title:x.title,amount:x.amount,currency:x.cur,participants:x.share?.map(String)}))};
      const rpc=async(action,{day})=>{const entry=await diary.readReportEntry(day);return {lines:(entry?.lines||[]).map(line=>({name:entry.place||'개인 일기',line})),photo:entry?.photo?await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(entry.photo);}):''};};
      window.travelReport({rpc,view:{title:t.dest,items,start:t.start,end:t.end},day:t.start||date(today()),expenses,say:toast,personal:true});
    },
    editProfile() {
      const profile = store.profile || {};
      let photo = currentAvatar(), processing = false, photoChanged = false;
      let client, memberProfile, smsConsent = null, consentAnswered = false;
      let loadingMember = true;
      const form = sheet(`<h2>프로필 편집</h2>
        <div class="profile-avatar-image profile-preview">${avatar(photo)}</div>
        <div class="grid2 photo-controls">
          <button class="btn line" type="button" data-source="camera">${svg('camera', 19)} 사진 촬영</button>
          <button class="btn line" type="button" data-source="library">사진 보관함</button>
        </div>
        <input type="file" name="camera" accept="image/*" capture="user" hidden>
        <input type="file" name="library" accept="image/*" hidden>
        <button class="btn ghost" type="button" data-remove-photo ${photo ? '' : 'hidden'}>프로필 사진 빼기</button>
        <label class="field">닉네임<input class="input" name="name" maxlength="30" value="${esc(profile.name)}" placeholder="여행자님"></label>
        <div data-member-profile><p class="small muted">회원 프로필을 확인하고 있어요.</p></div>`, async (f) => {
        if (processing || loadingMember) return false;
        const name = f.get('name').trim();
        const realName = f.get('real-name')?.trim();
        let nextPhoto = profile.photo;
        if (photoChanged) {
          nextPhoto = photo;
          // v0.6.82: 로그인했고 서버가 준비돼 있으면 Storage에 올리고 경로를 기록(성공해야 바뀜). 기기에는 사진 원본을 두지 않는다.
          const ps = window.travelPhotoStore;
          if (ps && myPhotosReady && client && accountId) {
            try {
              if (photo) { const path = await ps.upload(client, 'personal-photos', accountId + '/profile', photo); await ps.rpc(client, { action: 'me-set', kind: 'profile', path }); }
              else await ps.rpc(client, { action: 'me-delete', kind: 'profile' });
              nextPhoto = '';
              await refreshMyPhotos(client, authEpoch, accountId, true);
            } catch { toast('프로필 사진을 저장하지 못했어요. 기존 사진은 그대로예요'); return false; }
          }
        }
        const next = { ...profile, name, photo: nextPhoto };
        if (memberProfile) {
          if (name && name.length < 2) { toast('닉네임은 두 글자 이상 입력해 주세요'); return false; }
          const result = await client.rpc('travel_member_directory', { input: { action:'update', name:realName,
            nickname:name, searchable:f.has('searchable') } });
          if (result.error) {
            toast(result.error.code === '23505' ? '이미 사용 중인 닉네임이에요' : '회원 프로필을 저장하지 못했어요');
            return false;
          }
          if (smsConsent !== null && (f.has('sms_invitable') !== smsConsent || !consentAnswered)) {
            const consent = await client.rpc('travel_invite_contact_consent', { input: { action:'set', allow:f.has('sms_invitable'), searchable:f.has('searchable') } });
            if (consent.error) { toast('문자 초대 동의를 저장하지 못했어요. 다시 시도해 주세요'); return false; }
            inviteConsentAsked = true;
          }
        }
        if (!save({ ...store, profile: next })) return false;
        toast('프로필을 저장했어요');
        render();
      });
      const memberFields = form.querySelector('[data-member-profile]');
      const nickname = form.elements.namedItem('name');
      const loadMemberProfile = async () => {
        const authStorageKey = 'travel-account-v3';
        if (!localStorage.getItem(authStorageKey)) {
          memberFields.innerHTML = '<p class="small muted">로그인하면 모임 검색에 사용할 닉네임을 등록할 수 있어요.</p>';
          return;
        }
        client = await loadAccountClient();
        const session = await client.auth.getSession();
        if (!session.data.session) {
          memberFields.innerHTML = '<a class="link" href="account.html">로그인하고 모임 검색 설정하기</a>';
          return;
        }
        const result = await client.rpc('travel_member_directory', { input: { action:'profile' } });
        if (result.error) throw result.error;
        memberProfile = result.data;
        let consent = null;
        try { consent = await client.rpc('travel_invite_contact_consent', { input: { action:'get' } }); } catch {}
        smsConsent = consent && !consent.error && typeof consent.data?.sms_invitable === 'boolean' ? consent.data.sms_invitable : null;
        consentAnswered = consent?.data?.answered === true;
        if (nickname.value === (profile.name || '') && memberProfile.nickname) nickname.value = memberProfile.nickname;
        memberFields.innerHTML = `${memberProfile.name ? '' : '<label class="field">성명<input class="input" name="real-name" autocomplete="name" minlength="2" maxlength="40" required></label>'}
          <label class="row consent-row"><input type="checkbox" name="searchable" ${memberProfile.searchable ? 'checked' : ''}>회원 검색 허용 (선택) · 다른 회원이 내 실명·닉네임·휴대폰 번호로 나를 찾아 여행·모임에 초대할 수 있어요</label>
          ${smsConsent === null ? '' : `<label class="row consent-row"><input type="checkbox" name="sms_invitable" ${smsConsent ? 'checked' : ''}>문자 초대 번호 사용 동의 (선택) · 나를 찾아 초대하는 여행장·모임장의 문자 앱 받는 사람에 내 휴대폰 번호가 자동으로 들어가요</label>`}
          <p class="small muted">앱 화면에는 가린 번호(010-****-1234)만 보이고, 번호는 초대 문자에만 쓰여요. 두 항목에 모두 동의해야 초대 문자를 바로 받을 수 있어요.</p>`;
      };
      void loadMemberProfile().catch(() => {
        memberFields.innerHTML = '<a class="link" href="account.html">내 계정에서 회원 프로필 확인</a>';
      }).finally(() => { loadingMember = false; });
      const preview = form.querySelector('.profile-preview');
      const remove = form.querySelector('[data-remove-photo]');
      function refreshPhoto() { preview.innerHTML = avatar(photo); remove.hidden = !photo; }
      form.querySelectorAll('[data-source]').forEach((button) => {
        button.addEventListener('click', () => { if (!processing) form.elements[button.dataset.source].click(); });
      });
      remove.addEventListener('click', () => { if (!processing) { photo = ''; photoChanged = true; refreshPhoto(); } });
      form.addEventListener('change', async (event) => {
        const file = event.target.files?.[0];
        if (!file || processing) return;
        const submit = form.querySelector('button:not([type])');
        processing = submit.disabled = true;
        try { photo = await asDataURL(await window.scaleTravelPhoto(file, 360)); photoChanged = true; refreshPhoto(); }
        catch (error) { if (form.isConnected) toast('사진을 열지 못했어요. 다른 사진을 골라 주세요'); }
        finally { event.target.value = ''; processing = submit.disabled = false; }
      });
    },
    editTrip(v) {
      const t = v ? store.trips.find((item) => item.id === v) : trip();
      if (!t) return;
      sheet(`<h2>여행 편집</h2>
        <label class="field">여행지<input class="input" name="dest" maxlength="80" value="${esc(t.dest)}" required></label>
        <div class="grid2"><label class="field">가는 날<input class="input" type="date" name="start" value="${esc(t.start)}"></label>
        <label class="field">오는 날<input class="input" type="date" name="end" value="${esc(t.end)}"></label></div>
        <label class="field">일행 인원<input class="input" type="number" name="people" min="1" max="20" value="${t.people}" required></label>`, (f) => {
        const dest = f.get('dest').trim(), start = f.get('start'), end = f.get('end'), people = Number(f.get('people'));
        if (!dest) { toast('여행지를 입력해 주세요'); return false; }
        if (start && end && end < start) { toast('오는 날을 가는 날 이후로 정해 주세요'); return false; }
        const candidate = { start, end };
        const hiddenPlan = Object.entries(t.plan).some(([day, entries]) => Number(day) >= dayCount(candidate) && entries.length);
        if (hiddenPlan) { toast('기간 밖 일정이 있어요. 먼저 일정을 다른 날로 옮겨 주세요'); return false; }
        if (t.expenses.some((entry) => entry.payer >= people || entry.share?.some((i) => i >= people))) { toast('줄이려는 일행의 지출이나 부담 내역이 있어요. 먼저 결제자·부담자를 바꿔 주세요'); return false; }
        const members = Array.from({ length: people }, (_, index) => t.members[index] || `일행${index}`);
        Object.assign(t, { dest, start, end, people, members, manualReopen:false });
        save(); render();
      });
    },
    editTodos() {
      const t = trip(), { st, list } = todosFor(t);
      editList('할 일 편집', list.map(([label]) => label), (labels) => {
        const known = new Map([...D.todos[st][t.kind === 'home' ? 'home' : 'abroad'], ...list].map((item) => [item[0], item]));
        t.todoLists ??= {};
        t.todoLists[st] = labels.map((label) => known.get(label) || [label, '', '']);
      });
    },
    editPack() {
      const t = trip();
      editList('준비물 편집', packList(t).map(([label]) => label), (labels) => { t.packList = labels; });
    },
    editContact(v) {
      const t = trip();
      const contacts = t.contacts || [];
      const old = contacts.find((contact) => contact.id === v);
      const contact = old || {};
      sheet(`<h2>${old ? '연락처와 링크 수정' : '연락처와 링크 추가'}</h2>
        <label class="field">이름<input class="input" name="name" maxlength="80" value="${esc(contact.name)}" required></label>
        <label class="field">지도에서 찾을 장소<input class="input" name="destination" maxlength="160" value="${esc(contact.destination)}"></label>
        <label class="field">웹사이트 주소<input class="input" name="website" inputmode="url" maxlength="1000" value="${esc(contact.website)}"></label>
        <label class="field">전화번호<input class="input" name="phone" type="tel" maxlength="36" value="${esc(contact.phone)}"></label>
        ${old ? `<button class="btn danger" type="button" data-act="delContact" data-v="${esc(old.id)}">연락처 삭제</button>` : ''}`, (f) => {
        const name = f.get('name').trim(), destination = f.get('destination').trim(), website = f.get('website').trim(), phone = f.get('phone').trim();
        if (!name || !(destination || website || phone)) { toast('이름과 지도·웹사이트·전화번호 중 하나를 입력해 주세요'); return false; }
        if (website && !websiteURL(website)) { toast('웹사이트 주소를 확인해 주세요'); return false; }
        if (phone && !telephoneURL(phone)) { toast('전화번호를 확인해 주세요'); return false; }
        const updated = { id: old?.id || uid(), name, destination, website, phone };
        t.contacts = old ? contacts.map((item) => item.id === old.id ? updated : item) : [...contacts, updated];
        save(); render();
      });
    },
    delContact(v) {
      if (!confirm('이 연락처를 지울까요?')) return;
      const t = trip();
      t.contacts = (t.contacts || []).filter((item) => item.id !== v);
      document.querySelector('.sheet-bg')?.remove();
      save(); render();
    },
    start() { newDraft(); go('#/start/place'); },
    openPacking(){go('#/trip?tab=pack');},
    openPlan(v) { go('#/trip?tab=plan&day='+encodeURIComponent(v)); },
    kind(v) { draft.kind = v; const p = D.places[v][0]; draft.dest = p.name; draft.country = p.country; render(); },
    pick(v) { const p = D.places[draft.kind].find((x) => x.name === v); draft.dest = p.name; draft.country = p.country; render(); },
    toWhen() {
      const typed = (document.getElementById('destInput') || {}).value;
      if (typed && typed.trim()) { draft.dest = typed.trim(); draft.country = draft.kind === 'home' ? 'korea' : (matchCountry(draft.dest) || 'other'); }
      if (!draft.dest) return toast('여행지를 골라 주세요');
      go('#/start/when');
    },
    people(v) { draft.people = Math.min(20, Math.max(1, draft.people + Number(v))); if(draft.people>1)delete draft.who['혼자 여행']; keepDates(); render(); },
    draftWho(v) { const on=!draft.who[v]; if(v==='혼자 여행'&&on){draft.who={'혼자 여행':true};draft.people=1;}else{draft.who[v]=on;if(on){delete draft.who['혼자 여행'];if(draft.people===1)draft.people=2;}} keepDates(); render(); },
    create() {
      viewingArchive=null;
      keepDates();
      if (draft.start && draft.end && draft.end < draft.start) return toast('오는 날이 가는 날보다 빨라요');
      const t = {
        id: uid(), dest: draft.dest, country: draft.country, kind: draft.kind, start: draft.start, end: draft.end,
        people: draft.people, who: { ...draft.who },
        members: Array.from({ length: draft.people }, (_, i) => (i === 0 ? '나' : '일행' + i)),
        todosDone: {}, plan: {}, packDone: {}, packExtra: [], expenses: []
      };
      store.trips.push(t); store.currentId = t.id; save(); draft = null; tripDay = 0;
      toast('여행을 만들었어요'); tripTab='plan'; go('#/trip');
    },
    todo(v) { const t = trip(), st = stageOf(t); t.todosDone[st] = t.todosDone[st] || {}; t.todosDone[st][v] = !t.todosDone[st][v]; save(); render(); },
    tripWho(v) { const t = trip(); t.who[v] = !t.who[v]; save(); render(); },
    tripTab(v) { const q=new URLSearchParams(location.hash.split('?')[1]||'');q.set('tab',v);go('#/trip?'+q.toString(),true); },
    day(v) { const q=new URLSearchParams(location.hash.split('?')[1]||'');q.set('day',String(v));go('#/trip?'+q.toString(),true); },
    pack(v) { const t = trip(); t.packDone=t.packDone||{}; t.packDone[v] = !t.packDone[v]; save(); render(); },
    togglePlan(v) {
      const p = (trip().plan[tripDay] || []).find((item) => item.id === v);
      if (!p) return;
      p.done = !p.done;
      save(); render();
    },
    editPlan(v) {
      const t = trip(), day = tripDay;
      const entries = t.plan[day] || [];
      const entry = entries.find((p) => p.id === v);
      const p = entry || {};
      sheet(`<h2>${entry ? '일정 수정' : '일정 추가'}</h2>
        ${dayCount(t) > 1 ? `<label class="field">일정 날짜<select class="input" name="day">${Array.from({ length: dayCount(t) }, (_, i) => `<option value="${i}" ${i === day ? 'selected' : ''}>${esc(dayLabel(t, i))}</option>`).join('')}</select></label>` : ''}
        <label class="field">일정 이름<input class="input" name="place" maxlength="80" value="${esc(p.place)}" required placeholder="예: 서울역 KTX 탑승"></label>
        <div class="grid2 time-fields">
          <label class="field">시작 시간<input class="input" type="time" name="time" value="${esc(p.time)}"></label>
          <label class="field">종료 시간<input class="input" type="time" name="end" value="${esc(p.end)}"></label>
        </div>
        <label class="field">지도에서 찾을 장소<input class="input" name="destination" maxlength="160" value="${esc(p.destination)}" placeholder="예: 서울역 KTX"></label>
        <label class="field">웹사이트 주소<input class="input" name="website" inputmode="url" maxlength="1000" value="${esc(p.website)}" placeholder="https://"></label>
        <label class="field">전화번호<input class="input" type="tel" name="phone" maxlength="36" value="${esc(p.phone)}" placeholder="예: 02-123-4567"></label>
        <label class="field">메모<textarea class="input" name="memo" maxlength="500" rows="3">${esc(p.memo)}</textarea></label>
        ${entry ? `<button type="button" class="btn danger" data-act="delPlan" data-v="${esc(p.id)}">일정 삭제</button>` : ''}`, (f) => {
        const place = f.get('place').trim(), time = f.get('time'), end = f.get('end');
        if (!place) { toast('일정 이름을 입력해 주세요'); return false; }
        if (end && (!time || end < time)) { toast('종료 시간은 시작 시간 이후로 정해 주세요'); return false; }
        const website = f.get('website').trim(), phone = f.get('phone').trim();
        if (website && !websiteURL(website)) { toast('웹사이트 주소를 https:// 또는 www.로 시작해 주세요'); return false; }
        if (phone && !telephoneURL(phone)) { toast('전화번호를 확인해 주세요'); return false; }
        const updated = { ...p, id: p.id || uid(), place, time, end, website, phone, memo: f.get('memo').trim(), destination: f.get('destination').trim() };
        const targetDay = f.has('day') ? Number(f.get('day')) : day;
        if (targetDay === day && entry) t.plan[day] = entries.map((item) => item.id === p.id ? updated : item);
        else {
          if (entry) t.plan[day] = entries.filter((item) => item.id !== p.id);
          t.plan[targetDay] = [...(t.plan[targetDay] || []), updated];
        }
        tripDay = targetDay;
        save(); render();
      });
    },
    delPlan(v) {
      if (!confirm('이 일정을 지울까요?')) return;
      const t = trip();
      t.plan[tripDay] = (t.plan[tripDay] || []).filter((p) => p.id !== v);
      document.querySelector('.sheet-bg')?.remove();
      save(); render();
    },
    addPack() {
      sheet('<h2>준비물 추가</h2><label class="field">이름<input class="input" name="name" maxlength="30" required></label>', (f) => {
        const t = trip(); const name = f.get('name').trim(); if (!name) return false;
        const items = t.packList ?? t.packExtra;
        if (!items.includes(name)) items.push(name);
        save(); render();
      });
    },
    region(v) { appRegion = v; render(); },
    editExp(v) {
      const t = trip();
      const old = t.expenses.find((entry) => entry.id === v);
      const entry = old || {};
      const curs = [...new Set([entry.cur, kitOf(t).currency || 'KRW', 'KRW', 'USD'])].filter(Boolean);
      sheet(`<h2>${old ? '지출 수정' : '지출 추가'}</h2>
        <label class="field">어디에 썼나요<input class="input" name="title" maxlength="50" value="${esc(entry.title)}" required></label>
        <div class="grid2"><label class="field">금액<input class="input" name="amount" inputmode="decimal" value="${esc(entry.amount)}" required></label>
        <label class="field">통화<select class="input" name="cur">${curs.map((cur) => `<option>${esc(cur)}</option>`).join('')}</select></label></div>
        <label class="field">누가 냈나요<select class="input" name="payer">${t.members.map((member, i) => `<option value="${i}" ${i === entry.payer ? 'selected' : ''}>${esc(member)}</option>`).join('')}</select></label>
        ${t.members.length > 1 ? `<fieldset class="field"><legend>함께 부담한 사람 (모두 선택하면 전원 균등)</legend>${t.members.map((member, i) => `<label><input type="checkbox" name="share" value="${i}" ${!entry.share?.length || entry.share.includes(i) ? 'checked' : ''}> ${esc(member)}</label>`).join(' ')}</fieldset>` : ''}
        ${old ? `<button class="btn danger" type="button" data-act="delExp" data-v="${esc(old.id)}">지출 삭제</button>` : ''}`, (f) => {
        const amount = Number(f.get('amount').replace(/[, ]/g, '')), title = f.get('title').trim();
        if (!title || !Number.isFinite(amount) || amount <= 0) { toast('지출 이름과 금액을 확인해 주세요'); return false; }
        const share = f.getAll('share').map(Number);
        if (t.members.length > 1 && !share.length) { toast('함께 부담한 사람을 한 명 이상 선택해 주세요'); return false; }
        const updated = { id: old?.id || uid(), title, amount, cur: f.get('cur'), payer: Number(f.get('payer')) };
        if (share.length && share.length < t.members.length) updated.share = share;
        t.expenses = old ? t.expenses.map((item) => item.id === old.id ? updated : item) : [...t.expenses, updated];
        save(); render();
      });
    },
    delExp(v) {
      if (!confirm('이 지출을 지울까요?')) return;
      const t = trip();
      t.expenses = t.expenses.filter((entry) => entry.id !== v);
      document.querySelector('.sheet-bg')?.remove();
      save(); render();
    },
    names() {
      const t = trip();
      sheet(`<h2>일행 이름</h2>${t.members.map((m, i) => `<label class="field">${i + 1}번째<input class="input" name="m${i}" maxlength="10" value="${esc(m)}" required></label>`).join('')}`, (f) => {
        t.members = t.members.map((m, i) => (f.get('m' + i) || '').trim() || m); save(); render();
      });
    },
    switch(v) { store.currentId = v; save(); toast('이 여행으로 바꿨어요'); go('#/home'); },
    delTrip(v) {
      const latest = load();
      const selected = latest.trips.find((t) => t.id === v);
      if (!selected || !confirm(`‘${selected.dest}’ 여행을 휴지통으로 옮길까요?`)) return;
      const trips = latest.trips.filter((t) => t.id !== v);
      const currentId = latest.currentId === v ? trips.at(-1)?.id ?? null : latest.currentId;
      if (!save({ ...latest, trips, currentId, trash: [...trashedTrips(latest), selected] })) return;
      render();
      toast('여행을 휴지통으로 옮겼어요');
    },
    restoreTrip(v) {
      const latest = load();
      const trash = trashedTrips(latest);
      const selected = trash.find((t) => t.id === v);
      if (!selected || latest.trips.some((t) => t.id === v)) return;
      const trips = [...latest.trips, selected];
      if (!save({ ...latest, trips, currentId: latest.currentId ?? v, trash: trash.filter((t) => t.id !== v) })) return;
      render();
      toast('여행을 복원했어요');
    },
    menuGuide() { window.travelMenuGuide?.reset(); go('#/trip'); },
    syncNow() {
      if (!sync) { toast('로그인을 확인한 뒤 백업해요'); return; }
      void sync.retry().then(() => { const st = sync?.state.status; toast(st === 'ok' ? (sync?.state.photos?.failed ? '기록은 백업했지만 일부 사진을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요' : '서버에 백업했어요') : st === 'off' ? '서버 백업이 아직 준비되지 않았어요. 기록은 이 기기에 안전하게 있어요' : syncText()); });
    },
    backup() {
      const blob = new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'travel-backup.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    restore() {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/json,.json';
      inp.onchange = () => {
        const file = inp.files[0]; if (!file) return;
        file.text().then((txt) => {
          const data = JSON.parse(txt);
          if (!data || !Array.isArray(data.trips)) throw new Error('bad');
          store = data; save(); toast('불러왔어요'); go('#/home');
        }).catch(() => toast('백업 파일이 아니에요'));
      };
      inp.click();
    },
    reset() {
      if (!confirm('휴지통을 포함한 모든 개인 여행과 경비 기록을 지울까요? 서버 백업에서도 지워지며 되돌릴 수 없어요. (세줄일기는 그대로 남아요)')) return;
      store = { trips: [], currentId: null }; save(); go('#/welcome');
    }
  };
  function keepDates() {
    const s = document.getElementById('startIn'), e = document.getElementById('endIn');
    if (s) draft.start = s.value; if (e) draft.end = e.value;
  }

  // Direct launch must remain inside the tap gesture. Cancel web fallback when the app takes focus.
  document.addEventListener('click', (e) => {
    const link=e.target.closest('[data-naver-launch]');
    if(!link||!mobileMaps||e.defaultPrevented)return;
    e.preventDefault();
    let timer;
    const cleanup=()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',cleanup);};
    const hidden=()=>{if(document.hidden)cleanup();};
    document.addEventListener('visibilitychange',hidden);
    window.addEventListener('pagehide',cleanup,{once:true});
    timer=setTimeout(()=>{cleanup();if(!document.hidden)location.assign('https://map.naver.com/');},1800);
    try{location.assign(link.href);}catch(error){cleanup();location.assign('https://map.naver.com/');}
  });
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented) return;
    const control = e.target.closest('[data-history]');
    if (control) {
      const direction = Number(control.dataset.history);
      if (!control.disabled) navigation.step(direction);
      return;
    }
    const pastButton = e.target.closest('[data-past-reopen],[data-past-trash],[data-past-retry]');
    if (pastButton) {
      e.preventDefault();
      if(!memberSession||pastButton.disabled)return;
      if(pastButton.hasAttribute('data-past-retry')){pastServer=null;paintPast();void refreshPast(true);}
      else void pastAction(pastButton);
      return;
    }
    
    const el = e.target.closest('[data-act]');
    if (el) {
      e.preventDefault();
      if(!memberSession)return;
      actions[el.dataset.act]?.(el.dataset.v);
      return;
    }
    const link = e.target.closest('a[href^="#/"]');
    if (link && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      go(link.getAttribute('href'));
    }
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'destInput') {
      const v = e.target.value.trim();
      const label = document.getElementById('destLabel');
      if (label) label.textContent = v || draft.dest;
    }
  });
  $app.addEventListener('change', (e) => {
    if(e.target.id==='kitTripSelect'){const t=activeTrips().find(x=>x.id===e.target.value);if(!t||!save({...store,currentId:t.id}))return;render();return;}
    if(e.target.id==='startIn'){const end=document.getElementById('endIn');if(end){end.min=e.target.value;if(end.value&&end.value<e.target.value)end.value=e.target.value;}keepDates();return;}
    if(e.target.id==='endIn'){keepDates();return;}
    const form = e.target.closest('#trip-trash');
    if (!form) return;
    const all = form.querySelector('[data-trash-all]');
    const boxes = [...form.querySelectorAll('input[name="trip"]')];
    if (e.target === all) boxes.forEach((box) => { box.checked = all.checked; });
    const count = boxes.filter((box) => box.checked).length;
    all.checked = count === boxes.length;
    all.indeterminate = count > 0 && !all.checked;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = count === 0;
    submit.textContent = count ? `${count}개 영구 삭제` : '선택 영구 삭제';
  });
  $app.addEventListener('submit', (e) => {
    if (e.target.id !== 'trip-trash') return;
    e.preventDefault();
    const selected = new Set(new FormData(e.target).getAll('trip'));
    const latest = load();
    const before = trashedTrips(latest);
    const trash = before.filter((t) => !selected.has(t.id));
    const count = before.length - trash.length;
    if (!count || !confirm(`선택한 여행 ${count}개와 해당 일정·경비를 영구 삭제할까요? 되돌릴 수 없어요.`)) return;
    if (!save({ ...latest, trash })) return;
    render();
    toast(`여행 ${count}개를 영구 삭제했어요`);
  });

  // ---------- 화면 전환 ----------
  const makeDiary = id => window.createDiary({ esc, notify: toast, icon: (size) => svg('camera', size), accountId:id, onSaved: date => sync?.diaryChanged(date), storageNote: diaryNote, lifecycleReady: () => accountId===id && !!sync?.lifecycleReady, changeDiary: (date,operation,snapshot) => { if (accountId!==id || !sync) throw new Error('다시 로그인해 주세요.'); return sync.changeDiary(date,operation,snapshot); } });
  let diary=makeDiary(null);
  const vDiary = () => `<div class="screen diary-screen journal-edition">
    ${brand()}
    <header class="feature-heading">${art("diary",48)}<div><h1>세줄일기</h1><p class="sub">오늘을 사진 한 장과 세 줄에 담아요.</p></div></header>
    <div id="diary-view" class="col"></div>
  </div>${tabs('diary')}`;
  const routes = {
    '/welcome': vWelcome, '/start/place': vPlace, '/start/when': vWhen, '/home': vHome,
    '/trip': vTrip, '/kit': vKit, '/apps': vApps, '/money': vMoney, '/diary': vDiary, '/my': vMy, '/trash': vTrash, '/archive': vArchive, '/past': vPast
  };
  const homeRoute = () => memberSession ? '/home' : '/welcome';
  const currentRoute = () => {
    if(!memberSession)return '/welcome';
    const route = location.hash.slice(1).split('?')[0];
    return route==='/welcome'?'/home':Object.hasOwn(routes, route) ? route : homeRoute();
  };

  const navigation=window.travelHistory;
  let swipeDirection=0;
  function go(hash, refreshSame = false) {
    if(hash===location.hash){swipeDirection=0;if(refreshSame){render();window.scrollTo({top:0,left:0,behavior:'instant'});}return;}
    navigation.push(hash);render();
  }
  const archiveFromHash=()=>new URLSearchParams(location.hash.split('?')[1]||'').get('archive');
  let lastRoute = '', lastScreen = '';
  let enterFromSwipe=window.travelMenuSwipe.takeRemembered(); // arrived from 함께 여행·길동무 by swipe
  let renderDeferred=0;
  function render() {
    // A background render (auth check, photo config) must not replace the body under a finger mid-swipe.
    if(window.travelMenuSwipe.dragging()&&!window.travelMenuSwipe.handingOff()){clearTimeout(renderDeferred);renderDeferred=setTimeout(render,120);return;}
    if(memberSession)reconcileTrips();
    const route = currentRoute(), screen=location.hash, changed=screen!==lastScreen||route!==lastRoute;
    const direction=swipeDirection;swipeDirection=0;
    const archiveId=archiveFromHash();
    if(route==='/trip'&&changed){const q=new URLSearchParams(location.hash.split('?')[1]||'');tripTab=q.get('tab')==='pack'?'pack':'plan';tripDay=Math.max(0,Number(q.get('day'))||0);}
    viewingArchive=['/trip','/money'].includes(route)&&archivedTrips().some(t=>t.id===archiveId)?archiveId:null;
    if (route.startsWith('/start') && !draft) newDraft();
    const html = routes[route]();
    const home = homeRoute();
    $app.className = (html.includes('class="tabs"') ? 'with-nav ' : '') + 'premium-app' + (!memberSession?' guest-app':'');
    syncBarColor();
    const controls = `<nav class="travel-controls" aria-label="화면 이동">
      <button type="button" data-history="-1" ${!navigation.can(-1) ? 'disabled' : ''}>${svg('back', 17)}<span>뒤로</span></button>
      <button type="button" data-history="1" ${!navigation.can(1) ? 'disabled' : ''}>${svg('forward', 17)}<span>앞으로</span></button>
      <a href="https://icheong.com/" aria-label="이청닷컴 홈페이지로 가기"><span>이청닷컴</span></a>
      <a href="#${home}" aria-label="홈 화면 가기">${svg('home', 17)}<span>홈 화면</span></a>
    </nav>`;
    if(!memberSession){$app.innerHTML=controls+html;diary.mount(null);mountCinematic();lastRoute=route;lastScreen=screen;window.scrollTo(0,0);return;}
    const markup = `${controls}${viewingArchive?'<div class="screen" style="padding-bottom:0"><a class="btn line" href="#/past?tab=mine">‹ 지난 여행</a></div>':''}${html}`;
    const template=document.createElement('template');template.innerHTML=markup;
    const previousTop=$app.querySelector(':scope > .travel-controls');
    const previousTabs=$app.querySelector(':scope > .tabs');
    const nextTop=template.content.querySelector('.travel-controls');
    const nextTabs=template.content.querySelector('.tabs');
    if(previousTop&&nextTop){
      for(const button of nextTop.querySelectorAll('button[data-history]')){
        const old=previousTop.querySelector('[data-history="'+button.dataset.history+'"]');
        if(old)old.disabled=button.disabled;
      }
      nextTop.remove();
    }
    if(previousTabs&&nextTabs){
      for(const link of nextTabs.querySelectorAll('a')){
        const old=Array.from(previousTabs.querySelectorAll('a')).find(a=>a.getAttribute('href')===link.getAttribute('href'));
        if(old){old.className=link.className;if(link.hasAttribute('aria-current'))old.setAttribute('aria-current','page');else old.removeAttribute('aria-current');}
      }
      nextTabs.remove();
    }
    // Keep the actual navigation nodes attached; replace only the page body.
    for(const node of Array.from($app.children)){
      if(node===previousTop&&nextTop||node===previousTabs&&nextTabs)continue;
      node.remove();
    }
    if(previousTabs&&nextTabs)$app.insertBefore(template.content,previousTabs);
    else $app.append(template.content);
    // A newly created top bar belongs before the screen.
    const top=$app.querySelector(':scope > .travel-controls');
    if(top&&top!==$app.firstElementChild)$app.prepend(top);
    showInviteCount();showMemberSession();showSharedNow();
    if(route==='/past'||route==='/archive')void refreshPast();
    diary.mount($app.querySelector('#diary-view'));mountCinematic();
    if(changed){
      document.querySelector('.sheet-bg')?.remove();
      window.scrollTo({top:0,left:0,behavior:'instant'});
      const body=$app.querySelector(':scope > .screen:last-of-type');
      const entering=direction||enterFromSwipe;enterFromSwipe=0;
      if(window.travelMenuSwipe.handingOff()){
        // the swipe module slides this body in together with the outgoing one
      }else if(entering){
        // After a swipe the new menu continues the motion from the side the finger came from.
        window.travelMenuSwipe.enter(Array.from($app.querySelectorAll(':scope > .screen')),entering);
      }else if(body&&lastRoute&&body.animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
        // Only menu content moves; the photograph and fixed navigation stay static.
        const targets=Array.from(body.children).filter(node=>!node.matches('.photo-stage'));
        // Avoid dozens of simultaneous animations on long travel lists.
        for(const node of targets.slice(0,1))node.animate([{opacity:.94},{opacity:1}],{duration:120,easing:'cubic-bezier(.2,.7,.3,1)'});
      }
      lastRoute=route;lastScreen=screen;
    }
    document.title = D.appName;
  }

  function locationChanged() {navigation.sync();render();}

  // v0.6.57: the page body (not the top bar, tabs or fixed background) follows the finger.
  window.travelMenuSwipe.mount($app,{
    enabled:()=>true,
    index:()=>1,count:3,
    surface:()=>Array.from($app.querySelectorAll(':scope > .screen')),handoff:true,
    label:next=>next===0?'이전 화면':'다음 화면',
    canNavigate:direction=>navigation.can(direction),
    historyBack:direction=>{swipeDirection=direction;return navigation.step(direction);},
    navigate:()=>false
  });

  // Authentication focus check remains; avoid unnecessary homepage reconstruction.
  window.addEventListener('popstate', locationChanged);
  window.addEventListener('hashchange', () => {
    if (currentRoute() !== lastRoute || location.hash !== lastScreen) locationChanged();
  });
  // v0.6.57: a device that already holds a signed-in session shows the member screen at once from its own
  // local data, instead of flashing the guest welcome page until the server check returns. The server check
  // (refreshInviteCount → getUser) still runs and signs out exactly as before when it fails.
  (function optimisticMember(){
    try{
      const stored=JSON.parse(localStorage.getItem('travel-account-v3'));
      const user=stored?.user;
      if(!user?.id||user.is_anonymous||!stored.refresh_token||memberSession)return;
      accountId=user.id;memberSession=true;store=load();diary=makeDiary(accountId);
    }catch{}
  })();
  window.travelWelcomePhotos.load().then(config=>{welcomeConfig=config;welcomeChoice=null;homeChoice=null;preloadPhoto(seasonalPhoto(memberSession?'home':'welcome'));render();checkAuth();});

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
