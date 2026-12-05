(() => {
  'use strict';
  const url = 'https://ehiarpdhrlymotmqusbj.supabase.co';
  const key = 'sb_publishable_OAeJNkl39goE0fIWvOypwg_YY_GNBlo';
  const client = supabase.createClient(url, key, { auth: { storageKey: 'travel-account-v2', flowType: 'pkce' } });
  const phoneAuth = supabase.createClient(url, key, {
    auth: { storageKey: 'travel-phone-proof', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const resetAuth = supabase.createClient(url, key, {
    auth: { storageKey: 'travel-reset-proof', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const accountUrl = new URL('account.html', location.href).href;
  const modes = document.querySelector('#modes');
  const panel = document.querySelector('#panel');
  const status = document.querySelector('#message');
  const params = new URLSearchParams(location.search);
  const verificationHash = new URLSearchParams(location.hash.slice(1));
  const callbackError = params.get('error_code') || verificationHash.get('error_code');
  const emailField = '<label>이메일<input name="email" type="email" autocomplete="username" required></label>';
  const passwordField = '<label>비밀번호<input name="password" type="password" autocomplete="current-password" required></label>';
  const newPasswordField = '<label>비밀번호 (8자 이상)<input name="password" type="password" minlength="8" autocomplete="new-password" required></label>';
  const phoneField = '<label>휴대폰 번호<input name="phone" type="tel" autocomplete="tel" placeholder="010-1234-5678" required></label>';
  const codeField = '<label>문자로 받은 번호<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" required></label>';
  const adminEmail = 'logincj@daum.net';
  let user = null;
  let loggedIn = false;
  let mode = params.get('code') ? 'login' : (params.get('view') === 'signup' ? 'signup' : 'login');
  let proofPhone = '';
  let pendingPhone = '';
  let factorId = '';
  let busy = false;

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const say = (message, error = false) => {
    status.textContent = message;
    status.toggleAttribute('data-error', error);
  };
  const displayPhone = value => String(value ?? '').replace(/^\+?82/, '0');
  function phoneNumber(value) {
    const digits = value.trim().replace(/[\s()-]/g, '').replace(/^\+?82/, '0');
    if (!/^010\d{8}$/.test(digits)) throw new Error('010으로 시작하는 휴대폰 번호 11자리를 입력해 주세요.');
    return '+82' + digits.slice(1);
  }
  function checked(result, message) {
    if (result.error) throw new Error(message);
    return result.data;
  }
  const section = (title, body) => '<section><h2>' + title + '</h2>' + body + '</section>';
  const form = (action, fields, button, danger = false) => '<form data-action="' + action + '">' + fields +
    '<button type="submit"' + (danger ? ' class="danger"' : '') + '>' + button + '</button></form>';
  function render() {
    const tabs = loggedIn ? [['member', '내 계정']] :
      [['login', '로그인'], ['signup', '회원가입'], ['lookup', '아이디 찾기'], ['reset', '비밀번호 재설정']];
    modes.innerHTML = tabs.map(([id, label]) => '<button type="button" data-mode="' + id + '"' +
      (id === mode ? ' aria-current="page"' : '') + '>' + label + '</button>').join('');
    if (mode === 'signup') {
      panel.innerHTML = section('이메일로 회원가입', '<p>인증 메일을 확인하면 이 이메일로 로그인할 수 있어요.</p>' +
        form('signup', emailField + phoneField + newPasswordField, '인증 메일 보내기'));
    } else if (mode === 'lookup') {
      panel.innerHTML = section('휴대폰으로 이메일 아이디 찾기', '<p>가입 후 계정에서 인증한 휴대폰으로 확인해요.</p>' +
        (proofPhone ? form('phoneProof', codeField, '아이디 확인') + '<button data-action="clearProof">번호 다시 입력</button>' :
          form('sendPhoneProof', phoneField, '인증번호 보내기')));
    } else if (mode === 'reset') {
      panel.innerHTML = section('관리자 문자로 비밀번호 재설정',
        '<p>먼저 휴대폰으로 아이디를 확인하고 복구를 요청하세요. 관리자가 보낸 일회용 번호를 받으면 아래에 입력하세요.</p>' +
        form('resetCode', emailField + codeField, '임시번호 확인'));
    } else if (mode === 'newPassword') {
      panel.innerHTML = section('새 비밀번호 설정', form('newPassword', newPasswordField, '저장하고 다시 로그인'));
    } else if (mode === 'member' && user) {
      const confirmedPhone = user.phone_confirmed_at && user.phone;
      const signupPhone = String(user.user_metadata?.travel_signup_phone ?? '');
      const phoneBody = confirmedPhone
        ? '<p>인증한 휴대폰 ' + escape(displayPhone(confirmedPhone)) + '</p>'
        : pendingPhone ? form('verifyMemberPhone', codeField, '휴대폰 인증 완료') + '<button data-action="clearPhone">번호 다시 확인</button>'
          : '<p>가입한 휴대폰 ' + escape(displayPhone(signupPhone)) + '</p><button data-action="bindPhone">휴대폰 인증번호 보내기</button>';
      panel.innerHTML = section('로그인한 계정', '<p>' + escape(user.email) + '</p><a href="./#/home">여행앱 열기</a>' +
        '<small>일정과 일기는 이 기기의 브라우저에 저장돼요.</small><button data-action="signout">로그아웃</button>') +
        section('계정 복구용 휴대폰', phoneBody) +
        (user.email?.toLowerCase() === adminEmail ? section('관리자 복구 요청', '<button data-action="admin">관리자 2단계 인증</button><div id="admin-area"></div>') : '') +
        section('회원탈퇴', '<small>계정 삭제 후에는 다시 로그인할 수 없어요. 이 기기의 여행 기록은 마이 화면에서 지울 수 있어요.</small>' +
          form('delete', passwordField + '<label>확인 문구<input name="confirmation" placeholder="탈퇴" pattern="탈퇴" required></label>', '회원탈퇴', true));
    } else {
      panel.innerHTML = section('이메일로 로그인', form('login', emailField + passwordField, '로그인')) +
        section('인증 메일 다시 받기', form('resend', emailField, '인증 메일 다시 보내기'));
    }
  }

  async function loadMember() {
    const { data } = await client.auth.getSession();
    if (data.session) {
      const verification = await client.auth.getUser();
      if (!verification.error && verification.data.user.email_confirmed_at) {
        user = verification.data.user;
        loggedIn = true;
        mode = 'member';
      }
    }
    if (callbackError) say('인증 링크가 만료됐거나 이미 사용됐어요. 가입할 때 쓴 이메일로 다시 시도해 주세요.', true);
    else if (params.has('code')) say(loggedIn ? '이메일 인증을 완료했어요.' : '이메일 인증 후 가입한 이메일로 로그인해 주세요.');
    if (params.has('code') || callbackError) history.replaceState(null, '', location.pathname);
    render();
  }

  const handlers = {
    async signup(data) {
      const email = data.get('email').trim();
      const phone = phoneNumber(data.get('phone'));
      const callback = await client.auth.signUp({
        email, password: data.get('password'),
        options: { emailRedirectTo: accountUrl, data: { travel_signup_phone: phone } }
      });
      checked(callback, '인증 메일을 보낼 수 없어요. 이메일 주소를 확인하거나 잠시 후 다시 시도해 주세요.');
      if (callback.data.session) {
        await client.auth.signOut({ scope: 'local' });
        throw new Error('이메일 인증 설정을 확인할 때까지 가입을 완료할 수 없어요.');
      }
      mode = 'login';
      render();
      say('이메일 인증 링크를 확인해 주세요. 메일이 보이지 않으면 스팸함도 확인해 주세요.');
    },
    async resend(data) {
      checked(await client.auth.resend({ type: 'signup', email: data.get('email').trim(), options: { emailRedirectTo: accountUrl } }),
        '인증 메일을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.');
      say('인증을 기다리는 계정이라면 메일을 받게 돼요.');
    },
    async login(data) {
      const result = await client.auth.signInWithPassword({ email: data.get('email').trim(), password: data.get('password') });
      checked(result, result.error?.code === 'email_not_confirmed' ? '가입할 때 보낸 이메일의 인증 링크를 먼저 열어 주세요.' : '이메일 또는 비밀번호를 확인해 주세요.');
      await loadMember();
      if (!loggedIn) throw new Error('이메일 본인확인을 먼저 완료해 주세요.');
      say('로그인했어요.');
    },
    async signout() {
      checked(await client.auth.signOut({ scope: 'local' }), '로그아웃하지 못했어요. 다시 시도해 주세요.');
      user = null;
      loggedIn = false;
      pendingPhone = '';
      mode = 'login';
      render();
      say('로그아웃했어요.');
    },
    async bindPhone() {
      const phone = phoneNumber(displayPhone(user.user_metadata?.travel_signup_phone));
      checked(await client.auth.updateUser({ phone }), '인증 문자를 보낼 수 없어요.');
      pendingPhone = phone;
      render();
      say('인증 문자를 확인해 주세요.');
    },
    async verifyMemberPhone(data) {
      checked(await client.auth.verifyOtp({ phone: pendingPhone, token: data.get('code'), type: 'phone_change' }), '인증번호가 맞지 않거나 만료됐어요.');
      pendingPhone = '';
      await loadMember();
      say('휴대폰을 인증했어요.');
    },
    async clearPhone() { pendingPhone = ''; render(); },
    async sendPhoneProof(data) {
      const phone = phoneNumber(data.get('phone'));
      const response = await phoneAuth.auth.signInWithOtp({ phone, options: { shouldCreateUser: false } });
      if (response.error && ['sms_send_failed', 'phone_provider_disabled'].includes(response.error.code)) {
        throw new Error('휴대폰 인증 문자를 전송할 수 없어요.');
      }
      proofPhone = phone;
      render();
      say('인증된 번호라면 문자를 받게 돼요.');
    },
    async clearProof() {
      await phoneAuth.auth.signOut({ scope: 'local' });
      proofPhone = '';
      render();
    },
    async phoneProof(data) {
      try {
        const verified = checked(await phoneAuth.auth.verifyOtp({ phone: proofPhone, token: data.get('code'), type: 'sms' }), '인증번호가 맞지 않거나 만료됐어요.');
        const member = verified.user;
        if (!member?.email_confirmed_at || !member.phone_confirmed_at || phoneNumber(displayPhone(member.phone)) !== proofPhone) {
          throw new Error('인증된 계정 정보를 찾을 수 없어요.');
        }
        panel.innerHTML = section('찾은 이메일 아이디', '<p>' + escape(member.email) + '</p><button data-action="requestReset">관리자에게 복구 문자 요청</button><button data-action="clearProof">닫기</button>');
      } catch (error) {
        await phoneAuth.auth.signOut({ scope: 'local' });
        throw error;
      }
    },
    async requestReset() {
      checked(await phoneAuth.rpc('travel_submit_phone_request'), '복구 요청을 접수하지 못했어요.');
      await phoneAuth.auth.signOut({ scope: 'local' });
      proofPhone = '';
      mode = 'reset';
      render();
      say('복구 요청을 접수했어요. 관리자가 보내는 문자를 확인해 주세요.');
    },
    async resetCode(data) {
      checked(await resetAuth.auth.verifyOtp({ email: data.get('email').trim(), token: data.get('code'), type: 'recovery' }), '이메일과 임시번호를 확인해 주세요. 이미 썼거나 만료된 번호는 다시 요청해 주세요.');
      mode = 'newPassword';
      render();
      say('새 비밀번호를 설정해 주세요.');
    },
    async newPassword(data) {
      checked(await resetAuth.auth.updateUser({ password: data.get('password') }), '다른 새 비밀번호로 다시 입력해 주세요.');
      await resetAuth.auth.signOut({ scope: 'global' });
      mode = 'login';
      render();
      say('새 비밀번호를 저장했어요. 다시 로그인해 주세요.');
    },
    async admin() {
      const level = checked(await client.auth.mfa.getAuthenticatorAssuranceLevel(), '관리자 인증을 확인하지 못했어요.');
      if (level.currentLevel === 'aal2') {
        await handlers.adminQueue();
        return;
      }
      const factors = checked(await client.auth.mfa.listFactors(), '관리자 인증 설정을 읽지 못했어요.');
      document.querySelector('#admin-area').replaceChildren();
      if (factors.totp.length) {
        factorId = factors.totp[0].id;
      } else {
        const enrolled = checked(await client.auth.mfa.enroll({ factorType: 'totp' }), '관리자 인증을 설정하지 못했어요.');
        factorId = enrolled.id;
        const setup = '<p>인증 앱으로 QR을 스캔해 주세요.</p><img alt="관리자 인증 앱 등록용 QR"><p><small>수동 등록 키 ' + escape(enrolled.totp.secret) + '</small></p>';
        document.querySelector('#admin-area').innerHTML = setup;
        document.querySelector('#admin-area img').src = enrolled.totp.qr_code;
      }
      document.querySelector('#admin-area').insertAdjacentHTML('beforeend',
        form('adminVerify', '<label>인증 앱의 코드<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label>', '관리자 인증 확인'));
    },
    async adminVerify(data) {
      checked(await client.auth.mfa.challengeAndVerify({ factorId, code: data.get('code') }), '관리자 인증번호를 확인해 주세요.');
      await handlers.adminQueue();
    },
    async adminQueue() {
      const result = checked(await client.functions.invoke('travel-admin-recovery', { body: { action: 'list' } }), '관리자 인증 또는 복구 요청 연결을 확인해 주세요.');
      const area = document.querySelector('#admin-area');
      area.replaceChildren();
      if (!result.requests.length) area.textContent = '대기 중인 요청이 없어요.';
      for (const request of result.requests) {
        const issue = document.createElement('button');
        issue.textContent = new Date(request.requested_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) + ' 요청 · 임시번호 발급';
        issue.dataset.action = 'adminIssue';
        issue.dataset.id = request.user_id;
        area.append(issue);
      }
    },
    async adminIssue(data) {
      const result = checked(await client.functions.invoke('travel-admin-recovery', { body: { action: 'issue', id: data.id } }), '임시번호를 발급하지 못했어요.');
      const area = document.querySelector('#admin-area');
      const message = '[여행앱] 비밀번호 재설정 번호 ' + result.code + '입니다. 계정 화면에 가입 이메일과 이 번호를 입력해 주세요.';
      area.replaceChildren();
      const recipient = document.createElement('p');
      recipient.textContent = displayPhone(result.phone) + ' · ' + result.email;
      const sms = document.createElement('a');
      sms.href = 'sms:' + result.phone + (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? '&' : '?') + 'body=' + encodeURIComponent(message);
      sms.textContent = '문자 앱 열기';
      const copy = document.createElement('p');
      copy.textContent = message;
      const back = document.createElement('button');
      back.dataset.action = 'adminQueue';
      back.textContent = '복구 요청 목록';
      area.append(recipient, sms, copy, back);
    },
    async delete(data) {
      const result = await client.functions.invoke('travel-self-delete', { body: { password: data.get('password'), confirmation: data.get('confirmation') } });
      checked(result, '계정을 삭제하지 못했어요. 비밀번호를 확인하고 다시 시도해 주세요.');
      await client.auth.signOut({ scope: 'local' });
      user = null;
      loggedIn = false;
      mode = 'login';
      render();
      say('회원탈퇴를 완료했어요.');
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
    if (!button || busy || mode === 'newPassword') return;
    if (mode === 'lookup') { void phoneAuth.auth.signOut({ scope: 'local' }); proofPhone = ''; }
    mode = button.dataset.mode;
    say('');
    render();
  });
  panel.addEventListener('submit', event => {
    event.preventDefault();
    void run(event.target.dataset.action, new FormData(event.target));
  });
  panel.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (button) void run(button.dataset.action, button.dataset);
  });
  void loadMember().catch(() => { render(); say('계정 서비스에 접속할 수 없어요.', true); });
})();
