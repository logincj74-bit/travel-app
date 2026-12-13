// ICHEONG ONE ID 공통 계정 설정 화면 검사 (가짜 중앙 클라이언트, 운영 접속 없음)
// 실행: node tests/one-id-browser.cjs   (ONE_ID_BROWSER=webkit 이면 WebKit)
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const engine = process.env.ONE_ID_BROWSER === 'webkit' ? webkit : chromium;
const root = path.join(__dirname, '..');
let passed = 0;
const pass = name => { passed++; console.log('PASS: ' + name); };

// 가짜 중앙 클라이언트: 호출 순서를 window.calls 에 기록한다(비밀번호 값은 기록하지 않음).
const FAKE = `
window.calls = [];
window.cfg = { admin: true, current: 'old-password-1', needNonce: false, revokeFails: 0, rejoinFails: 0 };
window.makeCentral = () => ({
  auth: {
    async getSession() { return { data: { session: { user: { id: 'u-1', email: 'owner@example.invalid' } } } }; },
    async signInWithPassword({ email, password }) { calls.push(['signIn', email]); return password === cfg.current ? { data: {} } : { error: { code: 'invalid_credentials' } }; },
    async updateUser(attrs) {
      calls.push(['updateUser', 'nonce' in attrs ? 'nonce:' + attrs.nonce : 'no-nonce']);
      if (cfg.needNonce && attrs.nonce !== '123456') return { error: { code: attrs.nonce ? 'reauthentication_not_valid' : 'reauthentication_needed' } };
      cfg.current = attrs.password; return { data: { user: { id: 'u-1' } } };
    },
    async reauthenticate() { calls.push(['reauthenticate']); return {}; },
    async signOut(o) { calls.push(['signOut', o.scope]); return {}; },
    async refreshSession() { calls.push(['refresh']); return { data: { session: { access_token: 'tok-' + calls.length } } }; },
    async resetPasswordForEmail(email, o) { calls.push(['reset', email, o.redirectTo]); return {}; },
  },
  async rpc(name) { calls.push(['rpc', name]); return cfg.admin ? { data: { user_id: 'u-1', one_id_admin: true, home_admin: true, edu_admin: true, display_name: '이청재 원장' } }
    : { data: { user_id: 'u-1', one_id_admin: false, home_admin: false, edu_admin: false, display_name: null } }; },
});
window.opts = () => ({ central: makeCentral(), service: 'trip', redirectTo: 'https://icheong.com/admin/',
  revokeTrip: async t => { calls.push(['revokeTrip', t.startsWith('tok-')]); if (cfg.revokeFails > 0) { cfg.revokeFails--; throw new Error('net'); } },
  rejoin: async () => { calls.push(['rejoin']); if (cfg.rejoinFails > 0) { cfg.rejoinFails--; throw new Error('net'); } },
  onLogout: async () => { calls.push(['logout']); } });
`;

const VIEWPORTS = [['휴대폰', 390, 844], ['태블릿', 820, 1180], ['데스크톱', 1280, 800]];

