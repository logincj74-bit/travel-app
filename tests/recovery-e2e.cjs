// v0.6.78 비밀번호 복구 처음부터 끝까지 통합 시나리오 (회원 기기 ↔ 운영자 기기 분리)
// - 회원 기기: iPhone 15 Pro 에뮬레이션(Chromium) · 운영자 기기: Pixel 7 에뮬레이션(Chromium, 서비스 워커 켬)
// - 서버: 로컬 PostgreSQL에 db-drafts/password-recovery.sql을 실제로 적용한 DB + 실제 Edge Function 처리 코드(handler.js, webpush.js)
//   Supabase Auth(GoTrue)·기존 운영 RPC 몇 개는 이 파일의 가짜로 대신한다. 운영 서버에 접속하지 않는다.
// - 푸시: Edge Function이 만든 실제 암호문(aes128gcm)·VAPID 서명을 가짜 푸시 서비스에서 받아, 운영자 기기 키로 풀고,
//   Chrome DevTools의 ServiceWorker.deliverPushMessage로 운영자 기기 서비스 워커에 전달한다. FCM·APNs 실제 전송과
//   휴대폰 잠금 화면 표시·손가락 탭은 검증하지 않는다(알림 클릭은 서비스 워커에 합성 이벤트로 전달).
// - 문자: sms: 링크(받는 사람·본문)와 '문자 앱 열기' 기록까지만 검증한다. 실제 문자 발송은 검증할 수 없다.
// 준비: tests/sql/password-recovery-mock.sql → db-drafts/password-recovery.sql 적용, npm i pg playwright
// 실행: PGURL=postgres://postgres@localhost:5432/pr node tests/recovery-e2e.cjs
const url = process.env.PGURL;
if (!url) { console.log('SKIP: PGURL 없음'); process.exit(0); }
const { chromium, devices } = require('playwright');
const { Client } = require('pg');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const http = require('http');
// 앱 파일은 이 검사 안의 로컬 서버(localhost, 보안 컨텍스트)에서 연다. 서비스 워커 스크립트 요청은 Playwright 가로채기를 거치지 않아
// 운영 사이트(github.io)를 열면 운영 중인 옛 sw.js가 설치되기 때문이다. 운영 사이트·운영 Supabase에는 접속하지 않는다.
const R = path.resolve(__dirname, '..');
let B = '', ORIGIN = '';
const types = { html: 'text/html', js: 'application/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', jpg: 'image/jpeg', png: 'image/png', webmanifest: 'application/manifest+json' };
const OP = '00000000-0000-4000-8000-00000000e001', KIM = '00000000-0000-4000-8000-00000000e002', LEE = '00000000-0000-4000-8000-00000000e003';
const results = []; const ok = (n, c, i = '') => { results.push([c ? 'PASS' : 'FAIL', n, i]); if (!c) console.log('FAIL: ' + n + (i ? ' — ' + i : '')); };
const b64u = b => Buffer.from(b).toString('base64url');
const wait = ms => new Promise(r => setTimeout(r, ms));

async function q(sql, args = []) { const c = new Client({ connectionString: url }); await c.connect(); try { return (await c.query(sql, args)).rows; } finally { await c.end(); } }
async function as(role, claims, sql, args = []) {
  const c = new Client({ connectionString: url }); await c.connect();
  try {
    await c.query('begin');
    await c.query('select set_config($1,$2,true)', ['request.jwt.claims', claims ? JSON.stringify(claims) : '']);
    await c.query('set local role ' + role);
    const r = await c.query(sql, args); await c.query('commit');
    return { data: r.rows[0] ? Object.values(r.rows[0])[0] : null };
  } catch (e) { await c.query('rollback').catch(() => {}); return { error: { code: e.code, message: e.message } }; } finally { await c.end(); }
}

