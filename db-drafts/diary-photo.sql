-- v0.6.79 공동 일기 대표 사진: 상태 확인·삭제
-- 대상: Supabase 프로젝트 uuyqhqeautyfveprfjxb (청라학원 프로젝트 아님). migration 이름 예: diary_photo_v0679
-- 새 함수 1개만 추가한다. 기존 표·함수·데이터·권한은 바꾸지 않는다.
--
-- 사진 저장·변경은 기존 travel_shared_action('photo')를 그대로 쓴다(이미 있는 규칙: 사진이 없으면 참여자 누구나 등록,
-- 이미 있으면 올린 사람 또는 여행장만 교체). 이 함수는 같은 규칙으로
--   state  : 이 날짜에 사진이 있는지, 내가 바꾸거나 지울 수 있는지
--   delete : 이 여행·이 날짜의 대표 사진 한 장만 삭제(일기 글 travel_shared.notes, 다른 날짜 사진은 건드리지 않음)
-- 를 제공한다. 참여 확인은 travel_shared_action과 같다: 모임 여행은 모임장·모임원, 일반 공동 여행은 여행장·참여자.
-- 보관(완료)된 여행·모임은 기존처럼 거부한다.
--
-- 적용 전 확인: travel_shared.photos(trip, day, member, photo), travel_shared.trips(id, owner, room, archived_at),
--               travel_shared.members(trip, member), travel_shared.groups(id, owner, archived_at), travel_shared.group_members(room, member)

create or replace function public.travel_diary_photo(input jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  me uuid := auth.uid();
  act text := coalesce(input->>'action', '');
  trip_id uuid;
  day_value date;
  owner_access boolean;
  room_id uuid;
  trip_archived timestamptz;
  group_archived timestamptz;
  photo_member uuid;
  has_photo boolean;
begin
  if me is null or not exists (
    select 1 from auth.users u join auth.sessions s on s.user_id = u.id
    where u.id = me and not u.is_anonymous and s.id::text = (auth.jwt()->>'session_id')
  ) then
    raise exception 'login required' using errcode = '42501';
  end if;
  begin
    trip_id := (input->>'trip')::uuid;
    day_value := (input->>'day')::date;
  exception when others then
    raise exception 'invalid input' using errcode = '22023';
  end;
  if trip_id is null or day_value is null then
    raise exception 'invalid input' using errcode = '22023';
  end if;

  select t.owner = me, t.room, t.archived_at into owner_access, room_id, trip_archived
    from travel_shared.trips t where t.id = trip_id for no key update;
  if owner_access is null then
    raise exception 'access denied' using errcode = '42501';
  end if;
  if room_id is not null then
    select g.archived_at into group_archived from travel_shared.groups g where g.id = room_id for share;
    if group_archived is not null or not exists (
      select 1 from travel_shared.groups g where g.id = room_id
        and (g.owner = me or exists (select 1 from travel_shared.group_members gm where gm.room = g.id and gm.member = me))
    ) then
      raise exception 'access denied' using errcode = '42501';
    end if;
  elsif not owner_access and not exists (
    select 1 from travel_shared.members m where m.trip = trip_id and m.member = me
  ) then
    raise exception 'access denied' using errcode = '42501';
  end if;
  if trip_archived is not null then
    raise exception 'trip unavailable' using errcode = '42501';
  end if;

  select p.member into photo_member from travel_shared.photos p
    where p.trip = trip_id and p.day = day_value for update;
  has_photo := found;

  if act = 'state' then
    return jsonb_build_object(
      'day', day_value,
      'exists', has_photo,
      'can_change', not has_photo or photo_member = me or owner_access,
      'can_delete', has_photo and (photo_member = me or owner_access));
  elsif act = 'delete' then
    if not has_photo then
      return jsonb_build_object('deleted', false);
    end if;
    if not (photo_member = me or owner_access) then
      raise exception 'access denied' using errcode = '42501';
    end if;
    delete from travel_shared.photos where trip = trip_id and day = day_value;
    return jsonb_build_object('deleted', true);
  end if;
  raise exception 'unknown action' using errcode = '22023';
end;
$function$;

revoke all on function public.travel_diary_photo(jsonb) from public, anon, authenticated;
grant execute on function public.travel_diary_photo(jsonb) to authenticated;

-- 적용 후 확인 (읽기만)
-- select p.proname, p.proacl from pg_proc p where p.proname = 'travel_diary_photo';  -- authenticated만 실행
-- select count(*) from travel_shared.photos;  -- 적용 전과 같음

-- 롤백: drop function if exists public.travel_diary_photo(jsonb);
--       (앱은 함수가 없으면 사진 삭제 버튼만 숨기고, 촬영·변경은 기존 기능으로 계속 동작)
