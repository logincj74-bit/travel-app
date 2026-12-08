// v0.6.48: 함께 여행(shared.html)과 길동무(groups.html)를 '내 여행' 아래 하위 메뉴로 묶는다.
// 화면 위쪽에 [나의 여행 | 함께 여행 | 길동무 | 지난 여행](v0.6.69), 아래쪽에 앱과 같은 6개 메뉴를 붙인다. 서버 호출은 없다.
(()=>{'use strict';
  const main=document.querySelector('main');
  if(!main||main.querySelector('.trip-subnav'))return;
  const V='0.6.69';
  const query=new URLSearchParams(location.search);
  // 기존 친구여행 목록(shared.html?friends=1)은 v0.6.69부터 지난 여행 › 길동무에서 연다.
  const here=query.has('friends')?'past':/groups\.html$/.test(location.pathname)?'groups':'shared';
  const art=(k,s)=>'<svg class="journey-art" width="'+s+'" height="'+s+'" viewBox="0 0 48 48" aria-hidden="true"><use href="journey-icons.svg?v='+V+'#'+k+'"></use></svg>';
  const sub=document.createElement('nav');
  sub.className='trip-subnav';sub.setAttribute('aria-label','내 여행 메뉴');
  sub.innerHTML=[['./#/trip','나의 여행','mine'],['shared.html','함께 여행','shared'],['groups.html','길동무','groups'],['./#/past','지난 여행','past']]
    .map(([href,label,key])=>'<a href="'+href+'"'+(key===here?' aria-current="page"':'')+'>'+label+'</a>').join('');
  const pageNav=main.querySelector('[data-page-nav]');
  if(pageNav)pageNav.after(sub);else main.prepend(sub);
  const menus=[['home','홈'],['trip','내 여행'],['kit','생존 키트'],['money','경비'],['diary','세줄일기'],['my','마이']];
  const host=document.createElement('div');
  host.className='premium-app trip-page-tabs';
  host.innerHTML='<nav class="tabs" aria-label="메뉴">'+menus.map(([k,l])=>'<a href="./#/'+k+'"'+(k==='trip'?' class="on" aria-current="page"':'')+'><span class="tab-art">'+art(k,29)+'</span><span class="tab-label">'+l+'</span></a>').join('')+'</nav>';
  document.body.append(host);
  document.body.classList.add('with-trip-tabs');
  // v0.6.57: content under the fixed page bars follows the finger; the next page continues the slide.
  const swipe=window.travelMenuSwipe;
  // v0.6.69: 지난 여행에서 연 상세 화면은 오른쪽으로 밀면 직전 화면(지난 여행)으로 돌아간다.
  const page=location.pathname.split('/').pop()+location.search;
  const fromPast=()=>{try{return sessionStorage.getItem('travel-past-return')===page&&history.length>1;}catch{return false;}};
  swipe.mount(document.body,{index:()=>1,label:next=>next===0&&fromPast()?'이전 화면':menus[next]?.[1]||'',
    historyBack:direction=>{if(direction!==-1||!fromPast())return false;try{sessionStorage.removeItem('travel-past-return');}catch{}history.back();return true;},
    surface:()=>Array.from(main.children).filter(node=>!node.matches('[data-page-nav],.trip-subnav')),
    navigate:(next,direction)=>{swipe.remember(direction);location.assign('./#/'+menus[next][0]);return 'leave';}});
  swipe.enter(Array.from(main.children).filter(node=>!node.matches('[data-page-nav],.trip-subnav')),swipe.takeRemembered());
})();
