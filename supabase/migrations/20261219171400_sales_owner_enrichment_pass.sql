-- A separate, opt-in pass for the same batch may check an evidenced owner
-- when the only earlier Hunter job was a generic mailbox verification.
alter table sales_private.intel add column owner_only boolean not null default false;
create or replace function public.sales_intel_worker(key_id uuid, op text, info jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare j sales_private.intel; b sales_private.intel_batch; d jsonb; cfg public.sales_research_provider; cost bigint; spent bigint; units int; run uuid; comp uuid; fee bigint; h text; response jsonb; valid boolean;
begin
 select * into strict j from sales_private.intel where ticket=key_id and started>now()-interval '5 minutes' for update;
 d=sales_private.intel_input(j.subject);
 if op='start' and j.state='sent' and d is not null then
  update sales_private.intel set state='running' where subject=j.subject;
  return d||jsonb_build_object('org',j.org,'pool',j.pool,'owner_only',j.owner_only,'previous',case when j.owner_only then j.report end,'funded',j.budget is not null and (j.owner_only or j.ai_run is null) and j.hunter_half=0);
 end if;
 if j.state<>'running' then raise insufficient_privilege;end if;
 if op='save' then
  if octet_length(info::text)>46000 or jsonb_typeof(info)<>'object' then raise insufficient_privilege;end if;
  update sales_private.intel set report=case when d is null then '{}'::jsonb else info end,owner_only=false,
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
  if j.owner_only and (h is distinct from 'owner' or j.report->>'site' is null or j.report?'ownerEmail'
     or j.report->>'conflict'='true' or exists(select from sales_private.hunter_jobs hj where hj.prospect=j.subject and hj.kind='find')) then return '{}';end if;
  if h is null or h not in ('verify','domain','owner') or (h='verify' and (d->>'lookup_done'='true' or d?'verified_email'))
   or (select coalesce(sum(hunter_half),0) from sales_private.intel where budget=b.id)+units>b.max_half then return '{}';end if;
  update sales_private.intel set hunter_half=units,hunter_kind=h,hunter_result='reserved' where subject=j.subject;
  return '{"ok":true}';
 end if;
 if op='reserve' and not j.owner_only and j.ai_run is null then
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
create or replace function sales_private.intel_queue() returns uuid[] language plpgsql security definer set search_path='' as $$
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
 and not exists(select from sales_private.prospects p join sales_private.intel q on q.subject=p.id
  where p.contact_id=r.id and q.org=r.organization_id and q.fingerprint=sales_private.intel_key(r.details)
   and q.state in ('ready','review','missing','sent','running','queued'))
 and not exists(select from sales_private.preparation p where p.contact=r.id and p.state='ready')
 on conflict(subject) do update set fingerprint=excluded.fingerprint,owner_only=false,state='queued',tries=0,report='{}',ticket=null,finished=null
 where intel.org=excluded.org and intel.fingerprint<>excluded.fingerprint and intel.state not in ('running','sent');
 -- Retain a completed brief if a separate owner lookup times out.
 update sales_private.intel set state=case when report#>>'{pitch,quote}' is not null then 'ready' else 'review' end,
  owner_only=false,ticket=null,finished=now(),hunter_result=coalesce(hunter_result,'unconfirmed')
 where owner_only and state in ('sent','running') and started<now()-interval '6 minutes';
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

