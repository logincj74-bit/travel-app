// ICHEONG ONE ID 자동 로그인(SSO) 브라우저 검사: 실제 supabase-js + 가짜 서버(운영 접속 없음)
// 이청닷컴 /sso/ (발급) → Trip sso.html (교환·중앙 세션·Trip 교환) 흐름, 충돌 안내, state·재사용·로그인 필요 처리.
// 실행: node tests/sso-browser.cjs   (SSO_BROWSER=webkit 이면 WebKit)
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const engine = process.env.SSO_BROWSER === 'webkit' ? webkit : chromium;
const root = path.join(__dirname, '..');
const TRIP = 'https://logincj74-bit.github.io/travel-app/';
const CENTRAL = 'https://atgduegsperebglquevq.supabase.co';
const TRIP_API = 'https://uuyqhqeautyfveprfjxb.supabase.co';
let passed = 0;
const pass = name => { passed++; console.log('PASS: ' + name); };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (sub, sid) => b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub, session_id: sid, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000) }) + '.sig';
const session = (sub, email, sid) => ({ access_token: jwt(sub, sid), token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r-' + sid, user: { id: sub, email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } });

// 이청닷컴 /sso/ 와 같은 동작을 하는 시험용 발급 화면 (실제 화면은 icheong-home sso/index.html, 같은 icheong-sso.js)
const HOME_SSO = `<!doctype html><meta charset="utf-8"><p id="s">확인 중</p>
<script src="${TRIP}supabase-2.120.0.js"></script><script src="${TRIP}icheong-sso.js"></script>
<script>const home = supabase.createClient('${CENTRAL}', 'pk', { auth: { storageKey: 'icheong-home-auth' } });
IcheongSso.issue(home).catch(e => { document.getElementById('s').textContent = e.message; });</script>`;

async function scenario(browser, name, { homeLoggedIn = true, tripMember = false, admin = true }, body) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const srv = { codes: new Map(), calls: [], urls: [], used: new Set() };
  const reply = (route, status, json) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(json) });
  await ctx.route(TRIP + '**', route => {
    const file = new URL(route.request().url()).pathname.replace('/travel-app/', '') || 'index.html';
    if (file === '' || file === 'index.html') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>trip home</title><p id="home">Trip</p>' });
    const p = path.join(root, file);
    if (!fs.existsSync(p)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ contentType: file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'application/javascript', body: fs.readFileSync(p) });
  });
  await ctx.route('https://icheong.com/sso/**', route => route.fulfill({ contentType: 'text/html', body: HOME_SSO }));
  await ctx.route(CENTRAL + '/**', async route => {
    const req = route.request(), u = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = req.postData() ? JSON.parse(req.postData()) : {};
    srv.calls.push(u.pathname);
    if (u.pathname === '/rest/v1/rpc/icheong_sso_issue') {
      if (!admin) return reply(route, 403, { code: '42501', message: 'admin_required' });
      const code = crypto.randomBytes(32).toString('hex');
      srv.codes.set(code, { challenge: json.p_code_challenge, redirect: json.p_redirect_uri, client: json.p_client });
      return reply(route, 200, { code, redirect_uri: json.p_redirect_uri, expires_in: 60 });
    }
    if (u.pathname === '/functions/v1/icheong-sso') {
      const c = srv.codes.get(json.code);
      if (!c || srv.used.has(json.code)) return reply(route, 400, { error: 'invalid_grant' });
      srv.used.add(json.code);
      const ok = crypto.createHash('sha256').update(json.code_verifier).digest('base64url') === c.challenge && c.redirect === json.redirect_uri;
      return ok ? reply(route, 200, { token_hash: 'th-central', type: 'magiclink', code_id: 'code-1' }) : reply(route, 400, { error: 'invalid_grant' });
    }
    if (u.pathname === '/auth/v1/verify') return json.token_hash === 'th-central' ? reply(route, 200, session('owner', 'owner@test.invalid', 'child-1')) : reply(route, 403, { error: 'otp_expired' });
    if (u.pathname === '/auth/v1/token') return reply(route, 200, session('owner', 'owner@test.invalid', 'child-1'));
    if (u.pathname === '/rest/v1/rpc/icheong_sso_bind') return reply(route, 200, { ok: true });
    if (u.pathname === '/rest/v1/rpc/icheong_central_session') return reply(route, 200, { user_id: 'owner', session_id: 'child-1', one_id_admin: true, issued_at: Math.floor(Date.now() / 1000) });
    if (u.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    return reply(route, 404, {});
  });
  await ctx.route(TRIP_API + '/**', async route => {
    const req = route.request(), u = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = req.postData() ? JSON.parse(req.postData()) : {};
    srv.calls.push('trip:' + u.pathname);
    if (u.pathname === '/functions/v1/travel-central-admin') {
      assert.equal(json.action, 'exchange');
      return reply(route, 200, { token_hash: 'th-trip', type: 'magiclink' });
    }
    if (u.pathname === '/auth/v1/verify') return reply(route, 200, session('trip-op', 'op@test.invalid', 'trip-1'));
    if (u.pathname === '/auth/v1/user') return reply(route, 200, { id: 'trip-op', email: 'op@test.invalid', aud: 'authenticated' });
    return reply(route, 404, {});
  });
  await ctx.addInitScript(({ homeLoggedIn, tripMember, home, member }) => {
    if (location.hostname === 'icheong.com' && homeLoggedIn && !sessionStorage.getItem('seeded')) { localStorage.setItem('icheong-home-auth', JSON.stringify(home)); sessionStorage.setItem('seeded', '1'); }
    if (location.hostname.endsWith('github.io') && tripMember && !localStorage.getItem('seeded')) { localStorage.setItem('travel-account-v3', JSON.stringify(member)); localStorage.setItem('seeded', '1'); }
  }, { homeLoggedIn, tripMember, home: session('owner', 'owner@test.invalid', 'home-1'), member: session('member', 'member@test.invalid', 'm-1') });
  const page = await ctx.newPage();
  page.on('framenavigated', f => { if (f === page.mainFrame()) srv.urls.push(f.url()); });
  try { await body(page, srv); pass(name); } finally { await ctx.close(); }
}

