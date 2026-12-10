-- v0.6.83 개인 세줄일기 사진: 서버 백업(base64) → Supabase Storage 사진 파일 (운영 미적용)
-- 대상: Supabase 프로젝트 uuyqhqeautyfveprfjxb (청라학원 프로젝트 아님). migration 이름 예: diary_photo_storage_v0683
-- 먼저 적용돼 있어야 하는 것: personal-backup.sql(v0.6.72), photo-storage.sql(v0.6.82, ChatGPT 동시 저장 보완 포함)
--
-- 왜 필요한가
--   세줄일기 사진은 기기(IndexedDB)와 서버 백업 문서 안의 긴 글자(base64)로만 있었다. 백업 한 건이 커서(최대 3MB)
--   느리고, 사진이 문서 안에 묻혀 관리·확인이 어렵다. 새 사진과 기존 사진을 비공개 personal-photos 버킷의 파일로 옮긴다.
--
-- 바뀌는 것 (기존 데이터는 지우지 않는다)
--   1) travel_shared.personal_backups.legacy_body 열 추가: 사진을 파일로 옮길 때 예전 base64 본문을 그대로 보관(정리는 별도 승인)
--   2) 경로 허용: personal-photos/{회원}/diary/{YYYY-MM-DD}/{uuid}.jpg (본인만 올리기·보기 — 기존 정책 그대로)
--   3) public.travel_personal_backup 교체(입출력은 예전 앱과 호환)
--      - status: 날짜별 photo('storage'|'base64'), photo_storage=true 추가
--      - put_diary: base64(예전 앱) 또는 photo_path+photo_sha256+photo_size를 받는다
--        · 경로는 본인·그 날짜 폴더만, 실제로 올린 본인 파일이고 크기가 같아야 기록
--        · 같은 일기(저장 시각 같음)의 사진을 옮길 때는 서버의 예전 base64 원본과 SHA-256이 같아야 기록(아니면 'photo mismatch')
--        · 더 최근 일기가 서버에 있으면 덮어쓰지 않음(기존 규칙)
--        · 바뀐 사진 파일은 retired_photo_objects에 기록만(삭제 없음)
--   4) travel_photo_storage_report: 일기 사진 파일을 '연결 안 됨'으로 세지 않음 + 일기 사진 수(storage/base64/원본 보관)
--   5) 동시 저장: 기존 회원별 잠금(pg_advisory_xact_lock) + 행 잠금(for update) 그대로
--
-- 적용 전 확인(읽기만): select count(*), count(*) filter (where body ? 'photo') from travel_shared.personal_backups where kind = 'diary';
-- 적용 후 확인: 파일 끝. 되돌리기: 파일 끝 주석.

begin;

alter table travel_shared.personal_backups add column if not exists legacy_body jsonb;
-- Keep a durable tombstone even after the app record is permanently removed.
alter table travel_shared.personal_backups add column if not exists diary_state text not null default 'active' check (diary_state in ('active','trash','purged'));
alter table travel_shared.personal_backups add column if not exists diary_generation integer not null default 0 check (diary_generation >= 0);

create or replace function travel_shared.photo_path_parts(bucket text, path text)
returns jsonb language sql immutable set search_path to '' as $function$
  select case
    when bucket = 'trip-photos' and path ~ '^trip/[0-9a-f-]{36}/cover/[0-9a-f-]{36}\.jpg$'
      then jsonb_build_object('trip', split_part(path, '/', 2), 'kind', 'cover')
    when bucket = 'trip-photos' and path ~ '^trip/[0-9a-f-]{36}/diary/[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f-]{36}\.jpg$'
      then jsonb_build_object('trip', split_part(path, '/', 2), 'kind', 'diary', 'day', split_part(path, '/', 4))
    when bucket = 'personal-photos' and path ~ '^[0-9a-f-]{36}/(profile|group-cover)/[0-9a-f-]{36}\.jpg$'
      then jsonb_build_object('member', split_part(path, '/', 1), 'kind', split_part(path, '/', 2))
    when bucket = 'personal-photos' and path ~ '^[0-9a-f-]{36}/diary/[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f-]{36}\.jpg$'
      then jsonb_build_object('member', split_part(path, '/', 1), 'kind', 'diary', 'day', split_part(path, '/', 3))
  end
$function$;

