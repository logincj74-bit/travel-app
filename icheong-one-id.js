// ICHEONG ONE ID — 이청 통합 관리자 계정 설정 (이청닷컴·이청 Edu·이청 Trip 공통 화면)
// 세 저장소에 같은 파일을 둔다. 바꿀 때는 세 곳을 함께 바꾼다.
// - 비밀번호는 중앙 인증 서버(atgduegsperebglquevq) 한 곳에만 있다. 이 파일은 비밀번호를 저장·기록하지 않는다.
// - 비밀번호 변경: 현재 비밀번호로 재인증 → (필요하면 메일 인증 코드) → 변경 → 다른 기기 중앙 세션 폐기
//   → Trip 관리자 세션 폐기 → (Trip 화면이면) 이 기기 Trip 세션 다시 연결.
//   변경 뒤 단계가 실패하면 "부분 완료"로 표시하고, 남은 단계만 다시 시도할 수 있게 기기에 표시를 남긴다(비밀번호·토큰은 남기지 않음).
// - 관리자 여부·이름은 중앙 서버 함수 icheong_central_session() 결과만 쓴다(메타데이터·이메일로 판단하지 않음).
(() => {
  'use strict';
  const TRIP_FUNCTION = 'https://uuyqhqeautyfveprfjxb.supabase.co/functions/v1/travel-central-admin';
  const TRIP_KEY = 'sb_publishable__DfDNDrsRdEk1KzveKbpeQ_K_Ie3o55';
  const MESSAGES = {
    origin: '허용되지 않은 주소에서 요청했어요.', bad_request: '요청 형식이 올바르지 않아요.',
    central_session: '통합 로그인이 끝났어요. 다시 로그인해 주세요.', stale_token: '로그인 확인 시간이 지났어요. 다시 시도해 주세요.',
    revoked_token: '로그인 확인이 만료됐어요. 다시 시도해 주세요.',
    forbidden: '이 계정은 Trip 운영자로 연결되지 않았거나 관리자 권한이 없어요.', replay: '이미 사용한 로그인 확인이에요. 다시 시도해 주세요.',
    rate_limited: '잠시 뒤 다시 시도해 주세요. (1시간 20회 제한)', server_error: '처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  };
  const STEP_LABEL = { others: '다른 기기의 관리자 로그아웃', trip: '이청 Trip 관리자 세션 종료', rejoin: '이 기기의 Trip 관리자 다시 연결' };
  const SERVICE_LABEL = { home: '이청닷컴', edu: '이청 Edu', trip: '이청 Trip' };
  const MIN_LENGTH = 8;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const pendingKey = id => 'icheong-one-id-pending:' + id;
  const readPending = id => { try { const v = JSON.parse(localStorage.getItem(pendingKey(id)) || 'null'); return Array.isArray(v) ? v.filter(s => s in STEP_LABEL) : []; } catch { return []; } };
  const writePending = (id, steps) => { try { steps.length ? localStorage.setItem(pendingKey(id), JSON.stringify(steps)) : localStorage.removeItem(pendingKey(id)); } catch {} };

  class OneIdError extends Error { constructor(code) { super(MESSAGES[code] || MESSAGES.server_error); this.code = code; } }

  // 이청닷컴·Edu 화면에서 Trip 관리자 세션을 끝낼 때 (Trip 화면은 앱의 functions.invoke 를 쓴다)
  async function tripFetch(action, token) {
    let res;
    try {
      res = await fetch(TRIP_FUNCTION, { method: 'POST', headers: { 'content-type': 'application/json', apikey: TRIP_KEY },
        body: JSON.stringify({ action, central_token: token }) });
    } catch { throw new OneIdError('server_error'); }
    let body = {};
    try { body = await res.json(); } catch {}
    if (res.ok) return body;
    throw new OneIdError(body?.error);
  }
  const defaultRevokeTrip = token => tripFetch('revoke', token);

  function passwordField(name, label, autocomplete) {
    return '<label class="one-id-field">' + label + '<span class="one-id-pw"><input name="' + name + '" type="password" autocomplete="' + autocomplete +
      '" minlength="' + MIN_LENGTH + '" maxlength="72" required><button type="button" data-eye aria-pressed="false" aria-label="비밀번호 표시">표시</button></span></label>';
  }
  function wireEyes(box) {
    box.querySelectorAll('[data-eye]').forEach(button => button.addEventListener('click', () => {
      const input = button.previousElementSibling, show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(show));
      button.setAttribute('aria-label', show ? '비밀번호 숨기기' : '비밀번호 표시');
      button.textContent = show ? '숨기기' : '표시';
    }));
  }
  function noteOf(box) {
    const el = box.querySelector('[data-one-id-note]');
    return (text, kind = 'info') => { el.textContent = text; el.dataset.kind = kind; };
  }
  function checkNew(next, again, current) {
    if (next.length < MIN_LENGTH) return '새 비밀번호는 ' + MIN_LENGTH + '자 이상이어야 해요.';
    if (next !== again) return '새 비밀번호와 확인 입력이 서로 달라요.';
    if (current !== undefined && next === current) return '지금과 다른 비밀번호를 입력해 주세요.';
    return '';
  }
  function updateError(error) {
    const code = error?.code || '';
    if (code === 'same_password') return '지금과 다른 비밀번호를 입력해 주세요.';
    if (code === 'weak_password') return '더 길고 예측하기 어려운 비밀번호를 입력해 주세요.';
    if (code === 'reauthentication_not_valid') return '메일로 받은 인증 코드가 맞지 않거나 만료됐어요.';
    return '새 비밀번호를 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
  }
  const needsNonce = error => error?.code === 'reauthentication_needed' || /reauthenticat/i.test(error?.message || '');

  // 비밀번호 변경 뒤 단계 실행. 남은(실패한) 단계 목록을 돌려준다.
  async function finishSteps(opts, userId, steps) {
    const { central } = opts;
    const revokeTrip = opts.revokeTrip || defaultRevokeTrip;
    const left = [];
    for (const step of steps) {
      if (step === 'rejoin' && left.includes('trip')) { left.push(step); continue; }
      try {
        if (step === 'others') {
          const r = await central.auth.signOut({ scope: 'others' });
          if (r?.error) throw r.error;
        } else if (step === 'trip') {
          const { data, error } = await central.auth.refreshSession();
          if (error || !data?.session) throw new OneIdError('central_session');
          try { await revokeTrip(data.session.access_token); }
          catch (e) { if (e?.code !== 'forbidden') throw e; }  // Trip 연결이 없는 관리자: 끝낼 Trip 세션이 없다
        } else if (step === 'rejoin') {
          if (opts.rejoin) await opts.rejoin();
        }
      } catch { left.push(step); }
      writePending(userId, [...left, ...steps.slice(steps.indexOf(step) + 1)]);
    }
    writePending(userId, left);
    return left;
  }
  const allSteps = opts => ['others', 'trip', ...(opts.rejoin ? ['rejoin'] : [])];
  function resultText(left) {
    if (!left.length) return ['비밀번호를 변경했어요. 이청닷컴·이청 Edu·이청 Trip 모두 새 비밀번호로 로그인해요. 다른 기기의 관리자 로그인은 모두 끝났어요.', 'ok'];
    return ['비밀번호는 변경됐지만 아직 끝나지 않은 단계가 있어요: ' + left.map(s => STEP_LABEL[s]).join(', ') +
      '. 아래 "남은 단계 다시 시도"를 눌러 주세요.', 'warn'];
  }

  // 로그인 전 (Trip 운영 화면): 통합 관리자 로그인
  function mountLogin(host, opts) {
    const box = document.createElement('section');
    box.className = 'one-id';
    box.innerHTML = '<p class="one-id-brand">ICHEONG ONE ID</p><h2>이청 통합 관리자 로그인</h2>' +
      '<p class="one-id-hint">이청닷컴·이청 Edu·이청 Trip 관리자 계정 하나로 로그인해요. 일반 회원은 기존 로그인을 그대로 쓰세요.</p>' +
      '<form data-one-id="login"><label class="one-id-field">로그인 이메일<input name="email" type="email" autocomplete="username" required></label>' +
      passwordField('password', '비밀번호', 'current-password').replace(' minlength="' + MIN_LENGTH + '"', '') +
      '<div class="one-id-actions"><button type="submit">통합 관리자로 로그인</button><button type="button" data-one-id="forgot">비밀번호 찾기</button></div></form>' +
      '<p data-one-id-note role="status" aria-live="polite"></p>';
    host.appendChild(box);
    wireEyes(box);
    const note = noteOf(box), form = box.querySelector('[data-one-id="login"]');
    let busy = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return; busy = true; note('확인하고 있어요…');
      try {
        const { error } = await opts.central.auth.signInWithPassword({ email: form.email.value.trim(), password: form.password.value });
        form.password.value = '';
        if (error) throw new Error('이메일 또는 비밀번호를 확인해 주세요.');
        if (opts.onLogin) await opts.onLogin();
        note('로그인했어요.', 'ok');
      } catch (e) { note(e.message, 'error'); } finally { busy = false; }
    });
    box.querySelector('[data-one-id="forgot"]').addEventListener('click', async () => {
      if (!form.email.reportValidity()) return;
      await opts.central.auth.resetPasswordForEmail(form.email.value.trim(), { redirectTo: opts.redirectTo || location.origin + location.pathname });
      note('등록된 관리자 계정이라면 비밀번호 재설정 메일을 보냈어요. 메일의 링크에서 새 비밀번호를 정하면 세 서비스 모두 적용돼요.', 'ok');
    });
    return box;
  }

  // 관리자 계정 설정
  async function mountAccount(host, opts) {
    const { central, service } = opts;
    const box = document.createElement('section');
    box.className = 'one-id';
    box.dataset.oneId = 'account';
    host.appendChild(box);
    const { data: s } = await central.auth.getSession();
    const user = s?.session?.user;
    if (!user) { box.remove(); return null; }
    let who = null;
    try { const r = await central.rpc('icheong_central_session'); who = r.error ? null : r.data; } catch { who = null; }
    if (!who?.one_id_admin) { box.remove(); return null; }  // 관리자가 아니면 아무것도 보이지 않는다
    const services = [['home', who.home_admin], ['edu', who.edu_admin], ['trip', service === 'trip' ? true : null]]
      .map(([k, on]) => '<li data-service="' + k + '">' + esc(SERVICE_LABEL[k]) + ' <span>' + (on === true ? '연결됨' : on === false ? '권한 없음' : 'Trip 운영자 연결 시') + '</span></li>').join('');
    box.innerHTML = '<p class="one-id-brand">ICHEONG ONE ID</p><h2>계정 설정</h2>' +
      '<dl class="one-id-info"><dt>관리자 이름</dt><dd data-one-id="name">' + esc(who.display_name || '원장') + '</dd>' +
      '<dt>로그인 이메일</dt><dd data-one-id="email">' + esc(user.email) + '</dd></dl>' +
      '<h3>연결된 서비스</h3><ul class="one-id-services">' + services + '</ul>' +
      '<div data-one-id="pending" hidden><button type="button" data-one-id="retry">남은 단계 다시 시도</button></div>' +
      '<form data-one-id="password"><h3>비밀번호 변경</h3>' +
      passwordField('current', '현재 비밀번호', 'current-password') +
      passwordField('next', '새 비밀번호 (' + MIN_LENGTH + '자 이상)', 'new-password') +
      passwordField('again', '새 비밀번호 확인', 'new-password') +
      '<label class="one-id-field" data-one-id="nonce-field" hidden>메일로 받은 인증 코드<input name="nonce" inputmode="numeric" autocomplete="one-time-code" maxlength="12"></label>' +
      '<div class="one-id-actions"><button type="submit">비밀번호 변경</button><button type="button" data-one-id="forgot">비밀번호 찾기</button></div></form>' +
      '<p class="one-id-hint">어느 서비스에서 바꾸든 이청닷컴·이청 Edu·이청 Trip 모두 새 비밀번호를 써요. 변경하면 이 기기를 뺀 모든 기기의 관리자 로그인이 끝나요.</p>' +
      '<p data-one-id-note role="status" aria-live="polite"></p>' +
      '<div class="one-id-actions"><button type="button" data-one-id="logout">이 기기에서 로그아웃</button>' +
      '<button type="button" data-one-id="logout-all">모든 기기에서 로그아웃</button></div>' +
      '<p class="one-id-hint">이 기기에서 로그아웃하면 이 기기의 이청닷컴·이청 Edu·이청 Trip 관리자 로그인이 함께 끝나요. ' +
      '모든 기기에서 로그아웃하면 다른 기기의 관리자 로그인도 모두 끝나요. 학생·여행 회원 계정에는 영향이 없어요.</p>';
    wireEyes(box);
    const note = noteOf(box), form = box.querySelector('[data-one-id="password"]');
    const pendingBox = box.querySelector('[data-one-id="pending"]'), nonceField = box.querySelector('[data-one-id="nonce-field"]');
    const showPending = () => {
      const left = readPending(user.id);
      pendingBox.hidden = !left.length;
      if (left.length) note(resultText(left)[0], 'warn');
    };
    showPending();
    let busy = false;
    const run = async fn => { if (busy) return; busy = true; box.setAttribute('aria-busy', 'true'); try { await fn(); } finally { busy = false; box.removeAttribute('aria-busy'); } };

    form.addEventListener('submit', event => { event.preventDefault(); run(async () => {
      const bad = checkNew(form.next.value, form.again.value, form.current.value);
      if (bad) { note(bad, 'error'); return; }
      const needCode = !nonceField.hidden;
      if (needCode && !form.nonce.value.trim()) { note('메일로 받은 인증 코드를 입력해 주세요.', 'error'); return; }
      note('변경하고 있어요…');
      if (!needCode) {
        const re = await central.auth.signInWithPassword({ email: user.email, password: form.current.value });
        if (re.error) { note('현재 비밀번호가 맞지 않아요.', 'error'); return; }
      }
      const attrs = { password: form.next.value };
      if (needCode) attrs.nonce = form.nonce.value.trim();
      const up = await central.auth.updateUser(attrs);
      if (up.error) {
        if (needsNonce(up.error) && !needCode) {
          const sent = await central.auth.reauthenticate();
          nonceField.hidden = false;
          note(sent?.error ? '인증 코드를 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.' : '보안 설정에 따라 로그인 이메일로 인증 코드를 보냈어요. 코드를 입력하고 다시 "비밀번호 변경"을 눌러 주세요.', sent?.error ? 'error' : 'info');
          return;
        }
        note(updateError(up.error), 'error'); return;
      }
      form.reset(); nonceField.hidden = true;
      writePending(user.id, allSteps(opts));
      note('비밀번호를 바꿨어요. 다른 기기의 로그인을 정리하고 있어요…');
      const left = await finishSteps(opts, user.id, allSteps(opts));
      pendingBox.hidden = !left.length;
      note(...resultText(left));
    }); });
    box.querySelector('[data-one-id="retry"]').addEventListener('click', () => run(async () => {
      note('남은 단계를 다시 진행하고 있어요…');
      const left = await finishSteps(opts, user.id, readPending(user.id));
      pendingBox.hidden = !left.length;
      note(...resultText(left));
    }));
    box.querySelector('[data-one-id="forgot"]').addEventListener('click', () => run(async () => {
      const r = await central.auth.resetPasswordForEmail(user.email, { redirectTo: opts.redirectTo || location.origin + location.pathname });
      note(r?.error ? '메일을 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.' : '비밀번호 재설정 메일을 보냈어요. 메일의 링크에서 새 비밀번호를 정하면 세 서비스 모두 적용돼요.', r?.error ? 'error' : 'ok');
    }));
    box.querySelector('[data-one-id="logout"]').addEventListener('click', () => run(async () => {
      if (opts.onLogout) await opts.onLogout();
      else if (window.IcheongSso) await window.IcheongSso.logoutDevice(central);
      else await central.auth.signOut({ scope: 'local' });
    }));
    // 모든 기기: Trip 운영자 세션 폐기 + 중앙 세션 전부 폐기 (이 관리자 계정만)
    box.querySelector('[data-one-id="logout-all"]').addEventListener('click', () => run(async () => {
      if (!confirm('모든 기기의 이청닷컴·이청 Edu·이청 Trip 관리자 로그인을 끝낼까요?')) return;
      if (opts.onLogoutAll) await opts.onLogoutAll();
      else if (window.IcheongSso) await window.IcheongSso.logoutAll(central);
      else await central.auth.signOut({ scope: 'global' });
    }));
    return box;
  }

  // 비밀번호 찾기 메일의 링크로 들어온 경우(복구 세션): 새 비밀번호 설정 후 같은 정리 단계를 진행
  function mountRecovery(host, opts) {
    const box = document.createElement('section');
    box.className = 'one-id';
    box.dataset.oneId = 'recovery';
    box.innerHTML = '<p class="one-id-brand">ICHEONG ONE ID</p><h2>새 비밀번호 설정</h2>' +
      '<form data-one-id="recover">' + passwordField('next', '새 비밀번호 (' + MIN_LENGTH + '자 이상)', 'new-password') +
      passwordField('again', '새 비밀번호 확인', 'new-password') +
      '<div class="one-id-actions"><button type="submit">새 비밀번호 저장</button></div></form>' +
      '<div data-one-id="pending" hidden><button type="button" data-one-id="retry">남은 단계 다시 시도</button></div>' +
      '<p data-one-id-note role="status" aria-live="polite"></p>';
    host.appendChild(box);
    wireEyes(box);
    const note = noteOf(box), form = box.querySelector('form'), pendingBox = box.querySelector('[data-one-id="pending"]');
    let busy = false, userId = null;
    const finish = async steps => { const left = await finishSteps(opts, userId, steps); pendingBox.hidden = !left.length; note(...resultText(left)); };
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (busy) return;
      const bad = checkNew(form.next.value, form.again.value);
      if (bad) { note(bad, 'error'); return; }
      busy = true;
      try {
        const up = await opts.central.auth.updateUser({ password: form.next.value });
        if (up.error) { note(updateError(up.error), 'error'); return; }
        userId = up.data?.user?.id || null;
        form.reset(); form.hidden = true;
        // 관리자가 아니면 Trip 단계 없이 다른 기기 로그아웃만
        let admin = false;
        try { const r = await opts.central.rpc('icheong_central_session'); admin = !r.error && r.data?.one_id_admin === true; } catch {}
        const steps = admin ? allSteps(opts) : ['others'];
        if (userId) writePending(userId, steps);
        await finish(steps);
      } finally { busy = false; }
    });
    box.querySelector('[data-one-id="retry"]').addEventListener('click', async () => { if (busy || !userId) return; busy = true; try { await finish(readPending(userId)); } finally { busy = false; } });
    return box;
  }

  // 기존 "비밀번호 찾기" 화면(Edu 등)에서 새 비밀번호를 저장한 직후, 그 계정이 통합 관리자일 때만 Trip 관리자 세션을 끝낸다.
  // 돌려주는 값: 'skipped'(관리자 아님) | 'done' | 'failed'(다음 로그인 때 계정 설정에서 다시 시도하도록 표시를 남김)
  async function revokeTripIfAdmin(central, revokeTrip = defaultRevokeTrip) {
    let who = null;
    try { const r = await central.rpc('icheong_central_session'); who = r.error ? null : r.data; } catch {}
    if (!who?.one_id_admin) return 'skipped';
    const left = await finishSteps({ central, revokeTrip }, who.user_id, ['trip']);
    return left.length ? 'failed' : 'done';
  }

  window.IcheongOneId = { revokeTripIfAdmin, mountLogin, mountAccount, mountRecovery, tripFetch, MESSAGES, OneIdError, _finishSteps: finishSteps, _readPending: readPending };
})();
