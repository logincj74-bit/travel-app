// v0.6.78·v0.6.80 travel-password: 복구 요청 접수 · 운영자 알림(Web Push 암호화) · 시험 알림 · 완료 기록 검사
// 가짜 Supabase·가짜 푸시 서비스. 운영 서버·실제 푸시 서비스에 접속하지 않는다. 실행: node tests/recovery-edge.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createHandler, ALLOWED_ORIGINS, identityProblem } from '../supabase/functions/travel-password/handler.js';
import { sendWebPush, encryptPayload, vapidHeader, bytesToB64url, normalizePrivateKey, normalizePublicKey, checkVapidPair } from '../supabase/functions/travel-password/webpush.js';

let passed = 0;
const pass = name => { passed++; console.log('PASS: ' + name); };
const OP = '00000000-0000-4000-8000-000000000001', SID = '10000000-0000-4000-8000-000000000001', MID = '00000000-0000-4000-8000-000000000002';
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const TOKEN = b64({ alg: 'HS256' }) + '.' + b64({ sub: OP, session_id: SID }) + '.sig';
const MTOKEN = b64({ alg: 'HS256' }) + '.' + b64({ sub: MID, session_id: SID }) + '.sig';

// 받는 기기(브라우저)의 구독 키와, 독립 구현(node:crypto)으로 만든 복호화기
function device(endpoint) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { endpoint, p256dh: bytesToB64url(ecdh.getPublicKey()), auth: bytesToB64url(auth), ecdh, secret: auth };
}
function decrypt(body, dev) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16), rs = buf.readUInt32BE(16), idlen = buf[20], asPublic = buf.subarray(21, 21 + idlen), sealed = buf.subarray(21 + idlen);
  assert.equal(rs, 4096); assert.equal(idlen, 65);
  const shared = dev.ecdh.computeSecret(asPublic);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, dev.secret, Buffer.concat([Buffer.from('WebPush: info\0'), dev.ecdh.getPublicKey(), asPublic]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2); return plain.subarray(0, plain.length - 1).toString();
}
// Node ECDH.getPrivateKey()는 약 1/256 확률로 앞자리 0을 빼고 31바이트를 준다(v0.6.79 main 검사 실패 원인). 일부러 그대로 쓴다.
const vapidKeys = () => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { publicKey: bytesToB64url(e.getPublicKey()), privateKey: bytesToB64url(e.getPrivateKey()), subject: 'mailto:logincj74@gmail.com' }; };

function fake({ devices = [], key, vapid, sendPush, requestResult } = {}) {
  const calls = []; const pending = [];
  const deps = {
    calls, pending, vapid,
    async service(input) {
      calls.push(input);
      if (input.action === 'request') return requestResult ? requestResult(input) : { ok: true, notify: false };
      if (input.action === 'alert-targets') return { key, devices: input.account ? devices.filter(d => d.owner === input.account) : devices };
      if (input.action === 'alert-result') return { saved: true };
      if (input.action === 'operator-check') return { operator: input.account === OP && input.session === SID };
      if (input.action === 'redeem') return { ok: true, id: 'code-1', account: MID };
      if (input.action === 'finish') return { finished: true, request: 'req-1' };
      if (input.action === 'end-sessions') return { ended: 1 };
      throw new Error('unknown ' + input.action);
    },
    async getUser(token) { return token === TOKEN ? { id: OP, email: 'op@example.com' } : token === MTOKEN ? { id: MID, email: 'kim@example.com' } : null; },
    async verifyPassword() { return true; },
    async setPassword() { return { ok: true }; },
    sendPush,
    background: p => { pending.push(p); },
  };
  return deps;
}
const req = (body, { token, ip = '198.51.100.7', origin = ALLOWED_ORIGINS[0] } = {}) => new Request('https://x.supabase.co/functions/v1/travel-password', {
  method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-forwarded-for': ip, ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body),
});
async function run(d, body, opts) { const res = await createHandler(d)(req(body, opts)); return { status: res.status, body: await res.json() }; }

