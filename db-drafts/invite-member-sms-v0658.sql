-- v0.6.58 회원 문자 초대: 검색으로 찾은 회원에게 번호를 채워 바로 문자 보내기 (작성만 함. 운영 Supabase에 아직 적용하지 않음)
-- 적용 대상: 프로젝트 ID uuyqhqeautyfveprfjxb (eodikkaji-travel). 청라학원 등 다른 프로젝트와 혼동하지 말 것.
-- 전제: v0.6.55 migration invite_member_sms_v0655 가 이미 적용되어 있어야 함.
-- 적용 전, 운영의 두 함수 정의(pg_get_functiondef)가 db-drafts/invite-member-sms.sql 과 같은지 확인하고,
-- 다르면 아래 두 줄 차이만 운영 정의에 반영할 것.
--
-- 사용자 결정(2026-12-08): 여행장·모임장이 검색으로 찾아 선택한 회원이면, 문자 앱 받는 사람에 그 회원 번호를 바로 넣는다.
--   "또 받는 사람을 고르게 하지 말 것". 별도 문자 동의(sms_invitable) 대신 기존 검색 허용(searchable)을 기준으로 한다.
--   마이 화면의 검색 허용 항목 옆에 "초대할 때 내 번호가 문자 앱 받는 사람에 들어갈 수 있다"는 안내를 함께 표시한다(앱 v0.6.58).
--
-- 바뀌는 것 (함수 2개 본문만 교체. 테이블·컬럼·데이터·권한 변경 없음)
--   1) travel_invite_member_search : 'sms' 값 = 올바른 휴대폰 번호가 있으면 true (sms_invitable 조건 제거)
--   2) travel_invite_member_prepare_sms : searchable 만 확인 (sms_invitable 조건 제거). 실패 메시지 'member not searchable'
--   그대로 유지: 여행장·모임장 확인(invite_owner_check), 초대 가능 대상 확인(invite_target_open),
--               보내는 사람 1시간 20회·받는 사람 하루 5회 한도, invite_sms_log 기록, 화면 마스킹 번호.
--   sms_invitable 컬럼과 travel_invite_contact_consent 함수는 지우지 않고 남겨 둔다(앱 v0.6.58부터 사용하지 않음).
--
-- 되돌리기: db-drafts/invite-member-sms.sql 의 두 함수 정의를 다시 실행하면 v0.6.55 동작(동의한 회원만 번호 입력)으로 돌아감.

begin;

-- 검색: { scope: 'trip'|'group', id: uuid, by: 'name'|'phone', query: text }
-- 결과: { people: [{ id, name, nickname, phone_masked, sms }], limited?: true }
create or replace function public.travel_invite_member_search(input jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  scope text := input->>'scope';
  ref uuid;
  by_kind text := coalesce(input->>'by', 'name');
  q text := btrim(coalesce(input->>'query', ''));
  digits text;
  stored text;
  tries integer;
  result jsonb;
begin
  begin ref := (input->>'id')::uuid; exception when others then raise exception 'invalid input' using errcode = '22023'; end;
  if ref is null then raise exception 'invalid input' using errcode = '22023'; end if;
  perform travel_shared.invite_owner_check(scope, ref);

  if by_kind = 'name' then
    if char_length(q) < 2 or char_length(q) > 40 then raise exception 'invalid query' using errcode = '22023'; end if;
  elsif by_kind = 'phone' then
    digits := regexp_replace(q, '[^0-9]', '', 'g');
    if digits ~ '^8210[0-9]{8}$' then stored := digits;
    elsif digits ~ '^010[0-9]{8}$' then stored := '82' || substring(digits from 2);
    else raise exception 'invalid phone' using errcode = '22023'; end if;
  else
    raise exception 'invalid input' using errcode = '22023';
  end if;

  -- 기존 회원 검색과 같은 한도(분당 12회)를 같은 칸으로 공유. 디렉터리 행이 없는 호출자는 거부.
  update travel_shared.directory d set
    search_attempts = case when d.search_attempt_at is null or d.search_attempt_at < now() - interval '1 minute' then 1 else coalesce(d.search_attempts, 0) + 1 end,
    search_attempt_at = case when d.search_attempt_at is null or d.search_attempt_at < now() - interval '1 minute' then now() else d.search_attempt_at end
  where d.account = me returning d.search_attempts into tries;
  if not found then raise exception 'access denied' using errcode = '42501'; end if;
  if tries > 12 then return jsonb_build_object('people', '[]'::jsonb, 'limited', true); end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.account,
      'name', p.real_name,
      'nickname', p.nickname,
      'phone_masked', case when p.phone ~ '^8210[0-9]{8}$' then '010-****-' || right(p.phone, 4) else null end,
      'sms', p.phone ~ '^8210[0-9]{8}$'
    ) order by p.real_name, p.nickname), '[]'::jsonb)
  into result
  from (
    select d.account, d.real_name, d.nickname, d.phone
    from travel_shared.directory d
    where d.searchable
      and travel_shared.invite_target_open(scope, ref, d.account)
      and case when by_kind = 'name' then (d.real_name = q or d.nickname = q) else d.phone = stored end
    order by d.real_name, d.nickname, d.account
    limit 10
  ) p;
  return jsonb_build_object('people', result);
