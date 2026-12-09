// v0.6.72: 개인 여행·세줄일기 서버 자동 백업 (travel_personal_backup, db-drafts/personal-backup.sql)
// - 로그인한 회원의 기록만, 그 회원 계정으로만 저장·조회한다(서버 함수가 auth.uid()로 확인).
// - 서버 함수가 아직 없으면(SQL 적용 전) 조용히 '준비 중'으로 두고 기기 저장만 계속한다.
// - 개인 여행: 저장 내용 전체 1건 + rev. 다른 기기에서 먼저 바뀌었으면 여행 id 기준으로 합친다(이 기기 쪽 우선).
// - 세줄일기: 날짜별 1건. savedAt이 더 최근인 쪽을 남긴다. 사진은 data:image/jpeg;base64로 주고받는다.
(function () {
  'use strict';
  const META_PREFIX = 'travel-app-v1:sync:';
  const STATUS_EVERY = 60000;
  const OFF_RETRY = 600000;
  const BATCH = 20;

  const hasContent = doc => !!doc && ((Array.isArray(doc.trips) && doc.trips.length > 0) || (Array.isArray(doc.trash) && doc.trash.length > 0) || !!doc.profile);

  // 같은 여행 id는 이 기기 쪽을 남기고, 서버(다른 기기)에만 있는 여행·휴지통 항목을 더한다.
  // 이 기기에서 여행이든 휴지통이든 이미 자리가 있는 id는 이 기기의 자리를 따른다.
  function mergeDocs(local, remote) {
    local = local && typeof local === 'object' ? local : { trips: [], currentId: null };
    remote = remote && typeof remote === 'object' ? remote : { trips: [] };
    const localTrips = Array.isArray(local.trips) ? local.trips : [];
    const localTrash = Array.isArray(local.trash) ? local.trash : [];
    const seen = new Set([...localTrips, ...localTrash].map(t => t && t.id));
    const fromRemote = list => (Array.isArray(list) ? list : []).filter(t => t && t.id && !seen.has(t.id) && (seen.add(t.id), true));
    const trips = [...localTrips, ...fromRemote(remote.trips)];
    const trash = [...localTrash, ...fromRemote(remote.trash)];
    const merged = { ...remote, ...local, trips, currentId: local.currentId ?? remote.currentId ?? null };
    if (trash.length || Array.isArray(local.trash) || Array.isArray(remote.trash)) merged.trash = trash;
    if (!local.profile && remote.profile) merged.profile = remote.profile;
    return merged;
  }

  function classifyError(error) {
    const code = String(error?.code || '');
    const text = String(error?.message || error || '');
    if (code === 'PGRST202' || code === '42883' || /could not find the function/i.test(text)) return 'off';
    if (code === '42501' || code === 'PGRST301' || /jwt|access denied|401/i.test(text)) return 'login';
    if (code === 'size') return 'size';
    if (code === '54000' || /too many saves|diary limit/i.test(text)) return 'limit';
    return 'error';
  }

  const blobToDataURL = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  function dataURLToBlob(url) {
    const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(url || '');
    if (!match) return null;
    const bytes = atob(match[1]);
    const out = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) out[i] = bytes.charCodeAt(i);
    return new Blob([out], { type: 'image/jpeg' });
  }

  function create({ accountId, getClient, readStore, writeStore, diary, onChange }) {
    const metaKey = META_PREFIX + accountId;
    let meta;
    try { meta = JSON.parse(localStorage.getItem(metaKey)) || null; } catch { meta = null; }
    // 처음 켜질 때 이 기기에 기록이 있으면 올릴 대상으로 표시한다(서버 기록과는 합친다).
    if (!meta || typeof meta.rev !== 'number') meta = { rev: 0, dirty: hasContent(readStore()), at: 0 };
    let seq = 0;
    let running = null;
    let again = false;
    let timer = 0;
    let stopped = false;
    let checkedAt = 0;
    let offUntil = 0;
    const pendingDiary = new Set();
    const state = { status: 'idle', at: meta.at || 0, reason: '' };

    const saveMeta = () => { try { localStorage.setItem(metaKey, JSON.stringify(meta)); } catch {} };
    const set = (status, reason = '') => {
      state.status = status; state.reason = reason;
      if (status === 'ok') { state.at = meta.at = Date.now(); saveMeta(); }
      onChange?.({ kind: 'state' });
    };
    async function rpc(input) {
      if (stopped) throw { code: '42501' };
      const client = await getClient();
      if (stopped) throw { code: '42501' };
      const { data, error } = await client.rpc('travel_personal_backup', { input: { ...input, expected_owner: accountId } });
      if (stopped) throw { code: '42501' };
      if (error) throw error;
      return data;
    }

    async function syncTrips(remote) {
      const localDoc = readStore();
      const remoteRev = remote ? remote.rev : 0;
      if (remoteRev === meta.rev && !meta.dirty) return;
      const mark = seq;
      let base = meta.rev;
      let doc = localDoc;
      if (remoteRev !== meta.rev) {
        const got = await rpc({ action: 'get_trips' });
        if (stopped) return;
        if (!meta.dirty) {
          if (got.doc && Array.isArray(got.doc.trips)) { writeStore(got.doc); onChange?.({ kind: 'trips' }); }
          meta.rev = got.rev; saveMeta();
          return;
        }
        doc = mergeDocs(localDoc, got.doc);
        base = got.rev;
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        if (JSON.stringify(doc).length > 3000000) throw { code: 'size' };
        const put = await rpc({ action: 'put_trips', base_rev: base, doc });
        if (stopped) return;
        if (!put.conflict) {
          meta.rev = put.rev;
          if (mark === seq) meta.dirty = false;
          saveMeta();
          // 올리는 동안 이 기기에서 또 바뀌었으면 그 내용을 남기고 서버 쪽 여행만 더한다(다음 실행에서 다시 올림).
          if (doc !== localDoc || mark !== seq) { writeStore(mark === seq ? doc : mergeDocs(readStore(), doc)); onChange?.({ kind: 'trips' }); }
          return;
        }
        doc = mergeDocs(readStore(), put.doc);
        base = put.rev;
      }
      throw new Error('conflict');
    }

    async function syncDiary(remoteList) {
      if (!diary) return;
      const local = await diary.list();
      const server = new Map((Array.isArray(remoteList) ? remoteList : []).map(x => [x.date, x.saved_at ? Date.parse(x.saved_at) : 0]));
      const localMap = new Map(local.map(x => [x.date, x.savedAt ? Date.parse(x.savedAt) : 0]));
      const up = local.filter(x => !server.has(x.date) || !x.savedAt || Date.parse(x.savedAt) > server.get(x.date) || pendingDiary.has(x.date)).map(x => x.date);
      const down = [...server.keys()].filter(date => !localMap.has(date) || (localMap.get(date) && server.get(date) > localMap.get(date)));
      for (const date of up) {
        if (stopped) return;
        let entry = await diary.get(date);
        if (!entry || !(entry.photo instanceof Blob)) { pendingDiary.delete(date); continue; }
        if (!entry.savedAt) { entry = { ...entry, savedAt: new Date().toISOString() }; await diary.put(entry); }
        const photo = await blobToDataURL(entry.photo);
        await rpc({ action: 'put_diary', date, entry: { ...entry, photo } });
        pendingDiary.delete(date);
      }
      let changed = false;
      for (let i = 0; i < down.length; i += BATCH) {
        if (stopped) return;
        const rows = await rpc({ action: 'get_diary', dates: down.slice(i, i + BATCH) });
        for (const row of Array.isArray(rows) ? rows : []) {
          const photo = dataURLToBlob(row.entry?.photo);
          if (!photo || row.entry.date !== row.date || !Array.isArray(row.entry.lines)) continue;
          if (stopped) return;
          await diary.put({ ...row.entry, photo });
          changed = true;
        }
      }
      if (changed) onChange?.({ kind: 'diary' });
    }

    async function runOnce() {
      if (stopped) return;
      if (Date.now() < offUntil) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { set('offline'); return; }
      set('syncing');
      try {
        const status = await rpc({ action: 'status' });
        if (stopped) return;
        checkedAt = Date.now();
        await syncTrips(status?.trips || null);
        await syncDiary(status?.diary);
        if (!stopped) set('ok');
      } catch (error) {
        if (stopped) return;
        const kind = classifyError(error);
        if (kind === 'off') { offUntil = Date.now() + OFF_RETRY; set('off'); }
        else set(['login', 'limit', 'size'].includes(kind) ? kind : 'error');
      }
    }

    function run() {
      if (stopped) return Promise.resolve();
      if (running) { again = true; return running; }
      running = runOnce().finally(() => {
        running = null;
        if (again && !stopped) { again = false; schedule(500); }
      });
      return running;
    }
    function schedule(delay = 2500) {
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(run, delay);
    }

    return {
      state,
      run,
      // 15초마다 오는 로그인 확인에서 부른다. 바뀐 게 없으면 1분에 한 번만 서버 상태를 본다.
      tick() { if (meta.dirty || pendingDiary.size || Date.now() - checkedAt > STATUS_EVERY) return run(); return Promise.resolve(); },
      tripsChanged() { seq++; meta.dirty = true; saveMeta(); schedule(); },
      diaryChanged(date) { pendingDiary.add(date); schedule(); },
      flush() { if (meta.dirty || pendingDiary.size) { clearTimeout(timer); return run(); } return Promise.resolve(); },
      retry() { offUntil = 0; return run(); },
      stop() { stopped = true; clearTimeout(timer); },
      get dirty() { return meta.dirty || pendingDiary.size > 0; }
    };
  }

  window.travelPersonalSync = { create, mergeDocs, classifyError, hasContent, dataURLToBlob };
})();
