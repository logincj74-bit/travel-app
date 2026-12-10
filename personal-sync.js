// v0.6.72: 개인 여행·세줄일기 서버 자동 백업 (travel_personal_backup, db-drafts/personal-backup.sql)
// - 로그인한 회원의 기록만, 그 회원 계정으로만 저장·조회한다(서버 함수가 auth.uid()로 확인).
// - 서버 함수가 아직 없으면(SQL 적용 전) 조용히 '준비 중'으로 두고 기기 저장만 계속한다.
// - 개인 여행: 저장 내용 전체 1건 + rev. 다른 기기에서 먼저 바뀌었으면 여행 id 기준으로 합친다(이 기기 쪽 우선).
// - 세줄일기: 날짜별 1건. savedAt이 더 최근인 쪽을 남긴다. 사진은 v0.6.83부터 Storage 파일(경로·해시), 서버 준비 전·1MiB 초과는 base64.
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

  function create({ accountId, getClient, readStore, writeStore, diary, onChange, photoStore }) {
    const store = photoStore === undefined ? (typeof window !== 'undefined' ? window.travelPhotoStore : null) : photoStore;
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
    const state = { status: 'idle', at: meta.at || 0, reason: '', photos: null };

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
      const { data, error } = await client.rpc('travel_personal_backup', { input: { ...input, diary_lifecycle: true, expected_owner: accountId } });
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

    // v0.6.83 세줄일기 사진: 서버가 준비돼 있으면(status.photo_storage) 사진을 personal-photos/{계정}/diary/{날짜}/{uuid}.jpg 파일로 올리고
    // 백업 문서에는 경로·SHA-256·크기만 남긴다. 올린 파일은 다시 받아 해시가 같을 때만 기록한다.
    // - 1MiB를 넘는 사진이나 서버가 경로를 거부한 사진은 예전 방식(base64)으로 백업한다(사진이 사라지지 않게).
    // - 인터넷이 끊기면 아무것도 바꾸지 않고 다음 실행에서 이어 한다(기기의 일기와 사진은 그대로).
    // - 서버에 base64로만 있는 예전 일기는 서버의 원본 바이트 그대로 파일로 옮긴다(서버가 원본과 해시를 다시 비교).
    const MIGRATE_PER_RUN = 10;
    const photoKind = new Map();   // 날짜 → 'storage' | 'base64' (서버 기준)
    const failed = new Set();      // 이번 실행에서 실패한 날짜
    const large = new Set(meta.large || []); // 1MiB를 넘어 base64로 남긴 날짜|저장시각
    const refused = new Set(meta.refused || []); // 서버가 파일 기록을 거부한 날짜|저장시각(같은 일기는 다시 올리지 않음)
    let migrateLeft = 0;
    let localDates = new Set();
    let storageReady = false;
    let lifecycleReady = false;
    let lifecycleBusy = false;
    const lifecycle = new Map();
    // 서버가 형식·권한 때문에 거부한 경우만 '거부'(예전 방식으로 백업). 그 밖(연결 끊김, 서버 오류 등)은 다음 실행에서 다시 시도.
    const refusedError = error => !!error && (error.code === '22023' || error.code === 'forbidden');
    const keyOf = (date, at) => date + '|' + (Date.parse(at || '') || 0);
    const stripPhoto = entry => { const { photo, photoPath, photoSha256, diaryState, diaryGeneration, diaryRev, diaryRecreate, diaryNeedsFetch, photo_none, ...rest } = entry; return rest; };

    async function storeFile(blob, date, known) {
      const sha = await store.sha256(blob);
      if (known && known.path && known.sha === sha) return { path: known.path, sha, size: blob.size };
      const client = await getClient();
      if (stopped) throw { code: '42501' };
      const path = await store.uploadBlob(client, 'personal-photos', accountId + '/diary/' + date, blob);
      const back = await store.download(client, 'personal-photos', path);
      if (!back || back.size !== blob.size || await store.sha256(back) !== sha) throw Object.assign(new Error('verify'), { code: 'verify_failed' });
      return { path, sha, size: blob.size };
    }
    // 올린 경로를 이 기기 일기에 적어 둔다(같은 일기·같은 사진일 때만). 기록이 실패해 다시 시도해도 같은 파일을 쓴다.
    async function remember(date, savedAt, ref, generation=0) {
      const cur = await diary.get(date);
      if (stopped || !cur || cur.savedAt !== savedAt || (cur.diaryGeneration||0)!==generation || (cur.diaryState && cur.diaryState!=='active') || !(cur.photo instanceof Blob) || cur.photo.size !== ref.size) return;
      if (cur.photoPath === ref.path && cur.photoSha256 === ref.sha) return;
      if (await store.sha256(cur.photo) !== ref.sha) return;
      await diary.put({ ...cur, photoPath: ref.path, photoSha256: ref.sha });
    }

    const guard = entry => ({ generation: entry.diaryGeneration || 0, ...(entry.diaryRecreate ? { recreate: true } : {}) });
    async function acceptPut(date, entry, res) {
      if (res?.kept) { if (res.lifecycle_conflict) again = true; return; }
      if (res?.generation == null || stopped) return;
      const cur = await diary.get(date);
      if (cur && cur.savedAt === entry.savedAt && (cur.diaryGeneration || 0) === (entry.diaryGeneration || 0)) {
        await diary.put({ ...cur, diaryState:'active', diaryGeneration:res.generation, diaryRev:res.rev, diaryRecreate:false });
      }
    }
    async function putBase64(date, entry, blob) {
      const photo = await blobToDataURL(blob);
      const res = await rpc({ action: 'put_diary', date, ...guard(entry), entry: { ...stripPhoto(entry), photo } });
      await acceptPut(date, entry, res);
      if (!res?.kept) photoKind.set(date, 'base64');
    }
    async function putEntry(date, entry, storageOn) {
      const blob = entry.photo;
      if (!(blob instanceof Blob)) {
        if (!lifecycleReady) throw new Error('diary lifecycle not ready');
        const res = await rpc({ action:'put_diary', date, ...guard(entry), entry:{ ...stripPhoto(entry), photo_none:true } });
        await acceptPut(date, entry, res);
        if (!res?.kept) photoKind.set(date,'none');
        return;
      }
      const key = keyOf(date, entry.savedAt);
      if (storageOn && blob.size <= store.MAX && !large.has(key) && !refused.has(key)) {
        try {
          const ref = await storeFile(blob, date, { path: entry.photoPath, sha: entry.photoSha256 });
          await remember(date, entry.savedAt, ref, entry.diaryGeneration||0);
          const res = await rpc({ action: 'put_diary', date, ...guard(entry), entry: { ...stripPhoto(entry), photo_path: ref.path, photo_sha256: ref.sha, photo_size: ref.size } });
          await acceptPut(date, entry, res);
          if (!res?.kept) photoKind.set(date, 'storage');
          return;
        } catch (error) {
          if (stopped) return;
          if (!refusedError(error)) { failed.add(date); throw error; }
          // 서버가 거부한 경우(권한·형식): 사진이 사라지지 않게 예전 방식으로 백업하고 실패로 센다
          failed.add(date); refused.add(key);
        }
      } else if (storageOn) { large.add(key); }
      await putBase64(date, entry, blob);
    }

    async function syncDiary(remoteList, storageOn) {
      if (!diary) return;
      failed.clear();
      const local = await diary.list();
      localDates = new Set(local.filter(x => (!x.diaryState || x.diaryState === 'active') && x.hasPhoto !== false).map(x => x.date));
      lifecycle.clear(); photoKind.clear();
      const remote = Array.isArray(remoteList) ? remoteList : [];
      const server = new Map(remote.map(x => [x.date, x.saved_at ? Date.parse(x.saved_at) : 0]));
      for (const x of remote) {
        lifecycle.set(x.date,x);
        if ((!x.state || x.state === 'active') && x.photo !== 'none') photoKind.set(x.date, x.photo === 'storage' ? 'storage' : 'base64');
      }
      const localMap = new Map(local.map(x => [x.date, x]));
      const canRecreate = (x,r) => r?.state === 'purged' && x?.diaryRecreate && (x.diaryGeneration || 0) === r.generation;
      const differs = (x,r) => !!r && ((x.diaryState || 'active') !== (r.state || 'active') || (x.diaryGeneration || 0) !== (r.generation || 0));
      const up = local.filter(x => {
        const r = lifecycle.get(x.date);
        if (canRecreate(x,r)) return true;
        if ((x.diaryState && x.diaryState !== 'active') || differs(x,r)) return false;
        return !server.has(x.date) || !x.savedAt || Date.parse(x.savedAt) > server.get(x.date) || pendingDiary.has(x.date);
      }).map(x => x.date);
      const down = [...server.keys()].filter(date => {
        const x=localMap.get(date), r=lifecycle.get(date);
        return !x || (!canRecreate(x,r) && (differs(x,r) || x.diaryNeedsFetch || (x.savedAt && server.get(date) > Date.parse(x.savedAt)) || (r?.rev!=null && x.diaryRev!=null && r.rev!==x.diaryRev && server.get(date)===Date.parse(x.savedAt))));
      });
      for (const date of up) {
        if (stopped) return;
        let entry = await diary.get(date);
        if (!entry || (entry.diaryState && entry.diaryState !== 'active') || (!(entry.photo instanceof Blob) && !lifecycleReady)) { pendingDiary.delete(date); continue; }
        if (!entry.savedAt) { entry = { ...entry, savedAt: new Date().toISOString() }; await diary.put(entry); }
        await putEntry(date, entry, storageOn);
        pendingDiary.delete(date);
      }
      let changed = false;
      for (let i = 0; i < down.length; i += BATCH) {
        if (stopped) return;
        const rows = await rpc({ action: 'get_diary', dates: down.slice(i, i + BATCH) });
        for (const row of Array.isArray(rows) ? rows : []) {
          const e = row.entry;
          if (!e || e.date !== row.date) continue;
          const rs = row.state || 'active', rg = row.generation || 0;
          if (rs === 'purged') {
            const cur = await diary.get(row.date);
            if (stopped) return;
            if (canRecreate(cur,row) || (cur?.diaryGeneration||0)>rg) continue;
            await diary.put({date:row.date, savedAt:lifecycle.get(row.date)?.saved_at || '', diaryState:'purged', diaryGeneration:rg, diaryRev:row.rev});
            pendingDiary.delete(row.date); changed = true; continue;
          }
          if (!Array.isArray(e.lines)) continue;
          let photo = null, extra = {};
          if (e.photo_path) {
            if (!store) { failed.add(row.date); continue; }
            try {
              const client = await getClient();
              const blob = await store.download(client, 'personal-photos', e.photo_path);
              if (blob && blob.size === Number(e.photo_size) && await store.sha256(blob) === e.photo_sha256) { photo = blob; extra = { photoPath: e.photo_path, photoSha256: e.photo_sha256 }; }
            } catch {}
            if (!photo) {
              failed.add(row.date);
              // A failed photo download must not leave a known trashed diary visible in the active list.
              const cur=await diary.get(row.date);
              if (!stopped && rs==='trash' && cur && (cur.diaryGeneration||0)<rg) {
                await diary.put({...cur,diaryState:'trash',diaryGeneration:rg,diaryRev:row.rev,diaryNeedsFetch:true});
                pendingDiary.delete(row.date); changed=true;
              }
              continue;
            }
          } else photo = dataURLToBlob(e.photo);
          if ((!photo && e.photo_none !== true) || stopped) continue;
          // 받는 동안 이 기기에서 더 최근에 고쳤으면 그대로 둔다
          const cur = await diary.get(row.date);
          if (canRecreate(cur,row) || (cur?.diaryGeneration||0)>rg) continue;
          if (cur?.savedAt && e.savedAt && !differs(cur,row) && Date.parse(cur.savedAt) > Date.parse(e.savedAt)) continue;
          const { photo_path, photo_sha256, photo_size, photo: _old, ...rest } = e;
          await diary.put({ ...rest, photo, ...extra, diaryState:rs, diaryGeneration:rg, diaryRev:row.rev });
          pendingDiary.delete(row.date);
          changed = true;
        }
      }
      if (changed) onChange?.({ kind: 'diary' });
      // 서버에 base64로만 있는 예전 일기 → 원본 바이트 그대로 파일로 (한 번에 MIGRATE_PER_RUN건, 다음 실행에서 이어서)
      migrateLeft = 0;
      if (!storageOn) return;
      const savedOf = date => remote.find(x => x.date === date)?.saved_at || '';
      const todo = remote.filter(x => (!x.state || x.state === 'active') && photoKind.get(x.date) === 'base64' && !up.includes(x.date)
        && !large.has(keyOf(x.date, x.saved_at)) && !refused.has(keyOf(x.date, x.saved_at))).map(x => x.date);
      for (let i = 0; i < todo.length && i < MIGRATE_PER_RUN; i += 5) {
        if (stopped) return;
        const rows = await rpc({ action: 'get_diary', dates: todo.slice(i, Math.min(i + 5, MIGRATE_PER_RUN)) });
        for (const row of Array.isArray(rows) ? rows : []) {
          if (stopped) return;
          const e = row.entry;
          const blob = dataURLToBlob(e?.photo);
          if (!blob || e.date !== row.date) continue;
          if (blob.size > store.MAX) { large.add(keyOf(row.date, savedOf(row.date))); continue; }
          try {
            const ref = await storeFile(blob, row.date, null);
            const res = await rpc({ action: 'put_diary', date: row.date, generation:row.generation || 0, entry: { ...stripPhoto(e), photo_path: ref.path, photo_sha256: ref.sha, photo_size: ref.size } });
            if (!res?.kept) { photoKind.set(row.date, 'storage'); await remember(row.date, e.savedAt, ref, row.generation||0); await acceptPut(row.date,{...e,diaryGeneration:row.generation||0},res); }
          } catch (error) {
            if (stopped) return;
            failed.add(row.date);
            if (!refusedError(error)) throw error;
            refused.add(keyOf(row.date, savedOf(row.date)));
          }
        }
      }
      migrateLeft = Math.max(0, todo.length - MIGRATE_PER_RUN);
    }

    function photoSummary() {
      const dates = new Set([...photoKind.keys()].filter(d => photoKind.get(d) !== 'none').concat([...localDates]));
      let saved = 0, waiting = 0, kept = 0;
      const held = [...large, ...refused];
      for (const d of dates) {
        const k = pendingDiary.has(d) ? '' : photoKind.get(d);
        if (k === 'storage') saved++; else if (k === 'base64' && held.some(x => x.startsWith(d + '|'))) kept++; else waiting++;
      }
      return { ready: storageReady, total: dates.size, saved, waiting, failed: failed.size, kept };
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
        storageReady = !!(status?.photo_storage && store);
        lifecycleReady = !!status?.diary_lifecycle;
        await syncDiary(status?.diary, storageReady);
        state.photos = photoSummary(); meta.large = [...large].slice(-500); meta.refused = [...refused].slice(-500); saveMeta();
        if (!stopped) set('ok');
      } catch (error) {
        if (stopped) return;
        const kind = classifyError(error);
        if (diary) state.photos = photoSummary();
        if (kind === 'off') { offUntil = Date.now() + OFF_RETRY; set('off'); }
        else set(['login', 'limit', 'size'].includes(kind) ? kind : 'error');
      }
    }

    function run() {
      if (stopped) return Promise.resolve();
      if (lifecycleBusy) { again = true; return Promise.resolve(); }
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

    // Deletion/restore is explicit and online only. Never guess a server revision.
    async function changeDiary(date, operation, snapshot) {
      if (stopped || lifecycleBusy || !lifecycleReady || navigator.onLine === false) throw new Error('서버 연결을 확인해 주세요.');
      lifecycleBusy = true;
      try {
        if (running) await running;
        if (stopped) throw new Error('다시 로그인해 주세요.');
        // Flush local edits before changing lifecycle; reject if another device has a newer record.
        let status = await rpc({action:'status'});
        let remote = status.diary?.find(x=>x.date===date);
        const cur = await diary.get(date);
        if (!cur || cur.diaryNeedsFetch || cur.savedAt !== snapshot.savedAt || (cur.diaryGeneration || 0) !== (snapshot.diaryGeneration || 0)
          || (cur.diaryState || 'active') !== (snapshot.diaryState || 'active')) throw new Error('다른 기기의 변경 내용을 먼저 확인해 주세요.');
        if ((!remote || (remote.state === 'active' && Date.parse(cur.savedAt) > Date.parse(remote.saved_at))) && (cur.diaryState || 'active') === 'active') {
          await putEntry(date,cur,storageReady);
          status = await rpc({action:'status'});
          remote = status.diary?.find(x=>x.date===date);
        }
        const latest = await diary.get(date);
        if (!remote || remote.rev == null || (latest?.diaryRev!=null && latest.diaryRev!==remote.rev) || (remote.state || 'active') !== (cur.diaryState || 'active')
            || (remote.generation || 0) !== (cur.diaryGeneration || 0)
            || Date.parse(remote.saved_at) !== Date.parse(cur.savedAt)) throw new Error('다른 기기의 변경 내용을 먼저 확인해 주세요.');
        const res = await rpc({action:'diary_lifecycle',date,operation,expected_rev:remote.rev});
        if (!res?.ok) throw new Error('다른 기기의 변경 내용을 먼저 확인해 주세요.');
        const current = await diary.get(date);
        if (!stopped && current && current.savedAt === cur.savedAt && (current.diaryGeneration || 0) === (cur.diaryGeneration || 0)) {
          let next = {...current,diaryState:res.state,diaryGeneration:res.generation,diaryRev:res.rev,diaryRecreate:false};
          if (operation === 'purge') next = {date,savedAt:cur.savedAt,diaryState:'purged',diaryGeneration:res.generation,diaryRev:res.rev};
          if (operation === 'remove-photo') { next.photo=null; delete next.photoPath; delete next.photoSha256; next.photo_none=true; }
          await diary.put(next); pendingDiary.delete(date);
        }
        onChange?.({kind:'diary'});
        return res;
      } finally {
        lifecycleBusy=false;
        if (!stopped) schedule(0);
      }
    }

    return {
      state,
      changeDiary,
      get lifecycleReady(){return lifecycleReady;},
      run,
      // 15초마다 오는 로그인 확인에서 부른다. 바뀐 게 없으면 1분에 한 번만 서버 상태를 본다.
      tick() { if (meta.dirty || pendingDiary.size || migrateLeft || failed.size || Date.now() - checkedAt > STATUS_EVERY) return run(); return Promise.resolve(); },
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
