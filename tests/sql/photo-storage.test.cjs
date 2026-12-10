// v0.6.82 사진 Storage 정책·경로 기록·옛 앱 호환 SQL 검사 (로컬 PostgreSQL + 가짜 storage 스키마, 운영 접속 없음)
// 준비: password-recovery-mock → password-recovery → diary-photo-mock → diary-photo → photo-storage-mock → db-drafts/photo-storage.sql
// 실행: PGURL=postgres://postgres@localhost:5432/pr node tests/sql/photo-storage.test.cjs   (npm i pg 필요)
const { Client } = require('pg');
const assert = require('assert/strict');
const crypto = require('crypto');
const url = process.env.PGURL;
if (!url) { console.log('SKIP: PGURL 없음'); process.exit(0); }
const id = n => '00000000-0000-4000-8000-0000000008' + String(n).padStart(2, '0');
const OWNER = id(1), UP = id(2), OTHER = id(3), OUT = id(4), GOWNER = id(5), GMEM = id(6), OP = id(7);
const sid = u => '1' + u.slice(1);
const TRIP = id(50), ROOMTRIP = id(51), ARCH = id(52), ROOM = id(60);
const DAY = '2026-12-20';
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
const rpc = async (user, input) => (await as(user, 'select public.travel_photo($1::jsonb) v', [input]))[0].v;
// Storage 서비스가 하는 것처럼: 그 회원 권한으로 objects 행을 넣는다(정책이 판단)
const upload = (user, bucket, name) => as(user, 'insert into storage.objects(bucket_id, name, owner, owner_id, metadata) values ($1,$2,$3::uuid,$4,$5) returning name', [bucket, name, user, user, { size: 1234, mimetype: 'image/jpeg' }]);
const canSee = async (user, bucket, name) => (await as(user, 'select count(*)::int n from storage.objects where bucket_id=$1 and name=$2', [bucket, name]))[0].n === 1;
const admin = async sql => { const c = await db(); try { return (await c.query(sql)).rows; } finally { await c.end(); } };
const fails = async (p, re) => { try { await p; } catch (e) { assert.match(e.message, re); return; } assert.fail('expected failure ' + re); };
const u = () => crypto.randomUUID();
const coverPath = t => `trip/${t}/cover/${u()}.jpg`, diaryPath = (t, d = DAY) => `trip/${t}/diary/${d}/${u()}.jpg`;