(async () => {
  const browser = await engine.launch();
  const noSecretsInUrls = srv => { for (const u of srv.urls) assert.ok(!/access_token|refresh_token|token_hash|password|verifier/.test(u), u); };

  await scenario(browser, '이청닷컴 로그인 1회 → Trip 자동 로그인 (주소에 토큰 없음, PKCE·state 확인)', {}, async (page, srv) => {
    await page.goto(TRIP + 'sso.html');
    await page.waitForURL(TRIP, { timeout: 15000 });
    assert.deepEqual(srv.calls.filter(c => !c.startsWith('/auth/v1/token')), ['/rest/v1/rpc/icheong_sso_issue', '/functions/v1/icheong-sso', '/auth/v1/verify',
      '/rest/v1/rpc/icheong_sso_bind', 'trip:/functions/v1/travel-central-admin', 'trip:/auth/v1/verify', 'trip:/auth/v1/user']);
    assert.ok(srv.urls.some(u => u.startsWith('https://icheong.com/sso/?client=trip&redirect_uri=')), '이청닷컴 경유');
    assert.ok(srv.urls.some(u => /sso\.html#code=[0-9a-f]{64}&state=/.test(u)), '코드는 # 뒤로만');
    noSecretsInUrls(srv);
    const store = await page.evaluate(() => ({ trip: !!localStorage.getItem('travel-account-v3'), central: !!localStorage.getItem('icheong-central-admin-v1'), flag: localStorage.getItem('icheong-sso-trip') }));
    assert.deepEqual(store, { trip: true, central: true, flag: 'trip-op' });
    // 새로고침·다시 선택: 이미 연결된 세션이면 새 코드를 받지 않는다
    const before = srv.calls.length;
    await page.goto(TRIP + 'sso.html'); await page.waitForURL(TRIP);
    assert.ok(!srv.calls.slice(before).includes('/rest/v1/rpc/icheong_sso_issue'), '재발급 없음');
  });

  await scenario(browser, '돌아온 주소 재사용·다른 탭 state 는 거부되고 기존 로그인 유지', {}, async (page, srv) => {
    await page.goto(TRIP + 'sso.html#code=' + 'a'.repeat(64) + '&state=forged-state-123456');
    await page.waitForSelector('[data-sso-actions]:not([hidden])');
    assert.match(await page.textContent('[data-sso-status]'), /연결 요청을 확인하지 못했어요/);
    assert.ok(!srv.calls.includes('/functions/v1/icheong-sso'), '교환 요청 없음');
    assert.equal(page.url(), TRIP + 'sso.html', '주소의 코드 제거');
  });

  await scenario(browser, '일반 회원으로 로그인된 Trip: 덮어쓰지 않고 먼저 묻는다', { tripMember: true }, async (page, srv) => {
    await page.goto(TRIP + 'sso.html');
    await page.waitForSelector('[data-sso-actions]:not([hidden])');
    assert.match(await page.textContent('[data-sso-status]'), /member@test\.invalid/);
    await page.click('text=지금 계정으로 계속'); await page.waitForURL(TRIP);
    assert.equal(srv.calls.length, 0, '서버 호출 없음');
    assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('travel-account-v3'))).user.id, 'member', '회원 세션 유지');
  });

  await scenario(browser, '일반 회원 → 관리자로 전환 선택 시에만 전환', { tripMember: true }, async (page, srv) => {
    await page.goto(TRIP + 'sso.html');
    await page.click('text=관리자로 전환'); await page.waitForURL(TRIP, { timeout: 15000 });
    assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('travel-account-v3'))).user.id, 'trip-op');
    noSecretsInUrls(srv);
  });

  await scenario(browser, '이청닷컴 미로그인: 안내만 하고 반복 이동하지 않음', { homeLoggedIn: false }, async (page, srv) => {
    await page.goto(TRIP + 'sso.html');
    await page.waitForSelector('[data-sso-actions]:not([hidden])');
    assert.match(await page.textContent('[data-sso-status]'), /로그인되어 있지 않아요/);
    assert.equal(srv.calls.length, 0);
  });

  await scenario(browser, '관리자가 아닌 계정: 거부 안내, Trip 세션 만들지 않음', { admin: false }, async (page, srv) => {
    await page.goto(TRIP + 'sso.html');
    await page.waitForSelector('[data-sso-actions]:not([hidden])');
    assert.match(await page.textContent('[data-sso-status]'), /통합 관리자가 아니에요/);
    assert.equal(await page.evaluate(() => localStorage.getItem('travel-account-v3')), null);
  });

  await browser.close();
  console.log('sso browser checks: ' + passed + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
