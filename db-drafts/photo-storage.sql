-- v0.6.82 사진 저장 구조: DB base64 → Supabase Storage (새로 올리는 사진부터)
-- 대상: Supabase 프로젝트 uuyqhqeautyfveprfjxb (청라학원 프로젝트 아님). migration 이름 예: photo_storage_v0682
-- 범위: 공동 여행 대표 사진(trip_covers), 공동 일기 대표 사진(photos), 프로필 사진, 길동무 화면 대표 사진.
--       개인 세줄일기 사진과 기존 사진 옮기기는 v0.6.83(별도 승인).
--
-- 원칙
-- - 기존 사진(base64)은 지우지 않는다. 새로 올리는 사진만 Storage에 저장하고, 표시할 때 경로가 있으면 Storage, 없으면 기존 base64.
-- - 올릴 때마다 새 파일 이름(…/{uuid}.jpg). 같은 경로를 덮어쓰지 않으므로 캐시가 꼬이지 않고, 업로드가 끝나야 DB가 새 경로로 바뀐다.
--   업로드 성공 + DB 기록 실패 → 새 파일은 연결되지 않은 채 남고(나중 정리), 화면·DB는 기존 사진 그대로.
-- - 앱은 Storage 파일을 직접 고치거나 지울 수 없다(update·delete 정책 없음). 바꾸거나 지운 사진의 파일은
--   travel_shared.retired_photo_objects에 기록만 하고, 실제 삭제는 나중에 운영자 승인 후(v0.6.83 정리 함수).
-- - 권한은 기존 규칙 그대로
--   · 공동 여행 대표 사진: 보기 = 참여자, 바꾸기·지우기 = 여행장(모임 여행은 모임장) — travel_trip_cover와 같음
--   · 공동 일기 사진: 보기 = 참여자, 사진이 없으면 참여자 누구나, 있으면 올린 사람·여행장 — travel_shared_action('photo')와 같음
--   · 개인 사진: 본인만
--   · 보관(완료)된 여행·모임은 바꾸기 거부
-- - 옛 앱(캐시된 이전 버전)이 base64로 저장하면 트리거가 경로를 비워 가장 최근 사진이 보이게 한다.
--
-- 적용 전 확인: travel_shared.trip_covers(trip, photo, updated_at), travel_shared.photos(trip, day, member, photo),
--               travel_shared.trips(id, owner, room, archived_at), members(trip, member), groups(id, owner, archived_at), group_members(room, member),
--               storage.buckets, storage.objects(bucket_id, name, owner, owner_id)

-- 1. 버킷 (비공개, 1MB, JPEG만)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-photos', 'trip-photos', false, 1048576, array['image/jpeg']),
       ('personal-photos', 'personal-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

-- 2. 경로 열 (기존 base64 열은 그대로 두고, 새 사진은 경로만 가진 행이 될 수 있게 NOT NULL을 푼다)
alter table travel_shared.trip_covers add column if not exists photo_path text;
alter table travel_shared.photos add column if not exists photo_path text;
alter table travel_shared.photos add column if not exists photo_updated_at timestamptz;
alter table travel_shared.trip_covers alter column photo drop not null;
alter table travel_shared.photos alter column photo drop not null;

-- 3. 개인 사진 경로(프로필, 길동무 화면 대표 사진) — 다른 기기에서도 같은 사진
create table if not exists travel_shared.member_photos (
  member uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('profile', 'group-cover')),
  path text not null,
  updated_at timestamptz not null default now(),
  primary key (member, kind)
);
-- 4. 바꾸거나 지운 사진 파일(나중에 승인 후 정리). 회원·여행이 지워져도 정리 대상이 남도록 외래키 없음
create table if not exists travel_shared.retired_photo_objects (
  id bigint generated always as identity primary key,
  bucket text not null,
  path text not null,
  reason text not null,
  retired_at timestamptz not null default now()
);
alter table travel_shared.member_photos enable row level security;
alter table travel_shared.retired_photo_objects enable row level security;
revoke all on travel_shared.member_photos from public, anon, authenticated;
revoke all on travel_shared.retired_photo_objects from public, anon, authenticated;

-- 5. 내부 도우미 ------------------------------------------------------------
-- 지금 로그인한 세션이 살아 있는 회원인지
create or replace function travel_shared.photo_live_member()
returns uuid language sql stable security definer set search_path to '' as $function$
  select u.id from auth.users u join auth.sessions s on s.user_id = u.id
  where u.id = auth.uid() and not u.is_anonymous and s.id::text = (auth.jwt()->>'session_id') limit 1
