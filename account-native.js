(() => {
  'use strict';
  const client = window.travelAuth;
  let returnToSharing = false;
  try { returnToSharing = sessionStorage.getItem('travel-share-return') === 'yes'; } catch {}
  const modes = document.querySelector('#modes');
  const panel = document.querySelector('#panel');
  const status = document.querySelector('#message');
  const params = new URLSearchParams(location.search);
  const appEntry = params.get('return') === 'groups' ? '<a class="account-return" href="groups.html">내 모임으로 돌아가기</a>' :
    (returnToSharing ? '<a href="shared.html">여행 공유로 돌아가기</a>' : '<a href="./#/home">여행앱 열기</a>');
  const emailField = '<label>이메일<input name="email" type="email" autocomplete="username" required></label>';
  function passwordField(isSignup) {
    const label = isSignup ? '비밀번호 (8자 이상)' : '비밀번호';
    const attributes = isSignup ? 'minlength="8" autocomplete="new-password"' : 'autocomplete="current-password"';
    return '<div class="password-field"><label for="account-password">' + label + '</label>' +
      '<div class="password-control"><input id="account-password" name="password" type="password" ' + attributes + ' required>' +
      '<button type="button" data-password-toggle aria-controls="account-password">비밀번호 보기</button></div></div>';
  }
  const phoneField = '<label>휴대폰 번호<input name="phone" type="tel" autocomplete="tel" placeholder="010-1234-5678" required></label>';
  let user = null;
  let loggedIn = false;
  let mode = params.get('code') ? 'login' : (params.get('view') === 'signup' ? 'signup' : 'login');
  let busy = false;
  let profile = null;
  let smsConsent = null;
  let consentAnswered = false;
  // v0.6.58: 회원 검색·문자 초대 동의는 가입이나 계정 설정에서 미리 받는다(초대할 때마다 묻지 않음).
  const consentFields = (search, sms) => '<fieldset class="account-consent"><legend>회원 검색·문자 초대 동의</legend>' +
    '<label class="account-check"><input type="checkbox" name="searchable"' + (search ? ' checked' : '') + '>회원 검색 허용 (선택) · 다른 회원이 내 실명·닉네임·휴대폰 번호로 나를 찾아 여행·모임에 초대할 수 있어요</label>' +
    (sms === null ? '' : '<label class="account-check"><input type="checkbox" name="sms_invitable"' + (sms ? ' checked' : '') + '>문자 초대 번호 사용 동의 (선택) · 나를 찾아 초대하는 여행장·모임장의 문자 앱 받는 사람에 내 휴대폰 번호가 자동으로 들어가요</label>') +
    '<p class="account-hint">앱 화면에는 가린 번호(010-****-1234)만 보이고, 번호는 초대 문자에만 쓰여요. 두 항목에 모두 동의해야 초대 문자를 바로 받을 수 있어요. 언제든 이 화면이나 마이 › 프로필 편집에서 바꿀 수 있어요.</p></fieldset>';
  // Explicit answers; neither option is preselected for new accounts.
  const inviteChoice = () => '<fieldset class="account-consent"><legend>회원 검색 허용 · 반드시 선택</legend><p class="account-hint">다른 회원이 내 이름·닉네임·전화번호로 검색하여 앱 초대를 보낼 수 있어요.</p><label class="account-check"><input type="radio" name="search_choice" value="yes" required>허용합니다</label><label class="account-check"><input type="radio" name="search_choice" value="no" required>허용하지 않습니다</label></fieldset>' +
    '<fieldset class="account-consent"><legend>문자 초대 설정 · 반드시 선택</legend><p class="account-hint">회원 검색을 허용한 경우, 나를 초대하는 여행장·모임장의 문자 앱 받는 사람에 가입 시 등록한 휴대폰 번호가 자동으로 들어가요. 초대자가 문자 앱에서 번호를 볼 수 있어요. 초대 목적으로만 사용하며 언제든 철회할 수 있어요.</p><label class="account-check"><input type="radio" name="sms_choice" value="yes" required>동의합니다</label><label class="account-check"><input type="radio" name="sms_choice" value="no" required>동의하지 않습니다</label><p class="account-hint">동의하지 않아도 가입과 앱 이용이 가능해요. 회원 검색을 허용하면 앱 내부 초대를 받을 수 있어요.</p></fieldset>';
  // v0.6.71: 이용약관·개인정보 처리방침 필수 동의(만 14세 이상 포함). 동의한 판(version)과 시각은 계정 정보에 남긴다.
  const TERMS_VERSION = '2026-12';
  const termsFields = () => '<fieldset class="account-terms"><legend>약관 동의</legend>' +
    '<label class="account-check terms-all"><input type="checkbox" data-terms-all><span>아래 내용에 모두 동의합니다</span></label>' +
    '<label class="account-check"><input type="checkbox" name="age14" value="yes" data-terms-item required><span>(필수) 만 14세 이상입니다</span></label>' +
    '<label class="account-check"><input type="checkbox" name="terms" value="yes" data-terms-item required><span>(필수) <a href="terms.html" target="_blank" rel="noopener">이용약관</a>에 동의합니다</span></label>' +
    '<label class="account-check"><input type="checkbox" name="privacy" value="yes" data-terms-item required><span>(필수) <a href="privacy.html" target="_blank" rel="noopener">개인정보 수집·이용</a>에 동의합니다</span></label>' +
    '<p class="terms-summary">수집 항목: 성명, 휴대폰 번호, 이메일, 비밀번호 · 목적: 회원 확인, 함께 여행·모임 참여와 초대 · 보유: 탈퇴 시까지 · 동의하지 않으면 가입할 수 없어요.</p></fieldset>';
  function readTerms(data) {
    if (!['age14', 'terms', 'privacy'].every(key => data.get(key) === 'yes')) throw new Error('만 14세 이상 확인과 이용약관·개인정보 수집·이용에 모두 동의해야 가입할 수 있어요.');
    return { travel_terms_version: TERMS_VERSION, travel_terms_agreed_at: new Date().toISOString() };
  }
  function readInviteChoice(data) {
    const search=data.get('search_choice'), sms=data.get('sms_choice');
    if(!['yes','no'].includes(search)||!['yes','no'].includes(sms))throw new Error('회원 검색과 문자 초대 동의 여부를 모두 선택해 주세요.');
    if(search==='no'&&sms==='yes')throw new Error('문자 초대를 허용하려면 회원 검색도 허용해야 해요. 또는 문자 초대에 동의하지 않음을 선택해 주세요.');
    return {action:'set',allow:sms==='yes',searchable:search==='yes'};
  }
  const returnURL=()=>returnToSharing?'shared.html':params.get('return')==='groups'?'groups.html':'./#/home';
  let operatorAccess = false;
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
  function readIdentity(data) {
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
    if (loggedIn && smsConsent !== null && !consentAnswered) {
      panel.innerHTML = section('초대 설정 · 최초 1회', form('invite-choice', inviteChoice(), '선택 저장하고 계속하기')) + '<button data-action="signout">로그아웃</button>';
      return;
    }
    if (loggedIn) {
      panel.innerHTML = section('로그인한 계정', '<p>' + escape(displayIdentity(user)) + '</p>' + appEntry +
        (operatorAccess ? '<a href="operator.html">앱 운영 · 회원 권한</a>' : '') +
        (profile ? form('profile', (profile.name ? '<p>성명 <strong>' + escape(profile.name) + '</strong></p>' :
          '<label>성명<input name="name" autocomplete="name" minlength="2" maxlength="40" required></label>') +
          '<label>닉네임<input name="nickname" minlength="2" maxlength="30" value="' + escape(profile.nickname) + '"></label>' +
          consentFields(profile.searchable, smsConsent), '프로필 저장') : '') +
        '<small>일정과 일기는 이 기기의 브라우저에 저장돼요.</small><button data-action="signout">로그아웃</button>' +
        '<details><summary>회원탈퇴</summary>' + form('withdraw',
          '<p class="account-hint">계정과 내가 만든 모임·공유 여행이 삭제돼요. 내가 만든 모임의 채팅과 연결 여행도 삭제되며 복구할 수 없어요.</p>' +
          '<p class="account-hint">다른 사람이 만든 모임에 보낸 메시지는 그 모임의 기록으로 남아요.</p>' +
          '<label class="account-withdraw-local"><input type="checkbox" name="local" value="yes" checked><span>이 기기에 저장된 내 개인 여행·세줄일기·사진도 삭제 (필요하면 먼저 마이 › 데이터 내보내기로 백업하세요)</span></label>' +
          passwordField(false) + '<label>확인 문구로 ‘탈퇴’ 입력<input name="confirmation" autocomplete="off" required></label>',
          '회원탈퇴 확정') + '</details>');
    } else {
      const selector = '<div class="account-method" role="group" aria-label="로그인 방식">' +
        ['email','phone'].map(value => '<button type="button" data-method="' + value + '" aria-pressed="' + (value === method) + '">' +
          (value === 'email' ? '이메일' : '휴대폰 번호') + '</button>').join('') + '</div>';
      const identity = method === 'email' ? emailField : phoneField;
      panel.innerHTML = mode === 'signup'
        ? section('회원가입', form('signup',
          '<label>성명<input name="name" autocomplete="name" minlength="2" maxlength="40" required></label>' +
          phoneField + emailField.replace('autocomplete="username"', 'autocomplete="email"') + passwordField(true) +
          inviteChoice() + termsFields() +
          '<p class="account-hint">가입 후 이메일 또는 휴대폰 번호와 같은 비밀번호로 로그인할 수 있어요.</p>', '가입하기'))
        : section('로그인', '<p class="account-hint">이메일 또는 휴대폰 번호를 선택하고 비밀번호를 입력하세요.</p>' +
          selector + form('login', identity + passwordField(false), '로그인'));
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
        const result = await client.rpc('travel_member_directory', { input: { action: 'profile' } });
        profile = result.error ? null : result.data;
        const consent = profile ? await client.rpc('travel_invite_contact_consent', { input: { action: 'get' } }) : null;
        smsConsent = consent && !consent.error && typeof consent.data?.sms_invitable === 'boolean' ? consent.data.sms_invitable : null;
        consentAnswered = consent?.data?.answered === true;
        const access=await client.rpc('travel_operator',{action:'status'});
        operatorAccess=!access.error && access.data?.operator===true;
      }
    }
    render();
  }

  async function saveInviteChoice(choice) {
    const result=await client.rpc('travel_invite_contact_consent',{input:choice});
    if(result.error||result.data?.answered!==true) {
      render();
      throw new Error('계정은 유지되지만 초대 설정을 저장하지 못했어요. 다시 선택해 주세요.');
    }
    consentAnswered=true; smsConsent=result.data.sms_invitable;
  }
  const handlers = {
    async 'invite-choice'(data) {
      await saveInviteChoice(readInviteChoice(data));
      window.travelHistory.navigate(returnURL(),true);
    },
    async signup(data) {
      const agreed=readTerms(data);
      const choice=readInviteChoice(data);
      const phone = phoneNumber(data.get('phone'));
      const identity = readIdentity(data);
      const name = data.get('name').trim();
      if (name.length < 2) throw new Error('성명을 두 글자 이상 입력해 주세요.');
      const password = data.get('password');
      if (password.length < 8) throw new Error('비밀번호를 8자 이상 입력해 주세요.');
      const result = await client.auth.signUp({ ...identity, password, options: { data: { travel_signup_phone: phone, travel_real_name: name, travel_searchable: choice.searchable, ...agreed } } });
      checked(result, '가입할 수 없어요. 이미 가입했다면 로그인해 주세요.');
      if (!result.data.session) throw new Error('가입을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.');
      await loadMember();
      if (!loggedIn) throw new Error('가입 후 로그인하지 못했어요. 로그인 화면에서 다시 시도해 주세요.');
      await saveInviteChoice(choice);
      window.travelHistory.navigate(returnURL(),true);
    },
    async login(data) {
      const password = data.get('password');
      let error;
      if (method === 'phone') {
        const phone = phoneNumber(data.get('phone'));
        const attempt = await client.functions.invoke('travel-phone-login', { body: { phone, password } });
        if (attempt.error) {
          const code = attempt.error.context?.status;
          if (code === 400) error = { code:'invalid_credentials' };
          else if (code === 429) error = { status:429 };
          else throw new Error('휴대폰 로그인 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
        } else {
          ({ error } = await client.auth.setSession(attempt.data));
        }
      } else {
        ({ error } = await client.auth.signInWithPassword({ ...readIdentity(data), password }));
      }
      if (error) {
        if (error.code === 'invalid_credentials') {
          throw new Error('로그인할 수 없어요. 입력한 이메일 또는 휴대폰 번호와 비밀번호를 확인해 주세요. 처음이라면 회원가입을 눌러 주세요.');
        }
        if (error.status === 429) throw new Error('로그인 시도가 많아요. 잠시 뒤 다시 시도해 주세요.');
        if (error.code === 'email_not_confirmed') throw new Error('아직 이메일 확인이 필요한 기존 계정이에요. 가입할 때 받은 메일을 확인해 주세요.');
        throw new Error('로그인 서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.');
      }
      await loadMember();
      if (!loggedIn) throw new Error('로그인 상태를 확인하지 못했어요. 다시 시도해 주세요.');
      if(smsConsent!==null&&!consentAnswered)return;
      window.travelHistory.navigate(returnURL(),true);
    },
    async profile(data) {
      const { data: next, error } = await client.rpc('travel_member_directory', { input: {
        action: 'update', name: data.get('name'), nickname: data.get('nickname').trim(), searchable: data.has('searchable'),
      } });
      if (error?.code === '23505') throw new Error('이미 사용 중인 닉네임이에요.');
      if (error) throw new Error('프로필을 저장하지 못했어요. 성명과 닉네임을 확인해 주세요.');
      profile = next;
      let consentSaved = true;
      if (smsConsent !== null && (data.has('sms_invitable') !== smsConsent || !consentAnswered)) {
        const consent = await client.rpc('travel_invite_contact_consent', { input: { action: 'set', allow: data.has('sms_invitable'), searchable: data.has('searchable') } });
        if (!consent.error && consent.data?.answered) consentAnswered = true;
        if (!consent.error && typeof consent.data?.sms_invitable === 'boolean') smsConsent = consent.data.sms_invitable; else consentSaved = false;
      }
      render();
      say(consentSaved ? '프로필을 저장했어요.' : '프로필은 저장했지만 문자 초대 동의는 바꾸지 못했어요. 다시 시도해 주세요.');
    },
    async withdraw(data) {
      const confirmation = data.get('confirmation').trim();
      if (confirmation !== '탈퇴') throw new Error('확인 문구에 ‘탈퇴’를 입력해 주세요.');
      const result = await client.functions.invoke('travel-self-delete', { body: { password: data.get('password'), confirmation } });
      if (result.error || result.data?.deleted !== true) {
        const detail = await result.error?.context?.json?.().catch(() => null);
        throw new Error(detail?.error || '회원탈퇴를 완료하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      }
      const removed = data.get('local') === 'yes' ? await clearDevice(user?.id) : false;
      await client.auth.signOut({ scope: 'local' }).catch(() => {});
      user = null;
      profile = null; smsConsent = null; consentAnswered=false;
      loggedIn = false;
      mode = 'login';
      render();
      say(removed ? '회원탈퇴가 완료됐어요. 이 기기에 저장된 개인 기록도 삭제했어요.' : '회원탈퇴가 완료됐어요.');
    },
    async signout() {
      if ('serviceWorker' in navigator && 'PushManager' in window) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          const subscription = await reg?.pushManager.getSubscription();
          if (subscription) {
            await client.rpc('travel_group_notifications', {input:{action:'unregister',endpoint:subscription.endpoint}});
            await subscription.unsubscribe();
          }
        } catch {}
      }
      checked(await client.auth.signOut({ scope: 'local' }), '로그아웃하지 못했어요. 다시 시도해 주세요.');
      user = null;
      profile = null; smsConsent = null;
      loggedIn = false;
      mode = 'login';
      render();
      operatorAccess=false;
      window.travelHistory.navigate('./#/welcome',true);
    }
  };

  // 탈퇴한 계정의 이 기기 기록: 계정 번호가 붙은 브라우저 저장 항목과 세줄일기 데이터베이스.
  async function clearDevice(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id || '')) return false;
    try {
      for (const key of Object.keys(localStorage)) if (key.includes(id)) localStorage.removeItem(key);
      for (const key of Object.keys(sessionStorage)) if (key.includes(id)) sessionStorage.removeItem(key);
    } catch {}
    try {
      await new Promise(resolve => { const request = indexedDB.deleteDatabase('travel-diary:' + id); request.onsuccess = request.onerror = request.onblocked = () => resolve(); });
    } catch {}
    return true;
  }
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
  panel.addEventListener('change', event => {
    const box = event.target;
    const fieldset = box.closest?.('.account-terms');
    if (!fieldset) return;
    const items = [...fieldset.querySelectorAll('[data-terms-item]')];
    if (box.matches('[data-terms-all]')) items.forEach(item => { item.checked = box.checked; });
    else fieldset.querySelector('[data-terms-all]').checked = items.every(item => item.checked);
  });
  panel.addEventListener('submit', event => {
    event.preventDefault();
    void run(event.target.dataset.action, new FormData(event.target));
  });
  panel.addEventListener('click', event => {
    const toggle = event.target.closest('[data-password-toggle]');
    if (toggle) {
      const password = toggle.form.elements.namedItem('password');
      const show = password.type === 'password';
      password.type = show ? 'text' : 'password';
      toggle.textContent = show ? '비밀번호 숨기기' : '비밀번호 보기';
      return;
    }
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
