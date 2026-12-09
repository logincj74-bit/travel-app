// 오프라인에서도 열리도록 앱 파일을 저장해 둬요.
// 앱 파일을 고쳐서 다시 올릴 때는 VERSION 숫자를 하나 올리세요.
const VERSION = 'v0.6.77';
const CACHE = 'travel-' + VERSION;
const FILES = [
  'menu-swipe.js?v=0.6.77', 'travel-history.js?v=0.6.77', 'account-swipe.js?v=0.6.77', 'past-trips.js?v=0.6.77', 'personal-sync.js?v=0.6.77', 'menu-guide.js?v=0.6.77', 'domain-move.js?v=0.6.77',
  'invite-copy.js?v=0.6.77', 'member-invite.js?v=0.6.77', 'bulk-invite.js?v=0.6.77',
  'diary-camera.jpg?v=0.6.77',
  'journey-icons.svg?v=0.6.77', 'journey-scene.svg',
  'welcome-brand.svg?v=0.6.77',
  'welcome-photos.js?v=0.6.77', 'welcome-manager.js?v=0.6.77', 'welcome-settings.json', 'premium.css?v=0.6.77', 'premium-landscape.svg',
  './', 'index.html', 'app.css?v=0.4.1', 'app.css?v=0.6.1', 'data.js?v=0.6.77', 'diary.js?v=0.6.77', 'app.js?v=0.6.77', 'manifest.webmanifest?v=0.6.77',
  'account.html', 'privacy.html', 'terms.html', 'account.css?v=0.6.77', 'account-native.js?v=0.6.77', 'auth-client.js?v=0.5.1', 'auth-client.js?v=0.6.7', 'operator.html', 'password-admin.js?v=0.6.77', 'operator.js?v=0.6.77', 'page-nav.js?v=0.6.77', 'trip-subnav.js?v=0.6.77', 'page-theme.js?v=0.6.77', 'settlement-sms.js?v=0.6.77', 'shared.html', 'shared.css?v=0.6.77', 'shared.js?v=0.6.77', 'shared-expenses.js?v=0.6.77', 'shared-report.js?v=0.6.77', 'travel-pdf.js?v=0.6.77', 'place-links.js?v=0.6.9', 'supabase-2.120.0.js',
  'groups.html', 'groups.css?v=0.6.77', 'groups.js?v=0.6.77', 'group-notifications.js?v=0.6.77',
  'collection-manager.js?v=0.6.2', 'collection-manager.css?v=0.6.2',
  'icon-192.png?v=0.6.47', 'icon-512.png?v=0.6.47', 'icon-maskable-512.png?v=0.6.47', 'apple-touch-icon.png?v=0.6.47'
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
    fetch(e.request, {cache:'no-cache'})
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

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let info = {};
    try { info = event.data?.json() || {}; } catch {}
    const room = typeof info.room === 'string' && /^[a-f0-9-]{36}$/i.test(info.room) ? info.room : '';
    const invite = info.invite === true;
    await self.registration.showNotification('이청 Trip', {
      body: invite ? '새 모임 초대가 도착했어요.' : info.chat ? '모임에 새 메시지가 도착했어요.' : '모임 여행에 새 소식이 있어요.',
      icon: new URL('icon-192.png', self.registration.scope).href,
      tag: invite ? 'travel-invite-' + room : room ? 'travel-room-' + room : 'travel-group',
      data: { room, invite, chat:info.chat === true },
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const room = event.notification.data?.room;
    const url = new URL('groups.html', self.registration.scope);
    if (event.notification.data?.invite) url.searchParams.set('inbox','1');
    else if (typeof room === 'string' && /^[a-f0-9-]{36}$/i.test(room)) {
      url.searchParams.set('room',room);
      if (event.notification.data?.chat) url.searchParams.set('chat','1');
    }
    const tabs = await self.clients.matchAll({ type:'window', includeUncontrolled:true });
    const match = tabs.find(tab => tab.url === url.href);
    if (match) return match.focus();
    return self.clients.openWindow(url.href);
  })());
});
