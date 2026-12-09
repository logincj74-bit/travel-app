-- v0.6.72 개인 여행·세줄일기 서버 백업 (운영 Supabase 적용 완료: personal_backup_v0672 (2026-12-09 KST))
-- 적용 대상: 프로젝트 ID uuyqhqeautyfveprfjxb (eodikkaji-travel). 청라학원 등 다른 프로젝트와 혼동하지 말 것.
-- migration 이름 예: personal_backup_v0672
--
-- 왜 필요한가
--   v0.6.71까지 개인 여행(일정·준비물·경비·프로필)은 localStorage, 세줄일기(사진 포함)는 IndexedDB에만 있다.
--   휴대폰을 잃거나 브라우저 데이터를 지우면 복구할 수 없다. 로그인한 회원의 기록을 서버에 자동 백업한다.
--
-- 바뀌는 것 (기존 표·함수·데이터·권한은 바꾸지 않는다)
--   1) 표 travel_shared.personal_backups (owner, kind, item, body, rev, saved_at, updated_at)
--      kind 'trips' : item 'store' 한 행. 앱의 개인 여행 저장 내용 전체(JSON). rev로 기기 간 충돌을 막는다.
--      kind 'diary' : item 'YYYY-MM-DD' 날짜별 한 행. 세 줄 글·장소·사진(data:image/jpeg;base64)
--      RLS를 켜고 직접 권한은 주지 않는다(함수로만 접근). 계정이 지워지면(회원탈퇴) 함께 지워진다(on delete cascade).
--   2) 함수 public.travel_personal_backup(input jsonb), 로그인 회원(authenticated)만, 자기 기록만
--      { action:'status' }                          → { trips:{rev,updated_at}|null, diary:[{date,saved_at}] }
--      { action:'get_trips' }                       → { rev, doc } | { rev:0, doc:null }
--      { action:'put_trips', base_rev, doc }        → { rev } | { conflict:true, rev, doc }  (base_rev가 서버 rev와 다르면 저장하지 않음)
--      { action:'get_diary', dates:[...] }          → [{ date, entry }]  (한 번에 20개)
--      { action:'put_diary', date, entry }          → { date, saved_at }  (entry.savedAt이 서버보다 오래되면 덮어쓰지 않음)
--   크기 제한: 여행 저장 내용 3MB, 일기 한 건 3MB, 일기 3000건. 최근 1시간 변경 1200건.
--
-- 적용 후 확인 (파일 끝 쿼리). 되돌리기: 파일 끝 주석의 revoke(기능만 끄기) 또는 drop 2줄(백업 삭제, 기기 기록은 그대로).

begin;

create table if not exists travel_shared.personal_backups (
  owner uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('trips', 'diary')),
  item text not null check (char_length(item) between 1 and 20),
  body jsonb not null,
  rev integer not null default 1,
  saved_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (owner, kind, item)
);
create index if not exists personal_backups_owner_time on travel_shared.personal_backups(owner, updated_at desc);
alter table travel_shared.personal_backups enable row level security;
revoke all on table travel_shared.personal_backups from public, anon, authenticated;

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
    return jsonb_build_object(
      'trips', result,
      'diary', coalesce((select jsonb_agg(jsonb_build_object('date', item, 'saved_at', saved_at) order by item)
                           from travel_shared.personal_backups where owner = me and kind = 'diary'), '[]'::jsonb));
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
    return coalesce((select jsonb_agg(jsonb_build_object('date', b.item, 'entry', b.body) order by b.item)
                       from travel_shared.personal_backups b
                      where b.owner = me and b.kind = 'diary'
                        and b.item in (select jsonb_array_elements_text(input->'dates'))), '[]'::jsonb);
  end if;

  if act in ('put_trips', 'put_diary') then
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

  if act = 'put_diary' then
    day := input->>'date';
    entry := input->'entry';
    if day !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(entry) <> 'object' or entry->>'date' is distinct from day
       or jsonb_typeof(entry->'lines') <> 'array' or jsonb_array_length(entry->'lines') > 3
       or coalesce(entry->>'photo', '') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'
       or octet_length(entry::text) > 3145728 then
      raise exception 'invalid input' using errcode = '22023';
    end if;
    begin saved := coalesce((entry->>'savedAt')::timestamptz, now());
    exception when others then raise exception 'invalid input' using errcode = '22023'; end;
    if saved > now() + interval '1 day' then saved := now(); end if;
    select saved_at into old_saved from travel_shared.personal_backups
     where owner = me and kind = 'diary' and item = day for update;
    if found and old_saved is not null and old_saved > saved then
      return jsonb_build_object('date', day, 'saved_at', old_saved, 'kept', true);
    end if;
    if not found and (select count(*) from travel_shared.personal_backups where owner = me and kind = 'diary') >= 3000 then
      raise exception 'diary limit' using errcode = '54000';
    end if;
    insert into travel_shared.personal_backups (owner, kind, item, body, saved_at, updated_at)
    values (me, 'diary', day, entry, saved, now())
    on conflict (owner, kind, item) do update set body = excluded.body, saved_at = excluded.saved_at,
      rev = travel_shared.personal_backups.rev + 1, updated_at = now();
    return jsonb_build_object('date', day, 'saved_at', saved);
  end if;

  raise exception 'invalid action' using errcode = '22023';
end;
$$;

revoke all on function public.travel_personal_backup(jsonb) from public, anon;
grant execute on function public.travel_personal_backup(jsonb) to authenticated;

commit;

-- 적용 후 확인 (읽기 전용)
-- select relrowsecurity from pg_class where oid = 'travel_shared.personal_backups'::regclass;              -- true
-- select has_table_privilege('authenticated', 'travel_shared.personal_backups', 'select');                 -- false
-- select has_function_privilege('anon', 'public.travel_personal_backup(jsonb)', 'execute');                -- false
-- select has_function_privilege('authenticated', 'public.travel_personal_backup(jsonb)', 'execute');       -- true
-- select confdeltype from pg_constraint where conrelid = 'travel_shared.personal_backups'::regclass and contype = 'f'; -- c (탈퇴 시 삭제)
--
-- 기능만 끄기(백업 보존): revoke execute on function public.travel_personal_backup(jsonb) from authenticated;
--   → 앱은 "서버 백업 준비 중"으로 표시하고 기기 저장만 계속한다.
-- 완전 제거(서버 백업 삭제, 각 기기 기록은 그대로):
--   drop function if exists public.travel_personal_backup(jsonb);
--   drop table if exists travel_shared.personal_backups;
