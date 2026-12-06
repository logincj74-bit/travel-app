-- Review and test before applying to production. No table changes.
-- Directory stores Korean mobile numbers as 8210XXXXXXXX.
create or replace function public.travel_settlement_sms_phone(trip_id uuid, recipient_id uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  phone_value text;
begin
  if me is null or recipient_id = me or not exists (
    select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.user_id=me and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id'
  ) then raise exception 'access denied' using errcode='42501'; end if;
  select d.phone into phone_value
  from travel_shared.trips t
  join travel_shared.groups g on g.id=t.room
  join travel_shared.group_members m on m.room=g.id and m.member=recipient_id
  join travel_shared.directory d on d.account=m.member
  where t.id=trip_id and t.archived_at is null and g.archived_at is null and g.owner=me;
  if not found then raise exception 'access denied' using errcode='42501'; end if;
  if phone_value is null or phone_value !~ '^8210[0-9]{8}$' then raise exception 'registered phone unavailable' using errcode='22023'; end if;
  return '0'||substring(phone_value from 3);
end;
$$;
revoke all on function public.travel_settlement_sms_phone(uuid,uuid) from public,anon,authenticated;
grant execute on function public.travel_settlement_sms_phone(uuid,uuid) to authenticated;

 
create or replace function public.travel_settlement_sms_allowed(trip_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
select exists(select 1 from travel_shared.trips t join travel_shared.groups g on g.id=t.room
join auth.sessions s on s.user_id=g.owner join auth.users u on u.id=s.user_id
where t.id=trip_id and t.archived_at is null and g.archived_at is null and g.owner=auth.uid()
and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id');
$$;
revoke all on function public.travel_settlement_sms_allowed(uuid) from public,anon,authenticated;
grant execute on function public.travel_settlement_sms_allowed(uuid) to authenticated;