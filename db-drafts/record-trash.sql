create table travel_shared.record_trash (
 id uuid primary key default gen_random_uuid(),
 trip uuid not null references travel_shared.trips(id) on delete cascade,
 kind text not null check(kind in ('item','expense')),
 payload jsonb not null,
 removed_by uuid not null,
 removed_at timestamptz not null default now()
);
alter table travel_shared.record_trash enable row level security;
revoke all on travel_shared.record_trash from public,anon,authenticated;
create or replace function public.travel_record_trash(input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid(); tid uuid:=(input->>'trip')::uuid; act text:=input->>'action';
 rid uuid:=(input->>'id')::uuid; ver int:=(input->>'version')::int;
 room_id uuid; owner_id uuid; payload jsonb; entry travel_shared.record_trash; ids uuid[];
begin
 if me is null or not exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id where s.user_id=me and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id') then raise exception 'access denied' using errcode='42501'; end if;
 select t.room,case when t.room is null then t.owner else g.owner end into room_id,owner_id
 from travel_shared.trips t left join travel_shared.groups g on g.id=t.room
 where t.id=tid and t.archived_at is null and g.archived_at is null and
 (case when t.room is null then t.owner=me or exists(select 1 from travel_shared.members m where m.trip=t.id and m.member=me)
 else g.owner=me or exists(select 1 from travel_shared.group_members m where m.room=g.id and m.member=me) end);
 if not found then raise exception 'access denied' using errcode='42501'; end if;
 perform 1 from travel_shared.trips where id=tid for no key update;
 if act='list' then return jsonb_build_object('owner',owner_id=me,'rows',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'title',coalesce(r.payload->>'name',r.payload->>'title'),'removed_at',r.removed_at) order by r.removed_at desc) from travel_shared.record_trash r where r.trip=tid),'[]'::jsonb)); end if;
 if act in ('item-trash','expense-trash') then
  if act='item-trash' then delete from travel_shared.items i where i.trip=tid and i.id=rid and i.version=ver returning to_jsonb(i) into payload;
  else delete from travel_shared.group_trip_expenses e where e.trip=tid and e.id=rid and e.version=ver returning to_jsonb(e) into payload; end if;
  if payload is null then raise exception 'version conflict' using errcode='40001'; end if;
  insert into travel_shared.record_trash(trip,kind,payload,removed_by) values(tid,case when act='item-trash' then 'item' else 'expense' end,payload,me);
 elsif act in ('restore','purge') then
  if act='purge' and owner_id<>me then raise exception 'access denied' using errcode='42501'; end if;
  if jsonb_typeof(input->'ids') is distinct from 'array' or jsonb_array_length(input->'ids') not between 1 and 200 then raise exception 'invalid selection' using errcode='22023'; end if;
  select array_agg(distinct x::uuid) into ids from jsonb_array_elements_text(input->'ids') x;
  if (select count(*) from travel_shared.record_trash r where r.trip=tid and r.id=any(ids))<>cardinality(ids) then raise exception 'invalid selection' using errcode='42501'; end if;
  for entry in select * from travel_shared.record_trash r where r.trip=tid and r.id=any(ids) for update loop
   if act='restore' then
    payload:=entry.payload||jsonb_build_object('version',(entry.payload->>'version')::int+1);
    if entry.kind='item' then insert into travel_shared.items select (jsonb_populate_record(null::travel_shared.items,payload)).*;
    else insert into travel_shared.group_trip_expenses select (jsonb_populate_record(null::travel_shared.group_trip_expenses,payload)).*; end if;
   end if;
   delete from travel_shared.record_trash where id=entry.id;
  end loop;
 else raise exception 'invalid action' using errcode='22023'; end if;
 if room_id is not null then perform travel_shared.enqueue_group_push(room_id,me,null::bigint); end if;
 return '{}'::jsonb;
end; $$;
revoke all on function public.travel_record_trash(jsonb) from public,anon,authenticated;
grant execute on function public.travel_record_trash(jsonb) to authenticated;
