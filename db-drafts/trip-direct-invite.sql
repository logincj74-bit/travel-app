-- v0.6.60 함께 여행 앱 내부 초대 (작성만 함. 운영 Supabase에 아직 적용하지 않음)
-- 적용 대상: 프로젝트 ID uuyqhqeautyfveprfjxb (eodikkaji-travel). 청라학원 등 다른 프로젝트와 혼동하지 말 것.
-- 전제: v0.6.55 invite_member_sms_v0655 적용됨(travel_shared.invite_owner_check, travel_shared.invite_target_open 사용).
--       v0.6.58 적용 여부와는 무관하다. v0.6.55·v0.6.58 SQL은 다시 적용하지 말 것.
--
-- 왜 새로 만드는가
--   길동무에는 travel_member_directory(invite/inbox/accept/decline) + direct_group_invites 가 있지만, 이는 모임(room) 전용이다.
--   모임 초대를 여행에 재사용하면 모임 회원 권한이 여행으로 번지거나 반대가 될 수 있어서, 여행 전용 표와 함수를 따로 둔다.
--   기존 함수(travel_member_directory, travel_shared_action, travel_group_action 등)와 기존 표는 바꾸지 않는다.
--
-- 바뀌는 것
--   1) 표 travel_shared.direct_trip_invites (trip, target, sender, created_at). 기본키 (trip, target)로 같은 여행 중복 초대를 막는다.
--      RLS를 켜고 직접 권한은 주지 않는다(함수로만 접근). 여행이나 계정이 지워지면 함께 지워진다.
--   2) 함수 public.travel_trip_direct_invite(input jsonb), 로그인 회원(authenticated)만 실행
--      { action:'invite',  trip, target } 여행장만. 대상: 검색 허용 회원, 본인·여행장·이미 참여한 회원 제외, 모임 연결 여행·휴지통 제외
--                                         → { status:'sent' | 'already' }   (보내는 사람 1시간 30건)
--      { action:'sent',    trip }         여행장만. 아직 답하지 않은 초대 대상 → { targets:[uuid] }
--      { action:'cancel',  trip, target } 여행장만. 보낸 초대 취소
--      { action:'inbox' }                 내가 받은 초대 → [{ trip, title, owner_label, created_at }]
--      { action:'accept',  trip }         받은 사람만. 여행 참여(travel_shared.members 추가, 라벨=닉네임 또는 실명) 후 초대 삭제 → { trip }
--      { action:'decline', trip }         받은 사람만. 초대 삭제 → { ok:true }
--   참여 승인 정책: 여행장이 회원을 골라 보낸 초대이므로, 받은 사람이 수락하면 바로 참여한다(길동무 앱 내부 초대와 같은 방식).
--   초대 링크로 들어오는 사람은 지금처럼 여행장 승인을 거친다.

begin;

create table if not exists travel_shared.direct_trip_invites (
  trip uuid not null references travel_shared.trips(id) on delete cascade,
  target uuid not null references auth.users(id) on delete cascade,
  sender uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (trip, target)
);
create index if not exists direct_trip_invites_target on travel_shared.direct_trip_invites(target, created_at desc);
create index if not exists direct_trip_invites_sender_time on travel_shared.direct_trip_invites(sender, created_at desc);
alter table travel_shared.direct_trip_invites enable row level security;
revoke all on table travel_shared.direct_trip_invites from public, anon, authenticated;