(async () => {
  const browser = await engine.launch();
  const name = process.env.ONE_ID_BROWSER === 'webkit' ? 'WebKit' : 'Chromium';
  async function open(viewport = [390, 844]) {
    const page = await browser.newPage({ viewport: { width: viewport[0], height: viewport[1] } });
    // localStorage 를 쓰려면 실제 출처가 필요하다: 가짜 주소에 빈 페이지를 돌려준다(외부 접속 없음).
    await page.route('https://one-id.test/**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="host"></main></body></html>' }));
    await page.goto('https://one-id.test/admin/');
    await page.addStyleTag({ path: path.join(root, 'icheong-one-id.css') });
    await page.addScriptTag({ content: FAKE });
    await page.addScriptTag({ path: path.join(root, 'icheong-one-id.js') });
    return page;
  }
  const mount = page => page.evaluate(async () => !!(await IcheongOneId.mountAccount(document.getElementById('host'), opts())));
  const fill = async (page, current, next, again) => {
    await page.fill('[name=current]', current); await page.fill('[name=next]', next); await page.fill('[name=again]', again);
    await page.click('[data-one-id="password"] button[type=submit]');
    await page.waitForFunction(() => !document.querySelector('.one-id[aria-busy]'));
  };
  const note = page => page.textContent('[data-one-id-note]');
  const calls = page => page.evaluate(() => calls.map(c => c[0]));

  // 1. 관리자 아님: 아무것도 보이지 않음
  { const page = await open(); await page.evaluate(() => { cfg.admin = false; });
    assert.equal(await mount(page), false); assert.equal(await page.locator('.one-id').count(), 0); pass(name + ' 일반 회원에게는 계정 설정이 보이지 않음'); await page.close(); }

  // 2. 화면 구성 + 반응형
  for (const [label, w, h] of VIEWPORTS) {
    const page = await open([w, h]); assert.equal(await mount(page), true);
    const text = await page.textContent('.one-id');
    for (const part of ['ICHEONG ONE ID', '계정 설정', '이청재 원장', 'owner@example.invalid', '이청닷컴', '이청 Edu', '이청 Trip', '현재 비밀번호', '새 비밀번호 확인', '비밀번호 변경', '비밀번호 찾기', '로그아웃']) assert.ok(text.includes(part), part);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '가로 넘침 없음');
    const small = await page.$$eval('.one-id button', bs => bs.filter(b => b.offsetParent && b.getBoundingClientRect().height < 44).length); assert.equal(small, 0, '버튼 높이 44px 이상');
    assert.equal(await page.isHidden('[name=nonce]'), true, '인증 코드 칸은 필요할 때만'); assert.equal(await page.isHidden('[data-one-id="retry"]'), true);
    pass(`${name} ${label}(${w}px) 화면: 이름·이메일·연결 서비스·입력·버튼 표시, 가로 넘침 없음`); await page.close();
  }

  const page = await open(); await mount(page);
  // 3. 표시/숨기기
  await page.click('[name=current] + [data-eye]'); assert.equal(await page.getAttribute('[name=current]', 'type'), 'text');
  await page.click('[name=current] + [data-eye]'); assert.equal(await page.getAttribute('[name=current]', 'type'), 'password'); pass(name + ' 비밀번호 표시·숨기기');
  // 4. 입력 검증 (서버 호출 없음)
  await page.evaluate(() => { calls.length = 0; });
  await fill(page, 'old-password-1', 'new-password-1', 'new-password-2'); assert.match(await note(page), /서로 달라요/);
  await fill(page, 'old-password-1', 'old-password-1', 'old-password-1'); assert.match(await note(page), /다른 비밀번호/);
  assert.deepEqual(await calls(page), []); pass(name + ' 새 비밀번호 확인 불일치·같은 비밀번호는 서버 호출 없이 거부');
  // 5. 현재 비밀번호 틀림
  await fill(page, 'wrong-password', 'new-password-1', 'new-password-1'); assert.match(await note(page), /현재 비밀번호가 맞지 않아요/);
  assert.deepEqual(await calls(page), ['signIn']); pass(name + ' 현재 비밀번호가 틀리면 변경하지 않음');
  // 6. 정상 변경: 재인증 → 변경 → 다른 기기 로그아웃 → 새 토큰으로 Trip 폐기 → 다시 연결
  await page.evaluate(() => { calls.length = 0; });
  await fill(page, 'old-password-1', 'new-password-1', 'new-password-1');
  assert.deepEqual(await calls(page), ['signIn', 'updateUser', 'signOut', 'refresh', 'revokeTrip', 'rejoin']);
  assert.deepEqual(await page.evaluate(() => calls.find(c => c[0] === 'signOut')), ['signOut', 'others']);
  assert.match(await note(page), /비밀번호를 변경했어요/); assert.equal(await page.isHidden('[data-one-id="pending"]'), true);
  assert.equal(await page.inputValue('[name=current]'), ''); pass(name + ' 비밀번호 변경 전체 단계 순서와 완료 안내, 입력값 비움');
  // 7. Trip 폐기 실패 → 부분 완료 + 다시 시도
  await page.evaluate(() => { calls.length = 0; cfg.revokeFails = 1; });
  await fill(page, 'new-password-1', 'new-password-2', 'new-password-2');
  assert.match(await note(page), /비밀번호는 변경됐지만.*Trip 관리자 세션 종료/); assert.doesNotMatch(await note(page), /변경했어요\./);
  assert.equal(await page.isVisible('[data-one-id="retry"]'), true);
  assert.deepEqual(await calls(page), ['signIn', 'updateUser', 'signOut', 'refresh', 'revokeTrip'], 'Trip 폐기 실패 시 다시 연결하지 않음');
  const stored = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  assert.deepEqual(JSON.parse(stored), [['icheong-one-id-pending:u-1', '["trip","rejoin"]']], '남은 단계만 기록');
  assert.ok(!stored.includes('password-') && !stored.includes('tok-'), '비밀번호·토큰 없음');
  pass(name + ' Trip 세션 폐기 실패는 "부분 완료"로 구분, 비밀번호·토큰은 기기에 남기지 않음');
  // 새로고침 뒤에도 남은 단계 안내
  await page.evaluate(() => { document.getElementById('host').replaceChildren(); });
  await mount(page); assert.equal(await page.isVisible('[data-one-id="retry"]'), true); assert.match(await note(page), /남은 단계 다시 시도/);
  await page.evaluate(() => { calls.length = 0; });
  await page.click('[data-one-id="retry"]'); await page.waitForFunction(() => !document.querySelector('.one-id[aria-busy]'));
  assert.deepEqual(await calls(page), ['refresh', 'revokeTrip', 'rejoin']); assert.match(await note(page), /비밀번호를 변경했어요/);
  assert.equal(await page.isHidden('[data-one-id="pending"]'), true);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).length), 0); pass(name + ' 다시 시도는 남은 단계만 실행하고 완료되면 표시 삭제');
  // 8. 보안 설정(Secure password change): 인증 코드
  await page.evaluate(() => { calls.length = 0; cfg.needNonce = true; });
  await fill(page, 'new-password-2', 'new-password-3', 'new-password-3');
  assert.equal(await page.isVisible('[name=nonce]'), true); assert.match(await note(page), /인증 코드를 보냈어요/);
  assert.deepEqual(await calls(page), ['signIn', 'updateUser', 'reauthenticate']);
  await page.evaluate(() => { calls.length = 0; });
  await page.fill('[name=nonce]', '123456'); await fill(page, 'new-password-2', 'new-password-3', 'new-password-3');
  assert.deepEqual(await page.evaluate(() => calls.slice(0, 1)), [['updateUser', 'nonce:123456']]);
  assert.match(await note(page), /비밀번호를 변경했어요/); assert.equal(await page.isHidden('[name=nonce]'), true);
  pass(name + ' 보안 설정이 켜진 경우 메일 인증 코드(nonce)로 변경, 보안 설정은 끄지 않음');
  // 9. 비밀번호 찾기·로그아웃
  await page.evaluate(() => { calls.length = 0; });
  await page.click('[data-one-id="forgot"]'); await page.waitForFunction(() => calls.length > 0);
  assert.deepEqual(await page.evaluate(() => calls[0]), ['reset', 'owner@example.invalid', 'https://icheong.com/admin/']);
  await page.click('[data-one-id="logout"]'); await page.waitForFunction(() => calls.some(c => c[0] === 'logout')); pass(name + ' 비밀번호 찾기 메일·로그아웃');
  await page.close();

  // 10. 비밀번호 찾기 링크로 들어온 경우
  { const p = await open(); await p.evaluate(() => { IcheongOneId.mountRecovery(document.getElementById('host'), opts()); });
    await p.fill('[data-one-id="recover"] [name=next]', 'reset-password-1'); await p.fill('[data-one-id="recover"] [name=again]', 'reset-password-1');
    await p.click('[data-one-id="recover"] button[type=submit]'); await p.waitForFunction(() => calls.some(c => c[0] === 'rejoin'));
    assert.deepEqual(await p.evaluate(() => calls.map(c => c[0])), ['updateUser', 'rpc', 'signOut', 'refresh', 'revokeTrip', 'rejoin']);
    await p.evaluate(() => { calls.length = 0; cfg.admin = false; document.getElementById('host').replaceChildren(); IcheongOneId.mountRecovery(document.getElementById('host'), opts()); });
    await p.fill('[data-one-id="recover"] [name=next]', 'reset-password-2'); await p.fill('[data-one-id="recover"] [name=again]', 'reset-password-2');
    await p.click('[data-one-id="recover"] button[type=submit]'); await p.waitForFunction(() => calls.some(c => c[0] === 'signOut'));
    await p.waitForTimeout(100);
    assert.deepEqual(await p.evaluate(() => calls.map(c => c[0])), ['updateUser', 'rpc', 'signOut'], '관리자가 아니면 Trip 단계 없음');
    pass(name + ' 비밀번호 찾기 후 새 비밀번호: 관리자는 전체 정리, 일반 회원은 Trip 호출 없음'); await p.close(); }

  await browser.close();
  console.log(`\n${passed} passed (${name})`);
})().catch(e => { console.error(e); process.exit(1); });
