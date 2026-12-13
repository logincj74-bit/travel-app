// ICHEONG ONE ID 자동 로그인(SSO) 공통 코드 — 이청닷컴·이청 Edu·이청 Trip 이 같은 파일을 쓴다.
// 방식: OAuth 인가 코드 + PKCE 와 같은 구조.
//   대상(Edu·Trip sso.html): verifier·state 를 이 탭(sessionStorage)에만 두고 이청닷컴 /sso/ 로 이동
//   이청닷컴 /sso/: 관리자 세션으로 60초 일회용 코드 발급 → 대상 sso.html#code=…&state=… (토큰·비밀번호는 주소에 싣지 않음)
//   대상: state 확인 → 중앙 함수 icheong-sso 에 code + verifier → 일회용 token_hash → verifyOtp → 기기 묶음 등록
// 서버 검사: icheong-edu supabase/migrations/20261215090000_icheong_sso.sql
(() => {
  'use strict';
  const CENTRAL_URL = 'https://atgduegsperebglquevq.supabase.co';
  const CENTRAL_KEY = 'sb_publishable_BVuacZ5YlxffqKvInerlbw_iAYWm9tC';
  const HOME_SSO = 'https://icheong.com/sso/';
  // 서버(icheong_sso_redirect_ok)와 같은 목록. 정확히 일치하는 주소로만 돌려보낸다.
  const REDIRECTS = {
    edu: ['https://logincj74-bit.github.io/icheong-edu/sso.html', 'https://edu.icheong.com/sso.html'],
    trip: ['https://logincj74-bit.github.io/travel-app/sso.html', 'https://trip.icheong.com/sso.html'],
  };
  const MESSAGES = {
    login_required: '이청닷컴에 관리자로 로그인되어 있지 않아요. 이청닷컴 관리자 화면에서 먼저 로그인해 주세요.',
    admin_required: '이 계정은 통합 관리자가 아니에요.',
    session_revoked: '이청닷컴 관리자 로그인이 끝났어요. 이청닷컴에서 다시 로그인해 주세요.',
    invalid_grant: '연결 코드가 만료되었거나 이미 사용되었어요. 다시 시도해 주세요.',
    state: '연결 요청을 확인하지 못했어요. 다시 시도해 주세요.',
    forbidden: '관리자 권한을 확인하지 못했어요.',
    rate_limited: '연결 요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.',
    loop: '자동 연결을 잠시 멈췄어요. 아래 버튼으로 다시 시도해 주세요.',
    network: '네트워크 연결을 확인한 뒤 다시 시도해 주세요.',
  };
  const message = code => MESSAGES[code] || '관리자 연결을 마치지 못했어요. 다시 시도해 주세요.';
  class SsoError extends Error { constructor(code) { super(message(code)); this.code = code; } }

  const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const random = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  async function pkce() {
    const verifier = random(48);  // 64자
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    return { verifier, challenge: b64url(digest) };
  }
  const slot = client => 'icheong-sso:' + client;
  const redirectOf = client => location.origin + location.pathname;

  // 대상 화면: 이청닷컴으로 보내기. 같은 탭에서 30초 안에 세 번 넘게 시작하면 멈춘다 (무한 이동 방지).
  async function begin(client) {
    const redirect = redirectOf(client);
    if (!REDIRECTS[client]?.includes(redirect)) throw new SsoError('redirect');
    const recent = JSON.parse(sessionStorage.getItem(slot(client) + ':tries') || '[]').filter(t => Date.now() - t < 30000);
    if (recent.length >= 3) throw new SsoError('loop');
    sessionStorage.setItem(slot(client) + ':tries', JSON.stringify([...recent, Date.now()]));
    const { verifier, challenge } = await pkce();
    const state = random(24);
    sessionStorage.setItem(slot(client), JSON.stringify({ verifier, state, at: Date.now() }));
    const q = new URLSearchParams({ client, redirect_uri: redirect, state, code_challenge: challenge });
    location.replace(HOME_SSO + '?' + q);
  }

  // 대상 화면: 돌아온 주소의 #code·#error 를 읽고 바로 지운다. state 가 다르면 버린다 (CSRF·다른 탭 요청 차단).
  function readReturn(client) {
    const h = new URLSearchParams(location.hash.slice(1));
    if (!h.has('code') && !h.has('error')) return null;
    history.replaceState(null, '', location.pathname + location.search);
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(slot(client)) || 'null'); } catch {}
    sessionStorage.removeItem(slot(client));
    if (!saved || !h.get('state') || h.get('state') !== saved.state || Date.now() - saved.at > 120000) return { error: 'state' };
    if (h.has('error')) return { error: h.get('error') };
    return { code: h.get('code'), verifier: saved.verifier };
  }

  async function redeem(client, code, verifier) {
    let res;
    try {
      res = await fetch(CENTRAL_URL + '/functions/v1/icheong-sso', {
        method: 'POST', headers: { apikey: CENTRAL_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'redeem', code, client, redirect_uri: redirectOf(client), code_verifier: verifier }),
      });
    } catch { throw new SsoError('network'); }
    let body = null;
    try { body = await res.json(); } catch {}
    if (!res.ok || !body?.token_hash) throw new SsoError(body?.error || 'server');
    return body;
  }

  // 받은 token_hash 로 중앙 세션을 만들고 이청닷컴 세션의 기기 묶음에 등록. 등록하지 못하면 새 세션을 지운다.
  async function finish(central, out) {
    const v = await central.auth.verifyOtp({ token_hash: out.token_hash, type: out.type || 'magiclink' });
    if (v.error || !v.data?.session) throw new SsoError('verify');
    const b = await central.rpc('icheong_sso_bind', { p_code_id: out.code_id });
    if (b.error || !b.data?.ok) {
      await central.auth.signOut({ scope: 'local' }).catch(() => {});
      throw new SsoError(b.data?.reason || 'bind');
    }
    return v.data.session;
  }

  // 지금 중앙 세션이 살아 있는 통합 관리자인지 (서버 확인)
  async function centralAdmin(central) {
    const { data: { session } } = await central.auth.getSession();
    if (!session) return null;
    const r = await central.rpc('icheong_central_session');
    if (r.error) return { dead: true };
    return r.data;
  }

  const dropLocal = async client => {
    const out = await client.auth.signOut({ scope: 'local' }).catch(e => ({ error: e }));
    if (out?.error && client.auth.storageKey) localStorage.removeItem(client.auth.storageKey);
  };

  // 이 기기에서 로그아웃: Trip 운영자 세션 → 이 기기 묶음의 중앙 세션(이청닷컴·Edu·Trip 연결) → 이 화면의 로컬 세션
  // Trip 은 기기를 구분할 수 없어 Trip 운영자 세션은 모든 기기에서 끝난다 (일반 여행 회원은 영향 없음).
  async function logoutDevice(central) {
    const steps = { trip: 'skipped', central: 'ok' };
    try { steps.trip = await (window.IcheongOneId?.revokeTripIfAdmin?.(central) ?? 'skipped'); } catch { steps.trip = 'failed'; }
    const r = await central.rpc('icheong_sso_logout', { p_scope: 'device' }).catch(e => ({ error: e }));
    if (r.error) steps.central = 'failed';
    await dropLocal(central);
    return steps;
  }
  async function logoutAll(central) {
    const steps = { trip: 'skipped', central: 'ok' };
    try { steps.trip = await (window.IcheongOneId?.revokeTripIfAdmin?.(central) ?? 'skipped'); } catch { steps.trip = 'failed'; }
    const r = await central.auth.signOut({ scope: 'global' }).catch(e => ({ error: e }));
    if (r?.error) { steps.central = 'failed'; await dropLocal(central); }
    return steps;
  }

  // 이청닷컴 /sso/: 코드를 발급하고 대상 sso.html 로 돌려보낸다.
  async function issue(home) {
    const q = new URLSearchParams(location.search);
    const client = q.get('client'), redirect = q.get('redirect_uri'), state = q.get('state'), challenge = q.get('code_challenge');
    if (!REDIRECTS[client]?.includes(redirect) || !state || !/^[A-Za-z0-9_-]{16,128}$/.test(state)) {
      throw new SsoError('redirect');  // 허용 목록 밖 주소로는 오류도 돌려보내지 않는다 (열린 리디렉션 방지)
    }
    const back = params => location.replace(redirect + '#' + new URLSearchParams({ ...params, state }));
    const { data: { session } } = await home.auth.getSession();
    if (!session) return back({ error: 'login_required' });
    const r = await home.rpc('icheong_sso_issue', { p_client: client, p_redirect_uri: redirect, p_code_challenge: challenge || '' });
    if (r.error) {
      const m = r.error.message;
      return back({ error: ['admin_required', 'session_revoked', 'rate_limited', 'login_required'].includes(m) ? m
        : r.error.code === '28000' ? 'session_revoked' : 'issue' });
    }
    return back({ code: r.data.code });
  }

  window.IcheongSso = { begin, readReturn, redeem, finish, centralAdmin, logoutDevice, logoutAll, issue, pkce, message, SsoError,
    REDIRECTS, HOME_SSO, CENTRAL_URL, CENTRAL_KEY };
})();