(async () => {
  const { createHandler } = await import('../supabase/functions/travel-password/handler.js');
  const { sendWebPush, bytesToB64url } = await import('../supabase/functions/travel-password/webpush.js');

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost'); let rel = decodeURIComponent(u.pathname.replace(/^\/travel-app\//, '')) || 'index.html';
    const f = path.join(R, rel);
    if (!u.pathname.startsWith('/travel-app/') || !f.startsWith(R) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(f).slice(1)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  ORIGIN = 'http://localhost:' + server.address().port; B = ORIGIN + '/travel-app/';

  // ---------- 서버 준비 (로컬 DB) ----------
  // v0.6.80: 기존 모임 알림 키 쌍을 push_settings에 두고, Edge Function 코드는 그 키를 서버 함수(travel_recovery_push_settings)로 읽는다.
  // 비공개키는 일부러 앞자리 0이 빠진 31바이트 표기(Node ECDH 출력 그대로)를 고른다 — v0.6.79 main 검사 실패 원인과 같은 경우를 매번 검사.
  let vapidEcdh; do { vapidEcdh = crypto.createECDH('prime256v1'); vapidEcdh.generateKeys(); } while (vapidEcdh.getPrivateKey().length !== 31);
  const vapid = { publicKey: bytesToB64url(vapidEcdh.getPublicKey()), privateKey: bytesToB64url(vapidEcdh.getPrivateKey()), subject: 'mailto:logincj74@gmail.com' };
  let pushStatus = 201; // 가짜 푸시 서비스 응답(410 = 구독 만료 재현)
  await q(`create table if not exists auth.e2e_passwords(user_id uuid primary key references auth.users(id) on delete cascade, password text not null)`);
  await q(`create table if not exists travel_shared.e2e_trips(id serial primary key, owner uuid, title text)`);
  await q(`truncate travel_shared.recovery_alert_devices, travel_shared.password_recovery_requests, travel_shared.password_attempts, travel_shared.password_recovery_codes, travel_shared.app_operator, travel_shared.directory, travel_shared.push_settings, travel_shared.e2e_trips, auth.e2e_passwords, auth.refresh_tokens, auth.sessions, auth.users cascade`);
  await q(`insert into auth.users(id,email,created_at) values ('${OP}','op@example.com',now()-interval '90 days'),('${KIM}','821012345678@phone.travel-app.invalid',now()-interval '30 days'),('${LEE}','lee@example.com',now()-interval '10 days');
    insert into auth.e2e_passwords values ('${OP}','op-pass-1234'),('${KIM}','old-pass-1234'),('${LEE}','lee-pass-1234');
    insert into travel_shared.app_operator values ('${OP}');
    insert into travel_shared.directory values ('${OP}','운영자','oper','821011112222'),('${KIM}','김여행','kimtrip','821012345678'),('${LEE}','이동무','lee','821022223333');
    insert into travel_shared.push_settings(singleton, worker_token, public_key, private_key) values (true,'e2e-worker',$1,$2);
    insert into travel_shared.e2e_trips(owner,title) values ('${KIM}','공동 여행 기록 1'),('${KIM}','공동 여행 기록 2');`.replace('$1', "'" + vapid.publicKey + "'").replace('$2', "'" + vapid.privateKey + "'"));
  const usersBefore = (await q('select id, email from auth.users order by id')).map(r => r.id + r.email).join();

  // ---------- 가짜 Auth(GoTrue) ----------
  const jwt = (sub, sid) => b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })) + '.' + b64u(JSON.stringify({ sub, role: 'authenticated', aud: 'authenticated', session_id: sid, amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }], exp: Math.floor(Date.now() / 1000) + 86400 })) + '.c2ln';
  const claimsOf = token => { try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url')); } catch { return null; } };
  async function userRow(id) { const [u] = await q('select id, email, created_at from auth.users where id=$1', [id]); return u && { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, is_anonymous: false, app_metadata: {}, user_metadata: { travel_terms_version: '2026-12' }, created_at: u.created_at }; }
  async function liveUser(token) { const c = token && token.split('.').length === 3 && claimsOf(token); if (!c?.sub) return null; const [s] = await q('select 1 from auth.sessions where id=$1 and user_id=$2', [c.session_id, c.sub]); return s ? userRow(c.sub) : null; }
  async function newSession(id) { const sid = crypto.randomUUID(); await q('insert into auth.sessions values ($1,$2)', [sid, id]); return { access_token: jwt(id, sid), token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: 'r-' + sid, user: await userRow(id) }; }
  async function checkPassword(where, args, password) { const [u] = await q(`select u.id from auth.users u left join travel_shared.directory d on d.account=u.id join auth.e2e_passwords p on p.user_id=u.id where ${where} and p.password=$${args.length + 1}`, [...args, password]); return u?.id || null; }

  // ---------- 실제 Edge Function 처리 코드 ----------
  const outbox = []; const pending = [];
  const edge = createHandler({
    service: async input => { const r = await as('service_role', null, 'select public.travel_password_service($1::jsonb)', [input]); if (r.error) throw Object.assign(new Error('rpc'), { code: r.error.code }); return r.data; },
    getUser: liveUser,
    verifyPassword: async (email, password) => !!(await checkPassword('lower(u.email)=$1', [email], password)),
    setPassword: async (id, password) => { if ([...password].length < 8) return { ok: false, weak: true }; await q('update auth.e2e_passwords set password=$2 where user_id=$1', [id, password]); return { ok: true }; },
    sendPush: (device, payload, keys) => sendWebPush(device, payload, keys, { fetch: async (to, init) => { outbox.push({ to, init }); return new Response(null, { status: pushStatus }); } }),
    pushSettings: async () => { const r = await as('service_role', null, 'select public.travel_recovery_push_settings()'); if (r.error) throw new Error('rpc'); return r.data; },
    background: p => { pending.push(p); },
    origins: [ORIGIN],
  });
  const settle = async () => { await Promise.all(pending.splice(0)); };

  // ---------- 브라우저 기기 ----------
  // 기본 headless shell은 알림 권한을 늘 거부하므로, 알림을 쓰는 이 검사는 새 headless(전체 Chromium)로 띄운다.
  const b = await chromium.launch({ channel: 'chromium' });
  async function device(name, { sw = false, push = null } = {}) {
    const ctx = await b.newContext({ ...devices[name], serviceWorkers: sw ? 'allow' : 'block', timezoneId: 'Asia/Seoul', permissions: ['clipboard-read', 'clipboard-write', ...(sw ? ['notifications'] : [])] });
    const log = []; ctx.log = log; ctx.errs = [];
    await ctx.route(/github\.io/, r => r.fulfill({ status: 404, body: '' }));
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await ctx.route(/supabase\.co/, async r => {
      const req = r.request(), u = new URL(req.url()), headers = await req.allHeaders();
      let input = {}; try { input = req.postDataJSON() || {}; } catch {}
      log.push([req.method(), u.pathname + u.search, input]);
      const reply = (status, body) => r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': ORIGIN, 'access-control-allow-credentials': 'true' }, body: body === null ? '' : JSON.stringify(body) });
      const token = (headers.authorization || '').replace(/^Bearer\s+/i, '');
      if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': ORIGIN, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS' } });
      if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'password') {
        const id = await checkPassword('lower(u.email)=lower($1)', [input.email || ''], input.password || '');
        return id ? reply(200, await newSession(id)) : reply(400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      }
      if (u.pathname === '/auth/v1/user' && req.method() === 'GET') { const user = await liveUser(token); return user ? reply(200, user) : reply(403, { code: 'session_not_found', error_code: 'session_not_found', msg: 'Session not found' }); }
      if (u.pathname === '/auth/v1/logout') { const c = claimsOf(token); if (c?.session_id) await q('delete from auth.sessions where id=$1', [c.session_id]); return reply(204, null); }
      if (u.pathname === '/functions/v1/travel-phone-login') {
        const digits = String(input.phone || '').replace(/^\+82/, '82');
        const id = await checkPassword(`(d.phone=$1 or lower(u.email)=$1||'@phone.travel-app.invalid')`, [digits], input.password || '');
        return id ? reply(200, await newSession(id)) : reply(400, { error: 'invalid' });
      }
      if (u.pathname === '/functions/v1/travel-password') {
        const res = await edge(new Request(req.url(), { method: 'POST', headers: { ...headers, origin: ORIGIN }, body: req.postData() || '' }));
        return r.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': ORIGIN }, body: await res.text() });
      }
      if (u.pathname.startsWith('/rest/v1/rpc/')) {
        const n = u.pathname.split('/').pop(), i = input.input || input, c = token.split('.').length === 3 ? claimsOf(token) : null;
        const user = c ? await liveUser(token) : null;
        if (n === 'travel_password_recovery') {
          const res = await as(c ? 'authenticated' : 'anon', c ? { sub: c.sub, session_id: c.session_id, role: 'authenticated' } : null, 'select public.travel_password_recovery($1::jsonb)', [i]);
          return res.error ? reply(res.error.code === '42501' ? 403 : 400, { code: res.error.code, message: res.error.message }) : reply(200, res.data);
        }
        if (!user) return reply(401, { code: '42501', message: 'login required' });
        if (n === 'travel_operator') { const [o] = await q('select 1 from travel_shared.app_operator where account=$1', [user.id]); return reply(200, i.action === 'stats' || input.action === 'stats' ? { members: 3, shared_trips: 2 } : { operator: !!o, stats: !!o, setup: false }); }
        if (n === 'travel_member_directory') { if (i.action === 'inbox') return reply(200, []); const [d] = await q('select real_name, nickname from travel_shared.directory where account=$1', [user.id]); return reply(200, { name: d?.real_name, nickname: d?.nickname, searchable: false }); }
        if (n === 'travel_invite_contact_consent') return reply(200, { answered: true, sms_invitable: false, searchable: false });
        if (n === 'travel_trip_direct_invite') return reply(200, []);
        if (n === 'travel_group_notifications') return reply(200, { key: vapid.publicKey, enabled: false, muted_until: null });
        return reply(404, { code: 'PGRST202', message: 'Could not find the function' });
      }
      return reply(404, {});
    });
    await ctx.addInitScript(([sub]) => {
      try { if (!localStorage.getItem('travel-domain-move-old-v1')) localStorage.setItem('travel-domain-move-old-v1', 'seen'); } catch {}
      if (sub && window.PushManager) {
        const key = n => Uint8Array.from(atob(sub[n].replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - sub[n].length % 4) % 4)), ch => ch.charCodeAt(0)).buffer;
        const ep = () => sub.endpoint + (localStorage.getItem('e2e-sub-gen') || '');
        const made = () => ({ endpoint: ep(), expirationTime: null, options: { userVisibleOnly: true }, getKey: n => key(n), toJSON: () => ({ endpoint: ep(), expirationTime: null, keys: { p256dh: sub.p256dh, auth: sub.auth } }), unsubscribe: async () => { localStorage.removeItem('e2e-sub'); localStorage.setItem('e2e-sub-gen', '-' + Date.now()); return true; } });
        // 헤드리스 Chromium은 FCM에 구독할 수 없어 구독 객체만 바꾼다(키는 테스트가 만든 실제 P-256 키).
        PushManager.prototype.subscribe = async function () { localStorage.setItem('e2e-sub', '1'); return made(); };
        PushManager.prototype.getSubscription = async function () { return localStorage.getItem('e2e-sub') ? made() : null; };
      }
      Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: async data => { window.__shared = data; } });
    }, [push]);
    ctx.on('page', p => { p.on('pageerror', e => ctx.errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) ctx.errs.push('console: ' + m.text()); }); });
    return ctx;
  }
  const overflow = p => p.evaluate(() => document.scrollingElement.scrollWidth - document.documentElement.clientWidth);
  const text = (p, s) => p.locator(s).innerText();

  // 운영자 기기 구독 키(받는 쪽 비밀 키는 테스트만 안다)
  const opEcdh = crypto.createECDH('prime256v1'); opEcdh.generateKeys(); const opAuth = crypto.randomBytes(16);
  const opSub = { endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-operator-pixel', p256dh: bytesToB64url(opEcdh.getPublicKey()), auth: bytesToB64url(opAuth) };
  function decrypt(body) {
    const buf = Buffer.from(body), salt = buf.subarray(0, 16), asPublic = buf.subarray(21, 86), sealed = buf.subarray(86);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', opEcdh.computeSecret(asPublic), opAuth, Buffer.concat([Buffer.from('WebPush: info\0'), opEcdh.getPublicKey(), asPublic]), 32));
    const d = crypto.createDecipheriv('aes-128-gcm', Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)), Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)));
    d.setAuthTag(sealed.subarray(sealed.length - 16)); const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
    return plain.subarray(0, plain.length - 1).toString();
  }

  const opCtx = await device('Pixel 7', { sw: true, push: opSub });
  const memberCtx = await device('iPhone 15 Pro');
  const strangerCtx = await device('iPhone SE');
  let swRegistration = null;
  const holder = await opCtx.newPage(); // 앱 화면이 아닌 빈 탭(DevTools 연결용). 운영자 앱 화면은 모두 닫힌 상태를 만든다.
  await holder.goto('about:blank');
  const cdp = await opCtx.newCDPSession(holder);
  cdp.on('ServiceWorker.workerRegistrationUpdated', e => { for (const r of e.registrations) if (r.scopeURL === B && !r.isDeleted) swRegistration = r.registrationId; });
  await cdp.send('ServiceWorker.enable');
  async function deliver(push) {
    const plain = decrypt(push.init.body);
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: ORIGIN, registrationId: swRegistration, data: plain });
    await wait(800);
    return plain;
  }
  async function notifications() {
    const sw = opCtx.serviceWorkers().find(w => w.url().startsWith(B)) || await opCtx.waitForEvent('serviceworker');
    return sw.evaluate(async () => (await self.registration.getNotifications()).map(n => ({ title: n.title, body: n.body, tag: n.tag, data: n.data })));
  }
  async function clickNotification(tag) {
    const sw = opCtx.serviceWorkers().find(w => w.url().startsWith(B));
    // 실제 손가락 탭은 재현할 수 없어, 서비스 워커의 notificationclick 처리에 합성 이벤트를 넣고 열려는 주소를 받는다.
    return sw.evaluate(async t => {
      const [n] = await self.registration.getNotifications({ tag: t });
      const opened = []; const real = self.clients.openWindow; self.clients.openWindow = async u => { opened.push(u); return null; };
      const ev = new NotificationEvent('notificationclick', { notification: n }); const waits = [];
      Object.defineProperty(ev, 'waitUntil', { value: p => waits.push(p) });
      self.dispatchEvent(ev); await Promise.all(waits); self.clients.openWindow = real;
      return { opened, left: (await self.registration.getNotifications({ tag: t })).length };
    }, tag);
  }

  try {
    // ===== 0. 운영자: 로그인 → 마이 메뉴 건수 → 운영 화면에서 이 기기 알림 켜기 → 시험 알림 =====
    let op = await opCtx.newPage();
    await op.goto(B + 'account.html', { waitUntil: 'networkidle' });
    await op.locator('form[data-action="login"] input[name=email]').fill('op@example.com');
    await op.locator('#account-password').fill('op-pass-1234');
    await op.locator('form[data-action="login"] button[type=submit]').click();
    await op.waitForURL(/#\/home/, { timeout: 15000 });
    await op.goto(B + '#/my', { waitUntil: 'networkidle' }); await op.waitForTimeout(1500);
    const myLink = op.locator('[data-recovery-link]');
    ok('운영자 마이: 비밀번호 복구 요청 메뉴 보임', await myLink.isVisible());
    ok('운영자 마이: 미처리 없음 표시', (await myLink.innerText()).includes('미처리 요청 없음'), await myLink.innerText());
    await myLink.click(); await op.waitForURL(/operator\.html\?requests=1/); await op.waitForTimeout(1500);
    const inbox = op.locator('#recovery-requests');
    ok('운영 화면: 복구 요청함이 맨 위', await op.locator('#panel > section').first().getAttribute('id') === 'recovery-requests');
    ok('운영 화면: 요청 없음 안내', (await inbox.innerText()).includes('처리할 복구 요청이 없어요'));
    await op.waitForFunction(() => !document.querySelector('[data-alert="on"]').hidden, null, { timeout: 15000 });
    ok('알림: 서비스 워커 등록됨', swRegistration !== null, String(swRegistration));
    await op.locator('[data-alert="on"]').click(); await op.waitForTimeout(800);
    const devRows = await q('select operator, endpoint from travel_shared.recovery_alert_devices');
    ok('알림 켜기: 서버에 이 기기 등록(운영자 계정)', devRows.length === 1 && devRows[0].operator === OP && devRows[0].endpoint === opSub.endpoint, JSON.stringify(devRows));
    ok('알림 켜기: 상태 문구', (await text(op, '[data-alert-status]')).includes('앱을 닫아도'));
    await op.locator('[data-alert="test"]').click(); await op.waitForTimeout(800);
    ok('시험 알림: "접수" 안내(수신 보장 아님을 함께 표시)', (await text(op, '[data-inbox-note]')).includes('접수했어요') && (await text(op, '[data-inbox-note]')).includes('실제 수신을 보장하지 않아요'), await text(op, '[data-inbox-note]'));
    ok('시험 알림: 키는 Secrets 없이 push_settings에서(서버 함수)', !opCtx.log.some(x => JSON.stringify(x).includes(vapid.privateKey)));
    ok('시험 알림: 푸시 서비스로 1건', outbox.length === 1 && outbox[0].to === opSub.endpoint);
    ok('시험 알림: VAPID·암호화 헤더', /^vapid t=.+, k=/.test(outbox[0].init.headers.Authorization) && outbox[0].init.headers['Content-Encoding'] === 'aes128gcm');
    await deliver(outbox[0]);
    let shown = await notifications();
    ok('시험 알림: 운영자 기기에 표시', shown.some(n => n.body.includes('시험 알림')), JSON.stringify(shown));
    ok('운영 화면: 가로 넘침 없음', (await overflow(op)) <= 0);

    // v0.6.80 구독 만료: 푸시 서비스가 410 → 서버가 기기 삭제 → 화면에 만료 안내 → 다시 켜면 새 구독으로 등록
    pushStatus = 410;
    await op.locator('[data-alert="test"]').click(); await op.waitForTimeout(900);
    ok('구독 만료: 원인 안내', (await text(op, '[data-inbox-note]')).includes('구독이 만료돼 지웠어요'), await text(op, '[data-inbox-note]'));
    ok('구독 만료: 서버에서 그 기기 삭제', (await q('select count(*)::int n from travel_shared.recovery_alert_devices'))[0].n === 0);
    pushStatus = 201;
    await op.waitForFunction(() => !document.querySelector('[data-alert="on"]').hidden, null, { timeout: 5000 });
    await op.locator('[data-alert="on"]').click(); await op.waitForTimeout(800);
    const reg2 = await q('select endpoint from travel_shared.recovery_alert_devices');
    ok('구독 만료 후 다시 켜기: 새 구독으로 등록', reg2.length === 1 && reg2[0].endpoint !== opSub.endpoint && reg2[0].endpoint.startsWith(opSub.endpoint), JSON.stringify(reg2));
    opSub.endpoint = reg2[0].endpoint;
    await op.locator('[data-alert="test"]').click(); await op.waitForTimeout(800);
    ok('다시 켠 뒤 시험 알림 접수', (await text(op, '[data-inbox-note]')).includes('접수했어요') && outbox[outbox.length - 1].to === opSub.endpoint);
    await deliver(outbox[outbox.length - 1]);

    // v0.6.80 모임 알림 회귀: 같은 서비스 워커에서 모임 채팅·초대 알림은 길동무 화면으로 간다
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: ORIGIN, registrationId: swRegistration, data: JSON.stringify({ room: '44444444-0000-4000-8000-000000000001', chat: true }) }); await wait(700);
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: ORIGIN, registrationId: swRegistration, data: JSON.stringify({ room: '44444444-0000-4000-8000-000000000002', invite: true }) }); await wait(700);
    shown = await notifications();
    const chatN = shown.find(n => n.tag === 'travel-room-44444444-0000-4000-8000-000000000001'), inviteN = shown.find(n => n.tag === 'travel-invite-44444444-0000-4000-8000-000000000002');
    ok('모임 알림 회귀: 채팅·초대 알림 문구 그대로', chatN?.title === '이청 Trip' && chatN.body === '모임에 새 메시지가 도착했어요.' && inviteN?.body === '새 모임 초대가 도착했어요.', JSON.stringify(shown));
    const chatOpen = await clickNotification(chatN.tag), inviteOpen = await clickNotification(inviteN.tag);
    ok('모임 알림 회귀: 채팅 → 길동무 모임 채팅, 초대 → 받은 초대', chatOpen.opened[0] === B + 'groups.html?room=44444444-0000-4000-8000-000000000001&chat=1' && inviteOpen.opened[0] === B + 'groups.html?inbox=1', JSON.stringify([chatOpen, inviteOpen]));

    const sentBefore = outbox.length; // 여기까지 보낸 시험 알림 수

    // 운영자는 앱을 닫는다(앱 화면 없음). 로그인도 만료된 상태로 만든다(서버에서 세션 삭제).
    await op.close();
    await q('delete from auth.sessions where user_id=$1', [OP]);
    await opCtx.serviceWorkers()[0]?.evaluate(async () => { for (const n of await self.registration.getNotifications()) n.close(); });

    // ===== 1. 회원(휴대폰 가입, 로그인 못 함): 비밀번호 찾기 → 운영자 요청 =====
    // 날짜가 지나면 '지난 여행'으로 옮겨져 화면이 달라지므로 늘 앞으로 다가올 여행으로 둔다.
    const dayAfter = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    const tripStore = JSON.stringify({ trips: [{ id: 'e2e-trip', dest: '부산 바다 여행', kind: 'home', country: 'korea', start: dayAfter(7), end: dayAfter(9), people: 2, who: { '친구': true }, members: ['나', '일행1'], todosDone: {}, plan: {}, packDone: {}, packExtra: [], expenses: [] }], currentId: 'e2e-trip' }); // 앱이 새 여행을 만들 때와 같은 모양
    const m = await memberCtx.newPage();
    await m.goto(B + 'account.html', { waitUntil: 'networkidle' });
    await m.evaluate(([k, v]) => localStorage.setItem(k, v), ['travel-app-v1:' + KIM, tripStore]);
    await m.locator('[data-method="phone"]').click();
    await m.locator('form[data-action="login"] input[name=phone]').fill('010-1234-5678');
    await m.locator('#account-password').fill('잊어버린-비밀번호');
    await m.locator('form[data-action="login"] button[type=submit]').click(); await m.waitForTimeout(700);
    ok('회원: 예전 비밀번호를 몰라 로그인 실패', (await text(m, '#message')).includes('로그인할 수 없어요'));
    await m.locator('[data-forgot]').click(); await m.waitForTimeout(400);
    ok('회원: 비밀번호 찾기는 운영자 요청부터', m.url().endsWith('view=forgot&by=request') && await m.locator('form[data-action="recovery-request"]').count() === 1, m.url());
    ok('회원: 4단계 안내', (await text(m, '.recovery-steps')).includes('본인 확인') && (await text(m, '.recovery-steps')).includes('새 비밀번호'));
    await m.locator('form[data-action="recovery-request"] input[name=identity]').fill('010-1234-5678');
    await m.locator('form[data-action="recovery-request"] input[name=memo]').fill('저녁 7시 이후 통화 가능해요');
    await m.locator('form[data-action="recovery-request"] button[type=submit]').click();
    // 느린 CI 에서도 고정 대기 대신 화면이 바뀔 때까지 기다린다(최대 10초). 검증 내용은 그대로.
    await m.locator('[data-request-sent]').waitFor({ timeout: 10000 }).catch(() => {}); await settle();
    ok('회원: 요청 보냄 화면', await m.locator('[data-request-sent]').count() === 1 && (await text(m, '[data-request-sent]')).includes('등록한 휴대폰 번호'));
    const req = (await q('select * from travel_shared.password_recovery_requests'))[0];
    ok('서버: 요청 접수(회원 연결, 메모)', req && req.account === KIM && req.via === 'phone' && req.memo === '저녁 7시 이후 통화 가능해요', JSON.stringify(req));
    const memberCall = memberCtx.log.filter(x => x[1].startsWith('/functions/v1/travel-password')).pop();
    ok('회원 요청: 로그인 없이(공개 키) 전송', memberCall && memberCall[2].action === 'request' && memberCall[2].identity === '01012345678');

    // 가입하지 않은 번호로 요청(다른 기기) → 같은 화면·같은 응답, 기록·알림 없음
    const s = await strangerCtx.newPage();
    await s.goto(B + 'account.html?view=forgot&by=request', { waitUntil: 'networkidle' });
    await s.locator('form[data-action="recovery-request"] input[name=identity]').fill('010-9999-0000');
    await s.locator('form[data-action="recovery-request"] button[type=submit]').click(); await s.waitForTimeout(800);
    ok('가입 여부 비노출: 없는 번호도 같은 "요청을 보냈어요" 화면', (await text(s, '[data-request-sent]')) === (await text(m, '[data-request-sent]')));
    await settle();
    ok('가입 여부 비노출: 없는 번호는 기록·알림 없음', (await q('select count(*)::int n from travel_shared.password_recovery_requests'))[0].n === 1 && outbox.length === sentBefore + 1, 'outbox ' + outbox.length);

    // ===== 2. 운영자 기기: 앱이 닫힌 상태에서 푸시 수신 =====
    const alertPush = outbox[sentBefore];
    ok('푸시: 운영자 기기 주소로 전송', alertPush.to === opSub.endpoint);
    const payload = JSON.parse(await deliver(alertPush));
    ok('푸시 내용: 요청 번호만(이름·번호·메모 없음)', payload.type === 'recovery' && payload.request === req.id && Object.keys(payload).length === 2);
    shown = await notifications();
    const alertN = shown.find(n => n.tag === 'travel-recovery-' + req.id);
    ok('푸시: 앱 화면 없이 알림 표시', !!alertN && alertN.title === '이청 Trip 운영' && alertN.body.includes('비밀번호 복구 요청이 접수됐어요'), JSON.stringify(shown));
    ok('알림 문구에 개인정보 없음', alertN && !/김여행|1234|010|저녁/.test(alertN.title + alertN.body));
    const opened = await clickNotification('travel-recovery-' + req.id);
    ok('알림 누르면 그 요청의 운영 화면 주소로 열림', opened.opened.length === 1 && opened.opened[0] === B + 'operator.html?request=' + req.id, JSON.stringify(opened));
    ok('누른 알림은 닫힘', opened.left === 0);

    // ===== 3. 운영자 인증: 로그인 만료 → 로그인 → 그 요청으로 돌아옴 =====
    op = await opCtx.newPage();
    await op.goto(opened.opened[0], { waitUntil: 'networkidle' }); await op.waitForTimeout(800);
    ok('운영자 인증: 로그인 필요 안내(요청 내용 미노출)', (await text(op, '#panel')).includes('운영자 로그인이 필요해요') && !(await text(op, '#panel')).includes('김여행'));
    await op.locator('#panel a.account-return').click(); await op.waitForURL(/account\.html\?return=operator/);
    await op.locator('form[data-action="login"] input[name=email]').fill('op@example.com');
    await op.locator('#account-password').fill('op-pass-1234');
    await op.locator('form[data-action="login"] button[type=submit]').click();
    await op.waitForURL(new RegExp('operator\\.html\\?request=' + req.id), { timeout: 15000 }); await op.waitForTimeout(1500);
    const card = op.locator('article.recovery-request[data-request="' + req.id + '"]');
    ok('로그인 후 그 요청이 바로 열림(강조)', await card.count() === 1 && await card.getAttribute('data-focus') !== null);
    const cardText = await card.innerText();
    ok('요청 카드: 등록 정보(이름·닉네임·휴대폰·가입일·메모)', ['김여행', 'kimtrip', '010-1234-5678', '휴대폰 번호로 요청', '저녁 7시 이후'].every(t => cardText.includes(t)), cardText.slice(0, 300));
    ok('요청 카드: 전화 걸기 링크', await card.locator('a[href="tel:01012345678"]').count() === 1);
    ok('운영 화면: 미처리 1건 배지', (await text(op, '[data-inbox-count]')) === '미처리 1건');

    // 마이 메뉴 건수 (다른 탭)
    const my = await opCtx.newPage(); await my.goto(B + '#/my', { waitUntil: 'networkidle' }); await my.waitForTimeout(1500);
    ok('운영자 마이: 미처리 1건', (await my.locator('[data-recovery-link]').innerText()).includes('미처리 1건') && (await my.locator('[data-recovery-badge]').innerText()) === '1');
    await my.close();

    // 회원이 같은 요청을 한 번 더 → 합쳐지고 다시 알리지 않음
    await m.goto(B + 'account.html?view=forgot&by=request', { waitUntil: 'networkidle' });
    ok('회원: 이미 요청했다는 안내·번호 채움', (await text(m, '#panel')).includes('이미 요청했어요') && await m.locator('form[data-action="recovery-request"] input[name=identity]').inputValue() === '010-1234-5678');
    await m.locator('form[data-action="recovery-request"] button[type=submit]').click(); await m.waitForTimeout(700); await settle();
    const dup = await q('select count(*)::int n, max(request_count) c from travel_shared.password_recovery_requests');
    ok('중복 요청 제한: 한 건으로 합침·재알림 없음', dup[0].n === 1 && dup[0].c === 2 && outbox.length === sentBefore + 1, JSON.stringify(dup) + ' outbox ' + outbox.length);

    // ===== 4. 본인 확인 후 재검색 없이 발급 → 문자·공유·복사 =====
    const issueForm = card.locator('form[data-inbox="issue"]');
    await issueForm.locator('button[type=submit]').click(); await op.waitForTimeout(400);
    ok('발급: 본인 확인 없이는 발급 안 됨(필수 항목 표시)', (await q('select count(*)::int n from travel_shared.password_recovery_codes'))[0].n === 0 && await issueForm.evaluate(f => !f.checkValidity() && !f.elements.confirmed.checkValidity()));
    await issueForm.locator('select[name=verified_by]').selectOption('call');
    await issueForm.locator('input[name=note]').fill('등록 번호로 통화, 본인 확인');
    await issueForm.locator('input[name=confirmed]').check();
    await issueForm.locator('button[type=submit]').click(); await op.waitForTimeout(1200);
    const code = (await card.locator('.recovery-code-value').innerText()).trim();
    ok('발급: 요청 화면에서 바로 코드 표시', /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/.test(code), code);
    ok('발급: 검색 없이(search 호출 없음)', !opCtx.log.some(x => x[2]?.input?.action === 'search'));
    ok('발급: 요청에 연결·상태 "코드 발급됨"', (await q('select code_id is not null linked from travel_shared.password_recovery_requests'))[0].linked && (await card.getAttribute('data-status')) === 'issued');
    ok('발급: 15분 카운트다운', /남은 시간 1[45]분/.test(await card.locator('[data-countdown]').innerText()));
    const sms = card.locator('a[data-send="sms"]'); const href = await sms.getAttribute('href');
    const smsBody = decodeURIComponent(href.split('body=')[1] || '');
    ok('문자 보내기: 등록 번호가 받는 사람', href.startsWith('sms:01012345678?body='), href.slice(0, 40));
    ok('문자 보내기: 본문에 코드·15분·입력 위치·바로가기', smsBody.includes(code) && smsBody.includes('15분') && smsBody.includes('코드 입력') && smsBody.includes(B + 'account.html?view=forgot&by=code'), smsBody);
    ok('문자 보내기: 발송 여부는 확인 불가 안내', (await card.innerText()).includes('전송을 눌러야 실제로 보내져요'));
    // 헤드리스 브라우저에는 문자 앱이 없으므로 링크 이동만 막고, 앱의 클릭 처리(기록)는 그대로 실행한다.
    await op.evaluate(() => { window.__opened = null; document.querySelector('#panel').addEventListener('click', e => { const a = e.target.closest('a[data-send="sms"]'); if (a) { window.__opened = a.href; e.preventDefault(); } }); });
    await sms.click(); await op.waitForTimeout(800);
    ok('문자 보내기: sms: 링크 실행', (await op.evaluate(() => window.__opened)) === href);
    const contacted = (await q('select contacted_via from travel_shared.password_recovery_requests'))[0].contacted_via;
    ok('문자 앱 열기 기록(발송 확인 아님)', contacted === 'sms' && (await card.innerText()).includes('문자 앱을 열었어요') && (await card.innerText()).includes('실제 발송 여부를 알 수 없어요'));
    await card.locator('[data-send="share"]').click(); await op.waitForTimeout(500);
    const shared = await op.evaluate(() => window.__shared);
    ok('공유하기(카카오톡 등): 기기 공유 화면에 안내 문구', shared && shared.text === smsBody && (await q('select contacted_via from travel_shared.password_recovery_requests'))[0].contacted_via === 'share');
    await card.locator('[data-send="copy"]').click(); await op.waitForTimeout(500);
    ok('안내 문구 복사', (await op.evaluate(() => navigator.clipboard.readText())) === smsBody);
    ok('복구 코드는 운영자 기기에 저장 안 함', !(await op.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).includes(code.replace('-', '')) && !(await op.evaluate(() => JSON.stringify({ ...localStorage }))).includes(code));
    ok('서버에 코드 원문 없음', !JSON.stringify(await q('select * from travel_shared.password_recovery_codes')).includes(code.replace('-', '')));
    ok('운영 화면(발급 후): 가로 넘침 없음', (await overflow(op)) <= 0);

    // ===== 5. 회원: 받은 코드 입력 → 새 비밀번호 =====
    await m.goto(B + 'account.html', { waitUntil: 'networkidle' });
    ok('회원 로그인 화면: "받은 복구 코드 입력하기" 안내', (await text(m, '.recovery-pending')).includes('복구 요청을 보냈어요'));
    await m.locator('.recovery-pending [data-forgot="code"]').click(); await m.waitForTimeout(400);
    const cf = m.locator('form[data-action="reset-code"]');
    ok('코드 입력: 번호 미리 채움', await cf.locator('input[name=identity]').inputValue() === '010-1234-5678');
    let status = (await q('select completed_at from travel_shared.password_recovery_requests'))[0];
    await cf.locator('input[name=code]').fill(code);
    await cf.locator('#code-new').fill('short'); await cf.locator('#code-confirm').fill('short');
    const before = memberCtx.log.length;
    await cf.locator('button[type=submit]').click(); await m.waitForTimeout(500);
    ok('약한 비밀번호는 서버 전에 거부(8자 안내)', memberCtx.log.length === before && (await text(m, '[data-match-note]')).includes('8자 이상'));
    await cf.locator('#code-new').fill('새-비밀번호-2026'); await cf.locator('#code-confirm').fill('새-비밀번호-2026');
    ok('운영자 화면: 아직 완료 아님', status.completed_at === null && (await card.getAttribute('data-status')) === 'issued');
    await cf.locator('button[type=submit]').click(); await m.waitForTimeout(1200);
    ok('회원: 새 비밀번호 저장 → 로그인 화면(번호 채움)', (await text(m, '#message')).includes('새 비밀번호로 로그인') && await m.locator('form[data-action="login"] input[name=phone]').inputValue() === '010-1234-5678');
    ok('회원: 요청 표시 지움', await m.locator('.recovery-pending').count() === 0);
    status = (await q('select r.completed_at, c.password_set_at from travel_shared.password_recovery_requests r join travel_shared.password_recovery_codes c on c.id=r.code_id'))[0];
    ok('서버: 비밀번호 저장 성공 후에만 완료 기록', status.completed_at && status.password_set_at && (await q(`select password from auth.e2e_passwords where user_id='${KIM}'`))[0].password === '새-비밀번호-2026');

    // ===== 6. 운영자: 복구 완료 표시 + 완료 알림 =====
    await settle();
    const donePush = outbox[outbox.length - 1];
    const donePayload = JSON.parse(await deliver(donePush));
    ok('완료 푸시: 운영자 기기로', donePayload.type === 'recovery-done' && donePayload.request === req.id);
    ok('완료 알림 표시', (await notifications()).some(n => n.body.includes('새 비밀번호를 설정했어요')));
    await op.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await op.waitForTimeout(1500);
    const doneCard = op.locator('article.recovery-request[data-request="' + req.id + '"]');
    ok('운영 화면: 복구 완료로 바뀜', (await doneCard.getAttribute('data-status')) === 'done' && (await doneCard.innerText()).includes('새 비밀번호를 설정했어요'), await doneCard.getAttribute('data-status'));
    ok('운영 화면: 미처리 0(배지 숨김)', await op.locator('[data-inbox-count]').isHidden() && (await text(op, '#recovery-requests')).includes('처리할 복구 요청이 없어요'));
    ok('운영 화면: 코드 화면에서 사라짐', await op.locator('.recovery-code-value').count() === 0);

    // ===== 7. 회원: 새 비밀번호로 로그인 → 같은 계정·여행 기록 그대로 =====
    await m.locator('#account-password').fill('old-pass-1234');
    await m.locator('form[data-action="login"] button[type=submit]').click(); await m.waitForTimeout(700);
    ok('예전 비밀번호로는 로그인 안 됨', (await text(m, '#message')).includes('로그인할 수 없어요'));
    await m.locator('#account-password').fill('새-비밀번호-2026');
    await m.locator('form[data-action="login"] button[type=submit]').click();
    await m.waitForURL(/#\/home/, { timeout: 15000 }); await m.goto(B + '#/my', { waitUntil: 'networkidle' }); await m.waitForTimeout(1500);
    const myText = await m.locator('#app').innerText();
    ok('새 비밀번호로 로그인 → 같은 계정의 여행 기록 그대로', myText.includes('부산 바다 여행') && myText.includes('여행 1번'), myText.slice(0, 200));
    ok('회원에게는 복구 요청 메뉴 없음', await m.locator('[data-recovery-link]').isHidden());
    ok('계정 그대로(회원 번호·이메일·수 동일)', (await q('select id, email from auth.users order by id')).map(r => r.id + r.email).join() === usersBefore);
    ok('서버 여행 기록 그대로', (await q(`select count(*)::int n from travel_shared.e2e_trips where owner='${KIM}'`))[0].n === 2);

    // ===== 8. 같은 코드 다시 쓰기 · 일반 회원이 요청 화면 열기 =====
    const againRes = await edge(new Request('https://x.supabase.co/functions/v1/travel-password', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.50' }, body: JSON.stringify({ action: 'redeem', identity: '01012345678', code, password: 'another-pass-99' }) }));
    ok('같은 코드 재사용 거부', againRes.status === 400 && (await againRes.json()).error === 'invalid_code' && (await q(`select password from auth.e2e_passwords where user_id='${KIM}'`))[0].password === '새-비밀번호-2026');
    const mo = await memberCtx.newPage(); await mo.goto(B + 'operator.html?request=' + req.id, { waitUntil: 'networkidle' }); await mo.waitForTimeout(1200);
    ok('일반 회원: 알림 주소로 열어도 요청 내용 없음', (await text(mo, '#message')).includes('운영자가 아니에요') && !(await text(mo, '#panel')).includes('010-1234-5678'));

    ok('운영자 기기: 페이지 오류 없음', !opCtx.errs.length, opCtx.errs.join(' | '));
    ok('회원 기기: 페이지 오류 없음', !memberCtx.errs.length, memberCtx.errs.join(' | '));
  } catch (error) {
    ok('시나리오 진행', false, error.stack || String(error));
  } finally {
    await b.close();
    server.close();
  }
  for (const [s, n, i] of results) console.log(s + ': ' + n + (s === 'FAIL' && i ? ' — ' + String(i).slice(0, 400) : ''));
  const fail = results.filter(r => r[0] === 'FAIL').length;
  console.log((results.length - fail) + '/' + results.length + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