$function$;

-- 여행 권한: 'read'(참여자, 보관된 여행도 보기 가능) · 'write'(참여자, 보관 아님) · 'cover'(대표 사진 주인, 보관 아님) · 'owner'(여행장, 보관 아님)
create or replace function travel_shared.photo_trip_access(trip_id uuid, need text)
returns boolean language plpgsql stable security definer set search_path to '' as $function$
declare
  me uuid := travel_shared.photo_live_member();
  t_owner uuid; t_room uuid; t_archived timestamptz;
  g_owner uuid; g_archived timestamptz;
  member boolean;
begin
  if me is null or trip_id is null then return false; end if;
  select t.owner, t.room, t.archived_at into t_owner, t_room, t_archived from travel_shared.trips t where t.id = trip_id;
  if not found then return false; end if;
  if t_room is not null then
    select g.owner, g.archived_at into g_owner, g_archived from travel_shared.groups g where g.id = t_room;
    if not found then return false; end if;
    member := g_owner = me or exists (select 1 from travel_shared.group_members m where m.room = t_room and m.member = me);
  else
    member := t_owner = me or exists (select 1 from travel_shared.members m where m.trip = trip_id and m.member = me);
  end if;
  if not member then return false; end if;
  if need = 'read' then return true; end if;
  if t_archived is not null or g_archived is not null then return false; end if;
  if need = 'write' then return true; end if;
  if need = 'cover' then return case when t_room is null then t_owner = me else g_owner = me end; end if;
  if need = 'owner' then return t_owner = me; end if;
  return false;
end;
$function$;

-- Storage 경로 검사. 허용 모양:
--   trip-photos     trip/{trip}/cover/{uuid}.jpg · trip/{trip}/diary/{YYYY-MM-DD}/{uuid}.jpg
--   personal-photos {member}/profile/{uuid}.jpg · {member}/group-cover/{uuid}.jpg
create or replace function travel_shared.photo_path_parts(bucket text, path text)
returns jsonb language sql immutable set search_path to '' as $function$
  select case
    when bucket = 'trip-photos' and path ~ '^trip/[0-9a-f-]{36}/cover/[0-9a-f-]{36}\.jpg$'
      then jsonb_build_object('trip', split_part(path, '/', 2), 'kind', 'cover')
    when bucket = 'trip-photos' and path ~ '^trip/[0-9a-f-]{36}/diary/[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f-]{36}\.jpg$'
      then jsonb_build_object('trip', split_part(path, '/', 2), 'kind', 'diary', 'day', split_part(path, '/', 4))
    when bucket = 'personal-photos' and path ~ '^[0-9a-f-]{36}/(profile|group-cover)/[0-9a-f-]{36}\.jpg$'
      then jsonb_build_object('member', split_part(path, '/', 1), 'kind', split_part(path, '/', 2))
  end
$function$;

-- Storage 정책에서 쓰는 판단(참/거짓만 돌려준다)
create or replace function travel_shared.photo_can_read(bucket text, path text)
returns boolean language plpgsql stable security definer set search_path to '' as $function$
declare p jsonb := travel_shared.photo_path_parts(bucket, path); me uuid;
begin
  if p is null then return false; end if;
  if bucket = 'personal-photos' then me := travel_shared.photo_live_member(); return me is not null and p->>'member' = me::text; end if;
  return travel_shared.photo_trip_access((p->>'trip')::uuid, 'read');
end;
$function$;

create or replace function travel_shared.photo_can_upload(bucket text, path text)
returns boolean language plpgsql stable security definer set search_path to '' as $function$
declare p jsonb := travel_shared.photo_path_parts(bucket, path); me uuid; owner_id uuid; trip_id uuid; existing uuid;
begin
  if p is null then return false; end if;
  me := travel_shared.photo_live_member();
  if me is null then return false; end if;
  if bucket = 'personal-photos' then return p->>'member' = me::text; end if;
  trip_id := (p->>'trip')::uuid;
  if p->>'kind' = 'cover' then return travel_shared.photo_trip_access(trip_id, 'cover'); end if;
  if not travel_shared.photo_trip_access(trip_id, 'write') then return false; end if;
  select ph.member into existing from travel_shared.photos ph where ph.trip = trip_id and ph.day = (p->>'day')::date;
  return existing is null or existing = me or travel_shared.photo_trip_access(trip_id, 'owner');
end;
$function$;

