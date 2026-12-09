// v0.6.77 travel-password Edge Function (Deno). 배포: --no-verify-jwt (로그인 전 복구 코드 사용, 공개 키가 JWT가 아님)
// 로그인 회원 확인은 handler가 Authorization 토큰으로 auth.getUser를 불러 직접 한다.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { createHandler } from './handler.js';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const handle = createHandler({
  async service(input: Record<string, unknown>) {
    const { data, error } = await admin.rpc('travel_password_service', { input });
    if (error) throw Object.assign(new Error('rpc'), { code: error.code });
    return data;
  },
  async getUser(token: string) {
    const { data, error } = await admin.auth.getUser(token);
    return error ? null : data.user;
  },
  // 현재 비밀번호 확인: Supabase Auth의 비밀번호 로그인으로 서버에서 확인한다(만들어진 세션은 handler가 끝낸다).
  async verifyPassword(email: string, password: string) {
    const res = await fetch(url + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey: anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    await res.body?.cancel();
    if (res.ok) return true;
    if (res.status === 429) return 'rate';
    if (res.status === 400 || res.status === 401) return false;
    throw Object.assign(new Error('verify'), { code: 'auth_' + res.status });
  },
  async setPassword(id: string, password: string) {
    const { error } = await admin.auth.admin.updateUserById(id, { password });
    if (!error) return { ok: true };
    if (error.status === 422 || (error as { code?: string }).code === 'weak_password') return { ok: false, weak: true };
    return { ok: false };
  },
  log: (message: string) => console.log('travel-password: ' + message),
});

Deno.serve(handle);
