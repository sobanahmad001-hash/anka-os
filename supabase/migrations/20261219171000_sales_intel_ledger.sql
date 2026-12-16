-- Research is independent of approval, assignment and outreach. A batch is
-- funded only by an explicit server-side enrollment of its existing rows.
create table sales_private.intel_batch(
 id uuid primary key default gen_random_uuid(), org uuid not null references public.organizations,
 manager uuid not null references auth.users, ends timestamptz not null, enabled boolean not null default false,
 max_micro bigint not null check(max_micro between 0 and 5000000),
 max_half int not null check(max_half between 0 and 100), created timestamptz not null default now());
create table sales_private.intel(
 subject uuid primary key, org uuid not null references public.organizations, pool boolean not null,
 budget uuid references sales_private.intel_batch, fingerprint text not null,
 state text not null default 'queued',ticket uuid unique,started timestamptz,finished timestamptz,
 tries int not null default 0,report jsonb not null default '{}', ai_run uuid unique,
 hunter_half int not null default 0,hunter_kind text,hunter_result text, ai_state text,
 check(state in ('queued','sent','running','ready','review','missing','blocked','failed')));
create index intel_org on sales_private.intel(org,state);
create index intel_budget on sales_private.intel(budget) where budget is not null;
alter table sales_private.intel enable row level security;
alter table sales_private.intel_batch enable row level security;
revoke all on sales_private.intel,sales_private.intel_batch from public, anon, authenticated, anka_sales_only;

create function sales_private.intel_key(d jsonb) returns text language sql immutable set search_path='' as $$
 select md5(jsonb_build_array(lower(trim(coalesce(nullif(d->>'company_name',''),d->>'company'))),
 sales_private.call_number(coalesce(nullif(d->>'main_phone',''),d->>'phone')),
 lower(trim(coalesce(nullif(d->>'company_website',''),d->>'website'))),lower(trim(d->>'city')))::text)
