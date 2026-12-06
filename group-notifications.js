(() => {
  'use strict';
  window.createGroupNotifications = function ({ api, room, content, say }) {
    let registration;
    let subscription;
    let state = null;
    let checking = false;
    let receiptRequest = false;
    let receiptTimer;
    let chatView;
    let chatVisible = false;
    let presenceActive = false;
    let presenceRequest = false;
    let presenceDirty = false;
    let pageLeaving = false;
    const displayed = new Set();
    const versions = new Set();
    const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    const onPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    const homeScreen = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    const timeFormat = new Intl.DateTimeFormat('ko-KR', { month:'numeric', day:'numeric', hour:'numeric', minute:'2-digit' });

    async function rpc(action, fields = {}) {
      const { data, error } = await api.rpc('travel_group_notifications', { input: { action, room, ...fields } });
      if (error) throw error;
      return data;
    }

    function renderSettings() {
      const area = content.querySelector('#group-alert-settings');
      if (!area) return;
      const line = area.querySelector('[data-alert-status]');
      const enable = area.querySelector('#group-alert-enable');
      const mute = area.querySelector('#group-alert-mute');
      const resume = area.querySelector('#group-alert-resume');
      const muted = state?.muted_until;
      enable.hidden = !!state?.enabled || !pushSupported || (onPhone && !homeScreen);
      enable.disabled = !registration?.active || !state?.key || Notification.permission === 'denied';
      if (room) {
        mute.disabled = !state;
        resume.hidden = !muted;
        mute.hidden = !!muted;
      }
      if (muted) line.textContent = muted === 'infinity' ? '이 모임 알림을 꺼뒀어요.' : timeFormat.format(new Date(muted)) + '까지 알림을 쉬어요.';
      else if (onPhone && !homeScreen) line.textContent = '아이폰·아이패드는 Safari에서 홈 화면에 추가한 뒤 앱에서 알림을 켜 주세요.';
      else if (!pushSupported) line.textContent = '이 브라우저에서는 기기 알림을 받을 수 없어요.';
      else if (Notification.permission === 'denied') line.textContent = '기기 설정에서 이청 Trip의 알림을 허용해 주세요.';
      else if (state?.enabled) line.textContent = '이 기기에서 알림을 받아요.';
      else if (state?.key && registration?.active) line.textContent = room
        ? '새 메시지와 모임 여행 소식을 받을 수 있어요.'
        : '새 모임 초대를 이 기기에서 받을 수 있어요.';
      else line.textContent = '기기 알림을 준비하고 있어요.';
    }

    async function prepare() {
      if (!pushSupported || (onPhone && !homeScreen)) {
        await refreshSettings();
        return;
      }
      try {
        await navigator.serviceWorker.register('sw.js');
        registration = await navigator.serviceWorker.ready;
        subscription = await registration.pushManager.getSubscription();
      } finally {
        await refreshSettings();
      }
    }

    async function refreshSettings() {
      if (checking) return;
      checking = true;
      try {
        state = await rpc('state', { endpoint:subscription?.endpoint });
      } finally { checking = false; renderSettings(); }
      if (room) void syncPresence();
    }

    async function enable() {
      if (!registration?.active || !state?.key) return;
      try {
        const key = Uint8Array.from(atob(state.key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - state.key.length % 4) % 4)),
          character => character.charCodeAt(0));
        subscription ??= await registration.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey:key });
        const info = subscription.toJSON();
        state = await rpc('register', { endpoint:info.endpoint, auth:info.keys.auth, p256dh:info.keys.p256dh });
        say('이 기기의 모임 알림을 켰어요.');
      } catch {
        say('기기 알림을 켜지 못했어요. 알림 허용 상태를 확인해 주세요.', true);
      } finally { renderSettings(); }
      if (room) void syncPresence();
    }

    async function mute(seconds) {
      try {
        state = await rpc('mute', { seconds, endpoint:subscription?.endpoint });
        say(seconds === '0' ? '이 모임 알림을 다시 켰어요.' : '이 모임 알림을 쉬어요.');
      } catch {
        say('알림 설정을 저장하지 못했어요. 다시 시도해 주세요.',true);
      } finally { renderSettings(); }
    }

    function settingsMarkup() {
      return '<details id="group-alert-settings"><summary>' + (room ? '모임 알림' : '모임 초대 알림') + '</summary>' +
        '<p class="muted small" data-alert-status>알림 상태를 확인하고 있어요.</p>' +
        '<button type="button" class="btn line" id="group-alert-enable" hidden>이 기기에서 알림 받기</button>' +
        (!room ? '</details>' : '<form id="group-alert-mute" data-action="group-mute"><label>알림 쉬기<select name="seconds">' +
        '<option value="1800">30분</option><option value="3600">1시간</option><option value="28800">8시간</option>' +
        '<option value="86400">24시간</option><option value="off">다시 켤 때까지</option>' +
        '</select></label><button class="btn line" type="submit">끄기</button></form>' +
        '<button type="button" class="btn line" id="group-alert-resume" hidden>알림 다시 켜기</button></details>');
    }

    function visibleRows(list) {
      if (document.visibilityState !== 'visible') return [];
      const bounds = list.getBoundingClientRect();
      const top = Math.max(0,bounds.top);
      const bottom = Math.min(window.innerHeight,bounds.bottom);
      return [...list.children].filter(item => {
        const box = item.getBoundingClientRect();
        const overlap = Math.min(bottom,box.bottom)-Math.max(top,box.top);
        return overlap >= Math.min(40,box.height/2) && overlap>0;
      });
    }

    async function refreshReceipts() {
      const list = content.querySelector('#group-messages');
      if (!list || receiptRequest || document.visibilityState !== 'visible') return;
      const visible = visibleRows(list);
      const newlyRead = visible.map(row => row.dataset.mid).filter(id => id && !displayed.has(id)).slice(0,120);
      const ids = new Set([...list.children].slice(-120).map(row => row.dataset.mid));
      visible.forEach(row => ids.add(row.dataset.mid));
      const recent = [...ids].filter(Boolean).slice(0,240);
      if (!recent.length) return;
      receiptRequest = true;
      try {
        const counts = await rpc('receipts',{visible:newlyRead,recent});
        newlyRead.forEach(id => displayed.add(id));
        list.querySelectorAll('[data-unread]').forEach(badge => {
          const id = badge.closest('[data-mid]').dataset.mid;
          if (!ids.has(id)) return;
          const amount = Number(counts[id] || 0);
          const text = amount ? String(amount) : '';
          if (badge.textContent !== text || !versions.has(id)) {
            badge.textContent = text;
            badge.hidden = !amount;
            badge.setAttribute('aria-label', amount ? '안 읽은 사람 ' + amount + '명' : '');
            versions.add(id);
          }
        });
      } finally { receiptRequest = false; }
    }

    function scheduleReceipts() {
      clearTimeout(receiptTimer);
      receiptTimer = setTimeout(() => { void refreshReceipts().catch(() => {}); },250);
    }

    function viewingChat() {
      return !pageLeaving && chatVisible && !document.hidden && document.hasFocus();
    }

    async function syncPresence() {
      if (!chatView || !subscription?.endpoint || !state?.enabled) return;
      if (presenceRequest) {
        presenceDirty = true;
        return;
      }
      const active = viewingChat();
      if (!active && !presenceActive) return;
      presenceRequest = true;
      try {
        await rpc('chat-presence', { endpoint:subscription.endpoint, view:chatView, active });
        presenceActive = active;
      } catch {
        // The short server lease expires if this device loses its connection.
      } finally {
        presenceRequest = false;
        if (presenceDirty) {
          presenceDirty = false;
          void syncPresence();
        }
      }
    }

    function attachPresence(list) {
      chatView = crypto.randomUUID();
      const area = list.closest('.group-chat');
      const observer = new IntersectionObserver(([entry]) => {
        chatVisible = entry.isIntersecting;
        void syncPresence();
      });
      observer.observe(area);
      let heartbeat = setInterval(syncPresence,5000);
      const update = () => { void syncPresence(); };
      document.addEventListener('visibilitychange',update);
      window.addEventListener('focus',update);
      window.addEventListener('blur',update);
      window.addEventListener('pagehide',() => {
        pageLeaving = true;
        clearInterval(heartbeat);
        update();
      });
      window.addEventListener('pageshow',() => {
        if (!pageLeaving) return;
        pageLeaving = false;
        heartbeat = setInterval(syncPresence,5000);
        update();
      });
    }

    let presenceAttached=false;
    function attach() {
      content.querySelector('#group-alert-enable').addEventListener('click',() => { void enable(); });
      if (!room) return;
      const list = content.querySelector('#group-messages');
      if(!presenceAttached){presenceAttached=true;
      attachPresence(list);
      list.addEventListener('scroll',scheduleReceipts,{passive:true});
      window.addEventListener('scroll',scheduleReceipts,{passive:true});
      document.addEventListener('visibilitychange',() => {
        if (!document.hidden) { scheduleReceipts(); void refreshSettings().catch(() => {}); }
      });
      }
      content.querySelector('#group-alert-resume').addEventListener('click',() => { void mute('0'); });
      content.querySelector('#group-alert-mute').addEventListener('submit',event => {
        event.preventDefault();
        event.stopPropagation();
        void mute(new FormData(event.currentTarget).get('seconds'));
      });
    }

    return { settingsMarkup, attach, prepare, scheduleReceipts, refreshSettings };
  };
})();
