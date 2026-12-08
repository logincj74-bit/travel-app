-- v0.6.55 회원 검색 및 문자 초대 (작성만 함. 운영 Supabase에 아직 적용하지 않음)
-- 적용 전 확인: 프로젝트 ID uuyqhqeautyfveprfjxb (eodikkaji-travel). 같은 이름의 다른 프로젝트와 혼동하지 말 것.
-- 적용 전 운영 서버에서 travel_shared.directory / trips / members / groups / group_members 의
-- 실제 컬럼 이름(account, phone, real_name, nickname, searchable, search_attempts, search_attempt_at,
-- trip, member, room, owner, archived_at)이 아래와 같은지 다시 확인할 것.
--
-- 바뀌는 것
--   1) travel_shared.directory 에 컬럼 1개 추가: sms_invitable boolean not null default false
--      (기존 행은 모두 false. 기존 데이터는 바꾸거나 지우지 않음)
--   2) 문자 초대 기록 테이블 travel_shared.invite_sms_log 추가 (횟수 제한용, RLS 켜고 직접 권한 없음)
--   3) 함수 3개 추가: travel_invite_member_search, travel_invite_member_prepare_sms, travel_invite_contact_consent
--   기존 함수(travel_member_directory, travel_shared_action, travel_group_action 등)는 건드리지 않음.
--
-- 동의 구분
--   searchable    : 기존 "내 이름이나 닉네임으로 초대를 받을게요". 이름·닉네임·전화번호로 검색될 수 있음.
--   sms_invitable : 새 동의 "초대 문자를 받을 수 있게 내 휴대폰 번호를 문자 앱에 넣어도 돼요".
--                   이름·닉네임으로 찾은 회원의 전체 번호는 이 동의가 있을 때만 prepare_sms 에서 내려줌.
--   전화번호로 찾은 경우 여행장이 번호를 이미 알고 입력했으므로 앱은 입력한 번호로 문자를 쓰고,
--   서버는 그 번호를 다시 내려주지 않는다(마스킹 번호만 반환).

alter table travel_shared.directory add column if not exists sms_invitable boolean not null default false;

