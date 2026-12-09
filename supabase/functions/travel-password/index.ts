// v0.6.77 travel-password Edge Function (Deno). 배포: --no-verify-jwt (로그인 전 복구 코드 사용·복구 요청, 공개 키가 JWT가 아님)
// 로그인 회원 확인은 handler가 Authorization 토큰으로 auth.getUser를 불러 직접 한다.
// v0.6.78: 복구 요청 알림을 운영자 기기로 보낸다. 필요한 비밀 값(Functions › Secrets):
//   VAPID_PUBLIC_KEY  = travel_shared.push_settings.public_key 와 같은 값(기존 모임 알림 키)
//   VAPID_PRIVATE_KEY = 그 공개 키와 짝인 비공개 키(base64url 32바이트). 없거나 짝이 다르면 알림만 안 가고 나머지는 동작한다.
//   VAPID_SUBJECT     = mailto:logincj74@gmail.com (생략하면 이 값)
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { createHandler } from './handler.js';
import { sendWebPush } from './webpush.js';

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
  sendPush: (device: { endpoint: string; p256dh: string; auth: string }, payload: unknown, vapid: { publicKey: string; privateKey: string; subject: string }) =>
    sendWebPush(device, payload, vapid),
  vapid: Deno.env.get('VAPID_PUBLIC_KEY') && Deno.env.get('VAPID_PRIVATE_KEY') ? {
    publicKey: Deno.env.get('VAPID_PUBLIC_KEY')!.trim(),
    privateKey: Deno.env.get('VAPID_PRIVATE_KEY')!.trim(),
    subject: Deno.env.get('VAPID_SUBJECT') || 'mailto:logincj74@gmail.com',
  } : null,
  // 응답을 먼저 보내고 알림은 뒤에서 보낸다(가입 여부에 따라 응답 시간이 달라지지 않게).
  background: (work: Promise<unknown>) => {
    const runtime = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(work); else work.catch(() => {});
  },
  log: (message: string) => console.log('travel-password: ' + message),
});

Deno.serve(handle);
