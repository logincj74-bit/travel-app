-- v0.6.58 회원 검색·문자 초대 사전 동의 (작성만 함. 운영 Supabase에 아직 적용하지 않음)
-- 적용 대상: 프로젝트 ID uuyqhqeautyfveprfjxb (eodikkaji-travel). 청라학원 등 다른 프로젝트와 혼동하지 말 것.
-- 전제: v0.6.55 migration invite_member_sms_v0655 가 이미 적용되어 있어야 함.
--
-- 사용자 요구(2026-12-08):
--   - 검색해서 고른 회원에게 초대 문자를 보낼 때, 문자 앱의 받는 사람에 그 회원의 번호가 바로 들어가야 한다.
--   - 개인정보 보호를 위해 동의는 회원가입이나 계정 설정에서 미리 받는다. 기존 회원에게도 안내하고 동의를 받는다.
--   - 초대할 때마다 동의 절차를 반복하지 않는다.
-- 검색과 번호 반환 규칙은 v0.6.55와 같다. 회원 검색 허용(searchable)과 문자 초대 번호 사용 동의(sms_invitable)가
-- 모두 켜진 회원만 prepare_sms 가 번호를 준다. 따라서 travel_invite_member_search 와
-- travel_invite_member_prepare_sms 는 바꾸지 않는다.
--
-- 바뀌는 것
--   1) travel_shared.directory 에 컬럼 1개 추가: invite_consent_at timestamptz (기본 null)
--      회원이 검색·문자 초대 동의 질문에 마지막으로 답한 시각. 동의 증빙이자, 기존 회원에게 한 번만 묻기 위한 표시.
--      기존 행의 값은 모두 null이며, 기존 데이터는 바꾸거나 지우지 않는다.
--   2) travel_invite_contact_consent 본문 교체 (같은 인자, 같은 권한)
--      get : { sms_invitable, searchable, answered, answered_at }
--      set : { allow: boolean, searchable?: boolean }
--            sms_invitable = allow 로 저장하고, searchable 을 주면 함께 저장하며, invite_consent_at = now() 로 기록한다.
--      이전 앱(v0.6.55~0.6.57)은 { sms_invitable } 만 읽으므로 그대로 동작한다.
--   변경하지 않는 것: 다른 함수, 권한, RLS, invite_sms_log.
--
-- 되돌리기
--   함수: db-drafts/invite-member-sms.sql 의 travel_invite_contact_consent 정의를 다시 실행한다.
--   컬럼: alter table travel_shared.directory drop column if exists invite_consent_at;
--         동의 시각 기록이 사라지므로 필요할 때만 실행한다.

begin;

alter table travel_shared.directory add column if not exists invite_consent_at timestamptz;

create or replace function public.travel_invite_contact_consent(input jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  row_flag boolean;
  row_search boolean;
  row_at timestamptz;
begin
  if me is null or not exists (
    select 1 from auth.sessions s join auth.users u on u.id = s.user_id
    where s.user_id = me and not u.is_anonymous and s.id::text = auth.jwt()->>'session_id'
  ) then raise exception 'access denied' using errcode = '42501'; end if;
  if input->>'action' = 'set' then
    if jsonb_typeof(input->'allow') is distinct from 'boolean' then raise exception 'invalid input' using errcode = '22023'; end if;
    if input ? 'searchable' and jsonb_typeof(input->'searchable') is distinct from 'boolean' then raise exception 'invalid input' using errcode = '22023'; end if;
    update travel_shared.directory d set
      sms_invitable = (input->>'allow')::boolean,
      searchable = case when input ? 'searchable' then (input->>'searchable')::boolean else d.searchable end,
      invite_consent_at = now()
    where d.account = me
    returning d.sms_invitable, d.searchable, d.invite_consent_at into row_flag, row_search, row_at;
  elsif input->>'action' = 'get' then
    select d.sms_invitable, d.searchable, d.invite_consent_at into row_flag, row_search, row_at
    from travel_shared.directory d where d.account = me;
  else
    raise exception 'invalid input' using errcode = '22023';
  end if;
  if not found then raise exception 'profile missing' using errcode = '42501'; end if;
  return jsonb_build_object('sms_invitable', row_flag, 'searchable', row_search,
    'answered', row_at is not null, 'answered_at', row_at);
end;
$$;
revoke all on function public.travel_invite_contact_consent(jsonb) from public, anon, authenticated;
grant execute on function public.travel_invite_contact_consent(jsonb) to authenticated;

commit;

-- 확인
-- select column_name, data_type, is_nullable from information_schema.columns
--   where table_schema = 'travel_shared' and table_name = 'directory' and column_name = 'invite_consent_at';  -- timestamptz, YES
-- select has_function_privilege('anon', 'public.travel_invite_contact_consent(jsonb)', 'execute');            -- false 여야 함
-- select has_function_privilege('authenticated', 'public.travel_invite_contact_consent(jsonb)', 'execute');   -- true 여야 함
-- select count(*) from travel_shared.directory where invite_consent_at is not null;                        -- 적용 직후 0