create or replace function public.travel_personal_backup(input jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  act text := coalesce(input->>'action', '');
  current_rev integer;
  current_doc jsonb;
  base integer;
  day text;
  entry jsonb;
  saved timestamptz;
  old_saved timestamptz;
  old_body jsonb;
  old_state text;
  old_generation integer;
  operation text;
  new_path text;
  recent integer;
  result jsonb;
begin
  if me is null or not exists (
    select 1 from auth.sessions s join auth.users u on u.id = s.user_id
    where s.user_id = me and not u.is_anonymous and s.id::text = auth.jwt()->>'session_id'
  ) then raise exception 'access denied' using errcode = '42501'; end if;

  -- Optional client account binding: reject a stale request sent with another account's JWT.
  if input ? 'expected_owner' and input->>'expected_owner' is distinct from me::text then
    raise exception 'access denied' using errcode = '42501';
  end if;

  if act = 'status' then
    select jsonb_build_object('rev', rev, 'updated_at', updated_at) into result
      from travel_shared.personal_backups where owner = me and kind = 'trips' and item = 'store';
    -- v0.6.83: photo = 'storage'(사진 파일 경로) | 'base64'(예전 방식). photo_storage=true면 경로 저장을 받는 서버.
    return jsonb_build_object(
      'trips', result,
      'photo_storage', true,
      'diary_lifecycle', true,
      'diary', coalesce((select jsonb_agg(jsonb_build_object('date', item, 'saved_at', saved_at,
                                  'photo', case when body ? 'photo_path' then 'storage' when body ? 'photo' then 'base64' else 'none' end,
                                  'state', diary_state, 'generation', diary_generation, 'rev', rev) order by item)
                           from travel_shared.personal_backups where owner = me and kind = 'diary'
                           and (input->>'diary_lifecycle' = 'true' or diary_state = 'active')), '[]'::jsonb));
  end if;

  if act = 'get_trips' then
    select rev, body into current_rev, current_doc
      from travel_shared.personal_backups where owner = me and kind = 'trips' and item = 'store';
    return jsonb_build_object('rev', coalesce(current_rev, 0), 'doc', current_doc);
  end if;

  if act = 'get_diary' then
    if jsonb_typeof(input->'dates') <> 'array' or jsonb_array_length(input->'dates') > 20 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    return coalesce((select jsonb_agg(jsonb_build_object('date', b.item, 'entry', b.body, 'state', b.diary_state, 'generation', b.diary_generation, 'rev', b.rev) order by b.item)
                       from travel_shared.personal_backups b
                      where b.owner = me and b.kind = 'diary'
                        and (input->>'diary_lifecycle' = 'true' or b.diary_state = 'active')
                        and b.item in (select jsonb_array_elements_text(input->'dates'))), '[]'::jsonb);
  end if;

  if act in ('put_trips', 'put_diary', 'diary_lifecycle') then
    -- Serialize per-account writes, including the first insert when no row exists yet.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('travel_personal_backup:' || me::text, 0));
    select count(*) into recent from travel_shared.personal_backups
     where owner = me and updated_at > now() - interval '1 hour';
    -- 행 수가 아니라 최근 변경 행 수로 대략 제한한다(같은 행 반복 저장은 1행으로 셈). 비정상 대량 저장만 막는다.
    if recent > 1200 then raise exception 'too many saves' using errcode = '54000'; end if;
  end if;

  if act = 'put_trips' then
    current_doc := input->'doc';
    if jsonb_typeof(current_doc) <> 'object' or jsonb_typeof(current_doc->'trips') <> 'array'
       or octet_length(current_doc::text) > 3145728 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    begin base := coalesce((input->>'base_rev')::integer, 0);
    exception when others then raise exception 'invalid input' using errcode = '22023'; end;
    select rev into current_rev from travel_shared.personal_backups
     where owner = me and kind = 'trips' and item = 'store' for update;
    if coalesce(current_rev, 0) <> base then
      return jsonb_build_object('conflict', true, 'rev', current_rev,
        'doc', (select body from travel_shared.personal_backups where owner = me and kind = 'trips' and item = 'store'));
    end if;
    insert into travel_shared.personal_backups (owner, kind, item, body, rev, updated_at)
    values (me, 'trips', 'store', current_doc, 1, now())
    on conflict (owner, kind, item) do update set body = excluded.body, rev = travel_shared.personal_backups.rev + 1, updated_at = now()
    returning rev into current_rev;
    return jsonb_build_object('rev', current_rev);
  end if;

  -- Explicit, online lifecycle operations use the same account lock as ordinary saves.
  if act = 'diary_lifecycle' then
    day := input->>'date';
    operation := input->>'operation';
    if coalesce(day,'') !~ '^\d{4}-\d{2}-\d{2}    day := input->>'date';
    entry := input->'entry';
    if day !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(entry) <> 'object' or entry->>'date' is distinct from day
       or jsonb_typeof(entry->'lines') <> 'array' or jsonb_array_length(entry->'lines') > 3
       or octet_length(entry::text) > 3145728 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    -- Lifecycle generations cannot be bypassed by an old/offline client, regardless of its clock.
    select b.saved_at,b.body,b.diary_state,b.diary_generation,b.rev into old_saved,old_body,old_state,old_generation,current_rev
      from travel_shared.personal_backups b where b.owner = me and b.kind = 'diary' and b.item = day for update;
    if found and (old_state = 'trash' or
        (old_generation > 0 and old_generation::text is distinct from input->>'generation') or
        (old_state = 'purged' and input->>'recreate' is distinct from 'true')) then
      return jsonb_build_object('date',day,'saved_at',old_saved,'kept',true,'lifecycle_conflict',true);
    end if;
    -- 사진은 기존 Base64, Storage 경로 또는 명시적으로 사진 없는 일기 중 하나.

    new_path := entry->>'photo_path';
    if new_path is not null then
      if entry ? 'photo' or entry ? 'photo_none' or coalesce(entry->>'photo_sha256', '') !~ '^[0-9a-f]{64}$'
         or coalesce(entry->>'photo_size', '') !~ '^[0-9]{1,8}$'
         or travel_shared.photo_path_parts('personal-photos', new_path)->>'kind' is distinct from 'diary'
         or split_part(new_path, '/', 1) <> me::text or split_part(new_path, '/', 3) <> day then
        raise exception 'invalid input' using errcode = '22023';
      end if;
      -- 이 회원이 실제로 올린 파일이고 크기가 같아야 기록한다(올리지 않은 경로·남의 파일 거부)
      if not exists (select 1 from storage.objects o where o.bucket_id = 'personal-photos' and o.name = new_path
                       and coalesce(o.owner_id, o.owner::text) = me::text
                       and (o.metadata->>'size')::bigint = (entry->>'photo_size')::bigint) then
        raise exception 'photo not uploaded' using errcode = '22023';
      end if;
    elsif entry->>'photo_none' = 'true' then
      if entry ? 'photo' or entry ? 'photo_sha256' or entry ? 'photo_size' then
        raise exception 'invalid input' using errcode = '22023';
      end if;
    elsif coalesce(entry->>'photo', '') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}
      raise exception 'invalid input' using errcode = '22023';
    end if;
    begin saved := coalesce((entry->>'savedAt')::timestamptz, now());
    exception when others then raise exception 'invalid input' using errcode = '22023'; end;
    if saved > now() + interval '1 day' then saved := now(); end if;
    select b.saved_at, b.body into old_saved, old_body from travel_shared.personal_backups b
     where b.owner = me and b.kind = 'diary' and b.item = day for update;
    if found and old_state <> 'purged' and old_saved is not null and old_saved > saved then
      return jsonb_build_object('date', day, 'saved_at', old_saved, 'kept', true);
    end if;
    if not found and (select count(*) from travel_shared.personal_backups where owner = me and kind = 'diary') >= 3000 then
      raise exception 'diary limit' using errcode = '54000';
    end if;
    -- 같은 일기(저장 시각이 같음)의 예전 사진을 파일로 옮기는 경우: 서버에 있던 원본과 바이트까지 같아야 한다
    if found and old_state = 'active' and new_path is not null and old_body ? 'photo' and old_saved = saved
       and encode(pg_catalog.sha256(decode(split_part(old_body->>'photo', ',', 2), 'base64')), 'hex') <> entry->>'photo_sha256' then
      raise exception 'photo mismatch' using errcode = '22023';
    end if;
    insert into travel_shared.personal_backups (owner, kind, item, body, saved_at, updated_at, legacy_body)
    values (me, 'diary', day, entry, saved, now(), null)
    on conflict (owner, kind, item) do update set body = excluded.body, saved_at = excluded.saved_at,
      rev = travel_shared.personal_backups.rev + 1, updated_at = now(),
      diary_state = 'active',
      diary_generation = travel_shared.personal_backups.diary_generation + case when travel_shared.personal_backups.diary_state = 'purged' then 1 else 0 end,
      -- 예전 방식(base64) 원본은 지우지 않고 처음 한 번 보관한다(정리는 운영자 별도 승인 후)
      legacy_body = coalesce(travel_shared.personal_backups.legacy_body,
                             case when new_path is not null and travel_shared.personal_backups.body ? 'photo'
                                  then travel_shared.personal_backups.body end)
      returning rev, diary_generation into current_rev, old_generation;
    -- 바뀐 사진 파일은 지우지 않고 정리 목록에만 기록
    if old_body->>'photo_path' is not null and old_body->>'photo_path' is distinct from new_path then
      perform travel_shared.photo_retire('personal-photos', old_body->>'photo_path', 'replaced');
    end if;
    return jsonb_build_object('date', day, 'saved_at', saved, 'rev',current_rev,'generation',old_generation,'photo', case when new_path is not null then 'storage' when entry ? 'photo' then 'base64' else 'none' end);
  end if;

  raise exception 'invalid action' using errcode = '22023';
