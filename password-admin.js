// v0.6.77 앱 운영 › 회원 관리 › 임시 비밀번호(일회용 복구 코드) 발급
// 운영자 권한은 서버(travel_password_recovery)가 확인한다. 이 화면은 운영자에게만 붙는다(operator.js가 status.operator일 때 호출).
// 복구 코드 원문은 발급 응답으로 한 번만 받아 이 화면에만 보여 주고, 저장하지 않는다.
(() => {
  'use strict';
  const METHODS = { call: '등록 휴대폰으로 통화', in_person: '직접 만나 확인', sms: '등록 번호 문자로 확인', other: '기타(메모에 적기)' };
  const STATUS = { open: ['사용 가능', 'open'], used: ['사용됨', 'used'], expired: ['만료', 'off'], cancelled: ['취소', 'off'], reissued: ['재발급으로 무효', 'off'], locked: ['5회 틀려 잠김', 'bad'] };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const time = value => value ? new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

  window.mountPasswordAdmin = (host, app) => {
    const box = document.createElement('section');
    box.className = 'recovery-admin';
    box.innerHTML = '<h2><span class="account-icon" aria-hidden="true">🔐</span>회원 관리 · 임시 비밀번호 발급</h2>' +
      '<p class="account-hint">비밀번호를 잊은 회원에게 <strong>15분 동안 한 번만</strong> 쓸 수 있는 복구 코드를 발급해요. 회원은 로그인 화면 › 비밀번호를 잊으셨나요? › 운영자 복구 코드에서 새 비밀번호를 정해요. <strong>반드시 본인 확인 후</strong> 발급하세요.</p>' +
      '<form data-recovery="search"><label>실명, 닉네임, 이메일 또는 휴대폰 번호<input name="query" autocomplete="off" minlength="2" maxlength="120" required></label><button type="submit">회원 찾기</button></form>' +
      '<p class="recovery-note" data-recovery-note role="status" aria-live="polite"></p>' +
      '<div class="recovery-results" data-recovery-results></div>' +
      '<div data-recovery-issue hidden></div>' +
      '<div class="recovery-code" data-recovery-code hidden></div>' +
      '<details class="recovery-history" data-recovery-history-box><summary>발급 이력 (최근 30건)</summary><div data-recovery-history></div></details>';
    host.appendChild(box);
    const $ = selector => box.querySelector(selector);
    let members = [];
    let picked = null;
    let timer = 0;
    let busy = false;

    const note = (text, error = false) => { const el = $('[data-recovery-note]'); el.textContent = text; el.toggleAttribute('data-error', error); };
    async function call(input) {
      const { data, error } = await app.rpc('travel_password_recovery', { input });
      if (error) {
        const message = String(error.message || '');
        if (error.code === 'PGRST202' || error.code === '42883') throw new Error('복구 코드 서버 기능이 아직 준비되지 않았어요. (SQL 적용 전)');
        if (/access denied|login required/.test(message)) throw new Error('운영자 권한을 확인하지 못했어요. 다시 로그인해 주세요.');
        if (/identity check required/.test(message)) throw new Error('본인 확인 방법을 고르고 “본인임을 확인했어요”에 체크해 주세요.');
        if (/too many codes/.test(message)) throw new Error('한 시간에 발급할 수 있는 수(20건)를 넘었어요. 잠시 뒤 다시 시도해 주세요.');
        if (/invalid query/.test(message)) throw new Error('두 글자 이상 입력해 주세요.');
        if (/member unavailable/.test(message)) throw new Error('이 회원에게는 발급할 수 없어요.');
        throw new Error('처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      }
      return data;
    }
    async function guard(work) {
      if (busy) return;
      busy = true;
      box.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try { await work(); } catch (error) { note(error.message, true); }
      finally { busy = false; box.querySelectorAll('button').forEach(b => { b.disabled = false; }); }
    }

    function showResults() {
      $('[data-recovery-results]').innerHTML = members.length ? members.map(m =>
        '<button type="button" class="recovery-member' + (picked?.id === m.id ? ' is-picked' : '') + '" data-pick="' + esc(m.id) + '">' +
        '<strong>' + esc(m.name || m.nickname || '이름 없음') + '</strong>' + (m.nickname && m.name ? ' <span>(' + esc(m.nickname) + ')</span>' : '') +
        '<small>' + [m.phone, m.email, m.joined ? m.joined + ' 가입' : ''].filter(Boolean).map(esc).join(' · ') + '</small>' +
        (m.open_until ? '<small class="recovery-badge open">사용 가능한 코드 있음 · ' + esc(time(m.open_until)) + '까지</small>' : '') + '</button>').join('')
        : '';
    }
    function showIssue() {
      const area = $('[data-recovery-issue]');
      if (!picked) { area.hidden = true; area.innerHTML = ''; return; }
      area.hidden = false;
      area.innerHTML = '<form data-recovery="issue" class="recovery-issue">' +
        '<p><strong>' + esc(picked.name || picked.nickname || '회원') + '</strong> 님 본인 확인</p>' +
        '<ul class="recovery-check-list"><li>등록 연락처: ' + esc([picked.phone, picked.email].filter(Boolean).join(' · ') || '없음') + '</li>' +
        '<li>요청한 사람이 이 연락처의 주인인지 확인하세요. 모르는 번호·메일로 온 요청에는 발급하지 마세요.</li></ul>' +
        '<label>본인 확인 방법<select name="verified_by" required><option value="">선택해 주세요</option>' +
        Object.entries(METHODS).map(([v, l]) => '<option value="' + v + '">' + l + '</option>').join('') + '</select></label>' +
        '<label>메모 (선택, 200자)<input name="note" maxlength="200" autocomplete="off" placeholder="예: 12/9 14시 등록 번호로 통화"></label>' +
        '<label class="account-check"><input type="checkbox" name="confirmed" value="true" required><span>본인임을 확인했어요</span></label>' +
        '<button type="submit">' + (picked.open_until ? '복구 코드 재발급 (이전 코드 무효)' : '복구 코드 발급') + '</button></form>';
    }
    function showCode(result) {
      const area = $('[data-recovery-code]');
      clearInterval(timer);
      if (!result) { area.hidden = true; area.innerHTML = ''; return; }
      area.hidden = false;
      const message = '[이청 Trip] 비밀번호 복구 코드: ' + result.code + '\n15분 안에 한 번만 쓸 수 있어요.\n로그인 화면 › 비밀번호를 잊으셨나요? › 운영자 복구 코드에 입력하고 새 비밀번호를 정해 주세요.';
      area.innerHTML = '<p class="recovery-code-label">복구 코드 · ' + esc(picked?.name || picked?.nickname || '회원') + '</p>' +
        '<output class="recovery-code-value" aria-label="복구 코드">' + esc(result.code) + '</output>' +
        '<p class="recovery-countdown" data-countdown></p>' +
        '<p class="account-hint">이 코드는 이 화면을 닫으면 다시 볼 수 없어요. 본인 확인한 연락처로만 전달하세요.</p>' +
        '<div class="recovery-actions"><button type="button" data-copy="code">코드 복사</button><button type="button" data-copy="message">안내 문자 복사</button>' +
        '<button type="button" data-revoke="' + esc(result.id) + '">발급 취소</button></div>';
      area.dataset.code = result.code;
      area.dataset.message = message;
      const until = new Date(result.expires_at).getTime();
      const tick = () => {
        const left = Math.max(0, Math.round((until - Date.now()) / 1000));
        const el = area.querySelector('[data-countdown]');
        if (!el) return clearInterval(timer);
        el.textContent = left ? '남은 시간 ' + Math.floor(left / 60) + '분 ' + String(left % 60).padStart(2, '0') + '초' : '만료됐어요. 필요하면 다시 발급하세요.';
        el.dataset.state = left ? (left < 120 ? 'soon' : '') : 'off';
        if (!left) clearInterval(timer);
      };
      tick();
      timer = setInterval(tick, 1000);
    }
    async function loadHistory() {
      const rows = await call({ action: 'history' });
      $('[data-recovery-history]').innerHTML = rows.length ? '<ul class="recovery-history-list">' + rows.map(r => {
        const [label, tone] = STATUS[r.status] || [r.status, 'off'];
        return '<li><span class="recovery-badge ' + tone + '">' + esc(label) + '</span> <strong>' + esc(r.member) + '</strong>' +
          '<small>' + esc(time(r.created_at)) + ' 발급 · ' + esc(r.issued_by) + ' · ' + esc(METHODS[r.verified_by] || r.verified_by) +
          (r.attempts ? ' · 틀린 횟수 ' + r.attempts : '') + (r.used_at ? ' · ' + esc(time(r.used_at)) + ' 사용' : '') + '</small>' +
          (r.note ? '<small>메모: ' + esc(r.note) + '</small>' : '') +
          (r.status === 'open' ? '<button type="button" data-revoke="' + esc(r.id) + '">발급 취소</button>' : '') + '</li>';
      }).join('') + '</ul>' : '<p class="account-hint">발급 이력이 없어요.</p>';
    }

    box.addEventListener('submit', event => {
      event.preventDefault();
      event.stopPropagation();
      const form = event.target;
      if (form.dataset.recovery === 'search') {
        void guard(async () => {
          note('');
          picked = null; showIssue(); showCode(null);
          members = await call({ action: 'search', query: form.elements.query.value.trim() });
          showResults();
          note(members.length ? members.length + '명을 찾았어요. 발급할 회원을 고르세요.' : '정확히 일치하는 회원이 없어요. 실명·닉네임·이메일·휴대폰 번호 전체를 입력해 주세요.', !members.length);
        });
      } else if (form.dataset.recovery === 'issue' && picked) {
        void guard(async () => {
          if (!form.elements.verified_by.value || !form.elements.confirmed.checked) throw new Error('본인 확인 방법을 고르고 “본인임을 확인했어요”에 체크해 주세요.');
          const result = await call({ action: 'issue', account: picked.id, verified_by: form.elements.verified_by.value, note: form.elements.note.value, confirmed: 'true' });
          picked = { ...picked, open_until: result.expires_at };
          members = members.map(m => m.id === picked.id ? picked : m);
          showResults(); showIssue(); showCode(result);
          note('복구 코드를 발급했어요.');
          if ($('[data-recovery-history-box]').open) await loadHistory();
        });
      }
    });
    box.addEventListener('click', event => {
      const pick = event.target.closest('[data-pick]');
      if (pick && !busy) {
        picked = members.find(m => m.id === pick.dataset.pick) || null;
        showResults(); showIssue(); showCode(null); note('');
        return;
      }
      const copy = event.target.closest('[data-copy]');
      if (copy) {
        const area = $('[data-recovery-code]');
        const text = copy.dataset.copy === 'code' ? area.dataset.code : area.dataset.message;
        void navigator.clipboard?.writeText(text).then(() => note(copy.dataset.copy === 'code' ? '코드를 복사했어요.' : '안내 문자를 복사했어요. 본인 확인한 연락처로 보내 주세요.'),
          () => note('복사하지 못했어요. 코드를 길게 눌러 직접 복사해 주세요.', true));
        return;
      }
      const revoke = event.target.closest('[data-revoke]');
      if (revoke) {
        void guard(async () => {
          const result = await call({ action: 'revoke', id: revoke.dataset.revoke });
          if ($('[data-recovery-code]').querySelector('[data-revoke="' + revoke.dataset.revoke + '"]')) showCode(null);
          if (picked) { picked = { ...picked, open_until: null }; members = members.map(m => m.id === picked.id ? picked : m); showResults(); showIssue(); }
          note(result.revoked ? '발급을 취소했어요. 그 코드는 더 이상 쓸 수 없어요.' : '이미 사용됐거나 만료된 코드예요.');
          if ($('[data-recovery-history-box]').open) await loadHistory();
        });
      }
    });
    $('[data-recovery-history-box]').addEventListener('toggle', event => {
      if (event.target.open) void guard(loadHistory);
    });
  };
})();