create or replace function travel_shared.photo_retire(bucket text, path text, reason text)
returns void language sql volatile security definer set search_path to '' as $function$
  insert into travel_shared.retired_photo_objects(bucket, path, reason) select bucket, path, reason where path is not null
$function$;

revoke all on function travel_shared.photo_live_member() from public, anon, authenticated;
revoke all on function travel_shared.photo_trip_access(uuid, text) from public, anon, authenticated;
revoke all on function travel_shared.photo_path_parts(text, text) from public, anon, authenticated;
revoke all on function travel_shared.photo_can_read(text, text) from public, anon;
revoke all on function travel_shared.photo_can_upload(text, text) from public, anon;
revoke all on function travel_shared.photo_retire(text, text, text) from public, anon, authenticated;
-- 정책 평가에 필요(참·거짓만 돌려줌)
grant usage on schema travel_shared to authenticated;
grant execute on function travel_shared.photo_can_read(text, text), travel_shared.photo_can_upload(text, text) to authenticated;

-- 6. Storage 정책: 보기·올리기만. 고치기·지우기 정책은 만들지 않는다(앱에서 파일 삭제 불가).
drop policy if exists "travel photos read" on storage.objects;
drop policy if exists "travel photos upload" on storage.objects;
create policy "travel photos read" on storage.objects for select to authenticated
  using (bucket_id in ('trip-photos', 'personal-photos') and travel_shared.photo_can_read(bucket_id, name));
create policy "travel photos upload" on storage.objects for insert to authenticated
  with check (bucket_id in ('trip-photos', 'personal-photos') and travel_shared.photo_can_upload(bucket_id, name));

-- 7. 옛 앱이 base64로 저장하면 경로를 비워 가장 최근 사진이 보이게(그 경로 파일은 정리 목록으로)
create or replace function travel_shared.photo_legacy_write()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if new.photo is not null and new.photo is distinct from old.photo and old.photo_path is not null and new.photo_path is not distinct from old.photo_path then
    perform travel_shared.photo_retire('trip-photos', old.photo_path, 'legacy-overwrite');
    new.photo_path := null;
  end if;
  return new;
end;
$function$;
drop trigger if exists photo_legacy_write on travel_shared.trip_covers;
create trigger photo_legacy_write before update on travel_shared.trip_covers for each row execute function travel_shared.photo_legacy_write();
drop trigger if exists photo_legacy_write on travel_shared.photos;
create trigger photo_legacy_write before update on travel_shared.photos for each row execute function travel_shared.photo_legacy_write();
-- 행이 지워질 때(옛 앱의 삭제, 공동 일기 사진 삭제, 여행 삭제) 그 경로 파일도 정리 목록으로
create or replace function travel_shared.photo_row_deleted()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  perform travel_shared.photo_retire('trip-photos', old.photo_path, 'row-deleted');
  return old;
end;
$function$;
revoke all on function travel_shared.photo_legacy_write() from public, anon, authenticated;
revoke all on function travel_shared.photo_row_deleted() from public, anon, authenticated;
drop trigger if exists photo_row_deleted on travel_shared.trip_covers;
create trigger photo_row_deleted after delete on travel_shared.trip_covers for each row when (old.photo_path is not null) execute function travel_shared.photo_row_deleted();
drop trigger if exists photo_row_deleted on travel_shared.photos;
create trigger photo_row_deleted after delete on travel_shared.photos for each row when (old.photo_path is not null) execute function travel_shared.photo_row_deleted();

