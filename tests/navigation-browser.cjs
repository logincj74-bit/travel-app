const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const edu=fs.existsSync('navigation.js');
const base='https://logincj74-bit.github.io/'+(edu?'icheong-edu/':'travel-app/');
const home='https://icheong.com/';
const browserName=process.env.NAV_BROWSER||process.env.EDU_BROWSER||'chromium';
const engine=browserName==='webkit'?webkit:chromium;
(async()=>{
 const browser=await engine.launch();
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page=await context.newPage();
  const sdk=edu?'<script src="navigation.js"></script>':'<script src="travel-history.js"></script><script src="menu-swipe.js"></script><script src="page-nav.js"></script><script>travelMenuSwipe.mount(document.body,{index:()=>1,count:3,canNavigate:d=>travelHistory.can(d),historyBack:d=>travelHistory.step(d),surface:()=>[document.querySelector("main")],navigate:()=>false});document.addEventListener("click",e=>{const a=e.target.closest("a[data-route]");if(a){e.preventDefault();travelHistory.push(a.href);dispatchEvent(new PopStateEvent("popstate"));}});</script>';
  const css=edu?fs.readFileSync('index.html','utf8').match(/<style>([\s\S]*?)<\/style>/)[1]:'';
  const html='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+' main{padding:16px;max-width:100%;box-sizing:border-box} #surface{height:300px;background:#eee} #scroller{width:180px;overflow-x:auto} #wide{width:900px} [data-page-nav]{display:flex;flex-wrap:wrap;gap:6px}</style><main><nav data-page-nav><button data-page-back>뒤로</button><button data-page-forward>앞으로</button><a href="./">앱 홈</a></nav><a data-route href="#a">첫째</a> <a data-route href="#b">둘째</a> <a data-route href="#c">셋째</a><div id="a"></div><div id="b"></div><div id="c"></div><div id="surface">스와이프 영역</div><div id="scroller"><div id="wide">가로 스크롤</div></div><form><input id="draft" aria-label="검사 입력"></form></main>'+sdk;
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin===new URL(home).origin)return route.fulfill({contentType:'text/html; charset=utf-8',body:'<a href="'+base+'">Open app</a>'});
   const file=u.pathname.split('/').pop();
   if(file&&fs.existsSync(file)&&file.endsWith('.js'))return route.fulfill({contentType:'application/javascript',body:fs.readFileSync(file)});
   return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
  });
  const back=()=>page.locator(edu?'[data-edu-back]':'[data-page-back]');
  const forward=()=>page.locator(edu?'[data-edu-forward]':'[data-page-forward]');
  const swipe=async(direction,target='#surface',vertical=false)=>{
   await page.evaluate(({direction,target,vertical})=>{
    const node=document.querySelector(target),x=direction==='left'?310:70,dx=direction==='left'?-220:220;
    const fire=(type,point,end=false)=>{const e=new Event(type,{bubbles:true,cancelable:true});Object.defineProperties(e,{touches:{value:end?[]:[point]},changedTouches:{value:[point]}});node.dispatchEvent(e);};
    const t={identifier:1,clientX:x,clientY:300};fire('touchstart',t);
    for(let i=1;i<=10;i++)fire('touchmove',{identifier:1,clientX:x+(vertical?15:dx)*i/10,clientY:300+(vertical?200:0)*i/10});
    fire('touchend',{identifier:1,clientX:x+(vertical?15:dx),clientY:300+(vertical?200:0)},true);
   },{direction,target,vertical});
  };
  await page.goto(home);await page.getByText('Open app').click();
  assert(await back().isEnabled(),'home entry can return');
  await back().click();await page.waitForURL(home);
  await page.goForward();await page.waitForURL(base);
  const siteLink=page.getByRole('link',{name:'이청닷컴 홈페이지로 가기',exact:true});
  assert.equal(await siteLink.getAttribute('href'),home);
  await page.getByText('첫째',{exact:true}).click();await page.getByText('둘째',{exact:true}).click();
  await swipe('left');await page.waitForURL(base+'#a');
  await swipe('right');await page.waitForURL(base+'#b');
  await back().click();await page.waitForURL(base+'#a');
  await page.getByText('셋째',{exact:true}).click();assert(await forward().isDisabled(),'branch clears forward');
  await page.reload();assert(await back().isEnabled(),'reload preserves history');
  await swipe('right');await page.waitForTimeout(100);assert.equal(page.url(),base+'#c','no nonexistent forward');
  await swipe('left','#surface',true);await page.waitForTimeout(100);assert.equal(page.url(),base+'#c','vertical scrolling preserved');
  await swipe('left','#scroller');await page.waitForTimeout(100);assert.equal(page.url(),base+'#c','horizontal scroller owns gesture');
  await page.getByLabel('검사 입력').fill('저장 전 내용');
  await swipe('left');await page.waitForTimeout(100);assert.equal(page.url(),base+'#c','unsaved form preserved');
  await swipe('left','#draft');await page.waitForTimeout(100);assert.equal(page.url(),base+'#c','input owns gesture');
  for(const width of [320,390,768]){await page.setViewportSize({width,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow '+width);}
  await siteLink.click();await page.waitForURL(home);
  // A direct entry in a fresh tab must not invent previous or next pages.
  const fresh=await context.newPage();await fresh.goto(base);
  assert(await fresh.locator(edu?'[data-edu-back]':'[data-page-back]').isDisabled());
  assert(await fresh.locator(edu?'[data-edu-forward]':'[data-page-forward]').isDisabled());
  console.log((edu?'Edu':'Trip')+' navigation '+browserName+': PASS');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