end;
$$;

revoke all on function public.travel_personal_backup(jsonb) from public, anon;
grant execute on function public.travel_personal_backup(jsonb) to authenticated;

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

commit;

-- 적용 후 확인 (읽기 전용)
-- select count(*) from travel_shared.personal_backups where kind = 'diary';                                   -- 적용 전과 같음
-- select count(*) filter (where body ? 'photo') from travel_shared.personal_backups where kind = 'diary';    -- 적용 전과 같음(앱이 옮기기 전)
-- select travel_shared.photo_path_parts('personal-photos', '00000000-0000-4000-8000-000000000001/diary/2026-12-10/00000000-0000-4000-8000-000000000002.jpg');  -- kind diary
-- select has_function_privilege('anon', 'public.travel_personal_backup(jsonb)', 'execute');                 -- false
-- select policyname, cmd from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'travel photos%';  -- 바뀌지 않음(SELECT, INSERT)
--
-- 롤백 (실행 순서대로. 회원의 일기·사진 파일은 지우지 않는다)
--   1) db-drafts/personal-backup.sql의 travel_personal_backup 함수 부분만 다시 실행(예전 함수로 되돌림)
--      → 이미 파일로 옮긴 날짜는 예전 앱이 받지 못하므로, 되돌리기 전에 legacy_body로 본문을 되돌린다:
--      update travel_shared.personal_backups set body = legacy_body where kind = 'diary' and legacy_body is not null and body ? 'photo_path'
--        and legacy_body->>'savedAt' is not distinct from body->>'savedAt';  -- 옮긴 뒤 다시 고친 일기는 건드리지 않음
--   2) db-drafts/photo-storage.sql의 photo_path_parts·travel_photo_storage_report 부분만 다시 실행
--   legacy_body 열과 Storage 파일은 남겨도 무해(정리는 운영자 별도 승인).
 or coalesce(operation,'') not in ('trash','restore','purge','remove-photo')
       or coalesce(input->>'expected_rev','') !~ '^[0-9]{1,10}    day := input->>'date';
    entry := input->'entry';
    if day !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(entry) <> 'object' or entry->>'date' is distinct from day
       or jsonb_typeof(entry->'lines') <> 'array' or jsonb_array_length(entry->'lines') > 3
       or octet_length(entry::text) > 3145728 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    -- 사진은 둘 중 하나: 예전 방식(base64) 또는 v0.6.83 사진 파일 경로(+ SHA-256, 크기)
    new_path := entry->>'photo_path';
    if new_path is not null then
      if entry ? 'photo' or coalesce(entry->>'photo_sha256', '') !~ '^[0-9a-f]{64}$'
         or coalesce(entry->>'photo_size', '') !~ '^[0-9]{1,8}$'
         or travel_shared.photo_path_parts('personal-photos', new_path)->>'kind' is distinct from 'diary'
         or split_part(new_path, '/', 1) <> me::text or split_part(new_path, '/', 3) <> day then
        raise exception 'invalid input' using errcode = '22023';
      end if;
      -- 이 회원이 실제로 올린 파일이고 크기가 같아야 기록한다(올리지 않은 경로·남의 파일 거부)
      if not exists (select 1 from storage.objects o where o.bucket_id = 'personal-photos' and o.name = new_path
                       and coalesce(o.owner_id, o.owner::text) = me::text
                       and (o.metadata->>'size')::bigint = (entry->>'photo_size')::bigint) then
        raise exception 'photo not uploaded' using errcode = '22023';
      end if;
    elsif coalesce(entry->>'photo', '') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    begin saved := coalesce((entry->>'savedAt')::timestamptz, now());
    exception when others then raise exception 'invalid input' using errcode = '22023'; end;
    if saved > now() + interval '1 day' then saved := now(); end if;
    select b.saved_at, b.body into old_saved, old_body from travel_shared.personal_backups b
     where b.owner = me and b.kind = 'diary' and b.item = day for update;
    if found and old_saved is not null and old_saved > saved then
      return jsonb_build_object('date', day, 'saved_at', old_saved, 'kept', true);
    end if;
    if not found and (select count(*) from travel_shared.personal_backups where owner = me and kind = 'diary') >= 3000 then
      raise exception 'diary limit' using errcode = '54000';
    end if;
    -- 같은 일기(저장 시각이 같음)의 예전 사진을 파일로 옮기는 경우: 서버에 있던 원본과 바이트까지 같아야 한다
    if found and new_path is not null and old_body ? 'photo' and old_saved = saved
       and encode(pg_catalog.sha256(decode(split_part(old_body->>'photo', ',', 2), 'base64')), 'hex') <> entry->>'photo_sha256' then
      raise exception 'photo mismatch' using errcode = '22023';
    end if;
    insert into travel_shared.personal_backups (owner, kind, item, body, saved_at, updated_at, legacy_body)
    values (me, 'diary', day, entry, saved, now(), null)
    on conflict (owner, kind, item) do update set body = excluded.body, saved_at = excluded.saved_at,
      rev = travel_shared.personal_backups.rev + 1, updated_at = now(),
      -- 예전 방식(base64) 원본은 지우지 않고 처음 한 번 보관한다(정리는 운영자 별도 승인 후)
      legacy_body = coalesce(travel_shared.personal_backups.legacy_body,
                             case when new_path is not null and travel_shared.personal_backups.body ? 'photo'
                                  then travel_shared.personal_backups.body end);
    -- 바뀐 사진 파일은 지우지 않고 정리 목록에만 기록
    if old_body->>'photo_path' is not null and old_body->>'photo_path' is distinct from new_path then
      perform travel_shared.photo_retire('personal-photos', old_body->>'photo_path', 'replaced');
    end if;
    return jsonb_build_object('date', day, 'saved_at', saved, 'photo', case when new_path is not null then 'storage' else 'base64' end);
  end if;

  raise exception 'invalid action' using errcode = '22023';
