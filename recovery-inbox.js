// v0.6.78 앱 운영 › 비밀번호 복구 요청함
// 회원이 로그인 화면에서 보낸 요청을 한곳에서 처리한다: ① 등록 정보 확인 → ② 본인 확인 후 코드 발급(재검색 없음)
// → ③ 문자 앱·공유·복사로 코드 전달 → ④ 회원이 새 비밀번호를 저장하면 서버가 '복구 완료'로 바꾼다.
// 운영자 권한은 서버(travel_password_recovery)가 매번 확인한다. 복구 코드 원문은 발급 직후 이 화면 메모리에만 있고 저장하지 않는다.
// 이 기기 알림(Web Push) 켜기·끄기·시험 알림도 여기서 한다.
(() => {
  'use strict';
  const METHODS = { call: '등록 휴대폰으로 통화', sms: '등록 번호 문자로 확인', in_person: '직접 만나 확인', other: '기타(메모에 적기)' };
  const CLOSE = { resolved: '회원이 이미 해결함', not_verified: '본인 확인 안 됨·의심', duplicate: '중복 요청', other: '기타' };
  const STATUS = { new: ['새 요청', 'new'], issued: ['코드 발급됨', 'open'], used: ['완료 확인 중', 'used'], done: ['복구 완료', 'done'], closed: ['종료', 'off'], expired: ['만료(72시간)', 'off'] };
  const CHANNEL = { sms: '💬 문자 앱을 열었어요', share: '📤 공유 화면으로 보냈어요', copy: '📋 안내 문구를 복사했어요' };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const time = value => value ? new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const digits = phone => String(phone || '').replace(/[^0-9]/g, '');
  const keyBytes = key => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - key.length % 4) % 4)), c => c.charCodeAt(0));

  window.mountRecoveryInbox = (host, app, { focus = '' } = {}) => {
    const box = document.createElement('section');
    box.className = 'recovery-inbox';
    box.id = 'recovery-requests';
    box.innerHTML = '<h2><span class="account-icon" aria-hidden="true">🙋</span>비밀번호 복구 요청 <span class="recovery-count" data-inbox-count hidden></span></h2>' +
      '<p class="account-hint">회원이 로그인 화면에서 보낸 요청이에요. 아래 순서대로 처리하면 회원이 바로 새 비밀번호로 로그인할 수 있어요.</p>' +
      '<div class="recovery-alerts" data-alerts><p data-alert-status>이 기기 알림 상태를 확인하고 있어요.</p>' +
      '<div class="recovery-actions"><button type="button" data-alert="on" hidden>🔔 이 기기에서 요청 알림 받기</button>' +
      '<button type="button" data-alert="test" hidden>시험 알림 보내기</button><button type="button" data-alert="off" hidden>이 기기 알림 끄기</button></div></div>' +
      '<p class="recovery-note" data-inbox-note role="status" aria-live="polite"></p>' +
      '<div class="recovery-request-list" data-inbox-list><p class="account-hint">요청을 불러오고 있어요.</p></div>';
    host.prepend(box);
    const $ = selector => box.querySelector(selector);
    let rows = [];
    let issued = {}; // 요청 id → { code, id, expires_at } (발급 직후만, 저장하지 않음)
    let busy = false;
    let timer = 0;
    let ticking = 0;
    let focused = focus;
    let registration = null;
    let subscription = null;
    let alertState = null;
    let subscriptionExpired = false; // 시험 알림에서 이 기기 구독이 만료(404/410)로 확인됐을 때만 새 구독을 만든다

    const note = (text, error = false) => { const el = $('[data-inbox-note]'); el.textContent = text; el.toggleAttribute('data-error', error); };
    async function call(input) {
      const { data, error } = await app.rpc('travel_password_recovery', { input });
      if (error) {
        const message = String(error.message || '');
        if (error.code === 'PGRST202' || error.code === '42883') throw new Error('복구 요청 서버 기능이 아직 준비되지 않았어요. (SQL 적용 전)');
        if (/access denied|login required/.test(message)) throw new Error('운영자 권한을 확인하지 못했어요. 다시 로그인해 주세요.');
        if (/identity check required/.test(message)) throw new Error('본인 확인 방법을 고르고 “본인임을 확인했어요”에 체크해 주세요.');
        if (/too many codes/.test(message)) throw new Error('한 시간에 발급할 수 있는 수(20건)를 넘었어요. 잠시 뒤 다시 시도해 주세요.');
        if (/request unavailable/.test(message)) throw new Error('이미 끝났거나 만료된 요청이에요. 목록을 새로 고쳤어요.');
        if (/member unavailable/.test(message)) throw new Error('이 회원에게는 발급할 수 없어요. (내 계정 요청은 다른 운영자가 처리해요)');
        if (/unsupported push endpoint|invalid push keys/.test(message)) throw new Error('이 브라우저의 알림 주소는 등록할 수 없어요.');
        if (/device limit/.test(message)) throw new Error('알림 받을 기기는 5대까지예요. 쓰지 않는 기기에서 알림을 꺼 주세요.');
        throw new Error('처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      }
      return data;
    }
    async function guard(work) {
      if (busy) return;
      busy = true;
      box.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try { await work(); } catch (error) { note(error.message, true); if (/목록을 새로/.test(error.message)) await load().catch(() => {}); }
      finally { busy = false; box.querySelectorAll('button').forEach(b => { b.disabled = false; }); renderAlerts(); }
    }

    function message(code) {
      const link = new URL('account.html?view=forgot&by=code', location.href).href;
      return '[이청 Trip] 비밀번호 복구 코드: ' + code + '\n15분 안에 한 번만 쓸 수 있어요.\n' +
        '앱 로그인 화면 › 비밀번호를 잊으셨나요? › 코드 입력에서 새 비밀번호를 정해 주세요.\n' + link +
        '\n본인이 요청하지 않았다면 이 문자를 무시해 주세요.';
    }
    const smsHref = (phone, body) => 'sms:' + digits(phone) + (isIos() ? '&' : '?') + 'body=' + encodeURIComponent(body);

    function card(r) {
      const [label, tone] = STATUS[r.status] || [r.status, 'off'];
      const open = ['new', 'issued', 'used'].includes(r.status);
      const code = issued[r.id];
      const name = r.name || r.nickname || '이름 없음';
      const head = '<header><span class="recovery-badge ' + tone + '">' + esc(label) + '</span> <strong>' + esc(name) + '</strong>' +
        (r.nickname && r.name ? ' <span class="recovery-sub">(' + esc(r.nickname) + ')</span>' : '') +
        '<small>' + esc(time(r.last_requested_at)) + ' 요청 · ' + (r.via === 'phone' ? '휴대폰 번호로' : '이메일로') + ' 요청' +
        (r.request_count > 1 ? ' · ' + r.request_count + '번째 요청' : '') + '</small></header>' +
        (r.memo ? '<p class="recovery-memo">회원 메모: “' + esc(r.memo) + '”</p>' : '');
      if (!open) {
        return '<article class="recovery-request is-closed" data-request="' + esc(r.id) + '" data-status="' + esc(r.status) + '">' + head +
          '<p class="recovery-result">' + (r.status === 'done' ? '✓ ' + esc(time(r.completed_at)) + ' 회원이 새 비밀번호를 설정했어요.'
            : r.status === 'closed' ? esc(time(r.closed_at)) + ' 종료 · ' + esc(CLOSE[r.closed_reason] || (r.closed_reason === 'expired' ? '만료' : r.closed_reason || ''))
            : '72시간 동안 처리되지 않아 만료됐어요. 회원이 다시 요청하면 새로 올라와요.') + '</p></article>';
      }
      const contact = '<dl class="recovery-contact">' +
        '<div><dt>휴대폰</dt><dd>' + (r.phone ? '<span class="recovery-phone">' + esc(r.phone) + '</span><a class="recovery-call" href="tel:' + esc(digits(r.phone)) + '">📞 전화 걸기</a>' : '등록된 번호 없음') + '</dd></div>' +
        '<div><dt>이메일</dt><dd>' + esc(r.email || '없음(휴대폰 가입)') + '</dd></div>' +
        '<div><dt>가입일</dt><dd>' + esc(r.joined || '') + '</dd></div></dl>';
      const step1 = '<li class="is-done"><h3>등록 정보 확인</h3>' + contact +
        '<p class="account-hint">요청한 사람이 이 번호·메일의 주인인지 확인하세요. 등록되지 않은 번호로 온 연락에는 발급하지 마세요.</p></li>';
      const step2 = r.own
        ? '<li><h3>본인 확인 후 코드 발급</h3><p class="account-hint">내 계정의 요청이에요. 다른 운영자가 처리해야 해요.</p></li>'
        : '<li class="' + (r.status === 'new' ? 'is-now' : 'is-done') + '"><h3>본인 확인 후 코드 발급</h3>' +
          '<form data-inbox="issue" data-request="' + esc(r.id) + '" class="recovery-issue">' +
          '<label>본인 확인 방법<select name="verified_by" required><option value="">선택해 주세요</option>' +
          Object.entries(METHODS).map(([v, l]) => '<option value="' + v + '">' + l + '</option>').join('') + '</select></label>' +
          '<label>메모 (선택, 200자)<input name="note" maxlength="200" autocomplete="off" placeholder="예: 등록 번호로 통화, 생년월일 확인"></label>' +
          '<label class="account-check"><input type="checkbox" name="confirmed" value="true" required><span>본인임을 확인했어요</span></label>' +
          '<button type="submit">' + (r.status === 'issued' || r.status === 'used' ? '복구 코드 재발급 (이전 코드 무효)' : '복구 코드 발급') + '</button></form></li>';
      let step3 = '<li class="' + (r.status === 'issued' ? 'is-now' : '') + '"><h3>회원에게 코드 보내기</h3>';
      if (code) {
        const text = message(code.code);
        step3 += '<div class="recovery-code" data-code-box="' + esc(r.id) + '"><p class="recovery-code-label">복구 코드</p>' +
          '<output class="recovery-code-value" aria-label="복구 코드">' + esc(code.code) + '</output>' +
          '<p class="recovery-countdown" data-countdown="' + esc(code.expires_at) + '"></p>' +
          '<div class="recovery-actions recovery-send">' +
          (r.phone ? '<a class="recovery-button" data-send="sms" data-request="' + esc(r.id) + '" href="' + esc(smsHref(r.phone, text)) + '">💬 문자 보내기 (' + esc(r.phone) + ')</a>' : '') +
          (navigator.share ? '<button type="button" data-send="share" data-request="' + esc(r.id) + '">📤 공유하기 (카카오톡 등)</button>' : '') +
          '<button type="button" data-send="copy" data-request="' + esc(r.id) + '">📋 안내 문구 복사</button></div>' +
          '<p class="account-hint">' + (r.phone ? '문자 보내기를 누르면 문자 앱에 <strong>등록 번호와 안내 문구</strong>가 채워져요. 문자 앱에서 <strong>전송</strong>을 눌러야 실제로 보내져요.' : '등록된 휴대폰 번호가 없어요. 공유하기나 복사로 본인 확인한 연락처에 보내 주세요.') +
          (navigator.share ? '' : ' 이 브라우저는 공유하기를 지원하지 않아요. 복사한 뒤 카카오톡 등에 붙여 넣어 주세요.') + '</p>' +
          '<details class="recovery-preview"><summary>보낼 안내 문구 보기</summary><pre>' + esc(text) + '</pre></details></div>';
      } else if (r.status === 'issued') {
        step3 += '<p class="account-hint">코드는 발급한 화면에서만 볼 수 있어요(' + esc(time(r.code_expires_at)) + '까지 유효). 다시 보내야 하면 위에서 재발급하세요.</p>';
      } else if (r.status === 'used') {
        step3 += '<p class="account-hint">회원이 코드를 입력했어요.</p>';
      } else {
        step3 += '<p class="account-hint">코드를 발급하면 여기서 문자·공유·복사로 보낼 수 있어요.</p>';
      }
      if (r.contacted_via) step3 += '<p class="recovery-contacted">' + esc(CHANNEL[r.contacted_via]) + ' · ' + esc(time(r.contacted_at)) +
        (r.contacted_via === 'sms' ? '<br><small>앱은 실제 발송 여부를 알 수 없어요. 문자 앱에서 전송했는지 확인해 주세요.</small>' : '') + '</p>';
      if (r.code_state === 'expired' || r.code_state === 'locked' || r.code_state === 'cancelled') step3 += '<p class="recovery-contacted" data-error>이전 코드는 ' +
        (r.code_state === 'expired' ? '만료됐어요(15분).' : r.code_state === 'locked' ? '5번 틀려 잠겼어요.' : '취소됐어요.') + ' 본인 확인 후 다시 발급해 주세요.</p>';
      step3 += '</li>';
      const step4 = '<li class="' + (r.status === 'used' ? 'is-now' : '') + '"><h3>회원이 새 비밀번호 설정</h3><p class="account-hint">' +
        (r.status === 'used' ? '회원이 코드를 입력했어요. 새 비밀번호 저장을 확인하고 있어요.' : '회원이 코드로 새 비밀번호를 저장하면 이 요청이 자동으로 ‘복구 완료’로 바뀌어요.') + '</p></li>';
      return '<article class="recovery-request" data-request="' + esc(r.id) + '" data-status="' + esc(r.status) + '"' + (focused === r.id ? ' data-focus' : '') + ' tabindex="-1">' + head +
        '<ol class="recovery-flow">' + step1 + step2 + step3 + step4 + '</ol>' +
        (r.own ? '' : '<details class="recovery-close"><summary>요청 종료</summary><form data-inbox="close" data-request="' + esc(r.id) + '">' +
          '<label>종료 이유<select name="reason" required>' + Object.entries(CLOSE).map(([v, l]) => '<option value="' + v + '">' + l + '</option>').join('') + '</select></label>' +
          '<p class="account-hint">종료하면 이 요청으로 발급한 코드도 더 쓸 수 없어요.</p><button type="submit">요청 종료</button></form></details>') +
        '</article>';
    }

    function render() {
      const open = rows.filter(r => ['new', 'issued', 'used'].includes(r.status));
      // 24시간 안에 끝난 요청은 펼쳐 보여 준다(방금 '복구 완료'로 바뀐 것을 바로 확인). 그보다 오래된 것은 접어 둔다.
      const finished = r => new Date(r.completed_at || r.closed_at || r.last_requested_at).getTime();
      const recent = rows.filter(r => !open.includes(r) && Date.now() - finished(r) < 86400000);
      const done = rows.filter(r => !open.includes(r) && !recent.includes(r));
      const count = open.filter(r => !r.own).length;
      const badge = $('[data-inbox-count]');
      badge.hidden = !count; badge.textContent = '미처리 ' + count + '건';
      // 입력 중인 내용(본인 확인 방법·메모)은 다시 그려도 지키도록 저장해 두었다가 되돌린다.
      const kept = {};
      box.querySelectorAll('form[data-inbox="issue"]').forEach(f => { kept[f.dataset.request] = { v: f.elements.verified_by.value, n: f.elements.note.value, c: f.elements.confirmed.checked }; });
      $('[data-inbox-list]').innerHTML = (open.length ? open.map(card).join('') : '<p class="recovery-empty">처리할 복구 요청이 없어요.</p>') +
        (recent.length ? '<h3 class="recovery-subhead">오늘 처리된 요청</h3>' + recent.map(card).join('') : '') +
        (done.length ? '<details class="recovery-done-list"><summary>최근 7일 처리된 요청 (' + done.length + ')</summary>' + done.map(card).join('') + '</details>' : '');
      box.querySelectorAll('form[data-inbox="issue"]').forEach(f => { const k = kept[f.dataset.request]; if (k) { f.elements.verified_by.value = k.v; f.elements.note.value = k.n; f.elements.confirmed.checked = k.c; } });
      tick();
      if (focused) {
        const target = box.querySelector('[data-request="' + CSS.escape(focused) + '"]');
        if (target) {
          if (target.closest('details')) target.closest('details').open = true;
          target.setAttribute('data-focus', '');
          target.scrollIntoView({ block: 'start' });
          target.focus({ preventScroll: true });
        } else if (rows.length) note('알림의 요청은 이미 처리됐거나 만료됐어요.');
        focused = '';
      }
      clearInterval(ticking);
      if (Object.keys(issued).length) ticking = setInterval(tick, 1000);
    }
    function tick() {
      box.querySelectorAll('[data-countdown]').forEach(el => {
        const left = Math.max(0, Math.round((new Date(el.dataset.countdown).getTime() - Date.now()) / 1000));
        el.textContent = left ? '남은 시간 ' + Math.floor(left / 60) + '분 ' + String(left % 60).padStart(2, '0') + '초' : '만료됐어요. 필요하면 다시 발급하세요.';
        el.dataset.state = left ? (left < 120 ? 'soon' : '') : 'off';
      });
    }
    async function load() {
      rows = await call({ action: 'requests' });
      // 완료·종료된 요청의 코드는 화면에서도 지운다.
      for (const id of Object.keys(issued)) if (!rows.some(r => r.id === id && r.status === 'issued')) delete issued[id];
      render();
      schedule();
    }
    // 화면을 보고 있을 때만 새로 고친다: 코드 발급 뒤에는 15초, 평소에는 60초.
    function schedule() {
      clearTimeout(timer);
      if (document.hidden) return;
      const waiting = rows.some(r => r.status === 'issued' || r.status === 'used');
      timer = setTimeout(() => { if (!busy) void load().catch(() => {}); else schedule(); }, waiting ? 15000 : 60000);
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !busy) void load().catch(() => {}); else clearTimeout(timer); });

    box.addEventListener('submit', event => {
      event.preventDefault();
      event.stopPropagation();
      const form = event.target;
      const r = rows.find(x => x.id === form.dataset.request);
      if (!r) return;
      if (form.dataset.inbox === 'issue') {
        void guard(async () => {
          if (!form.elements.verified_by.value || !form.elements.confirmed.checked) throw new Error('본인 확인 방법을 고르고 “본인임을 확인했어요”에 체크해 주세요.');
          const result = await call({ action: 'issue', account: r.account, request: r.id, verified_by: form.elements.verified_by.value, note: form.elements.note.value, confirmed: 'true' });
          issued[r.id] = result;
          await load();
          note('복구 코드를 발급했어요. 아래 ‘문자 보내기’로 회원에게 보내 주세요.');
          box.querySelector('[data-code-box="' + CSS.escape(r.id) + '"]')?.scrollIntoView({ block: 'center' });
        });
      } else if (form.dataset.inbox === 'close') {
        void guard(async () => {
          const result = await call({ action: 'close', id: r.id, reason: form.elements.reason.value });
          delete issued[r.id];
          await load();
          note(result.closed ? '요청을 종료했어요.' : '이미 끝난 요청이에요.');
        });
      }
    });
    function contacted(id, via) {
      void call({ action: 'contacted', id, via }).then(() => {
        const r = rows.find(x => x.id === id);
        if (r) { r.contacted_via = via; r.contacted_at = new Date().toISOString(); }
        const li = box.querySelector('[data-code-box="' + CSS.escape(id) + '"]')?.closest('li');
        if (li && r) {
          li.querySelector('.recovery-contacted')?.remove();
          li.insertAdjacentHTML('beforeend', '<p class="recovery-contacted">' + esc(CHANNEL[via]) + ' · ' + esc(time(r.contacted_at)) +
            (via === 'sms' ? '<br><small>앱은 실제 발송 여부를 알 수 없어요. 문자 앱에서 전송했는지 확인해 주세요.</small>' : '') + '</p>');
        }
      }, () => {});
    }
    box.addEventListener('click', event => {
      const send = event.target.closest('[data-send]');
      if (send) {
        const id = send.dataset.request;
        const code = issued[id];
        if (!code) return;
        const text = message(code.code);
        if (send.dataset.send === 'sms') {
          // 기본 동작(sms: 링크)은 그대로 문자 앱을 연다. 연 사실만 기록한다(실제 발송 여부는 알 수 없음).
          contacted(id, 'sms');
          note('문자 앱을 열었어요. 받는 사람과 내용을 확인하고 전송을 눌러 주세요.');
        } else if (send.dataset.send === 'share') {
          void navigator.share({ title: '이청 Trip 비밀번호 복구 코드', text }).then(() => { contacted(id, 'share'); note('공유 화면으로 보냈어요. 받는 사람이 본인인지 확인해 주세요.'); },
            error => { if (error?.name !== 'AbortError') note('공유하지 못했어요. 안내 문구를 복사해 보내 주세요.', true); });
        } else {
          void Promise.resolve(navigator.clipboard?.writeText(text)).then(() => {
            if (!navigator.clipboard) throw new Error('no clipboard');
            contacted(id, 'copy'); note('안내 문구를 복사했어요. 본인 확인한 연락처로 보내 주세요.');
          }).catch(() => note('복사하지 못했어요. ‘보낼 안내 문구 보기’를 열어 길게 눌러 복사해 주세요.', true));
        }
        return;
      }
      const alert = event.target.closest('[data-alert]');
      if (alert) void guard(() => alertAction(alert.dataset.alert));
    });

    // ---------- 이 기기 알림 (Web Push) ----------
    const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    const homeScreen = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    function renderAlerts() {
      const line = $('[data-alert-status]');
      const on = $('[data-alert="on"]'), test = $('[data-alert="test"]'), off = $('[data-alert="off"]');
      const enabled = !!alertState?.enabled;
      on.hidden = enabled || !pushSupported || (isIos() && !homeScreen) || !alertState?.key || Notification.permission === 'denied';
      test.hidden = !enabled;
      off.hidden = !enabled;
      if (!pushSupported) line.textContent = isIos() && !homeScreen ? '아이폰·아이패드는 Safari에서 ‘홈 화면에 추가’한 이청 Trip 앱에서 알림을 켜 주세요.' : '이 브라우저에서는 기기 알림을 받을 수 없어요. 마이 메뉴의 미처리 건수와 이 목록에서 확인해 주세요.';
      else if (isIos() && !homeScreen) line.textContent = '아이폰·아이패드는 Safari에서 ‘홈 화면에 추가’한 이청 Trip 앱에서 알림을 켜 주세요.';
      else if (Notification.permission === 'denied') line.textContent = '이 기기에서 이청 Trip 알림이 꺼져 있어요. 기기 설정에서 알림을 허용해 주세요.';
      else if (enabled) line.textContent = '🔔 이 기기로 복구 요청 알림을 받아요(앱을 닫아도 와요). 알림에는 회원 이름·번호가 나오지 않아요.';
      else if (alertState && !alertState.key) line.textContent = '알림 서버 설정 전이에요. 마이 메뉴의 미처리 건수와 이 목록에서 확인해 주세요.';
      else if (alertState) line.textContent = '알림을 켜면 앱을 닫아 두어도 새 요청이 오면 이 기기로 알려 드려요.';
    }
    async function alertsInit() {
      try {
        if (pushSupported && !(isIos() && !homeScreen)) {
          await navigator.serviceWorker.register('sw.js');
          registration = await navigator.serviceWorker.ready;
          subscription = await registration.pushManager.getSubscription();
        }
        alertState = await call({ action: 'alert-state', endpoint: subscription?.endpoint || null });
      } catch { alertState = null; }
      renderAlerts();
    }
    async function alertAction(kind) {
      if (kind === 'on') {
        if (!registration || !alertState?.key) throw new Error('알림을 준비하지 못했어요. 화면을 새로 고쳐 주세요.');
        if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') throw new Error('알림이 허용되지 않았어요. 기기 설정에서 이청 Trip 알림을 허용해 주세요.');
        // 모임 알림과 같은 구독을 함께 쓴다(같은 서버 키). 없을 때만 새로 만든다. 푸시 서비스가 만료를 알린 구독만 바꾼다.
        if (subscriptionExpired && subscription) { await subscription.unsubscribe().catch(() => {}); subscription = null; }
        subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(alertState.key) });
        const info = subscription.toJSON();
        await call({ action: 'alert-register', endpoint: info.endpoint, auth: info.keys.auth, p256dh: info.keys.p256dh });
        alertState = { ...alertState, enabled: true };
        note('이 기기에서 복구 요청 알림을 켰어요. ‘시험 알림 보내기’로 실제로 오는지 확인해 보세요.' +
          (subscriptionExpired ? ' 만료된 구독을 새로 만들었어요. 모임 알림도 쓰신다면 길동무 › 알림 설정에서 다시 켜 주세요.' : ''));
        subscriptionExpired = false;
      } else if (kind === 'off') {
        await call({ action: 'alert-unregister', endpoint: subscription?.endpoint || '' });
        alertState = { ...alertState, enabled: false };
        note('이 기기의 복구 요청 알림을 껐어요. 모임 알림은 그대로예요.');
      } else if (kind === 'test') {
        if ('Notification' in window && Notification.permission === 'denied') throw new Error('이 기기에서 이청 Trip 알림이 꺼져 있어요(기기 알림 권한 미허용). 기기 설정에서 알림을 허용해 주세요.');
        const result = await app.functions.invoke('travel-password', { body: { action: 'alert-test' } });
        const status = result.error?.context?.status;
        if (status === 404 || (!result.data && !status)) throw new Error(status === 404 ? '알림 서버 기능이 아직 준비되지 않았어요. (Edge Function 배포 전)' : '서버에 연결하지 못했어요.');
        if (status === 401 || status === 403) throw new Error('운영자 로그인을 확인하지 못했어요. 다시 로그인해 주세요.');
        const r = result.data || {};
        // 결과를 그대로 구분해서 보여 준다. '접수'는 푸시 서비스가 받았다는 뜻이고, 휴대폰 표시는 운영자가 확인해야 한다.
        if (r.expired) {
          try { alertState = await call({ action: 'alert-state', endpoint: subscription?.endpoint || null }); } catch {}
          if (!alertState?.enabled) subscriptionExpired = true;
        }
        const expiredNote = r.expired ? ' 만료된 구독 ' + r.expired + '개는 지웠어요.' : '';
        if (r.accepted || r.sent) {
          note('푸시 서비스가 시험 알림을 접수했어요(기기 ' + (r.accepted || r.sent) + '대).' + expiredNote +
            ' 접수는 실제 수신을 보장하지 않아요. 몇 초 안에 이 기기에 알림이 뜨는지 확인하고, 안 뜨면 기기 알림 설정·방해 금지 모드를 확인해 주세요.');
          return;
        }
        const reasons = {
          no_devices: '알림 받을 기기가 등록돼 있지 않아요. ‘이 기기에서 요청 알림 받기’를 눌러 주세요.',
          expired: '이 기기의 알림 구독이 만료돼 지웠어요. ‘이 기기에서 요청 알림 받기’를 다시 눌러 새로 등록해 주세요.',
          vapid_missing: '알림 서버 키를 찾지 못했어요(운영 설정 필요). 그동안은 마이 메뉴의 미처리 건수로 확인해 주세요.',
          vapid_mismatch: '알림 서버의 공개키와 비공개키가 짝이 맞지 않아요(운영 설정 확인 필요). 그동안은 마이 메뉴의 미처리 건수로 확인해 주세요.',
          vapid_key: '알림 서버 키 형식이 올바르지 않아요(운영 설정 확인 필요).',
          push_rejected: '푸시 서비스가 서버 키를 거부했어요(운영 설정 확인 필요).',
          send_failed: '푸시 서비스로 보내지 못했어요(네트워크 또는 푸시 서비스 오류). 잠시 뒤 다시 시도해 주세요.',
        };
        throw new Error((reasons[r.reason] || reasons.send_failed) + (r.reason === 'expired' ? '' : expiredNote));
      }
    }

    void alertsInit();
    void guard(load);
  };
})();
