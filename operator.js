(() => {
  'use strict';
  const app = window.travelAuth;
  const panel = document.querySelector('#panel');
  const status = document.querySelector('#message');
  const phoneAlias = '@phone.travel-app.invalid';
  let selected = null;

  function say(message, error = false) {
    status.textContent = message;
    status.toggleAttribute('data-error', error);
  }

  async function rpc(action, options = {}) {
    const { data, error } = await app.rpc('travel_operator', { action, ...options });
    if (error) throw error;
    return data;
  }

  function accountId(raw) {
    const value = raw.trim().toLowerCase();
    if (value.includes('@')) return value;
    const phone = value.replace(/[\s()-]/g, '').replace(/^\+?82/, '0');
    if (!/^010\d{8}$/.test(phone)) throw new Error('가입한 이메일이나 휴대폰 번호를 입력해 주세요.');
    return '82' + phone.slice(1) + phoneAlias;
  }

  // v0.6.78: 복구 요청 알림을 누르면 operator.html?request=<요청 번호>로 열린다. 로그인과 운영자 권한을 확인한 뒤 그 요청을 보여 준다.
  const params = new URLSearchParams(location.search);
  const focusRequest = /^[0-9a-f-]{36}$/i.test(params.get('request') || '') ? params.get('request') : '';
  const fromAlert = !!focusRequest || params.get('requests') === '1';

  async function start() {
    const { data } = await app.auth.getUser();
    if (!data.user || data.user.is_anonymous) {
      say('');
      const back = 'account.html?return=operator' + (focusRequest ? '&request=' + focusRequest : '');
      panel.innerHTML = fromAlert
        ? '<section><h2>🔐 운영자 로그인이 필요해요</h2><p>비밀번호 복구 요청을 보려면 운영자 계정으로 로그인해 주세요. 로그인하면 이 요청으로 바로 돌아와요.</p><a class="account-return" href="' + back + '">운영자 로그인</a></section>'
        : '<section><p>로그인 후 다시 열어 주세요.</p><a href="' + back + '">로그인</a></section>';
      return;
    }
    const access = await rpc('status');
    say('');
    if (access.stats) {
      const stats = await rpc('stats');
      panel.innerHTML = '<section><h2>운영 통계</h2><p id="totals"></p></section>';
      panel.querySelector('#totals').textContent = '회원 ' + stats.members + '명 · 공유 여행 ' + stats.shared_trips + '개';
    }
    if (access.operator) {
      await window.mountWelcomeManager(panel,app);
      panel.insertAdjacentHTML('beforeend', '<section><h2>회원 권한</h2>' +
        '<form data-action="lookup"><label>로그인 이메일 또는 휴대폰 번호<input name="identity" autocomplete="off" required></label><button type="submit">회원 찾기</button></form>' +
        '<form data-action="save" hidden><p id="member-identity"></p>' +
        '<label><span><input type="checkbox" name="create" style="width:auto;min-height:0"> 공유 여행 만들기</span></label>' +
        '<label><span><input type="checkbox" name="stats" style="width:auto;min-height:0"> 운영 통계 보기</span></label>' +
        '<button type="submit">권한 저장</button></form></section>');
      window.mountPasswordAdmin?.(panel, app);
      window.mountRecoveryInbox?.(panel, app, { focus: focusRequest });
    } else if (access.setup) {
      panel.innerHTML = '<section><h2>운영자 등록</h2><p>운영자 권한을 받을 계정으로 로그인했는지 확인해 주세요. 등록 코드는 15분 동안 한 번만 사용할 수 있어요.</p>' +
        '<form data-action="pair"><button type="submit">등록 코드 만들기</button></form>' +
        '<label id="pairing-result" hidden>운영자 등록 코드<input readonly aria-label="운영자 등록 코드"></label></section>';
    } else if (!access.stats) {
      say(fromAlert ? '이 계정은 운영자가 아니에요. 복구 요청은 운영자 계정으로 로그인해야 볼 수 있어요.' : '운영 화면을 볼 권한이 없어요.');
    }
  }

  panel.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target;
    const buttons = [...panel.querySelectorAll('button')];
    if (buttons.some(button => button.disabled)) return;
    buttons.forEach(button => { button.disabled = true; });
    say('');
    try {
      if (form.dataset.action === 'pair') {
        const result = await rpc('pair');
        const output = panel.querySelector('#pairing-result');
        output.querySelector('input').value = result.code;
        output.hidden = false;
        output.querySelector('input').select();
      } else if (form.dataset.action === 'lookup') {
        selected = null;
        const permissions = panel.querySelector('[data-action="save"]');
        permissions.hidden = true;
        const found = await rpc('lookup', { target: accountId(form.elements.identity.value) });
        if (!found) {
          say('해당 로그인 정보로 가입한 회원을 찾지 못했어요.', true);
          return;
        }
        selected = found.id;
        const identity = found.identity;
        permissions.querySelector('#member-identity').textContent = identity.endsWith(phoneAlias)
          ? identity.replace(/^82(10[0-9]{8})@.*$/, '0$1') : identity;
        permissions.elements.create.checked = found.create;
        permissions.elements.stats.checked = found.stats;
        permissions.hidden = false;
      } else if (form.dataset.action === 'save' && selected) {
        await rpc('save', { target: selected, allow_create: form.elements.create.checked, allow_stats: form.elements.stats.checked });
        say('회원 권한을 저장했어요.');
      }
    } catch (error) {
      say(error instanceof Error && error.message.startsWith('가입한 이메일') ? error.message :
        '처리할 수 없어요. 로그인 상태와 권한을 확인해 주세요.', true);
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  });
  void start().catch(() => say('운영 화면을 불러올 수 없어요. 잠시 뒤 다시 열어 주세요.', true));
})();
