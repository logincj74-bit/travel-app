// v0.6.80 기존 모임 알림 VAPID 키를 복구 요청 알림에 재사용: 서버 함수 권한 검사 (로컬 PostgreSQL 전용, 운영 접속 없음)
// 준비: password-recovery-mock.sql → db-drafts/password-recovery.sql → db-drafts/recovery-push-keys.sql
// 실행: PGURL=postgres://postgres@localhost:5432/pr node tests/sql/recovery-push-keys.test.cjs   (npm i pg 필요)
const { Client } = require('pg');
const assert = require('assert/strict');
const url = process.env.PGURL;
if (!url) { console.log('SKIP: PGURL 없음'); process.exit(0); }
const OP = '00000000-0000-4000-8000-000000000901', M = '00000000-0000-4000-8000-000000000902';
const S_OP = '10000000-0000-4000-8000-000000000901', S_M = '10000000-0000-4000-8000-000000000902';
const PUB = 'B' + 'p'.repeat(86), PRIV = 'k'.repeat(43), TOKEN = 'worker-token-should-not-leak';
let passed = 0; const pass = n => { passed++; console.log('PASS: ' + n); };
async function db() { const c = new Client({ connectionString: url }); await c.connect(); return c; }
async function as(role, claims, sql) {
  const c = await db();
  try {
    await c.query('begin');
    await c.query('select set_config($1,$2,true)', ['request.jwt.claims', claims ? JSON.stringify(claims) : '']);
    await c.query('set local role ' + role);
    const r = await c.query(sql); await c.query('commit');
    return r.rows[0] ? Object.values(r.rows[0])[0] : null;
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { await c.end(); }
}
const admin = async sql => { const c = await db(); try { return (await c.query(sql)).rows; } finally { await c.end(); } };
const fails = async (p, re) => { try { await p; } catch (e) { assert.match(e.message, re); return; } assert.fail('expected failure ' + re); };
const call = 'select public.travel_recovery_push_settings()';

(async () => {
  await admin(`delete from travel_shared.push_settings; delete from travel_shared.app_operator where account in ('${OP}');
    delete from auth.sessions where id in ('${S_OP}','${S_M}'); delete from auth.users where id in ('${OP}','${M}');
    insert into auth.users(id,email) values ('${OP}','op9@example.com'),('${M}','m9@example.com');
    insert into auth.sessions values ('${S_OP}','${OP}'),('${S_M}','${M}');
    insert into travel_shared.app_operator values ('${OP}');`);
  assert.deepEqual(await as('service_role', null, call), {}); pass('키가 없으면 빈 값(Edge Function은 vapid_missing)');
  await admin(`insert into travel_shared.push_settings(singleton, worker_token, public_key, private_key) values (true,'${TOKEN}','${PUB}','${PRIV}')`);
  const before = JSON.stringify(await admin('select * from travel_shared.push_settings'));
  const r = await as('service_role', null, call);
  assert.deepEqual(r, { public_key: PUB, private_key: PRIV }); pass('service_role(Edge Function)은 기존 키 쌍을 읽음');
  assert.ok(!JSON.stringify(r).includes(TOKEN)); pass('worker_token은 돌려주지 않음');
  await fails(as('anon', null, call), /permission denied/); pass('비회원 실행 불가');
  await fails(as('authenticated', { sub: M, session_id: S_M }, call), /permission denied/); pass('일반 회원 실행 불가');
  await fails(as('authenticated', { sub: OP, session_id: S_OP }, call), /permission denied/); pass('운영자 브라우저(authenticated)도 실행 불가');
  await fails(as('authenticated', { sub: OP, session_id: S_OP }, 'select private_key from travel_shared.push_settings'), /permission denied/); pass('운영자도 키 표 직접 조회 불가');
  const ops = await as('authenticated', { sub: OP, session_id: S_OP }, `select public.travel_password_recovery('{"action":"alert-state"}'::jsonb)`);
  assert.equal(ops.key, PUB); assert.ok(!JSON.stringify(ops).includes(PRIV)); pass('운영자 화면에는 공개키만(구독용), 비공개키 없음');
  const targets = await as('service_role', null, `select public.travel_password_service('{"action":"alert-targets"}'::jsonb)`);
  assert.ok(!JSON.stringify(targets).includes(PRIV)); pass('알림 대상 응답에도 비공개키 없음');
  assert.equal(JSON.stringify(await admin('select * from travel_shared.push_settings')), before); pass('키 쌍은 읽기만, 바뀌지 않음');
  const acl = (await admin(`select array_to_string(proacl, ',') acl from pg_proc where proname = 'travel_recovery_push_settings'`))[0].acl;
  assert.ok(acl.includes('service_role=X') && !/(^|,)=X|anon=|authenticated=/.test(acl), acl); pass('실행 권한: service_role만 (' + acl + ')');
  console.log(passed + ' passed');
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
