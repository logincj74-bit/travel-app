-- Production definition snapshot, read-only export. DO NOT RUN as a migration.
-- Project uuyqhqeautyfveprfjxb; 2026-12-09 KST.

-- public.travel_collection_action(input jsonb)
-- ACL snapshot: {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
CREATE OR REPLACE FUNCTION public.travel_collection_action(input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  action_name text := input->>'action';
  kind text := input->>'kind';
  item_id uuid := (input->>'id')::uuid;
  selected_title text := trim(input->>'title');
  room_id uuid;
  archived timestamptz;
  ids uuid[];
  affected integer;
begin
  if me is null or input is null or octet_length(input::text)>16000 or not exists (
    select 1 from auth.users u join auth.sessions s on s.user_id=u.id
    where u.id=me and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id'
  ) then raise exception 'login required' using errcode='42501'; end if;
  if kind is null or kind not in ('group','trip') then raise exception 'invalid kind' using errcode='22023'; end if;

  if action_name='trash' then
    if kind='group' then
      return coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'title',g.title) order by g.archived_at desc)
        from travel_shared.groups g where g.owner=me and g.archived_at is not null),'[]'::jsonb);
    end if;
    return coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title) order by t.archived_at desc)
      from travel_shared.trips t left join travel_shared.groups g on g.id=t.room
      where t.owner=me and t.archived_at is not null and g.archived_at is null),'[]'::jsonb);
  end if;

  if action_name='purge' then
    if jsonb_typeof(input->'ids') is distinct from 'array' then raise exception 'invalid selection' using errcode='22023'; end if;
    select array_agg(distinct value::uuid) into ids from jsonb_array_elements_text(input->'ids');
    if coalesce(cardinality(ids),0)=0 then raise exception 'empty selection' using errcode='22023'; end if;
    if kind='group' then
      delete from travel_shared.groups where owner=me and archived_at is not null and id=any(ids);
    else
      delete from travel_shared.trips t where t.owner=me and t.archived_at is not null and t.id=any(ids)
        and not exists (select 1 from travel_shared.groups g where g.id=t.room and g.archived_at is not null);
    end if;
    get diagnostics affected = row_count;
    if affected<>cardinality(ids) then raise exception 'selection changed' using errcode='42501'; end if;
    return jsonb_build_object('count',affected);
  end if;

  if action_name='leave' then
    if kind='group' then
      return public.travel_group_action(jsonb_build_object('action','leave','room',item_id));
    end if;
    perform 1 from travel_shared.trips t where t.id=item_id and t.room is null
      and t.owner<>me and t.archived_at is null for no key update;
    if not found then raise exception 'trip unavailable' using errcode='42501'; end if;
    delete from travel_shared.members where trip=item_id and member=me;
    if not found then raise exception 'access denied' using errcode='42501'; end if;
    return '{}'::jsonb;
  end if;

  if action_name is null or action_name not in ('move','restore','rename') then
    raise exception 'unsupported action' using errcode='22023';
  end if;
  if action_name='rename' and (selected_title is null or
    char_length(selected_title) not between 1 and (case kind when 'group' then 80 else 100 end))
    then raise exception 'invalid title' using errcode='22023'; end if;

  if kind='group' then
    select g.archived_at into archived from travel_shared.groups g where g.id=item_id and g.owner=me for update;
  else
    select t.room into room_id from travel_shared.trips t where t.id=item_id and t.owner=me;
    if room_id is not null then
      perform 1 from travel_shared.groups g where g.id=room_id and g.archived_at is null for share;
      if not found then raise exception 'group unavailable' using errcode='42501'; end if;
    end if;
    select t.archived_at into archived from travel_shared.trips t where t.id=item_id and t.owner=me for update;
  end if;
  if not found or (archived is not null) <> (action_name='restore') then
    raise exception 'item unavailable' using errcode='42501';
  end if;

  if kind='group' then
    update travel_shared.groups set
      archived_at=case when action_name='move' then now() else null end,
      title=case when action_name='rename' then selected_title else title end
    where id=item_id and owner=me;
  else
    update travel_shared.trips set
      archived_at=case when action_name='move' then now() else null end,
      title=case when action_name='rename' then selected_title else title end
    where id=item_id and owner=me;
  end if;
  return '{}'::jsonb;
end;
$function$;
