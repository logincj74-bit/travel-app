-- v0.6.80 비밀번호 복구 요청 알림: 기존 모임 알림 VAPID 키 쌍을 travel-password Edge Function이 서버 안에서만 읽게 한다.
-- 대상: Supabase 프로젝트 uuyqhqeautyfveprfjxb (청라학원 프로젝트 아님). migration 이름 예: recovery_push_keys_v0680
-- 새 함수 1개만 추가한다. travel_shared.push_settings(키 쌍)·push_devices(모임 알림 구독)는 읽기만 하고 바꾸지 않는다.
-- 새 키 쌍을 만들지 않는다(기존 구독이 무효가 되므로). Edge Function Secrets(VAPID_*) 등록이 더 이상 필요 없다.
--
-- 보안
-- - service_role만 실행(기존 travel-group-push가 travel_group_push_worker('settings')로 같은 키를 읽는 방식과 같은 원칙).
--   public·anon·authenticated(일반 회원·운영자 브라우저 포함)는 실행할 수 없다.
-- - worker_token은 돌려주지 않는다. 비공개키는 Edge Function 메모리에서 서명에만 쓰고 응답·로그에 남기지 않는다.
--
-- 적용 전 확인: travel_shared.push_settings(singleton, public_key, private_key)

create or replace function public.travel_recovery_push_settings()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce((
    select jsonb_build_object('public_key', s.public_key, 'private_key', s.private_key)
    from travel_shared.push_settings s where s.singleton
  ), '{}'::jsonb)
$function$;

revoke all on function public.travel_recovery_push_settings() from public, anon, authenticated;
grant execute on function public.travel_recovery_push_settings() to service_role;

-- 적용 후 확인 (읽기만, 키 값은 출력하지 않는다)
-- select p.proname, p.proacl from pg_proc p where p.proname = 'travel_recovery_push_settings';  -- service_role만
-- select char_length(public_key) pub_len, char_length(private_key) priv_len,
--        public_key ~ '^[A-Za-z0-9_=+/-]+$' pub_b64, private_key ~ '^[A-Za-z0-9_=+/-]+$' priv_b64
--   from travel_shared.push_settings;  -- 보통 87 / 43(base64url). 42 등 짧아도 Edge Function이 앞자리 0을 채워 쓴다
-- select count(*) from travel_shared.push_devices;  -- 적용 전과 같음

-- 롤백: drop function if exists public.travel_recovery_push_settings();
--       (복구 요청 알림만 'vapid_missing'으로 멈추고, 요청 접수·요청함·발급·완료 기록과 모임 알림은 그대로)
