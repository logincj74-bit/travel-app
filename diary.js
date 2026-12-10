'use strict';

window.scaleTravelPhoto = async function scaleTravelPhoto(file, maxEdge = 1600) {
    if (file.type && !file.type.startsWith('image/')) throw new Error('image type');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = url;
      });
      const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d', { alpha: false });
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return await new Promise((resolve, reject) => canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new Error('image conversion')), 'image/jpeg', 0.85
      ));
    } finally { URL.revokeObjectURL(url); }
  };

window.createDiary = function createDiary({ esc, notify, icon, accountId, onSaved, storageNote, lifecycleReady, changeDiary }) {
  const dateKey = (date = new Date()) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, i) => String(part).padStart(i ? 2 : 4, '0')).join('-');
  const dateLabel = (date) => {
    const [year, month, day] = date.split('-').map(Number);
    return `${year}년 ${month}월 ${day}일`;
  };
  let selected = dateKey();
  let target = null;
  let database;
  let entries = [];
  let saved = null;
  let trash = [];
  let trashOpen = false;
  let lifecycleBusy = false;
  let tombstone = null;
  let loading = true;
  let error = '';
  let preview = {};
  let selection = 0;
  const drafts = new Map();

  function db() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        if(!accountId){reject(new Error('로그인이 필요해요'));return;}
        const request = indexedDB.open('travel-diary:' + accountId, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('entries', { keyPath: 'date' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }).catch((failure) => { database = undefined; throw failure; });
    }
    return database;
  }

  async function records(date) {
    const connection = await db();
    return new Promise((resolve, reject) => {
      const tx = connection.transaction('entries', 'readonly');
      const store = tx.objectStore('entries');
      const all = store.getAll();
      const entry = store.get(date);
      tx.oncomplete = () => resolve({ keys: (all.result||[]).filter(x=>!x.diaryState||x.diaryState==='active').map(x=>x.date), trash: (all.result||[]).filter(x=>x.diaryState==='trash').sort((a,b)=>b.date.localeCompare(a.date)), entry: entry.result || null });
      tx.onabort = () => reject(tx.error);
    });
  }

  async function write(entry) {
    const connection = await db();
    return new Promise((resolve, reject) => {
      const tx = connection.transaction('entries', 'readwrite');
      const store=tx.objectStore('entries');
      const request=store.get(entry.date);
      request.onsuccess=()=>{
        const old=request.result, before=old?.diaryGeneration||0, after=entry.diaryGeneration||0;
        if (old && (before>after || (before===after && old.diaryState && old.diaryState!=='active'
            && (entry.diaryState||'active')==='active' && !(old.diaryState==='purged' && entry.diaryRecreate)))) {
          tx.abort(); return;
        }
        store.put(entry);
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  }

  function releasePreview() {
    if (preview.url) URL.revokeObjectURL(preview.url);
    preview = {};
  }

  function imageMarkup(blob, className) {
    if (preview.blob !== blob) {
      releasePreview();
      preview = { blob, url: URL.createObjectURL(blob) };
    }
    return `<img class="${className}" src="${esc(preview.url)}" alt="${dateLabel(selected)} 일기 사진">`;
  }

  function show() {
    if (!target?.isConnected) return;
    const draft = drafts.get(selected);
    target.innerHTML = `
      ${lifecycleReady?.() ? `<button class="btn line" data-diary="toggle-trash" ${lifecycleBusy?'disabled':''}>${trashOpen?'일기로 돌아가기':'세줄일기 휴지통 ('+trash.length+')'}</button>` : ''}
      ${trashOpen ? trashMarkup() : `
      ${entries.length ? `<div class="diary-picker"><label class="field">지난 일기<select class="input" name="archive" ${draft?.busy ? 'disabled' : ''}><option value="">날짜 선택</option>
        ${entries.map(date => `<option value="${date}" ${date === selected ? 'selected' : ''}>${dateLabel(date)}</option>`).join('')}</select></label></div>` : ''}
      ${loading ? '<p class="card" role="status">일기를 불러오는 중이에요.</p>' : error ? `<p class="card" role="alert">${error}</p><button class="btn line" data-diary="retry">다시 불러오기</button>`
        : draft ? editor(draft) : saved ? reading() : tombstone ? deletedMarkup() : ''}`}
      <p class="small muted" data-diary-storage>${esc(storageNote ? storageNote() : '일기와 사진은 이 기기의 브라우저에 저장돼요.')}</p>`;
    const writing = target.querySelector('[name="writing"]');
    if (writing) fitPaper(writing);
  }

  function deletedMarkup() {
    const choose=`<label class="field">다른 날짜<input class="input" type="date" name="date" min="1900-01-01" max="${dateKey()}" value="${selected}"></label>`;
    if (tombstone.diaryState === 'trash') return '<p class="card">이 날짜의 일기는 휴지통에 있어요. 복원한 뒤 수정할 수 있어요.</p><button class="btn line" data-diary="toggle-trash">휴지통 보기</button>'+choose;
    return '<p class="card">이 날짜의 이전 일기는 삭제되었어요.</p><button class="btn line" data-diary="recreate">새 일기 작성</button>'+choose;
  }
  function trashMarkup() {
    if (!trash.length) return '<p class="card">휴지통이 비어 있어요.</p>';
    return `<section class="col"><p class="small muted">직접 삭제하기 전까지 일기와 사진을 보관해요.</p>
      ${trash.map(e=>`<article class="card col"><strong>${dateLabel(e.date)}</strong><p>${e.diaryNeedsFetch?'사진과 최신 기록을 다시 불러오는 중이에요.':esc((e.lines||[]).join(' / '))}</p><div class="grid2">
      <button class="btn line" data-diary="restore" data-date="${e.date}" ${lifecycleBusy||e.diaryNeedsFetch?'disabled':''}>복원</button>
      <button class="btn line" data-diary="purge" data-date="${e.date}" ${lifecycleBusy||e.diaryNeedsFetch?'disabled':''}>앱에서 영구 삭제</button></div></article>`).join('')}
      <button class="btn line" data-diary="empty-trash" ${lifecycleBusy||trash.some(e=>e.diaryNeedsFetch)?'disabled':''}>휴지통 비우기</button></section>`;
  }
  async function applyLifecycle(action, dates) {
    if (lifecycleBusy || !lifecycleReady?.() || !changeDiary) { notify('서버 연결을 확인해 주세요.'); return; }
    lifecycleBusy = true; show();
    let count=0;
    try {
      for (const date of dates) {
        const entry = (await records(date)).entry;
        if (!entry) continue;
        await changeDiary(date, action, entry);
        drafts.delete(date); count++;
      }
      notify(action==='restore'?'일기를 복원했어요.':action==='trash'?'일기를 휴지통으로 옮겼어요.':action==='remove-photo'?'사진을 삭제했어요. 글은 그대로예요.': '앱에서 일기 '+count+'건을 삭제했어요.');
    } catch (e) { notify((count?count+'건 처리 후 중단. ':'')+(e?.message||'서버 연결을 확인해 주세요.')); }
    finally { lifecycleBusy=false; await openDate(selected); }
  }

  function fitPaper(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = textarea.scrollHeight + 'px';
  }

  const alignments = ['left', 'center', 'right'];
  const alignmentLabels = { left: '왼쪽', center: '가운데', right: '오른쪽' };
  const alignment = (entry) => alignments.includes(entry?.align) ? entry.align : 'left';
  const font = (entry) => entry?.font === 'serif' ? 'serif' : 'sans';
  const paperStyle = (entry) => `data-align="${alignment(entry)}" data-font="${font(entry)}"`;

  function diaryTools(draft) {
    const align = alignment(draft);
    return `<div class="diary-tools" role="group" aria-label="글 모양">
      <button type="button" data-diary="align" aria-label="글 정렬: ${alignmentLabels[align]}" title="글 정렬 바꾸기" ${draft.saving ? 'disabled' : ''}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
          <path d="M3 4h18m-18 8h18m-18 8h18"/><path data-alignment-lines d="${shortLines(align)}"/>
        </svg>
      </button>
      <button type="button" class="diary-font-button" data-diary="font" aria-label="명조체" aria-pressed="${font(draft) === 'serif'}" title="기본 글꼴과 명조체 전환" ${draft.saving ? 'disabled' : ''}>가</button>
    </div>`;
  }

  function shortLines(align) {
    return { left: 'M3 8h11m-11 8h11', center: 'M6 8h12m-12 8h12', right: 'M10 8h11m-11 8h11' }[align];
  }

  function dateField(disabled) {
    return `<label class="diary-date">
      <span>${dateLabel(selected)}</span>
      <input type="date" aria-label="기록 날짜" name="date" min="1900-01-01" max="${dateKey()}" value="${selected}" ${disabled ? 'disabled' : ''}>
    </label>`;
  }

  // Clear only the draft attachment. A saved entry is never overwritten until Save succeeds.
  function removeDraftPhoto(draft) {
    if (!draft || draft.busy || !draft.photo) return false;
    draft.photo = null;
    releasePreview();
    return true;
  }

  function editor(draft) {
    return `<form class="diary-form col">
      ${draft.conflict?'<p class="card" role="alert">다른 기기에서 이 일기를 변경했어요. 아래 작성 중인 글을 복사한 뒤 취소하여 최신 기록을 확인해 주세요. 덮어쓰지 않도록 저장을 막았어요.</p>':''}
      <div class="diary-photo-box">${draft.photo ? imageMarkup(draft.photo, 'diary-photo') : '<p class="diary-photo-prompt"><img class="diary-camera-photo" src="diary-camera.jpg?v=0.6.83" width="96" height="96" alt="이청의 카메라"><span>오늘을 기억할 사진 한 장</span></p>'}</div>
      ${draft.photo ? `<button class="btn line diary-remove-photo" type="button" data-diary="remove-photo" ${draft.busy ? 'disabled' : ''}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5"/></svg>사진 삭제</button>` : ''}
      <div class="grid2">
        <button class="btn line" type="button" data-diary="camera" ${draft.busy ? 'disabled' : ''}>${icon(19)} 사진 촬영</button>
        <button class="btn line" type="button" data-diary="library" ${draft.busy ? 'disabled' : ''}>사진 보관함</button>
      </div>
      <input type="file" name="camera" accept="image/*" capture="environment" hidden>
      <input type="file" name="library" accept="image/*" hidden>
      <div class="diary-paper" ${paperStyle(draft)}>
        <label class="sr-only" for="diary-writing">세 줄 일기</label>
        <textarea id="diary-writing" name="writing" class="diary-ruled" rows="3" maxlength="482" placeholder="오늘의 이야기를 세 줄로 남겨 보세요." ${draft.saving ? 'disabled' : ''}>${esc(draft.lines.join('\n'))}</textarea>
        <div class="diary-paper-footer">
          ${diaryTools(draft)}
          <div class="diary-signature">
            ${dateField(draft.busy)}
            <span aria-hidden="true">/</span>
            <input type="text" name="place" aria-label="기록 장소" maxlength="45" placeholder="장소에서" value="${esc(draft.place)}" ${draft.saving ? 'disabled' : ''}>
          </div>
        </div>
      </div>
      <div class="${saved || tombstone || draft.conflict ? 'grid2' : ''}">
        ${saved || tombstone || draft.conflict ? `<button class="btn ghost" type="button" data-diary="cancel" ${draft.busy ? 'disabled' : ''}>취소</button>` : ''}
        <button class="btn primary" type="submit" ${draft.busy || draft.conflict ? 'disabled' : ''}>${draft.saving ? '저장 중…' : draft.busy ? '사진 준비 중…' : '일기 저장'}</button>
      </div>
    </form>`;
  }

  function reading() {
    return `<article class="diary-page">
      ${saved.photo ? imageMarkup(saved.photo, 'diary-photo') : ''}
      <div class="diary-paper" ${paperStyle(saved)}>
        <div class="diary-ruled diary-ruled-reading">${esc(saved.lines.join('\n'))}</div>
        <div class="diary-paper-footer">
          <div class="diary-signature">
            <time datetime="${saved.date}">${dateLabel(saved.date)}</time>
            ${saved.place ? `<span aria-hidden="true">/</span><span>${esc(saved.place)}</span>` : ''}
          </div>
        </div>
      </div>
    </article>
    <div class="grid2">
      <button class="btn line" data-diary="edit">일기 수정</button>
      <label class="btn line diary-date diary-new-date"><span>다른 날짜</span><input type="date" aria-label="다른 날짜" name="date" min="1900-01-01" max="${dateKey()}" value="${selected}"></label>
    </div>
    ${lifecycleReady?.() ? `<div class="grid2">${saved.photo?`<button class="btn line" data-diary="delete-saved-photo" ${lifecycleBusy?'disabled':''}>사진 삭제</button>`:''}<button class="btn line" data-diary="trash" ${lifecycleBusy?'disabled':''}>일기 삭제</button></div>` : ''}`;
  }

  async function openDate(date) {
    selected = date;
    const token = ++selection;
    loading = true;
    error = '';
    saved = null; tombstone = null;
    releasePreview();
    show();
    try {
      const result = await records(date);
      if (token !== selection) return;
      entries = result.keys.sort().reverse(); trash=result.trash;
      if (result.entry?.diaryState && result.entry.diaryState !== 'active') { tombstone=result.entry; if (!drafts.get(date)?.diaryRecreate) drafts.delete(date); }
      else saved = result.entry;
      if (!saved && !tombstone && !drafts.has(date)) drafts.set(date, { lines: [], photo: null, place: '' });
    } catch (failure) {
      if (token !== selection) return;
      error = '이 브라우저의 일기 저장 공간을 열지 못했어요.';
    }
    loading = false;
    show();
  }

  function mount(node) {
    target = node;
    if (!target) { releasePreview(); return; }
    const view = target;
    view.addEventListener('click', (event) => {
      const control = event.target.closest('[data-diary]');
      const action = control?.dataset.diary;
      if (action && lifecycleBusy) return;
      if (action === 'toggle-trash') { trashOpen=!trashOpen; show(); return; }
      if (action === 'recreate' && tombstone?.diaryState==='purged' && lifecycleReady?.()) {
        drafts.set(selected,{lines:[],photo:null,place:'',diaryGeneration:tombstone.diaryGeneration,diaryRecreate:true}); show(); return;
      }
      if (action === 'trash' && saved && window.confirm('이 날짜의 일기와 사진을 휴지통으로 옮길까요?')) { void applyLifecycle('trash',[selected]); return; }
      if (action === 'delete-saved-photo' && saved && window.confirm('사진만 삭제할까요? 일기 글은 그대로 유지돼요. 서버 파일과 백업 사본 정리는 별도로 진행됩니다.')) { void applyLifecycle('remove-photo',[selected]); return; }
      if (action === 'restore') { void applyLifecycle('restore',[control.dataset.date]); return; }
      if (action === 'purge' && window.confirm('이 일기를 앱에서 영구 삭제할까요? 앱에서 복원할 수 없으며 서버 파일과 백업 사본 정리는 별도로 진행됩니다.')) { void applyLifecycle('purge',[control.dataset.date]); return; }
      if (action === 'empty-trash' && window.confirm('휴지통의 모든 일기를 앱에서 삭제할까요? 복원할 수 없으며 서버 파일과 백업 사본 정리는 별도로 진행됩니다.')) { void applyLifecycle('purge',trash.map(e=>e.date)); return; }
      if (action === 'align' || action === 'font') {
        const draft = drafts.get(selected);
        const paper = control.closest('.diary-paper');
        if (!draft || draft.saving || !paper) return;
        if (action === 'align') {
          draft.align = alignments[(alignments.indexOf(alignment(draft)) + 1) % alignments.length];
          paper.dataset.align = draft.align;
          control.setAttribute('aria-label', '글 정렬: ' + alignmentLabels[draft.align]);
          control.querySelector('[data-alignment-lines]').setAttribute('d', shortLines(draft.align));
        } else {
          draft.font = font(draft) === 'serif' ? 'sans' : 'serif';
          paper.dataset.font = draft.font;
          control.setAttribute('aria-pressed', String(draft.font === 'serif'));
        }
        fitPaper(paper.querySelector('[name="writing"]'));
        return;
      }
      if (action === 'camera' || action === 'library') view.querySelector(`[name="${action}"]`)?.click();
      if (action === 'remove-photo') {
        const draft = drafts.get(selected);
        if (!draft || draft.busy || !draft.photo) return;
        if (!window.confirm(saved ? '편집 중인 사진을 제거할까요? 기존에 저장된 일기는 저장하기 전까지 유지됩니다.' : '촬영하거나 선택한 사진을 삭제할까요? 작성한 글은 유지됩니다.')) return;
        if (removeDraftPhoto(draft)) {
          show();
          notify('사진을 제거했어요. 글은 그대로 유지됩니다.');
        }
        return;
      }
      if (action === 'retry') openDate(selected);
      if (action === 'edit' && saved) {
        drafts.set(selected, { photo: saved.photo, lines: [...saved.lines], place: saved.place || '', align: alignment(saved), font: font(saved),
          savedPhoto: saved.photo, photoPath: saved.photoPath, photoSha256: saved.photoSha256, diaryGeneration:saved.diaryGeneration, diaryRev:saved.diaryRev });
        show();
      }
      if (action === 'cancel') { drafts.delete(selected); releasePreview(); void openDate(selected); }
    });
    view.addEventListener('input', ({ target: input }) => {
      const draft = drafts.get(selected);
      if (!draft) return;
      if (input.name === 'place') draft.place = input.value;
      if (input.name === 'writing') {
        draft.lines = input.value.split('\n');
        input.setCustomValidity(draft.lines.length > 3 ? '줄바꿈은 두 번까지 넣을 수 있어요.' : '');
        fitPaper(input);
      }
    });
    view.addEventListener('change', async ({ target: input }) => {
      if (input.name === 'date' || input.name === 'archive') {
        if (input.value && input.value !== selected && input.validity.valid) openDate(input.value);
        else if (input.name === 'date') input.value = selected;
        return;
      }
      const file = input.files?.[0];
      const date = selected;
      const draft = drafts.get(date);
      if (!file || !draft || draft.busy) return;
      draft.busy = true;
      show();
      try { draft.photo = await window.scaleTravelPhoto(file); }
      catch (failure) { notify('사진을 열지 못했어요. 다른 사진이나 JPEG·PNG 파일을 골라 주세요.'); }
      finally { draft.busy = false; if (date === selected) show(); }
    });
    view.addEventListener('submit', async (event) => {
      event.preventDefault();
      const date = selected;
      const draft = drafts.get(date);
      if (!draft || draft.busy || draft.conflict || lifecycleBusy) return;
      if (!draft.photo) { if (!lifecycleReady?.() || (saved?.photo && !draft.diaryRecreate)) { notify('사진을 한 장 담아 주세요. 기존 사진만 지우려면 일기 화면의 사진 삭제를 이용해 주세요.'); return; } }
      const lines = draft.lines.map(line => line.trim());
      if (!lines.some(Boolean)) { notify('오늘의 이야기를 한 줄 이상 적어 주세요'); return; }
      if (lines.length > 3) { notify('줄바꿈은 두 번까지 넣을 수 있어요'); return; }
      const entry = { date, photo: draft.photo, lines, place: (draft.place || '').trim(), align: alignment(draft), font: font(draft), savedAt: new Date().toISOString() };
      // v0.6.83: 사진을 바꾸지 않고 글만 고치면 이미 서버에 올린 사진 파일을 그대로 쓴다(다시 올리지 않음)
      if (draft.diaryGeneration) entry.diaryGeneration=draft.diaryGeneration;
      if (draft.diaryRev) entry.diaryRev=draft.diaryRev;
      if (draft.diaryRecreate) entry.diaryRecreate=true;
      if (draft.photoPath && draft.photo === draft.savedPhoto) { entry.photoPath = draft.photoPath; entry.photoSha256 = draft.photoSha256; }
      draft.saving = draft.busy = true;
      show();
      try {
        await write(entry);
        drafts.delete(date);
        entries = Array.from(new Set([...entries, date])).sort().reverse();
        if (date === selected) { saved = entry; tombstone=null; }
        notify('오늘의 기록을 저장했어요');
        onSaved?.(date);
      } catch (failure) { notify('일기를 저장하지 못했어요. 기기의 저장 공간을 확인해 주세요.'); }
      finally { draft.saving = draft.busy = false; if (date === selected) show(); }
    });
    if (loading && !selection) openDate(selected);
    else if (staleView) refresh();
    else show();
  }

  // v0.6.72: 서버 백업(personal-sync.js)이 쓰는 목록·읽기·쓰기. 사진은 Blob 그대로 다룬다.
  async function list() {
    const connection = await db();
    return new Promise((resolve, reject) => {
      const tx = connection.transaction('entries', 'readonly');
      const all = tx.objectStore('entries').getAll();
      tx.oncomplete = () => resolve((all.result || []).map(entry => ({ date: entry.date, savedAt: entry.savedAt || '', diaryState:entry.diaryState, diaryGeneration:entry.diaryGeneration, diaryRecreate:entry.diaryRecreate, diaryRev:entry.diaryRev, diaryNeedsFetch:entry.diaryNeedsFetch, hasPhoto:!!entry.photo })));
      tx.onabort = () => reject(tx.error);
    });
  }
  // 서버에서 받은 일기가 생기면 지금 보는 화면을 다시 읽는다. 쓰고 있는 글(사진·글자가 있는 초안)은 건드리지 않는다.
  // 화면이 꺼져 있을 때 온 서버 변경은 다시 열 때 반영한다(다른 기기의 휴지통·복원·새 일기)
  let staleView = false;
  function refresh() {
    if (!target?.isConnected) { staleView = true; return; }
    staleView = false;
    const draft = drafts.get(selected);
    if (draft && (draft.busy || draft.photo || draft.lines.some(line => line.trim()))) {
      const date=selected;
      records(date).then(result => {
        if (date!==selected) return;
        entries=result.keys.sort().reverse(); trash=result.trash;
        const latest=result.entry;
        if (latest && (latest.diaryGeneration||0) > (draft.diaryGeneration||0)) {
          draft.conflict=true; draft.photo=null; releasePreview();
          saved=latest.diaryState==='active'?latest:null;
          tombstone=saved?null:latest;
        }
        show();
      }).catch(() => {});
      return;
    }
    if (draft) drafts.delete(selected);
    openDate(selected);
  }
  function note() { const node = target?.querySelector('[data-diary-storage]'); if (node && storageNote) node.textContent = storageNote(); const has=!!target?.querySelector('[data-diary="toggle-trash"]'); if (target?.isConnected && has!==!!lifecycleReady?.() && !loading) show(); }

  return { mount, readReportEntry: async date => { const e=(await records(date)).entry; return e?.diaryState && e.diaryState!=='active'?null:e; },
    list, get: async date => (await records(date)).entry, put: write, refresh, note };
};
