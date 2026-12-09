// v0.6.77 travel-password: 비밀번호 변경(로그인 회원)과 운영자 복구 코드 사용(로그인 전)
// v0.6.78: 복구 요청 접수(로그인 전) → 운영자 기기 푸시, 운영자 시험 알림, 새 비밀번호 저장 성공 시 완료 기록
// 순수 처리 로직. 실제 Supabase 연결은 index.ts가 넣어 준다(테스트에서는 가짜를 넣는다).
// 보안: service_role 키는 이 함수 안에서만 쓰고 응답에 넣지 않는다. 오류 응답은 정해진 코드만 돌려준다(개인정보·내부 오류 없음).

export const ALLOWED_ORIGINS = ['https://logincj74-bit.github.io', 'https://trip.icheong.com'];
const ERRORS = new Set(['origin', 'bad_request', 'login_required', 'invalid_current', 'same_password', 'weak_password', 'invalid_code', 'invalid_identity', 'forbidden', 'rate_limited', 'server_error']);

// 로그인 아이디 형식만 본다(가입 여부는 보지 않는다).
export function identityProblem(value) {
  if (typeof value !== 'string' || value.length > 120) return 'invalid_identity';
  const text = value.trim().toLowerCase();
  if (text.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? null : 'invalid_identity';
  return /^010\d{8}$/.test(text.replace(/[\s()-]/g, '').replace(/^\+?82/, '0')) ? null : 'invalid_identity';
}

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

/**
 * @param {{ service: (input: any) => Promise<any>, getUser: (token: string) => Promise<any>, verifyPassword: (email: string, password: string) => Promise<any>,
 *   setPassword: (id: string, password: string) => Promise<any>, sendPush?: ((device: any, payload: any, vapid: any) => Promise<number>) | null,
 *   vapid?: { publicKey: string, privateKey: string, subject: string } | null, background?: (work: Promise<any>) => any,
 *   origins?: string[], log?: (message: string) => void }} deps
 */
export function createHandler({ service, getUser, verifyPassword, setPassword, sendPush = null, vapid = null, background = p => p, origins = ALLOWED_ORIGINS, log = () => {} }) {
  const allowed = new Set(origins);

  // 운영자 기기로 알림. 내용에는 요청 번호만 넣는다(이름·연락처 없음). 결과는 기기별로 기록하고 끝난 구독은 지운다.
  async function notifyOperators(payload, account) {
    const targets = await service({ action: 'alert-targets', ...(account ? { account } : {}) });
    const devices = Array.isArray(targets?.devices) ? targets.devices : [];
    if (!sendPush || !vapid?.publicKey || !vapid?.privateKey) return { sent: 0, failed: 0, devices: devices.length, reason: 'vapid_missing' };
    if (targets?.key && targets.key !== vapid.publicKey) return { sent: 0, failed: 0, devices: devices.length, reason: 'vapid_mismatch' };
    if (!devices.length) return { sent: 0, failed: 0, devices: 0, reason: 'no_devices' };
    let sent = 0;
    let failed = 0;
    for (const device of devices.slice(0, 20)) {
      let status = 0;
      try { status = await sendPush(device, payload, vapid); } catch { status = 0; }
      if (status >= 200 && status < 300) sent++; else failed++;
      await service({ action: 'alert-result', endpoint: device.endpoint, status }).catch(() => {});
    }
    return { sent, failed, devices: devices.length, reason: sent ? null : 'send_failed' };
  }
  const later = (work, label) => {
    try { background(work().then(r => log(label + ' sent ' + r.sent + '/' + r.devices + (r.reason ? ' ' + r.reason : '')), () => log(label + ' error'))); } catch { log(label + ' error'); }
  };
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
        // 저장에 성공한 경우에만 운영자 화면에 '복구 완료'를 남긴다.
        const finished = await service({ action: 'finish', id: found.id }).catch(() => null);
        await service({ action: 'end-sessions', account: found.account });
        if (finished?.finished && finished.request) later(() => notifyOperators({ type: 'recovery-done', request: finished.request }), 'done alert');
        log('redeem ok');
        return reply(200, { ok: true });
      }
      if (body.action === 'request') {
        if (identityProblem(body.identity)) return fail(400, 'invalid_identity');
        if (body.memo != null && (typeof body.memo !== 'string' || body.memo.length > 200)) return fail(400, 'bad_request');
        const forwarded = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
        const ip = await sha256Hex('travel-password:' + (forwarded || req.headers.get('cf-connecting-ip') || 'unknown'));
        const found = await service({ action: 'request', identity: body.identity.trim(), memo: body.memo || '', ip });
        if (found?.reason === 'rate') return fail(429, 'rate_limited');
        // 가입 여부와 관계없이 같은 응답. 알림은 응답을 기다리게 하지 않는다.
        if (found?.notify && found.request) later(() => notifyOperators({ type: 'recovery', request: found.request }), 'request alert');
        return reply(200, { ok: true });
      }

      if (body.action === 'alert-test') {
        const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        const user = token.split('.').length === 3 ? await getUser(token) : null;
        const sid = sessionIdOf(token);
        if (!user || user.is_anonymous || !sid) return fail(401, 'login_required');
        if (!(await service({ action: 'operator-check', account: user.id, session: sid }))?.operator) return fail(403, 'forbidden');
        const result = await notifyOperators({ type: 'recovery-test' }, user.id);
        return reply(200, { ok: true, ...result });
      }
      return fail(400, 'bad_request');
    } catch (error) {
      log('error ' + (error?.code || error?.name || 'unknown'));
      return fail(500, 'server_error');
    }
  };
}