// 1) Web Push 암호화·VAPID: 독립 구현으로 풀고 검증
{
  const dev = device('https://fcm.googleapis.com/fcm/send/abc');
  const text = JSON.stringify({ type: 'recovery', request: '6f1c' });
  assert.equal(decrypt(await encryptPayload(text, dev.p256dh, dev.auth), dev), text); pass('aes128gcm 암호문을 받는 기기 키로만 풀 수 있음(node:crypto 독립 복호화)');
  const other = device('x');
  let wrong = false; try { decrypt(await encryptPayload(text, dev.p256dh, dev.auth), other); } catch { wrong = true; } assert.ok(wrong); pass('다른 기기 키로는 풀 수 없음');
  const v = vapidKeys();
  const h = await vapidHeader(dev.endpoint, v);
  const [, t, k] = h.match(/^vapid t=([^,]+), k=(.+)$/); assert.equal(k, v.publicKey);
  const [hd, pl, sg] = t.split('.');
  const pubBytes = Buffer.from(v.publicKey, 'base64url');
  const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: bytesToB64url(pubBytes.subarray(1, 33)), y: bytesToB64url(pubBytes.subarray(33)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(hd + '.' + pl), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sg, 'base64url')));
  const claims = JSON.parse(Buffer.from(pl, 'base64url')); assert.equal(claims.aud, 'https://fcm.googleapis.com'); assert.equal(claims.sub, 'mailto:logincj74@gmail.com'); assert.ok(claims.exp - Date.now() / 1000 <= 24 * 3600);
  pass('VAPID 서명(ES256)·aud·sub·만료 24시간 이내');
  let seen;
  const status = await sendWebPush(dev, { type: 'recovery', request: 'r1' }, v, { fetch: async (url, init) => { seen = { url, init }; return new Response(null, { status: 201 }); } });
  assert.equal(status, 201); assert.equal(seen.url, dev.endpoint); assert.equal(seen.init.headers['Content-Encoding'], 'aes128gcm'); assert.equal(seen.init.headers.Urgency, 'high'); assert.ok(Number(seen.init.headers.TTL) > 0);
  assert.deepEqual(JSON.parse(decrypt(seen.init.body, dev)), { type: 'recovery', request: 'r1' }); pass('푸시 서비스로 보내는 요청: 헤더 + 풀리는 본문');
}

// 2) 복구 요청 접수: 가입 여부와 관계없이 같은 응답, 형식 검사, IP 해시, 제한
{
  assert.equal(identityProblem('kim@example.com'), null); assert.equal(identityProblem('010-1234-5678'), null); assert.equal(identityProblem('+82 10 1234 5678'), null);
  assert.equal(identityProblem('1234'), 'invalid_identity'); assert.equal(identityProblem('kim@'), 'invalid_identity'); pass('아이디 형식 검사(이메일·010 번호)');
  const d = fake({ requestResult: i => i.identity === 'kim@example.com' ? { ok: true, notify: true, request: 'req-1' } : { ok: true, notify: false } });
  const a = await run(d, { action: 'request', identity: 'kim@example.com', memo: '저녁에 연락 주세요' });
  const b = await run(d, { action: 'request', identity: 'nobody@example.com' });
  assert.equal(a.status, 200); assert.deepEqual(a.body, { ok: true }); assert.deepEqual(b.body, a.body); assert.equal(b.status, a.status); pass('가입된 아이디·없는 아이디 응답 동일(요청 번호도 안 돌려줌)');
  const call = d.calls.find(c => c.action === 'request');
  assert.match(call.ip, /^[0-9a-f]{64}$/); assert.ok(!JSON.stringify(d.calls).includes('198.51.100.7')); assert.equal(call.memo, '저녁에 연락 주세요'); pass('IP는 해시로만, 메모 전달');
  assert.equal(d.pending.length, 1); pass('알림은 응답 뒤(background)에서 보냄 → 응답 시간으로 가입 여부를 알 수 없음');
  assert.equal((await run(d, { action: 'request', identity: '12' })).body.error, 'invalid_identity');
  assert.equal((await run(d, { action: 'request', identity: 'kim@example.com', memo: 'x'.repeat(201) })).body.error, 'bad_request'); pass('형식 오류·긴 메모 거부');
  const r = await run(fake({ requestResult: () => ({ ok: false, reason: 'rate' }) }), { action: 'request', identity: 'kim@example.com' });
  assert.equal(r.status, 429); assert.equal(r.body.error, 'rate_limited'); pass('IP 반복 요청 제한');
  assert.equal((await run(d, { action: 'request', identity: 'kim@example.com' }, { origin: 'https://evil.example.com' })).status, 403); pass('허용 주소 밖 요청 거부');
}

