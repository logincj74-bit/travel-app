-- v0.6.77 비밀번호 분실 복구: 운영자가 발급하는 일회용 복구 코드
-- 대상: Supabase 프로젝트 uuyqhqeautyfveprfjxb (청라학원 프로젝트 아님). migration 이름 예: password_recovery_v0677
-- 기존 표·함수·데이터·권한은 바꾸지 않는다. 새 표 2개와 새 함수 2개만 추가한다.
--
-- 보안 원칙
-- - 복구 코드 원문은 저장하지 않는다. sha256(행 id || ':' || 코드)만 저장하고, 원문은 발급 응답으로 운영자에게 한 번만 보낸다.
-- - 코드: 혼동 글자를 뺀 32자 중 10자(약 50비트), 15분 유효, 한 번만 사용, 재발급하면 이전 코드 무효, 5번 틀리면 잠김.
-- - 운영자 권한은 travel_shared.app_operator(기존 travel_operator와 같은 표)로 서버에서 확인한다. user_metadata는 쓰지 않는다.
-- - 코드 확인·사용 처리는 Edge Function(travel-password)이 service_role로만 호출한다(public.travel_password_service).
--   일반 회원(authenticated)·비회원(anon)은 이 함수와 표에 접근할 수 없다.
-- - 코드 확인은 대상 행을 FOR UPDATE로 잠근 뒤 처리하므로, 같은 코드로 동시에 요청해도 한 번만 성공한다.
--
-- 적용 전 확인: travel_shared.app_operator(account), travel_shared.directory(account, real_name, nickname, phone)가 있어야 한다.

create table if not exists travel_shared.password_recovery_codes (
  id uuid primary key,
  account uuid not null references auth.users(id) on delete cascade,
  code_hash bytea not null,
  issued_by uuid references auth.users(id) on delete set null,
  verified_by text not null check (verified_by in ('call', 'in_person', 'sms', 'other')),
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text check (revoked_reason is null or revoked_reason in ('reissued', 'cancelled', 'locked')),
  attempts integer not null default 0 check (attempts >= 0)
);
-- 회원마다 사용할 수 있는 코드는 하나뿐(재발급 때 이전 코드를 먼저 무효로 만든다).
create unique index if not exists password_recovery_codes_one_open
  on travel_shared.password_recovery_codes(account) where used_at is null and revoked_at is null;
create index if not exists password_recovery_codes_created
  on travel_shared.password_recovery_codes(created_at desc);