$$;
create function sales_private.intel_input(s uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare j sales_private.intel; d jsonb; site text; domain text; n text; who uuid; from_email boolean=false;
begin
 select * into j from sales_private.intel where subject=s;
 if j.pool then
  select person into d from sales_private.prospects p where p.id=s and p.org_id=j.org and p.state in ('review','ready') and p.contact_id is null and nullif(p.person->>'hold_reason','') is null;
 else
  select details,owner_id into d,who from public.sales_records where id=s and organization_id=j.org and kind='contact' and not archived and owner_id is not null;
 end if;
 if d is null or j.fingerprint<>sales_private.intel_key(d) or sales_private.sales_stopped(j.org,case when not j.pool then s end,d,'phone')
 or (not j.pool and sales_private.sales_declined(s)) then return null;end if;
 n=sales_private.call_number(coalesce(nullif(d->>'main_phone',''),d->>'phone'));
 site=coalesce(nullif(trim(d->>'company_website'),''),nullif(trim(d->>'website'),''));
 if site is null and n is not null and not j.pool then
  domain=lower(split_part(trim(d->>'email'),'@',2));
  if domain ~ '^[a-z0-9.-]+[.][a-z]{2,}$' and domain !~ '(^|[.])(gmail|googlemail|yahoo|outlook|live|msn|hotmail|sbcglobal|me|icloud|aol|protonmail|att|comcast|mail|example|ymail|verizon|gmx|proton|yandex|qq)[.]' then
   site='https://'||domain||'/'; from_email=true;
  end if;
 end if;
 return jsonb_strip_nulls(jsonb_build_object('website',site,'inferred',from_email,'phone',n,
 'industry',d->>'industry','category',d->>'category','city',d->>'city','address',d->>'address',
 'company',coalesce(nullif(d->>'company_name',''),d->>'company'),'owner',case when d->>'owner_source' like 'https://%' then d->>'owner' end,
 'public_email',d->>'public_email','verified_email',d->>'verified_email','email_stop',sales_private.sales_stopped(j.org,s,d,'email'),
 'lookup_done',exists(select from sales_private.hunter_jobs h where h.prospect=s),'agent',who));
end $$;

create function sales_private.intel_queue() returns uuid[] language plpgsql security definer set search_path='' as $$
declare j sales_private.intel; d jsonb; k uuid; tickets uuid[]='{}';
begin
 if not pg_try_advisory_xact_lock(hashtextextended('sales-intel-queue',0)) then return tickets; end if;
 -- Scope background collection to enrolled organizations. Future rows are always free.
 insert into sales_private.intel(subject,org,pool,fingerprint)
 select p.id,p.org_id,true,sales_private.intel_key(p.person) from sales_private.prospects p
 where p.state in ('review','ready') and p.contact_id is null and exists(select from sales_private.intel_batch b where b.org=p.org_id and b.enabled)
 union all
 select r.id,r.organization_id,false,sales_private.intel_key(r.details) from public.sales_records r
 where r.kind='contact' and not r.archived and r.owner_id is not null
 and exists(select from sales_private.intel_batch b where b.org=r.organization_id and b.enabled)
 and not exists(select from sales_private.prospects p where p.contact_id=r.id)
 and not exists(select from sales_private.preparation p where p.contact=r.id and p.state='ready')
 on conflict(subject) do update set fingerprint=excluded.fingerprint,state='queued',tries=0,report='{}',ticket=null,finished=null
 where intel.org=excluded.org and intel.fingerprint<>excluded.fingerprint and intel.state not in ('running','sent');
 update sales_private.intel set state=case when tries<2 and ai_run is null and hunter_half=0 then 'queued' else 'failed' end,ticket=null
 where state in ('sent','running') and started<now()-interval '6 minutes';
 for j in select i.* from sales_private.intel i where i.state='queued' and exists(select from sales_private.intel_batch b where b.org=i.org and b.enabled)
 order by (i.budget is not null) desc,i.pool desc,i.tries,i.subject limit 6 for update skip locked loop
  d=sales_private.intel_input(j.subject);
  if d is null or (d->>'website' is null and (not j.pool or d->>'public_email' is null)) then
   update sales_private.intel set state=case when d is null then 'blocked' else 'missing' end,finished=now() where subject=j.subject;
   continue;
  end if;
  k=gen_random_uuid();
  update sales_private.intel set state='sent',started=now(),tries=tries+1,ticket=k where subject=j.subject;
  tickets=array_append(tickets,k);
 end loop;
 return tickets;
end $$;

create function public.sales_intel_worker(key_id uuid, op text, info jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare j sales_private.intel; b sales_private.intel_batch; d jsonb; cfg public.sales_research_provider; cost bigint; spent bigint; units int; run uuid; comp uuid; fee bigint; h text; response jsonb; valid boolean;
begin
 select * into strict j from sales_private.intel where ticket=key_id and started>now()-interval '5 minutes' for update;
 d=sales_private.intel_input(j.subject);
 if op='start' and j.state='sent' and d is not null then
  update sales_private.intel set state='running' where subject=j.subject;
  return d||jsonb_build_object('org',j.org,'pool',j.pool,'funded',j.budget is not null and j.ai_run is null and j.hunter_half=0);
 end if;
 if j.state<>'running' then raise insufficient_privilege;end if;
 if op='save' then
  if octet_length(info::text)>46000 or jsonb_typeof(info)<>'object' then raise insufficient_privilege;end if;
  update sales_private.intel set report=case when d is null then '{}'::jsonb else info end,
   state=case when d is null then 'blocked' when info#>>'{pitch,quote}' is not null and info#>>'{pitch,url}' like 'https://%' then 'ready' else 'review' end,
   finished=now(),ticket=null where subject=j.subject;
  return '{"ok":true}';
 end if;
 if op='settle' and j.ai_run is not null then
  fee=(info->>'actual')::bigint;
  if fee<0 then raise insufficient_privilege; end if;
  update public.sales_research_runs set actual=fee,status=case when fee is null then 'charge_unknown' when info?'answer' then 'complete' else 'failed' end,
  result=coalesce(info->'answer','{}'::jsonb) where id=j.ai_run and status='reserved' returning status='complete' into valid;
  if not found then raise insufficient_privilege;end if;
  update sales_private.intel set ai_state=case when valid then 'complete' when fee is null then 'unknown' else 'failed' end where subject=j.subject;
  return '{"ok":true}';
 end if;
 if op='hunter_done' and j.hunter_result='reserved' then
  update sales_private.intel set hunter_result=left(info->>'status',50) where subject=j.subject;
  return '{"ok":true}';
 end if;
 if d is null then return '{}';end if;
 select * into b from sales_private.intel_batch where id=j.budget and org=j.org and enabled and ends>now() for update;
 if not found or not exists(select from sales_private.invitations where organization_id=j.org and user_id=b.manager and access_level='manager') then return '{}';end if;
 if op in ('account','hunter') and j.pool and j.hunter_half=0 and d->>'email_stop'='false' then
  if op='account' then
   if (select coalesce(sum(hunter_half),0) from sales_private.intel where budget=b.id)>=b.max_half then return '{}';end if;
   return public.sales_hunter_service(j.org,b.manager,'account','{}'::jsonb);
  end if;
  h=info->>'kind';units=case when h='verify' and info->>'shared'='true' then 1 else 2 end;
  if h is null or h not in ('verify','domain','owner') or (h='verify' and (d->>'lookup_done'='true' or d?'verified_email'))
   or (select coalesce(sum(hunter_half),0) from sales_private.intel where budget=b.id)+units>b.max_half then return '{}';end if;
  update sales_private.intel set hunter_half=units,hunter_kind=h,hunter_result='reserved' where subject=j.subject;
  return '{"ok":true}';
 end if;
 if op='reserve' and j.ai_run is null then
  cost=(info->>'ceiling')::bigint;
  select * into strict cfg from public.sales_research_provider where organization_id=j.org for update;
  select coalesce(sum(coalesce(r.actual,r.reserved)),0) into spent from public.sales_research_runs r join sales_private.intel i on i.ai_run=r.id where i.budget=b.id;
  if cost is null or cost<=0 or cost>cfg.request_limit_microusd or spent+cost>b.max_micro
   or (select coalesce(sum(coalesce(actual,reserved)),0) from public.sales_research_runs where organization_id=j.org and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')+cost>cfg.daily_limit_microusd then
   update sales_private.intel set ai_state='budget' where subject=j.subject;return '{}';
  end if;
  run=gen_random_uuid();
  if j.pool then
   insert into public.sales_research_runs(id,prospect_id,organization_id,actor_id,mode,prompt_hash,reserved)
    values(run,j.subject,j.org,b.manager,'research',info->>'hash',cost);
  else
   response=public.sales_reserve_contact_audit(run,j.subject,b.manager,info->>'hash',cost,d->>'company');
  end if;
  update sales_private.intel set ai_run=run,ai_state='reserved' where subject=j.subject;
  return '{"ok":true}';
 end if;
 return '{}';
end $$;
revoke all on function public.sales_intel_worker(uuid,text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_intel_worker(uuid,text,jsonb) to service_role;
revoke all on function sales_private.intel_input(uuid),sales_private.intel_key(jsonb),sales_private.intel_queue() from public,anon,authenticated,anka_sales_only;
