// v0.6.79 공동 일기 대표 사진 상태·삭제 SQL 검사 (로컬 PostgreSQL 전용, 운영 접속 없음)
// 준비: password-recovery-mock.sql → diary-photo-mock.sql → db-drafts/diary-photo.sql
// 실행: PGURL=postgres://postgres@localhost:5432/pr node tests/sql/diary-photo.test.cjs   (npm i pg 필요)
const { Client } = require('pg');
const assert = require('assert/strict');
const url = process.env.PGURL;
if (!url) { console.log('SKIP: PGURL 없음'); process.exit(0); }
const id = n => '00000000-0000-4000-8000-0000000007' + String(n).padStart(2, '0');
const OWNER = id(1), UP = id(2), OTHER = id(3), OUT = id(4), GOWNER = id(5), GMEM = id(6), GOUT = id(7);
const sid = u => '1' + u.slice(1);
const TRIP = id(50), ROOMTRIP = id(51), ARCH = id(52), ROOM = id(60);
let passed = 0; const pass = n => { passed++; console.log('PASS: ' + n); };
async function db() { const c = new Client({ connectionString: url }); await c.connect(); return c; }
async function as(user, input, session = user && sid(user)) {
  const c = await db();
  try {
    await c.query('begin');
    await c.query('select set_config($1,$2,true)', ['request.jwt.claims', user ? JSON.stringify({ sub: user, session_id: session }) : '']);
    await c.query('set local role ' + (user ? 'authenticated' : 'anon'));
    const r = await c.query('select public.travel_diary_photo($1::jsonb) v', [input]);
    await c.query('commit'); return r.rows[0].v;
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { await c.end(); }
}
const admin = async sql => { const c = await db(); try { return (await c.query(sql)).rows; } finally { await c.end(); } };
const fails = async (p, re) => { try { await p; } catch (e) { assert.match(e.message, re); return; } assert.fail('expected failure ' + re); };
const photos = async () => (await admin('select trip, day::text, member from travel_shared.photos order by trip, day')).map(r => r.trip.slice(-2) + ' ' + r.day + ' ' + r.member.slice(-2)).join(',');

(async () => {
  await admin(`truncate travel_shared.notes, travel_shared.photos, travel_shared.members, travel_shared.trips, travel_shared.group_members, travel_shared.groups cascade;
    delete from auth.sessions where user_id::text like '%0007__'; delete from auth.users where id::text like '%0007__';`);
  const users = [OWNER, UP, OTHER, OUT, GOWNER, GMEM, GOUT];
  await admin(`insert into auth.users(id,email) values ${users.map(u => `('${u}','${u.slice(-2)}@example.com')`).join(',')};
    insert into auth.sessions values ${users.map(u => `('${sid(u)}','${u}')`).join(',')};
    insert into travel_shared.groups values ('${ROOM}','${GOWNER}',null);
    insert into travel_shared.group_members values ('${ROOM}','${GMEM}');
    insert into travel_shared.trips values ('${TRIP}','${OWNER}',null,'부산',null),('${ROOMTRIP}','${GOWNER}','${ROOM}','모임 여행',null),('${ARCH}','${OWNER}',null,'끝난 여행',now());
    insert into travel_shared.members values ('${TRIP}','${UP}','올린이'),('${TRIP}','${OTHER}','다른 참여자'),('${ARCH}','${UP}','올린이');
    insert into travel_shared.photos values ('${TRIP}','2026-12-20','${UP}','data:a'),('${TRIP}','2026-12-21','${UP}','data:b'),('${ROOMTRIP}','2026-12-20','${GMEM}','data:c'),('${ARCH}','2026-12-20','${UP}','data:d');
    insert into travel_shared.notes values ('${TRIP}','2026-12-20','${UP}','올린이','첫 줄'),('${TRIP}','2026-12-20','${OTHER}','다른 참여자','둘째 줄');`);
  const T = { trip: TRIP, day: '2026-12-20' };

  // 권한 상태
  let s = await as(UP, { action: 'state', ...T });
  assert.deepEqual(s, { day: '2026-12-20', exists: true, can_change: true, can_delete: true }); pass('사진 올린 사람: 변경·삭제 가능');
  s = await as(OWNER, { action: 'state', ...T }); assert.equal(s.can_delete, true); pass('여행장: 변경·삭제 가능');
  s = await as(OTHER, { action: 'state', ...T }); assert.equal(s.can_change, false); assert.equal(s.can_delete, false); pass('다른 참여자: 남의 사진은 변경·삭제 불가');
  s = await as(OTHER, { action: 'state', trip: TRIP, day: '2026-12-22' }); assert.deepEqual(s, { day: '2026-12-22', exists: false, can_change: true, can_delete: false }); pass('사진 없는 날: 참여자 누구나 추가 가능, 삭제 없음');
  await fails(as(OUT, { action: 'state', ...T }), /access denied/); pass('참여하지 않은 회원 거부');
  await fails(as(null, { action: 'state', ...T }), /permission denied/); pass('비회원 실행 권한 없음');
  await fails(as(UP, { action: 'state', ...T }, '10000000-0000-4000-8000-0000000000ff'), /login required/); pass('끝난 세션 거부');
  await fails(as(UP, { action: 'state', trip: 'x', day: 'y' }), /invalid input/); pass('잘못된 입력 거부');

  // 삭제
  await fails(as(OTHER, { action: 'delete', ...T }), /access denied/);
  assert.equal(await photos(), `50 2026-12-20 02,50 2026-12-21 02,51 2026-12-20 06,52 2026-12-20 02`); pass('권한 없는 삭제 차단, 사진 그대로');
  await fails(as(OUT, { action: 'delete', ...T }), /access denied/); pass('비참여자 삭제 차단');
  assert.deepEqual(await as(UP, { action: 'delete', ...T }), { deleted: true });
  assert.equal(await photos(), `50 2026-12-21 02,51 2026-12-20 06,52 2026-12-20 02`); pass('올린 사람이 삭제 → 그 여행·그 날짜 사진만 삭제(다른 날짜·다른 여행 그대로)');
  assert.equal((await admin(`select count(*)::int n from travel_shared.notes where trip='${TRIP}' and day='2026-12-20'`))[0].n, 2); pass('같은 날짜 일기 글은 그대로');
  assert.deepEqual(await as(UP, { action: 'delete', ...T }), { deleted: false }); pass('이미 지운 사진: deleted false');
  assert.deepEqual(await as(OWNER, { action: 'delete', trip: TRIP, day: '2026-12-21' }), { deleted: true }); pass('여행장이 다른 사람 사진 삭제');
  assert.equal((await as(UP, { action: 'state', ...T })).exists, false); pass('삭제 후 상태: 사진 없음(다른 참여자 화면도 같은 상태)');

  // 모임(길동무) 여행
  assert.equal((await as(GMEM, { action: 'state', trip: ROOMTRIP, day: '2026-12-20' })).can_delete, true); pass('모임 여행: 사진 올린 모임원 삭제 가능');
  await fails(as(GOUT, { action: 'state', trip: ROOMTRIP, day: '2026-12-20' }), /access denied/); pass('모임 여행: 모임 밖 회원 거부');
  await admin(`update travel_shared.groups set archived_at = now() where id='${ROOM}'`);
  await fails(as(GMEM, { action: 'delete', trip: ROOMTRIP, day: '2026-12-20' }), /access denied/); pass('보관된 모임의 여행은 변경 불가');
  await admin(`update travel_shared.groups set archived_at = null where id='${ROOM}'`);
  assert.deepEqual(await as(GOWNER, { action: 'delete', trip: ROOMTRIP, day: '2026-12-20' }), { deleted: true }); pass('모임 여행: 여행장(모임장) 삭제');
  await fails(as(UP, { action: 'delete', trip: ARCH, day: '2026-12-20' }), /trip unavailable/); pass('보관된 여행은 변경 불가');
  await fails(as(UP, { action: 'remove', ...T }), /unknown action/); pass('알 수 없는 동작 거부');
  console.log(passed + ' passed');
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
