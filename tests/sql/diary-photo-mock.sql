-- v0.6.79 로컬 검사용 가짜 공동 여행 표(운영 구조와 같은 열만). password-recovery-mock.sql 다음에 적용. 운영에서 실행하지 않는다.
create table travel_shared.groups(id uuid primary key, owner uuid not null references auth.users(id), archived_at timestamptz);
create table travel_shared.group_members(room uuid references travel_shared.groups(id) on delete cascade, member uuid references auth.users(id), primary key(room, member));
create table travel_shared.trips(id uuid primary key, owner uuid not null references auth.users(id), room uuid references travel_shared.groups(id), title text, archived_at timestamptz);
create table travel_shared.members(trip uuid references travel_shared.trips(id) on delete cascade, member uuid references auth.users(id), label text, primary key(trip, member));
create table travel_shared.photos(trip uuid references travel_shared.trips(id) on delete cascade, day date not null, member uuid references auth.users(id), photo text not null, primary key(trip, day));
create table travel_shared.notes(trip uuid references travel_shared.trips(id) on delete cascade, day date not null, member uuid, author text, line text, primary key(trip, day, member));
