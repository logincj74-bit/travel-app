-- Production definition snapshot, read-only export. DO NOT RUN as a migration.
-- Project uuyqhqeautyfveprfjxb; 2026-12-09 KST.

-- public.travel_group_action(input jsonb)
-- ACL snapshot: {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
CREATE OR REPLACE FUNCTION public.travel_group_action(input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  action_name text := input->>'action';
  room_id uuid := (input->>'room')::uuid;
  archived timestamptz;
  result jsonb;
begin
  if action_name = 'join' then
    select i.room into room_id from travel_shared.group_invites i where i.token=(input->>'token')::uuid;
  end if;
  if room_id is not null and action_name not in ('list','create') then
    if action_name in ('detail','messages','message-visibility') then
      select g.archived_at into archived from travel_shared.groups g where g.id=room_id for share;
    else
      select g.archived_at into archived from travel_shared.groups g where g.id=room_id for update;
    end if;
    if archived is not null then raise exception 'group unavailable' using errcode='42501'; end if;
  end if;

  result := travel_shared.travel_group_action(input);
  if action_name = 'list' then
    return result || jsonb_build_object(
      'rooms', coalesce((select jsonb_agg(e.value order by e.ord)
        from jsonb_array_elements(result->'rooms') with ordinality e(value,ord)
        join travel_shared.groups g on g.id=(e.value->>'id')::uuid where g.archived_at is null), '[]'::jsonb),
      'pending', coalesce((select jsonb_agg(jsonb_build_object('title',g.title) order by r.requested_at desc)
        from travel_shared.group_requests r join travel_shared.groups g on g.id=r.room
        where r.member=auth.uid() and g.archived_at is null), '[]'::jsonb));
  elsif action_name = 'detail' then
    return result || jsonb_build_object('trips', coalesce((select jsonb_agg(e.value order by e.ord)
      from jsonb_array_elements(result->'trips') with ordinality e(value,ord)
      join travel_shared.trips t on t.id=(e.value->>'id')::uuid where t.archived_at is null), '[]'::jsonb));
  end if;
  return result;
end;
$function$;

-- travel_shared.travel_group_action(input jsonb)
-- ACL snapshot: {postgres=X/postgres}
CREATE OR REPLACE FUNCTION travel_shared.travel_group_action(input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  action_name text := input->>'action';
  room_id uuid := (input->>'room')::uuid;
  reply_id bigint := nullif(input->>'reply_to','')::bigint;
  target_id uuid := (input->>'member')::uuid;
  invite_id uuid;
  invite_label text;
  multi_invite boolean;
  new_trip_id uuid;
  room_row travel_shared.groups;
  is_owner boolean;
  my_label text;
  selected_title text := trim(input->>'title');
  selected_label text := trim(input->>'label');
  message_body text := trim(input->>'body', E' \n\r\t');
  before_id bigint := (input->>'before')::bigint;
  after_id bigint := (input->>'after')::bigint;
  message_id bigint := (input->>'message_id')::bigint;
begin
  if me is null or input is null or octet_length(input::text) > 12000 or not exists (
    select 1 from auth.users u join auth.sessions s on s.user_id = u.id
    where u.id = me and not u.is_anonymous and s.id::text = (auth.jwt()->>'session_id')
  ) then raise exception 'login required' using errcode = '42501'; end if;

  if action_name = 'list' then
    return jsonb_build_object(
      'rooms', coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'title',g.title,'owner',g.owner=me) order by g.created_at desc)
        from travel_shared.groups g left join travel_shared.group_members m on m.room=g.id and m.member=me
        where g.owner=me or m.member is not null), '[]'::jsonb),
      'pending', coalesce((select jsonb_agg(jsonb_build_object('title',g.title) order by r.requested_at desc)
        from travel_shared.group_requests r join travel_shared.groups g on g.id=r.room where r.member=me), '[]'::jsonb)
    );
  end if;
  if action_name = 'create' then
    insert into travel_shared.groups(owner,title,owner_label) values (me,selected_title,selected_label)
      returning id into room_id;
    return jsonb_build_object('id',room_id);
  end if;
  if action_name = 'join' then
    invite_id := (input->>'token')::uuid;
    select i.room into room_id from travel_shared.group_invites i where i.token=invite_id;
    perform 1 from travel_shared.groups where id=room_id for update;
    select i.label,i.multi_use into invite_label,multi_invite from travel_shared.group_invites i
      where i.token=invite_id and i.room=room_id and i.expires_at>now() for update;
    if invite_label is null then raise exception 'invalid invite' using errcode = '42501'; end if;
    if exists(select 1 from travel_shared.groups where id=room_id and owner=me)
       or exists(select 1 from travel_shared.group_members where room=room_id and member=me) then
      return jsonb_build_object('id',room_id,'joined',true);
    end if;
    if multi_invite then
      select coalesce(nullif(real_name,''),nullif(nickname,''),'회원') into invite_label from travel_shared.directory where account=me;
      invite_label:=left(coalesce(invite_label,'회원'),40);
    end if;
    insert into travel_shared.group_requests(room,member,label) values (room_id,me,invite_label)
      on conflict(room,member) do update set label=excluded.label,requested_at=now();
    if not multi_invite then delete from travel_shared.group_invites where token=invite_id; end if;
    return jsonb_build_object('joined',false);
  end if;

  if action_name in ('detail','messages','message-visibility') then
    select * into room_row from travel_shared.groups where id=room_id;
  else
    select * into room_row from travel_shared.groups where id=room_id for update;
  end if;
  is_owner := room_row.owner = me;
  if is_owner then
    my_label := room_row.owner_label;
  else
    select label into my_label from travel_shared.group_members where room=room_id and member=me;
  end if;
  if my_label is null then raise exception 'access denied' using errcode = '42501'; end if;

  if action_name = 'detail' then
    return jsonb_build_object('title',room_row.title,'owner',is_owner,
      'can_create_trip',not exists(select 1 from travel_shared.member_permissions where account=me and not can_create),
      'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.member,'label',m.label) order by m.label)
        from travel_shared.group_members m where m.room=room_id),'[]'::jsonb),
      'owner_label',room_row.owner_label,
      'trips',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title) order by t.created_at desc)
        from travel_shared.trips t where t.room=room_id),'[]'::jsonb),
      'requests',case when is_owner then coalesce((select jsonb_agg(jsonb_build_object('id',r.member,'label',r.label) order by r.requested_at)
        from travel_shared.group_requests r where r.room=room_id),'[]'::jsonb) else '[]'::jsonb end,
      'invites',case when is_owner then coalesce((select jsonb_agg(jsonb_build_object('id',i.token,'label',i.label) order by i.label)
        from travel_shared.group_invites i where i.room=room_id and i.expires_at>now()),'[]'::jsonb) else '[]'::jsonb end);
  end if;
  if action_name = 'message-visibility' then
    if jsonb_typeof(input->'ids') is distinct from 'array' or jsonb_array_length(input->'ids')>250 then
      raise exception 'invalid message selection' using errcode='22023';
    end if;
    return coalesce((select jsonb_agg(ids.value::bigint)
      from jsonb_array_elements_text(input->'ids') ids(value)
      where not exists (
        select 1 from travel_shared.group_messages m
        where m.id=ids.value::bigint and m.room=room_id and m.deleted_at is null
          and not exists(select 1 from travel_shared.group_message_hides h where h.message_id=m.id and h.member=me)
      )), '[]'::jsonb);
  end if;
  if action_name in ('message-delete-mine','message-delete-all') then
    if not exists(select 1 from travel_shared.group_messages m
      where m.id=message_id and m.room=room_id and m.author=me) then
      raise exception 'message unavailable' using errcode='42501';
    end if;
    if action_name = 'message-delete-mine' then
      insert into travel_shared.group_message_hides(message_id,member) values(message_id,me)
        on conflict on constraint group_message_hides_pkey do nothing;
    else
      update travel_shared.group_messages m set deleted_at=now(),body='삭제된 메시지',reply_to=null
        where m.id=message_id and m.deleted_at is null;
      delete from travel_shared.push_jobs j where j.message_id=(input->>'message_id')::bigint;
      delete from travel_shared.group_message_receipts r where r.message_id=(input->>'message_id')::bigint;
    end if;
    return '{}'::jsonb;
  end if;
  if action_name = 'messages' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'label',m.author_label,'body',m.body,
      'mine',coalesce(m.author=me,false),'at',m.created_at,'reply',
      case when q.id is not null then jsonb_build_object('id',q.id,'label',q.author_label,'body',q.body) end) order by m.id)
      from (select id,author_label,author,body,created_at,reply_to from travel_shared.group_messages
        where room=room_id and deleted_at is null
          and not exists(select 1 from travel_shared.group_message_hides h where h.message_id=group_messages.id and h.member=me)
          and (before_id is null or id < before_id) and (after_id is null or id > after_id)
        order by case when after_id is not null then id end asc, id desc limit 40) m left join travel_shared.group_messages q on q.id=m.reply_to and q.room=room_id
          and q.deleted_at is null
          and not exists(select 1 from travel_shared.group_message_hides h where h.message_id=q.id and h.member=me)),'[]'::jsonb);
  end if;
  if action_name = 'send' then
    if reply_id is not null and not exists (
      select 1 from travel_shared.group_messages m where m.id=reply_id and m.room=room_id and m.deleted_at is null
        and not exists(select 1 from travel_shared.group_message_hides h where h.message_id=m.id and h.member=me)
    ) then raise exception 'reply unavailable' using errcode='22023'; end if;
    insert into travel_shared.group_messages(room,author,author_label,client_message_id,body,reply_to)
      values(room_id,me,my_label,(input->>'client_message_id')::uuid,message_body,reply_id)
      on conflict(room,author,client_message_id) do nothing;
    return '{}'::jsonb;
  end if;
  if action_name = 'trip' then
    if exists(select 1 from travel_shared.member_permissions where account=me and not can_create) then
      raise exception 'shared trip creation disabled' using errcode = '42501';
    end if;
    insert into travel_shared.trips(owner,audience,title,room)
      values(room_row.owner,input->>'audience',selected_title,room_id) returning id into new_trip_id;
    insert into travel_shared.members(trip,member,label)
      select new_trip_id,member,label from travel_shared.group_members where room=room_id;
    return jsonb_build_object('id',new_trip_id);
  end if;
  if action_name = 'leave' and not is_owner then
    target_id := me;
  elsif not is_owner then
    raise exception 'owner only' using errcode = '42501';
  end if;

  case action_name
    when 'rename' then update travel_shared.groups set title=selected_title where id=room_id;
    when 'invite' then
      insert into travel_shared.group_invites(room,label,multi_use) values(room_id,selected_label,coalesce(input->'multi_use'='true'::jsonb,false))
        on conflict(room,label) do update set token=gen_random_uuid(),expires_at=now()+interval '48 hours',multi_use=excluded.multi_use
        returning token into invite_id;
      return jsonb_build_object('token',invite_id);
    when 'revoke' then
      delete from travel_shared.group_invites where room=room_id and token=(input->>'token')::uuid;
    when 'approve' then
      insert into travel_shared.group_members(room,member,label)
        select room,member,label from travel_shared.group_requests where room=room_id and member=target_id
        on conflict(room,member) do nothing returning label into invite_label;
      if invite_label is not null then
        insert into travel_shared.members(trip,member,label)
          select id,target_id,invite_label from travel_shared.trips where room=room_id
          on conflict(trip,member) do nothing;
      end if;
      delete from travel_shared.group_requests where room=room_id and member=target_id;
    when 'decline' then
      delete from travel_shared.group_requests where room=room_id and member=target_id;
    when 'remove', 'leave' then
      if target_id is null or target_id=room_row.owner then
        raise exception 'invalid member' using errcode = '22023';
      end if;
      delete from travel_shared.group_members where room=room_id and member=target_id;
      delete from travel_shared.members m using travel_shared.trips t
        where m.trip=t.id and t.room=room_id and m.member=target_id;
    else raise exception 'unknown action' using errcode = '22023';
  end case;
  return '{}'::jsonb;
end;
$function$;