// 3) 운영자 기기로 알림: 내용에 개인정보 없음, 끝난 구독 처리, 키 짝 확인
{
  const v = vapidKeys();
  const d1 = device('https://fcm.googleapis.com/fcm/send/op1'), d2 = device('https://web.push.apple.com/op2');
  const outbox = [];
  const sendPush = (dev, payload, vapid) => sendWebPush(dev, payload, vapid, { fetch: async (url, init) => { outbox.push({ url, init }); return new Response(null, { status: url.includes('apple') ? 410 : 201 }); } });
  const d = fake({ devices: [{ ...d1, owner: OP }, { ...d2, owner: OP }], key: v.publicKey, vapid: v, sendPush, requestResult: () => ({ ok: true, notify: true, request: 'req-77' }) });
  await run(d, { action: 'request', identity: '010-1234-5678', memo: '김여행입니다' });
  await Promise.all(d.pending);
  assert.equal(outbox.length, 2);
  const payload = JSON.parse(decrypt(outbox[0].init.body, d1));
  assert.deepEqual(payload, { type: 'recovery', request: 'req-77' }); assert.ok(!JSON.stringify(payload).includes('1234') && !JSON.stringify(payload).includes('김')); pass('운영자 기기마다 암호화해서 보냄 · 내용은 요청 번호만(이름·번호·메모 없음)');
  const results = d.calls.filter(c => c.action === 'alert-result');
  assert.deepEqual(results.map(r => r.status), [201, 410]); pass('기기별 결과 기록(410 → 서버가 구독 삭제)');

  const mism = fake({ devices: [{ ...d1, owner: OP }], key: vapidKeys().publicKey, vapid: v, sendPush });
  assert.deepEqual((await run(mism, { action: 'alert-test' }, { token: TOKEN })).body, { ok: true, sent: 0, accepted: 0, expired: 0, rejected: 0, failed: 0, devices: 1, reason: 'vapid_mismatch' }); pass('비밀 키가 기존 모임 알림 공개 키와 짝이 아니면 보내지 않고 알려 줌');
  const nokey = fake({ devices: [{ ...d1, owner: OP }], key: v.publicKey, vapid: null, sendPush });
  assert.equal((await run(nokey, { action: 'alert-test' }, { token: TOKEN })).body.reason, 'vapid_missing'); pass('비밀 키 없으면 vapid_missing');
}

// 4) 시험 알림: 운영자만, 자기 기기만
{
  const v = vapidKeys(); const mine = device('https://fcm.googleapis.com/fcm/send/mine'), theirs = device('https://fcm.googleapis.com/fcm/send/theirs');
  const outbox = [];
  const d = fake({ devices: [{ ...mine, owner: OP }, { ...theirs, owner: 'other' }], key: v.publicKey, vapid: v, sendPush: (dev, p, vv) => sendWebPush(dev, p, vv, { fetch: async (url, init) => { outbox.push(url); return new Response(null, { status: 201 }); } }) });
  assert.equal((await run(d, { action: 'alert-test' })).status, 401);
  assert.equal((await run(d, { action: 'alert-test' }, { token: MTOKEN })).status, 403); assert.equal(outbox.length, 0); pass('시험 알림: 로그인·운영자 아니면 거부');
  const r = await run(d, { action: 'alert-test' }, { token: TOKEN });
  assert.deepEqual(r.body, { ok: true, sent: 1, accepted: 1, expired: 0, rejected: 0, failed: 0, devices: 1, reason: null }); assert.deepEqual(outbox, [mine.endpoint]); pass('시험 알림은 그 운영자 기기에만');
}

// 5) 복구 완료는 새 비밀번호 저장 성공 뒤에만
{
  const d = fake({ requestResult: () => ({}) });
  await run(d, { action: 'redeem', identity: 'kim@example.com', code: 'ABCDE-FGHJK', password: 'new-pass-33' });
  const order = d.calls.map(c => c.action);
  assert.ok(order.indexOf('finish') > order.indexOf('redeem')); pass('코드 확인 → 저장 성공 → finish(완료 기록)');
  for (const setPassword of [async () => ({ ok: false, weak: true }), async () => ({ ok: false }), async () => { throw new Error('timeout'); }]) {
    const f = fake(); f.setPassword = setPassword; f.service = (orig => async i => { if (i.action === 'release') return { released: true }; return orig(i); })(f.service);
    await run(f, { action: 'redeem', identity: 'kim@example.com', code: 'ABCDE-FGHJK', password: 'new-pass-33' });
    assert.ok(!f.calls.some(c => c.action === 'finish'));
  }
  pass('저장 실패(약한 비밀번호·서버 오류·시간 초과)면 완료 기록 없음');
  const g = fake(); const base = g.service; g.service = async i => { if (i.action === 'finish') throw new Error('db'); return base(i); };
  assert.equal((await run(g, { action: 'redeem', identity: 'kim@example.com', code: 'ABCDE-FGHJK', password: 'new-pass-33' })).status, 200); pass('완료 기록이 실패해도 회원의 비밀번호 변경은 성공으로 안내');
  assert.equal(d.pending.length, 1); pass('완료 시 운영자 기기에 완료 알림(뒤에서)');
}

