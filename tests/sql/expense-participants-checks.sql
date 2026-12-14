\set ON_ERROR_STOP on
-- 여행장 o, 참여자 a·b, 외부인 x
insert into auth.users(id) values ('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-00000000000b'),
  ('00000000-0000-0000-0000-00000000000c'),('00000000-0000-0000-0000-0000000000ff');
insert into auth.sessions values ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a'),
  ('10000000-0000-0000-0000-0000000000ff','00000000-0000-0000-0000-0000000000ff');
insert into travel_shared.trips values ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',null,null);
insert into travel_shared.members values ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000b','B'),
  ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000c','C');
-- 열 추가 전에 만들어진 기존 지출(전원 부담)
insert into travel_shared.group_trip_expenses(id,trip,payer,payer_label,title,currency,amount)
  values ('30000000-0000-0000-0000-000000000000','20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','여행장','기존','KRW',9000);
\i db-drafts/expense-participants.sql
\i db-drafts/expense-participants.sql
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.sid = '10000000-0000-0000-0000-00000000000a';
do $$
declare t uuid := '20000000-0000-0000-0000-000000000001'; r jsonb; ok boolean; v int;
  base jsonb := jsonb_build_object('trip','20000000-0000-0000-0000-000000000001','action','expense-save','title','저녁','currency','KRW',
    'amount',10000,'payer','00000000-0000-0000-0000-00000000000a');
begin
  if (select participants from travel_shared.group_trip_expenses where title='기존') is not null then raise exception '기존 지출 변경됨'; end if;
  -- 일부 부담 저장(중복 id 는 한 번만)
  perform travel_shared.group_expenses_action(base || jsonb_build_object('id','30000000-0000-0000-0000-000000000001',
    'participants', jsonb_build_array('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000b')), null);
  if (select cardinality(participants) from travel_shared.group_trip_expenses where id='30000000-0000-0000-0000-000000000001') <> 2 then raise exception '부담자 저장'; end if;
  -- 목록에 participants 포함
  r := travel_shared.group_expenses_action(jsonb_build_object('trip',t,'action','expenses'), null);
  if not exists (select 1 from jsonb_array_elements(r->'expenses') x where jsonb_typeof(x->'participants') = 'array' and jsonb_array_length(x->'participants') = 2) then raise exception '목록 participants'; end if;
  -- 참여자가 아닌 사람, 빈 배열, 배열 아님 → 거부
  foreach r in array array[jsonb_build_array('00000000-0000-0000-0000-0000000000ff'), '[]'::jsonb, '"x"'::jsonb] loop
    begin perform travel_shared.group_expenses_action(base || jsonb_build_object('id',gen_random_uuid(),'participants',r), null); ok := false;
    exception when sqlstate '22023' then ok := true; end;
    if not ok then raise exception '잘못된 부담자 허용: %', r; end if;
  end loop;
  -- 수정: 키 없으면 유지(이전 화면), null 이면 전원
  perform travel_shared.group_expenses_action(base || '{"id":"30000000-0000-0000-0000-000000000001","version":1,"amount":12000}', null);
  if (select cardinality(participants) from travel_shared.group_trip_expenses where id='30000000-0000-0000-0000-000000000001') <> 2 then raise exception '키 없을 때 유지'; end if;
  perform travel_shared.group_expenses_action(base || '{"id":"30000000-0000-0000-0000-000000000001","version":2,"participants":null}', null);
  if (select participants from travel_shared.group_trip_expenses where id='30000000-0000-0000-0000-000000000001') is not null then raise exception 'null 이면 전원'; end if;
  -- 버전 충돌 유지
  begin perform travel_shared.group_expenses_action(base || '{"id":"30000000-0000-0000-0000-000000000001","version":1}', null); ok := false;
  exception when sqlstate '40001' then ok := true; end;
  if not ok then raise exception '버전 충돌'; end if;
  raise notice 'expense participants checks: PASS';
end $$;
-- 외부인 접근 차단
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ff';
set request.jwt.claim.sid = '10000000-0000-0000-0000-0000000000ff';
do $$ begin
  perform travel_shared.group_expenses_action('{"trip":"20000000-0000-0000-0000-000000000001","action":"expenses"}', null);
  raise exception '외부인 조회 허용';
exception when sqlstate '42501' then raise notice 'outsider blocked: PASS';
end $$;
