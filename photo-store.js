// v0.6.82 사진 저장소(Supabase Storage) 도우미 — 함께 여행·길동무 여행 사진, 프로필, 길동무 화면 대표 사진,
// v0.6.83부터 개인 세줄일기 사진(personal-sync.js)이 같이 쓴다.
// - 올릴 때마다 새 파일 이름(폴더/{uuid}.jpg). 같은 경로를 덮어쓰지 않는다.
// - 보기: 서명된 주소(1시간)를 경로별로 기억해 두었다가 다시 쓴다(경로가 바뀔 때만 새로 받음 → 불필요한 재조회 없음).
// - 서버 준비 전(travel_photo 함수 없음)이면 ready=false → 화면은 기존 방식(base64)으로 동작한다.
(() => {
  'use strict';
  const TTL = 3600;               // 서명 주소 유효 시간(초)
  const REUSE = (TTL - 300) * 1000; // 만료 5분 전까지 다시 쓴다
  const cache = new Map();        // bucket|path → { url, until }
  const MISSING = new Set(['PGRST202', '42883']);
  const MAX = 1048576;            // 버킷 한도(1MiB). 운영자 승인 없이 바꾸지 않는다

  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c =>
    (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));

  function toBlob(dataUrl) {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl || '');
    if (!m) throw Object.assign(new Error('invalid photo'), { code: 'invalid_photo' });
    const bin = atob(m[1]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'image/jpeg' });
  }

  // 서버 함수 호출. 함수가 없으면 code 'not_ready'.
  async function rpc(client, input) {
    const { data, error } = await client.rpc('travel_photo', { input });
    if (error) throw Object.assign(new Error(String(error.message || 'photo')), { code: MISSING.has(error.code) ? 'not_ready' : error.code, detail: error.message });
    return data;
  }

  // 올리기: 성공하면 경로를 돌려준다. 실패하면 아무것도 바뀌지 않는다(code: too_large · forbidden · upload_failed).
  async function upload(client, bucket, folder, dataUrl) { return uploadBlob(client, bucket, folder, toBlob(dataUrl)); }
  // v0.6.83: 이미 JPEG Blob인 사진(세줄일기)은 다시 압축하지 않고 그대로 올린다.
  async function uploadBlob(client, bucket, folder, blob) {
    if (blob.size > MAX) throw Object.assign(new Error('too large'), { code: 'too_large' });
    const path = folder + '/' + newId() + '.jpg';
    const { error } = await client.storage.from(bucket).upload(path, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' });
    if (error) {
      const status = Number(error.statusCode || error.status || 0);
      throw Object.assign(new Error('upload'), { code: status === 403 || /row-level security|unauthorized/i.test(String(error.message)) ? 'forbidden' : 'upload_failed' });
    }
    return path;
  }

  // 보기 주소 여러 개를 한 번에(기억해 둔 것은 다시 받지 않음). 실패한 경로는 빠진다.
  async function urls(client, bucket, paths) {
    const now = Date.now();
    const out = {};
    const need = [];
    for (const path of new Set(paths.filter(Boolean))) {
      const hit = cache.get(bucket + '|' + path);
      if (hit && hit.until > now) out[path] = hit.url; else need.push(path);
    }
    if (need.length) {
      const { data, error } = await client.storage.from(bucket).createSignedUrls(need, TTL);
      if (!error && Array.isArray(data)) for (const row of data) {
        if (row?.signedUrl && !row.error && row.path) { cache.set(bucket + '|' + row.path, { url: row.signedUrl, until: now + REUSE }); out[row.path] = row.signedUrl; }
      }
    }
    return out;
  }
  async function url(client, bucket, path) { return path ? (await urls(client, bucket, [path]))[path] || '' : ''; }

  // PDF처럼 그림 데이터가 필요한 곳: 받아서 data URL로
  async function dataUrl(client, bucket, path) {
    const src = await url(client, bucket, path);
    if (!src) return '';
    const res = await fetch(src);
    if (!res.ok) return '';
    const blob = await res.blob();
    return await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
  }

  // v0.6.83: 파일 그대로 받기(해시 확인용). 실패하면 null
  async function download(client, bucket, path) {
    const src = await url(client, bucket, path);
    if (!src) return null;
    const res = await fetch(src, { cache: 'no-store' });
    if (!res.ok) { cache.delete(bucket + '|' + path); return null; }
    const blob = await res.blob();
    return blob.type === 'image/jpeg' ? blob : new Blob([blob], { type: 'image/jpeg' });
  }
  async function sha256(blob) {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  }
  async function migratePersonal(client, member, kind, source, isCurrent) {
    if (!source || !isCurrent()) return false;
    const blob = toBlob(source);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length < 5 || bytes.length > MAX || bytes[0] !== 255 || bytes[1] !== 216 ||
        bytes[2] !== 255 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return false;
    const [hash, sourceHash] = await Promise.all([sha256(blob), sha256(new Blob([source]))]);
    if (!isCurrent()) return false;
    const path = await uploadBlob(client, 'personal-photos', member + '/' + kind, blob);
    const copy = await download(client, 'personal-photos', path);
    if (!copy || copy.size !== blob.size || await sha256(copy) !== hash || !isCurrent()) return false;
    const result = await rpc(client, { action: 'me-migrate', kind, path, size: blob.size, source_sha: sourceHash });
    return result.saved === true;
  }

  // 로그아웃·계정 전환 때 이전 계정의 보기 주소를 잊는다
  function clear() { cache.clear(); }

  window.travelPhotoStore = { rpc, upload, uploadBlob, urls, url, dataUrl, download, sha256, migratePersonal, clear, newId, MAX, _cache: cache };
})();
