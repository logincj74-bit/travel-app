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

window.createDiary = function createDiary({ esc, notify, icon }) {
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
  let loading = true;
  let error = '';
  let preview = {};
  let selection = 0;
  const drafts = new Map();

  function db() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open('travel-diary', 1);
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
      const keys = store.getAllKeys();
      const entry = store.get(date);
      tx.oncomplete = () => resolve({ keys: keys.result, entry: entry.result || null });
      tx.onabort = () => reject(tx.error);
    });
  }

  async function write(entry) {
    const connection = await db();
    return new Promise((resolve, reject) => {
      const tx = connection.transaction('entries', 'readwrite');
      tx.objectStore('entries').put(entry);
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
      ${entries.length ? `<div class="diary-picker"><label class="field">지난 일기<select class="input" name="archive" ${draft?.busy ? 'disabled' : ''}><option value="">날짜 선택</option>
        ${entries.map(date => `<option value="${date}" ${date === selected ? 'selected' : ''}>${dateLabel(date)}</option>`).join('')}</select></label></div>` : ''}
      ${loading ? '<p class="card" role="status">일기를 불러오는 중이에요.</p>' : error ? `<p class="card" role="alert">${error}</p><button class="btn line" data-diary="retry">다시 불러오기</button>`
        : draft ? editor(draft) : saved ? reading() : ''}
      <p class="small muted">일기와 사진은 이 기기의 브라우저에 저장돼요.</p>`;
    const writing = target.querySelector('[name="writing"]');
    if (writing) fitPaper(writing);
  }

  function fitPaper(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = textarea.scrollHeight + 'px';
  }

  function dateField(disabled) {
    return `<label class="diary-date">
      <span>${dateLabel(selected)}</span>
      <input type="date" aria-label="기록 날짜" name="date" min="1900-01-01" max="${dateKey()}" value="${selected}" ${disabled ? 'disabled' : ''}>
    </label>`;
  }

  function editor(draft) {
    return `<form class="diary-form col">
      <div class="diary-photo-box">${draft.photo ? imageMarkup(draft.photo, 'diary-photo') : '<p>오늘을 기억할 사진 한 장</p>'}</div>
      <div class="grid2">
        <button class="btn line" type="button" data-diary="camera" ${draft.busy ? 'disabled' : ''}>${icon(19)} 사진 촬영</button>
        <button class="btn line" type="button" data-diary="library" ${draft.busy ? 'disabled' : ''}>사진 보관함</button>
      </div>
      <input type="file" name="camera" accept="image/*" capture="environment" hidden>
      <input type="file" name="library" accept="image/*" hidden>
      <div class="diary-paper">
        <label class="sr-only" for="diary-writing">세 줄 일기</label>
        <textarea id="diary-writing" name="writing" class="diary-ruled" rows="3" maxlength="482" placeholder="오늘의 이야기를 세 줄로 남겨 보세요." ${draft.saving ? 'disabled' : ''}>${esc(draft.lines.join('\n'))}</textarea>
        <div class="diary-signature">
          ${dateField(draft.busy)}
          <span aria-hidden="true">/</span>
          <input type="text" name="place" aria-label="기록 장소" maxlength="45" placeholder="장소에서" value="${esc(draft.place)}" ${draft.saving ? 'disabled' : ''}>
        </div>
      </div>
      <div class="${saved ? 'grid2' : ''}">
        ${saved ? `<button class="btn ghost" type="button" data-diary="cancel" ${draft.busy ? 'disabled' : ''}>취소</button>` : ''}
        <button class="btn primary" type="submit" ${draft.busy ? 'disabled' : ''}>${draft.saving ? '저장 중…' : draft.busy ? '사진 준비 중…' : '일기 저장'}</button>
      </div>
    </form>`;
  }

  function reading() {
    return `<article class="diary-page">
      ${imageMarkup(saved.photo, 'diary-photo')}
      <div class="diary-paper">
        <div class="diary-ruled diary-ruled-reading">${esc(saved.lines.join('\n'))}</div>
        <div class="diary-signature">
          <time datetime="${saved.date}">${dateLabel(saved.date)}</time>
          ${saved.place ? `<span aria-hidden="true">/</span><span>${esc(saved.place)}</span>` : ''}
        </div>
      </div>
    </article>
    <div class="grid2">
      <button class="btn line" data-diary="edit">일기 수정</button>
      <label class="btn line diary-date diary-new-date"><span>다른 날짜</span><input type="date" aria-label="다른 날짜" name="date" min="1900-01-01" max="${dateKey()}" value="${selected}"></label>
    </div>`;
  }

  async function openDate(date) {
    selected = date;
    const token = ++selection;
    loading = true;
    error = '';
    saved = null;
    releasePreview();
    show();
    try {
      const result = await records(date);
      if (token !== selection) return;
      entries = result.keys.sort().reverse();
      saved = result.entry;
      if (!saved && !drafts.has(date)) drafts.set(date, { lines: [], photo: null, place: '' });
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
      const action = event.target.closest('[data-diary]')?.dataset.diary;
      if (action === 'camera' || action === 'library') view.querySelector(`[name="${action}"]`)?.click();
      if (action === 'retry') openDate(selected);
      if (action === 'edit' && saved) {
        drafts.set(selected, { photo: saved.photo, lines: [...saved.lines], place: saved.place || '' });
        show();
      }
      if (action === 'cancel') { drafts.delete(selected); show(); }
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
      if (!draft || draft.busy) return;
      if (!draft.photo) { notify('사진을 한 장 담아 주세요'); return; }
      const lines = draft.lines.map(line => line.trim());
      if (!lines.some(Boolean)) { notify('오늘의 이야기를 한 줄 이상 적어 주세요'); return; }
      const entry = { date, photo: draft.photo, lines, place: (draft.place || '').trim() };
      draft.saving = draft.busy = true;
      show();
      try {
        await write(entry);
        drafts.delete(date);
        entries = Array.from(new Set([...entries, date])).sort().reverse();
        if (date === selected) saved = entry;
        notify('오늘의 기록을 저장했어요');
      } catch (failure) { notify('일기를 저장하지 못했어요. 기기의 저장 공간을 확인해 주세요.'); }
      finally { draft.saving = draft.busy = false; if (date === selected) show(); }
    });
    if (loading && !selection) openDate(selected);
    else show();
  }

  return { mount };
};
