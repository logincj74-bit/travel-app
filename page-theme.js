// v0.6.49: 함께 여행 · 길동무 · 계정 · 운영 화면도 앱(app.js)과 같은 시간 규칙으로 밝은/어두운 화면을 바꾼다.
// seasonalTheme는 app.js와 글자 그대로 같아야 한다(테스트가 비교한다). 화면 깜빡임을 막으려고 <head>에서 바로 실행한다.
(function () {
  'use strict';
  function seasonalTheme(date = new Date()) {
    const month = date.getMonth() + 1;
    const summer = month >= 6 && month <= 8;
    const winter = month === 12 || month <= 2;
    const start = winter ? 7 : 6;
    const end = summer ? 19 : 18;
    const hour = date.getHours();
    return {
      mode: hour >= start && hour < end ? 'light' : 'dark',
      hours: (summer ? '하절기' : winter ? '동절기' : '봄·가을') + ' ' +
        String(start).padStart(2, '0') + ':00–' + String(end).padStart(2, '0') + ':00'
    };
  }
  let timer;
  function apply() {
    const mode = seasonalTheme().mode;
    document.documentElement.dataset.theme = mode;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = mode === 'dark' ? '#202724' : '#F3F1E9';
    clearTimeout(timer);
    timer = setTimeout(apply, 60000 - Date.now() % 60000);
  }
  apply();
  window.addEventListener('pageshow', apply);
  window.addEventListener('focus', apply);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) apply(); });
  window.travelPageTheme = { seasonalTheme, apply };
})();
