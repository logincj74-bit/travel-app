-- v0.6.84. Apply after diary-photo-storage.sql. Every original stays in place.
begin;

create table if not exists travel_shared.photo_migration_failures (
  kind text not null,
  trip uuid not null references travel_shared.trips(id) on delete cascade,
  day text not null,
  source_sha text not null,
  primary key (kind, trip, day)
);
alter table travel_shared.photo_migration_failures enable row level security;
revoke all on travel_shared.photo_migration_failures from public, anon, authenticated;

create or replace view travel_shared.photo_migration_sources as
select source.*,
       encode(sha256(convert_to(photo, 'UTF8')), 'hex') as source_sha,
       case when encoded_jpeg and bytes > 1048576 then true
            when encoded_jpeg and bytes >= 5
              then substring(decode(substring(photo from 24), 'base64') from bytes - 1 for 2) = decode('ffd9', 'hex')
            else false end as jpeg
from (
  select raw.*,
         (length(photo) - 23) / 4 * 3 - case when right(photo, 2) = '==' then 2 when right(photo, 1) = '=' then 1 else 0 end as bytes,
         photo ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]*={0,2}$'
           and (length(photo) - 23) % 4 = 0 as encoded_jpeg
  from (
    select 'cover'::text as kind, trip, ''::text as day, photo, photo_path, updated_at as changed_at
    from travel_shared.trip_covers where photo is not null or photo_path is not null
    union all
    select 'diary', trip, to_char(day, 'YYYY-MM-DD'), photo, photo_path, photo_updated_at
    from travel_shared.photos where photo is not null or photo_path is not null
  ) raw
) source;
revoke all on travel_shared.photo_migration_sources from public, anon, authenticated;

create table if not exists travel_shared.member_photo_deletions (
  member uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('profile', 'group-cover')),
  primary key (member, kind)
);
alter table travel_shared.member_photo_deletions enable row level security;
revoke all on travel_shared.member_photo_deletions from public, anon, authenticated;

create or replace function travel_shared.member_photo_was_deleted(member_id uuid, kind_value text)
returns boolean language sql stable security definer set search_path to '' as $function$
  select exists (select 1 from travel_shared.member_photo_deletions d where d.member = member_id and d.kind = kind_value)
    or exists (select 1 from travel_shared.retired_photo_objects o where o.bucket = 'personal-photos'
      and o.reason = 'deleted' and split_part(o.path, '/', 1) = member_id::text and split_part(o.path, '/', 2) = kind_value)
$function$;
revoke all on function travel_shared.member_photo_was_deleted(uuid, text) from public, anon, authenticated;

create or replace function travel_shared.photo_migration_summary()
returns jsonb language sql stable security definer set search_path to '' as $function$
  select jsonb_build_object(
    'shared_total', count(*),
    'storage_only', count(*) filter (where s.photo is null and o.id is not null),
    'missing_references', count(*) filter (where s.photo_path is not null and o.id is null),
    'pending', count(*) filter (where s.photo_path is null and s.jpeg and s.bytes between 5 and 1048576 and f.trip is null),
    'completed', count(*) filter (where s.photo is not null and o.id is not null),
    'retryable', count(*) filter (where s.photo_path is null and f.trip is not null),
    'failed', count(*) filter (where (s.photo_path is not null and o.id is null) or f.trip is not null),
    'over_1_mib', count(*) filter (where s.photo_path is null and s.jpeg and s.bytes > 1048576),
    'invalid', count(*) filter (where s.photo_path is null and (not s.jpeg or s.bytes < 5)),
    'pending_bytes', coalesce(sum(s.bytes) filter (where s.photo_path is null and s.jpeg and s.bytes between 5 and 1048576 and f.trip is null), 0),
    'cover_pending', count(*) filter (where s.kind = 'cover' and s.photo_path is null and s.jpeg and s.bytes between 5 and 1048576 and f.trip is null),
    'diary_pending', count(*) filter (where s.kind = 'diary' and s.photo_path is null and s.jpeg and s.bytes between 5 and 1048576 and f.trip is null),
    'backup_profiles', (select count(*) from travel_shared.personal_backups b
      where b.kind = 'trips' and b.item = 'store' and b.body #>> '{profile,photo}' like 'data:image/jpeg;base64,%'
        and not exists (select 1 from travel_shared.member_photos p where p.member = b.owner and p.kind = 'profile')
        and not travel_shared.member_photo_was_deleted(b.owner, 'profile')))
  from travel_shared.photo_migration_sources s
  left join travel_shared.photo_migration_failures f using (kind, trip, day, source_sha)
  left join storage.objects o on o.bucket_id = 'trip-photos' and o.name = s.photo_path
