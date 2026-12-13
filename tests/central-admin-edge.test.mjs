// 이청 통합 관리자 인증 Edge Function 처리 로직 검사 (가짜 연결, 운영 접속 없음)
// 실행: node tests/central-admin-edge.test.mjs
import assert from 'node:assert/strict';
import { createHandler, MAX_TOKEN_AGE } from '../supabase/functions/travel-central-admin/handler.js';

let passed = 0;
const pass = name => { passed++; console.log('PASS: ' + name); };
const ORIGIN = 'https://trip.icheong.com';
const NOW = 1797100000000;
const CENTRAL = '99999999-9999-4999-8999-999999999999', SESSION = '99999999-0000-4000-8000-000000000001';
const TOKEN = 'eyJhbGciOiJFUzI1NiJ9.central.' + 'x'.repeat(40);

function fake(over = {}) {
  const calls = [];
  const used = new Set();
  const state = { linked: true, operator: true, revoked: false, rate: false };
  const deps = {
    calls, state,
    async centralSession(token) {
      calls.push(['central', token]);
      if (state.revoked || token !== TOKEN) return null;
      return { user_id: CENTRAL, session_id: SESSION, issued_at: state.iat ?? NOW / 1000 - 10, edu_admin: state.admin !== false, home_admin: state.admin !== false, one_id_admin: state.admin !== false };
    },
    async service(input) {
      calls.push(['service', input]);
      if (!state.linked) return { ok: false, reason: 'not_linked' };
      if (input.action === 'revoke') return { ok: true, ended: 2 };
      if (!state.operator) return { ok: false, reason: 'not_operator' };
      if (state.inactive) return { ok: false, reason: 'inactive' };
      if (state.revokedAt && input.token_iat < state.revokedAt) return { ok: false, reason: 'revoked' };
      if (state.rate) return { ok: false, reason: 'rate' };
      const key = input.central_session_id + ':' + input.token_iat;
      if (used.has(key)) return { ok: false, reason: 'replay' };
      used.add(key);
      return { ok: true, trip_account: 'trip-op', email: 'op@example.com' };
    },
    async issueLink(email) { calls.push(['link', email]); return 'hash-' + email; },
    now: () => NOW,
    ...over,
  };
  return { deps, handle: createHandler(deps) };
}
const req = (body, { origin = ORIGIN, method = 'POST' } = {}) =>
  new Request('https://x.supabase.co/functions/v1/travel-central-admin', {
    method, headers: { origin, 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body) : undefined });
const call = async (h, body, opt) => { const r = await h(req(body, opt)); return { status: r.status, body: r.status === 204 ? null : await r.json(), headers: r.headers }; };