end;
$$;
revoke all on function public.travel_invite_member_search(jsonb) from public, anon, authenticated;
grant execute on function public.travel_invite_member_search(jsonb) to authenticated;

-- 문자 준비: { scope, id, target } → { phone: '010XXXXXXXX' }
-- v0.6.58: 대상이 searchable(검색 허용)이면 전체 번호를 돌려준다. sms_invitable 은 더 이상 보지 않는다.
-- 한도: 보내는 사람 기준 1시간 20회, 받는 사람 기준 하루 5회.
create or replace function public.travel_invite_member_prepare_sms(input jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  scope text := input->>'scope';
  ref uuid;
  target_id uuid;
  phone_value text;
begin
  begin
    ref := (input->>'id')::uuid;
    target_id := (input->>'target')::uuid;
  exception when others then raise exception 'invalid input' using errcode = '22023'; end;
  if ref is null or target_id is null then raise exception 'invalid input' using errcode = '22023'; end if;
  perform travel_shared.invite_owner_check(scope, ref);
  if not travel_shared.invite_target_open(scope, ref, target_id) then raise exception 'access denied' using errcode = '42501'; end if;

  select d.phone into phone_value from travel_shared.directory d
  where d.account = target_id and d.searchable;
  if not found then raise exception 'member not searchable' using errcode = '42501'; end if;
  if phone_value is null or phone_value !~ '^8210[0-9]{8}$' then raise exception 'registered phone unavailable' using errcode = '22023'; end if;

  if (select count(*) from travel_shared.invite_sms_log l where l.sender = me and l.created_at > now() - interval '1 hour') >= 20
    or (select count(*) from travel_shared.invite_sms_log l where l.target = target_id and l.created_at > now() - interval '1 day') >= 5
  then return jsonb_build_object('limited', true); end if;

  insert into travel_shared.invite_sms_log(sender, target, scope, ref) values (me, target_id, scope, ref);
  return jsonb_build_object('phone', '0' || substring(phone_value from 3));
end;
$$;
revoke all on function public.travel_invite_member_prepare_sms(jsonb) from public, anon, authenticated;
grant execute on function public.travel_invite_member_prepare_sms(jsonb) to authenticated;

commit;

-- 확인
-- select pg_get_functiondef('public.travel_invite_member_prepare_sms(jsonb)'::regprocedure) ~ 'sms_invitable';  -- false 여야 함
-- select pg_get_functiondef('public.travel_invite_member_search(jsonb)'::regprocedure) ~ 'sms_invitable';       -- false 여야 함
-- select has_function_privilege('anon', 'public.travel_invite_member_prepare_sms(jsonb)', 'execute');            -- false 여야 함
