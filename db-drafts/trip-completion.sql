alter table travel_shared.trips add column if not exists completed_at timestamptz, add column if not exists planned_end date;
create or replace function public.travel_trip_completion(input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); tid uuid:=(input->>'trip')::uuid; act text:=input->>'action'; t travel_shared.trips; owner_id uuid; end_date date;
begin
 if me is null or not exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id where s.user_id=me and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id') then raise exception 'access denied' using errcode='42501';end if;
 if act='list' then
 return coalesce((select jsonb_object_agg(x.id,jsonb_build_object('completed_at',x.completed_at,'planned_end',x.planned_end)) from travel_shared.trips x left join travel_shared.groups g on g.id=x.room where x.archived_at is null and g.archived_at is null and (case when x.room is null then x.owner=me or exists(select 1 from travel_shared.members m where m.trip=x.id and m.member=me) else g.owner=me or exists(select 1 from travel_shared.group_members m where m.room=g.id and m.member=me) end)),'{}'::jsonb);
 end if;
 select x.* into t from travel_shared.trips x left join travel_shared.groups g on g.id=x.room where x.id=tid and x.archived_at is null and g.archived_at is null and (case when x.room is null then x.owner=me or exists(select 1 from travel_shared.members m where m.trip=x.id and m.member=me) else g.owner=me or exists(select 1 from travel_shared.group_members m where m.room=g.id and m.member=me) end) for update of x;
 if not found then raise exception 'access denied' using errcode='42501';end if;
 owner_id:=t.owner;
 if t.room is not null then select g.owner into owner_id from travel_shared.groups g where g.id=t.room;end if;
 if act='get' then
 if t.completed_at is null and t.planned_end is not null and t.planned_end < (now() at time zone 'Asia/Seoul')::date then update travel_shared.trips set completed_at=now() where id=tid returning * into t;end if;
 else
 if owner_id is distinct from me then raise exception 'owner only' using errcode='42501';end if;
 if act='finish' then update travel_shared.trips set completed_at=coalesce(completed_at,now()) where id=tid returning * into t;
 elsif act='reopen' then update travel_shared.trips set completed_at=null,planned_end=null where id=tid returning * into t;
 elsif act='end-date' then end_date:=nullif(input->>'end','')::date;update travel_shared.trips set planned_end=end_date where id=tid returning * into t;
 else raise exception 'invalid action' using errcode='22023';end if;
 end if;
 return jsonb_build_object('completed_at',t.completed_at,'planned_end',t.planned_end,'owner',owner_id=me);
end;$$;
revoke all on function public.travel_trip_completion(jsonb) from public,anon,authenticated;
grant execute on function public.travel_trip_completion(jsonb) to authenticated;