// 6) v0.6.80 VAPID 키 형식·짝 검증 (선행 0바이트 재현 포함, 반복)
{
  const leading = (() => { for (;;) { const e = crypto.createECDH('prime256v1'); e.generateKeys(); if (e.getPrivateKey().length < 32) return e; } })();
  const short = leading.getPrivateKey(); const full = Buffer.concat([Buffer.alloc(32 - short.length), short]);
  assert.ok(short.length < 32 && full[0] === 0); pass('재현: Node ECDH가 선행 0바이트를 뺀 31바이트 비공개키를 만듦');
  const pub = bytesToB64url(leading.getPublicKey());
  assert.equal(normalizePrivateKey(bytesToB64url(short)), bytesToB64url(full)); assert.equal(normalizePrivateKey(bytesToB64url(full)), bytesToB64url(full));
  assert.equal(normalizePrivateKey(bytesToB64url(Buffer.concat([Buffer.from([0]), full]))), bytesToB64url(full));
  assert.equal(normalizePrivateKey(full.toString('base64')), bytesToB64url(full)); assert.equal(normalizePrivateKey(JSON.stringify({ kty: 'EC', d: bytesToB64url(full) })), bytesToB64url(full));
  pass('비공개키 정리: 31바이트(앞 0 채움)·32바이트·33바이트(부호 0)·표준 base64·JWK 모두 같은 32바이트');
  for (const bad of ['', bytesToB64url(Buffer.alloc(32)), bytesToB64url(crypto.randomBytes(34)), bytesToB64url(Buffer.concat([Buffer.from([1]), crypto.randomBytes(32)])), '{bad', '!!!'])
    assert.throws(() => normalizePrivateKey(bad), e => e.code === 'vapid_key');
  for (const bad of ['', bytesToB64url(crypto.randomBytes(64)), bytesToB64url(Buffer.concat([Buffer.from([3]), crypto.randomBytes(64)])), bytesToB64url(crypto.randomBytes(33))])
    assert.throws(() => normalizePublicKey(bad), e => e.code === 'vapid_key');
  pass('잘못된 길이·0 키·압축 공개키·깨진 값 거부(vapid_key)');
  for (const priv of [bytesToB64url(short), bytesToB64url(full)]) {
    assert.deepEqual(await checkVapidPair({ publicKey: pub, privateKey: priv }), { ok: true, reason: null });
    const h = await vapidHeader('https://web.push.apple.com/x', { publicKey: pub, privateKey: priv, subject: 'mailto:logincj74@gmail.com' });
    const [hd, pl, sg] = h.match(/t=([^,]+)/)[1].split('.');
    const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: bytesToB64url(leading.getPublicKey().subarray(1, 33)), y: bytesToB64url(leading.getPublicKey().subarray(33)) }, format: 'jwk' });
    assert.ok(crypto.verify('sha256', Buffer.from(hd + '.' + pl), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sg, 'base64url')));
  }
  pass('선행 0바이트 키(31·32바이트 표기)로 VAPID 서명 → 공개키로 검증 성공');
  const other = vapidKeys();
  assert.deepEqual(await checkVapidPair({ publicKey: other.publicKey, privateKey: bytesToB64url(full) }), { ok: false, reason: 'vapid_mismatch' });
  assert.deepEqual(await checkVapidPair({ publicKey: 'abc', privateKey: bytesToB64url(full) }), { ok: false, reason: 'vapid_key' }); pass('짝이 아닌 키는 vapid_mismatch, 형식 오류는 vapid_key');
  let n = 0, shortSeen = 0;
  for (let i = 0; i < 600; i++) { const v = vapidKeys(); if (Buffer.from(v.privateKey, 'base64url').length < 32) shortSeen++; const c = await checkVapidPair(v); assert.ok(c.ok); await vapidHeader('https://fcm.googleapis.com/x', v); n++; }
  pass('반복: 무작위 키 ' + n + '개 모두 짝 검증·서명 성공(이 중 31바이트 표기 ' + shortSeen + '개)');
}

