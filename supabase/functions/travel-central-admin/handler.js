// 이청 통합 관리자 인증: 중앙 토큰을 검증하고 Trip 운영자 세션으로 교환한다 (작성만 함, 운영 미배포)
// 설계: icheong-edu docs/ICHEONG_ADMIN_SSO_DESIGN.md (PR #39)
// 순수 처리 로직. 실제 연결은 index.ts 가 넣는다 (테스트는 가짜를 넣는다).
// 보안: 비밀번호를 받지 않는다. 중앙 세션이 살아 있는지 중앙 서버 함수(icheong_central_session)로 매번 확인한다.
//       응답에는 일회용 token_hash 만 넣고, 오류는 정해진 코드만 돌려준다.

// 세 서비스의 관리자 화면 출처. CORS 는 브라우저 보호일 뿐이며, 권한은 아래의 중앙 세션·연결·운영자 검사로만 판단한다.
export const ALLOWED_ORIGINS = ['https://icheong.com', 'https://www.icheong.com', 'https://logincj74-bit.github.io',
  'https://trip.icheong.com', 'https://edu.icheong.com'];
export const MAX_TOKEN_AGE = 300;  // 교환에 쓰는 중앙 토큰은 발급 5분 이내 (화면이 교환 직전에 세션을 새로 고친다)
const STATUS = { origin: 403, bad_request: 400, central_session: 401, stale_token: 401, revoked_token: 401, forbidden: 403, replay: 409, rate_limited: 429, server_error: 500 };

/**
 * @param {{ centralSession: (token: string) => Promise<any>, service: (input: any) => Promise<any>,
 *   issueLink: (email: string) => Promise<string|null>, now?: () => number, origins?: string[], log?: (m: string) => void }} deps
 * centralSession: 중앙 icheong_central_session() 결과, 폐기·만료·위조 토큰이면 null
 */
export function createHandler({ centralSession, service, issueLink, now = () => Date.now(), origins = ALLOWED_ORIGINS, log = () => {} }) {
  const allowed = new Set(origins);
  return async function handle(req) {
    const origin = req.headers.get('origin') || '';
    const cors = allowed.has(origin) ? {
      'Access-Control-Allow-Origin': origin, 'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    } : {};
    const reply = (body, status = 200) => new Response(JSON.stringify(body),
      { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    const fail = code => reply({ error: code }, STATUS[code]);

    if (!allowed.has(origin)) return fail('origin');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return fail('bad_request');

    let body;
    try { body = await req.json(); } catch { return fail('bad_request'); }
    const action = body?.action;
    const token = body?.central_token;
    if (!['exchange', 'revoke'].includes(action) || typeof token !== 'string' || token.length < 20 || token.length > 8192) {
      return fail('bad_request');
    }

    try {
      const who = await centralSession(token);
      if (!who || typeof who.user_id !== 'string' || typeof who.session_id !== 'string') return fail('central_session');

      if (action === 'revoke') {
        const r = await service({ action: 'revoke', central_user_id: who.user_id });
        if (!r?.ok) return fail('forbidden');
        return reply({ ok: true, ended: r.ended });
      }

      // 현재 활성 관리자(중앙 edu_admins 또는 active home_admins)만 교환. 연결만으로는 허용하지 않는다.
      if (who.one_id_admin !== true) return fail('forbidden');
      const iat = Number(who.issued_at);
      const age = now() / 1000 - iat;
      if (!Number.isFinite(iat) || age > MAX_TOKEN_AGE || age < -60) return fail('stale_token');
      const r = await service({ action: 'claim', central_user_id: who.user_id, central_session_id: who.session_id, token_iat: iat });
      if (!r?.ok) {
        if (r?.reason === 'replay') return fail('replay');
        if (r?.reason === 'rate') return fail('rate_limited');
        if (r?.reason === 'revoked') return fail('revoked_token');
        return fail('forbidden');
      }
      const tokenHash = await issueLink(r.email);
      if (!tokenHash) return fail('server_error');
      return reply({ token_hash: tokenHash, type: 'magiclink' });
    } catch (e) {
      log('error ' + (e?.code || 'unknown'));
      return fail('server_error');
    }
  };
}