end;
$$;

revoke all on function public.travel_personal_backup(jsonb) from public, anon;
grant execute on function public.travel_personal_backup(jsonb) to authenticated;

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
    'legacy_base64', jsonb_build_object(
      'trip_covers', (select count(*) from travel_shared.trip_covers where photo is not null),
      'photos', (select count(*) from travel_shared.photos where photo is not null)),
    -- v0.6.83 개인 세줄일기 사진(개수만. 운영자도 사진 내용·경로는 보지 않는다)
    'personal_diary', jsonb_build_object(
      'storage', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo_path'),
      'base64', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo'),
      'legacy_kept', (select count(*) from travel_shared.personal_backups where kind = 'diary' and legacy_body is not null)));
end;
$function$;
revoke all on function public.travel_photo_storage_report() from public, anon, authenticated;
grant execute on function public.travel_photo_storage_report() to authenticated;

commit;

-- 적용 후 확인 (읽기 전용)
-- select count(*) from travel_shared.personal_backups where kind = 'diary';                                   -- 적용 전과 같음
-- select count(*) filter (where body ? 'photo') from travel_shared.personal_backups where kind = 'diary';    -- 적용 전과 같음(앱이 옮기기 전)
-- select travel_shared.photo_path_parts('personal-photos', '00000000-0000-4000-8000-000000000001/diary/2026-12-10/00000000-0000-4000-8000-000000000002.jpg');  -- kind diary
-- select has_function_privilege('anon', 'public.travel_personal_backup(jsonb)', 'execute');                 -- false
-- select policyname, cmd from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'travel photos%';  -- 바뀌지 않음(SELECT, INSERT)
--
-- 롤백 (실행 순서대로. 회원의 일기·사진 파일은 지우지 않는다)
--   1) db-drafts/personal-backup.sql의 travel_personal_backup 함수 부분만 다시 실행(예전 함수로 되돌림)
--      → 이미 파일로 옮긴 날짜는 예전 앱이 받지 못하므로, 되돌리기 전에 legacy_body로 본문을 되돌린다:
--      update travel_shared.personal_backups set body = legacy_body where kind = 'diary' and legacy_body is not null and body ? 'photo_path'
--        and legacy_body->>'savedAt' is not distinct from body->>'savedAt';  -- 옮긴 뒤 다시 고친 일기는 건드리지 않음
--   2) db-drafts/photo-storage.sql의 photo_path_parts·travel_photo_storage_report 부분만 다시 실행
--   legacy_body 열과 Storage 파일은 남겨도 무해(정리는 운영자 별도 승인).
 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    select b.rev, b.body, b.diary_state, b.diary_generation, b.saved_at into current_rev, old_body, old_state, old_generation, old_saved
      from travel_shared.personal_backups b where b.owner = me and b.kind = 'diary' and b.item = day for update;
    if not found or current_rev::text is distinct from input->>'expected_rev' then
      return jsonb_build_object('conflict',true);
    end if;
    if (operation in ('trash','remove-photo') and old_state <> 'active')
       or (operation in ('restore','purge') and old_state <> 'trash') then
      return jsonb_build_object('conflict',true);
    end if;
    if operation in ('purge','remove-photo') and old_body->>'photo_path' is not null then
      perform travel_shared.photo_retire('personal-photos', old_body->>'photo_path', 'diary-' || operation);
    end if;
    update travel_shared.personal_backups set
      diary_state = case operation when 'trash' then 'trash' when 'restore' then 'active' when 'purge' then 'purged' else diary_state end,
      diary_generation = diary_generation + 1, rev = rev + 1, updated_at = now(),
      body = case operation when 'purge' then jsonb_build_object('date',day)
             when 'remove-photo' then (body - 'photo' - 'photo_path' - 'photo_sha256' - 'photo_size') || '{"photo_none":true}'::jsonb
             else body end,
      legacy_body = case when operation = 'purge' then null else legacy_body end
      where owner = me and kind = 'diary' and item = day
      returning rev, diary_state, diary_generation into current_rev, old_state, old_generation;
    return jsonb_build_object('ok',true,'date',day,'state',old_state,'generation',old_generation,'rev',current_rev,'saved_at',old_saved);
  end if;

  if act = 'put_diary' then
    day := input->>'date';
    entry := input->'entry';
    if day !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(entry) <> 'object' or entry->>'date' is distinct from day
       or jsonb_typeof(entry->'lines') <> 'array' or jsonb_array_length(entry->'lines') > 3
       or octet_length(entry::text) > 3145728 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    -- 사진은 둘 중 하나: 예전 방식(base64) 또는 v0.6.83 사진 파일 경로(+ SHA-256, 크기)
    new_path := entry->>'photo_path';
    if new_path is not null then
      if entry ? 'photo' or coalesce(entry->>'photo_sha256', '') !~ '^[0-9a-f]{64}$'
         or coalesce(entry->>'photo_size', '') !~ '^[0-9]{1,8}$'
         or travel_shared.photo_path_parts('personal-photos', new_path)->>'kind' is distinct from 'diary'
         or split_part(new_path, '/', 1) <> me::text or split_part(new_path, '/', 3) <> day then
        raise exception 'invalid input' using errcode = '22023';
      end if;
      -- 이 회원이 실제로 올린 파일이고 크기가 같아야 기록한다(올리지 않은 경로·남의 파일 거부)
      if not exists (select 1 from storage.objects o where o.bucket_id = 'personal-photos' and o.name = new_path
                       and coalesce(o.owner_id, o.owner::text) = me::text
                       and (o.metadata->>'size')::bigint = (entry->>'photo_size')::bigint) then
        raise exception 'photo not uploaded' using errcode = '22023';
      end if;
    elsif coalesce(entry->>'photo', '') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    begin saved := coalesce((entry->>'savedAt')::timestamptz, now());
    exception when others then raise exception 'invalid input' using errcode = '22023'; end;
    if saved > now() + interval '1 day' then saved := now(); end if;
    select b.saved_at, b.body into old_saved, old_body from travel_shared.personal_backups b
     where b.owner = me and b.kind = 'diary' and b.item = day for update;
    if found and old_saved is not null and old_saved > saved then
      return jsonb_build_object('date', day, 'saved_at', old_saved, 'kept', true);
    end if;
    if not found and (select count(*) from travel_shared.personal_backups where owner = me and kind = 'diary') >= 3000 then
      raise exception 'diary limit' using errcode = '54000';
    end if;
    -- 같은 일기(저장 시각이 같음)의 예전 사진을 파일로 옮기는 경우: 서버에 있던 원본과 바이트까지 같아야 한다
    if found and new_path is not null and old_body ? 'photo' and old_saved = saved
       and encode(pg_catalog.sha256(decode(split_part(old_body->>'photo', ',', 2), 'base64')), 'hex') <> entry->>'photo_sha256' then
      raise exception 'photo mismatch' using errcode = '22023';
    end if;
    insert into travel_shared.personal_backups (owner, kind, item, body, saved_at, updated_at, legacy_body)
    values (me, 'diary', day, entry, saved, now(), null)
    on conflict (owner, kind, item) do update set body = excluded.body, saved_at = excluded.saved_at,
      rev = travel_shared.personal_backups.rev + 1, updated_at = now(),
      -- 예전 방식(base64) 원본은 지우지 않고 처음 한 번 보관한다(정리는 운영자 별도 승인 후)
      legacy_body = coalesce(travel_shared.personal_backups.legacy_body,
                             case when new_path is not null and travel_shared.personal_backups.body ? 'photo'
                                  then travel_shared.personal_backups.body end);
    -- 바뀐 사진 파일은 지우지 않고 정리 목록에만 기록
    if old_body->>'photo_path' is not null and old_body->>'photo_path' is distinct from new_path then
      perform travel_shared.photo_retire('personal-photos', old_body->>'photo_path', 'replaced');
    end if;
    return jsonb_build_object('date', day, 'saved_at', saved, 'photo', case when new_path is not null then 'storage' else 'base64' end);
  end if;

  raise exception 'invalid action' using errcode = '22023';
