// v0.6.77 travel-password Edge Function 처리 로직 검사 (가짜 Supabase, 운영 접속 없음)
// 실행: node tests/password-edge.test.mjs
import assert from 'node:assert/strict';
import { createHandler, ALLOWED_ORIGINS, passwordProblem } from '../supabase/functions/travel-password/handler.js';

let passed = 0;
const pass = name => { passed++; console.log('PASS: ' + name); };
const UID = '00000000-0000-4000-8000-000000000002', SID = '10000000-0000-4000-8000-000000000002';
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const TOKEN = b64({ alg: 'HS256' }) + '.' + b64({ sub: UID, session_id: SID }) + '.sig';

function fake(over = {}) {
  const calls = [];
  const state = { password: 'old-pass-1', fails: 0, codes: new Map([['kim@example.com', { id: 'c1', account: UID, code: 'ABCDE-FGHJK', used: false }]]) };
  const deps = {
    calls, state,
    async service(input) {
      calls.push(['service', input]);
      if (input.action === 'check-session') return { active: state.sessionActive !== false };
      if (input.action === 'rate') return { allowed: state.fails < 5 };
      if (input.action === 'record') { if (!input.ok) state.fails++; return { recorded: true }; }
      if (input.action === 'end-sessions') return { ended: input.keep ? 1 : 2 };
      if (input.action === 'release') { for (const c of state.codes.values()) if (c.id === input.id) c.used = false; return { released: true }; }
      if (input.action === 'redeem') {
        if (state.rate) return { ok: false, reason: 'rate' };
        const c = state.codes.get(input.identity.trim().toLowerCase());
        if (!c || c.used || c.code !== input.code) return { ok: false, reason: 'invalid' };
        c.used = true; return { ok: true, id: c.id, account: c.account };
      }
      throw new Error('unknown');
    },
    async getUser(token) { calls.push(['getUser']); return token === TOKEN ? { id: UID, email: 'kim@example.com', is_anonymous: false } : null; },
    async verifyPassword(email, password) { calls.push(['verify', email]); return password === state.password; },
    async setPassword(id, password) { calls.push(['set', id]); if (password === 'too-weak-by-policy') return { ok: false, weak: true }; state.password = password; return { ok: true }; },
    ...over,
  };
  return deps;
}
const req = (body, { origin = ALLOWED_ORIGINS[0], token, method = 'POST', ip = '203.0.113.9' } = {}) => new Request('https://x.supabase.co/functions/v1/travel-password', {
  method, headers: { origin, 'content-type': 'application/json', 'x-forwarded-for': ip + ', 10.0.0.1', ...(token ? { authorization: 'Bearer ' + token } : {}) },
  body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
});
const run = async (deps, ...args) => { const res = await createHandler(deps)(req(...args)); return { status: res.status, body: res.status === 204 ? null : await res.json(), headers: res.headers }; };

// CORS
{
  const d = fake();
  let r = await run(d, null, { method: 'OPTIONS' });
  assert.equal(r.status, 204); assert.equal(r.headers.get('access-control-allow-origin'), ALLOWED_ORIGINS[0]); pass('기존 주소 사전 요청 허용');
  r = await run(d, null, { method: 'OPTIONS', origin: 'https://trip.icheong.com' });
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://trip.icheong.com'); pass('새 주소 trip.icheong.com 허용');
  r = await run(d, { action: 'redeem' }, { origin: 'https://evil.example' });
  assert.equal(r.status, 403); assert.equal(r.headers.get('access-control-allow-origin'), null); assert.equal(d.calls.length, 0); pass('다른 주소는 403, 서버 작업 없음');
  r = await run(d, '{not json');
  assert.equal(r.status, 400); assert.deepEqual(r.body, { error: 'bad_request' }); pass('잘못된 요청 본문');
  assert.equal(r.headers.get('cache-control'), 'no-store'); pass('응답 캐시 금지');
}

// 비밀번호 규칙
assert.equal(passwordProblem('1234567'), 'weak_password'); assert.equal(passwordProblem('12345678'), null); assert.equal(passwordProblem('가'.repeat(25)), 'weak_password'); assert.equal(passwordProblem(null), 'weak_password'); pass('8자 이상, 72바이트 이하');

