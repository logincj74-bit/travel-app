// ICHEONG ONE ID — Trip 운영자 화면(operator.html) 연결부. 공통 화면은 icheong-one-id.js.
// - 비밀번호는 중앙 인증 서버(이청닷컴·Edu 공용) 한 곳에만 있다. Trip 은 비밀번호를 받지 않는다.
// - 통합 로그인: 중앙 로그인 → 중앙 토큰을 travel-central-admin 함수로 보내 일회용 token_hash 를 받음 → Trip verifyOtp.
// - 비밀번호 변경: 공통 화면이 재인증 → 변경 → 중앙 다른 세션 폐기 → Trip 운영자 세션 폐기 → 이 기기 Trip 다시 연결.
// - 기존 Trip 일반 회원 로그인·운영자 비밀번호 로그인은 바꾸지 않는다.
(() => {
  'use strict';
  const CENTRAL_URL = 'https://atgduegsperebglquevq.supabase.co';
  const CENTRAL_KEY = 'sb_publishable_BVuacZ5YlxffqKvInerlbw_iAYWm9tC';
  // 비밀번호 찾기 메일은 이청닷컴 관리자 화면에서 새 비밀번호를 정한다(세 서비스 공용 중앙 계정).
  const RESET_REDIRECT = 'https://icheong.com/admin/';
  let central = null;
  // detectSessionInUrl: false — Trip 주소창의 토큰은 Trip 자체 로그인 몫이므로 중앙 클라이언트가 가져가지 않는다.
  const centralClient = () => central ??= supabase.createClient(CENTRAL_URL, CENTRAL_KEY,
    { auth: { storageKey: 'icheong-central-admin-v1', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  const oneId = () => window.IcheongOneId;
  // 이 기기의 Trip 세션을 자동 로그인(SSO)으로 만들었다는 표시 (sso.html 이 남긴다). 값은 Trip 계정 id 뿐.
  const SSO_FLAG = 'icheong-sso-trip';

  async function callFunction(app, action, token) {
    const { data, error } = await app.functions.invoke('travel-central-admin', { body: { action, central_token: token } });
    if (!error) return data;
    let code = '';
    try { code = (await error.context.json()).error; } catch { code = ''; }
    throw new (oneId().OneIdError)(code);
  }

  // 중앙 토큰을 새로 고친 뒤(5분 이내 발급) Trip 세션으로 교환한다.
  async function exchange(app) {
    const { data, error } = await centralClient().auth.refreshSession();
    if (error || !data.session) throw new (oneId().OneIdError)('central_session');
    const out = await callFunction(app, 'exchange', data.session.access_token);
    const verified = await app.auth.verifyOtp({ token_hash: out.token_hash, type: out.type });
    if (verified.error) throw new Error('Trip 로그인을 마치지 못했어요. 다시 시도해 주세요.');
  }

  // sso.html(자동 로그인)이 쓰는 연결부
  window.icheongCentralAdmin = { client: centralClient, exchange, SSO_FLAG };

  // 로그인 전·운영자가 아닐 때: 통합 관리자 로그인
  window.mountCentralLogin = (host, app) => oneId()?.mountLogin(host, {
    central: centralClient(), redirectTo: RESET_REDIRECT,
    onLogin: async () => { await exchange(app); location.reload(); },
  });

  // 운영자일 때: 계정 설정
  window.mountCentralAccount = async (host, app) => {
    if (!oneId()) return;
    const c = centralClient();
    const box = await oneId().mountAccount(host, {
      central: c, service: 'trip', redirectTo: RESET_REDIRECT,
      revokeTrip: token => callFunction(app, 'revoke', token),
      rejoin: () => exchange(app),
      // 이 기기: Trip 운영자 세션 폐기 + 이 기기 묶음의 중앙 세션(이청닷컴·Edu 포함) 폐기 (icheong-sso.js)
      onLogout: async () => {
        try {
          if (window.IcheongSso) await window.IcheongSso.logoutDevice(c);
          else {
            const { data } = await c.auth.refreshSession();
            if (data?.session) await callFunction(app, 'revoke', data.session.access_token).catch(() => {});
            await c.auth.signOut({ scope: 'local' });
          }
        } finally {
          localStorage.removeItem(SSO_FLAG);
          await app.auth.signOut({ scope: 'local' });
          location.href = 'account.html';
        }
      },
      onLogoutAll: async () => {
        try { if (window.IcheongSso) await window.IcheongSso.logoutAll(c); else await c.auth.signOut({ scope: 'global' }); }
        finally {
          localStorage.removeItem(SSO_FLAG);
          await app.auth.signOut({ scope: 'local' });
          location.href = 'account.html';
        }
      },
    });
    if (box) return;
    const hint = document.createElement('section');
    hint.className = 'one-id';
    hint.innerHTML = '<p class="one-id-brand">ICHEONG ONE ID</p><h2>계정 설정</h2><p class="one-id-hint">이 기기는 Trip 자체 비밀번호로 로그인했어요. ' +
      '통합 관리자로 로그인하면 이청닷컴·이청 Edu와 같은 비밀번호를 여기서 관리할 수 있어요.</p>';
    host.appendChild(hint);
    window.mountCentralLogin(hint, app);
  };
})();
