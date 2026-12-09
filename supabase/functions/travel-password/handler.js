// v0.6.77 travel-password: 비밀번호 변경(로그인 회원)과 운영자 복구 코드 사용(로그인 전)
// 순수 처리 로직. 실제 Supabase 연결은 index.ts가 넣어 준다(테스트에서는 가짜를 넣는다).
// 보안: service_role 키는 이 함수 안에서만 쓰고 응답에 넣지 않는다. 오류 응답은 정해진 코드만 돌려준다(개인정보·내부 오류 없음).

export const ALLOWED_ORIGINS = ['https://logincj74-bit.github.io', 'https://trip.icheong.com'];
const ERRORS = new Set(['origin', 'bad_request', 'login_required', 'invalid_current', 'same_password', 'weak_password', 'invalid_code', 'rate_limited', 'server_error']);

export function passwordProblem(value) {
  if (typeof value !== 'string') return 'weak_password';
  const bytes = new TextEncoder().encode(value).length;
  if ([...value].length < 8 || bytes > 72) return 'weak_password';
  return null;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function sessionIdOf(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(part + '='.repeat((4 - part.length % 4) % 4)));
    return typeof claims.session_id === 'string' && /^[0-9a-f-]{36}$/i.test(claims.session_id) ? claims.session_id : null;
  } catch { return null; }
}

export function createHandler({ service, getUser, verifyPassword, setPassword, origins = ALLOWED_ORIGINS, log = () => {} }) {
  const allowed = new Set(origins);
  return async function handle(req) {
    const origin = req.headers.get('origin') || '';
    const cors = allowed.has(origin) ? {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    } : { Vary: 'Origin' };
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    const fail = (status, error) => reply(status, { error: ERRORS.has(error) ? error : 'server_error' });

    if (!allowed.has(origin)) return fail(403, 'origin');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return fail(405, 'bad_request');
    let body;
    try { const raw = await req.text(); if (raw.length > 4096) return fail(400, 'bad_request'); body = JSON.parse(raw); } catch { return fail(400, 'bad_request'); }
    if (!body || typeof body !== 'object') return fail(400, 'bad_request');

    try {
      if (body.action === 'change') {
        const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        const user = token.split('.').length === 3 ? await getUser(token) : null;
        if (!user || user.is_anonymous || !user.email) return fail(401, 'login_required');
        const sid = sessionIdOf(token);
        if (!sid || !(await service({ action: 'check-session', account: user.id, session: sid }))?.active) return fail(401, 'login_required');
        if (typeof body.current !== 'string' || !body.current || body.current.length > 512) return fail(400, 'invalid_current');
        if (passwordProblem(body.password)) return fail(400, 'weak_password');
        if (body.password === body.current) return fail(400, 'same_password');
        const bucket = 'change:' + user.id;
        const rate = await service({ action: 'rate', bucket, max: 5 });
        if (!rate?.allowed) return fail(429, 'rate_limited');
        const verified = await verifyPassword(user.email, body.current);
        if (verified === 'rate') return fail(429, 'rate_limited');
        await service({ action: 'record', bucket, ok: verified === true });
        if (verified !== true) return fail(400, 'invalid_current');
        const saved = await setPassword(user.id, body.password);
        if (!saved.ok) return fail(400, saved.weak ? 'weak_password' : 'server_error');
        // 지금 기기의 세션만 남기고, 다른 기기와 확인용으로 만들어진 세션은 끝낸다.
        const ended = await service({ action: 'end-sessions', account: user.id, keep: sid });
        log('change ok');
        return reply(200, { ok: true, signed_out_others: ended?.ended ?? 0 });
      }

      if (body.action === 'redeem') {
        if (typeof body.identity !== 'string' || typeof body.code !== 'string' || body.identity.length > 120 || body.code.length > 40) return fail(400, 'invalid_code');
        if (passwordProblem(body.password)) return fail(400, 'weak_password');
        const forwarded = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
        const ip = await sha256Hex('travel-password:' + (forwarded || req.headers.get('cf-connecting-ip') || 'unknown'));
        const found = await service({ action: 'redeem', identity: body.identity, code: body.code, ip });
        if (found?.reason === 'rate') return fail(429, 'rate_limited');
        if (!found?.ok) return fail(400, 'invalid_code');
        let saved;
        try { saved = await setPassword(found.account, body.password); }
        catch (error) { return fail(500, 'server_error'); }
        if (!saved.ok) {
          // Only reopen when Auth definitively rejected the new password; ambiguous failures consume the code.
          if (saved.weak) await service({ action: 'release', id: found.id }).catch(() => {});
          return fail(saved.weak ? 400 : 500, saved.weak ? 'weak_password' : 'server_error');
        }
        await service({ action: 'end-sessions', account: found.account });
        log('redeem ok');
        return reply(200, { ok: true });
      }
      return fail(400, 'bad_request');
    } catch (error) {
      log('error ' + (error?.code || error?.name || 'unknown'));
      return fail(500, 'server_error');
    }
  };
}