end;
$$;

revoke all on function public.travel_personal_backup(jsonb) from public, anon;
grant execute on function public.travel_personal_backup(jsonb) to authenticated;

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
    'legacy_base64', jsonb_build_object(
      'trip_covers', (select count(*) from travel_shared.trip_covers where photo is not null),
      'photos', (select count(*) from travel_shared.photos where photo is not null)),
    -- v0.6.83 개인 세줄일기 사진(개수만. 운영자도 사진 내용·경로는 보지 않는다)
    'personal_diary', jsonb_build_object(
      'storage', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo_path'),
      'base64', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo'),
      'legacy_kept', (select count(*) from travel_shared.personal_backups where kind = 'diary' and legacy_body is not null)));
end;
$function$;
revoke all on function public.travel_photo_storage_report() from public, anon, authenticated;
grant execute on function public.travel_photo_storage_report() to authenticated;

commit;

-- 적용 후 확인 (읽기 전용)
-- select count(*) from travel_shared.personal_backups where kind = 'diary';                                   -- 적용 전과 같음
-- select count(*) filter (where body ? 'photo') from travel_shared.personal_backups where kind = 'diary';    -- 적용 전과 같음(앱이 옮기기 전)
-- select travel_shared.photo_path_parts('personal-photos', '00000000-0000-4000-8000-000000000001/diary/2026-12-10/00000000-0000-4000-8000-000000000002.jpg');  -- kind diary
-- select has_function_privilege('anon', 'public.travel_personal_backup(jsonb)', 'execute');                 -- false
-- select policyname, cmd from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'travel photos%';  -- 바뀌지 않음(SELECT, INSERT)
--
-- 롤백 (실행 순서대로. 회원의 일기·사진 파일은 지우지 않는다)
--   1) db-drafts/personal-backup.sql의 travel_personal_backup 함수 부분만 다시 실행(예전 함수로 되돌림)
--      → 이미 파일로 옮긴 날짜는 예전 앱이 받지 못하므로, 되돌리기 전에 legacy_body로 본문을 되돌린다:
--      update travel_shared.personal_backups set body = legacy_body where kind = 'diary' and legacy_body is not null and body ? 'photo_path'
--        and legacy_body->>'savedAt' is not distinct from body->>'savedAt';  -- 옮긴 뒤 다시 고친 일기는 건드리지 않음
--   2) db-drafts/photo-storage.sql의 photo_path_parts·travel_photo_storage_report 부분만 다시 실행
--   legacy_body 열과 Storage 파일은 남겨도 무해(정리는 운영자 별도 승인).
 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    begin saved := coalesce((entry->>'savedAt')::timestamptz, now());
    exception when others then raise exception 'invalid input' using errcode = '22023'; end;
    if saved > now() + interval '1 day' then saved := now(); end if;
    select b.saved_at, b.body into old_saved, old_body from travel_shared.personal_backups b
     where b.owner = me and b.kind = 'diary' and b.item = day for update;
    if found and old_saved is not null and old_saved > saved then
      return jsonb_build_object('date', day, 'saved_at', old_saved, 'kept', true);
    end if;
    if not found and (select count(*) from travel_shared.personal_backups where owner = me and kind = 'diary') >= 3000 then
      raise exception 'diary limit' using errcode = '54000';
    end if;
    -- 같은 일기(저장 시각이 같음)의 예전 사진을 파일로 옮기는 경우: 서버에 있던 원본과 바이트까지 같아야 한다
    if found and new_path is not null and old_body ? 'photo' and old_saved = saved
       and encode(pg_catalog.sha256(decode(split_part(old_body->>'photo', ',', 2), 'base64')), 'hex') <> entry->>'photo_sha256' then
      raise exception 'photo mismatch' using errcode = '22023';
    end if;
    insert into travel_shared.personal_backups (owner, kind, item, body, saved_at, updated_at, legacy_body)
    values (me, 'diary', day, entry, saved, now(), null)
    on conflict (owner, kind, item) do update set body = excluded.body, saved_at = excluded.saved_at,
      rev = travel_shared.personal_backups.rev + 1, updated_at = now(),
      -- 예전 방식(base64) 원본은 지우지 않고 처음 한 번 보관한다(정리는 운영자 별도 승인 후)
      legacy_body = coalesce(travel_shared.personal_backups.legacy_body,
                             case when new_path is not null and travel_shared.personal_backups.body ? 'photo'
                                  then travel_shared.personal_backups.body end);
    -- 바뀐 사진 파일은 지우지 않고 정리 목록에만 기록
    if old_body->>'photo_path' is not null and old_body->>'photo_path' is distinct from new_path then
      perform travel_shared.photo_retire('personal-photos', old_body->>'photo_path', 'replaced');
    end if;
    return jsonb_build_object('date', day, 'saved_at', saved, 'photo', case when new_path is not null then 'storage' else 'base64' end);
  end if;

  raise exception 'invalid action' using errcode = '22023';
