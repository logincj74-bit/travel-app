alter table travel_shared.groups add column if not exists completed_at timestamptz, add column if not exists reopened_at timestamptz;
create or replace function public.travel_group_completion(input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); rid uuid:=(input->>'room')::uuid; act text:=input->>'action'; g travel_shared.groups; result jsonb:='{}'; stamp timestamptz; auto_done boolean;
begin
 if me is null or not exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id where s.user_id=me and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id') then raise exception 'access denied' using errcode='42501';end if;
 if act not in ('list','get','finish','reopen') or act is null then raise exception 'invalid action';end if;
 for g in select x.* from travel_shared.groups x where x.archived_at is null and (act='list' or x.id=rid) and (x.owner=me or exists(select 1 from travel_shared.group_members m where m.room=x.id and m.member=me)) order by x.id for update of x loop
   stamp:=g.completed_at;
   if act in ('finish','reopen') then
     if g.owner is distinct from me then raise exception 'owner only' using errcode='42501';end if;
     if act='finish' and stamp is null then
       update travel_shared.groups set completed_at=now(),reopened_at=null where id=g.id returning completed_at into stamp;
     elsif act='reopen' and stamp is not null then
       update travel_shared.groups set completed_at=null,reopened_at=now() where id=g.id; stamp:=null;
     end if;
   elsif stamp is null then
     select exists(select 1 from travel_shared.trips t where t.room=g.id and t.archived_at is null) and not exists(select 1 from travel_shared.trips t where t.room=g.id and t.archived_at is null and not (t.completed_at is not null or coalesce(t.planned_end<(now() at time zone 'Asia/Seoul')::date,false))) and (g.reopened_at is null or exists(select 1 from travel_shared.trips t where t.room=g.id and t.archived_at is null and (t.completed_at>g.reopened_at or t.planned_end>(g.reopened_at at time zone 'Asia/Seoul')::date))) into auto_done;
     if auto_done then update travel_shared.groups set completed_at=now() where id=g.id returning completed_at into stamp;end if;
   end if;
   if stamp is distinct from g.completed_at then perform travel_shared.enqueue_group_push(g.id,me,null::bigint);end if;
   result:=result||jsonb_build_object(g.id,jsonb_build_object('completed_at',stamp,'owner',g.owner=me));
 end loop;
 if act='list' then return result;end if;
 if not result ? rid::text then raise exception 'access denied' using errcode='42501';end if;
 return result->rid::text;
end;$$;
revoke all on function public.travel_group_completion(jsonb) from public,anon,authenticated;
grant execute on function public.travel_group_completion(jsonb) to authenticated;