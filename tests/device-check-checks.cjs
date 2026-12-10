// v0.6.81 이 기기 점검 화면 검사 (Chromium 에뮬레이션 + 로컬 서버, 가짜 로그인. 운영 서버·운영 사이트에 접속하지 않는다)
// 실행: node tests/device-check-checks.cjs   (SHOTS=폴더 를 주면 화면 사진 저장)
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const R = path.resolve(__dirname, '..');
const types = { html: 'text/html', js: 'application/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', jpg: 'image/jpeg', png: 'image/png', webmanifest: 'application/manifest+json' };
const results = []; const ok = (n, c, i = '') => results.push([c ? 'PASS' : 'FAIL', n, i]);
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const UID = '12121212-0000-4000-8000-000000000001';
const user = { id: UID, aud: 'authenticated', role: 'authenticated', email: 'tester@example.com', is_anonymous: false, app_metadata: {}, user_metadata: { travel_terms_version: '2026-12' } };

(async () => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); const rel = decodeURIComponent(u.pathname.replace(/^\/travel-app\//, '')) || 'index.html'; const f = path.join(R, rel);
    if (!u.pathname.startsWith('/travel-app/') || !f.startsWith(R) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(f).slice(1)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const ORIGIN = 'http://localhost:' + server.address().port, B = ORIGIN + '/travel-app/';
  // 알림 권한을 허용할 수 있는 새 headless(전체 Chromium)
  const b = await chromium.launch({ channel: 'chromium' });
  const shots = process.env.SHOTS;
  async function open(dev, dark, { login = true, notifications = true } = {}) {
    const ctx = await b.newContext({ ...devices[dev], timezoneId: 'Asia/Seoul', colorScheme: dark ? 'dark' : 'light', permissions: ['clipboard-read', 'clipboard-write', ...(notifications ? ['notifications'] : [])] });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await ctx.route(/supabase\.co/, r => { const u = new URL(r.request().url()); if (u.pathname === '/auth/v1/user') return login ? r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(user) }) : r.fulfill({ status: 403, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"code":"session_not_found"}' }); return r.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' }); });
    const hour = dark ? 22 : 14;
    await ctx.addInitScript(([s]) => {
      try { localStorage.setItem('travel-domain-move-old-v1', 'seen'); if (s && !localStorage.getItem('travel-account-v3')) localStorage.setItem('travel-account-v3', JSON.stringify(s)); } catch {}
    }, [login ? { access_token: b64({ alg: 'HS256' }) + '.' + b64({ sub: UID, session_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', exp: 9999999999 }) + '.c2ln', token_type: 'bearer', expires_in: 86400, expires_at: 9999999999, refresh_token: 'r', user } : null]);
    // 시간대별 밝기(page-theme.js): 낮 14시 / 밤 22시로 시계 고정
    const p = await ctx.newPage(); await p.clock.setFixedTime(new Date('2026-12-10T' + String(hour).padStart(2, '0') + ':30:00+09:00'));
    p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('console: ' + m.text()); });
    p.dialogs = []; p.on('dialog', d => { p.dialogs.push(d.message()); void d.accept(); });
    await p.goto(B + 'device-check.html', { waitUntil: 'networkidle' });
    await p.waitForFunction(() => !document.querySelector('#message').textContent.includes('자동 점검 중'), null, { timeout: 20000 });
    return p;
  }
  const state = (p, label) => p.evaluate(l => [...document.querySelectorAll('.device-check-list li')].find(li => li.querySelector('strong').textContent === l)?.dataset.state || null, label);
  const overflow = p => p.evaluate(() => document.scrollingElement.scrollWidth - document.documentElement.clientWidth);

  for (const [dev, dark] of [['iPhone SE', false], ['iPhone 15 Pro', true], ['Pixel 7', false], ['Galaxy S9+', true], ['iPad Mini', false], ['Desktop Chrome', true]]) {
    const tag = dev + ' ' + (dark ? 'dark' : 'light');
    const p = await open(dev, dark);
    const labels = await p.locator('.device-check-list li strong').allInnerTexts();
    ok(tag + ' auto checks listed', ['기기', '화면', '홈 화면 앱으로 실행', '인터넷 연결', '앱 저장(오프라인·알림 준비)', '기기 알림 지원', '알림 권한', '기기 저장(여행·세줄일기)', '날짜·시간 입력 칸 크기', '화면 가로 넘침', '로그인'].every(l => labels.includes(l)), labels.join('|'));
    ok(tag + ' service worker ready', await state(p, '앱 저장(오프라인·알림 준비)') === 'pass');
    ok(tag + ' storage ok', await state(p, '기기 저장(여행·세줄일기)') === 'pass');
    ok(tag + ' date/time inputs measured inside card', await state(p, '날짜·시간 입력 칸 크기') === 'pass');
    ok(tag + ' no overflow', await state(p, '화면 가로 넘침') === 'pass' && (await overflow(p)) <= 0);
    ok(tag + ' login detected without identity', await state(p, '로그인') === 'pass' && !(await p.locator('#check').innerText()).includes('tester@example.com'));
    const home = await p.evaluate(() => [...document.querySelectorAll('.device-check-list li')].find(li => li.querySelector('strong').textContent === '홈 화면 앱으로 실행').innerText);
    if (/iPhone|iPad/.test(dev)) ok(tag + ' iPhone: home-screen app guidance', home.includes('홈 화면에 추가'));
    ok(tag + ' device name shown', (await p.locator('.device-check-summary').innerText()).includes(/iPhone|iPad/.test(dev) ? (dev.includes('iPad') ? 'iPadOS' : 'iOS') : /Pixel|Galaxy/.test(dev) ? 'Android' : 'Windows'));
    const wraps = await p.evaluate(() => [...document.querySelectorAll('.device-check-answer button')].filter(b => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().height > 60).length);
    ok(tag + ' answer buttons fit on one line', wraps === 0, String(wraps));
    ok(tag + ' theme follows Seoul time (' + (dark ? 'night' : 'day') + ')', (await p.evaluate(() => document.documentElement.dataset.theme)) === (dark ? 'dark' : 'light'));
    ok(tag + ' 12 manual items with 3 answers each', await p.locator('.device-check-manual > li').count() === 12 && await p.locator('.device-check-answer button').count() === 36);
    if (shots) await p.screenshot({ path: shots + '/device-check-' + dev.replace(/ /g, '_') + '-' + (dark ? 'dark' : 'light') + '.png', fullPage: true });
    ok(tag + ' no errors', !p.errs.length, p.errs.join('|'));
    await p.context().close();
  }

  // 직접 확인 동작
  {
    const p = await open('Pixel 7', false);
    await p.locator('[data-photo="library"]').setInputFiles(path.join(R, 'icon-192.png')); await p.waitForTimeout(600);
    ok('photo pick: auto "됐어요", not uploaded', await p.locator('li[data-id="library"]').getAttribute('data-state') === 'pass' && (await p.locator('#message').innerText()).includes('저장하지 않았어요'));
    await p.locator('[data-photo="camera"]').setInputFiles(path.join(R, 'diary-camera.jpg')); await p.waitForTimeout(600);
    ok('camera input: capture attribute and pass', await p.locator('[data-photo="camera"]').getAttribute('capture') === 'environment' && await p.locator('li[data-id="camera"]').getAttribute('data-state') === 'pass');
    await p.locator('[data-run="notify"]').click(); await p.waitForTimeout(1200);
    const shown = await p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications({ tag: 'travel-device-check' })).map(n => n.title + '|' + n.body));
    ok('notify: real device notification shown by the service worker', shown.length === 1 && shown[0].includes('이 기기에서 알림이 보여요'), JSON.stringify(shown));
    await p.locator('li[data-id="notify"] [data-answer="pass"]').click();
    await p.locator('[data-run="copy"]').click(); await p.waitForTimeout(300);
    ok('copy works', await p.evaluate(() => navigator.clipboard.readText()) === '이청 Trip 복사 점검');
    await p.locator('li[data-id="sms"] [data-answer="fail"]').click();
    await p.locator('li[data-id="offline"] [data-answer="skip"]').click();
    await p.locator('[data-note]').fill('알림이 조금 늦어요');
    await p.reload({ waitUntil: 'networkidle' }); await p.waitForFunction(() => !document.querySelector('#message').textContent.includes('자동 점검 중'), null, { timeout: 20000 });
    ok('answers and note kept after reload (this device only)', await p.locator('li[data-id="notify"]').getAttribute('data-state') === 'pass' && await p.locator('li[data-id="sms"]').getAttribute('data-state') === 'fail' && await p.locator('[data-note]').inputValue() === '알림이 조금 늦어요');
    ok('summary counts', (await p.locator('.device-check-summary').innerText()).includes('직접 확인: 5 / 12') && (await p.locator('.device-check-summary').innerText()).includes('안 됨 1개'));
    await p.locator('[data-run="report"]').click(); await p.waitForTimeout(300);
    const rep = await p.evaluate(() => navigator.clipboard.readText());
    ok('report copied: device, auto results, manual results, note', rep.startsWith('[이청 Trip 기기 점검] v'+fs.readFileSync(path.join(R,'sw.js'),'utf8').match(/VERSION = 'v([0-9]+\.[0-9]+\.[0-9]+)(?:-[a-z0-9]+)*'/i)[1]+' ') && rep.includes('기기: Android') && rep.includes('✓ 됐어요 · 알림 보이기') && rep.includes('✕ 안 돼요 · 문자 앱 열기') && rep.includes('□ 안 함 · 공유하기') && rep.includes('메모: 알림이 조금 늦어요'), rep.slice(0, 300));
    ok('report has no personal info', !rep.includes('@') && !rep.includes(UID));
    await p.locator('[data-run="reset"]').click(); await p.waitForTimeout(800);
    ok('reset asks first and clears', p.dialogs.some(d => d.includes('처음부터')) && await p.locator('.device-check-manual > li[data-state="pass"]').count() === 0 && await p.locator('[data-note]').inputValue() === '');
    ok('no errors', !p.errs.length, p.errs.join('|'));
    await p.context().close();
  }
  // 문자 앱 열기(헤드리스에는 문자 앱이 없어 외부 앱 이동 뒤 대화상자가 막히므로 따로 연다)
  {
    const p = await open('iPhone SE', false);
    const before = p.url(); await p.locator('[data-run="sms"]').click(); await p.waitForTimeout(500);
    ok('sms button keeps the page and explains', p.url() === before && (await p.locator('#message').innerText()).includes('보내지 말고'));
    await p.context().close();
  }
  // 알림 권한 거부·로그인 전
  {
    const p = await open('iPhone 15 Pro', false, { login: false, notifications: false });
    ok('not logged in: guidance, page still works', await state(p, '로그인') === 'warn');
    await p.context().close();
  }
  // 마이 메뉴 링크 (정적)
  { const app = fs.readFileSync(path.join(R, 'app.js'), 'utf8'); ok('My menu has the device check link', app.includes('href="device-check.html"') && app.includes('📋 이 기기 점검')); }
  await b.close(); server.close();
  for (const [s, n, i] of results) console.log(s + ': ' + n + (s === 'FAIL' && i ? ' — ' + String(i).slice(0, 300) : ''));
  const fail = results.filter(r => r[0] === 'FAIL').length; console.log((results.length - fail) + '/' + results.length + ' passed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