create or replace function public.travel_trip_direct_invite(input jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  act text := coalesce(input->>'action', '');
  trip_id uuid;
  target_id uuid;
  label_value text;
  result jsonb;
begin
  if me is null or not exists (
    select 1 from auth.sessions s join auth.users u on u.id = s.user_id
    where s.user_id = me and not u.is_anonymous and s.id::text = auth.jwt()->>'session_id'
  ) then raise exception 'access denied' using errcode = '42501'; end if;

  if act in ('invite', 'sent', 'cancel', 'accept', 'decline') then
    begin
      trip_id := (input->>'trip')::uuid;
      if act in ('invite', 'cancel') then target_id := (input->>'target')::uuid; end if;
    exception when others then raise exception 'invalid input' using errcode = '22023'; end;
    if trip_id is null or (act in ('invite', 'cancel') and target_id is null) then raise exception 'invalid input' using errcode = '22023'; end if;
  end if;

  if act = 'invite' then
    perform travel_shared.invite_owner_check('trip', trip_id);
    if not exists (select 1 from travel_shared.directory d where d.account = target_id and d.searchable)
      or not travel_shared.invite_target_open('trip', trip_id, target_id)
    then raise exception 'access denied' using errcode = '42501'; end if;
    if exists (select 1 from travel_shared.direct_trip_invites i where i.trip = trip_id and i.target = target_id) then
      return jsonb_build_object('status', 'already');
    end if;
    if (select count(*) from travel_shared.direct_trip_invites i where i.sender = me and i.created_at > now() - interval '1 hour') >= 30 then
      return jsonb_build_object('status', 'limited');
    end if;
    insert into travel_shared.direct_trip_invites(trip, target, sender) values (trip_id, target_id, me)
      on conflict (trip, target) do nothing;
    return jsonb_build_object('status', 'sent');

  elsif act = 'sent' then
    perform travel_shared.invite_owner_check('trip', trip_id);
    select coalesce(jsonb_agg(i.target order by i.created_at), '[]'::jsonb) into result
    from travel_shared.direct_trip_invites i where i.trip = trip_id;
    return jsonb_build_object('targets', result);

  elsif act = 'cancel' then
    perform travel_shared.invite_owner_check('trip', trip_id);
    delete from travel_shared.direct_trip_invites i where i.trip = trip_id and i.target = target_id;
    return jsonb_build_object('ok', true);

  elsif act = 'inbox' then
    select coalesce(jsonb_agg(jsonb_build_object(
        'trip', t.id, 'title', t.title,
        'owner_label', coalesce(nullif(o.nickname, ''), nullif(o.real_name, ''), '여행장'),
        'created_at', i.created_at) order by i.created_at desc), '[]'::jsonb)
    into result
    from travel_shared.direct_trip_invites i
    join travel_shared.trips t on t.id = i.trip and t.owner = i.sender and t.room is null and t.archived_at is null
    left join travel_shared.directory o on o.account = t.owner
    where i.target = me
      and not exists (select 1 from travel_shared.members m where m.trip = t.id and m.member = me);
    return result;

  elsif act = 'accept' then
    if not exists (
      select 1 from travel_shared.direct_trip_invites i
      join travel_shared.trips t on t.id = i.trip and t.owner = i.sender and t.room is null and t.archived_at is null
      where i.trip = trip_id and i.target = me
    ) then raise exception 'invite missing' using errcode = '42501'; end if;
    select coalesce(nullif(d.nickname, ''), nullif(d.real_name, ''), '회원') into label_value
    from travel_shared.directory d where d.account = me;
    insert into travel_shared.members(trip, member, label) values (trip_id, me, coalesce(label_value, '회원'))
      on conflict (trip, member) do nothing;
    delete from travel_shared.direct_trip_invites i where i.trip = trip_id and i.target = me;
    return jsonb_build_object('trip', trip_id);

  elsif act = 'decline' then
    delete from travel_shared.direct_trip_invites i where i.trip = trip_id and i.target = me;
    return jsonb_build_object('ok', true);

  else
    raise exception 'invalid input' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.travel_trip_direct_invite(jsonb) from public, anon, authenticated;
grant execute on function public.travel_trip_direct_invite(jsonb) to authenticated;

commit;

-- 확인
-- select has_table_privilege('authenticated', 'travel_shared.direct_trip_invites', 'select');            -- false
-- select has_function_privilege('anon', 'public.travel_trip_direct_invite(jsonb)', 'execute');           -- false
-- select has_function_privilege('authenticated', 'public.travel_trip_direct_invite(jsonb)', 'execute');  -- true
-- select conname from pg_constraint where conrelid = 'travel_shared.members'::regclass and contype in ('p','u');
--   -- (trip, member) 고유 제약이 있어야 함(on conflict 에 사용). 없으면 적용하지 말고 Claude에게 알릴 것.
--
-- 기능만 끄기(데이터 보존): revoke execute on function public.travel_trip_direct_invite(jsonb) from authenticated;
-- 완전히 되돌리기: drop function if exists public.travel_trip_direct_invite(jsonb);
--                 drop table if exists travel_shared.direct_trip_invites;   -- 아직 답하지 않은 초대만 사라짐(참여한 회원은 그대로)