end;
$$;

revoke all on function public.travel_personal_backup(jsonb) from public, anon;
grant execute on function public.travel_personal_backup(jsonb) to authenticated;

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
    'legacy_base64', jsonb_build_object(
      'trip_covers', (select count(*) from travel_shared.trip_covers where photo is not null),
      'photos', (select count(*) from travel_shared.photos where photo is not null)),
    -- v0.6.83 개인 세줄일기 사진(개수만. 운영자도 사진 내용·경로는 보지 않는다)
    'personal_diary', jsonb_build_object(
      'storage', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo_path'),
      'base64', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo'),
      'legacy_kept', (select count(*) from travel_shared.personal_backups where kind = 'diary' and legacy_body is not null)));
end;
$function$;
revoke all on function public.travel_photo_storage_report() from public, anon, authenticated;
grant execute on function public.travel_photo_storage_report() to authenticated;

commit;

-- 적용 후 확인 (읽기 전용)
-- select count(*) from travel_shared.personal_backups where kind = 'diary';                                   -- 적용 전과 같음
-- select count(*) filter (where body ? 'photo') from travel_shared.personal_backups where kind = 'diary';    -- 적용 전과 같음(앱이 옮기기 전)
-- select travel_shared.photo_path_parts('personal-photos', '00000000-0000-4000-8000-000000000001/diary/2026-12-10/00000000-0000-4000-8000-000000000002.jpg');  -- kind diary
-- select has_function_privilege('anon', 'public.travel_personal_backup(jsonb)', 'execute');                 -- false
-- select policyname, cmd from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'travel photos%';  -- 바뀌지 않음(SELECT, INSERT)
--
-- 롤백 (실행 순서대로. 회원의 일기·사진 파일은 지우지 않는다)
--   1) db-drafts/personal-backup.sql의 travel_personal_backup 함수 부분만 다시 실행(예전 함수로 되돌림)
--      → 이미 파일로 옮긴 날짜는 예전 앱이 받지 못하므로, 되돌리기 전에 legacy_body로 본문을 되돌린다:
--      update travel_shared.personal_backups set body = legacy_body where kind = 'diary' and legacy_body is not null and body ? 'photo_path'
--        and legacy_body->>'savedAt' is not distinct from body->>'savedAt';  -- 옮긴 뒤 다시 고친 일기는 건드리지 않음
--   2) db-drafts/photo-storage.sql의 photo_path_parts·travel_photo_storage_report 부분만 다시 실행
--   legacy_body 열과 Storage 파일은 남겨도 무해(정리는 운영자 별도 승인).
 or coalesce(operation,'') not in ('trash','restore','purge','remove-photo')
       or coalesce(input->>'expected_rev','') !~ '^[0-9]{1,10}    day := input->>'date';
    entry := input->'entry';
    if day !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(entry) <> 'object' or entry->>'date' is distinct from day
       or jsonb_typeof(entry->'lines') <> 'array' or jsonb_array_length(entry->'lines') > 3
       or octet_length(entry::text) > 3145728 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    -- 사진은 둘 중 하나: 예전 방식(base64) 또는 v0.6.83 사진 파일 경로(+ SHA-256, 크기)
    new_path := entry->>'photo_path';
    if new_path is not null then
      if entry ? 'photo' or coalesce(entry->>'photo_sha256', '') !~ '^[0-9a-f]{64}$'
         or coalesce(entry->>'photo_size', '') !~ '^[0-9]{1,8}$'
         or travel_shared.photo_path_parts('personal-photos', new_path)->>'kind' is distinct from 'diary'
         or split_part(new_path, '/', 1) <> me::text or split_part(new_path, '/', 3) <> day then
        raise exception 'invalid input' using errcode = '22023';
      end if;
      -- 이 회원이 실제로 올린 파일이고 크기가 같아야 기록한다(올리지 않은 경로·남의 파일 거부)
      if not exists (select 1 from storage.objects o where o.bucket_id = 'personal-photos' and o.name = new_path
                       and coalesce(o.owner_id, o.owner::text) = me::text
                       and (o.metadata->>'size')::bigint = (entry->>'photo_size')::bigint) then
        raise exception 'photo not uploaded' using errcode = '22023';
      end if;
    elsif coalesce(entry->>'photo', '') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    begin saved := coalesce((entry->>'savedAt')::timestamptz, now());
    exception when others then raise exception 'invalid input' using errcode = '22023'; end;
    if saved > now() + interval '1 day' then saved := now(); end if;
    select b.saved_at, b.body into old_saved, old_body from travel_shared.personal_backups b
     where b.owner = me and b.kind = 'diary' and b.item = day for update;
    if found and old_saved is not null and old_saved > saved then
      return jsonb_build_object('date', day, 'saved_at', old_saved, 'kept', true);
    end if;
    if not found and (select count(*) from travel_shared.personal_backups where owner = me and kind = 'diary') >= 3000 then
      raise exception 'diary limit' using errcode = '54000';
    end if;
    -- 같은 일기(저장 시각이 같음)의 예전 사진을 파일로 옮기는 경우: 서버에 있던 원본과 바이트까지 같아야 한다
    if found and new_path is not null and old_body ? 'photo' and old_saved = saved
       and encode(pg_catalog.sha256(decode(split_part(old_body->>'photo', ',', 2), 'base64')), 'hex') <> entry->>'photo_sha256' then
      raise exception 'photo mismatch' using errcode = '22023';
    end if;
    insert into travel_shared.personal_backups (owner, kind, item, body, saved_at, updated_at, legacy_body)
    values (me, 'diary', day, entry, saved, now(), null)
    on conflict (owner, kind, item) do update set body = excluded.body, saved_at = excluded.saved_at,
      rev = travel_shared.personal_backups.rev + 1, updated_at = now(),
      -- 예전 방식(base64) 원본은 지우지 않고 처음 한 번 보관한다(정리는 운영자 별도 승인 후)
      legacy_body = coalesce(travel_shared.personal_backups.legacy_body,
                             case when new_path is not null and travel_shared.personal_backups.body ? 'photo'
                                  then travel_shared.personal_backups.body end);
    -- 바뀐 사진 파일은 지우지 않고 정리 목록에만 기록
    if old_body->>'photo_path' is not null and old_body->>'photo_path' is distinct from new_path then
      perform travel_shared.photo_retire('personal-photos', old_body->>'photo_path', 'replaced');
    end if;
    return jsonb_build_object('date', day, 'saved_at', saved, 'photo', case when new_path is not null then 'storage' else 'base64' end);
  end if;

  raise exception 'invalid action' using errcode = '22023';
