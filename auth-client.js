(() => {
  'use strict';
  const url = 'https://uuyqhqeautyfveprfjxb.supabase.co';
  const key = 'sb_publishable__DfDNDrsRdEk1KzveKbpeQ_K_Ie3o55';
  window.travelAuth = supabase.createClient(url, key, {
    auth: { storageKey: 'travel-account-v3', flowType: 'pkce' },
    global: {
      fetch: (input, init) => {
        const presence = typeof init?.body === 'string' &&
          String(input).endsWith('/rpc/travel_group_notifications') &&
          init.body.includes('"action":"chat-presence"') &&
          init.body.includes('"active":false');
        return fetch(input, presence ? { ...init, keepalive:true } : init);
      }
    }
  });
})();