-- 8. 앱이 부르는 함수 --------------------------------------------------------
create or replace function public.travel_photo(input jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  me uuid := travel_shared.photo_live_member();
  act text := coalesce(input->>'action', '');
  trip_id uuid;
  day_value date;
  path text;
  v_kind text;
  old_path text;
  cover_path text;
  cover_at timestamptz;
  diary_path text;
  diary_at timestamptz;
  existing_member uuid;
  existing_path text;
  has_row boolean;
begin
  if me is null then raise exception 'login required' using errcode = '42501'; end if;
  if octet_length(input::text) > 4000 then raise exception 'invalid input' using errcode = '22023'; end if;

  -- 개인 사진 -------------------------------------------------------------
  if act in ('me-get', 'me-set', 'me-delete') then
    if act = 'me-get' then
      return jsonb_build_object(
        'profile', (select jsonb_build_object('path', p.path, 'updated_at', p.updated_at) from travel_shared.member_photos p where p.member = me and p.kind = 'profile'),
        'group_cover', (select jsonb_build_object('path', p.path, 'updated_at', p.updated_at) from travel_shared.member_photos p where p.member = me and p.kind = 'group-cover'));
    end if;
    v_kind := input->>'kind';
    if v_kind is null or v_kind not in ('profile', 'group-cover') then raise exception 'invalid input' using errcode = '22023'; end if;
    select p.path into old_path from travel_shared.member_photos p where p.member = me and p.kind = v_kind for update;
    if act = 'me-set' then
      path := input->>'path';
      if travel_shared.photo_path_parts('personal-photos', path) is null or split_part(path, '/', 1) <> me::text or split_part(path, '/', 2) <> v_kind
        or not exists (select 1 from storage.objects o where o.bucket_id = 'personal-photos' and o.name = path
                       and coalesce(o.owner_id, o.owner::text) = me::text) then
        raise exception 'photo not uploaded' using errcode = '22023';
      end if;
      insert into travel_shared.member_photos(member, kind, path) values (me, v_kind, path)
        on conflict (member, kind) do update set path = excluded.path, updated_at = now();
      if old_path is not null and old_path <> path then perform travel_shared.photo_retire('personal-photos', old_path, 'replaced'); end if;
    else
      delete from travel_shared.member_photos p where p.member = me and p.kind = v_kind;
      perform travel_shared.photo_retire('personal-photos', old_path, 'deleted');
    end if;
    return jsonb_build_object('saved', true, 'path', case when act = 'me-set' then path end);
  end if;

  -- 공동 여행 사진 ---------------------------------------------------------
  begin
    trip_id := (input->>'trip')::uuid;
    day_value := nullif(input->>'day', '')::date;
  exception when others then
    raise exception 'invalid input' using errcode = '22023';
  end;
  -- Serialize photo writes with the existing travel_shared_action trip lock, including dates with no photo row yet.
  if act in ('cover-set', 'cover-delete', 'diary-set') then
    perform 1 from travel_shared.groups g join travel_shared.trips t on t.room = g.id where t.id = trip_id for share of g;
    perform 1 from travel_shared.trips t where t.id = trip_id for no key update of t;
  end if;
  if not travel_shared.photo_trip_access(trip_id, 'read') then raise exception 'access denied' using errcode = '42501'; end if;

  if act = 'trip-get' then
    select c.photo_path, c.updated_at into cover_path, cover_at from travel_shared.trip_covers c where c.trip = trip_id;
    if day_value is not null then
      select p.photo_path, p.photo_updated_at into diary_path, diary_at from travel_shared.photos p where p.trip = trip_id and p.day = day_value;
    end if;
    return jsonb_build_object(
      'day', day_value,
      'cover', case when cover_path is not null then jsonb_build_object('path', cover_path, 'updated_at', cover_at) end,
      'diary', case when diary_path is not null then jsonb_build_object('path', diary_path, 'updated_at', diary_at) end,
      'can_cover', travel_shared.photo_trip_access(trip_id, 'cover'));

  elsif act = 'cover-set' then
    if not travel_shared.photo_trip_access(trip_id, 'cover') then raise exception 'owner only' using errcode = '42501'; end if;
    path := input->>'path';
    if travel_shared.photo_path_parts('trip-photos', path)->>'kind' is distinct from 'cover' or split_part(path, '/', 2) <> trip_id::text
      or not exists (select 1 from storage.objects o where o.bucket_id = 'trip-photos' and o.name = path and coalesce(o.owner_id, o.owner::text) = me::text) then
      raise exception 'photo not uploaded' using errcode = '22023';
    end if;
    select c.photo_path into old_path from travel_shared.trip_covers c where c.trip = trip_id for update;
    insert into travel_shared.trip_covers(trip, photo, photo_path) values (trip_id, null, path)
      on conflict (trip) do update set photo = null, photo_path = excluded.photo_path, updated_at = now();
    if old_path is not null and old_path <> path then perform travel_shared.photo_retire('trip-photos', old_path, 'replaced'); end if;
    return jsonb_build_object('saved', true, 'path', path);

  elsif act = 'cover-delete' then
    if not travel_shared.photo_trip_access(trip_id, 'cover') then raise exception 'owner only' using errcode = '42501'; end if;
    delete from travel_shared.trip_covers where trip = trip_id;  -- 경로 파일은 트리거가 정리 목록에 남김
    return jsonb_build_object('deleted', found);

  elsif act = 'diary-set' then
    if day_value is null then raise exception 'invalid input' using errcode = '22023'; end if;
    if not travel_shared.photo_trip_access(trip_id, 'write') then raise exception 'trip unavailable' using errcode = '42501'; end if;
    path := input->>'path';
    if travel_shared.photo_path_parts('trip-photos', path)->>'kind' is distinct from 'diary' or split_part(path, '/', 2) <> trip_id::text
      or split_part(path, '/', 4) <> to_char(day_value, 'YYYY-MM-DD')
      or not exists (select 1 from storage.objects o where o.bucket_id = 'trip-photos' and o.name = path and coalesce(o.owner_id, o.owner::text) = me::text) then
      raise exception 'photo not uploaded' using errcode = '22023';
    end if;
    select p.member, p.photo_path into existing_member, existing_path from travel_shared.photos p where p.trip = trip_id and p.day = day_value for update;
    has_row := found;
    if has_row and existing_member is distinct from me and not travel_shared.photo_trip_access(trip_id, 'owner') then
      raise exception 'photo already set' using errcode = '42501';
    end if;
    insert into travel_shared.photos(trip, day, member, photo, photo_path, photo_updated_at) values (trip_id, day_value, me, null, path, now())
      on conflict (trip, day) do update set member = excluded.member, photo = null, photo_path = excluded.photo_path, photo_updated_at = now()
      where travel_shared.photos.member = me or travel_shared.photo_trip_access(trip_id, 'owner');
    if not found then raise exception 'photo already set' using errcode = '42501'; end if;
    if existing_path is not null and existing_path <> path then perform travel_shared.photo_retire('trip-photos', existing_path, 'replaced'); end if;
    return jsonb_build_object('saved', true, 'path', path);
  end if;

  raise exception 'unknown action' using errcode = '22023';
end;
$function$;

revoke all on function public.travel_photo(jsonb) from public, anon, authenticated;
grant execute on function public.travel_photo(jsonb) to authenticated;

-- 9. 운영자 확인용(읽기만): Storage 파일 중 어디에도 연결되지 않은 것(업로드 후 DB 기록 실패 등)과 정리 목록 수
create or replace function public.travel_photo_storage_report()
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
begin
  if not exists (select 1 from travel_shared.app_operator a where a.account = travel_shared.photo_live_member()) then
    raise exception 'access denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'objects', (select count(*) from storage.objects o where o.bucket_id in ('trip-photos', 'personal-photos')),
    'bytes', (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o where o.bucket_id in ('trip-photos', 'personal-photos')),
    'unlinked_over_1_day', (select count(*) from storage.objects o
      where o.bucket_id in ('trip-photos', 'personal-photos') and o.created_at < now() - interval '1 day'
        and not exists (select 1 from travel_shared.trip_covers c where c.photo_path = o.name)
        and not exists (select 1 from travel_shared.photos p where p.photo_path = o.name)
        and not exists (select 1 from travel_shared.member_photos m where m.path = o.name)),
    'retired', (select count(*) from travel_shared.retired_photo_objects),
    'legacy_base64', jsonb_build_object(
      'trip_covers', (select count(*) from travel_shared.trip_covers where photo is not null),
      'photos', (select count(*) from travel_shared.photos where photo is not null)));
