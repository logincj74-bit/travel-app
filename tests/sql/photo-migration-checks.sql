-- Run only against the fixture database after photo-migration.sql.
begin;
insert into auth.users(id, email) values ('10000000-0000-4000-8000-000000000084', 'migration@example.test');
insert into auth.sessions(id, user_id) values ('20000000-0000-4000-8000-000000000084', '10000000-0000-4000-8000-000000000084');
insert into travel_shared.trips(id, owner) values ('30000000-0000-4000-8000-000000000084', '10000000-0000-4000-8000-000000000084');
insert into travel_shared.trip_covers(trip, photo) values ('30000000-0000-4000-8000-000000000084', 'data:image/jpeg;base64,/9j/2Q==');
update travel_shared.trip_covers set photo = 'data:image/jpeg;base64,/9j/4AD/2Q==' where trip = '30000000-0000-4000-8000-000000000084';
insert into travel_shared.photos(trip, day, member, photo, photo_path) values
  ('30000000-0000-4000-8000-000000000084', '2026-12-10', '10000000-0000-4000-8000-000000000084', null,
   'trip/30000000-0000-4000-8000-000000000084/diary/2026-12-10/40000000-0000-4000-8000-000000000084.jpg');
insert into storage.objects(bucket_id, name, metadata, owner_id) values
  ('trip-photos', 'trip/30000000-0000-4000-8000-000000000084/cover/40000000-0000-4000-8000-000000000084.jpg', '{"size":7}', null),
  ('personal-photos', '10000000-0000-4000-8000-000000000084/profile/40000000-0000-4000-8000-000000000084.jpg', '{"size":7}', '10000000-0000-4000-8000-000000000084');

do $$
declare
  job jsonb;
  request jsonb;
  source text := 'data:image/jpeg;base64,/9j/4AD/2Q==';
  target text := 'trip/30000000-0000-4000-8000-000000000084/cover/40000000-0000-4000-8000-000000000084.jpg';
  personal_path text := '10000000-0000-4000-8000-000000000084/profile/40000000-0000-4000-8000-000000000084.jpg';
  member_id uuid := '10000000-0000-4000-8000-000000000084';
begin
  assert not has_function_privilege('authenticated', 'public.travel_photo_migration(jsonb)', 'execute'), 'members cannot read source photos';
  assert has_function_privilege('service_role', 'public.travel_photo_migration(jsonb)', 'execute'), 'service role can migrate';
  select value into strict job from jsonb_array_elements(public.travel_photo_migration('{"action":"batch"}'))
    where value->>'trip' = '30000000-0000-4000-8000-000000000084';
  assert job->>'photo' = source;
  assert public.travel_photo_migration('{"action":"summary"}')->>'missing_references' = '1', 'report storage-only missing files';
  request := (job - 'photo') || jsonb_build_object('action','attach','path',target,'size',7);
  assert public.travel_photo_migration(request || '{"source_sha":"old"}') = '{"saved":false}', 'changed original is skipped';
  assert public.travel_photo_migration(request || '{"action":"failure"}') = '{"saved":true}';
  assert public.travel_photo_migration('{"action":"summary"}')->>'retryable' = '1';
  assert jsonb_array_length(public.travel_photo_migration('{"action":"batch","retry_failed":true}')) = 1;
  assert public.travel_photo_migration(request) = '{"saved":true}';
  assert public.travel_photo_migration(request) = '{"saved":false}', 'already moved entry is skipped';
  assert (select photo = source and photo_path = target from travel_shared.trip_covers
    where trip = '30000000-0000-4000-8000-000000000084'), 'original remains';
  delete from travel_shared.trip_covers where trip = '30000000-0000-4000-8000-000000000084';
  assert public.travel_photo_migration(request) = '{"saved":false}', 'deleted row stays deleted';

  perform set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000084","session_id":"20000000-0000-4000-8000-000000000084","role":"authenticated"}', true);
  request := jsonb_build_object('action','me-migrate','kind','profile','path',personal_path,'size',7,'source_sha',encode(sha256(convert_to(source,'UTF8')),'hex'));
  insert into travel_shared.personal_backups(owner,kind,item,body,rev,saved_at) values
    (member_id,'trips','store','{"profile":{"photo":"another"}}',1,now());
  assert public.travel_photo(request) = '{"saved":false}', 'changed server backup wins';
  update travel_shared.personal_backups set body = jsonb_build_object('profile',jsonb_build_object('photo',source))
    where owner = member_id and kind = 'trips';
  assert public.travel_photo(request)->>'saved' = 'true';
  assert public.travel_photo(request) = '{"saved":false}', 'existing server photo wins';
  perform public.travel_photo('{"action":"me-delete","kind":"profile"}');
  assert public.travel_photo(request) = '{"saved":false}', 'other device cannot restore deleted photo';
end $$;
rollback;