$function$;
revoke all on function travel_shared.photo_migration_summary() from public, anon, authenticated;

create or replace function public.travel_photo_migration(input jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  act text := input->>'action';
  trip_id uuid;
  day_value date;
  kind_value text;
  path text;
  retry_failed boolean := coalesce(input->>'retry_failed' = 'true', false);
  current_photo text;
  current_path text;
  current_changed timestamptz;
begin
  if act = 'summary' then
    return travel_shared.photo_migration_summary();
  elsif act = 'batch' then
    return coalesce((select jsonb_agg(to_jsonb(b)) from (
      select s.kind, s.trip, s.day, s.photo, s.source_sha, s.changed_at
      from travel_shared.photo_migration_sources s
      where s.photo_path is null and s.jpeg and s.bytes between 5 and 1048576
        and retry_failed = exists (select 1 from travel_shared.photo_migration_failures f
          where (f.kind, f.trip, f.day, f.source_sha) = (s.kind, s.trip, s.day, s.source_sha))
      order by s.kind, s.trip, s.day
      limit 5
    ) b), '[]'::jsonb);
  elsif act in ('attach', 'failure') then
    trip_id := (input->>'trip')::uuid;
    kind_value := input->>'kind';
    day_value := nullif(input->>'day', '')::date;
    if kind_value not in ('cover', 'diary') or kind_value is null or (kind_value = 'cover') <> (day_value is null) then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    perform 1 from travel_shared.groups g join travel_shared.trips t on t.room = g.id where t.id = trip_id for share of g;
    perform 1 from travel_shared.trips t where t.id = trip_id for no key update of t;
    if kind_value = 'cover' then
      select c.photo, c.photo_path, c.updated_at into current_photo, current_path, current_changed
      from travel_shared.trip_covers c where c.trip = trip_id for update;
    else
      select p.photo, p.photo_path, p.photo_updated_at into current_photo, current_path, current_changed
      from travel_shared.photos p where p.trip = trip_id and p.day = day_value for update;
    end if;
    if current_path is not null or current_photo is null
      or encode(sha256(convert_to(current_photo, 'UTF8')), 'hex') is distinct from input->>'source_sha'
      or current_changed is distinct from (input->>'changed_at')::timestamptz then
      return jsonb_build_object('saved', false);
    end if;
    if act = 'failure' then
      insert into travel_shared.photo_migration_failures(kind, trip, day, source_sha)
        values (kind_value, trip_id, coalesce(input->>'day', ''), input->>'source_sha')
        on conflict (kind, trip, day) do update set source_sha = excluded.source_sha;
      return jsonb_build_object('saved', true);
    end if;
    path := input->>'path';
    if travel_shared.photo_path_parts('trip-photos', path)->>'kind' is distinct from kind_value
      or split_part(path, '/', 2) is distinct from trip_id::text
      or (kind_value = 'diary' and split_part(path, '/', 4) <> to_char(day_value, 'YYYY-MM-DD'))
      or not exists (select 1 from storage.objects o where o.bucket_id = 'trip-photos' and o.name = path
        and o.metadata->>'size' = input->>'size') then
      raise exception 'photo not uploaded' using errcode = '22023';
    end if;
    if kind_value = 'cover' then
      update travel_shared.trip_covers set photo_path = path where trip = trip_id;
    else
      update travel_shared.photos set photo_path = path where trip = trip_id and day = day_value;
    end if;
    delete from travel_shared.photo_migration_failures f where f.trip = trip_id and f.kind = kind_value and f.day = coalesce(input->>'day', '');
    return jsonb_build_object('saved', true);
  end if;
  raise exception 'unknown action' using errcode = '22023';
end;
$function$;
revoke all on function public.travel_photo_migration(jsonb) from public, anon, authenticated;
grant execute on function public.travel_photo_migration(jsonb) to service_role;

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
        and not exists (select 1 from travel_shared.member_photos m where m.path = o.name)
        and not exists (select 1 from travel_shared.personal_backups b where b.kind = 'diary' and b.body->>'photo_path' = o.name)),
    'retired', (select count(*) from travel_shared.retired_photo_objects),
    'migration', travel_shared.photo_migration_summary(),
    'legacy_base64', jsonb_build_object(
      'trip_covers', (select count(*) from travel_shared.trip_covers where photo is not null),
      'photos', (select count(*) from travel_shared.photos where photo is not null)),
    -- v0.6.83 개인 세줄일기 사진(개수만. 운영자도 사진 내용·경로는 보지 않는다)
    'personal_diary', jsonb_build_object(
      'storage', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo_path'),
      'base64', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo'),
      'legacy_kept', (select count(*) from travel_shared.personal_backups where kind = 'diary' and legacy_body is not null),
      'trash', (select count(*) from travel_shared.personal_backups where kind = 'diary' and diary_state = 'trash'),
      'purged', (select count(*) from travel_shared.personal_backups where kind = 'diary' and diary_state = 'purged')));
