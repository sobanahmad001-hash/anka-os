-- Admin-only one-shot permit for a supervised search on an existing research batch.
-- No client can issue permits. No scheduled job creates them.
create table sales_private.brief_search_permits(
 subject uuid primary key references sales_private.intel(subject) on delete cascade,
 city text not null check(length(city) between 2 and 70),
 expires timestamptz not null default now()+interval '15 minutes',
 run_id uuid unique references sales_private.web_checks(id)
);
alter table sales_private.brief_search_permits enable row level security;
revoke all on sales_private.brief_search_permits from public,anon,authenticated,anka_sales_only,service_role;

CREATE OR REPLACE FUNCTION public.sales_intel_worker(key_id uuid, op text, info jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare permit sales_private.brief_search_permits; wallet sales_private.web_allowance; j sales_private.intel; b sales_private.intel_batch; d jsonb; cfg public.sales_research_provider; cost bigint; spent bigint; units int; run uuid; comp uuid; fee bigint; h text; response jsonb; valid boolean;
begin
 select * into strict j from sales_private.intel where ticket=key_id and started>now()-interval '5 minutes' for update;
 d=sales_private.intel_input(j.subject);
 if op='start' and j.state='sent' and d is not null then
  update sales_private.intel set state='running' where subject=j.subject;
  if j.brief_refresh and not j.pool and not j.owner_only then
   select * into permit from sales_private.brief_search_permits where subject=j.subject and expires>now() and run_id is null;
   if found then d=d||jsonb_build_object('pilot_city',permit.city);end if;
  end if;
  return d||jsonb_build_object('org',j.org,'pool',j.pool,'owner_only',j.owner_only,'previous',case when j.owner_only then j.report end,'funded',not j.brief_refresh and j.budget is not null and (j.owner_only or j.ai_run is null) and j.hunter_half=0);
 end if;
 if j.state<>'running' then raise insufficient_privilege;end if;
 if op in ('web_reserve','web_finish') and j.brief_refresh and not j.pool and not j.owner_only then
  select * into strict permit from sales_private.brief_search_permits where subject=j.subject for update;
  select * into strict b from sales_private.intel_batch where id=j.budget and org=j.org;
  if op='web_finish' then
   if permit.run_id is null then raise insufficient_privilege;end if;
   return public.sales_web_service(j.org,b.manager,'finish',jsonb_build_object('request',permit.run_id,
    'outcome',info->>'outcome','actual',info->'actual','report',info->'report'));
  end if;
  if permit.run_id is not null or permit.expires<=now() or d is null or not b.enabled or b.ends<=now()
   or not exists(select from sales_private.invitations where organization_id=j.org and user_id=b.manager and access_level='manager')
   then return '{}';end if;
  cost=(info->>'ceiling')::bigint;
  select * into strict cfg from public.sales_research_provider where organization_id=j.org for update;
  select * into strict wallet from sales_private.web_allowance where org=j.org for update;
  select coalesce(sum(coalesce(r.actual,r.reserved)),0) into spent from public.sales_research_runs r
   where r.organization_id=j.org and r.web_check_id is not null and r.created_at>=wallet.opened;
  if cfg.connection_id is distinct from (info->>'connection')::uuid or cost is null or cost<=0
   or cost>least(250000,cfg.request_limit_microusd) or spent+cost>wallet.ceiling
   or (select coalesce(sum(coalesce(actual,reserved)),0) from public.sales_research_runs where organization_id=j.org and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')+cost>cfg.daily_limit_microusd then return '{}';end if;
  run=gen_random_uuid();
  insert into sales_private.web_checks(id,org_id,actor_id,subject_key,method)
   values(run,j.org,b.manager,'batch-pilot:'||j.subject,'search');
  insert into public.sales_research_runs(id,organization_id,actor_id,web_check_id,mode,prompt_hash,reserved)
   values(run,j.org,b.manager,run,'research',info->>'hash',cost);
  update sales_private.brief_search_permits set run_id=run where subject=j.subject;
  return '{"dispatch":true}';
 end if;
 if op='save' then
  if octet_length(info::text)>46000 or jsonb_typeof(info)<>'object' then raise insufficient_privilege;end if;
  if j.brief_refresh then
   if not (info?'site') and j.report?'site' then
    info=j.report||jsonb_build_object('version',4,'refresh_failed',now());
   else
    if info#>>'{pitch,quote}'=j.report#>>'{pitch,quote}' and info#>>'{pitch,url}'=j.report#>>'{pitch,url}' and j.report#>'{pitch,ai}' is not null then
     info=jsonb_set(info,'{pitch,ai}',j.report#>'{pitch,ai}');
    end if;
    if j.report->>'site'=info->>'site' then
     info=jsonb_strip_nulls(jsonb_build_object('discovered',j.report->'discovered','verification',j.report->'verification',
      'companyEmail',j.report->'companyEmail','ownerEmail',case when j.report#>>'{owner,name}'=info#>>'{owner,name}' and not coalesce((info->>'conflict')::boolean,false) then j.report->'ownerEmail' end))||info;
    end if;
   end if;
  end if;
  update sales_private.intel set brief_refresh=false,report=case when d is null then '{}'::jsonb else info end,owner_only=false,
   state=case when d is null then 'blocked' when info?'refresh_failed' then 'review' when jsonb_array_length(info->'checks')>0 then 'ready' when info#>>'{pitch,quote}' is not null and info#>>'{pitch,url}' like 'https://%' then 'ready' else 'review' end,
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
 if d is null or j.brief_refresh then return '{}';end if;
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
end $function$
;