(async () => {
  {
    const { deps, handle } = fake();
    const r = await call(handle, { action: 'exchange', central_token: TOKEN });
    assert.equal(r.status, 200); assert.deepEqual(r.body, { token_hash: 'hash-op@example.com', type: 'magiclink' });
    assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN); assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(deps.calls[1][1], { action: 'claim', central_user_id: CENTRAL, central_session_id: SESSION, token_iat: NOW / 1000 - 10 });
    assert.ok(!JSON.stringify(r.body).includes('trip-op')); pass('정상 교환: 일회용 token_hash 만 응답');
    const again = await call(handle, { action: 'exchange', central_token: TOKEN });
    assert.deepEqual([again.status, again.body], [409, { error: 'replay' }]);
    assert.equal(deps.calls.filter(c => c[0] === 'link').length, 1); pass('같은 중앙 토큰 재사용 거부, 링크 추가 발급 없음');
  }
  {
    const { deps, handle } = fake();
    deps.state.revoked = true;
    const r = await call(handle, { action: 'exchange', central_token: TOKEN });
    assert.deepEqual([r.status, r.body], [401, { error: 'central_session' }]);
    assert.ok(!deps.calls.some(c => c[0] === 'service')); pass('폐기·만료 중앙 세션 거부 (서비스 호출 없음)');
    const forged = await call(fake().handle, { action: 'exchange', central_token: TOKEN.replace('central', 'forged') });
    assert.equal(forged.status, 401); pass('위조 토큰 거부');
  }
  {
    const { deps, handle } = fake(); deps.state.iat = NOW / 1000 - MAX_TOKEN_AGE - 1;
    const r = await call(handle, { action: 'exchange', central_token: TOKEN });
    assert.deepEqual([r.status, r.body], [401, { error: 'stale_token' }]); pass('5분 지난 중앙 토큰 거부');
    deps.state.iat = NOW / 1000 + 120;
    assert.equal((await call(handle, { action: 'exchange', central_token: TOKEN })).status, 401); pass('미래 발급 시각 거부');
  }
  {
    const { deps, handle } = fake(); deps.state.linked = false;
    const r = await call(handle, { action: 'exchange', central_token: TOKEN });
    assert.deepEqual([r.status, r.body], [403, { error: 'forbidden' }]);
    assert.ok(!deps.calls.some(c => c[0] === 'link')); pass('연결 없는 중앙 계정(일반 회원) 거부, 발급 없음');
    const f2 = fake(); f2.deps.state.operator = false;
    assert.equal((await call(f2.handle, { action: 'exchange', central_token: TOKEN })).status, 403); pass('Trip 운영자가 아닌 연결 거부');
    const f3 = fake(); f3.deps.state.rate = true;
    assert.equal((await call(f3.handle, { action: 'exchange', central_token: TOKEN })).status, 429); pass('교환 횟수 제한');
  }
  {
    const { handle } = fake();
    assert.equal((await call(handle, { action: 'exchange', central_token: TOKEN }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await call(handle, { action: 'issue', central_token: TOKEN })).status, 400);
    assert.equal((await call(handle, { action: 'exchange' })).status, 400);
    assert.equal((await call(handle, { action: 'exchange', central_token: 'short' })).status, 400);
    assert.equal((await handle(req(null, { method: 'GET' }))).status, 400);
    const pre = await handle(req(null, { method: 'OPTIONS' })); assert.equal(pre.status, 204);
    pass('출처·형식·메서드 검사');
  }
  {
    const { deps, handle } = fake();
    const r = await call(handle, { action: 'revoke', central_token: TOKEN });
    assert.deepEqual([r.status, r.body], [200, { ok: true, ended: 2 }]);
    assert.deepEqual(deps.calls[1][1], { action: 'revoke', central_user_id: CENTRAL }); pass('Trip 운영자 세션 폐기');
    deps.state.revoked = true;
    assert.equal((await call(handle, { action: 'revoke', central_token: TOKEN })).status, 401); pass('폐기된 중앙 세션으로 revoke 불가');
  }
  {
    const { deps, handle } = fake(); deps.state.admin = false;
    const r = await call(handle, { action: 'exchange', central_token: TOKEN });
    assert.deepEqual([r.status, r.body], [403, { error: 'forbidden' }]);
    assert.ok(!deps.calls.some(c => c[0] === 'service' || c[0] === 'link')); pass('중앙 관리자 권한 취소(비활성) → 연결이 있어도 교환 거부, 서버 함수·링크 호출 없음');
  }
  {
    const { deps, handle } = fake(); deps.state.inactive = true;
    const r = await call(handle, { action: 'exchange', central_token: TOKEN });
    assert.deepEqual([r.status, r.body], [403, { error: 'forbidden' }]); assert.ok(!deps.calls.some(c => c[0] === 'link')); pass('Trip 연결 비활성 → 교환 거부');
  }
  {
    const { deps, handle } = fake(); deps.state.revokedAt = NOW / 1000;
    const r = await call(handle, { action: 'exchange', central_token: TOKEN });
    assert.deepEqual([r.status, r.body], [401, { error: 'revoked_token' }]); assert.ok(!deps.calls.some(c => c[0] === 'link')); pass('세션 폐기 이전에 발급된 중앙 토큰은 교환 거부');
  }
  {
    for (const origin of ['https://icheong.com', 'https://www.icheong.com', 'https://edu.icheong.com', 'https://logincj74-bit.github.io', 'https://trip.icheong.com']) {
      const { handle } = fake();
      const r = await call(handle, { action: 'revoke', central_token: TOKEN }, { origin });
      assert.equal(r.status, 200); assert.equal(r.headers.get('access-control-allow-origin'), origin);
    }
    for (const origin of ['https://evil.example', 'https://icheong.com.evil.example', 'http://icheong.com', 'null']) {
      const { deps, handle } = fake();
      const r = await call(handle, { action: 'revoke', central_token: TOKEN }, { origin });
      assert.equal(r.status, 403); assert.equal(r.headers.get('access-control-allow-origin'), null); assert.equal(deps.calls.length, 0);
    }
    pass('세 서비스 관리자 출처만 허용(정확히 일치), 그 밖의 출처는 서버 호출 없이 거부');
  }
  {
    const { handle } = fake({ async service() { throw Object.assign(new Error('boom secret'), { code: 'XX' }); } });
    const r = await call(handle, { action: 'exchange', central_token: TOKEN });
    assert.deepEqual([r.status, r.body], [500, { error: 'server_error' }]); pass('내부 오류는 정해진 코드만');
  }
  console.log(`\n${passed} passed`);
})().catch(e => { console.error(e); process.exit(1); });
