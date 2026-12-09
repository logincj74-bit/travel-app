// v0.6.78 복구 요청·운영자 알림 기기·완료 기록 SQL 검사 (로컬 PostgreSQL 전용, 운영 접속 없음)
// 준비: tests/sql/password-recovery-mock.sql → db-drafts/password-recovery.sql
// 실행: PGURL=postgres://postgres@localhost:5432/pr node tests/sql/recovery-requests.test.cjs   (npm i pg 필요)
const { Client } = require('pg');
const assert = require('assert/strict');
const url = process.env.PGURL;
if (!url) { console.log('SKIP: PGURL 없음'); process.exit(0); }
const OP = '00000000-0000-4000-8000-000000000011', OP2 = '00000000-0000-4000-8000-000000000015', M1 = '00000000-0000-4000-8000-000000000012', M2 = '00000000-0000-4000-8000-000000000013', PH = '00000000-0000-4000-8000-000000000014';
const S_OP = '10000000-0000-4000-8000-000000000011', S_OP2 = '10000000-0000-4000-8000-000000000015', S_M1 = '10000000-0000-4000-8000-000000000012';
const KEY = 'B' + 'A'.repeat(86), P256 = 'B' + 'x'.repeat(86), AUTH = 'a'.repeat(22);
let passed = 0; const pass = n => { passed++; console.log('PASS: ' + n); };
async function db() { const c = new Client({ connectionString: url }); await c.connect(); return c; }
async function as(role, claims, sql, args = []) {
  const c = await db();
  try {
    await c.query('begin');
    await c.query('select set_config($1,$2,true)', ['request.jwt.claims', claims ? JSON.stringify(claims) : '']);
    await c.query('set local role ' + role);
    const r = await c.query(sql, args);
    await c.query('commit');
    return r.rows[0] ? Object.values(r.rows[0])[0] : null;
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { await c.end(); }
}
const op = input => as('authenticated', { sub: OP, session_id: S_OP }, 'select public.travel_password_recovery($1::jsonb)', [input]);
const op2 = input => as('authenticated', { sub: OP2, session_id: S_OP2 }, 'select public.travel_password_recovery($1::jsonb)', [input]);
const member = input => as('authenticated', { sub: M1, session_id: S_M1 }, 'select public.travel_password_recovery($1::jsonb)', [input]);
const svc = input => as('service_role', null, 'select public.travel_password_service($1::jsonb)', [input]);
const fails = async (p, re) => { try { await p; } catch (e) { assert.match(e.message, re); return; } assert.fail('expected failure ' + re); };
const admin = async sql => { const c = await db(); try { return (await c.query(sql)).rows; } finally { await c.end(); } };
const count = async (table, where = 'true') => (await admin(`select count(*)::int n from ${table} where ${where}`))[0].n;

(async () => {
  await admin(`truncate travel_shared.recovery_alert_devices, travel_shared.password_recovery_requests, travel_shared.password_attempts, travel_shared.password_recovery_codes, travel_shared.app_operator, travel_shared.directory, travel_shared.push_settings, auth.refresh_tokens, auth.sessions, auth.users cascade`);
  await admin(`insert into auth.users(id,email) values ('${OP}','op@example.com'),('${OP2}','op2@example.com'),('${M1}','kim@example.com'),('${M2}','lee@example.com'),('${PH}','821099998888@phone.travel-app.invalid');
    insert into auth.sessions values ('${S_OP}','${OP}'),('${S_OP2}','${OP2}'),('${S_M1}','${M1}');
    insert into travel_shared.app_operator values ('${OP}'),('${OP2}');
    insert into travel_shared.push_settings(singleton, public_key) values (true,'${KEY}');
    insert into travel_shared.directory values ('${OP}','운영자','op','821011112222'),('${OP2}','부운영자','op2',null),('${M1}','김여행','kimtrip','821012345678'),('${M2}','이동무','lee','821022223333'),('${PH}','박휴대','park',null);`);
  const usersBefore = await count('auth.users');

  // 권한·표 직접 접근
  await fails(as('anon', null, 'select public.travel_password_service($1::jsonb)', [{ action: 'request', identity: 'kim@example.com' }]), /permission denied/); pass('비회원은 요청 함수 직접 실행 불가(Edge Function만)');
  await fails(as('authenticated', { sub: M1, session_id: S_M1 }, 'select count(*) from travel_shared.password_recovery_requests'), /permission denied/); pass('요청 표 직접 조회 불가');
  await fails(as('authenticated', { sub: OP, session_id: S_OP }, 'select count(*) from travel_shared.recovery_alert_devices'), /permission denied/); pass('알림 기기 표 직접 조회 불가(운영자도)');
  for (const action of ['pending', 'requests', 'alert-state']) await fails(member({ action }), /access denied/);
  pass('일반 회원은 요청 목록·건수·알림 설정 불가');

  // 접수: 가입 여부와 관계없이 ok
  let r = await svc({ action: 'request', identity: 'nobody@example.com', ip: 'ipA' });
  assert.deepEqual(r, { ok: true, notify: false }); assert.equal(await count('travel_shared.password_recovery_requests'), 0); pass('없는 이메일: ok(같은 응답), 기록·알림 없음');
  r = await svc({ action: 'request', identity: '010-0000-0000', ip: 'ipA' });
  assert.deepEqual(r, { ok: true, notify: false }); pass('없는 번호: ok, 기록 없음');
  r = await svc({ action: 'request', identity: '010-1234-5678', memo: '  새 폰으로 바꿨어요\n저녁에 연락 주세요  ', ip: 'ipB' });
  assert.equal(r.ok, true); assert.equal(r.notify, true); assert.ok(r.request); const req1 = r.request; pass('등록 번호로 요청 접수 + 운영자 알림 대상');
  const row = (await admin(`select * from travel_shared.password_recovery_requests where id='${req1}'`))[0];
  assert.equal(row.account, M1); assert.equal(row.via, 'phone'); assert.equal(row.memo, '새 폰으로 바꿨어요 저녁에 연락 주세요'); assert.ok(!JSON.stringify(row).includes('010-1234-5678')); pass('회원 번호로 연결, 입력 원문은 저장 안 함, 메모 정리');

  // 중복 제한
  r = await svc({ action: 'request', identity: 'KIM@example.com', ip: 'ipC' });
  assert.equal(r.request, req1); assert.equal(r.notify, false); pass('같은 회원 다시 요청 → 같은 요청으로 합침, 30분 안 재알림 없음');
  assert.equal(await count('travel_shared.password_recovery_requests'), 1);
  assert.equal((await admin(`select request_count from travel_shared.password_recovery_requests where id='${req1}'`))[0].request_count, 2); pass('요청 횟수 기록');
  await admin(`update travel_shared.password_recovery_requests set notified_at = now() - interval '31 minutes' where id='${req1}'`);
  assert.equal((await svc({ action: 'request', identity: '01012345678', ip: 'ipD' })).notify, true); pass('30분 지나 다시 요청하면 다시 알림');
  assert.equal((await svc({ action: 'request', identity: '+82 10 1234 5678', ip: 'ipE' })).request, req1);
  r = await svc({ action: 'request', identity: '010 1234 5678', ip: 'ipE' });
  assert.deepEqual(r, { ok: true, notify: false }); pass('같은 번호(형식 달라도) 하루 3번 넘으면 조용히 처리(응답 동일)');
  assert.equal((await admin(`select request_count from travel_shared.password_recovery_requests where id='${req1}'`))[0].request_count, 4);
  for (let i = 0; i < 5; i++) await svc({ action: 'request', identity: 'x' + i + '@example.com', ip: 'ipF' });
  assert.deepEqual(await svc({ action: 'request', identity: 'lee@example.com', ip: 'ipF' }), { ok: false, reason: 'rate' }); pass('같은 IP 1시간 5번 넘으면 제한(가입 여부와 무관)');
  assert.equal(await count('travel_shared.password_recovery_requests', `account='${M2}'`), 0);

  // 운영자 목록·건수
  assert.equal((await op({ action: 'pending' })).count, 1); pass('미처리 건수 1');
  let list = await op({ action: 'requests' });
  assert.equal(list.length, 1); assert.equal(list[0].name, '김여행'); assert.equal(list[0].phone, '010-1234-5678'); assert.equal(list[0].email, 'kim@example.com'); assert.equal(list[0].status, 'new'); assert.equal(list[0].via, 'phone');
  pass('요청 목록: 등록 이름·번호·이메일·상태(new)');

  // 요청에서 바로 발급(재검색 없음)
  await fails(op({ action: 'issue', account: M2, request: req1, confirmed: 'true', verified_by: 'call' }), /request unavailable/); pass('다른 회원의 요청 번호로 발급 거부');
  await fails(op({ action: 'issue', account: M1, request: req1 }), /identity check required/); pass('본인 확인 없이 발급 거부');
  const a = await op({ action: 'issue', account: M1, request: req1, confirmed: 'true', verified_by: 'call', note: '등록 번호 통화' });
  assert.equal(a.request, req1); list = await op({ action: 'requests' }); assert.equal(list[0].status, 'issued'); assert.equal(list[0].code_state, 'open'); assert.equal(list[0].issued_by, '운영자');
  assert.ok(!JSON.stringify(list).includes(a.code.replace('-', '')) && !JSON.stringify(list).includes(a.code)); pass('요청에서 발급 → 상태 issued, 목록에 코드 원문 없음');
  assert.equal((await op({ action: 'pending' })).count, 1); pass('발급만으로는 미처리에서 빠지지 않음');
  assert.equal((await op({ action: 'contacted', id: req1, via: 'sms' })).saved, true); await fails(op({ action: 'contacted', id: req1, via: 'mail' }), /invalid channel/);
  list = await op({ action: 'requests' }); assert.equal(list[0].contacted_via, 'sms'); pass('문자 앱 열기 기록(발송 확인과 구분: contacted_via)');

  // 사용 → 완료는 finish 뒤에만
  r = await svc({ action: 'redeem', identity: '010-1234-5678', code: a.code, ip: 'ipR' });
  assert.equal(r.ok, true); list = await op({ action: 'requests' }); assert.equal(list[0].status, 'used'); assert.equal(list[0].completed_at, null); pass('코드 확인만 된 상태는 완료가 아님(used)');
  assert.equal((await op({ action: 'pending' })).count, 1);
  assert.equal((await svc({ action: 'finish', id: r.id })).finished, true);
  list = await op({ action: 'requests' }); assert.equal(list[0].status, 'done'); assert.ok(list[0].completed_at); assert.equal(list[0].code_state, 'done'); pass('비밀번호 저장 성공(finish) 뒤에만 복구 완료');
  assert.equal((await svc({ action: 'finish', id: r.id })).finished, false); pass('완료 기록은 한 번만');
  assert.equal((await op({ action: 'pending' })).count, 0); pass('완료 후 미처리 0');
  assert.equal((await op({ action: 'history', account: M1 }))[0].status, 'done'); pass('발급 이력에도 복구 완료');
  const fakeCode = await op({ action: 'issue', account: M2, confirmed: 'true', verified_by: 'call' });
  assert.equal((await svc({ action: 'finish', id: fakeCode.id })).finished, false); pass('사용하지 않은 코드는 완료 처리 불가');

  // 새 요청은 새 행, 오래된 요청 만료
  r = await svc({ action: 'request', identity: 'lee@example.com', ip: 'ipG' });
  assert.equal(r.notify, true); const req2 = r.request;
  assert.equal((await op({ action: 'requests' })).find(x => x.id === req2).status, 'new');
  pass('이미 열린 코드가 있어도 요청은 new(코드는 요청에 연결 안 됨)');
  const autoLink = await op({ action: 'issue', account: M2, confirmed: 'true', verified_by: 'in_person' });
  assert.equal(autoLink.request, req2); pass('회원 찾기로 발급해도 그 회원의 열린 요청에 자동 연결');
  await admin(`update travel_shared.password_recovery_requests set last_requested_at = now() - interval '73 hours' where id='${req2}'`);
  assert.equal((await op({ action: 'requests' })).find(x => x.id === req2).status, 'expired'); assert.equal((await op({ action: 'pending' })).count, 0); pass('72시간 지난 요청은 만료(미처리에서 제외)');
  await fails(op({ action: 'issue', account: M2, request: req2, confirmed: 'true', verified_by: 'call' }), /request unavailable/); pass('만료된 요청으로 발급 불가');
  r = await svc({ action: 'request', identity: 'lee@example.com', ip: 'ipH' });
  assert.notEqual(r.request, req2); assert.equal((await admin(`select closed_reason from travel_shared.password_recovery_requests where id='${req2}'`))[0].closed_reason, 'expired'); pass('만료 뒤 다시 요청하면 새 요청');
  const req3 = r.request;

  // 종료
  const b = await op({ action: 'issue', account: M2, request: req3, confirmed: 'true', verified_by: 'call' });
  await fails(op({ action: 'close', id: req3, reason: 'bad' }), /invalid reason/);
  assert.equal((await op({ action: 'close', id: req3, reason: 'not_verified' })).closed, true);
  assert.equal((await svc({ action: 'redeem', identity: 'lee@example.com', code: b.code, ip: 'ipI' })).ok, false); pass('요청 종료 시 연결된 코드도 무효');
  assert.equal((await op({ action: 'close', id: req3, reason: 'other' })).closed, false); pass('이미 끝난 요청은 다시 종료 안 됨');

  // 운영자 자신의 요청
  r = await svc({ action: 'request', identity: 'op@example.com', ip: 'ipJ' });
  assert.equal((await op({ action: 'pending' })).count, 0); assert.equal((await op2({ action: 'pending' })).count, 1);
  assert.equal((await op({ action: 'requests' })).find(x => x.id === r.request).own, true);
  await fails(op({ action: 'issue', account: OP, request: r.request, confirmed: 'true', verified_by: 'call' }), /member unavailable/); pass('자기 요청은 다른 운영자만 처리');

  // 알림 기기
  let st = await op({ action: 'alert-state', endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  assert.equal(st.key, KEY); assert.equal(st.enabled, false); pass('알림 상태: 기존 모임 알림과 같은 공개 키');
  await fails(op({ action: 'alert-register', endpoint: 'https://evil.example.com/push', auth: AUTH, p256dh: P256 }), /unsupported push endpoint/); pass('허용되지 않은 푸시 주소 거부');
  await fails(op({ action: 'alert-register', endpoint: 'https://fcm.googleapis.com/fcm/send/abc', auth: 'x', p256dh: P256 }), /invalid push keys/); pass('잘못된 키 거부');
  await fails(member({ action: 'alert-register', endpoint: 'https://fcm.googleapis.com/fcm/send/m', auth: AUTH, p256dh: P256 }), /access denied/); pass('일반 회원은 운영자 알림 등록 불가');
  assert.equal((await op({ action: 'alert-register', endpoint: 'https://fcm.googleapis.com/fcm/send/abc', auth: AUTH, p256dh: P256 })).enabled, true);
  await op2({ action: 'alert-register', endpoint: 'https://web.push.apple.com/op2', auth: AUTH, p256dh: P256 });
  assert.equal((await op({ action: 'alert-state', endpoint: 'https://fcm.googleapis.com/fcm/send/abc' })).enabled, true); pass('운영자 기기 등록');
  let t = await svc({ action: 'alert-targets' });
  assert.equal(t.key, KEY); assert.equal(t.devices.length, 2); pass('알림 대상: 운영자 기기 전부');
  assert.equal((await svc({ action: 'alert-targets', account: OP })).devices.length, 1); pass('시험 알림: 그 운영자 기기만');
  await admin(`delete from travel_shared.app_operator where account='${OP2}'`);
  assert.equal((await svc({ action: 'alert-targets' })).devices.length, 1); pass('운영자 권한이 빠지면 알림 대상에서 제외');
  await svc({ action: 'alert-result', endpoint: 'https://fcm.googleapis.com/fcm/send/abc', status: 500 });
  assert.equal((await admin(`select fail_count from travel_shared.recovery_alert_devices where endpoint like '%abc'`))[0].fail_count, 1);
  await svc({ action: 'alert-result', endpoint: 'https://fcm.googleapis.com/fcm/send/abc', status: 410 });
  assert.equal(await count('travel_shared.recovery_alert_devices', `endpoint like '%abc'`), 0); pass('끝난 구독(410)은 지움, 실패는 횟수 기록');
  await op({ action: 'alert-register', endpoint: 'https://fcm.googleapis.com/fcm/send/abc', auth: AUTH, p256dh: P256 });
  assert.equal((await op({ action: 'alert-unregister', endpoint: 'https://fcm.googleapis.com/fcm/send/abc' })).enabled, false); pass('알림 끄기');
  assert.equal((await svc({ action: 'operator-check', account: OP, session: S_OP })).operator, true);
  assert.equal((await svc({ action: 'operator-check', account: M1, session: S_M1 })).operator, false);
  assert.equal((await svc({ action: 'operator-check', account: OP, session: S_M1 })).operator, false); pass('운영자 확인: 살아 있는 세션 + 운영자 표');

  // 회원 삭제 시 요청도 삭제, 끝난 요청 90일 뒤 정리
  await admin(`update travel_shared.password_recovery_requests set completed_at = now() - interval '91 days' where id='${req1}'`);
  await svc({ action: 'request', identity: 'zzz@example.com', ip: 'ipK' });
  assert.equal(await count('travel_shared.password_recovery_requests', `id='${req1}'`), 0); pass('끝난 요청은 90일 뒤 삭제');
  assert.equal(await count('auth.users'), usersBefore); pass('회원 수 변화 없음');
  console.log(passed + ' passed');
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
