(() => {
  'use strict';
  const url = 'https://uuyqhqeautyfveprfjxb.supabase.co';
  const key = 'sb_publishable__DfDNDrsRdEk1KzveKbpeQ_K_Ie3o55';
  window.travelAuth = supabase.createClient(url, key, { auth: { storageKey: 'travel-account-v3', flowType: 'pkce' } });
})();
