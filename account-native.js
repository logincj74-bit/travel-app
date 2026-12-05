(() => {
  'use strict';
  const client = window.travelAuth;
  let returnToSharing = false;
  try { returnToSharing = sessionStorage.getItem('travel-share-return') === 'yes'; } catch {}
  const appEntry = returnToSharing ? '<a href="shared.html">여행 공유로 돌아가기</a>' : '<a href="./#/home">여행앱 열기</a>';
  const modes = document.querySelector('#modes');
  const panel = document.querySelector('#panel');
  const status = document.querySelector('#message');
  const params = new URLSearchParams(location.search);
  const emailField = '<label>이메일<input name="email" type="email" autocomplete="username" required></label>';
  const passwordField = '<label>비밀번호<input name="password" type="password" autocomplete="current-password" required></label>';
  const newPasswordField = '<label>비밀번호 (8자 이상)<input name="password" type="password" minlength="8" autocomplete="new-password" required></label>';
  const phoneField = '<label>휴대폰 번호<input name="phone" type="tel" autocomplete="tel" placeholder="010-1234-5678" required></label>';
  let user = null;
  let loggedIn = false;
  let mode = params.get('code') ? 'login' : (params.get('view') === 'signup' ? 'signup' : 'login');
  let busy = false;
  let method = 'email';
  const phoneAliasDomain = 'phone.travel-app.invalid';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const say = (message, error = false) => {
    status.textContent = message;
    status.toggleAttribute('data-error', error);
  };
  function phoneNumber(value) {
    const digits = value.trim().replace(/[\s()-]/g, '').replace(/^\+?82/, '0');
    if (!/^010\d{8}$/.test(digits)) throw new Error('010으로 시작하는 휴대폰 번호 11자리를 입력해 주세요.');
    return '+82' + digits.slice(1);
  }
  function phoneIdentity(phone) {
    return phone.slice(1) + '@' + phoneAliasDomain;
  }
  function readIdentity(data, phone) {
    if (method === 'phone') return { email: phoneIdentity(phone || phoneNumber(data.get('phone'))) };
    const email = data.get('email').trim().toLowerCase();
    if (email.endsWith('@' + phoneAliasDomain)) throw new Error('휴대폰 번호로 로그인해 주세요.');
    return { email };
  }
  function displayIdentity(account) {
    if (account.email?.endsWith('@' + phoneAliasDomain)) {
      return account.email.replace(/^82(10[0-9]{8})@.*$/, '0$1');
    }
    return account.email || account.phone;
  }
  function checked(result, message) {
    if (result.error) throw new Error(message);
    return result.data;
  }
  const section = (title, body) => '<section><h2>' + title + '</h2>' + body + '</section>';
  const form = (action, fields, button) => '<form data-action="' + action + '">' + fields +
    '<button type="submit">' + button + '</button></form>';
  function render() {
    modes.hidden = loggedIn;
    const tabs = [['login', '로그인'], ['signup', '회원가입']];
    modes.innerHTML = loggedIn ? '' : tabs.map(([id, label]) => '<button type="button" data-mode="' + id + '"' +
      (id === mode ? ' aria-current="page"' : '') + '>' + label + '</button>').join('');
    if (loggedIn) {
      panel.innerHTML = section('로그인한 계정', '<p>' + escape(displayIdentity(user)) + '</p>' + appEntry +
        '<small>일정과 일기는 이 기기의 브라우저에 저장돼요.</small><button data-action="signout">로그아웃</button>');
    } else {
      const selector = '<div class="account-method" role="group" aria-label="가입 및 로그인 방식">' +
        ['email','phone'].map(value => '<button type="button" data-method="' + value + '" aria-pressed="' + (value === method) + '">' +
          (value === 'email' ? '이메일' : '휴대폰 번호') + '</button>').join('') + '</div>';
      const identity = method === 'email' ? emailField : phoneField;
      panel.innerHTML = mode === 'signup'
        ? section('회원가입', selector + form('signup', (method === 'email' ? emailField + phoneField : phoneField) + newPasswordField, '가입하기'))
        : section('로그인', selector + form('login', identity + passwordField, '로그인'));
    }
  }

  async function loadMember() {
    const { data } = await client.auth.getSession();
    if (data.session) {
      const verification = await client.auth.getUser();
      if (!verification.error && verification.data.user && !verification.data.user.is_anonymous) {
        user = verification.data.user;
        loggedIn = true;
        mode = 'member';
      }
    }
    render();
  }

  const handlers = {
    async signup(data) {
      const phone = phoneNumber(data.get('phone'));
      const identity = readIdentity(data, phone);
      const password = data.get('password');
      if (password.length < 8) throw new Error('비밀번호를 8자 이상 입력해 주세요.');
      const result = await client.auth.signUp({ ...identity, password, options: { data: { travel_signup_phone: phone } } });
      checked(result, '가입할 수 없어요. 이미 가입했다면 로그인해 주세요.');
      if (!result.data.session) throw new Error('가입을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.');
      await loadMember();
      if (!loggedIn) throw new Error('가입 후 로그인하지 못했어요. 로그인 화면에서 다시 시도해 주세요.');
      say('가입했어요.');
    },
    async login(data) {
      const identity = readIdentity(data);
      checked(await client.auth.signInWithPassword({ ...identity, password: data.get('password') }), '아이디 또는 비밀번호를 확인해 주세요.');
      await loadMember();
      if (!loggedIn) throw new Error('로그인 상태를 확인하지 못했어요. 다시 시도해 주세요.');
      say('로그인했어요.');
    },
    async signout() {
      checked(await client.auth.signOut({ scope: 'local' }), '로그아웃하지 못했어요. 다시 시도해 주세요.');
      user = null;
      loggedIn = false;
      mode = 'login';
      render();
      say('로그아웃했어요.');
    }
  };

  async function run(action, data) {
    if (busy || !handlers[action]) return;
    busy = true;
    say('');
    const buttons = [...document.querySelectorAll('button')];
    buttons.forEach(button => { button.disabled = true; });
    try { await handlers[action](data); }
    catch (error) { say(error.message || '처리하지 못했어요. 다시 시도해 주세요.', true); }
    finally {
      buttons.forEach(button => { button.disabled = false; });
      busy = false;
    }
  }
  modes.addEventListener('click', event => {
    const button = event.target.closest('[data-mode]');
    if (!button || busy || loggedIn) return;
    mode = button.dataset.mode;
    say('');
    render();
  });
  panel.addEventListener('submit', event => {
    event.preventDefault();
    void run(event.target.dataset.action, new FormData(event.target));
  });
  panel.addEventListener('click', event => {
    const pick = event.target.closest('button[data-method]');
    if (pick && !busy) {
      method = pick.dataset.method;
      say('');
      render();
      return;
    }
    const button = event.target.closest('button[data-action]');
    if (button) void run(button.dataset.action, button.dataset);
  });
  void loadMember().catch(() => { render(); say('계정 서비스에 접속할 수 없어요.', true); });
})();
