-- 이청 통합 관리자 인증 Trip SQL 검사 (로컬 PostgreSQL 전용, 운영 접속 없음)
-- 준비: 빈 DB에 tests/sql/password-recovery-mock.sql → db-drafts/central-admin.sql
-- 실행: psql -v ON_ERROR_STOP=1 -d <db> -f tests/sql/central-admin-checks.sql
\set ON_ERROR_STOP on
insert into auth.users(id, email) values
  ('00000000-0000-4000-8000-000000000001', 'op@example.com'),
  ('00000000-0000-4000-8000-000000000002', 'kim@example.com'),
  ('00000000-0000-4000-8000-000000000003', 'lee@example.com');
insert into auth.sessions values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002');
insert into auth.refresh_tokens(session_id, token) values ('10000000-0000-4000-8000-000000000001', 'a');
insert into travel_shared.app_operator values ('00000000-0000-4000-8000-000000000001');
insert into travel_shared.central_admin_links(central_user_id, trip_account, note) values
  ('99999999-9999-4999-8999-999999999999', '00000000-0000-4000-8000-000000000001', '원장'),
  ('88888888-8888-4888-8888-888888888888', '00000000-0000-4000-8000-000000000003', '운영자 아님');

-- 앱 역할은 표·함수 접근 불가
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000002","session_id":"10000000-0000-4000-8000-000000000002"}', false);
do $$ begin
  begin perform public.travel_central_admin_service('{"action":"claim"}'); raise exception 'FAIL: 회원 실행';
  exception when insufficient_privilege then null; end;
  begin perform 1 from travel_shared.central_admin_links; raise exception 'FAIL: 회원 표 조회';
  exception when insufficient_privilege then null; end;
  begin insert into travel_shared.central_admin_links values ('77777777-7777-4777-8777-777777777777', '00000000-0000-4000-8000-000000000002');
    raise exception 'FAIL: 회원 자기 연결';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role anon;
do $$ begin
  begin perform public.travel_central_admin_service('{"action":"claim"}'); raise exception 'FAIL: anon 실행';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

set role service_role;
do $$
declare r jsonb;
begin
  r := public.travel_central_admin_service('{"action":"claim","central_user_id":"99999999-9999-4999-8999-999999999999","central_session_id":"99999999-0000-4000-8000-000000000001","token_iat":1797000000}');
  assert r = '{"ok":true,"trip_account":"00000000-0000-4000-8000-000000000001","email":"op@example.com"}'::jsonb, '교환 승인';
  r := public.travel_central_admin_service('{"action":"claim","central_user_id":"99999999-9999-4999-8999-999999999999","central_session_id":"99999999-0000-4000-8000-000000000001","token_iat":1797000000}');
  assert r->>'reason' = 'replay', '같은 중앙 토큰 재사용 거부';
  r := public.travel_central_admin_service('{"action":"claim","central_user_id":"99999999-9999-4999-8999-999999999999","central_session_id":"99999999-0000-4000-8000-000000000001","token_iat":1797000060}');
  assert (r->>'ok')::boolean, '새로 고친 토큰은 허용';
  r := public.travel_central_admin_service('{"action":"claim","central_user_id":"12345678-1234-4234-8234-123456789012","central_session_id":"99999999-0000-4000-8000-000000000001","token_iat":1}');
  assert r->>'reason' = 'not_linked', '연결 없는 중앙 계정';
  r := public.travel_central_admin_service('{"action":"claim","central_user_id":"88888888-8888-4888-8888-888888888888","central_session_id":"88888888-0000-4000-8000-000000000001","token_iat":1}');
  assert r->>'reason' = 'not_operator', '연결됐지만 운영자 아님';
  begin perform public.travel_central_admin_service('{"action":"claim","central_user_id":"bad"}'); raise exception 'FAIL: 잘못된 입력';
  exception when invalid_parameter_value then null; end;
  begin perform public.travel_central_admin_service('{"action":"issue","central_user_id":"99999999-9999-4999-8999-999999999999"}'); raise exception 'FAIL: 잘못된 action';
  exception when invalid_parameter_value then null; end;
end $$;
-- 횟수 제한: 1시간 20회
do $$
declare i int; r jsonb;
begin
  for i in 1..18 loop
    r := public.travel_central_admin_service(jsonb_build_object('action','claim','central_user_id','99999999-9999-4999-8999-999999999999',
           'central_session_id','99999999-0000-4000-8000-000000000001','token_iat',1797001000 + i));
    assert (r->>'ok')::boolean, '제한 전';
  end loop;
  r := public.travel_central_admin_service('{"action":"claim","central_user_id":"99999999-9999-4999-8999-999999999999","central_session_id":"99999999-0000-4000-8000-000000000001","token_iat":1797009999}');
  assert r->>'reason' = 'rate', '21번째 거부';
end $$;
-- revoke: 연결된 운영자 계정 세션만 종료
do $$
declare r jsonb;
begin
  r := public.travel_central_admin_service('{"action":"revoke","central_user_id":"99999999-9999-4999-8999-999999999999"}');
  assert r = '{"ok":true,"ended":2}'::jsonb, '운영자 세션 2개 종료';
  r := public.travel_central_admin_service('{"action":"revoke","central_user_id":"12345678-1234-4234-8234-123456789012"}');
  assert r->>'reason' = 'not_linked', '연결 없는 revoke';
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from auth.sessions where user_id = '00000000-0000-4000-8000-000000000001'), '운영자 세션 없음';
  assert not exists (select 1 from auth.refresh_tokens), '갱신 토큰 함께 삭제';
  assert exists (select 1 from auth.sessions where user_id = '00000000-0000-4000-8000-000000000002'), '일반 회원 세션 그대로';
  assert (select count(*) from auth.users) = 3 and exists (select 1 from travel_shared.app_operator), '계정·운영자 그대로';
end $$;
select 'central admin sql checks: PASS';
