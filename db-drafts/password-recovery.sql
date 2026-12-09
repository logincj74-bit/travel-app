-- v0.6.77 비밀번호 분실 복구: 운영자가 발급하는 일회용 복구 코드
-- v0.6.78 추가: 회원의 복구 요청 접수 → 운영자 휴대폰 푸시 → 요청에서 바로 코드 발급 → 회원이 새 비밀번호 설정 → 서버가 완료 기록
-- 대상: Supabase 프로젝트 uuyqhqeautyfveprfjxb (청라학원 프로젝트 아님). migration 이름 예: password_recovery_v0678
-- 이 파일 하나로 v0.6.77·v0.6.78 서버 기능이 모두 만들어진다. v0.6.77 파일을 이미 적용했어도 다시 실행해도 된다(있으면 건너뛰고, 열만 추가).
-- 기존 표·함수·데이터·권한은 바꾸지 않는다. 새 표 4개와 새 함수 2개(+내부 도우미 1개)만 추가한다.
--
-- 보안 원칙
-- - 복구 코드 원문은 저장하지 않는다. sha256(행 id || ':' || 코드)만 저장하고, 원문은 발급 응답으로 운영자에게 한 번만 보낸다.
-- - 코드: 혼동 글자를 뺀 32자 중 10자(약 50비트), 15분 유효, 한 번만 사용, 재발급하면 이전 코드 무효, 5번 틀리면 잠김.
-- - 운영자 권한은 travel_shared.app_operator(기존 travel_operator와 같은 표)로 서버에서 확인한다. user_metadata는 쓰지 않는다.
-- - 코드 확인·사용 처리, 복구 요청 접수는 Edge Function(travel-password)이 service_role로만 호출한다(public.travel_password_service).
--   일반 회원(authenticated)·비회원(anon)은 이 함수와 표에 접근할 수 없다.
-- - 코드 확인은 대상 행을 FOR UPDATE로 잠근 뒤 처리하므로, 같은 코드로 동시에 요청해도 한 번만 성공한다.
-- - 복구 요청: 가입 여부와 관계없이 같은 응답(Edge Function). 일치하는 회원이 있을 때만 기록·알림. 회원당 열린 요청 1개,
--   같은 IP 1시간 5회, 같은 아이디 하루 3회, 같은 요청 알림은 30분에 한 번. 72시간 지나면 만료, 끝난 요청은 90일 뒤 삭제.
-- - 푸시 알림 내용에는 회원 이름·연락처를 넣지 않는다(요청 번호만). 운영자는 알림을 누른 뒤 로그인·권한 확인을 거쳐야 내용을 본다.
--
-- 적용 전 확인: travel_shared.app_operator(account), travel_shared.directory(account, real_name, nickname, phone),
--               travel_shared.push_settings(singleton, public_key)가 있어야 한다(모두 기존 모임 알림이 쓰는 표).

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

-- v0.6.78: 코드로 새 비밀번호 저장까지 끝난 시각(Edge Function이 Auth 저장 성공 후에만 기록)
alter table travel_shared.password_recovery_codes add column if not exists password_set_at timestamptz;

-- v0.6.78: 회원의 복구 요청. 가입된 회원과 일치할 때만 행이 생긴다(입력한 원문 아이디는 저장하지 않고 회원 번호만).
create table if not exists travel_shared.password_recovery_requests (
  id uuid primary key default gen_random_uuid(),
  account uuid not null references auth.users(id) on delete cascade,
  via text not null check (via in ('email', 'phone')),
  memo text check (memo is null or char_length(memo) <= 100),
  created_at timestamptz not null default now(),
  last_requested_at timestamptz not null default now(),
  request_count integer not null default 1 check (request_count >= 1),
  notified_at timestamptz,
  code_id uuid references travel_shared.password_recovery_codes(id) on delete set null,
  issued_at timestamptz,
  issued_by uuid references auth.users(id) on delete set null,
  contacted_via text check (contacted_via is null or contacted_via in ('sms', 'share', 'copy')),
  contacted_at timestamptz,
  completed_at timestamptz,
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete set null,
  closed_reason text check (closed_reason is null or closed_reason in ('resolved', 'not_verified', 'duplicate', 'other', 'expired'))
);
-- 회원마다 열린 요청은 하나(같은 사람이 여러 번 눌러도 한 건으로 합친다).
create unique index if not exists password_recovery_requests_one_open
  on travel_shared.password_recovery_requests(account) where completed_at is null and closed_at is null;
