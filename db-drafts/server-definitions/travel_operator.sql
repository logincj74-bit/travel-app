-- Production definition snapshot, read-only export. DO NOT RUN as a migration.
-- Project uuyqhqeautyfveprfjxb; 2026-12-09 KST.

-- public.travel_operator(action text, target text, allow_create boolean, allow_stats boolean)
-- ACL snapshot: {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
CREATE OR REPLACE FUNCTION public.travel_operator(action text, target text DEFAULT NULL::text, allow_create boolean DEFAULT NULL::boolean, allow_stats boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  operator_access boolean;
  stats_access boolean;
  member_id uuid;
  member_identity text;
  pairing_code text;
begin
  if me is null or not exists (
    select 1 from auth.users u join auth.sessions s on s.user_id = u.id
    where u.id = me and not u.is_anonymous and s.id::text = (auth.jwt()->>'session_id')
  ) then
    raise exception 'login required' using errcode = '42501';
  end if;

  operator_access := exists (select 1 from travel_shared.app_operator where account = me);
  stats_access := operator_access or exists (
    select 1 from travel_shared.member_permissions where account = me and can_view_stats
  );

  case action
    when 'status' then
      return jsonb_build_object('operator', operator_access, 'stats', stats_access,
        'setup', not exists (select 1 from travel_shared.app_operator));
    when 'pair' then
      perform pg_catalog.pg_advisory_xact_lock(48251791);
      if exists (select 1 from travel_shared.app_operator) then
        raise exception 'operator configured' using errcode = '42501';
      end if;
      pairing_code := replace(gen_random_uuid()::text, '-', '');
      delete from travel_shared.operator_requests where expires_at <= now();
      insert into travel_shared.operator_requests(account, code_hash, expires_at)
        values (me, sha256(convert_to(pairing_code, 'UTF8')), now() + interval '15 minutes')
      on conflict (account) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at;
      return jsonb_build_object('code', pairing_code);
    when 'stats' then
      if not stats_access then raise exception 'access denied' using errcode = '42501'; end if;
      return jsonb_build_object('members', (select count(*) from auth.users where not is_anonymous),
        'shared_trips', (select count(*) from travel_shared.trips));
    when 'lookup', 'save' then
      if not operator_access then raise exception 'access denied' using errcode = '42501'; end if;
      if action = 'lookup' then
        select u.id, lower(u.email) into member_id, member_identity from auth.users u
          where lower(u.email) = lower(trim(target)) and not u.is_anonymous and u.id <> me;
        if member_id is null then return null; end if;
        return jsonb_build_object('id', member_id, 'identity', member_identity,
          'create', coalesce((select p.can_create from travel_shared.member_permissions p where p.account = member_id), true),
          'stats', coalesce((select p.can_view_stats from travel_shared.member_permissions p where p.account = member_id), false));
      end if;
      if allow_create is null or allow_stats is null then
        raise exception 'permissions required' using errcode = '22023';
      end if;
      select u.id into member_id from auth.users u
        where u.id = target::uuid and not u.is_anonymous and u.id <> me;
      if member_id is null then raise exception 'member unavailable' using errcode = '22023'; end if;
      insert into travel_shared.member_permissions(account, can_create, can_view_stats)
        values (member_id, allow_create, allow_stats)
      on conflict (account) do update set can_create = excluded.can_create, can_view_stats = excluded.can_view_stats;
      return jsonb_build_object('saved', true);
    else
      raise exception 'unknown action' using errcode = '22023';
  end case;
end;
$function$;
