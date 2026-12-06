-- Create the default workspace only when a group has never had a trip.
-- Lock the room to serialize concurrent first opens; preserve existing/archived records.
create or replace function public.travel_group_workspace(room_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid();
 g travel_shared.groups;
 tid uuid;
begin
 if me is null or not exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id where s.user_id=me and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id') then raise exception 'access denied' using errcode='42501'; end if;
 select * into g from travel_shared.groups x where x.id=room_id and x.archived_at is null for update;
 if not found or not (g.owner=me or exists(select 1 from travel_shared.group_members m where m.room=g.id and m.member=me)) then raise exception 'access denied' using errcode='42501'; end if;
 select t.id into tid from travel_shared.trips t where t.room=g.id and t.archived_at is null order by t.created_at desc,t.id limit 1;
 if tid is not null then return jsonb_build_object('id',tid,'status','ready'); end if;
 if exists(select 1 from travel_shared.trips t where t.room=g.id) then return jsonb_build_object('status','archived'); end if;
 if exists(select 1 from travel_shared.member_permissions p where p.account=g.owner and not p.can_create) then return jsonb_build_object('status','restricted'); end if;
 insert into travel_shared.trips(owner,audience,title,room) values(g.owner,'friends',g.title,g.id) returning id into tid;
 insert into travel_shared.members(trip,member,label) select tid,m.member,m.label from travel_shared.group_members m where m.room=g.id on conflict(trip,member) do nothing;
 return jsonb_build_object('id',tid,'status','ready');
end; $$;
revoke all on function public.travel_group_workspace(uuid) from public,anon,authenticated;
grant execute on function public.travel_group_workspace(uuid) to authenticated;