create index if not exists password_recovery_requests_recent on travel_shared.password_recovery_requests(last_requested_at desc);

-- v0.6.78: 복구 요청 알림을 받을 운영자 기기(Web Push 구독). 모임 알림 기기(push_devices)와 따로 관리한다.
create table if not exists travel_shared.recovery_alert_devices (
  endpoint text primary key,
  operator uuid not null references auth.users(id) on delete cascade,
  auth_key text not null check (char_length(auth_key) between 16 and 64),
  dh_key text not null check (char_length(dh_key) between 80 and 120),
  created_at timestamptz not null default now(),
  last_sent_at timestamptz,
  last_status integer,
  fail_count integer not null default 0
);
create index if not exists recovery_alert_devices_operator on travel_shared.recovery_alert_devices(operator);

alter table travel_shared.password_recovery_requests enable row level security;
alter table travel_shared.recovery_alert_devices enable row level security;
revoke all on travel_shared.password_recovery_requests from public, anon, authenticated;
revoke all on travel_shared.recovery_alert_devices from public, anon, authenticated;

-- 등록 연락처를 010-0000-0000 꼴로(디렉터리 번호 또는 휴대폰 가입 별칭 이메일). 내부 도우미, 외부 실행 권한 없음.
create or replace function travel_shared.recovery_phone(u_email text, d_phone text)
returns text
language sql
immutable
set search_path to ''
as $function$
  select case
    when d_phone ~ '^8210[0-9]{8}$' then '010-' || substring(d_phone from 5 for 4) || '-' || right(d_phone, 4)
    when lower(u_email) ~ '^8210[0-9]{8}@phone\.travel-app\.invalid$' then '010-' || substring(u_email from 5 for 4) || '-' || substring(u_email from 9 for 4)
  end
