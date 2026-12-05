// 오프라인에서도 열리도록 앱 파일을 저장해 둬요.
// 앱 파일을 고쳐서 다시 올릴 때는 VERSION 숫자를 하나 올리세요.
const VERSION = 'v0.6.2';
const CACHE = 'travel-' + VERSION;
const FILES = [
  './', 'index.html', 'app.css?v=0.4.1', 'app.css?v=0.6.1', 'data.js?v=0.5.1', 'diary.js?v=0.4.1', 'app.js?v=0.6.2', 'manifest.webmanifest?v=0.4.0',
  'account.html', 'account.css?v=0.5.2', 'account-native.js?v=0.6.0', 'auth-client.js?v=0.5.1', 'operator.html', 'operator.js?v=0.5.3', 'shared.html', 'shared.css?v=0.6.1', 'shared.js?v=0.6.2', 'supabase-2.120.0.js',
  'groups.html', 'groups.css?v=0.6.0', 'groups.js?v=0.6.2',
  'collection-manager.js?v=0.6.2', 'collection-manager.css?v=0.6.2',
  'icon-192.png?v=0.4.0', 'icon-512.png?v=0.4.0', 'icon-maskable-512.png?v=0.4.0', 'apple-touch-icon.png?v=0.4.0'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('travel-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const sameOrigin = url.origin === location.origin;
  const isFont = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!sameOrigin && !isFont) return;
  if (sameOrigin && url.pathname.endsWith('/account.html') && url.searchParams.has('code')) return;
  // 앱 파일: 새 버전을 먼저 받아 보고, 인터넷이 없으면 저장해 둔 것을 써요
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});
