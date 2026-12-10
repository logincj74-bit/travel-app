// v0.6.81 이 기기 점검: 실제 휴대폰에서 이청 Trip이 되는지 자동 점검 + 한 번씩 눌러 보는 직접 확인.
// 결과는 이 기기에만 저장하고(localStorage), "결과 복사"로 보낸다. 서버로 보내지 않는다.
// 개인정보(이름·전화번호·이메일·푸시 주소 전체)는 결과에 넣지 않는다.
(() => {
  'use strict';
  const VERSION = '0.6.82';
  const KEY = 'travel-device-check-v1';
  const box = document.querySelector('#check');
  const status = document.querySelector('#message');
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const say = text => { status.textContent = text; };
  const ua = navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/.test(ua);
  const homeScreen = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  let saved = { manual: {}, at: null };
  try { saved = { ...saved, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; saved.manual ||= {}; } catch {}
  const save = () => { try { saved.at = new Date().toISOString(); localStorage.setItem(KEY, JSON.stringify(saved)); } catch {} };

  function deviceName() {
    let os = '기타', ver = '';
    if (isIos) { os = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPadOS' : 'iOS'; ver = (ua.match(/OS (\d+)[_.](\d+)/) || []).slice(1).join('.'); }
    else if (isAndroid) { os = 'Android'; ver = (ua.match(/Android (\d+(\.\d+)?)/) || [])[1] || ''; }
    else if (/Windows/.test(ua)) os = 'Windows'; else if (/Mac OS X/.test(ua)) os = 'macOS';
    const browser = /SamsungBrowser/.test(ua) ? '삼성 인터넷' : /CriOS|Chrome/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : '기타';
    const model = isAndroid ? ((ua.match(/Android [^;)]*;\s*([^;)]+)/) || [])[1] || '').replace(/Build.*$/, '').trim() : '';
    return [os + (ver ? ' ' + ver : ''), model, browser].filter(Boolean).join(' · ');
  }

  // ---------- 자동 점검 ----------
  // state: pass(✓) · warn(!) · fail(✕) · info(·)
  const auto = [];
  const add = (id, label, state, text) => auto.push({ id, label, state, text });

  async function runAuto() {
    auto.length = 0;
    add('device', '기기', 'info', deviceName());
    add('screen', '화면', 'info', innerWidth + '×' + innerHeight + ' · 배율 ' + (devicePixelRatio || 1) + ' · ' + (document.documentElement.dataset.theme === 'dark' ? '어두운 화면' : '밝은 화면'));
    add('home', '홈 화면 앱으로 실행', homeScreen ? 'pass' : isIos ? 'warn' : 'info',
      homeScreen ? '홈 화면에 추가한 앱으로 열었어요.' : isIos ? '브라우저로 열었어요. 아이폰 알림은 Safari › 공유 › “홈 화면에 추가”한 앱에서만 돼요.' : '브라우저로 열었어요(알림은 브라우저에서도 돼요).');
    add('online', '인터넷 연결', navigator.onLine ? 'pass' : 'fail', navigator.onLine ? '연결돼 있어요.' : '인터넷이 끊겨 있어요.');

    // 서비스 워커(오프라인·알림에 필요)
    let registration = null;
    if ('serviceWorker' in navigator) {
      try { await navigator.serviceWorker.register('sw.js'); registration = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 6000))]); } catch {}
      add('sw', '앱 저장(오프라인·알림 준비)', registration?.active ? 'pass' : 'fail', registration?.active ? '준비됐어요.' : '준비되지 않았어요. 화면을 새로 고쳐 보세요.');
    } else add('sw', '앱 저장(오프라인·알림 준비)', 'fail', '이 브라우저는 지원하지 않아요.');

    // 알림
    const pushOk = 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator;
    if (!pushOk) add('push', '기기 알림 지원', isIos && !homeScreen ? 'warn' : 'fail', isIos && !homeScreen ? '홈 화면 앱으로 열면 알림을 쓸 수 있어요.' : '이 브라우저는 기기 알림을 지원하지 않아요.');
    else {
      add('push', '기기 알림 지원', 'pass', '지원해요.');
      const p = Notification.permission;
      add('permission', '알림 권한', p === 'granted' ? 'pass' : p === 'denied' ? 'fail' : 'warn',
        p === 'granted' ? '허용돼 있어요.' : p === 'denied' ? '거부돼 있어요. 기기 설정 › 알림에서 이청 Trip을 허용해 주세요.' : '아직 묻지 않았어요. 아래 “알림 보이기”를 눌러 허용해 주세요.');
      let sub = null; try { sub = await registration?.pushManager.getSubscription(); } catch {}
      add('subscription', '알림 받기 등록', sub ? 'pass' : 'info', sub ? '등록돼 있어요(' + new URL(sub.endpoint).hostname + ').' : '아직 등록 안 됨 — 모임 알림이나 운영자 요청 알림을 켜면 등록돼요.');
    }

    // 저장소
    let ls = false; try { localStorage.setItem('travel-check-probe', '1'); ls = localStorage.getItem('travel-check-probe') === '1'; localStorage.removeItem('travel-check-probe'); } catch {}
    let idb = false;
    try {
      idb = await new Promise(resolve => {
        const req = indexedDB.open('travel-check-probe', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('x');
        req.onsuccess = () => { const db = req.result; const tx = db.transaction('x', 'readwrite'); tx.objectStore('x').put(1, 'k'); tx.oncomplete = () => { db.close(); indexedDB.deleteDatabase('travel-check-probe'); resolve(true); }; tx.onerror = () => resolve(false); };
        req.onerror = () => resolve(false);
        setTimeout(() => resolve(false), 4000);
      });
    } catch {}
    add('storage', '기기 저장(여행·세줄일기)', ls && idb ? 'pass' : 'fail', ls && idb ? '저장할 수 있어요.' : '저장이 막혀 있어요(개인정보 보호 모드인지 확인해 주세요).');
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.quota) add('quota', '저장 공간', 'info', '사용 ' + Math.round((est.usage || 0) / 1048576) + 'MB / 가능 약 ' + Math.round(est.quota / 1048576) + 'MB');
    } catch {}

    // 날짜·시간 입력이 카드 안에 들어가는지(함께 여행·길동무와 같은 CSS로 실제 이 기기에서 측정)
    const probe = document.createElement('div');
    probe.className = 'shared-screen device-check-probe';
    probe.innerHTML = '<form><label>날짜<input type="date" value="2026-12-20"></label><label>시간<input type="time" value="09:30"></label></form>';
    box.after(probe);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const card = probe.querySelector('form').getBoundingClientRect();
    const over = [...probe.querySelectorAll('input')].map(i => Math.round(i.getBoundingClientRect().right - card.right));
    add('dateInput', '날짜·시간 입력 칸 크기', over.every(n => n <= 0) ? 'pass' : 'fail', over.every(n => n <= 0) ? '카드 안에 들어가요.' : '카드 오른쪽으로 ' + Math.max(...over) + 'px 넘쳐요.');
    probe.hidden = true;

    const overflow = document.scrollingElement.scrollWidth - document.documentElement.clientWidth;
    add('overflow', '화면 가로 넘침', overflow <= 0 ? 'pass' : 'fail', overflow <= 0 ? '없어요.' : overflow + 'px 넘쳐요.');
    add('share', '공유 기능(카카오톡 등)', navigator.share ? 'pass' : 'info', navigator.share ? '지원해요.' : '이 브라우저는 공유 화면을 지원하지 않아요(복사로 대신해요).');
    add('clipboard', '복사 기능', navigator.clipboard?.writeText ? 'pass' : 'warn', navigator.clipboard?.writeText ? '지원해요.' : '자동 복사가 안 될 수 있어요.');

    // 로그인(누구인지는 결과에 넣지 않음)
    try {
      const { data } = await Promise.race([window.travelAuth.auth.getUser(), new Promise(r => setTimeout(() => r({ data: null }), 6000))]);
      add('login', '로그인', data?.user && !data.user.is_anonymous ? 'pass' : 'warn', data?.user && !data.user.is_anonymous ? '로그인돼 있어요.' : '로그인 전이에요. 로그인 후 다시 열면 더 많이 확인돼요.');
    } catch { add('login', '로그인', 'warn', '로그인 서버에 연결하지 못했어요.'); }
  }

  // ---------- 직접 확인 ----------
  const manual = [
    { id: 'camera', label: '사진 촬영', how: '아래 “사진 찍어 보기”를 눌러 한 장 찍어 보세요. 사진은 저장되지 않아요.', action: '<label class="device-check-file">📷 사진 찍어 보기<input type="file" accept="image/*" capture="environment" data-photo="camera" hidden></label>', auto: true },
    { id: 'library', label: '사진 보관함에서 고르기', how: '“사진 골라 보기”를 눌러 사진 한 장을 골라 보세요. 저장되지 않아요.', action: '<label class="device-check-file">🖼️ 사진 골라 보기<input type="file" accept="image/*" data-photo="library" hidden></label>', auto: true },
    { id: 'notify', label: '알림 보이기', how: '“알림 보이기”를 누르면 이 기기에 시험 알림이 떠요(서버를 거치지 않는 기기 알림). 알림이 보였나요?', action: '<button type="button" data-run="notify">🔔 알림 보이기</button>' },
    { id: 'sms', label: '문자 앱 열기', how: '“문자 앱 열기”를 누르면 문자 앱에 안내 문구가 채워져야 해요. 보내지 말고 돌아오세요. 문자 앱이 열렸나요?', action: '<a class="device-check-button" data-run="sms" href="#">💬 문자 앱 열기</a>' },
    { id: 'share', label: '공유하기(카카오톡 등)', how: '“공유하기”를 눌러 카카오톡 등이 목록에 보이는지 확인하고 닫으세요. 보였나요?', action: '<button type="button" data-run="share">📤 공유하기</button>' },
    { id: 'copy', label: '복사', how: '“복사하기”를 누른 뒤 아무 입력칸에 붙여 넣어 보세요. 붙여 넣어졌나요?', action: '<button type="button" data-run="copy">📋 복사하기</button>' },
    { id: 'date', label: '날짜 고르기', how: '아래 날짜 칸을 눌러 날짜를 골라 보세요. 칸이 카드 밖으로 나가지 않고 날짜가 잘 바뀌나요?', action: '<div class="shared-screen device-check-date"><form><label>날짜<input type="date" value="2026-12-20"></label></form></div>' },
    { id: 'swipe', label: '스와이프·뒤로가기', how: '홈 화면에서 메뉴를 좌우로 밀어 보고, 다른 화면에 갔다가 “‹ 뒤로”로 돌아와 보세요. 잘 되나요?', action: '<a class="device-check-button" href="./#/home">홈 화면으로 가 보기</a>' },
    { id: 'offline', label: '인터넷 없이 열기', how: '비행기 모드를 켜고 이청 Trip을 다시 열어 보세요. 내 여행이 보이나요? 확인 후 비행기 모드를 꺼 주세요.', action: '' },
    { id: 'groupPush', label: '모임 알림 받기', how: '길동무 › 알림 설정에서 알림을 켜고, 다른 사람이 모임 채팅을 보내 주면 이 기기에 알림이 오는지 확인해 주세요. (해당 없으면 건너뛰기)', action: '<a class="device-check-button" href="groups.html?alerts=1">길동무 알림 설정</a>' },
    { id: 'operatorPush', label: '운영자: 복구 요청 알림', how: '운영자만: 운영 화면 › 복구 요청함 › “이 기기에서 요청 알림 받기” → “시험 알림 보내기”. 앱을 닫아 두고도 알림이 오나요? (운영자가 아니면 건너뛰기)', action: '<a class="device-check-button" href="operator.html?requests=1">운영 화면 열기</a>' },
    { id: 'emailReset', label: '이메일 비밀번호 재설정', how: '운영자가 메일 설정을 마친 뒤에: 테스트 계정으로 “비밀번호를 잊으셨나요? › 이메일”을 해 보고 메일이 오는지 확인해 주세요. (설정 전이면 건너뛰기)', action: '' },
  ];
  const MARK = { pass: '✓', warn: '!', fail: '✕', info: '·', skip: '–' };
  const WORD = { pass: '됐어요', fail: '안 돼요', skip: '건너뜀' };

  function render() {
    const done = manual.filter(m => saved.manual[m.id]).length;
    const autoFail = auto.filter(a => a.state === 'fail').length, autoWarn = auto.filter(a => a.state === 'warn').length;
    const manualFail = manual.filter(m => saved.manual[m.id]?.state === 'fail').length;
    box.innerHTML =
      '<section class="device-check-summary"><h2>요약</h2><p><strong>' + esc(deviceName()) + '</strong></p>' +
      '<p>자동 점검: ' + (auto.length ? (autoFail ? '<span class="dc-bad">문제 ' + autoFail + '개</span>' : '<span class="dc-ok">문제 없음</span>') + (autoWarn ? ' · 확인 필요 ' + autoWarn + '개' : '') : '확인하는 중…') +
      '<br>직접 확인: ' + done + ' / ' + manual.length + (manualFail ? ' · <span class="dc-bad">안 됨 ' + manualFail + '개</span>' : '') + '</p></section>' +
      '<section><h2>1. 자동 점검</h2><ul class="device-check-list">' + auto.map(a =>
        '<li data-state="' + a.state + '"><span class="dc-mark" aria-hidden="true">' + MARK[a.state] + '</span><span><strong>' + esc(a.label) + '</strong><small>' + esc(a.text) + '</small></span></li>').join('') +
      '</ul><button type="button" data-run="recheck">다시 점검</button></section>' +
      '<section><h2>2. 직접 확인</h2><ol class="device-check-manual">' + manual.map(m => {
        const r = saved.manual[m.id];
        return '<li data-id="' + m.id + '" data-state="' + (r?.state || '') + '"><h3>' + (r ? '<span class="dc-mark" aria-hidden="true">' + MARK[r.state] + '</span>' : '') + esc(m.label) + '</h3>' +
          '<p>' + esc(m.how) + '</p>' + m.action +
          '<div class="device-check-answer" role="group" aria-label="' + esc(m.label) + ' 결과">' +
          ['pass', 'fail', 'skip'].map(s => '<button type="button" data-answer="' + s + '" aria-pressed="' + (r?.state === s) + '">' + WORD[s] + '</button>').join('') + '</div>' +
          (r ? '<small class="dc-when">' + esc(new Date(r.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + ' 기록</small>' : '') + '</li>';
      }).join('') + '</ol></section>' +
      '<section><h2>3. 결과 보내기</h2><p class="account-hint">결과에는 이름·전화번호·이메일이 들어가지 않아요. 복사해서 카카오톡이나 채팅에 붙여 넣어 주세요.</p>' +
      '<label>메모 (선택)<textarea data-note rows="3" maxlength="500" placeholder="예: 알림이 10초 늦게 왔어요">' + esc(saved.note || '') + '</textarea></label>' +
      '<div class="device-check-actions"><button type="button" class="dc-primary" data-run="report">결과 복사</button>' + (navigator.share ? '<button type="button" data-run="report-share">결과 공유</button>' : '') +
      '<button type="button" data-run="reset">처음부터 다시</button></div><pre class="device-check-report" data-report hidden></pre></section>';
  }

  function report() {
    const lines = ['[이청 Trip 기기 점검] v' + VERSION + ' · ' + new Date().toLocaleString('ko-KR'), '기기: ' + deviceName(), '', '자동 점검'];
    for (const a of auto) lines.push(MARK[a.state] + ' ' + a.label + ': ' + a.text);
    lines.push('', '직접 확인');
    for (const m of manual) { const r = saved.manual[m.id]; lines.push((r ? MARK[r.state] + ' ' + WORD[r.state] : '□ 안 함') + ' · ' + m.label); }
    if (saved.note) lines.push('', '메모: ' + saved.note);
    return lines.join('\n');
  }
  function answer(id, state) { saved.manual[id] = { state, at: new Date().toISOString() }; save(); render(); }

  box.addEventListener('click', async event => {
    const ans = event.target.closest('[data-answer]');
    if (ans) { answer(ans.closest('[data-id]').dataset.id, ans.dataset.answer); say(''); return; }
    const run = event.target.closest('[data-run]');
    if (!run) return;
    const kind = run.dataset.run;
    if (kind === 'sms') {
      event.preventDefault();
      // 받는 사람 없이 문구만 채운다(실제로 보내지 않게 안내).
      location.href = 'sms:' + (isIos ? '&' : '?') + 'body=' + encodeURIComponent('[이청 Trip] 문자 앱 열기 점검이에요. 보내지 말고 돌아가 주세요.');
      say('문자 앱이 열렸으면 보내지 말고 돌아와서 “됐어요”를 눌러 주세요.');
    } else if (kind === 'notify') {
      try {
        if (!('Notification' in window)) throw new Error('unsupported');
        if (Notification.permission === 'default') await Notification.requestPermission();
        if (Notification.permission !== 'granted') { say('알림 권한이 허용되지 않았어요. 기기 설정 › 알림에서 이청 Trip을 허용해 주세요.'); await runAuto(); render(); return; }
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification('이청 Trip 점검', { body: '이 기기에서 알림이 보여요.', tag: 'travel-device-check', icon: new URL('icon-192.png', location.href).href });
        say('알림을 보냈어요. 화면 위나 알림 센터에 보이면 “됐어요”를 눌러 주세요.');
        await runAuto(); render();
      } catch { say(isIos && !homeScreen ? '아이폰은 홈 화면에 추가한 앱에서만 알림을 보낼 수 있어요.' : '이 기기에서 알림을 보낼 수 없어요.'); }
    } else if (kind === 'share') {
      try { await navigator.share({ title: '이청 Trip 점검', text: '이청 Trip 공유 점검이에요.' }); say('공유 화면이 열렸어요. 카카오톡이 보였으면 “됐어요”를 눌러 주세요.'); }
      catch (e) { say(e?.name === 'AbortError' ? '공유 화면을 닫았어요. 목록에 카카오톡이 보였으면 “됐어요”를 눌러 주세요.' : '이 기기에서는 공유 화면을 열 수 없어요.'); }
    } else if (kind === 'copy') {
      try { await navigator.clipboard.writeText('이청 Trip 복사 점검'); say('복사했어요. 아무 입력칸에 붙여 넣어 보세요.'); } catch { say('자동 복사가 안 됐어요.'); }
    } else if (kind === 'recheck') {
      say('다시 점검하고 있어요…'); await runAuto(); render(); say('다시 점검했어요.');
    } else if (kind === 'report' || kind === 'report-share') {
      const text = report();
      const pre = box.querySelector('[data-report]'); pre.textContent = text; pre.hidden = false;
      if (kind === 'report-share') { try { await navigator.share({ title: '이청 Trip 기기 점검 결과', text }); } catch {} return; }
      try { await navigator.clipboard.writeText(text); say('결과를 복사했어요. 카카오톡이나 채팅에 붙여 넣어 보내 주세요.'); }
      catch { say('자동 복사가 안 됐어요. 아래 결과를 길게 눌러 복사해 주세요.'); }
    } else if (kind === 'reset') {
      if (!confirm('직접 확인 결과와 메모를 지우고 처음부터 할까요?')) return;
      saved = { manual: {}, at: null }; save(); await runAuto(); render(); say('처음부터 다시 시작해요.');
    }
  });
  box.addEventListener('change', event => {
    const input = event.target.closest('[data-photo]');
    if (!input?.files?.[0]) return;
    const file = input.files[0]; input.value = '';
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); answer(input.dataset.photo === 'camera' ? 'camera' : 'library', 'pass'); say('사진을 읽었어요(' + img.naturalWidth + '×' + img.naturalHeight + '). 저장하지 않았어요.'); };
    img.onerror = () => { URL.revokeObjectURL(url); answer(input.dataset.photo === 'camera' ? 'camera' : 'library', 'fail'); say('사진을 읽지 못했어요. 다른 사진으로 해 보세요.'); };
    img.src = url;
  });
  box.addEventListener('input', event => { if (event.target.matches('[data-note]')) { saved.note = event.target.value.slice(0, 500); save(); } });

  render();
  say('자동 점검 중이에요…');
  void runAuto().then(() => { render(); say(''); }, () => { render(); say('일부 항목을 확인하지 못했어요. “다시 점검”을 눌러 주세요.'); });
})();
