// Deploy with --no-verify-jwt. The function validates the token and operator session itself.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { createHandler } from './handler.js';

const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey,
  { auth: { persistSession: false, autoRefreshToken: false } });
const bucket = admin.storage.from('trip-photos');

const encoder = new TextEncoder();
const previewKey = crypto.subtle.importKey('raw', encoder.encode(serviceKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const previewMessage = (token: string, expiry: number) => encoder.encode('trip-photo-preview:' + expiry + ':' + token);

Deno.serve(createHandler({
  async issuePreview(token: string) {
    const expiry = Date.now() + 300_000;
    const signature = await crypto.subtle.sign('HMAC', await previewKey, previewMessage(token, expiry));
    return expiry + '.' + btoa(String.fromCharCode(...new Uint8Array(signature)));
  },
  async verifyPreview(token: string, preview: unknown) {
    if (typeof preview !== 'string' || !/^\d{13}\.[A-Za-z0-9+/]{43}=$/.test(preview)) return false;
    const [timestamp, signature] = preview.split('.');
    const expiry = Number(timestamp);
    if (expiry < Date.now()) return false;
    return await crypto.subtle.verify('HMAC', await previewKey,
      Uint8Array.from(atob(signature), character => character.charCodeAt(0)), previewMessage(token, expiry));
  },
  async isOperator(token: string) {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user || data.user.is_anonymous) return false;
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { session_id: session } = JSON.parse(atob(payload));
    if (!session) return false;
    const checked = await admin.rpc('travel_password_service', {
      input: { action: 'operator-check', session, account: data.user.id },
    });
    if (checked.error) throw new Error('operator check');
    return checked.data?.operator === true;
  },
  async rpc(input: Record<string, unknown>) {
    const { data, error } = await admin.rpc('travel_photo_migration', { input });
    if (error) throw new Error('migration');
    return data;
  },
  async upload(path: string, bytes: Uint8Array) {
    const { error } = await bucket.upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
    if (error) throw new Error('upload');
  },
  async download(path: string) {
    const { data, error } = await bucket.download(path);
    if (error) throw new Error('download');
    return await data.arrayBuffer();
  },
}));
