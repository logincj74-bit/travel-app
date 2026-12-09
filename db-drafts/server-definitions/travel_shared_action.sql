-- Production definition snapshot, read-only export. DO NOT RUN as a migration.
-- Project uuyqhqeautyfveprfjxb; 2026-12-09 KST.

-- public.travel_shared_action(input jsonb)
-- ACL snapshot: {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
CREATE OR REPLACE FUNCTION public.travel_shared_action(input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  action_name text := input->>'action';
  trip_id uuid := (input->>'trip')::uuid;
  room_id uuid;
  archived timestamptz;
  result jsonb;
begin
  if action_name = 'join' then
    select i.trip into trip_id from travel_shared.invites i where i.token=(input->>'token')::uuid;
  end if;
  if trip_id is not null and action_name not in ('list','create') then
    select t.room into room_id from travel_shared.trips t where t.id=trip_id;
    if room_id is not null then
      select g.archived_at into archived from travel_shared.groups g where g.id=room_id for share;
      if archived is not null then raise exception 'trip unavailable' using errcode='42501'; end if;
    end if;
    select t.archived_at into archived from travel_shared.trips t where t.id=trip_id for no key update;
    if archived is not null then raise exception 'trip unavailable' using errcode='42501'; end if;
  end if;
  if action_name in ('expenses','expense-save','expense-delete','expense-claim','expense-paid') then
    return travel_shared.group_expenses_action(input,room_id);
  end if;
  result := travel_shared.travel_shared_with_groups(input);
  if action_name = 'list' then
    return coalesce((select jsonb_agg(e.value || jsonb_build_object('owner',t.owner=auth.uid(),'room',t.room) order by e.ord)
      from jsonb_array_elements(result) with ordinality e(value,ord)
      join travel_shared.trips t on t.id=(e.value->>'id')::uuid
      left join travel_shared.groups g on g.id=t.room
      where t.archived_at is null and g.archived_at is null), '[]'::jsonb);
  end if;
  return result;
end;
$function$;

-- travel_shared.travel_shared_action(input jsonb)
-- ACL snapshot: {postgres=X/postgres}
CREATE OR REPLACE FUNCTION travel_shared.travel_shared_action(input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  member_name text;
  invited_label text;
  multi_invite boolean;
  action text := input->>'action';
  trip_id uuid;
  owner_access boolean;
  room_id uuid;
  token_id uuid;
  day_value date;
  item_row jsonb;
  result jsonb;
begin
  if me is null or octet_length(input::text) > 500000 then raise exception 'access denied' using errcode='42501'; end if;
  if not exists (select 1 from auth.users u where u.id=me and not u.is_anonymous and coalesce(u.email,u.phone) is not null) then
    raise exception 'access denied' using errcode='42501';
  end if;
  member_name := '여행장';
  if action='list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'audience',t.audience) order by t.created_at desc)
      from travel_shared.trips t where (t.room is null and (t.owner=me or exists(select 1 from travel_shared.members m where m.trip=t.id and m.member=me)))
        or (t.room is not null and exists(select 1 from travel_shared.groups g where g.id=t.room and
          (g.owner=me or exists(select 1 from travel_shared.group_members gm where gm.room=g.id and gm.member=me))))), '[]'::jsonb);
  end if;
  if action='create' then
    if jsonb_array_length(input->'items') > 300 then raise exception 'too many items'; end if;
    insert into travel_shared.trips(owner,audience,title) values(me,input->>'audience',trim(input->>'title')) returning id into trip_id;
    for item_row in select value from jsonb_array_elements(input->'items') loop
      insert into travel_shared.items(trip,kind,name,day,at_time,done,edited_by)
      values(trip_id,item_row->>'kind',trim(item_row->>'name'),nullif(item_row->>'day','')::date,nullif(item_row->>'time','')::time,coalesce((item_row->>'done')::boolean,false),member_name);
    end loop;
    return jsonb_build_object('id',trip_id);
  end if;
  if action='join' then
    select i.trip,i.label,i.multi_use into trip_id,invited_label,multi_invite from travel_shared.invites i
    where i.token=(input->>'token')::uuid and i.expires_at>now() for update;
    if trip_id is null then raise exception 'invalid invite' using errcode='42501'; end if;
    if exists(select 1 from travel_shared.trips t where t.id=trip_id and t.owner=me)
       or exists(select 1 from travel_shared.members m where m.trip=trip_id and m.member=me) then
      return jsonb_build_object('id',trip_id,'joined',true);
    end if;
    if multi_invite then
      if not exists(select 1 from auth.sessions s where s.user_id=me and s.id::text=auth.jwt()->>'session_id') then raise exception 'login required' using errcode='42501'; end if;
      select coalesce(nullif(real_name,''),nullif(nickname,''),'회원') into invited_label from travel_shared.directory where account=me;
      invited_label:=left(coalesce(invited_label,'회원'),40);
    end if;
    insert into travel_shared.requests(trip,member,label) values(trip_id,me,invited_label)
    on conflict (trip,member) do update set label=excluded.label,requested_at=now();
    if not multi_invite then delete from travel_shared.invites where token=(input->>'token')::uuid; end if;
    return jsonb_build_object('id',trip_id,'joined',false);
  end if;
  trip_id := (input->>'trip')::uuid;
  select t.owner=me,t.room into owner_access,room_id from travel_shared.trips t where t.id=trip_id for no key update;
  if owner_access is null then raise exception 'access denied' using errcode='42501'; end if;
  if room_id is not null then
    select case when g.owner=me then g.owner_label else gm.label end into member_name
    from travel_shared.groups g left join travel_shared.group_members gm on gm.room=g.id and gm.member=me
    where g.id=room_id and g.archived_at is null;
  elsif not owner_access then
    select m.label into member_name from travel_shared.members m where m.trip=trip_id and m.member=me;
  end if;
  if member_name is null then raise exception 'access denied' using errcode='42501'; end if;
  if action='get' then
    day_value := (input->>'day')::date;
    return (select jsonb_build_object('title',t.title,'audience',t.audience,'owner',owner_access,
      'items',coalesce((select jsonb_agg(to_jsonb(i)-'trip'-'place_request' order by i.day,i.at_time,i.id) from travel_shared.items i where i.trip=t.id),'[]'::jsonb),
      'lines',coalesce((select jsonb_agg(jsonb_build_object('name',n.author,'line',n.line,'mine',n.member=me) order by n.created_at,n.member) from travel_shared.notes n where n.trip=t.id and n.day=day_value),'[]'::jsonb),
      'photo',(select p.photo from travel_shared.photos p where p.trip=t.id and p.day=day_value),
      'members',case when owner_access then coalesce((select jsonb_agg(jsonb_build_object('id',m.member,'label',m.label)) from travel_shared.members m where m.trip=t.id),'[]'::jsonb) else '[]'::jsonb end,
      'requests',case when owner_access then coalesce((select jsonb_agg(jsonb_build_object('id',r.member,'label',r.label,'requested_at',r.requested_at)) from travel_shared.requests r where r.trip=t.id),'[]'::jsonb) else '[]'::jsonb end,
      'invites',case when owner_access then coalesce((select jsonb_agg(i.label) from travel_shared.invites i where i.trip=t.id and i.expires_at>now()),'[]'::jsonb) else '[]'::jsonb end)
      from travel_shared.trips t where t.id=trip_id);
  end if;
  if action in ('invite','revoke','remove','approve','decline') and not owner_access then raise exception 'access denied' using errcode='42501'; end if;
  if action='invite' then
    if char_length(trim(input->>'label')) not between 1 and 40 then raise exception 'invalid label'; end if;
    insert into travel_shared.invites(trip,label,multi_use) values(trip_id,trim(input->>'label'),coalesce(input->'multi_use'='true'::jsonb,false))
    on conflict(trip,label) do update set token=gen_random_uuid(),expires_at=now()+interval '48 hours',multi_use=excluded.multi_use returning token into token_id;
    return jsonb_build_object('token',token_id);
  elsif action='revoke' then
    delete from travel_shared.invites where trip=trip_id and label=input->>'label';
  elsif action in ('approve','decline') then
    if action='approve' then
      insert into travel_shared.members(trip,member,label)
      select r.trip,r.member,r.label from travel_shared.requests r where r.trip=trip_id and r.member=(input->>'member')::uuid
      on conflict(trip,member) do nothing;
    end if;
    delete from travel_shared.requests where trip=trip_id and member=(input->>'member')::uuid;
  elsif action='remove' then
    delete from travel_shared.members where trip=trip_id and member=(input->>'member')::uuid;
  elsif action='add' then
    insert into travel_shared.items(trip,kind,name,day,at_time,edited_by)
    values(trip_id,input->>'kind',trim(input->>'name'),nullif(input->>'day','')::date,nullif(input->>'time','')::time,member_name);
  elsif action='place-add' then
    if not exists(select 1 from travel_shared.trips t where t.id=trip_id and t.room=(input->>'source_room')::uuid) then
      raise exception 'trip unavailable' using errcode='42501';
    end if;
    if nullif(input->>'day','') is null or nullif(input->>'request_id','') is null
      or nullif(input->>'place_url','') is null then raise exception 'incomplete place' using errcode='22023'; end if;
    insert into travel_shared.items(trip,kind,name,day,at_time,edited_by,place_url,place_address,place_request)
    values(trip_id,'plan',trim(input->>'name'),(input->>'day')::date,nullif(input->>'time','')::time,
      member_name,input->>'place_url',nullif(trim(input->>'place_address'),''),(input->>'request_id')::uuid)
    on conflict(trip,place_request) do nothing;
  elsif action='edit' then
    update travel_shared.items set name=trim(input->>'name'),day=nullif(input->>'day','')::date,at_time=nullif(input->>'time','')::time,
      done=coalesce((input->>'done')::boolean,false),version=version+1,edited_by=member_name
    where trip=trip_id and id=(input->>'id')::uuid and version=(input->>'version')::int;
    if not found then raise exception 'version conflict' using errcode='40001'; end if;
  elsif action='line' then
    day_value := (input->>'day')::date;
    if not exists(select 1 from travel_shared.notes n where n.trip=trip_id and n.day=day_value and n.member=me)
       and (select count(*) from travel_shared.notes n where n.trip=trip_id and n.day=day_value) >= 3
    then raise exception 'three lines full'; end if;
    insert into travel_shared.notes(trip,day,member,author,line) values(trip_id,day_value,me,member_name,trim(input->>'line'))
    on conflict(trip,day,member) do update set line=excluded.line;
  elsif action='photo' then
    insert into travel_shared.photos(trip,day,member,photo) values(trip_id,(input->>'day')::date,me,input->>'photo')
    on conflict(trip,day) do update set photo=excluded.photo,member=excluded.member
    where travel_shared.photos.member=me or owner_access;
    if not found then raise exception 'photo already set'; end if;
  else
    raise exception 'unsupported action';
  end if;
  return coalesce(result,'{}'::jsonb);
end;
$function$;
