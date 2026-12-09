// v0.6.77 복구 코드 SQL 검사 (로컬 PostgreSQL 전용, 운영 접속 없음)
// 준비: 빈 데이터베이스에 tests/sql/password-recovery-mock.sql → db-drafts/password-recovery.sql 순서로 적용
// 실행: PGURL=postgres://postgres@localhost:5498/pr node tests/sql/password-recovery.test.cjs   (npm i pg 필요)
const { Client } = require('pg');
const assert = require('assert/strict');
const url = process.env.PGURL;
if (!url) { console.log('SKIP: PGURL 없음'); process.exit(0); }
const OP = '00000000-0000-4000-8000-000000000001', M1 = '00000000-0000-4000-8000-000000000002', M2 = '00000000-0000-4000-8000-000000000003', PH = '00000000-0000-4000-8000-000000000004';
const S_OP = '10000000-0000-4000-8000-000000000001', S_M1 = '10000000-0000-4000-8000-000000000002', S_M1b = '10000000-0000-4000-8000-000000000003';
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
const member = input => as('authenticated', { sub: M1, session_id: S_M1 }, 'select public.travel_password_recovery($1::jsonb)', [input]);
const svc = input => as('service_role', null, 'select public.travel_password_service($1::jsonb)', [input]);
const fails = async (p, re) => { try { await p; } catch (e) { assert.match(e.message, re); return; } assert.fail('expected failure ' + re); };
const admin = async sql => { const c = await db(); try { return (await c.query(sql)).rows; } finally { await c.end(); } };

