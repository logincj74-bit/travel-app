// 이청 통합 관리자 로그인과 계정 설정 (운영자 화면 operator.html 전용)
// 설계: icheong-edu docs/ICHEONG_ADMIN_SSO_DESIGN.md (PR #39)
// - 비밀번호는 중앙 인증 서버(이청닷컴·Edu 공용) 한 곳에만 있다. Trip 은 비밀번호를 받지 않는다.
// - 통합 로그인: 중앙 로그인 → 중앙 토큰을 travel-central-admin 함수로 보내 일회용 token_hash 를 받음 → Trip verifyOtp.
// - 비밀번호 변경: 현재 비밀번호로 중앙 재로그인 → 변경 → 중앙의 다른 세션 폐기 → Trip 운영자 세션 폐기 → 새 세션으로 다시 교환.
// - 기존 Trip 일반 회원 로그인·운영자 비밀번호 로그인은 바꾸지 않는다.
(() => {
  'use strict';
  const CENTRAL_URL = 'https://atgduegsperebglquevq.supabase.co';
  const CENTRAL_KEY = 'sb_publishable_BVuacZ5YlxffqKvInerlbw_iAYWm9tC';
  const RESET_REDIRECT = 'https://logincj74-bit.github.io/icheong-edu/';
  const MESSAGES = {
    origin: '허용되지 않은 주소에서 요청했어요.', bad_request: '요청 형식이 올바르지 않아요.',
    central_session: '통합 로그인이 끝났어요. 다시 로그인해 주세요.', stale_token: '로그인 확인 시간이 지났어요. 다시 시도해 주세요.',
    forbidden: '이 계정은 Trip 운영자로 연결되지 않았어요.', replay: '이미 사용한 로그인 확인이에요. 다시 로그인해 주세요.',
    rate_limited: '잠시 뒤 다시 시도해 주세요. (1시간 20회 제한)', server_error: '처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  let central = null;
  const centralClient = () => central ??= supabase.createClient(CENTRAL_URL, CENTRAL_KEY,
    { auth: { storageKey: 'icheong-central-admin-v1', persistSession: true, autoRefreshToken: true } });

  async function callFunction(app, action, token) {
    const { data, error } = await app.functions.invoke('travel-central-admin', { body: { action, central_token: token } });
    if (!error) return data;
    let code = '';
    try { code = (await error.context.json()).error; } catch { code = ''; }
    throw new Error(MESSAGES[code] || MESSAGES.server_error);
  }

  // 중앙 토큰을 새로 고친 뒤(5분 이내 발급) Trip 세션으로 교환한다.
  async function exchange(app) {
    const c = centralClient();
    const { data, error } = await c.auth.refreshSession();
    if (error || !data.session) throw new Error(MESSAGES.central_session);
    const out = await callFunction(app, 'exchange', data.session.access_token);
    const verified = await app.auth.verifyOtp({ token_hash: out.token_hash, type: out.type });
    if (verified.error) throw new Error('Trip 로그인을 마치지 못했어요. 다시 시도해 주세요.');
  }

  function passwordField(name, label, autocomplete) {
    return '<label>' + label + '<span class="central-pw"><input name="' + name + '" type="password" autocomplete="' + autocomplete +
      '" minlength="8" maxlength="72" required><button type="button" data-eye aria-pressed="false" aria-label="비밀번호 표시">👁</button></span></label>';
  }
  function wireEyes(box) {
    box.querySelectorAll('[data-eye]').forEach(button => button.addEventListener('click', () => {
      const input = button.previousElementSibling;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(show));
      button.setAttribute('aria-label', show ? '비밀번호 숨기기' : '비밀번호 표시');
    }));
  }

  // 로그인 전·운영자가 아닐 때: 통합 관리자 로그인
  window.mountCentralLogin = (host, app) => {
    const box = document.createElement('section');
    box.className = 'central-admin';
    box.innerHTML = '<h2>🔐 이청 통합 관리자 로그인</h2>' +
      '<p class="account-hint">이청닷컴·이청 Edu와 같은 관리자 계정으로 로그인해요. 일반 회원은 기존 로그인을 그대로 쓰세요.</p>' +
      '<form data-central="login"><label>로그인 이메일<input name="email" type="email" autocomplete="username" required></label>' +
      passwordField('password', '비밀번호', 'current-password') +
      '<button type="submit">통합 관리자로 로그인</button> <button type="button" data-central="forgot">비밀번호 찾기</button></form>' +
      '<p data-central-note role="status" aria-live="polite"></p>';
    host.appendChild(box);
    wireEyes(box);
    const note = (text, error = false) => { const el = box.querySelector('[data-central-note]'); el.textContent = text; el.toggleAttribute('data-error', error); };
    const form = box.querySelector('[data-central="login"]');
    let busy = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return; busy = true; note('확인하고 있어요…');
      try {
        const { error } = await centralClient().auth.signInWithPassword({ email: form.email.value.trim(), password: form.password.value });
        if (error) throw new Error('이메일 또는 비밀번호를 확인해 주세요.');
        form.password.value = '';
        await exchange(app);
        note('로그인했어요.');
        location.reload();
      } catch (e) { note(e.message, true); } finally { busy = false; }
    });
    box.querySelector('[data-central="forgot"]').addEventListener('click', async () => {
      if (!form.email.reportValidity()) return;
      await centralClient().auth.resetPasswordForEmail(form.email.value.trim(), { redirectTo: RESET_REDIRECT });
      note('등록된 관리자 계정이라면 비밀번호 재설정 메일을 보냈어요. 메일의 링크에서 새 비밀번호를 정하면 세 서비스 모두 적용돼요.');
    });
  };

  // 운영자일 때: 계정 설정
  window.mountCentralAccount = async (host, app) => {
    const box = document.createElement('section');
    box.className = 'central-admin';
    host.appendChild(box);
    const c = centralClient();
    const { data: s } = await c.auth.getSession();
    if (!s.session) {
      box.innerHTML = '<h2>⚙️ 계정 설정</h2><p class="account-hint">이 기기는 Trip 자체 비밀번호로 로그인했어요. 통합 관리자로 다시 로그인하면 이청닷컴·이청 Edu와 같은 비밀번호를 관리할 수 있어요.</p>';
      window.mountCentralLogin(box, app);
      return;
    }
    const user = s.session.user;
    const { data: who } = await c.rpc('icheong_central_session');
    const services = [['이청닷컴', who?.home_admin], ['이청 Edu', who?.edu_admin], ['이청 Trip', true]]
      .map(([name, on]) => esc(name) + (on ? ' ✓' : ' –')).join(' · ');
    box.innerHTML = '<h2>⚙️ 계정 설정</h2>' +
      '<p>관리자 이름: <strong>' + esc(user.user_metadata?.display_name || user.user_metadata?.full_name || '원장') + '</strong></p>' +
      '<p>로그인 이메일: <strong>' + esc(user.email) + '</strong></p>' +
      '<p>연결된 서비스: ' + services + '</p>' +
      '<form data-central="password"><h3>비밀번호 변경</h3>' +
      passwordField('current', '현재 비밀번호', 'current-password') +
      passwordField('next', '새로운 비밀번호 (8자 이상)', 'new-password') +
      passwordField('again', '새로운 비밀번호 재입력', 'new-password') +
      '<button type="submit">비밀번호 변경</button> <button type="button" data-central="forgot">비밀번호 찾기</button></form>' +
      '<p class="account-hint">변경하면 이청닷컴·이청 Edu·이청 Trip 모두 새 비밀번호로 로그인해요. 다른 기기의 관리자 로그인은 모두 끝나요.</p>' +
      '<button type="button" data-central="logout">로그아웃</button>' +
      '<p data-central-note role="status" aria-live="polite"></p>';
    wireEyes(box);
    const note = (text, error = false) => { const el = box.querySelector('[data-central-note]'); el.textContent = text; el.toggleAttribute('data-error', error); };
    const form = box.querySelector('[data-central="password"]');
    let busy = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      if (form.next.value !== form.again.value) { note('새 비밀번호가 서로 달라요.', true); return; }
      if (form.next.value === form.current.value) { note('지금과 다른 비밀번호를 입력해 주세요.', true); return; }
      busy = true; note('변경하고 있어요…');
      try {
        // 1) 재인증: 현재 비밀번호로 중앙 로그인 (새 세션)
        const re = await c.auth.signInWithPassword({ email: user.email, password: form.current.value });
        if (re.error) throw new Error('현재 비밀번호가 맞지 않아요.');
        // 2) 변경
        const up = await c.auth.updateUser({ password: form.next.value });
        if (up.error) throw new Error('새 비밀번호를 저장하지 못했어요. 더 길거나 다른 비밀번호로 시도해 주세요.');
        form.reset();
        // 3) 중앙의 다른 세션 폐기 (이청닷컴·Edu 의 다른 기기 포함)
        await c.auth.signOut({ scope: 'others' });
        // 4) Trip 운영자 세션 폐기 후 5) 새 중앙 세션으로 다시 교환
        const { data: fresh } = await c.auth.refreshSession();
        await callFunction(app, 'revoke', fresh.session.access_token);
        await exchange(app);
        note('비밀번호를 변경했어요. 이청닷컴·이청 Edu·이청 Trip 모두 새 비밀번호로 로그인해 주세요.');
      } catch (e) { note(e.message, true); } finally { busy = false; }
    });
    box.querySelector('[data-central="forgot"]').addEventListener('click', async () => {
      await c.auth.resetPasswordForEmail(user.email, { redirectTo: RESET_REDIRECT });
      note('비밀번호 재설정 메일을 보냈어요.');
    });
    box.querySelector('[data-central="logout"]').addEventListener('click', async () => {
      try {
        const { data: cur } = await c.auth.getSession();
        if (cur.session) await callFunction(app, 'revoke', cur.session.access_token).catch(() => {});
      } finally {
        await c.auth.signOut({ scope: 'local' });
        await app.auth.signOut({ scope: 'local' });
        location.href = 'account.html';
      }
    });
  };
})();