// 비밀번호 변경
{
  const d = fake();
  let r = await run(d, { action: 'change', current: 'old-pass-1', password: 'new-pass-22' });
  assert.equal(r.status, 401); assert.equal(r.body.error, 'login_required'); pass('로그인 없이 변경 불가');
  r = await run(d, { action: 'change', current: 'wrong', password: 'new-pass-22' }, { token: TOKEN });
  assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_current'); assert.equal(d.state.password, 'old-pass-1'); pass('현재 비밀번호 틀리면 변경 안 됨');
  r = await run(d, { action: 'change', current: 'old-pass-1', password: 'short' }, { token: TOKEN });
  assert.equal(r.body.error, 'weak_password'); pass('새 비밀번호 8자 미만 거부');
  r = await run(d, { action: 'change', current: 'old-pass-1', password: 'old-pass-1' }, { token: TOKEN });
  assert.equal(r.body.error, 'same_password'); pass('같은 비밀번호 거부');
  r = await run(d, { action: 'change', current: 'old-pass-1', password: 'too-weak-by-policy' }, { token: TOKEN });
  assert.equal(r.body.error, 'weak_password'); pass('Supabase 비밀번호 규칙 거부 안내');
  r = await run(d, { action: 'change', current: 'old-pass-1', password: 'new-pass-22' }, { token: TOKEN });
  assert.equal(r.status, 200); assert.equal(r.body.ok, true); assert.equal(d.state.password, 'new-pass-22'); pass('정상 변경');
  const end = d.calls.find(c => c[0] === 'service' && c[1].action === 'end-sessions');
  assert.deepEqual(end[1], { action: 'end-sessions', account: UID, keep: SID }); pass('지금 세션 유지, 다른 기기 로그인 종료');
  assert.ok(d.calls.some(c => c[0] === 'verify' && c[1] === 'kim@example.com')); pass('현재 비밀번호는 서버(Auth)에서 확인');
  const d2 = fake(); d2.state.fails = 5;
  r = await run(d2, { action: 'change', current: 'old-pass-1', password: 'new-pass-22' }, { token: TOKEN });
  assert.equal(r.status, 429); assert.ok(!d2.calls.some(c => c[0] === 'verify')); pass('5번 틀리면 잠시 제한(확인 시도 안 함)');
  const expired = fake(); expired.state.sessionActive = false;
  r = await run(expired, { action: 'change', current: 'old-pass-1', password: 'new-pass-22' }, { token: TOKEN });
  assert.equal(r.status, 401); assert.ok(!expired.calls.some(c => c[0] === 'verify')); pass('revoked session cannot change password');
  const d3 = fake({ verifyPassword: async () => 'rate' });
  r = await run(d3, { action: 'change', current: 'old-pass-1', password: 'new-pass-22' }, { token: TOKEN });
  assert.equal(r.status, 429); pass('Auth 서버 제한도 안내');
}

// 복구 코드 사용
{
  const d = fake();
  let r = await run(d, { action: 'redeem', identity: 'kim@example.com', code: 'ZZZZZ-ZZZZZ', password: 'new-pass-33' });
  assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_code'); pass('틀린 코드');
  r = await run(d, { action: 'redeem', identity: 'none@example.com', code: 'ABCDE-FGHJK', password: 'new-pass-33' });
  assert.equal(r.body.error, 'invalid_code'); pass('없는 아이디도 같은 응답');
  r = await run(d, { action: 'redeem', identity: 'kim@example.com', code: 'ABCDE-FGHJK', password: 'short' });
  assert.equal(r.body.error, 'weak_password'); assert.equal(d.state.codes.get('kim@example.com').used, false); pass('약한 비밀번호는 코드를 쓰기 전에 거부');
  r = await run(d, { action: 'redeem', identity: 'kim@example.com', code: 'ABCDE-FGHJK', password: 'too-weak-by-policy' });
  assert.equal(r.body.error, 'weak_password'); assert.equal(d.state.codes.get('kim@example.com').used, false); pass('저장 실패하면 코드 되살림');
  r = await run(d, { action: 'redeem', identity: 'kim@example.com', code: 'ABCDE-FGHJK', password: 'new-pass-33' });
  assert.equal(r.status, 200); assert.equal(d.state.password, 'new-pass-33'); pass('정상 사용 → 새 비밀번호');
  assert.deepEqual(d.calls.filter(c => c[1]?.action === 'end-sessions').pop()[1], { action: 'end-sessions', account: UID }); pass('모든 기기 로그인 종료');
  assert.ok(!d.calls.some(c => c[0] === 'getUser')); pass('복구 코드 사용은 로그인 세션을 만들지 않음');
  r = await run(d, { action: 'redeem', identity: 'kim@example.com', code: 'ABCDE-FGHJK', password: 'new-pass-44' });
  assert.equal(r.body.error, 'invalid_code'); assert.equal(d.state.password, 'new-pass-33'); pass('재사용 차단');
  const redeem = d.calls.find(c => c[1]?.action === 'redeem')[1];
  assert.match(redeem.ip, /^[0-9a-f]{64}$/); assert.ok(!JSON.stringify(d.calls).includes('203.0.113.9')); pass('IP는 해시로만 전달');
  d.state.rate = true;
  r = await run(d, { action: 'redeem', identity: 'kim@example.com', code: 'ABCDE-FGHJK', password: 'new-pass-55' });
  assert.equal(r.status, 429); assert.equal(r.body.error, 'rate_limited'); pass('반복 실패 제한');
}

// Ambiguous failure must not reopen a code that might already have changed the password.
{
 const d = fake({setPassword:async()=>{throw Error('timeout');}});
 const r = await run(d,{action:'redeem',identity:'kim@example.com',code:'ABCDE-FGHJK',password:'new-pass-33'});
 assert.equal(r.status,500); assert.equal(d.state.codes.get('kim@example.com').used,true); pass('ambiguous save failure consumes code');
}

// 내부 오류는 감춘다
{
  const d = fake({ service: async () => { throw Object.assign(new Error('relation "travel_shared.secret" does not exist kim@example.com'), { code: '42P01' }); } });
  const r = await run(d, { action: 'redeem', identity: 'kim@example.com', code: 'ABCDE-FGHJK', password: 'new-pass-33' });
  assert.equal(r.status, 500); assert.deepEqual(r.body, { error: 'server_error' }); pass('내부 오류·개인정보를 응답에 넣지 않음');
}

console.log(passed + ' passed');
