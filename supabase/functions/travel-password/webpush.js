// v0.6.78 Web Push 보내기 (RFC 8291 aes128gcm 암호화 + RFC 8292 VAPID). 외부 라이브러리 없이 WebCrypto만 쓴다.
// Deno(Supabase Edge Function)와 Node 22 테스트에서 같은 코드가 돈다.
// 내용(payload)은 구독한 기기만 풀 수 있게 암호화되고, 푸시 서비스(FCM·Apple 등)는 내용을 볼 수 없다.

const enc = new TextEncoder();

export function b64urlToBytes(value) {
  const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(text + '='.repeat((4 - text.length % 4) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

export function bytesToB64url(bytes) {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// 공개키 65바이트(0x04||x||y)와 비공개키 32바이트(d)를 ES256 서명 키로 바꾼다.
async function signingKey(publicKey, privateKey) {
  const pub = b64urlToBytes(publicKey);
  if (pub.length !== 65 || pub[0] !== 4 || b64urlToBytes(privateKey).length !== 32) throw Object.assign(new Error('vapid key'), { code: 'vapid_key' });
  return crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', x: bytesToB64url(pub.slice(1, 33)), y: bytesToB64url(pub.slice(33, 65)), d: privateKey, ext: true,
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

export async function vapidHeader(endpoint, vapid, now = Date.now()) {
  const audience = new URL(endpoint).origin;
  const head = bytesToB64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = bytesToB64url(enc.encode(JSON.stringify({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: vapid.subject })));
  const key = await signingKey(vapid.publicKey, vapid.privateKey);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body));
  return 'vapid t=' + head + '.' + body + '.' + bytesToB64url(signature) + ', k=' + vapid.publicKey;
}

// RFC 8291: 받는 기기의 p256dh·auth 키로 내용을 암호화한다. 결과는 aes128gcm 본문(머리 86바이트 + 암호문).
export async function encryptPayload(text, p256dh, auth) {
  const uaPublic = b64urlToBytes(p256dh);
  const authSecret = b64urlToBytes(auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw Object.assign(new Error('subscription key'), { code: 'subscription_key' });
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const peer = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  return concat(header, asPublic, sealed);
}

// 한 기기로 보내기. 결과 status: 201(접수) · 404/410(구독 끝남 → 지움) · 그 밖은 실패로 기록.
export async function sendWebPush({ endpoint, p256dh, auth }, payload, vapid, { fetch: send = fetch, ttl = 3600, urgency = 'high' } = {}) {
  const body = await encryptPayload(JSON.stringify(payload), p256dh, auth);
  const res = await send(endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(endpoint, vapid),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
      Urgency: urgency,
    },
    body,
  });
  try { await res.body?.cancel?.(); } catch {}
  return res.status;
}
