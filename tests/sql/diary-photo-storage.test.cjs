// v0.6.83 개인 세줄일기 사진 Storage SQL 검사 (로컬 PostgreSQL + 가짜 storage 스키마, 운영 접속 없음)
// 준비: password-recovery-mock → password-recovery → diary-photo-mock → diary-photo → photo-storage-mock → photo-storage
//       → personal-backup → db-drafts/diary-photo-storage.sql
// 실행: PGURL=postgres://postgres@localhost:5432/pr node tests/sql/diary-photo-storage.test.cjs   (npm i pg 필요)
const { Client } = require('pg');
const assert = require('assert/strict');
const crypto = require('crypto');
const url = process.env.PGURL;
if (!url) { console.log('SKIP: PGURL 없음'); process.exit(0); }
const id = n => '00000000-0000-4000-8000-0000000009' + String(n).padStart(2, '0');
const ME = id(1), OTHER = id(2), OP = id(3);
const sid = u => '1' + u.slice(1);
const DAY = '2026-11-03', DAY2 = '2026-11-04', NEW = '2026-11-05';
let passed = 0; const pass = n => { passed++; console.log('PASS: ' + n); };
async function db() { const c = new Client({ connectionString: url }); await c.connect(); return c; }
async function as(user, sql, args = []) {
  const c = await db();
  try {
    await c.query('begin');
    await c.query('select set_config($1,$2,true)', ['request.jwt.claims', user ? JSON.stringify({ sub: user, session_id: sid(user), role: 'authenticated' }) : '']);
    await c.query('set local role ' + (user ? 'authenticated' : 'anon'));
    const r = await c.query(sql, args); await c.query('commit');
    return r.rows;
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { await c.end(); }
}
const backup = async (user, input) => (await as(user, 'select public.travel_personal_backup($1::jsonb) v', [input]))[0].v;
const admin = async (sql, args = []) => { const c = await db(); try { return (await c.query(sql, args)).rows; } finally { await c.end(); } };
const fails = async (p, re) => { try { await p; } catch (e) { assert.match(e.message, re); return; } assert.fail('expected failure ' + re); };
const u = () => crypto.randomUUID();
const jpeg = tag => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('photo-' + tag), Buffer.from([0xff, 0xd9])]);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const b64 = b => 'data:image/jpeg;base64,' + b.toString('base64');
const path = (user, day) => `${user}/diary/${day}/${u()}.jpg`;
// Storage 서비스처럼: 그 회원 권한으로 objects 행을 넣는다(정책이 판단). 크기는 metadata.size
const upload = (user, name, bytes) => as(user, 'insert into storage.objects(bucket_id, name, owner, owner_id, metadata) values ($1,$2,$3::uuid,$4,$5) returning name',
  ['personal-photos', name, user, user, { size: bytes.length, mimetype: 'image/jpeg' }]);
const entry = (day, extra) => ({ date: day, lines: ['첫 줄', '둘째 줄'], place: '제주', align: 'center', font: 'serif', savedAt: '2026-11-03T10:00:00.000Z', ...extra });
const row = async day => (await admin(`select body, legacy_body, saved_at from travel_shared.personal_backups where owner=$1 and kind='diary' and item=$2`, [ME, day]))[0];

