-- 로컬 PostgreSQL 검사용 가짜 Supabase 환경(auth 스키마·역할). 운영에서 실행하지 않는다.
do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$; do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create schema auth; create schema travel_shared;
grant usage on schema auth, travel_shared to anon, authenticated, service_role;
create table auth.users(id uuid primary key, email text, is_anonymous boolean not null default false, created_at timestamptz not null default now());
create table auth.sessions(id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade);
create table auth.refresh_tokens(id bigserial primary key, session_id uuid references auth.sessions(id) on delete cascade, token text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub','')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
create table travel_shared.app_operator(account uuid primary key references auth.users(id));
create table travel_shared.directory(account uuid primary key references auth.users(id) on delete cascade, real_name text, nickname text, phone text, searchable boolean default false);
-- v0.6.78: 기존 모임 알림 설정 표(공개 VAPID 키). 운영에는 이미 있다.
create table travel_shared.push_settings(singleton boolean primary key default true check (singleton), worker_token text, public_key text not null, private_key text);
revoke all on travel_shared.push_settings from public, anon, authenticated;  -- v0.6.80: 운영과 같은 열(worker_token, private_key)
