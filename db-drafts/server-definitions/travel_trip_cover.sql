-- Production definition snapshot, read-only export. DO NOT RUN as a migration.
-- Project uuyqhqeautyfveprfjxb; 2026-12-09 KST.

-- public.travel_trip_cover(input jsonb)
-- ACL snapshot: {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
CREATE OR REPLACE FUNCTION public.travel_trip_cover(input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid:=auth.uid(); tid uuid:=(input->>'trip')::uuid; act text:=input->>'action'; owner_id uuid; image text; stamp timestamptz;
begin
 if me is null or not exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id where s.user_id=me and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id') then raise exception 'access denied' using errcode='42501'; end if;
 select case when t.room is null then t.owner else g.owner end into owner_id
 from travel_shared.trips t left join travel_shared.groups g on g.id=t.room
 where t.id=tid and t.archived_at is null and g.archived_at is null
 and (case when t.room is null then t.owner=me or exists(select 1 from travel_shared.members m where m.trip=t.id and m.member=me) else g.owner=me or exists(select 1 from travel_shared.group_members m where m.room=g.id and m.member=me) end)
 for update of t;
 if not found then raise exception 'access denied' using errcode='42501';end if;
 if act is distinct from 'get' then
 if owner_id is distinct from me then raise exception 'owner only' using errcode='42501';end if;
 if act='save' then
 image:=input->>'photo';
 if image is null or length(image)>1000000 or image !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then raise exception 'invalid photo' using errcode='22023';end if;
 insert into travel_shared.trip_covers(trip,photo) values(tid,image) on conflict(trip) do update set photo=excluded.photo,updated_at=now();
 elsif act='delete' then delete from travel_shared.trip_covers where trip=tid;
 else raise exception 'invalid action' using errcode='22023';end if;
 end if;
 select c.photo,c.updated_at into image,stamp from travel_shared.trip_covers c where c.trip=tid;
 return jsonb_build_object('photo',image,'updated_at',stamp,'owner',owner_id=me);
end;$function$;
