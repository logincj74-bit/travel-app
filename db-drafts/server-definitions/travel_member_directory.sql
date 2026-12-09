-- Production definition snapshot, read-only export. DO NOT RUN as a migration.
-- Project uuyqhqeautyfveprfjxb; 2026-12-09 KST.

-- public.travel_member_directory(input jsonb)
-- ACL snapshot: {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
CREATE OR REPLACE FUNCTION public.travel_member_directory(input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  action_name text := input->>'action';
  group_id uuid := (input->>'room')::uuid;
  target_id uuid := (input->>'target')::uuid;
  query_name text := lower(trim(input->>'query'));
  change_name text := trim(input->>'name');
  change_nick text := nullif(trim(input->>'nickname'),'');
  attempted timestamptz := statement_timestamp();
  group_row travel_shared.groups;
  profile travel_shared.directory;
  member_label text;
begin
  if me is null or input is null or octet_length(input::text)>4000 or not exists (
    select 1 from auth.users u join auth.sessions s on s.user_id=u.id
    where u.id=me and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id'
  ) then raise exception 'login required' using errcode='42501'; end if;

  if action_name in ('profile','update') then
    select * into profile from travel_shared.directory where account=me;
    if not found then raise exception 'profile unavailable' using errcode='42501'; end if;
    if action_name='update' then
      if profile.real_name is null and
         (change_name is null or char_length(change_name) not between 2 and 40 or change_name ~ '[[:cntrl:]]') then
        raise exception 'name required' using errcode='22023';
      end if;
      if change_nick is not null and (char_length(change_nick) not between 2 and 30 or change_nick ~ '[[:cntrl:]]') then
        raise exception 'invalid nickname' using errcode='22023';
      end if;
      update travel_shared.directory set real_name=coalesce(real_name,change_name), nickname=change_nick,
        searchable=coalesce(input->'searchable'='true'::jsonb,false)
        where account=me returning * into profile;
    end if;
    return jsonb_build_object('name',profile.real_name,'nickname',profile.nickname,'searchable',profile.searchable);
  end if;

  if action_name='inbox' then
    return coalesce((select jsonb_agg(jsonb_build_object('room',g.id,'title',g.title) order by i.expires_at desc)
      from travel_shared.direct_group_invites i join travel_shared.groups g on g.id=i.room
      where i.recipient=me and i.expires_at>attempted and g.archived_at is null), '[]'::jsonb);
  end if;

  if action_name in ('search','invite','sent','cancel','accept','decline') then
    select * into group_row from travel_shared.groups where id=group_id and archived_at is null for update;
    if not found then raise exception 'group unavailable' using errcode='42501'; end if;
    if action_name in ('search','invite','sent','cancel') and group_row.owner<>me
      then raise exception 'owner only' using errcode='42501'; end if;
  end if;

  if action_name='sent' then
    return jsonb_build_object('targets',coalesce((select jsonb_agg(i.recipient) from travel_shared.direct_group_invites i where i.room=group_id and i.expires_at>attempted and not exists(select 1 from travel_shared.group_members m where m.room=group_id and m.member=i.recipient)), '[]'::jsonb));
  elsif action_name='cancel' then
    if target_id is null then raise exception 'invalid target' using errcode='22023'; end if;
    delete from travel_shared.direct_group_invites where room=group_id and recipient=target_id;
    return jsonb_build_object('ok',true);
  elsif action_name='search' then
    if query_name is null or char_length(query_name) not between 2 and 40 then return '[]'::jsonb; end if;
    update travel_shared.directory d set
      search_attempts=case when d.search_attempt_at>attempted-interval '1 minute' then d.search_attempts+1 else 1 end,
      search_attempt_at=case when d.search_attempt_at>attempted-interval '1 minute' then d.search_attempt_at else attempted end
      where d.account=me and (d.search_attempt_at is null or d.search_attempt_at<=attempted-interval '1 minute' or d.search_attempts<12);
    if not found then return jsonb_build_object('limited',true); end if;
    return coalesce((select jsonb_agg(to_jsonb(m)) from (
      select d.account as id, case when lower(d.nickname)=query_name then d.nickname else d.real_name end as label,
        case when lower(d.real_name)=query_name then d.nickname end as nickname
      from travel_shared.directory d where d.searchable and d.account<>me
        and (lower(d.real_name)=query_name or lower(d.nickname)=query_name)
        and not exists (select 1 from travel_shared.group_members gm where gm.room=group_id and gm.member=d.account)
      order by d.nickname nulls last,d.account limit 10
    ) m), '[]'::jsonb);
  elsif action_name='invite' then
    if not exists (select 1 from travel_shared.directory d where d.account=target_id and d.searchable and d.account<>me) or
       exists (select 1 from travel_shared.group_members m where m.room=group_id and m.member=target_id)
      then raise exception 'invite unavailable' using errcode='42501'; end if;
    if (select count(*) from travel_shared.direct_group_invites where room=group_id and expires_at>attempted)>=40
      then raise exception 'invitation limit reached' using errcode='22023'; end if;
    insert into travel_shared.direct_group_invites(room,recipient,sender) values(group_id,target_id,me)
      on conflict(room,recipient) do update set expires_at=excluded.expires_at
        where travel_shared.direct_group_invites.expires_at<=attempted;
  elsif action_name in ('accept','decline') then
    delete from travel_shared.direct_group_invites where room=group_id and recipient=me and expires_at>attempted;
    if not found then raise exception 'invite unavailable' using errcode='42501'; end if;
    if action_name='accept' then
      select coalesce(nickname,real_name,'여행자') into member_label from travel_shared.directory where account=me;
      insert into travel_shared.group_members(room,member,label) values(group_id,me,coalesce(member_label,'여행자'))
        on conflict(room,member) do nothing;
      insert into travel_shared.members(trip,member,label)
        select id,me,coalesce(member_label,'여행자') from travel_shared.trips where room=group_id
        on conflict(trip,member) do nothing;
      delete from travel_shared.group_requests where room=group_id and member=me;
    end if;
  else
    raise exception 'unknown action' using errcode='22023';
  end if;
  return '{}'::jsonb;
end;
$function$;