create table if not exists travel_shared.invite_sms_log (
  id bigint generated always as identity primary key,
  sender uuid not null,
  target uuid not null,
  scope text not null check (scope in ('trip','group')),
  ref uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists invite_sms_log_sender_time on travel_shared.invite_sms_log(sender, created_at desc);
create index if not exists invite_sms_log_target_time on travel_shared.invite_sms_log(target, created_at desc);
alter table travel_shared.invite_sms_log enable row level security;
revoke all on table travel_shared.invite_sms_log from public, anon, authenticated;

-- 공통: 세션 확인 + 여행장/모임장 확인. 통과하면 true, 아니면 예외.
create or replace function travel_shared.invite_owner_check(scope text, ref uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null or not exists (
    select 1 from auth.sessions s join auth.users u on u.id = s.user_id
    where s.user_id = me and not u.is_anonymous and s.id::text = auth.jwt()->>'session_id'
  ) then raise exception 'access denied' using errcode = '42501'; end if;
  if scope = 'trip' then
    if not exists (select 1 from travel_shared.trips t
      where t.id = ref and t.owner = me and t.room is null and t.archived_at is null)
    then raise exception 'access denied' using errcode = '42501'; end if;
  elsif scope = 'group' then
    if not exists (select 1 from travel_shared.groups g
      where g.id = ref and g.owner = me and g.archived_at is null)
    then raise exception 'access denied' using errcode = '42501'; end if;
  else
    raise exception 'invalid scope' using errcode = '22023';
  end if;
end;
$$;
revoke all on function travel_shared.invite_owner_check(text, uuid) from public, anon, authenticated;

-- 공통: 초대할 수 있는 대상인지(본인, 이미 참여 중인 회원, 여행장/모임장 제외)
create or replace function travel_shared.invite_target_open(scope text, ref uuid, target uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select target is not null and target <> auth.uid() and case scope
    when 'trip' then not exists (select 1 from travel_shared.trips t where t.id = ref and t.owner = target)
      and not exists (select 1 from travel_shared.members m where m.trip = ref and m.member = target)
    when 'group' then not exists (select 1 from travel_shared.groups g where g.id = ref and g.owner = target)
      and not exists (select 1 from travel_shared.group_members m where m.room = ref and m.member = target)
    else false end;
$$;
revoke all on function travel_shared.invite_target_open(text, uuid, uuid) from public, anon, authenticated;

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
      'sms', p.phone ~ '^8210[0-9]{8}$' and (by_kind = 'phone' or p.sms_invitable)
    ) order by p.real_name, p.nickname), '[]'::jsonb)
  into result
  from (
    select d.account, d.real_name, d.nickname, d.phone, d.sms_invitable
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
-- 대상이 searchable 이고 sms_invitable 에 동의했을 때만 전체 번호를 돌려준다.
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
  where d.account = target_id and d.searchable and d.sms_invitable;
  if not found then raise exception 'sms consent missing' using errcode = '42501'; end if;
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

-- 내 문자 초대 동의: { action: 'get' } 또는 { action: 'set', allow: true|false } → { sms_invitable }
create or replace function public.travel_invite_contact_consent(input jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  flag boolean;
begin
  if me is null or not exists (
    select 1 from auth.sessions s join auth.users u on u.id = s.user_id
    where s.user_id = me and not u.is_anonymous and s.id::text = auth.jwt()->>'session_id'
  ) then raise exception 'access denied' using errcode = '42501'; end if;
  if input->>'action' = 'set' then
    if jsonb_typeof(input->'allow') <> 'boolean' then raise exception 'invalid input' using errcode = '22023'; end if;
    update travel_shared.directory set sms_invitable = (input->>'allow')::boolean where account = me returning sms_invitable into flag;
  elsif input->>'action' = 'get' then
    select d.sms_invitable into flag from travel_shared.directory d where d.account = me;
  else
    raise exception 'invalid input' using errcode = '22023';
  end if;
  if not found then raise exception 'profile missing' using errcode = '42501'; end if;
  return jsonb_build_object('sms_invitable', flag);
end;
$$;
revoke all on function public.travel_invite_contact_consent(jsonb) from public, anon, authenticated;
grant execute on function public.travel_invite_contact_consent(jsonb) to authenticated;

-- 적용 후 확인 (읽기 전용)
-- select proname, proacl from pg_proc where proname like 'travel_invite_%' or proname in ('invite_owner_check','invite_target_open');
-- select has_function_privilege('anon', 'public.travel_invite_member_search(jsonb)', 'execute');  -- false 여야 함
-- select has_table_privilege('authenticated', 'travel_shared.invite_sms_log', 'select');            -- false 여야 함
--
-- 기능만 끄기 (데이터 보존): 앱은 함수가 없거나 권한이 없으면 새 화면을 숨기고 기존 링크 초대만 보여 준다.
-- revoke execute on function public.travel_invite_member_search(jsonb) from authenticated;
-- revoke execute on function public.travel_invite_member_prepare_sms(jsonb) from authenticated;
-- revoke execute on function public.travel_invite_contact_consent(jsonb) from authenticated;
--
-- 완전히 되돌리기 (동의 값과 문자 기록이 사라짐. 필요할 때만):
-- drop function if exists public.travel_invite_member_search(jsonb);
-- drop function if exists public.travel_invite_member_prepare_sms(jsonb);
-- drop function if exists public.travel_invite_contact_consent(jsonb);
-- drop function if exists travel_shared.invite_target_open(text, uuid, uuid);
-- drop function if exists travel_shared.invite_owner_check(text, uuid);
-- drop table if exists travel_shared.invite_sms_log;
-- alter table travel_shared.directory drop column if exists sms_invitable;
