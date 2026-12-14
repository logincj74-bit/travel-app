-- 지출별 부담자 검사용 최소 모형(테스트 DB 전용). 운영 스키마의 필요한 열만 흉내 낸다.
create extension if not exists pgcrypto;
create schema if not exists auth; create schema if not exists travel_shared;
create table if not exists auth.users(id uuid primary key, is_anonymous boolean not null default false);
create table if not exists auth.sessions(id uuid primary key, user_id uuid);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('session_id', current_setting('request.jwt.claim.sid', true)) $$;
create table travel_shared.groups(id uuid primary key, owner uuid, owner_label text, archived_at timestamptz);
create table travel_shared.group_members(room uuid, member uuid, label text);
create table travel_shared.trips(id uuid primary key, owner uuid, room uuid, archived_at timestamptz);
create table travel_shared.members(trip uuid, member uuid, label text);
create table travel_shared.group_trip_expenses(id uuid primary key, trip uuid not null, payer uuid not null, payer_label text not null,
  title text not null, currency text not null, amount numeric not null, version int not null default 1, created_at timestamptz not null default now());
create table travel_shared.group_trip_expense_claims(id uuid primary key, trip uuid, sender uuid, sender_label text, recipient uuid,
  recipient_label text, body text, created_at timestamptz default now());
create table travel_shared.group_trip_expense_payments(claim uuid, member uuid, label text, paid_at timestamptz);
