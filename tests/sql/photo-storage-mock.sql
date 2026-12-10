-- v0.6.82 로컬 검사용 가짜 Supabase Storage(운영과 같은 열만) + 공동 여행 대표 사진 표. diary-photo-mock.sql 다음에 적용. 운영에서 실행하지 않는다.
create schema if not exists storage;
create table storage.buckets(id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null,
  owner uuid, owner_id text, metadata jsonb, created_at timestamptz not null default now(), unique(bucket_id, name));
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated, anon, service_role;
grant select, insert, update, delete on storage.objects to authenticated, anon;  -- Supabase와 같이 표 권한은 있고, 정책(RLS)이 막는다
create table travel_shared.trip_covers(trip uuid primary key references travel_shared.trips(id) on delete cascade, photo text not null, updated_at timestamptz not null default now());
