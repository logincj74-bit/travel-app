// 이청 Trip 자동 로그인(SSO) 화면. 이청닷컴에서 로그인한 원장이 비밀번호 없이 Trip 운영자로 들어온다.
// 1) 중앙 SSO(icheong-sso.js)로 중앙 세션 → 2) 기존 교환(travel-central-admin)으로 Trip 운영자 세션.
// 이미 다른 Trip 계정(일반 여행 회원 등)으로 로그인되어 있으면 덮어쓰지 않고 먼저 묻는다. 계정·여행 기록은 그대로.
(() => {
  'use strict';
  const DEST = './';
  const status = document.querySelector('[data-sso-status]'), actions = document.querySelector('[data-sso-actions]');
  const say = text => { status.textContent = text; };
  function offer(buttons) {
    actions.replaceChildren(...buttons.map(([label, fn]) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.addEventListener('click', () => { actions.hidden = true; Promise.resolve(fn()).catch(fail); });
      return b;
    }));
    actions.hidden = false;
  }
  const go = () => location.replace(DEST);
  function fail(e) {
    say(e?.code ? window.IcheongSso.message(e.code) : (e?.message || window.IcheongSso.message('')));
    offer([['다시 시도', () => window.IcheongSso.begin('trip')], ['이청 Trip으로 이동', go]]);
  }

  async function run() {
    const sso = window.IcheongSso, link = window.icheongCentralAdmin, app = window.travelAuth;
    const central = link.client();
    const back = sso.readReturn('trip');
    if (back?.error) {
      if (back.error === 'login_required') { say(sso.message('login_required')); offer([['이청 Trip으로 이동', go]]); return; }
      throw new sso.SsoError(back.error);
    }
    if (back?.code) {
      say('관리자 계정으로 연결하고 있어요…');
      const out = await sso.redeem('trip', back.code, back.verifier);   // 실패하면 기존 Trip 로그인은 그대로
      await sso.finish(central, out);
      await link.exchange(app);
      const { data: { user } } = await app.auth.getUser();
      localStorage.setItem(link.SSO_FLAG, user?.id || '1');
      say('연결되었어요. 이청 Trip으로 이동해요.');
      go();
      return;
    }
    // 처음 들어옴: 지금 이 기기의 Trip 로그인 상태 확인
    const { data: { session } } = await app.auth.getSession();
    if (session) {
      const flagged = localStorage.getItem(link.SSO_FLAG) === session.user.id;
      if (flagged) {
        const who = await sso.centralAdmin(central);
        const user = await app.auth.getUser();
        if (who?.one_id_admin && !user.error) { go(); return; }   // 이미 연결된 관리자 세션
        // 이 기기 로그아웃·폐기로 끝난 연결: 이 기기의 남은 세션만 정리하고 다시 연결
        localStorage.removeItem(link.SSO_FLAG);
        await app.auth.signOut({ scope: 'local' }).catch(() => {});
        await central.auth.signOut({ scope: 'local' }).catch(() => {});
        return sso.begin('trip');
      }
      say('이 기기의 이청 Trip에 다른 계정(' + (session.user.email || '여행 회원') + ')으로 로그인되어 있어요. ' +
        '관리자 계정으로 전환할까요? 기존 계정의 여행 기록은 그대로 남아요.');
      offer([['관리자로 전환', () => sso.begin('trip')], ['지금 계정으로 계속', go]]);
      return;
    }
    return sso.begin('trip');
  }
  document.addEventListener('DOMContentLoaded', () => run().catch(fail));
})();
