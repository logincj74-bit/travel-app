CREATE OR REPLACE FUNCTION travel_shared.group_expenses_action(input jsonb, room_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  trip_id uuid := (input->>'trip')::uuid;
  action_name text := input->>'action';
  item_id uuid := (input->>'id')::uuid;
  selected_payer uuid := (input->>'payer')::uuid;
  payer_name text;
  recipient_id uuid := (input->>'recipient')::uuid;
  sender_label text;
  claim_body text := trim(input->>'body');
  participants jsonb;
  claim_recipients uuid[];
  paid boolean;
  current_expense travel_shared.group_trip_expenses;
  title_value text := trim(input->>'title');
  amount_value numeric := (input->>'amount')::numeric;
  currency_value text := input->>'currency';
  version_value int := (input->>'version')::int;
begin
  if me is null or octet_length(input::text)>255000 or not exists(
    select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.user_id=me and not u.is_anonymous and s.id::text=auth.jwt()->>'session_id'
  ) then raise exception 'trip unavailable' using errcode='42501'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'label',p.label) order by p.priority,p.id),'[]'::jsonb)
    into participants
    from (
      select g.owner id,g.owner_label label,0 priority from travel_shared.groups g where g.id=room_id and g.archived_at is null
      union all select m.member,m.label,1 from travel_shared.group_members m join travel_shared.groups g on g.id=m.room
        where g.id=room_id and g.archived_at is null
      union all select t.owner,'여행장',0 from travel_shared.trips t where t.id=trip_id and t.room is null and t.archived_at is null
      union all select m.member,m.label,1 from travel_shared.members m join travel_shared.trips t on t.id=m.trip
        where t.id=trip_id and t.room is null and t.archived_at is null
    ) p;
  select p->>'label' into sender_label from jsonb_array_elements(participants) p where p->>'id'=me::text limit 1;
  if sender_label is null then raise exception 'trip unavailable' using errcode='42501'; end if;

  if action_name='expenses' then
    return jsonb_build_object('members',participants,
      'expenses',coalesce((select jsonb_agg(to_jsonb(e)-'trip' order by e.created_at,e.id)
        from travel_shared.group_trip_expenses e where e.trip=trip_id),'[]'::jsonb),
      'claims',coalesce((select jsonb_agg(to_jsonb(c) || jsonb_build_object('payments',coalesce((
          select jsonb_agg(jsonb_build_object('member',p.member,'label',p.label,'paid_at',p.paid_at,'mine',p.member=me)
            order by p.label,p.member)
          from travel_shared.group_trip_expense_payments p where p.claim=c.id and (p.member=me or c.sender=me)
        ),'[]'::jsonb)) order by c.created_at desc,c.id)
        from (select e.id,e.sender,e.sender_label,e.recipient_label,e.body,e.created_at
          from travel_shared.group_trip_expense_claims e
          where e.trip=trip_id and (e.recipient is null or e.recipient=me or e.sender=me)
          order by created_at desc,id limit 20) c),'[]'::jsonb));
  end if;
  if action_name='expense-paid' then
    paid := (input->>'paid')::boolean;
    if paid is null then raise exception 'missing payment status' using errcode='22023'; end if;
    update travel_shared.group_trip_expense_payments payment
      set paid_at=case when paid then coalesce(payment.paid_at,now()) else null end
      from travel_shared.group_trip_expense_claims claim
      where payment.claim=claim.id and claim.trip=trip_id and claim.id=item_id and payment.member=me;
    if not found then raise exception 'payment unavailable' using errcode='42501'; end if;
    return '{}'::jsonb;
  end if;
  if action_name='expense-claim' then
    if claim_body is null or char_length(claim_body) not between 1 and 60000 or (recipient_id is not null and not exists (
      select 1 from jsonb_array_elements(participants) p where p->>'id'=recipient_id::text
    )) then raise exception 'invalid claim' using errcode='22023'; end if;
    if recipient_id is not null then
      claim_recipients := array[recipient_id];
    elsif input ? 'debtors' then
      if jsonb_typeof(input->'debtors') is distinct from 'array' or jsonb_array_length(input->'debtors')>200 then
        raise exception 'invalid debtors' using errcode='22023';
      end if;
      select array_agg(distinct debtor.value::uuid) into claim_recipients from jsonb_array_elements_text(input->'debtors') debtor(value);
      if exists(select 1 from unnest(claim_recipients) debtor(id) where not exists (
        select 1 from jsonb_array_elements(participants) p where p->>'id'=debtor.id::text
      )) then raise exception 'invalid debtors' using errcode='22023'; end if;
    end if;
    insert into travel_shared.group_trip_expense_claims(id,trip,sender,sender_label,recipient,recipient_label,body)
      values(item_id,trip_id,me,sender_label,recipient_id,
        (select p->>'label' from jsonb_array_elements(participants) p where p->>'id'=recipient_id::text limit 1),claim_body)
      on conflict (id) do nothing;
    if found then
      insert into travel_shared.group_trip_expense_payments(claim,member,label)
        select item_id,(p->>'id')::uuid,p->>'label' from jsonb_array_elements(participants) p
        where (p->>'id')::uuid=any(claim_recipients);
    end if;
    return '{}'::jsonb;
  end if;

  select * into current_expense from travel_shared.group_trip_expenses e where e.id=item_id and e.trip=trip_id;
  if action_name='expense-delete' then
    delete from travel_shared.group_trip_expenses e where e.id=item_id and e.trip=trip_id and e.version=version_value;
    if not found then raise exception 'expense changed' using errcode='40001'; end if;
    return '{}'::jsonb;
  end if;
  if action_name<>'expense-save' or title_value is null or char_length(title_value) not between 1 and 80
    or amount_value is null or amount_value<=0 or amount_value>9999999999 or currency_value is null
    or amount_value<>round(amount_value,case when currency_value in ('KRW','JPY','VND') then 0 else 2 end) then
    raise exception 'invalid expense' using errcode='22023';
  end if;

  select p->>'label' into payer_name from jsonb_array_elements(participants) p where p->>'id'=selected_payer::text limit 1;
  if payer_name is null and current_expense.payer=selected_payer then payer_name:=current_expense.payer_label; end if;
  if payer_name is null then raise exception 'invalid payer' using errcode='22023'; end if;

  if version_value is null then
    insert into travel_shared.group_trip_expenses(id,trip,payer,payer_label,title,currency,amount)
      values(item_id,trip_id,selected_payer,payer_name,title_value,currency_value,amount_value)
      on conflict (id) do nothing;
    if not found and current_expense.trip is distinct from trip_id then
      raise exception 'expense unavailable' using errcode='42501';
    end if;
  else
    update travel_shared.group_trip_expenses e set payer=selected_payer,payer_label=payer_name,title=title_value,
      currency=currency_value,amount=amount_value,version=version+1
      where e.id=item_id and e.trip=trip_id and e.version=version_value;
    if not found then raise exception 'expense changed' using errcode='40001'; end if;
  end if;
  return '{}'::jsonb;
end;
$function$