// 7) v0.6.80 기존 모임 알림 키를 서버 함수로 읽기 · 결과 구분 · 키 비노출
{
  const v = vapidKeys(); const d1 = device('https://fcm.googleapis.com/fcm/send/a'), d2 = device('https://web.push.apple.com/b'), d3 = device('https://fcm.googleapis.com/fcm/send/c');
  let loads = 0; let clock = 1000;
  const status = { [d1.endpoint]: 201, [d2.endpoint]: 410, [d3.endpoint]: 403 };
  const mk = (settings, devices = [d1]) => { const f = fake({ devices: devices.map(d => ({ ...d, owner: OP })), key: v.publicKey, vapid: null, sendPush: (dev, p, keys) => sendWebPush(dev, p, keys, { fetch: async url => new Response(null, { status: status[url] }) }) });
    f.pushSettings = async () => { loads++; if (settings instanceof Error) throw settings; return settings; }; f.now = () => clock; return f; };
  let d = mk({ public_key: v.publicKey, private_key: v.privateKey });
  let r = await run(d, { action: 'alert-test' }, { token: TOKEN });
  assert.equal(r.body.accepted, 1); assert.equal(r.body.reason, null); pass('기존 키 쌍(push_settings)을 서버 함수로 읽어 발송 — Secrets 없이 동작');
  assert.ok(!JSON.stringify(r.body).includes(v.privateKey) && !JSON.stringify(d.calls).includes(v.privateKey)); pass('응답·서버 호출 기록에 비공개키 없음');
  const logs = []; d = mk({ public_key: v.publicKey, private_key: v.privateKey }); d.log = m => logs.push(m);
  await run(d, { action: 'request', identity: 'kim@example.com' }); d.service = (o => async i => i.action === 'request' ? { ok: true, notify: true, request: 'req-9' } : o(i))(d.service);
  await run(d, { action: 'request', identity: 'kim@example.com' }); await Promise.all(d.pending);
  assert.ok(logs.length && logs.every(l => !l.includes(v.privateKey) && !l.includes(v.publicKey)), logs.join('|')); pass('로그에 키 없음(결과 숫자·이유만)');
  loads = 0; d = mk({ public_key: v.publicKey, private_key: v.privateKey });
  const once = createHandler(d); // 실제 Edge Function처럼 처리기 하나로 여러 요청
  await once(req({ action: 'alert-test' }, { token: TOKEN })); await once(req({ action: 'alert-test' }, { token: TOKEN })); assert.equal(loads, 1);
  clock += 301000; await once(req({ action: 'alert-test' }, { token: TOKEN })); assert.equal(loads, 2); pass('키는 5분 보관 후 다시 읽음');
  assert.equal((await run(mk({}), { action: 'alert-test' }, { token: TOKEN })).body.reason, 'vapid_missing');
  assert.equal((await run(mk(new Error('missing function')), { action: 'alert-test' }, { token: TOKEN })).body.reason, 'vapid_missing'); pass('키 없음·서버 함수 없음 → vapid_missing');
  assert.equal((await run(mk({ public_key: v.publicKey, private_key: vapidKeys().privateKey }), { action: 'alert-test' }, { token: TOKEN })).body.reason, 'vapid_mismatch'); pass('공개·비공개 짝 불일치 → vapid_mismatch(발송 안 함)');
  assert.equal((await run(mk({ public_key: v.publicKey, private_key: bytesToB64url(crypto.randomBytes(40)) }), { action: 'alert-test' }, { token: TOKEN })).body.reason, 'vapid_key'); pass('비공개키 형식 오류 → vapid_key');
  r = await run(mk({ public_key: v.publicKey, private_key: v.privateKey }, [d1, d2, d3]), { action: 'alert-test' }, { token: TOKEN });
  assert.deepEqual(r.body, { ok: true, sent: 1, accepted: 1, expired: 1, rejected: 1, failed: 0, devices: 3, reason: null }); pass('기기별 결과: 접수 1·만료 1·거부 1 구분');
  r = await run(mk({ public_key: v.publicKey, private_key: v.privateKey }, [d2]), { action: 'alert-test' }, { token: TOKEN });
  assert.equal(r.body.reason, 'expired'); pass('모든 구독 만료 → expired');
  r = await run(mk({ public_key: v.publicKey, private_key: v.privateKey }, [d3]), { action: 'alert-test' }, { token: TOKEN });
  assert.equal(r.body.reason, 'push_rejected'); pass('푸시 서비스가 키를 거부(401/403) → push_rejected');
  r = await run(mk({ public_key: v.publicKey, private_key: v.privateKey }, []), { action: 'alert-test' }, { token: TOKEN });
  assert.equal(r.body.reason, 'no_devices'); pass('등록 기기 없음 → no_devices');
  status[d1.endpoint] = 500; r = await run(mk({ public_key: v.publicKey, private_key: v.privateKey }, [d1]), { action: 'alert-test' }, { token: TOKEN });
  assert.equal(r.body.reason, 'send_failed'); pass('푸시 서비스 오류 → send_failed');
}

console.log(passed + ' passed');