end;
$$;

revoke all on function public.travel_personal_backup(jsonb) from public, anon;
grant execute on function public.travel_personal_backup(jsonb) to authenticated;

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
    'legacy_base64', jsonb_build_object(
      'trip_covers', (select count(*) from travel_shared.trip_covers where photo is not null),
      'photos', (select count(*) from travel_shared.photos where photo is not null)),
    -- v0.6.83 개인 세줄일기 사진(개수만. 운영자도 사진 내용·경로는 보지 않는다)
    'personal_diary', jsonb_build_object(
      'storage', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo_path'),
      'base64', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo'),
      'legacy_kept', (select count(*) from travel_shared.personal_backups where kind = 'diary' and legacy_body is not null)));
end;
$function$;
revoke all on function public.travel_photo_storage_report() from public, anon, authenticated;
grant execute on function public.travel_photo_storage_report() to authenticated;

commit;

-- 적용 후 확인 (읽기 전용)
-- select count(*) from travel_shared.personal_backups where kind = 'diary';                                   -- 적용 전과 같음
-- select count(*) filter (where body ? 'photo') from travel_shared.personal_backups where kind = 'diary';    -- 적용 전과 같음(앱이 옮기기 전)
-- select travel_shared.photo_path_parts('personal-photos', '00000000-0000-4000-8000-000000000001/diary/2026-12-10/00000000-0000-4000-8000-000000000002.jpg');  -- kind diary
-- select has_function_privilege('anon', 'public.travel_personal_backup(jsonb)', 'execute');                 -- false
-- select policyname, cmd from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'travel photos%';  -- 바뀌지 않음(SELECT, INSERT)
--
-- 롤백 (실행 순서대로. 회원의 일기·사진 파일은 지우지 않는다)
--   1) db-drafts/personal-backup.sql의 travel_personal_backup 함수 부분만 다시 실행(예전 함수로 되돌림)
--      → 이미 파일로 옮긴 날짜는 예전 앱이 받지 못하므로, 되돌리기 전에 legacy_body로 본문을 되돌린다:
--      update travel_shared.personal_backups set body = legacy_body where kind = 'diary' and legacy_body is not null and body ? 'photo_path'
--        and legacy_body->>'savedAt' is not distinct from body->>'savedAt';  -- 옮긴 뒤 다시 고친 일기는 건드리지 않음
--   2) db-drafts/photo-storage.sql의 photo_path_parts·travel_photo_storage_report 부분만 다시 실행
--   legacy_body 열과 Storage 파일은 남겨도 무해(정리는 운영자 별도 승인).
 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    select b.rev, b.body, b.diary_state, b.diary_generation, b.saved_at into current_rev, old_body, old_state, old_generation, old_saved
      from travel_shared.personal_backups b where b.owner = me and b.kind = 'diary' and b.item = day for update;
    if not found or current_rev::text is distinct from input->>'expected_rev' then
      return jsonb_build_object('conflict',true);
    end if;
    if (operation in ('trash','remove-photo') and old_state <> 'active')
       or (operation in ('restore','purge') and old_state <> 'trash') then
      return jsonb_build_object('conflict',true);
    end if;
    if operation in ('purge','remove-photo') and old_body->>'photo_path' is not null then
      perform travel_shared.photo_retire('personal-photos', old_body->>'photo_path', 'diary-' || operation);
    end if;
    update travel_shared.personal_backups set
      diary_state = case operation when 'trash' then 'trash' when 'restore' then 'active' when 'purge' then 'purged' else diary_state end,
      diary_generation = diary_generation + 1, rev = rev + 1, updated_at = now(),
      body = case operation when 'purge' then jsonb_build_object('date',day)
             when 'remove-photo' then (body - 'photo' - 'photo_path' - 'photo_sha256' - 'photo_size') || '{"photo_none":true}'::jsonb
             else body end,
      legacy_body = case when operation = 'purge' then null else legacy_body end
      where owner = me and kind = 'diary' and item = day
      returning rev, diary_state, diary_generation into current_rev, old_state, old_generation;
    return jsonb_build_object('ok',true,'date',day,'state',old_state,'generation',old_generation,'rev',current_rev,'saved_at',old_saved);
  end if;

  if act = 'put_diary' then
    day := input->>'date';
    entry := input->'entry';
    if day !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(entry) <> 'object' or entry->>'date' is distinct from day
       or jsonb_typeof(entry->'lines') <> 'array' or jsonb_array_length(entry->'lines') > 3
       or octet_length(entry::text) > 3145728 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    -- 사진은 둘 중 하나: 예전 방식(base64) 또는 v0.6.83 사진 파일 경로(+ SHA-256, 크기)
    new_path := entry->>'photo_path';
    if new_path is not null then
      if entry ? 'photo' or coalesce(entry->>'photo_sha256', '') !~ '^[0-9a-f]{64}$'
         or coalesce(entry->>'photo_size', '') !~ '^[0-9]{1,8}$'
         or travel_shared.photo_path_parts('personal-photos', new_path)->>'kind' is distinct from 'diary'
         or split_part(new_path, '/', 1) <> me::text or split_part(new_path, '/', 3) <> day then
        raise exception 'invalid input' using errcode = '22023';
      end if;
      -- 이 회원이 실제로 올린 파일이고 크기가 같아야 기록한다(올리지 않은 경로·남의 파일 거부)
      if not exists (select 1 from storage.objects o where o.bucket_id = 'personal-photos' and o.name = new_path
                       and coalesce(o.owner_id, o.owner::text) = me::text
                       and (o.metadata->>'size')::bigint = (entry->>'photo_size')::bigint) then
        raise exception 'photo not uploaded' using errcode = '22023';
      end if;
    elsif coalesce(entry->>'photo', '') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    begin saved := coalesce((entry->>'savedAt')::timestamptz, now());
    exception when others then raise exception 'invalid input' using errcode = '22023'; end;
    if saved > now() + interval '1 day' then saved := now(); end if;
    select b.saved_at, b.body into old_saved, old_body from travel_shared.personal_backups b
     where b.owner = me and b.kind = 'diary' and b.item = day for update;
    if found and old_saved is not null and old_saved > saved then
      return jsonb_build_object('date', day, 'saved_at', old_saved, 'kept', true);
    end if;
    if not found and (select count(*) from travel_shared.personal_backups where owner = me and kind = 'diary') >= 3000 then
      raise exception 'diary limit' using errcode = '54000';
    end if;
    -- 같은 일기(저장 시각이 같음)의 예전 사진을 파일로 옮기는 경우: 서버에 있던 원본과 바이트까지 같아야 한다
    if found and new_path is not null and old_body ? 'photo' and old_saved = saved
       and encode(pg_catalog.sha256(decode(split_part(old_body->>'photo', ',', 2), 'base64')), 'hex') <> entry->>'photo_sha256' then
      raise exception 'photo mismatch' using errcode = '22023';
    end if;
    insert into travel_shared.personal_backups (owner, kind, item, body, saved_at, updated_at, legacy_body)
    values (me, 'diary', day, entry, saved, now(), null)
    on conflict (owner, kind, item) do update set body = excluded.body, saved_at = excluded.saved_at,
      rev = travel_shared.personal_backups.rev + 1, updated_at = now(),
      -- 예전 방식(base64) 원본은 지우지 않고 처음 한 번 보관한다(정리는 운영자 별도 승인 후)
      legacy_body = coalesce(travel_shared.personal_backups.legacy_body,
                             case when new_path is not null and travel_shared.personal_backups.body ? 'photo'
                                  then travel_shared.personal_backups.body end);
    -- 바뀐 사진 파일은 지우지 않고 정리 목록에만 기록
    if old_body->>'photo_path' is not null and old_body->>'photo_path' is distinct from new_path then
      perform travel_shared.photo_retire('personal-photos', old_body->>'photo_path', 'replaced');
    end if;
    return jsonb_build_object('date', day, 'saved_at', saved, 'photo', case when new_path is not null then 'storage' else 'base64' end);
  end if;

  raise exception 'invalid action' using errcode = '22023';
