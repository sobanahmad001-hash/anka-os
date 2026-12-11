-- A private lead has no CRM company. Keep the one shared Sales spend ledger.
alter table public.sales_research_runs add column prospect_id uuid references sales_private.prospects(id);
alter table public.sales_research_runs alter column company_id drop not null;
alter table public.sales_research_runs add constraint sales_run_one_subject check (
 (company_id is not null and prospect_id is null) or
 (company_id is null and prospect_id is not null and contact_id is null and mode='research')
);
create index sales_run_prospect on public.sales_research_runs(prospect_id) where prospect_id is not null;
-- Email, asserted owner, permit notes and workflow state do not change the research subject.
create function sales_private.owner_subject(d jsonb) returns text language sql immutable set search_path='' as $$
 select md5(jsonb_build_array(
   regexp_replace(lower(trim(coalesce(nullif(d->>'company',''),d->>'name',''))),'[[:space:]]+',' ','g'),
   split_part(regexp_replace(lower(trim(coalesce(d->>'website',''))),'^(https?://)?(www[.])?',''), '/',1)
 )::text)
$$;
create table sales_private.owner_checks(
 id uuid primary key, prospect uuid not null references sales_private.prospects,
 revision int not null, subject text not null, actor uuid not null, outcome text not null,
 evidence jsonb not null default '{}', started timestamptz not null default clock_timestamp(),
 finished timestamptz
);
create index owner_checks_latest on sales_private.owner_checks(prospect,started desc);
alter table sales_private.owner_checks enable row level security;
revoke all on sales_private.owner_checks from public,anon,authenticated,anka_sales_only;

create function public.sales_owner_progress(org uuid, batch_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare summary jsonb; daily bigint; remaining bigint;
begin
 if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Sales manager required';end if;
 select least(2000000,daily_limit_microusd) into strict daily from public.sales_research_provider where organization_id=org;
 select daily-coalesce(sum(coalesce(actual,reserved)),0) into remaining from public.sales_research_runs
 where organization_id=org and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 select jsonb_build_object('remaining',greatest(remaining,0),'daily',daily,
  'actual',coalesce(sum(r.actual),0),'unsettled',coalesce(sum(r.reserved) filter(where r.actual is null),0),
  'checks',coalesce(jsonb_agg(jsonb_build_object('id',j.id,'prospect',j.prospect,'revision',j.revision,'same_subject',j.subject=sales_private.owner_subject(p.person),
   'outcome',j.outcome,'evidence',j.evidence,'started',j.started,'actual',r.actual,'reserved',r.reserved)
   order by j.started desc),'[]')) into summary
 from sales_private.owner_checks j join sales_private.prospects p on p.id=j.prospect
 left join public.sales_research_runs r on r.id=j.id where p.org_id=org and p.batch=batch_id;
 return summary;
end $$;
revoke all on function public.sales_owner_progress(uuid,uuid) from public,anon,authenticated;
grant execute on function public.sales_owner_progress(uuid,uuid) to anka_sales_only;

-- Only the verified Edge handler may reserve and settle. Never reuse a dispatched ID.
create function public.sales_owner_service(org uuid, actor uuid, op text, input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p sales_private.prospects; j sales_private.owner_checks; cfg public.sales_research_provider;
 req uuid=(input->>'request')::uuid; fee bigint=(input->>'actual')::bigint;
 cap bigint=(input->>'ceiling')::bigint; spent bigint; result text=input->>'outcome'; ev jsonb=input->'evidence';
begin
 if not exists(select from sales_private.invitations i where i.organization_id=org and i.user_id=actor and i.access_level='manager')
 then raise exception 'Sales manager required';end if;
 select * into strict p from sales_private.prospects z where z.org_id=org and z.id=(input->>'prospect')::uuid for update;
 if op='finish' then
  select * into strict j from sales_private.owner_checks c where c.id=req and c.prospect=p.id and c.actor=$2 for update;
  if j.outcome<>'pending' then return jsonb_build_object('outcome',j.outcome);end if;
  if result is null or result not in ('owner_evidence','founder_only','licensee_only','inconclusive','failed','charge_unknown')
   or fee<0 or (fee is null)<>(result='charge_unknown') or octet_length(ev::text)>12000
   then raise exception 'Invalid settlement';end if;
  update public.sales_research_runs set actual=fee,status=case when fee is null then 'charge_unknown' when result='failed' then 'failed' else 'complete' end
   where id=req and prospect_id=p.id and organization_id=org and status='reserved';
  if not found then raise exception 'Reservation missing';end if;
  update sales_private.owner_checks set outcome=result,evidence=ev,finished=clock_timestamp() where id=req;
  return jsonb_build_object('outcome',result,'actual',fee);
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
 if op='skip' and result in ('missing_site','unreadable','no_signal') then
  insert into sales_private.owner_checks(id,prospect,revision,subject,actor,outcome,evidence,finished)
   values(req,p.id,p.revision,sales_private.owner_subject(p.person),actor,result,ev,clock_timestamp());
  return jsonb_build_object('outcome',result,'actual',0);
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
revoke all on function public.sales_owner_service(uuid,uuid,text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_owner_service(uuid,uuid,text,jsonb) to service_role;
