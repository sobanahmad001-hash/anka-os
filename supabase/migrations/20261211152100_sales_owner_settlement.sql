-- The shared ledger also has a jsonb column named result. Keep the outcome local distinct.
create or replace function public.sales_owner_service(org uuid, actor uuid, op text, input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p sales_private.prospects; j sales_private.owner_checks; cfg public.sales_research_provider;
 req uuid=(input->>'request')::uuid; fee bigint=(input->>'actual')::bigint;
 cap bigint=(input->>'ceiling')::bigint; spent bigint; v_owner_outcome text=input->>'outcome'; ev jsonb=input->'evidence';
begin
 if not exists(select from sales_private.invitations i where i.organization_id=org and i.user_id=actor and i.access_level='manager')
 then raise exception 'Sales manager required';end if;
 select * into strict p from sales_private.prospects z where z.org_id=org and z.id=(input->>'prospect')::uuid for update;
 if op='finish' then
  select * into strict j from sales_private.owner_checks c where c.id=req and c.prospect=p.id and c.actor=$2 for update;
  if j.outcome<>'pending' then return jsonb_build_object('outcome',j.outcome);end if;
  if v_owner_outcome is null or v_owner_outcome not in ('owner_evidence','founder_only','licensee_only','inconclusive','failed','charge_unknown')
   or fee<0 or (fee is null)<>(v_owner_outcome='charge_unknown') or octet_length(ev::text)>12000
   then raise exception 'Invalid settlement';end if;
  update public.sales_research_runs set actual=fee,status=case when fee is null then 'charge_unknown' when v_owner_outcome='failed' then 'failed' else 'complete' end
   where id=req and prospect_id=p.id and organization_id=org and status='reserved';
  if not found then raise exception 'Reservation missing';end if;
  update sales_private.owner_checks set outcome=v_owner_outcome,evidence=ev,finished=clock_timestamp() where id=req;
  return jsonb_build_object('outcome',v_owner_outcome,'actual',fee);
 end if;
 if p.contact_id is not null or p.state not in ('hold','review','ready') or sales_private.prospect_blocked(p.person)
 or p.revision is distinct from (input->>'revision')::int then return '{"outcome":"changed"}';end if;
 select * into j from sales_private.owner_checks c where c.prospect=p.id and (c.outcome in ('pending','charge_unknown') or c.subject=sales_private.owner_subject(p.person)) order by c.started desc limit 1;
 if found and (j.outcome in ('pending','charge_unknown') or (j.subject=sales_private.owner_subject(p.person) and
    (j.outcome not in ('unreadable','failed','missing_site','no_signal') or j.id is distinct from (input->>'retry')::uuid))) then
  return jsonb_build_object('outcome',j.outcome,'replayed',true);
 end if;
 if op='inspect' then
  return jsonb_build_object('website',p.person->>'website','company',p.person->>'company','city',p.person->>'city');
 end if;
 if op='skip' and v_owner_outcome in ('missing_site','unreadable','no_signal') then
  insert into sales_private.owner_checks(id,prospect,revision,subject,actor,outcome,evidence,finished)
   values(req,p.id,p.revision,sales_private.owner_subject(p.person),actor,v_owner_outcome,ev,clock_timestamp());
  return jsonb_build_object('outcome',v_owner_outcome,'actual',0);
 end if;
 if op is distinct from 'reserve' then raise exception 'Unsupported operation';end if;
 select * into strict cfg from public.sales_research_provider where organization_id=org for update;
 if cfg.connection_id is distinct from (input->>'connection')::uuid then raise exception 'Connection changed';end if;
 select coalesce(sum(coalesce(actual,reserved)),0) into spent from public.sales_research_runs where organization_id=org
 and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 if cap is null or cap<=0 or cap>least(cfg.request_limit_microusd,250000)
 or spent+cap>least(cfg.daily_limit_microusd,2000000) then return '{"outcome":"budget"}';end if;
 insert into sales_private.owner_checks(id,prospect,revision,subject,actor,outcome,evidence)
 values(req,p.id,p.revision,sales_private.owner_subject(p.person),actor,'pending',ev);
 insert into public.sales_research_runs(id,organization_id,actor_id,prospect_id,mode,prompt_hash,reserved)
 values(req,org,actor,p.id,'research',input->>'fingerprint',cap);
 return '{"dispatch":true}';
end $$;
