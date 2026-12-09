// v0.6.74: 새 주소(trip.icheong.com) 이사 안내. 서버 호출은 없다.
// - 옛 주소(github.io)에서: 곧 주소가 바뀐다는 것과, 서버 자동 백업이 켜져 있는지 확인하라는 안내를 한 번 보여 준다.
// - 새 주소에서: 브라우저가 새 사이트로 보므로 다시 로그인하면 백업한 기록이 돌아온다는 것, 홈 화면 앱·알림을 다시 설정하라는 안내를 한 번 보여 준다.
// 주소 전환 자체(GitHub Pages 사용자 도메인 설정)는 운영 담당이 한다. 이 파일은 주소를 바꾸지 않는다.
(() => {
  'use strict';
  const NEW_HOST = 'trip.icheong.com';
  const NEW_URL = 'https://' + NEW_HOST + '/';
  const OLD_KEY = 'travel-domain-move-old-v1';
  const NEW_KEY = 'travel-domain-move-new-v1';
  const host = location.hostname;
  const onNew = host === NEW_HOST;
  const onOld = /\.github\.io$/.test(host);
  const MESSAGES = {
    old: {
      key: OLD_KEY,
      title: '이청 Trip 주소가 바뀌어요',
      body: [
        '곧 새 주소 <b>' + NEW_HOST + '</b>로 옮겨요. 지금 주소로 들어와도 새 주소로 자동 연결돼요.',
        '새 주소에서는 한 번 다시 로그인해야 해요. 로그인하면 서버에 백업된 개인 여행·세줄일기가 돌아와요.',
        '옮기기 전에 <b>마이 › 서버 자동 백업</b>이 "자동 백업 켜짐"인지 확인해 주세요.'
      ]
    },
    new: {
      key: NEW_KEY,
      title: '새 주소에 오신 걸 환영해요',
      body: [
        '이청 Trip이 <b>' + NEW_HOST + '</b>로 옮겼어요.',
        '처음 한 번은 다시 로그인해 주세요. 로그인하면 서버에 백업된 개인 여행·세줄일기가 돌아와요. 함께 여행·길동무 기록은 그대로예요.',
        '홈 화면 아이콘은 이 주소로 <b>다시 추가</b>해 주세요. 모임 알림을 켰다면 길동무 › 알림 설정에서 다시 켜 주세요.'
      ]
    }
  };
  const which = onNew ? 'new' : onOld ? 'old' : null;
  const seen = key => { try { return localStorage.getItem(key) === 'seen'; } catch { return true; } };
  function show(kind) {
    const m = MESSAGES[kind];
    if (seen(m.key) || document.querySelector('.domain-move-sheet')) return;
    // 다른 안내(약관·동의 시트)가 떠 있으면 닫힌 뒤에 보여 준다.
    if (document.querySelector('.sheet-bg') || document.hidden) { setTimeout(() => show(kind), 3000); return; }
    const bg = document.createElement('div');
    bg.className = 'sheet-bg domain-move-bg';
    bg.innerHTML = '<div class="sheet consent-sheet domain-move-sheet" role="dialog" aria-modal="true" aria-labelledby="domain-move-title">' +
      '<h2 id="domain-move-title">' + m.title + '</h2>' + m.body.map(text => '<p>' + text + '</p>').join('') +
      '<button type="button" class="btn primary" data-domain-move-close>확인했어요</button></div>';
    bg.querySelector('[data-domain-move-close]').addEventListener('click', () => {
      try { localStorage.setItem(m.key, 'seen'); } catch {}
      bg.remove();
    });
    document.body.append(bg);
    bg.querySelector('[data-domain-move-close]').focus({ preventScroll: true });
  }
  window.travelDomainMove = { NEW_HOST, NEW_URL, which, show, MESSAGES };
  if (!which) return;
  const start = () => setTimeout(() => show(which), 1500);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