-- 실패 횟수 제한용 기록. IP와 아이디는 sha256 해시로만 남긴다. 하루가 지나면 지운다.
create table if not exists travel_shared.password_attempts (
  id bigint generated always as identity primary key,
  bucket text not null,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists password_attempts_bucket on travel_shared.password_attempts(bucket, at desc);

alter table travel_shared.password_recovery_codes enable row level security;
alter table travel_shared.password_attempts enable row level security;
revoke all on travel_shared.password_recovery_codes from public, anon, authenticated;
revoke all on travel_shared.password_attempts from public, anon, authenticated;

-- 운영자 전용: 회원 찾기, 복구 코드 발급·취소, 발급 이력
create or replace function public.travel_password_recovery(input jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  me uuid := auth.uid();
  act text := coalesce(input->>'action', '');
  q text;
  digits text;
  stored text;
  target uuid;
  method text;
  memo text;
  row_id uuid;
  raw bytea;
  code text := '';
  k integer;
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  expires timestamptz;
  result jsonb;
begin
  if me is null or not exists (
    select 1 from auth.users u join auth.sessions s on s.user_id = u.id
    where u.id = me and not u.is_anonymous and s.id::text = (auth.jwt()->>'session_id')
  ) then
    raise exception 'login required' using errcode = '42501';
  end if;
  if not exists (select 1 from travel_shared.app_operator where account = me) then
    raise exception 'access denied' using errcode = '42501';
  end if;

  if act = 'search' then
    q := lower(trim(coalesce(input->>'query', '')));
    if char_length(q) < 2 or char_length(q) > 120 then
      raise exception 'invalid query' using errcode = '22023';
    end if;
    digits := regexp_replace(q, '[^0-9]', '', 'g');
    digits := regexp_replace(digits, '^82', '0');
    stored := case when digits ~ '^010[0-9]{8}$' then '82' || substring(digits from 2) end;
    select coalesce(jsonb_agg(m order by m->>'name', m->>'id'), '[]'::jsonb) into result from (
      select jsonb_build_object(
        'id', u.id,
        'name', d.real_name,
        'nickname', d.nickname,
        'email', case when lower(u.email) like '%@phone.travel-app.invalid' then null else lower(u.email) end,
        'phone', case
          when d.phone ~ '^8210[0-9]{8}$' then '010-' || substring(d.phone from 5 for 4) || '-' || right(d.phone, 4)
          when lower(u.email) ~ '^8210[0-9]{8}@phone\.travel-app\.invalid$' then '010-' || substring(u.email from 5 for 4) || '-' || substring(u.email from 9 for 4)
        end,
        'joined', to_char(u.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD'),
        'open_until', (select c.expires_at from travel_shared.password_recovery_codes c
          where c.account = u.id and c.used_at is null and c.revoked_at is null and c.expires_at > now())
      ) as m
      from auth.users u
      left join travel_shared.directory d on d.account = u.id
      where not u.is_anonymous and u.id <> me and (
        lower(u.email) = q
        or lower(d.real_name) = q
        or lower(d.nickname) = q
        or (stored is not null and (d.phone = stored or lower(u.email) = stored || '@phone.travel-app.invalid'))
      )
      limit 20
    ) found;
    return result;

  elsif act = 'issue' then
    if coalesce(input->>'confirmed', '') <> 'true' then
      raise exception 'identity check required' using errcode = '22023';
    end if;
    method := input->>'verified_by';
    if method is null or method not in ('call', 'in_person', 'sms', 'other') then
      raise exception 'identity check required' using errcode = '22023';
    end if;
    memo := nullif(left(trim(coalesce(input->>'note', '')), 200), '');
    begin
      target := (input->>'account')::uuid;
    exception when others then
      raise exception 'member unavailable' using errcode = '22023';
    end;
    if target is null or target = me or not exists (
      select 1 from auth.users u where u.id = target and not u.is_anonymous
    ) then
      raise exception 'member unavailable' using errcode = '22023';
    end if;
    if (select count(*) from travel_shared.password_recovery_codes
        where issued_by = me and created_at > now() - interval '1 hour') >= 20 then
      raise exception 'too many codes' using errcode = '54000';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('travel-password-recovery:' || target::text, 0));
    update travel_shared.password_recovery_codes
      set revoked_at = now(), revoked_reason = 'reissued'
      where account = target and used_at is null and revoked_at is null;
    row_id := gen_random_uuid();
    -- 무작위 바이트: gen_random_uuid()의 버전·변형 비트를 뺀 바이트만 쓴다(바이트 & 31 → 32자에서 고르게 선택).
    raw := uuid_send(gen_random_uuid());
    foreach k in array array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11] loop
      code := code || substr(alphabet, (get_byte(raw, k) & 31) + 1, 1);
    end loop;
    expires := now() + interval '15 minutes';
    insert into travel_shared.password_recovery_codes(id, account, code_hash, issued_by, verified_by, note, expires_at)
      values (row_id, target, sha256(convert_to(row_id::text || ':' || code, 'UTF8')), me, method, memo, expires);
    return jsonb_build_object('id', row_id, 'code', left(code, 5) || '-' || right(code, 5), 'expires_at', expires);

  elsif act = 'revoke' then
    begin
      row_id := (input->>'id')::uuid;
    exception when others then
      raise exception 'invalid id' using errcode = '22023';
    end;
    update travel_shared.password_recovery_codes
      set revoked_at = now(), revoked_reason = 'cancelled'
      where id = row_id and used_at is null and revoked_at is null and expires_at > now();
    return jsonb_build_object('revoked', found);

  elsif act = 'history' then
    if nullif(input->>'account', '') is not null then
      begin
        target := (input->>'account')::uuid;
      exception when others then
        raise exception 'member unavailable' using errcode = '22023';
      end;
    end if;
    select coalesce(jsonb_agg(h order by h->>'created_at' desc), '[]'::jsonb) into result from (
      select jsonb_build_object(
        'id', c.id,
        'account', c.account,
        'member', coalesce(d.real_name, d.nickname, '회원'),
        'issued_by', coalesce(o.real_name, o.nickname, '운영자'),
        'verified_by', c.verified_by,
        'note', c.note,
        'created_at', c.created_at,
        'expires_at', c.expires_at,
        'used_at', c.used_at,
        'revoked_at', c.revoked_at,
        'attempts', c.attempts,
        'status', case
          when c.used_at is not null then 'used'
          when c.revoked_reason = 'locked' then 'locked'
          when c.revoked_reason = 'reissued' and c.revoked_at >= c.expires_at then 'expired'
          when c.revoked_reason = 'reissued' then 'reissued'
          when c.revoked_at is not null then 'cancelled'
          when c.expires_at <= now() then 'expired'
          else 'open' end
      ) as h
      from travel_shared.password_recovery_codes c
      left join travel_shared.directory d on d.account = c.account
      left join travel_shared.directory o on o.account = c.issued_by
      where target is null or c.account = target
      order by c.created_at desc
      limit 30
    ) rows;
    return result;
  end if;

  raise exception 'unknown action' using errcode = '22023';
end;
$function$;

-- Edge Function(travel-password) 전용: 코드 확인·사용, 실패 횟수 제한, 세션 종료
create or replace function public.travel_password_service(input jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  act text := coalesce(input->>'action', '');
  ident text;
  digits text;
  stored text;
  v_email text;
  given text;
  ip_bucket text;
  id_bucket text;
  bkt text;
  max_fail integer;
  c record;
  matched uuid;
  matched_account uuid;
  ended integer;
  keep uuid;
begin
  if act = 'redeem' then
    delete from travel_shared.password_attempts where at < now() - interval '1 day';
    ident := lower(trim(coalesce(input->>'identity', '')));
    given := upper(regexp_replace(coalesce(input->>'code', ''), '[^0-9A-Za-z]', '', 'g'));
    ip_bucket := 'redeem-ip:' || left(coalesce(input->>'ip', 'unknown'), 64);
    id_bucket := 'redeem-id:' || encode(sha256(convert_to(ident, 'UTF8')), 'hex');
    -- Serialize rate checks and failure writes for each bucket.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(ip_bucket, 0));
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(id_bucket, 0));
    if (select count(*) from travel_shared.password_attempts
        where bucket = ip_bucket and not ok and at > now() - interval '15 minutes') >= 20
      or (select count(*) from travel_shared.password_attempts
        where bucket = id_bucket and not ok and at > now() - interval '15 minutes') >= 10 then
      return jsonb_build_object('ok', false, 'reason', 'rate');
    end if;
    if position('@' in ident) > 0 then
      v_email := ident;
    else
      digits := regexp_replace(regexp_replace(ident, '[^0-9]', '', 'g'), '^82', '0');
      stored := case when digits ~ '^010[0-9]{8}$' then '82' || substring(digits from 2) end;
    end if;
    if char_length(given) = 10 and (v_email is not null or stored is not null) then
      for c in
        select r.* from travel_shared.password_recovery_codes r
        where r.used_at is null and r.revoked_at is null and r.expires_at > now()
          and r.account in (
            select u.id from auth.users u left join travel_shared.directory d on d.account = u.id
            where not u.is_anonymous and (
              (v_email is not null and lower(u.email) = v_email)
              or (stored is not null and (d.phone = stored or lower(u.email) = stored || '@phone.travel-app.invalid'))))
        order by r.created_at
        for update of r
      loop
        if c.code_hash = sha256(convert_to(c.id::text || ':' || given, 'UTF8')) then
          update travel_shared.password_recovery_codes set used_at = now() where id = c.id;
          matched := c.id;
          matched_account := c.account;
          exit;
        end if;
        update travel_shared.password_recovery_codes
          set attempts = attempts + 1,
              revoked_at = case when attempts + 1 >= 5 then now() end,
              revoked_reason = case when attempts + 1 >= 5 then 'locked' end
          where id = c.id;
      end loop;
    end if;
    insert into travel_shared.password_attempts(bucket, ok) values (ip_bucket, matched is not null), (id_bucket, matched is not null);
    if matched is null then
      return jsonb_build_object('ok', false, 'reason', 'invalid');
    end if;
    return jsonb_build_object('ok', true, 'id', matched, 'account', matched_account);

  elsif act = 'release' then
    -- 비밀번호 저장이 실패했을 때만: 방금 사용 처리한 코드를 유효기간 안에서 되살린다.
    update travel_shared.password_recovery_codes set used_at = null
      where id = (input->>'id')::uuid and used_at > now() - interval '2 minutes' and expires_at > now() and revoked_at is null;
    return jsonb_build_object('released', found);

  elsif act = 'check-session' then
    return jsonb_build_object('active', exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id where s.id=(input->>'session')::uuid and u.id=(input->>'account')::uuid and not u.is_anonymous));

  elsif act = 'rate' then
    bkt := input->>'bucket';
    max_fail := coalesce((input->>'max')::integer, 5);
    if bkt is null or bkt !~ '^change:[0-9a-f-]{36}$' then
      raise exception 'invalid bucket' using errcode = '22023';
    end if;
    return jsonb_build_object('allowed', (select count(*) from travel_shared.password_attempts
      where bucket = bkt and not ok and at > now() - interval '15 minutes') < max_fail);

  elsif act = 'record' then
    bkt := input->>'bucket';
    if bkt is null or bkt !~ '^change:[0-9a-f-]{36}$' then
      raise exception 'invalid bucket' using errcode = '22023';
    end if;
    insert into travel_shared.password_attempts(bucket, ok) values (bkt, coalesce((input->>'ok')::boolean, false));
    return jsonb_build_object('recorded', true);

  elsif act = 'end-sessions' then
    -- 비밀번호를 바꾼 뒤 다른 기기의 로그인을 끝낸다(지금 쓰는 세션 keep은 남긴다). refresh token은 세션과 함께 지워진다.
    keep := nullif(input->>'keep', '')::uuid;
    delete from auth.sessions where user_id = (input->>'account')::uuid and (keep is null or id <> keep);
    get diagnostics ended = row_count;
    return jsonb_build_object('ended', ended);
  end if;

  raise exception 'unknown action' using errcode = '22023';