$function$;
revoke all on function travel_shared.recovery_phone(text, text) from public, anon, authenticated;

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
  req uuid;
  reason text;
  ep text;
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
    -- v0.6.78: 접수된 복구 요청에 연결한다(요청 번호를 주면 그 요청, 없으면 이 회원의 열린 요청).
    if nullif(input->>'request', '') is not null then
      begin
        req := (input->>'request')::uuid;
      exception when others then
        raise exception 'request unavailable' using errcode = '22023';
      end;
      if not exists (select 1 from travel_shared.password_recovery_requests r where r.id = req and r.account = target
          and r.completed_at is null and r.closed_at is null and r.last_requested_at > now() - interval '72 hours') then
        raise exception 'request unavailable' using errcode = '22023';
      end if;
    else
      select r.id into req from travel_shared.password_recovery_requests r
        where r.account = target and r.completed_at is null and r.closed_at is null;
    end if;
    if req is not null then
      update travel_shared.password_recovery_requests
        set code_id = row_id, issued_at = now(), issued_by = me, contacted_via = null, contacted_at = null
        where id = req;
    end if;
    return jsonb_build_object('id', row_id, 'code', left(code, 5) || '-' || right(code, 5), 'expires_at', expires, 'request', req);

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
        'password_set_at', c.password_set_at,
        'status', case
          when c.password_set_at is not null then 'done'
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

  -- v0.6.78 복구 요청 처리
  elsif act = 'pending' then
    return jsonb_build_object('count', (select count(*) from travel_shared.password_recovery_requests r
      where r.completed_at is null and r.closed_at is null and r.last_requested_at > now() - interval '72 hours'
        and r.account <> me));

  elsif act = 'requests' then
    select coalesce(jsonb_agg(x order by x->>'sort' desc), '[]'::jsonb) into result from (
      select jsonb_build_object(
        'id', r.id,
        'account', r.account,
        'name', d.real_name,
        'nickname', d.nickname,
        'email', case when lower(u.email) like '%@phone.travel-app.invalid' then null else lower(u.email) end,
        'phone', travel_shared.recovery_phone(u.email, d.phone),
        'joined', to_char(u.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD'),
        'via', r.via,
        'memo', r.memo,
        'created_at', r.created_at,
        'last_requested_at', r.last_requested_at,
        'request_count', r.request_count,
        'issued_at', r.issued_at,
        'issued_by', case when r.issued_by is null then null else coalesce(o.real_name, o.nickname, '운영자') end,
        'code_id', r.code_id,
        'code_expires_at', c.expires_at,
        'code_state', case
          when c.id is null then null
          when c.password_set_at is not null then 'done'
          when c.used_at is not null then 'used'
          when c.revoked_reason = 'locked' then 'locked'
          when c.revoked_at is not null then 'cancelled'
          when c.expires_at <= now() then 'expired'
          else 'open' end,
        'contacted_via', r.contacted_via,
        'contacted_at', r.contacted_at,
        'completed_at', r.completed_at,
        'closed_at', r.closed_at,
        'closed_reason', r.closed_reason,
        'own', r.account = me,
        'status', case
          when r.completed_at is not null then 'done'
          when r.closed_at is not null then 'closed'
          when r.last_requested_at <= now() - interval '72 hours' then 'expired'
          when c.id is not null and c.used_at is null and c.revoked_at is null and c.expires_at > now() then 'issued'
          when c.id is not null and c.used_at is not null then 'used'
          else 'new' end,
        'sort', case when r.completed_at is null and r.closed_at is null and r.last_requested_at > now() - interval '72 hours'
          then '1' else '0' end || to_char(r.last_requested_at, 'YYYYMMDDHH24MISSUS')
      ) as x
      from travel_shared.password_recovery_requests r
      join auth.users u on u.id = r.account
      left join travel_shared.directory d on d.account = r.account
      left join travel_shared.directory o on o.account = r.issued_by
      left join travel_shared.password_recovery_codes c on c.id = r.code_id
      where (r.completed_at is null and r.closed_at is null)
         or coalesce(r.completed_at, r.closed_at) > now() - interval '7 days'
      order by r.last_requested_at desc
      limit 50
    ) rows;
    return result;

  elsif act = 'contacted' then
    begin
      req := (input->>'id')::uuid;
    exception when others then
      raise exception 'request unavailable' using errcode = '22023';
    end;
    if coalesce(input->>'via', '') not in ('sms', 'share', 'copy') then
      raise exception 'invalid channel' using errcode = '22023';
    end if;
    update travel_shared.password_recovery_requests
      set contacted_via = input->>'via', contacted_at = now()
      where id = req and completed_at is null and closed_at is null and code_id is not null;
    return jsonb_build_object('saved', found);

  elsif act = 'close' then
    begin
      req := (input->>'id')::uuid;
    exception when others then
      raise exception 'request unavailable' using errcode = '22023';
    end;
    reason := input->>'reason';
    if reason is null or reason not in ('resolved', 'not_verified', 'duplicate', 'other') then
      raise exception 'invalid reason' using errcode = '22023';
    end if;
    update travel_shared.password_recovery_requests
      set closed_at = now(), closed_by = me, closed_reason = reason
      where id = req and completed_at is null and closed_at is null
      returning code_id into row_id;
    if not found then
      return jsonb_build_object('closed', false);
    end if;
    -- 끝낸 요청에 걸린 코드는 더 쓸 수 없게 한다.
    update travel_shared.password_recovery_codes
      set revoked_at = now(), revoked_reason = 'cancelled'
      where id = row_id and used_at is null and revoked_at is null;
    return jsonb_build_object('closed', true);

  elsif act = 'alert-state' then
    ep := input->>'endpoint';
    return jsonb_build_object(
      'key', (select s.public_key from travel_shared.push_settings s where s.singleton),
      'enabled', ep is not null and exists (select 1 from travel_shared.recovery_alert_devices a where a.operator = me and a.endpoint = ep),
      'devices', (select count(*) from travel_shared.recovery_alert_devices a where a.operator = me));

  elsif act = 'alert-register' then
    ep := input->>'endpoint';
    if ep is null or char_length(ep) > 1000 or ep !~
      '^https://(([a-z0-9-]+\.)*web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[^[:space:]]+$' then
      raise exception 'unsupported push endpoint' using errcode = '22023';
    end if;
    if coalesce(input->>'auth', '') !~ '^[A-Za-z0-9_-]{16,64}$' or coalesce(input->>'p256dh', '') !~ '^[A-Za-z0-9_-]{80,120}$' then
      raise exception 'invalid push keys' using errcode = '22023';
    end if;
    if (select count(*) from travel_shared.recovery_alert_devices a where a.operator = me and a.endpoint <> ep) >= 5 then
      raise exception 'device limit reached' using errcode = '22023';
    end if;
    insert into travel_shared.recovery_alert_devices(endpoint, operator, auth_key, dh_key)
      values (ep, me, input->>'auth', input->>'p256dh')
      on conflict (endpoint) do update set operator = excluded.operator, auth_key = excluded.auth_key, dh_key = excluded.dh_key,
        fail_count = 0, last_status = null;
    return jsonb_build_object('enabled', true,
      'devices', (select count(*) from travel_shared.recovery_alert_devices a where a.operator = me));

  elsif act = 'alert-unregister' then
    delete from travel_shared.recovery_alert_devices where operator = me and endpoint = input->>'endpoint';
    return jsonb_build_object('enabled', false);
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
  target uuid;
  rq record;
  notify boolean;
  v_memo text;
  v_via text;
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

  -- v0.6.78: 회원의 복구 요청 접수(로그인 전). 응답 ok는 가입 여부와 관계없이 같다. notify는 Edge Function만 본다.
  elsif act = 'request' then
    delete from travel_shared.password_attempts where at < now() - interval '1 day';
    delete from travel_shared.password_recovery_requests
      where coalesce(completed_at, closed_at) < now() - interval '90 days';
    ident := lower(trim(coalesce(input->>'identity', '')));
    ip_bucket := 'request-ip:' || left(coalesce(input->>'ip', 'unknown'), 64);
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(ip_bucket, 0));
    if (select count(*) from travel_shared.password_attempts
        where bucket = ip_bucket and at > now() - interval '1 hour') >= 5 then
      return jsonb_build_object('ok', false, 'reason', 'rate');
    end if;
    insert into travel_shared.password_attempts(bucket, ok) values (ip_bucket, true);
    if position('@' in ident) > 0 then
      v_email := ident;
      v_via := 'email';
    else
      digits := regexp_replace(regexp_replace(ident, '[^0-9]', '', 'g'), '^82', '0');
      stored := case when digits ~ '^010[0-9]{8}$' then '82' || substring(digits from 2) end;
      v_via := 'phone';
    end if;
    if v_email is null and stored is null then
      return jsonb_build_object('ok', true, 'notify', false);
    end if;
    -- 같은 아이디(정리한 이메일·번호)로 하루 3번까지만 처리한다. 넘으면 조용히 접수한 것처럼 답한다(가입 여부 노출 방지).
    id_bucket := 'request-id:' || encode(sha256(convert_to(coalesce(v_email, stored), 'UTF8')), 'hex');
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(id_bucket, 0));
    if (select count(*) from travel_shared.password_attempts
        where bucket = id_bucket and at > now() - interval '1 day') >= 3 then
      return jsonb_build_object('ok', true, 'notify', false);
    end if;
    insert into travel_shared.password_attempts(bucket, ok) values (id_bucket, true);
    select u.id into target from auth.users u left join travel_shared.directory d on d.account = u.id
      where not u.is_anonymous and (
        (v_email is not null and lower(u.email) = v_email)
        or (stored is not null and (d.phone = stored or lower(u.email) = stored || '@phone.travel-app.invalid')))
      order by u.created_at
      limit 1;
    if target is null then
      return jsonb_build_object('ok', true, 'notify', false);
    end if;
    v_memo := nullif(left(regexp_replace(trim(coalesce(input->>'memo', '')), '[[:cntrl:]]', ' ', 'g'), 100), '');
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('travel-password-request:' || target::text, 0));
    update travel_shared.password_recovery_requests
      set closed_at = now(), closed_reason = 'expired'
      where account = target and completed_at is null and closed_at is null and last_requested_at <= now() - interval '72 hours';
    select * into rq from travel_shared.password_recovery_requests
      where account = target and completed_at is null and closed_at is null for update;
    if found then
      notify := rq.notified_at is null or rq.notified_at < now() - interval '30 minutes';
      update travel_shared.password_recovery_requests
        set last_requested_at = now(), request_count = request_count + 1, memo = coalesce(v_memo, password_recovery_requests.memo),
            notified_at = case when notify then now() else notified_at end
        where id = rq.id;
      return jsonb_build_object('ok', true, 'notify', notify, 'request', rq.id);
    end if;
    insert into travel_shared.password_recovery_requests(account, via, memo, notified_at)
      values (target, v_via, v_memo, now()) returning id into matched;
    return jsonb_build_object('ok', true, 'notify', true, 'request', matched);

  -- v0.6.78: 알림 보낼 운영자 기기(지금도 운영자인 계정만). account를 주면 그 운영자 기기만(시험 알림).
  elsif act = 'alert-targets' then
    return jsonb_build_object(
      'key', (select s.public_key from travel_shared.push_settings s where s.singleton),
      'devices', coalesce((select jsonb_agg(jsonb_build_object('endpoint', a.endpoint, 'auth', a.auth_key, 'p256dh', a.dh_key))
        from travel_shared.recovery_alert_devices a
        where exists (select 1 from travel_shared.app_operator o where o.account = a.operator)
          and (nullif(input->>'account', '') is null or a.operator = (input->>'account')::uuid)), '[]'::jsonb));

  elsif act = 'alert-result' then
    if (input->>'status')::integer in (404, 410) then
      delete from travel_shared.recovery_alert_devices where endpoint = input->>'endpoint';
    else
      update travel_shared.recovery_alert_devices
        set last_sent_at = now(), last_status = (input->>'status')::integer,
            fail_count = case when (input->>'status')::integer between 200 and 299 then 0 else fail_count + 1 end
        where endpoint = input->>'endpoint';
    end if;
    return jsonb_build_object('saved', true);

  -- v0.6.78: Auth가 새 비밀번호 저장에 성공한 뒤에만 Edge Function이 부른다 → 운영자 화면 '복구 완료'.
  elsif act = 'finish' then
    update travel_shared.password_recovery_codes set password_set_at = now()
      where id = (input->>'id')::uuid and used_at is not null and password_set_at is null;
    if not found then
      return jsonb_build_object('finished', false);
    end if;
    update travel_shared.password_recovery_requests set completed_at = now()
      where code_id = (input->>'id')::uuid and completed_at is null
      returning id into matched;
    return jsonb_build_object('finished', true, 'request', matched);

  elsif act = 'operator-check' then
    return jsonb_build_object('operator', exists (
      select 1 from auth.sessions s join auth.users u on u.id = s.user_id
      join travel_shared.app_operator o on o.account = u.id
      where s.id = (input->>'session')::uuid and u.id = (input->>'account')::uuid and not u.is_anonymous));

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
-- select relrowsecurity from pg_class where oid in ('travel_shared.password_recovery_requests'::regclass, 'travel_shared.recovery_alert_devices'::regclass);  -- 모두 true
-- select grantee from information_schema.role_table_grants where table_schema = 'travel_shared' and table_name in ('password_recovery_requests', 'recovery_alert_devices');  -- anon·authenticated 없음
-- select count(*) from travel_shared.password_recovery_requests;  -- 0
-- select relrowsecurity from pg_class where oid in ('travel_shared.password_recovery_codes'::regclass, 'travel_shared.password_attempts'::regclass);  -- 모두 true
-- select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'travel_shared' and table_name in ('password_recovery_codes', 'password_attempts');  -- anon·authenticated 없음
-- select p.proname, p.proacl from pg_proc p where p.proname in ('travel_password_recovery', 'travel_password_service');  -- recovery: authenticated, service: service_role
-- select count(*) from travel_shared.password_recovery_codes;  -- 0

-- 롤백 (복구 코드·복구 요청·알림 기기·시도 기록만 지워짐. 회원·여행 데이터와 기존 모임 알림 기기(push_devices) 영향 없음)
-- 기능만 끄기: revoke execute on function public.travel_password_recovery(jsonb) from authenticated;
--              revoke execute on function public.travel_password_service(jsonb) from service_role;
-- 완전 제거: drop function if exists public.travel_password_recovery(jsonb); drop function if exists public.travel_password_service(jsonb);
--            drop table if exists travel_shared.recovery_alert_devices; drop table if exists travel_shared.password_recovery_requests;
--            drop function if exists travel_shared.recovery_phone(text, text);
--            drop table if exists travel_shared.password_attempts; drop table if exists travel_shared.password_recovery_codes;