end;
$function$;
revoke all on function public.travel_photo_storage_report() from public, anon, authenticated;
grant execute on function public.travel_photo_storage_report() to authenticated;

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
  if act in ('me-get', 'me-set', 'me-delete', 'me-migrate') then
    if act = 'me-get' then
      return jsonb_build_object(
        'migration', true,
        'profile_deleted', travel_shared.member_photo_was_deleted(me, 'profile'),
        'group_cover_deleted', travel_shared.member_photo_was_deleted(me, 'group-cover'),
        'profile', (select jsonb_build_object('path', p.path, 'updated_at', p.updated_at) from travel_shared.member_photos p where p.member = me and p.kind = 'profile'),
        'group_cover', (select jsonb_build_object('path', p.path, 'updated_at', p.updated_at) from travel_shared.member_photos p where p.member = me and p.kind = 'group-cover'));
    end if;
    v_kind := input->>'kind';
    if v_kind is null or v_kind not in ('profile', 'group-cover') then raise exception 'invalid input' using errcode = '22023'; end if;
    -- All personal mutations, including deletion with no current row, share this lock.
    perform pg_advisory_xact_lock(hashtextextended('travel-member-photo:' || me::text || ':' || v_kind, 0));
    select p.path into old_path from travel_shared.member_photos p where p.member = me and p.kind = v_kind for update;
    if act = 'me-migrate' then
      if old_path is not null or travel_shared.member_photo_was_deleted(me, v_kind) then
        return jsonb_build_object('saved', false);
      end if;
      if v_kind = 'profile' then
        -- Match the latest backup snapshot, including an explicit empty photo.
        perform pg_advisory_xact_lock(hashtextextended('travel_personal_backup:' || me::text, 0));
        if exists (select 1 from travel_shared.personal_backups b where b.owner = me and b.kind = 'trips' and b.item = 'store'
          and b.body #> '{profile,photo}' is not null
          and encode(sha256(convert_to(b.body #>> '{profile,photo}', 'UTF8')), 'hex') is distinct from input->>'source_sha') then
          return jsonb_build_object('saved', false);
        end if;
      end if;
      if not exists (select 1 from storage.objects o where o.bucket_id = 'personal-photos'
        and o.name = input->>'path' and o.metadata->>'size' = input->>'size') then
        raise exception 'photo not uploaded' using errcode = '22023';
      end if;
      act := 'me-set';
    end if;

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
      insert into travel_shared.member_photo_deletions(member, kind) values (me, v_kind) on conflict do nothing;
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


commit;

-- 롤백
-- Reapply the v0.6.82 travel_photo and v0.6.83 travel_photo_storage_report definitions.
-- Keep original base64 and Storage objects. Existing migrated paths remain usable by prior clients.
