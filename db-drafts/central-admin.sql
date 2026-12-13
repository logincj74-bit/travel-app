-- 이청 통합 관리자 인증: Trip 쪽 연결 표와 service_role 전용 함수 (작성만 함, 운영 미적용)
-- 설계: icheong-edu docs/ICHEONG_ADMIN_SSO_DESIGN.md (PR #39). Edge Function travel-central-admin 이 service_role 로만 호출한다.
--
-- - 중앙 인증 서버(atgduegsperebglquevq)의 원장 UUID → Trip 운영자 계정(travel_shared.app_operator) 연결.
-- - 중앙 토큰 하나는 (중앙 세션 id, 발급 시각 iat) 기준으로 한 번만 교환할 수 있다 (재사용 차단).
-- - 한 시간에 교환 20회 제한. 연결이 없거나, 연결이 비활성(active=false)이거나, 운영자가 아니면 거부 (무단 발급 차단).
-- - 중앙 관리자 권한(one_id_admin)은 Edge Function 이 중앙 서버 함수 결과로 매번 확인한다.
-- - revoke(비밀번호 변경·로그아웃 전파): revoked_at 기록 → Trip 운영자 세션 전부 삭제 → 아직 쓰지 않은 로그인 링크 토큰 삭제.
--   revoked_at 이전(초 단위)에 발급된 중앙 토큰은 이후 교환할 수 없다 (교환·폐기 경쟁 차단: 두 동작 모두 연결 행을 잠근다).
--   Trip 운영 함수(travel_operator 등)는 이미 auth.sessions 에 살아 있는 세션만 허용하므로 폐기 즉시 운영 기능이 막힌다.
-- - 앱(anon·authenticated)은 표·함수에 접근할 수 없다. user_metadata·이메일로 권한을 판단하지 않는다.
-- - 기존 Trip 회원 인증·운영자 비밀번호·travel_operator 는 바꾸지 않는다.
--
-- 적용 전 확인 (읽기 전용): travel_shared.app_operator(account) 존재,
--   select to_regclass('travel_shared.central_admin_links');  → null 이어야 함
-- 연결 등록 (Work, 운영 적용 후 1회. UUID 는 실제 서버에서 확인한 값):
--   insert into travel_shared.central_admin_links(central_user_id, trip_account, note)
--     values ('<중앙 원장 UUID>', '<Trip 운영자 UUID>', '원장 통합 관리자');
-- 연결 중지(권한 취소): update travel_shared.central_admin_links set active = false where central_user_id = '<중앙 원장 UUID>';
-- 되돌리기: drop function public.travel_central_admin_service(jsonb);
--   drop table travel_shared.central_admin_exchanges, travel_shared.central_admin_links;

begin;

create table travel_shared.central_admin_links (
  central_user_id  uuid primary key,
  trip_account     uuid not null unique references auth.users(id) on delete cascade,
  note             text,
  active           boolean not null default true,
  revoked_at       timestamptz,
  created_at       timestamptz not null default now(),
  last_exchange_at timestamptz
);

create table travel_shared.central_admin_exchanges (
  central_session_id uuid not null,
  token_iat          bigint not null,
  central_user_id    uuid not null,
  created_at         timestamptz not null default now(),
  primary key (central_session_id, token_iat)
);
create index central_admin_exchanges_user_idx on travel_shared.central_admin_exchanges (central_user_id, created_at);

alter table travel_shared.central_admin_links enable row level security;
alter table travel_shared.central_admin_exchanges enable row level security;
revoke all on travel_shared.central_admin_links, travel_shared.central_admin_exchanges from public, anon, authenticated;

create or replace function public.travel_central_admin_service(input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_action  text := input ->> 'action';
  v_user    uuid;
  v_session uuid;
  v_iat     bigint;
  v_link    travel_shared.central_admin_links%rowtype;
  v_email   text;
  v_ended   integer;
begin
  begin
    v_user := (input ->> 'central_user_id')::uuid;
  exception when others then v_user := null;
  end;
  if v_user is null or v_action is null or v_action not in ('claim', 'revoke') then
    raise exception 'bad request' using errcode = '22023';
  end if;

  select * into v_link from travel_shared.central_admin_links where central_user_id = v_user for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_linked'); end if;

  if v_action = 'revoke' then
    -- 연결된 Trip 운영자 계정의 모든 세션을 끝낸다 (비밀번호 변경·로그아웃 전파). 계정·데이터는 그대로.
    update travel_shared.central_admin_links set revoked_at = now() where central_user_id = v_user;
    delete from auth.sessions where user_id = v_link.trip_account;
    get diagnostics v_ended = row_count;
    -- 폐기 전에 발급됐지만 아직 쓰지 않은 로그인 링크(token_hash)도 무효로 한다.
    if to_regclass('auth.one_time_tokens') is not null then
      execute 'delete from auth.one_time_tokens where user_id = $1' using v_link.trip_account;
    end if;
    return jsonb_build_object('ok', true, 'ended', v_ended);
  end if;

  -- claim: 일회용 교환
  begin
    v_session := (input ->> 'central_session_id')::uuid;
    v_iat := (input ->> 'token_iat')::bigint;
  exception when others then v_session := null;
  end;
  if v_session is null or v_iat is null then raise exception 'bad request' using errcode = '22023'; end if;
  if not v_link.active then return jsonb_build_object('ok', false, 'reason', 'inactive'); end if;
  if v_link.revoked_at is not null and v_iat < floor(extract(epoch from v_link.revoked_at)) then
    return jsonb_build_object('ok', false, 'reason', 'revoked');
  end if;
  if not exists (select 1 from travel_shared.app_operator where account = v_link.trip_account) then
    return jsonb_build_object('ok', false, 'reason', 'not_operator');
  end if;
  select u.email into v_email from auth.users u where u.id = v_link.trip_account and not u.is_anonymous;
  if v_email is null then return jsonb_build_object('ok', false, 'reason', 'not_operator'); end if;

  delete from travel_shared.central_admin_exchanges where created_at < now() - interval '2 days';
  if (select count(*) from travel_shared.central_admin_exchanges
      where central_user_id = v_user and created_at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('ok', false, 'reason', 'rate');
  end if;
  insert into travel_shared.central_admin_exchanges(central_session_id, token_iat, central_user_id)
    values (v_session, v_iat, v_user) on conflict do nothing;
  if not found then return jsonb_build_object('ok', false, 'reason', 'replay'); end if;

  update travel_shared.central_admin_links set last_exchange_at = now() where central_user_id = v_user;
  return jsonb_build_object('ok', true, 'trip_account', v_link.trip_account, 'email', v_email);
end;
$$;
revoke all on function public.travel_central_admin_service(jsonb) from public, anon, authenticated;
grant execute on function public.travel_central_admin_service(jsonb) to service_role;

commit;
