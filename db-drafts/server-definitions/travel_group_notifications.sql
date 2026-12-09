-- Production definition snapshot, read-only export. DO NOT RUN as a migration.
-- Project uuyqhqeautyfveprfjxb; 2026-12-09 KST.

-- public.travel_group_notifications(input jsonb)
-- ACL snapshot: {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
CREATE OR REPLACE FUNCTION public.travel_group_notifications(input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  room_id uuid := (input->>'room')::uuid;
  action_name text := input->>'action';
  device_endpoint text := input->>'endpoint';
  mute_seconds text := input->>'seconds';
  visible_ids bigint[];
  recent_ids bigint[];
  setting timestamptz;
begin
  if me is null or input is null or octet_length(input::text)>16000 or not exists (
    select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.user_id=me and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id'
  ) then raise exception 'login required' using errcode='42501'; end if;

  if action_name='unregister' then
    delete from travel_shared.push_devices where member=me and endpoint=device_endpoint;
    return '{}'::jsonb;
  end if;

  if (room_id is not null or action_name not in ('register','state')) and not exists(select 1 from travel_shared.groups g where g.id=room_id and g.archived_at is null
    and (g.owner=me or exists(select 1 from travel_shared.group_members m where m.room=g.id and m.member=me))
  ) then raise exception 'room unavailable' using errcode='42501'; end if;

  if action_name='chat-presence' then
    if input->>'view' is null then raise exception 'view required' using errcode='22023'; end if;
    if input->>'active' = 'true' then
      update travel_shared.push_devices
        set chat_room=room_id, chat_view=(input->>'view')::uuid, chat_until=clock_timestamp()+interval '13 seconds'
        where member=me and endpoint=device_endpoint;
    else
      update travel_shared.push_devices
        set chat_room=null, chat_view=null, chat_until=null
        where member=me and endpoint=device_endpoint and chat_view=(input->>'view')::uuid;
    end if;
    return '{}'::jsonb;
  elsif action_name='register' then
    if device_endpoint is null or device_endpoint !~
      '^https://(([a-z0-9-]+\.)*web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[^[:space:]]+$'
      then raise exception 'unsupported push endpoint' using errcode='22023'; end if;
    perform 1 from auth.users where id=me for no key update;
    if (select count(*) from travel_shared.push_devices where member=me)>=12 and
      not exists(select 1 from travel_shared.push_devices where endpoint=device_endpoint and member=me)
      then raise exception 'device limit reached' using errcode='22023'; end if;
    insert into travel_shared.push_devices(member,endpoint,auth_key,dh_key)
      values(me,device_endpoint,input->>'auth',input->>'p256dh')
      on conflict(endpoint) do update set auth_key=excluded.auth_key,dh_key=excluded.dh_key
      where travel_shared.push_devices.member=me;
    if not found then raise exception 'device already registered' using errcode='42501'; end if;
    delete from travel_shared.group_mutes where room=room_id and member=me;
  elsif action_name='mute' then
    if mute_seconds='0' then
      delete from travel_shared.group_mutes where room=room_id and member=me;
    elsif mute_seconds in ('1800','3600','28800','86400','off') then
      setting := case when mute_seconds='off' then 'infinity'::timestamptz else now()+make_interval(secs=>mute_seconds::integer) end;
      insert into travel_shared.group_mutes(room,member,until_at) values(room_id,me,setting)
        on conflict(room,member) do update set until_at=excluded.until_at;
    else raise exception 'invalid time' using errcode='22023'; end if;
  elsif action_name='receipts' then
    if jsonb_typeof(input->'visible') is distinct from 'array' or jsonb_typeof(input->'recent') is distinct from 'array'
      or jsonb_array_length(input->'visible')>120 or jsonb_array_length(input->'recent')>240
      then raise exception 'invalid selection' using errcode='22023'; end if;
    select array_agg(value::bigint) into visible_ids from jsonb_array_elements_text(input->'visible');
    select array_agg(value::bigint) into recent_ids from jsonb_array_elements_text(input->'recent');
    update travel_shared.group_message_receipts r set read_at=now()
      from travel_shared.group_messages m where r.member=me and r.read_at is null and r.message_id=m.id
        and m.room=room_id and m.id=any(visible_ids);
    return coalesce((select jsonb_object_agg(a.message_id::text,a.unread) from (
      select r.message_id,count(*) filter(where r.read_at is null and (r.member=g.owner or exists(
        select 1 from travel_shared.group_members gm where gm.room=room_id and gm.member=r.member
      ))) as unread
      from travel_shared.group_message_receipts r join travel_shared.group_messages m on m.id=r.message_id
        join travel_shared.groups g on g.id=m.room
      where m.room=room_id and m.id=any(recent_ids) group by r.message_id
    ) a),'{}'::jsonb);
  elsif action_name is distinct from 'state' then
    raise exception 'unsupported action' using errcode='22023';
  end if;
  return jsonb_build_object(
    'key',(select public_key from travel_shared.push_settings where singleton),
    'enabled',exists(select 1 from travel_shared.push_devices where member=me and endpoint=device_endpoint),
    'muted_until',(select until_at from travel_shared.group_mutes where room=room_id and member=me and until_at>now()));
end;
$function$;