end;
$function$;
revoke all on function public.travel_photo_storage_report() from public, anon, authenticated;
grant execute on function public.travel_photo_storage_report() to authenticated;

-- 적용 후 확인 (읽기만)
-- select id, public, file_size_limit, allowed_mime_types from storage.buckets where id in ('trip-photos','personal-photos');  -- public=false, 1048576, {image/jpeg}
-- select policyname, cmd from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'travel photos%';  -- read(SELECT), upload(INSERT)만
-- select count(*) from travel_shared.trip_covers; select count(*) from travel_shared.photos;  -- 적용 전과 같음(기존 사진 그대로)

-- 롤백 (기존 base64 사진·여행 데이터 영향 없음. 새로 올린 Storage 사진은 경로를 잃으므로 롤백 전에 꼭 확인)
-- drop policy if exists "travel photos read" on storage.objects; drop policy if exists "travel photos upload" on storage.objects;
-- drop trigger if exists photo_legacy_write on travel_shared.trip_covers; drop trigger if exists photo_legacy_write on travel_shared.photos;
-- drop trigger if exists photo_row_deleted on travel_shared.trip_covers; drop trigger if exists photo_row_deleted on travel_shared.photos;
-- drop function if exists public.travel_photo(jsonb); drop function if exists public.travel_photo_storage_report();
-- (열·표·버킷은 남겨 두어도 앱은 기존 방식으로 동작한다. 지우려면 Storage 파일을 먼저 백업)