(async () => {
  await admin(`truncate storage.objects, travel_shared.retired_photo_objects, travel_shared.member_photos, travel_shared.trip_covers, travel_shared.notes, travel_shared.photos, travel_shared.members, travel_shared.trips, travel_shared.group_members, travel_shared.groups cascade;
    delete from travel_shared.app_operator where account::text like '%0008__'; delete from auth.sessions where user_id::text like '%0008__'; delete from auth.users where id::text like '%0008__';`);
  const users = [OWNER, UP, OTHER, OUT, GOWNER, GMEM, OP];
  await admin(`insert into auth.users(id,email) values ${users.map(x => `('${x}','${x.slice(-2)}@example.com')`).join(',')};
    insert into auth.sessions values ${users.map(x => `('${sid(x)}','${x}')`).join(',')};
    insert into travel_shared.app_operator values ('${OP}');
    insert into travel_shared.groups values ('${ROOM}','${GOWNER}',null); insert into travel_shared.group_members values ('${ROOM}','${GMEM}');
    insert into travel_shared.trips values ('${TRIP}','${OWNER}',null,'부산',null),('${ROOMTRIP}','${OWNER}','${ROOM}','모임 여행',null),('${ARCH}','${OWNER}',null,'끝난 여행',now());
    insert into travel_shared.members values ('${TRIP}','${UP}','올린이'),('${TRIP}','${OTHER}','다른 참여자'),('${ARCH}','${UP}','올린이');
    insert into travel_shared.photos(trip,day,member,photo) values ('${TRIP}','2026-12-19','${UP}','data:image/jpeg;base64,OLD1');
    insert into travel_shared.trip_covers(trip,photo) values ('${ARCH}','data:image/jpeg;base64,OLDCOVER');
    insert into travel_shared.notes values ('${TRIP}','${DAY}','${UP}','올린이','첫 줄');`);
  const before = await admin(`select trip, day::text, photo from travel_shared.photos union all select trip, null, photo from travel_shared.trip_covers order by 1,2`);
  assert.deepEqual((await admin(`select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id`)).map(b => [b.id, b.public, Number(b.file_size_limit), b.allowed_mime_types.join()]),
    [['personal-photos', false, 1048576, 'image/jpeg'], ['trip-photos', false, 1048576, 'image/jpeg']]); pass('버킷 2개: 비공개·1MB·JPEG만');

  // 올리기 정책
  const c1 = coverPath(TRIP); await upload(OWNER, 'trip-photos', c1); pass('여행장: 대표 사진 올리기 허용');
  await fails(upload(UP, 'trip-photos', coverPath(TRIP)), /row-level security/); pass('참여자: 대표 사진 올리기 거부(여행장만)');
  await fails(upload(OUT, 'trip-photos', diaryPath(TRIP)), /row-level security/); pass('비참여자: 일기 사진 올리기 거부');
  await fails(upload(null, 'trip-photos', diaryPath(TRIP)), /row-level security|permission denied/); pass('비회원: 올리기 거부');
  await fails(upload(OWNER, 'trip-photos', `trip/${TRIP}/cover/fixed.jpg`), /row-level security/); pass('정해진 경로 모양(uuid 파일명)이 아니면 거부');
  await fails(upload(OWNER, 'trip-photos', `trip/${TRIP}/../${ROOMTRIP}/cover/${u()}.jpg`), /row-level security/); pass('경로 조작 거부');
  await fails(upload(UP, 'trip-photos', diaryPath(ARCH)), /row-level security/); pass('보관된 여행: 올리기 거부');
  const d1 = diaryPath(TRIP); await upload(UP, 'trip-photos', d1); pass('참여자: 사진 없는 날 일기 사진 올리기 허용');
  await fails(upload(UP, 'trip-photos', `${UP}/profile/${u()}.jpg`), /row-level security/); pass('trip-photos에 개인 경로 거부');
  const p1 = `${UP}/profile/${u()}.jpg`; await upload(UP, 'personal-photos', p1); pass('개인 사진: 본인 폴더 허용');
  await fails(upload(OTHER, 'personal-photos', `${UP}/profile/${u()}.jpg`), /row-level security/); pass('개인 사진: 남의 폴더 거부');
  await fails(as(UP, `update storage.objects set name = name || 'x' where name = $1`, [d1]).then(r => r), /./).catch(() => {});
  assert.equal((await admin(`select count(*)::int n from storage.objects where name='${d1}'`))[0].n, 1); pass('앱은 파일을 고칠 수 없음(update 정책 없음)');
  await as(UP, `delete from storage.objects where name = $1`, [d1]);
  assert.equal((await admin(`select count(*)::int n from storage.objects where name='${d1}'`))[0].n, 1); pass('앱은 파일을 지울 수 없음(delete 정책 없음)');

  // 보기 정책
  assert.ok(await canSee(OTHER, 'trip-photos', d1) && await canSee(OWNER, 'trip-photos', c1)); pass('참여자는 그 여행 사진을 봄');
  assert.ok(!(await canSee(OUT, 'trip-photos', d1)) && !(await canSee(null, 'trip-photos', d1))); pass('비참여자·비회원은 볼 수 없음');
  assert.ok(await canSee(UP, 'personal-photos', p1) && !(await canSee(OTHER, 'personal-photos', p1)) && !(await canSee(OP, 'personal-photos', p1))); pass('개인 사진은 본인만(운영자도 못 봄)');

  // 경로 기록
  await fails(rpc(OWNER, { action: 'cover-set', trip: TRIP, path: coverPath(TRIP) }), /photo not uploaded/); pass('올리지 않은 파일 경로는 기록 거부');
  await fails(rpc(UP, { action: 'cover-set', trip: TRIP, path: c1 }), /owner only/); pass('대표 사진 경로 기록: 여행장만');
  assert.deepEqual(await rpc(OWNER, { action: 'cover-set', trip: TRIP, path: c1 }), { saved: true, path: c1 });
  let g = await rpc(OTHER, { action: 'trip-get', trip: TRIP, day: DAY });
  assert.equal(g.cover.path, c1); assert.equal(g.can_cover, false); pass('대표 사진 Storage 경로 기록·참여자 조회');
  assert.equal((await admin(`select photo from travel_shared.trip_covers where trip='${TRIP}'`))[0].photo, null); pass('새 대표 사진은 DB에 base64 없음');
  await fails(rpc(OTHER, { action: 'diary-set', trip: TRIP, day: DAY, path: d1 }), /photo not uploaded/); pass('남이 올린 파일로 경로 기록 불가(올린 사람 확인)');
  assert.equal((await rpc(UP, { action: 'diary-set', trip: TRIP, day: DAY, path: d1 })).saved, true);
  g = await rpc(OWNER, { action: 'trip-get', trip: TRIP, day: DAY }); assert.equal(g.diary.path, d1); assert.ok(g.diary.updated_at);
  assert.equal((await admin(`select photo from travel_shared.photos where trip='${TRIP}' and day='${DAY}'`))[0].photo, null); pass('일기 사진 경로 기록, DB에 base64 없음');
  await fails(upload(OTHER, 'trip-photos', diaryPath(TRIP)), /row-level security/); pass('남이 올린 날에는 다른 참여자가 올리기 거부');
  const d2 = diaryPath(TRIP); await upload(OWNER, 'trip-photos', d2); assert.equal((await rpc(OWNER, { action: 'diary-set', trip: TRIP, day: DAY, path: d2 })).saved, true);
  assert.deepEqual((await admin(`select path, reason from travel_shared.retired_photo_objects`)).map(r => [r.path, r.reason]), [[d1, 'replaced']]); pass('여행장이 바꾸면 이전 파일은 지우지 않고 정리 목록으로');
  await fails(rpc(UP, { action: 'diary-set', trip: TRIP, day: DAY, path: d1 }), /photo already set/); pass('남의 사진(여행장이 바꾼 것)을 참여자가 바꾸기 거부');
  await fails(rpc(UP, { action: 'diary-set', trip: TRIP, day: '2026-12-21', path: d1 }), /photo not uploaded/); pass('다른 날짜 폴더의 파일로 기록 거부');

  // 삭제: 그 날짜만, 파일은 정리 목록
  assert.deepEqual(await as(OWNER, `select public.travel_diary_photo('{"action":"delete","trip":"${TRIP}","day":"${DAY}"}'::jsonb) v`).then(r => r[0].v), { deleted: true });
  assert.equal((await admin(`select count(*)::int n from travel_shared.photos where trip='${TRIP}' and day='2026-12-19'`))[0].n, 1);
  assert.equal((await admin(`select count(*)::int n from travel_shared.notes where trip='${TRIP}'`))[0].n, 1);
  assert.ok((await admin(`select path from travel_shared.retired_photo_objects where reason='row-deleted'`)).some(r => r.path === d2));
  assert.equal((await admin(`select count(*)::int n from storage.objects where name='${d2}'`))[0].n, 1); pass('일기 사진 삭제: 그 날짜만, 일기 글·다른 날짜 유지, 파일은 정리 목록(즉시 삭제 안 함)');

  // 옛 앱 호환
  const d3 = diaryPath(TRIP, '2026-12-19'); await upload(UP, 'trip-photos', d3); await rpc(UP, { action: 'diary-set', trip: TRIP, day: '2026-12-19', path: d3 });
  assert.ok((await admin(`select photo_path from travel_shared.photos where day='2026-12-19'`))[0].photo_path === d3); pass('기존 base64 사진 날에 새 사진: Storage로 교체');
  await admin(`update travel_shared.photos set photo='data:image/jpeg;base64,LEGACYAPP', member='${UP}' where trip='${TRIP}' and day='2026-12-19'`);
  const row = (await admin(`select photo, photo_path from travel_shared.photos where day='2026-12-19'`))[0];
  assert.equal(row.photo_path, null); assert.equal(row.photo, 'data:image/jpeg;base64,LEGACYAPP'); pass('옛 앱이 base64로 저장하면 경로를 비워 가장 최근 사진이 보임');
  assert.ok((await admin(`select reason from travel_shared.retired_photo_objects where path='${d3}'`)).length); pass('그때 경로 파일은 정리 목록으로');

  // 대표 사진 삭제·보관 여행
  assert.deepEqual(await rpc(OWNER, { action: 'cover-delete', trip: TRIP }), { deleted: true }); assert.equal((await rpc(OWNER, { action: 'trip-get', trip: TRIP })).cover, null); pass('대표 사진 삭제');
  await fails(rpc(OWNER, { action: 'cover-set', trip: ARCH, path: coverPath(ARCH) }), /owner only/); pass('보관된 여행 대표 사진 변경 거부');
  assert.equal((await rpc(UP, { action: 'trip-get', trip: ARCH })).cover, null); pass('보관된 여행도 보기는 가능(기존 base64 사진은 기존 함수로)');

  // 모임 여행: 대표 사진은 모임장
  const rc = coverPath(ROOMTRIP);
  await fails(upload(OWNER, 'trip-photos', rc), /row-level security/); pass('모임 여행 대표 사진: 여행 만든 사람이 아닌 모임장만(기존 travel_trip_cover와 같음)');
  await upload(GOWNER, 'trip-photos', rc); assert.equal((await rpc(GOWNER, { action: 'cover-set', trip: ROOMTRIP, path: rc })).saved, true);
  assert.ok(await canSee(GMEM, 'trip-photos', rc)); pass('모임장 업로드·모임원 보기');
  await admin(`update travel_shared.groups set archived_at=now() where id='${ROOM}'`);
  await fails(upload(GMEM, 'trip-photos', diaryPath(ROOMTRIP)), /row-level security/); pass('보관된 모임: 올리기 거부');
  await admin(`update travel_shared.groups set archived_at=null where id='${ROOM}'`);

  // 개인 사진 경로
  assert.equal((await rpc(UP, { action: 'me-set', kind: 'profile', path: p1 })).saved, true);
  assert.equal((await rpc(UP, { action: 'me-get' })).profile.path, p1); assert.equal((await rpc(OTHER, { action: 'me-get' })).profile, null); pass('프로필 경로: 본인만 기록·조회(다른 기기에서도 같은 값)');
  await fails(rpc(OTHER, { action: 'me-set', kind: 'profile', path: p1 }), /photo not uploaded/); pass('남의 개인 사진 경로로 기록 거부');
  await fails(rpc(UP, { action: 'me-set', kind: 'group-cover', path: p1 }), /photo not uploaded/); pass('종류가 다른 폴더의 파일로 기록 거부');
  const gc = `${UP}/group-cover/${u()}.jpg`; await upload(UP, 'personal-photos', gc); await rpc(UP, { action: 'me-set', kind: 'group-cover', path: gc });
  assert.equal((await rpc(UP, { action: 'me-get' })).group_cover.path, gc);
  assert.deepEqual(await rpc(UP, { action: 'me-delete', kind: 'group-cover' }), { saved: true, path: null }); assert.equal((await rpc(UP, { action: 'me-get' })).group_cover, null);
  assert.ok((await admin(`select reason from travel_shared.retired_photo_objects where path='${gc}'`)).some(r => r.reason === 'deleted')); pass('길동무 대표 사진 기록·삭제(파일은 정리 목록)');

  // 권한 일반
  await fails(as(null, `select public.travel_photo('{"action":"me-get"}'::jsonb)`), /permission denied/); pass('비회원 함수 실행 불가');
  await fails(rpc(OUT, { action: 'trip-get', trip: TRIP }), /access denied/); pass('비참여자 조회 거부');
  await fails(as(UP, 'select count(*) from travel_shared.member_photos'), /permission denied/); await fails(as(UP, 'select count(*) from travel_shared.retired_photo_objects'), /permission denied/); pass('새 표 직접 조회 불가');
  await fails(as(UP, `select travel_shared.photo_retire('trip-photos','x','y')`), /permission denied/); pass('정리 목록 기록 함수 직접 실행 불가');
  for (const f of [`travel_shared.photo_trip_access('${TRIP}','owner')`, `travel_shared.photo_live_member()`, `travel_shared.photo_path_parts('trip-photos','x')`])
    await fails(as(UP, 'select ' + f), /permission denied/);
  assert.equal((await as(OUT, `select travel_shared.photo_can_read('trip-photos','${d1}') v`))[0].v, false); pass('내부 도우미는 직접 실행 불가, 정책용 판단 함수는 참·거짓만(비참여자 false)');
  await fails(as(UP, 'select public.travel_photo_storage_report()'), /access denied/);
  const rep = (await as(OP, 'select public.travel_photo_storage_report() v'))[0].v;
  assert.ok(rep.objects >= 7 && rep.retired >= 3 && rep.legacy_base64.photos === 1 && rep.legacy_base64.trip_covers === 1, JSON.stringify(rep)); pass('운영자 보고: 파일 수·정리 목록·남은 base64 수(읽기만)');
  const after = await admin(`select trip, day::text, photo from travel_shared.photos where photo like 'data:%OLD%' union all select trip, null, photo from travel_shared.trip_covers where photo like 'data:%OLD%' order by 1,2`);
  assert.deepEqual(after.map(r => r.photo), ['data:image/jpeg;base64,OLDCOVER']); assert.ok(before.length === 2); pass('기존 base64 사진은 사용자가 바꾸기 전까지 그대로(보관된 여행 대표 사진 유지)');
  // Two members upload before either claims an empty date. Hold the first transaction open
  // while the second attempts to claim the same date; the second must never overwrite.
  const raceDay = '2026-12-22', ra = diaryPath(TRIP, raceDay), rb = diaryPath(TRIP, raceDay);
  await upload(UP, 'trip-photos', ra); await upload(OTHER, 'trip-photos', rb);
  const first = await db();
  let second;
  try {
    await first.query('begin');
    await first.query('select set_config($1,$2,true)', ['request.jwt.claims', JSON.stringify({sub:UP,session_id:sid(UP),role:'authenticated'})]);
    await first.query('set local role authenticated');
    await first.query('select public.travel_photo($1::jsonb)', [{action:'diary-set',trip:TRIP,day:raceDay,path:ra}]);
    second = await db();
    await second.query('begin');
    await second.query("set local lock_timeout = '5s'");
    await second.query('select set_config($1,$2,true)', ['request.jwt.claims', JSON.stringify({sub:OTHER,session_id:sid(OTHER),role:'authenticated'})]);
    await second.query('set local role authenticated');
    const pending = second.query('select public.travel_photo($1::jsonb)', [{action:'diary-set',trip:TRIP,day:raceDay,path:rb}]).then(()=>null,e=>e);
    await new Promise(resolve=>setTimeout(resolve,150));
    await first.query('commit');
    const err = await pending;
    assert.equal(err?.code,'42501');
    await second.query('rollback');
    const saved = (await admin(`select member,photo_path from travel_shared.photos where trip='${TRIP}' and day='${raceDay}'`))[0];
    assert.equal(saved.member,UP); assert.equal(saved.photo_path,ra);
    pass('동시 등록: 먼저 저장한 참여자의 사진을 다른 참여자가 덮어쓸 수 없음');
  } finally {
    await first.query('rollback').catch(()=>{}); await first.end();
    if(second){await second.query('rollback').catch(()=>{});await second.end();}
  }
  console.log(passed + ' passed');
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