end;
$function$;

revoke all on function public.travel_password_recovery(jsonb) from public, anon, authenticated;
grant execute on function public.travel_password_recovery(jsonb) to authenticated;
revoke all on function public.travel_password_service(jsonb) from public, anon, authenticated;
grant execute on function public.travel_password_service(jsonb) to service_role;

-- 적용 후 확인 (읽기만)
-- select relrowsecurity from pg_class where oid in ('travel_shared.password_recovery_codes'::regclass, 'travel_shared.password_attempts'::regclass);  -- 모두 true
-- select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'travel_shared' and table_name in ('password_recovery_codes', 'password_attempts');  -- anon·authenticated 없음
-- select p.proname, p.proacl from pg_proc p where p.proname in ('travel_password_recovery', 'travel_password_service');  -- recovery: authenticated, service: service_role
-- select count(*) from travel_shared.password_recovery_codes;  -- 0

-- 롤백 (답하지 않은 복구 코드와 시도 기록만 지워짐. 회원·여행 데이터 영향 없음)
-- 기능만 끄기: revoke execute on function public.travel_password_recovery(jsonb) from authenticated;
--              revoke execute on function public.travel_password_service(jsonb) from service_role;
-- 완전 제거: drop function if exists public.travel_password_recovery(jsonb); drop function if exists public.travel_password_service(jsonb);
--            drop table if exists travel_shared.password_attempts; drop table if exists travel_shared.password_recovery_codes;