(async () => {
  await admin(`truncate travel_shared.password_attempts, travel_shared.password_recovery_codes, travel_shared.app_operator, travel_shared.directory, auth.refresh_tokens, auth.sessions, auth.users cascade`);
  await admin(`insert into auth.users(id,email) values ('${OP}','op@example.com'),('${M1}','kim@example.com'),('${M2}','lee@example.com'),('${PH}','821099998888@phone.travel-app.invalid');
    insert into auth.sessions values ('${S_OP}','${OP}'),('${S_M1}','${M1}'),('${S_M1b}','${M1}');
    insert into auth.refresh_tokens(session_id,token) values ('${S_M1}','a'),('${S_M1b}','b');
    insert into travel_shared.app_operator values ('${OP}');
    insert into travel_shared.directory values ('${OP}','운영자','op','821011112222'),('${M1}','김여행','kimtrip','821012345678'),('${M2}','이동무','lee','821022223333'),('${PH}','박휴대','park',null);`);

  // 권한
  await fails(member({ action: 'search', query: '김여행' }), /access denied/); pass('일반 회원은 운영자 함수 거부');
  await fails(as('authenticated', { sub: OP, session_id: '10000000-0000-4000-8000-0000000000ff' }, 'select public.travel_password_recovery($1::jsonb)', [{ action: 'search', query: '김여행' }]), /login required/); pass('끝난 세션의 운영자 거부');
  await fails(as('anon', null, 'select public.travel_password_recovery($1::jsonb)', [{ action: 'search', query: 'x' }]), /permission denied/); pass('비회원 실행 권한 없음');
  await fails(as('authenticated', { sub: M1, session_id: S_M1 }, 'select public.travel_password_service($1::jsonb)', [{ action: 'redeem' }]), /permission denied/); pass('회원은 service 함수 실행 불가');
  await fails(as('authenticated', { sub: OP, session_id: S_OP }, 'select count(*) from travel_shared.password_recovery_codes'), /permission denied/); pass('복구 코드 표 직접 조회 불가');
  await fails(as('anon', null, 'select count(*) from travel_shared.password_attempts'), /permission denied/); pass('시도 기록 표 직접 조회 불가');

  // 회원 찾기
  let found = await op({ action: 'search', query: '김여행' });
  assert.equal(found.length, 1); assert.equal(found[0].id, M1); assert.equal(found[0].phone, '010-1234-5678'); assert.equal(found[0].email, 'kim@example.com'); pass('실명으로 찾기 + 연락처 표시');
  assert.equal((await op({ action: 'search', query: 'KIMTRIP' }))[0].id, M1); pass('닉네임(대소문자 무시)');
  assert.equal((await op({ action: 'search', query: '010-1234-5678' }))[0].id, M1); pass('휴대폰 번호');
  assert.equal((await op({ action: 'search', query: 'kim@example.com' }))[0].id, M1); pass('이메일');
  found = await op({ action: 'search', query: '01099998888' }); assert.equal(found[0].id, PH); assert.equal(found[0].email, null); assert.equal(found[0].phone, '010-9999-8888'); pass('휴대폰 가입(별칭 이메일) 회원 찾기');
  await fails(op({ action: 'search', query: '김' }), /invalid query/); pass('한 글자 검색 거부');
  assert.equal((await op({ action: 'search', query: '운영자' })).length, 0); pass('운영자 자신은 결과에서 제외');
  assert.equal((await op({ action: 'search', query: '김여' })).length, 0); pass('부분 일치 없음(정확히 일치만)');

  // 발급
  await fails(op({ action: 'issue', account: M1 }), /identity check required/); pass('본인 확인 없이 발급 거부');
  await fails(op({ action: 'issue', account: OP, confirmed: 'true', verified_by: 'call' }), /member unavailable/); pass('자기 자신 발급 거부');
  const a = await op({ action: 'issue', account: M1, confirmed: 'true', verified_by: 'call', note: '등록 번호로 통화' });
  assert.match(a.code, /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/); pass('코드 형식 XXXXX-XXXXX (혼동 글자 제외)');
  const rows = await admin(`select code_hash, note from travel_shared.password_recovery_codes where id='${a.id}'`);
  assert.equal(rows.length, 1); assert.ok(!rows[0].code_hash.toString('utf8').includes(a.code.replace('-', ''))); assert.ok(!JSON.stringify(await admin('select * from travel_shared.password_recovery_codes')).includes(a.code.replace('-', ''))); pass('원문 코드는 저장하지 않음(해시만)');
  const exp = (new Date(a.expires_at) - Date.now()) / 60000; assert.ok(exp > 14 && exp <= 15.1); pass('유효기간 15분');
  assert.ok((await op({ action: 'search', query: '김여행' }))[0].open_until); pass('찾기 결과에 사용 가능 코드 표시');

  // 사용
  let r = await svc({ action: 'redeem', identity: 'kim@example.com', code: 'AAAAA-AAAAA', ip: 'ip1' });
  assert.deepEqual(r, { ok: false, reason: 'invalid' }); pass('틀린 코드 거부');
  r = await svc({ action: 'redeem', identity: 'nobody@example.com', code: a.code, ip: 'ip1' });
  assert.deepEqual(r, { ok: false, reason: 'invalid' }); pass('없는 이메일도 같은 응답(가입 여부 노출 없음)');
  r = await svc({ action: 'redeem', identity: 'lee@example.com', code: a.code, ip: 'ip1' });
  assert.equal(r.ok, false); pass('다른 회원 아이디로는 사용 불가');
  r = await svc({ action: 'redeem', identity: ' KIM@example.com ', code: a.code.toLowerCase().replace('-', ' '), ip: 'ip1' });
  assert.equal(r.ok, true); assert.equal(r.account, M1); pass('맞는 코드 사용(대소문자·공백 무시)');
  r = await svc({ action: 'redeem', identity: 'kim@example.com', code: a.code, ip: 'ip1' });
  assert.equal(r.ok, false); pass('같은 코드 재사용 차단');
  assert.equal((await svc({ action: 'release', id: a.id })).released, true); pass('비밀번호 저장 실패 시 방금 쓴 코드 되살리기');
  assert.equal((await svc({ action: 'redeem', identity: 'kim@example.com', code: a.code, ip: 'ip2' })).ok, true); pass('되살린 코드는 다시 한 번만 사용');
  await admin(`update travel_shared.password_recovery_codes set used_at = now() - interval '5 minutes' where id='${a.id}'`);
  assert.equal((await svc({ action: 'release', id: a.id })).released, false); pass('오래 전에 쓴 코드는 되살리지 않음');

  // 재발급
  const b1 = await op({ action: 'issue', account: M2, confirmed: 'true', verified_by: 'in_person' });
  const b2 = await op({ action: 'issue', account: M2, confirmed: 'true', verified_by: 'call' });
  assert.equal((await svc({ action: 'redeem', identity: 'lee@example.com', code: b1.code, ip: 'ip3' })).ok, false); pass('재발급하면 이전 코드 무효');
  assert.equal((await svc({ action: 'redeem', identity: '010-2222-3333', code: b2.code, ip: 'ip3' })).ok, true); pass('새 코드는 휴대폰 번호로 사용 가능');

  // 취소
  const c1 = await op({ action: 'issue', account: M2, confirmed: 'true', verified_by: 'sms' });
  assert.equal((await op({ action: 'revoke', id: c1.id })).revoked, true);
  assert.equal((await svc({ action: 'redeem', identity: 'lee@example.com', code: c1.code, ip: 'ip4' })).ok, false); pass('발급 취소한 코드 사용 불가');

  // 만료
  const d1 = await op({ action: 'issue', account: M2, confirmed: 'true', verified_by: 'call' });
  await admin(`update travel_shared.password_recovery_codes set expires_at = now() - interval '1 second' where id='${d1.id}'`);
  assert.equal((await svc({ action: 'redeem', identity: 'lee@example.com', code: d1.code, ip: 'ip5' })).ok, false); pass('만료된 코드 사용 불가');

  // 5번 틀리면 잠김
  const e1 = await op({ action: 'issue', account: M2, confirmed: 'true', verified_by: 'call' });
  for (let i = 0; i < 5; i++) await svc({ action: 'redeem', identity: 'lee@example.com', code: 'BBBBB-BBBB' + i, ip: 'ip6-' + i });
  assert.equal((await svc({ action: 'redeem', identity: 'lee@example.com', code: e1.code, ip: 'ip6-x' })).ok, false); pass('5번 틀린 뒤에는 맞는 코드도 잠김');

  // 같은 아이디 실패 10번 → 잠시 제한
  await admin(`delete from travel_shared.password_attempts`);
  const f1 = await op({ action: 'issue', account: PH, confirmed: 'true', verified_by: 'call' });
  for (let i = 0; i < 10; i++) await svc({ action: 'redeem', identity: 'x@example.com', code: 'CCCCC-CCCCC', ip: 'ip7-' + i });
  assert.equal((await svc({ action: 'redeem', identity: 'x@example.com', code: 'CCCCC-CCCCC', ip: 'ip7-z' })).reason, 'rate'); pass('같은 아이디 반복 실패 제한');
  for (let i = 0; i < 20; i++) await svc({ action: 'redeem', identity: 'y' + i + '@example.com', code: 'CCCCC-CCCCC', ip: 'ipZ' });
  assert.equal((await svc({ action: 'redeem', identity: '01099998888', code: f1.code, ip: 'ipZ' })).reason, 'rate'); pass('같은 IP 반복 실패 제한');
  await admin(`delete from travel_shared.password_attempts`);

  // 동시 요청: 같은 코드로 8번 동시에 → 한 번만 성공
  const g1 = await op({ action: 'issue', account: PH, confirmed: 'true', verified_by: 'call' });
  const all = await Promise.all(Array.from({ length: 8 }, (_, i) => svc({ action: 'redeem', identity: '01099998888', code: g1.code, ip: 'race' + i })));
  assert.equal(all.filter(x => x.ok).length, 1); pass('동시 요청 8건 중 1건만 성공');

  assert.equal((await svc({action:'check-session',account:M1,session:S_M1})).active,true);
  assert.equal((await svc({action:'check-session',account:M2,session:S_M1})).active,false); pass('live session belongs to correct account');
  // 비밀번호 변경 실패 제한·세션 종료
  for (let i = 0; i < 5; i++) await svc({ action: 'record', bucket: 'change:' + M1, ok: false });
  assert.equal((await svc({ action: 'rate', bucket: 'change:' + M1 })).allowed, false); pass('현재 비밀번호 5번 틀리면 잠시 제한');
  await fails(svc({ action: 'rate', bucket: 'redeem-ip:x' }), /invalid bucket/); pass('제한 이름 검사');
  assert.equal((await svc({ action: 'end-sessions', account: M1, keep: S_M1 })).ended, 1);
  const left = await admin(`select id from auth.sessions where user_id='${M1}'`); assert.deepEqual(left.map(x => x.id), [S_M1]);
  assert.equal((await admin(`select count(*)::int n from auth.refresh_tokens`))[0].n, 1); pass('다른 기기 세션·refresh token 종료, 지금 세션 유지');
  assert.equal((await svc({ action: 'end-sessions', account: M1 })).ended, 1); pass('복구 코드 사용 후 모든 세션 종료');

  // 이력
  const hist = await op({ action: 'history', account: M2 });
  const st = hist.map(h => h.status);
  for (const s of ['used', 'reissued', 'cancelled', 'expired', 'locked']) assert.ok(st.includes(s), s);
  assert.ok(!JSON.stringify(hist).includes('code_hash')); pass('발급 이력: 사용·재발급·취소·만료·잠김 상태, 해시 미노출');
  assert.equal(hist[0].issued_by, '운영자'); assert.ok(hist.some(h => h.verified_by === 'in_person')); pass('이력에 발급자·본인 확인 방법');
  await admin(`insert into auth.sessions values ('${S_M1}','${M1}')`);
  await fails(member({ action: 'history' }), /access denied/); pass('일반 회원은 이력 조회 불가');

  // 기존 데이터 영향 없음
  assert.equal((await admin('select count(*)::int n from auth.users'))[0].n, 4); assert.equal((await admin('select count(*)::int n from travel_shared.directory'))[0].n, 4); pass('회원·프로필 데이터 유지');
  console.log(passed + ' passed');
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