(async () => {
  await admin(`delete from travel_shared.personal_backups where owner::text like '%0009__'; delete from storage.objects where name like '%0009__/%';
    delete from travel_shared.retired_photo_objects where path like '%0009__/%';
    delete from travel_shared.app_operator where account::text like '%0009__'; delete from auth.sessions where user_id::text like '%0009__'; delete from auth.users where id::text like '%0009__';`);
  await admin(`insert into auth.users(id,email) values ('${ME}','m@example.com'),('${OTHER}','o@example.com'),('${OP}','op@example.com');
    insert into auth.sessions values ('${sid(ME)}','${ME}'),('${sid(OTHER)}','${OTHER}'),('${sid(OP)}','${OP}');
    insert into travel_shared.app_operator values ('${OP}');`);

  // 예전 앱(v0.6.82)이 올린 base64 일기 2건
  const old1 = jpeg('old1'), old2 = jpeg('old2');
  await backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo: b64(old1) }) });
  await backup(ME, { action: 'put_diary', date: DAY2, entry: entry(DAY2, { photo: b64(old2), savedAt: '2026-11-04T09:00:00.000Z' }) });
  let st = await backup(ME, { action: 'status' });
  assert.equal(st.photo_storage, true);
  assert.deepEqual(st.diary.map(d => [d.date, d.photo]), [[DAY, 'base64'], [DAY2, 'base64']]);
  pass('status: 날짜별 사진 방식(base64)과 새 서버 표시(photo_storage)');

  // 경로 허용·거부 (Storage 정책)
  const p1 = path(ME, DAY); await upload(ME, p1, old1); pass('본인 일기 폴더에 올리기 허용');
  await fails(upload(OTHER, path(ME, DAY), old1), /row-level security/); pass('남의 일기 폴더 올리기 거부');
  await fails(upload(ME, `${ME}/diary/2026-11-3/${u()}.jpg`, old1), /row-level security/); pass('날짜 모양이 다르면 거부');
  await fails(upload(ME, `${ME}/diary/${DAY}/fixed.jpg`, old1), /row-level security/); pass('uuid 파일명이 아니면 거부');
  await fails(upload(null, path(ME, DAY), old1), /row-level security|permission denied/); pass('비회원 올리기 거부');
  const see = async (user, name) => (await as(user, 'select count(*)::int n from storage.objects where bucket_id=$1 and name=$2', ['personal-photos', name]))[0].n === 1;
  assert.ok(await see(ME, p1) && !(await see(OTHER, p1)) && !(await see(OP, p1)) && !(await see(null, p1))); pass('일기 사진은 본인만 봄(다른 회원·운영자·비회원 불가)');

  // 기존 사진 옮기기: 서버 원본과 SHA-256이 같아야
  const bad = jpeg('different'); const pBad = path(ME, DAY); await upload(ME, pBad, bad);
  await fails(backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo_path: pBad, photo_sha256: sha(bad), photo_size: bad.length }) }), /photo mismatch/);
  assert.equal((await row(DAY)).body.photo, b64(old1)); pass('원본과 다른 파일로 옮기기 거부(해시 불일치) → base64 그대로');
  await fails(backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo_path: path(ME, DAY), photo_sha256: sha(old1), photo_size: old1.length }) }), /photo not uploaded/);
  pass('올리지 않은 경로 기록 거부');
  await fails(backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo_path: p1, photo_sha256: sha(old1), photo_size: old1.length + 1 }) }), /photo not uploaded/);
  pass('크기가 다르면 기록 거부');
  const pOther = path(OTHER, DAY); await upload(OTHER, pOther, old1);
  await fails(backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo_path: pOther, photo_sha256: sha(old1), photo_size: old1.length }) }), /invalid input/);
  pass('남의 파일 경로 기록 거부');
  await fails(backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo_path: path(ME, DAY2), photo_sha256: sha(old1), photo_size: old1.length }) }), /invalid input/);
  pass('다른 날짜 폴더 경로 거부');
  await fails(backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo: b64(old1), photo_path: p1, photo_sha256: sha(old1), photo_size: old1.length }) }), /invalid input/);
  pass('base64와 경로를 함께 보내면 거부');

  const r1 = await backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo_path: p1, photo_sha256: sha(old1), photo_size: old1.length }) });
  assert.equal(r1.photo, 'storage');
  let saved = await row(DAY);
  assert.equal(saved.body.photo_path, p1); assert.ok(!('photo' in saved.body));
  assert.equal(saved.legacy_body.photo, b64(old1)); pass('같은 사진이면 파일로 옮기고 예전 base64 원본은 legacy_body에 보관');
  for (const k of ['date', 'lines', 'place', 'align', 'font', 'savedAt']) assert.deepEqual(saved.body[k], entry(DAY)[k]);
  assert.equal(new Date(saved.saved_at).toISOString(), '2026-11-03T10:00:00.000Z'); pass('일기 날짜·글·장소·글 모양·저장 시각 그대로');

  // 다시 실행(같은 경로) → 기록 늘지 않음, 원본 보관 유지
  const before = (await admin(`select count(*)::int n from travel_shared.personal_backups where owner=$1`, [ME]))[0].n;
  await backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo_path: p1, photo_sha256: sha(old1), photo_size: old1.length }) });
  assert.equal((await admin(`select count(*)::int n from travel_shared.personal_backups where owner=$1`, [ME]))[0].n, before);
  assert.equal((await row(DAY)).legacy_body.photo, b64(old1));
  assert.equal((await admin(`select count(*)::int n from travel_shared.retired_photo_objects where path=$1`, [p1]))[0].n, 0); pass('다시 실행해도 중복 기록·정리 목록 없음');

  // get_diary는 경로를 돌려준다(본인만)
  const got = await backup(ME, { action: 'get_diary', dates: [DAY] });
  assert.equal(got[0].entry.photo_path, p1); assert.equal(got[0].entry.photo_sha256, sha(old1));
  assert.deepEqual(await backup(OTHER, { action: 'get_diary', dates: [DAY] }), []); pass('get_diary: 본인 일기만, 경로·해시 포함');
  await fails(backup(OTHER, { action: 'get_diary', dates: [DAY], expected_owner: ME }), /access denied/); pass('다른 계정 토큰으로 보낸 요청 거부');
  await fails(backup(null, { action: 'status' }), /access denied|permission denied/); pass('비회원 거부');

  // 오래된 기기가 덮어쓰기 못 함
  const older = jpeg('older'); const pOld = path(ME, DAY); await upload(ME, pOld, older);
  const kept = await backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo_path: pOld, photo_sha256: sha(older), photo_size: older.length, savedAt: '2026-11-02T10:00:00.000Z' }) });
  assert.equal(kept.kept, true); assert.equal((await row(DAY)).body.photo_path, p1); pass('더 오래된 일기는 서버의 최신 사진을 덮어쓰지 않음');
  const kept2 = await backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo: b64(older), savedAt: '2026-11-02T10:00:00.000Z' }) });
  assert.equal(kept2.kept, true); assert.equal((await row(DAY)).body.photo_path, p1); pass('예전 앱(base64)의 오래된 일기도 덮어쓰지 않음');

  // 새로 고친 일기(더 최근): 새 파일로 바뀌고 예전 파일은 정리 목록에만
  const edited = jpeg('edited'); const pNew = path(ME, DAY); await upload(ME, pNew, edited);
  await backup(ME, { action: 'put_diary', date: DAY, entry: entry(DAY, { photo_path: pNew, photo_sha256: sha(edited), photo_size: edited.length, lines: ['고친 글'], savedAt: '2026-11-06T10:00:00.000Z' }) });
  saved = await row(DAY);
  assert.equal(saved.body.photo_path, pNew); assert.equal(saved.legacy_body.photo, b64(old1));
  assert.deepEqual((await admin(`select reason from travel_shared.retired_photo_objects where path=$1`, [p1])).map(r => r.reason), ['replaced']);
  assert.equal((await admin(`select count(*)::int n from storage.objects where name=$1`, [p1]))[0].n, 1); pass('사진 바꾸면 새 파일 연결, 예전 파일은 지우지 않고 정리 목록에 기록, base64 원본 보관 유지');

  // 새 일기(서버에 없던 날짜)는 처음부터 파일로
  const fresh = jpeg('fresh'); const pFresh = path(ME, NEW); await upload(ME, pFresh, fresh);
  await backup(ME, { action: 'put_diary', date: NEW, entry: entry(NEW, { photo_path: pFresh, photo_sha256: sha(fresh), photo_size: fresh.length, savedAt: '2026-11-05T10:00:00.000Z' }) });
  saved = await row(NEW); assert.equal(saved.body.photo_path, pFresh); assert.equal(saved.legacy_body, null); pass('새 일기: 파일로 저장(base64 없음)');

  // 예전 앱이 같은 날짜에 base64로 더 최근 저장 → 받아들이고 파일은 정리 목록에
  await backup(ME, { action: 'put_diary', date: NEW, entry: entry(NEW, { photo: b64(fresh), savedAt: '2026-11-07T10:00:00.000Z' }) });
  saved = await row(NEW); assert.equal(saved.body.photo, b64(fresh));
  assert.deepEqual((await admin(`select reason from travel_shared.retired_photo_objects where path=$1`, [pFresh])).map(r => r.reason), ['replaced']); pass('예전 앱과 함께 써도 동작(최근 것이 남음)');

  // 동시 저장: 같은 날짜를 두 기기가 동시에 → 하나만 남고 오류 없이 끝남
  const a = jpeg('a'), b = jpeg('b'); const pa = path(ME, DAY2), pb = path(ME, DAY2); await upload(ME, pa, a); await upload(ME, pb, b);
  const res = await Promise.allSettled([
    backup(ME, { action: 'put_diary', date: DAY2, entry: entry(DAY2, { photo_path: pa, photo_sha256: sha(a), photo_size: a.length, savedAt: '2026-11-08T10:00:00.000Z' }) }),
    backup(ME, { action: 'put_diary', date: DAY2, entry: entry(DAY2, { photo_path: pb, photo_sha256: sha(b), photo_size: b.length, savedAt: '2026-11-08T10:00:01.000Z' }) })]);
  assert.ok(res.every(r => r.status === 'fulfilled'), JSON.stringify(res.map(r => r.reason?.message)));
  saved = await row(DAY2); assert.equal(saved.body.photo_path, pb); assert.equal(saved.legacy_body.photo, b64(old2)); pass('동시 저장: 최근 것(1초 뒤)만 남고 base64 원본 보관');

  // 운영자 보고: 개수만, 일기 사진 파일을 '연결 안 됨'으로 세지 않음
  await admin(`update storage.objects set created_at = now() - interval '2 days' where name like '${ME}/diary/%'`);
  const rep = await as(OP, 'select public.travel_photo_storage_report() v').then(r => r[0].v);
  const linkedDiary = [pNew, pb];
  const unlinked = (await admin(`select name from storage.objects where name like '${ME}/diary/%'`)).map(r => r.name).filter(n => !linkedDiary.includes(n));
  assert.ok(rep.personal_diary.storage >= 2 && rep.personal_diary.legacy_kept >= 2 && rep.personal_diary.base64 >= 1);
  assert.ok(!JSON.stringify(rep).includes(ME) && !JSON.stringify(rep).includes('diary/')); pass('운영자 보고: 일기 사진 수만(회원·경로 없음)');
  const repUnlinked = rep.unlinked_over_1_day;
  const extra = (await admin(`select count(*)::int n from storage.objects o where o.created_at < now() - interval '1 day' and o.name not like '${ME}/diary/%'
      and not exists (select 1 from travel_shared.trip_covers c where c.photo_path=o.name) and not exists (select 1 from travel_shared.photos p where p.photo_path=o.name)
      and not exists (select 1 from travel_shared.member_photos m where m.path=o.name)`))[0].n;
  assert.equal(repUnlinked, extra + unlinked.length); pass('연결된 일기 사진 파일은 정리 후보로 세지 않음');
  await fails(as(ME, 'select public.travel_photo_storage_report() v'), /access denied/); pass('운영자 보고: 일반 회원 거부');

  // 기존 v0.6.82 규칙 유지: 프로필 경로로 일기 파일을 쓸 수 없음
  await fails(as(ME, 'select public.travel_photo($1::jsonb) v', [{ action: 'me-set', kind: 'profile', path: pNew }]), /photo not uploaded|invalid input/); pass('일기 파일을 프로필로 기록 거부');
  assert.equal((await admin(`select count(*)::int n from storage.objects where name like '${ME}/diary/%'`))[0].n, 7); pass('어떤 경우에도 Storage 파일은 지워지지 않음');

  // Personal diary lifecycle: revisions, account isolation, stale-device protection, original preservation.
  const status = async date => (await backup(ME,{action:'status',diary_lifecycle:true})).diary.find(x=>x.date===date);
  const life = async (date,operation,rev,user=ME) => backup(user,{action:'diary_lifecycle',date,operation,expected_rev:rev});
  let stLife=await status(DAY);
  const original=(await row(DAY)).body;
  assert.equal((await life(DAY,'trash',stLife.rev,OTHER)).conflict,true);
  assert.equal((await life(DAY,'trash',stLife.rev-1)).conflict,true);
  const trashed=await life(DAY,'trash',stLife.rev);
  assert.equal(trashed.state,'trash'); assert.deepEqual((await row(DAY)).body,original);
  assert.ok(!(await backup(ME,{action:'status'})).diary.some(x=>x.date===DAY));
  assert.equal((await backup(ME,{action:'get_diary',dates:[DAY]})).length,0);
  assert.equal((await backup(ME,{action:'get_diary',dates:[DAY],diary_lifecycle:true}))[0].state,'trash');
  assert.equal((await backup(ME,{action:'put_diary',date:DAY,entry:entry(DAY,{photo:b64(old1),savedAt:'2026-12-01T00:00:00Z'})})).lifecycle_conflict,true);
  pass('trash: original retained, old client and foreign account cannot resurrect or alter');
  const restored=await life(DAY,'restore',trashed.rev);
  assert.equal(restored.state,'active'); assert.deepEqual((await row(DAY)).body,original);
  assert.equal((await backup(ME,{action:'put_diary',date:DAY,entry:entry(DAY,{photo:b64(old1),savedAt:'2026-12-01T00:00:00Z'})})).lifecycle_conflict,true);
  pass('restore: unchanged original and stale client remains blocked');
  const removed=await life(DAY,'remove-photo',restored.rev);
  const noPhoto=(await row(DAY)).body;
  assert.equal(noPhoto.photo_none,true);assert.ok(!noPhoto.photo_path&&!noPhoto.photo);
  assert.deepEqual(noPhoto.lines,original.lines);
  assert.equal((await status(DAY)).photo,'none');
  assert.equal((await backup(ME,{action:'put_diary',date:DAY,generation:restored.generation,entry:entry(DAY,{photo:b64(old1),savedAt:'2026-12-01T00:00:00Z'})})).lifecycle_conflict,true);
  pass('remove photo: writing retained and old generation blocked');
  const trashed2=await life(DAY,'trash',removed.rev);
  const purged=await life(DAY,'purge',trashed2.rev);
  assert.equal(purged.state,'purged');assert.deepEqual((await row(DAY)).body,{date:DAY});assert.equal((await row(DAY)).legacy_body,null);
  assert.equal((await life(DAY,'restore',purged.rev)).conflict,true);
  assert.equal((await backup(ME,{action:'put_diary',date:DAY,generation:purged.generation,entry:entry(DAY,{photo_none:true})})).lifecycle_conflict,true);
  const recreated=await backup(ME,{action:'put_diary',date:DAY,generation:purged.generation,recreate:true,entry:entry(DAY,{photo_none:true,lines:['새 일기']})});
  assert.ok(recreated.generation>purged.generation);assert.equal((await status(DAY)).state,'active');
  assert.deepEqual((await row(DAY)).body.lines,['새 일기']);
  pass('purge: tombstone blocks stale records; explicit new diary allowed; no Storage file deletion');
  console.log(`\n${passed} passed`);
})().catch(e => { console.error('FAIL:', e); process.exit(1); });