end;
$$;

revoke all on function public.travel_personal_backup(jsonb) from public, anon;
grant execute on function public.travel_personal_backup(jsonb) to authenticated;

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
    'legacy_base64', jsonb_build_object(
      'trip_covers', (select count(*) from travel_shared.trip_covers where photo is not null),
      'photos', (select count(*) from travel_shared.photos where photo is not null)),
    -- v0.6.83 개인 세줄일기 사진(개수만. 운영자도 사진 내용·경로는 보지 않는다)
    'personal_diary', jsonb_build_object(
      'storage', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo_path'),
      'base64', (select count(*) from travel_shared.personal_backups where kind = 'diary' and body ? 'photo'),
      'legacy_kept', (select count(*) from travel_shared.personal_backups where kind = 'diary' and legacy_body is not null)));
end;
$function$;
revoke all on function public.travel_photo_storage_report() from public, anon, authenticated;
grant execute on function public.travel_photo_storage_report() to authenticated;

commit;

-- 적용 후 확인 (읽기 전용)
-- select count(*) from travel_shared.personal_backups where kind = 'diary';                                   -- 적용 전과 같음
-- select count(*) filter (where body ? 'photo') from travel_shared.personal_backups where kind = 'diary';    -- 적용 전과 같음(앱이 옮기기 전)
-- select travel_shared.photo_path_parts('personal-photos', '00000000-0000-4000-8000-000000000001/diary/2026-12-10/00000000-0000-4000-8000-000000000002.jpg');  -- kind diary
-- select has_function_privilege('anon', 'public.travel_personal_backup(jsonb)', 'execute');                 -- false
-- select policyname, cmd from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'travel photos%';  -- 바뀌지 않음(SELECT, INSERT)
--
-- 롤백 (실행 순서대로. 회원의 일기·사진 파일은 지우지 않는다)
--   1) db-drafts/personal-backup.sql의 travel_personal_backup 함수 부분만 다시 실행(예전 함수로 되돌림)
--      → 이미 파일로 옮긴 날짜는 예전 앱이 받지 못하므로, 되돌리기 전에 legacy_body로 본문을 되돌린다:
--      update travel_shared.personal_backups set body = legacy_body where kind = 'diary' and legacy_body is not null and body ? 'photo_path'
--        and legacy_body->>'savedAt' is not distinct from body->>'savedAt';  -- 옮긴 뒤 다시 고친 일기는 건드리지 않음
--   2) db-drafts/photo-storage.sql의 photo_path_parts·travel_photo_storage_report 부분만 다시 실행
--   legacy_body 열과 Storage 파일은 남겨도 무해(정리는 운영자 별도 승인).
