// v0.6.73: 내 여행 메뉴 안내. 나의 여행 · 함께 여행 · 길동무 · 지난 여행이 각각 무엇인지 하위 메뉴 바로 아래에 한 번 보여 준다.
// '알겠어요'를 누르면 이 기기에서는 다시 보이지 않는다. 마이 › 내 여행 메뉴 안내에서 다시 볼 수 있다. 서버 호출은 없다.
(() => {
  'use strict';
  const KEY = 'travel-menu-guide-v1';
  const ITEMS = [
    ['mine', '나의 여행', '혼자 계획하는 개인 여행 · 나만 봐요'],
    ['shared', '함께 여행', '가족·친척과 일정·준비물·경비를 함께'],
    ['groups', '길동무', '친구·지인 모임과 채팅 · 모임 여행'],
    ['past', '지난 여행', '끝난 여행과 모임 기록을 한곳에']
  ];
  const seen = () => { try { return localStorage.getItem(KEY) === 'seen'; } catch { return true; } };
  const current = nav => {
    const link = nav.querySelector('a[aria-current="page"]');
    const href = link ? link.getAttribute('href') || '' : '';
    return /past/.test(href) ? 'past' : /groups/.test(href) ? 'groups' : /shared/.test(href) ? 'shared' : 'mine';
  };
  function card(here) {
    const box = document.createElement('section');
    box.className = 'menu-guide';
    box.setAttribute('aria-labelledby', 'menu-guide-title');
    box.innerHTML = '<h2 id="menu-guide-title">내 여행은 이렇게 나뉘어요</h2><dl>' +
      ITEMS.map(([key, title, text]) => '<div' + (key === here ? ' class="here"' : '') + '><dt>' + title + '</dt><dd>' + text + '</dd></div>').join('') +
      '</dl><button type="button" class="btn line" data-menu-guide-close>알겠어요</button>';
    box.querySelector('[data-menu-guide-close]').addEventListener('click', () => {
      try { localStorage.setItem(KEY, 'seen'); } catch {}
      document.querySelectorAll('.menu-guide').forEach(node => node.remove());
    });
    return box;
  }
  function attach(root = document) {
    if (seen()) return;
    for (const nav of root.querySelectorAll('.trip-subnav')) {
      if (nav.nextElementSibling?.classList.contains('menu-guide')) continue;
      nav.after(card(current(nav)));
    }
  }
  // 앱 화면(app.js)은 메뉴를 다시 그리므로, 하위 메뉴가 새로 생길 때마다 붙인다.
  let queued = false;
  new MutationObserver(() => {
    if (queued || seen()) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; attach(); });
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.travelMenuGuide = {
    attach,
    reset() { try { localStorage.removeItem(KEY); } catch {} },
    ITEMS
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => attach());
  else attach();
})();
