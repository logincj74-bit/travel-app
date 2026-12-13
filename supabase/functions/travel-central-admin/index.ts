// 이청 통합 관리자 인증 Edge Function (Deno). 배포: --no-verify-jwt (요청에 Trip JWT 가 없고, 중앙 토큰은 handler 가 중앙 서버로 확인)
// Secrets: CENTRAL_SUPABASE_URL (https://atgduegsperebglquevq.supabase.co), CENTRAL_PUBLISHABLE_KEY (중앙 공개 키).
//          Trip 의 SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY 는 기본 제공. 중앙 service role 키는 두지 않는다.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { createHandler } from './handler.js';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const centralUrl = Deno.env.get('CENTRAL_SUPABASE_URL')!;
const centralKey = Deno.env.get('CENTRAL_PUBLISHABLE_KEY')!;
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const handle = createHandler({
  // 중앙 서버가 JWT 서명·만료를 확인하고, icheong_central_session() 이 세션 폐기 여부를 확인한다.
  async centralSession(token: string) {
    const res = await fetch(centralUrl + '/rest/v1/rpc/icheong_central_session', {
      method: 'POST',
      headers: { apikey: centralKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (res.status === 200) return await res.json();
    await res.body?.cancel();
    if (res.status === 400 || res.status === 401 || res.status === 403) return null;
    throw Object.assign(new Error('central'), { code: 'central_' + res.status });
  },
  async service(input: Record<string, unknown>) {
    const { data, error } = await admin.rpc('travel_central_admin_service', { input });
    if (error) throw Object.assign(new Error('rpc'), { code: error.code });
    return data;
  },
  // 일회용 로그인 토큰: Supabase Auth 가 한 번 쓰면 무효로 만든다. 링크 주소는 쓰지 않고 해시만 화면에 준다.
  async issueLink(email: string) {
    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    if (error) throw Object.assign(new Error('link'), { code: 'link_' + (error.status ?? '') });
    return data?.properties?.hashed_token ?? null;
  },
  log: (message: string) => console.log('travel-central-admin: ' + message),
});

Deno.serve(handle);
