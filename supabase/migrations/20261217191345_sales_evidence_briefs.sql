alter table sales_private.intel add column brief_refresh boolean not null default false;

CREATE OR REPLACE FUNCTION sales_private.intel_input(s uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 if site is null and j.report->>'discovered' like 'https://%' then site=j.report->>'discovered';from_email=true;end if;
 if site is null and n is not null then
  domain=lower(split_part(trim(coalesce(nullif(d->>'public_email',''),d->>'email')),'@',2));
  if domain ~ '^[a-z0-9.-]+[.][a-z]{2,}$' and domain !~ '(^|[.])(gmail|googlemail|yahoo|outlook|live|msn|hotmail|sbcglobal|me|icloud|aol|protonmail|att|comcast|mail|example|ymail|verizon|gmx|proton|yandex|qq)[.]' then
   site='https://'||domain||'/'; from_email=true;
  end if;
 end if;
 return jsonb_strip_nulls(jsonb_build_object('website',site,'inferred',from_email,'phone',n,
 'industry',d->>'industry','category',d->>'category','city',d->>'city','address',d->>'address',
 'company',coalesce(nullif(d->>'company_name',''),d->>'company'),'owner',case when d->>'owner_source' like 'https://%' then d->>'owner' end,
 'public_email',d->>'public_email','verified_email',d->>'verified_email','email_stop',sales_private.sales_stopped(j.org,s,d,'email'),
 'lookup_done',exists(select from sales_private.hunter_jobs h where h.prospect=s),'agent',who,'meeting',exists(select from sales_private.sales_meetings m where m.org=j.org and m.contact=s and m.state in ('pending','accepted') and m.ends>now())));
end $function$
;

CREATE OR REPLACE FUNCTION public.sales_intel_worker(key_id uuid, op text, info jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j sales_private.intel; b sales_private.intel_batch; d jsonb; cfg public.sales_research_provider; cost bigint; spent bigint; units int; run uuid; comp uuid; fee bigint; h text; response jsonb; valid boolean;
begin
 select * into strict j from sales_private.intel where ticket=key_id and started>now()-interval '5 minutes' for update;
 d=sales_private.intel_input(j.subject);
 if op='start' and j.state='sent' and d is not null then
  update sales_private.intel set state='running' where subject=j.subject;
  return d||jsonb_build_object('org',j.org,'pool',j.pool,'owner_only',j.owner_only,'previous',case when j.owner_only then j.report end,'funded',not j.brief_refresh and j.budget is not null and (j.owner_only or j.ai_run is null) and j.hunter_half=0);
 end if;
 if j.state<>'running' then raise insufficient_privilege;end if;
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

CREATE OR REPLACE FUNCTION public.sales_web_service(org uuid, actor uuid, op text, input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 role_name text; d jsonb; subj text; method_name text=input->>'method'; req uuid=(input->>'request')::uuid;
 ct uuid=(input->>'contact')::uuid; pr uuid=(input->>'prospect')::uuid;
 j sales_private.web_checks; cfg public.sales_research_provider; spent bigint;
 fee bigint=(input->>'actual')::bigint; cap bigint=(input->>'ceiling')::bigint;
 wallet sales_private.web_allowance;
 final_state text=input->>'outcome'; public_fields jsonb; prior jsonb;
begin
 -- Settle a previously authorized operation even if access changed. Do not return evidence here.
 if op='finish' then
  select * into strict j from sales_private.web_checks w where w.id=req and w.actor_id=actor and w.org_id=org for update;
  if j.outcome<>'pending' then return '{"saved":true}';end if;
  if final_state is null or final_state not in ('complete','review','unreadable','failed','charge_unknown')
    or fee<0 or (fee is null)<>(final_state='charge_unknown') or jsonb_typeof(input->'report') is distinct from 'object'
    or octet_length((input->'report')::text)>24000 then raise exception 'Invalid report';end if;
  if j.method='search' then
   update public.sales_research_runs set actual=fee,status=case when fee is null then 'charge_unknown'
     when final_state='failed' then 'failed' else 'complete' end
    where web_check_id=req and organization_id=org and status='reserved';
   if not found then raise exception 'No open web reservation';end if;
  elsif fee is distinct from 0 then raise exception 'Unexpected site charge';end if;
  update sales_private.web_checks set outcome=final_state,report=input->'report' where id=req;
  -- Only share independently matched public observations, never conversation content.
  if final_state in ('complete','review') and starts_with(j.subject_key,'contact:')
   and exists(select from jsonb_array_elements(input#>'{report,pages}') x where x->>'basis' in ('Main phone','Street and city','Listed website and city')) then
   update sales_private.intel i set report=(i.report-'refresh_failed')||jsonb_strip_nulls(jsonb_build_object(
     'version',4,'checked',j.started,'pages',input#>'{report,pages}','checks',input#>'{report,checks}',
     'discovered',input#>'{report,discovered}','site',input#>'{report,discovered}')),
     finished=now(),state=case when jsonb_array_length(input#>'{report,checks}')>0 then 'ready' else 'review' end
    from public.sales_records r where i.org=$1 and r.organization_id=i.org and r.id=i.subject and not i.pool
     and i.subject=split_part(j.subject_key,':',2)::uuid and i.state in ('ready','review','missing')
     and not r.archived and r.updated_at<=j.started and i.fingerprint=sales_private.intel_key(r.details)
     and sales_private.intel_input(i.subject) is not null and coalesce(i.finished,'-infinity')<=j.started;
  end if;
  return '{"saved":true}';
 end if;
 select i.access_level into role_name from sales_private.invitations i where i.organization_id=org and i.user_id=actor;
 -- The existing owner workspace may inspect its own Sales contacts only.
 -- The Edge function independently verifies sales_admin under the user's JWT.
 if role_name is null and input->>'owner_workspace'='true' and (ct is not null or op='balance')
    and exists(select from public.organization_memberships m where m.organization_id=$1 and m.user_id=actor
     and m.member_kind='team' and m.status='active' and m.role='system_owner') then
   role_name='manager';
 end if;
 if role_name is null or role_name not in ('rep','manager') or method_name is null or method_name not in ('site','search')
   or num_nonnulls(ct,pr,input->>'site',input->>'lookup')<>(case when op='balance' then 0 else 1 end) then raise exception 'Active Sales access required';end if;
 if op='balance' then
  select * into strict wallet from sales_private.web_allowance a where a.org=$1;
  select coalesce(sum(coalesce(r.actual,r.reserved)),0) into spent from public.sales_research_runs r
   where r.organization_id=$1 and r.web_check_id is not null and r.created_at>=wallet.opened;
  return jsonb_build_object('ceiling',wallet.ceiling,'available',greatest(wallet.ceiling-spent,0));
 end if;
 if pr is not null then
  if role_name<>'manager' then raise exception 'Manager required';end if;
  select p.person into strict d from sales_private.prospects p where p.id=pr and p.org_id=org and p.contact_id is null
   and p.state in ('hold','review','ready') and not sales_private.prospect_blocked(p.person) for share;
  if method_name='search' and exists(select from sales_private.owner_checks c where c.prospect=pr and c.outcome in ('pending','charge_unknown'))
   then return '{"outcome":"blocked"}';end if;
  subj='pool:'||pr;
 elsif ct is not null then
  select r.details into strict d from public.sales_records r where r.id=ct and r.organization_id=org and r.kind='contact'
   and not r.archived and (r.owner_id=actor or role_name='manager') and not sales_private.prospect_blocked(r.details) for share;
  subj='contact:'||ct;
 else
  if input->>'lookup' is not null then
   if method_name<>'search' or length(trim(coalesce(input#>>'{lookup,company}',''))) not between 2 and 100
     or length(trim(coalesce(input#>>'{lookup,city}',''))) not between 2 and 70 then raise exception 'Business and city required'; end if;
   d=input->'lookup';
  elsif (input->>'site') !~ '^https://([a-z0-9-]+[.])+[a-z]{2,}/$' then raise exception 'Public website required';
  else d=jsonb_build_object('website',input->>'site');end if;
  subj='scratch:'||actor;
 end if;
 public_fields=jsonb_strip_nulls(jsonb_build_object(
   'company',left(coalesce(nullif(d->>'company_name',''),d->>'company'),140),
   'website',left(coalesce(nullif(d->>'company_website',''),d->>'website'),350),
   'phone',left(coalesce(nullif(d->>'main_phone',''),case when pr is not null then d->>'phone' end),32),
   'city',left(d->>'city',70),'address',left(d->>'address',180)));
 if ct is not null and nullif(trim(d->>'industry'),'') is not null then
  public_fields=public_fields||jsonb_build_object('industry',left(d->>'industry',80));
 end if;
 subj=subj||':'||md5(public_fields::text);
 if ct is not null and public_fields->>'phone' is null then
  subj=subj||':'||md5(coalesce(d->>'phone',''));
 end if;
 -- Keep confirmed website evidence separate from the agent's last question.
 if op='matched' and method_name='search' and ct is not null then
  select * into j from sales_private.web_checks w where w.org_id=$1 and w.actor_id=actor
    and (starts_with(w.subject_key,subj||':chat:'||actor||':') or starts_with(w.subject_key,subj||':candidate:'||actor||':'))
    and w.outcome in ('review','complete') and w.started>now()-interval '7 days'
    and w.report->>'discovered' like 'https://%' order by w.started desc limit 1;
  if not found then return '{"outcome":"new"}';end if;
  return jsonb_build_object('id',j.id,'outcome',j.outcome,'report',j.report-'answer'-'question','started',j.started);
 end if;
 if input->>'candidate' is not null then
  if ct is null or method_name<>'site' or (input->>'candidate') !~ '^https://([a-z0-9-]+[.])+[a-z]{2,}/$' then
   raise exception 'Invalid candidate';
  end if;
  subj=subj||':candidate:'||actor||':'||md5(input->>'candidate');
 end if;
 if op='recent' and method_name='search' and ct is not null then
  select * into j from sales_private.web_checks w where w.org_id=$1 and w.actor_id=actor
    and w.method='search' and starts_with(w.subject_key,subj||':chat:'||actor||':')
    and w.outcome in ('review','complete') order by w.started desc limit 1;
  if not found then return '{"outcome":"new"}';end if;
  return jsonb_build_object('id',j.id,'outcome',j.outcome,'report',j.report,'started',j.started);
 end if;
 if method_name='search' and ct is not null and input->>'chat_hash' ~ '^[a-f0-9]{64}$' then
  subj=subj||':chat:'||actor||':'||(input->>'chat_hash');
 end if;
 perform pg_advisory_xact_lock(hashtextextended(subj||method_name,0));
 select * into j from sales_private.web_checks w where w.org_id=org and w.subject_key=subj and w.method=method_name order by w.started desc limit 1;
 if found then
  select jsonb_build_object('id',j.id,'outcome',j.outcome,'report',j.report,'started',j.started,
    'actual',case when j.method='site' then 0 else r.actual end,'reserved',r.reserved) into prior
    from (select 1) dummy left join public.sales_research_runs r on r.web_check_id=j.id;
  if j.method='site' and j.outcome='pending' and j.started<now()-interval '4 minutes' then
   update sales_private.web_checks set outcome='failed' where id=j.id;
   j.outcome='failed'; prior=prior||'{"outcome":"failed"}'::jsonb;
  end if;
  if j.method='search' and j.outcome='pending' and j.started<now()-interval '5 minutes' then
   update sales_private.web_checks set outcome='charge_unknown' where id=j.id and outcome='pending';
   if found then
    update public.sales_research_runs set status='charge_unknown' where web_check_id=j.id and status='reserved';
   end if;
   return prior||'{"outcome":"charge_unknown"}'::jsonb;
  end if;
  if op='latest' or j.outcome in ('pending','charge_unknown') or j.id is distinct from (input->>'replace')::uuid
    or j.started>now()-interval '1 minute' then return prior;end if;
 end if;
 if op='latest' then return '{"outcome":"new"}';end if;
 if op='inspect' and method_name='site' and ct is not null and nullif(public_fields->>'website','') is null then
  select i.report->>'site' into role_name from sales_private.intel i where i.subject=ct and i.org=$1 and not i.pool
   and i.fingerprint=sales_private.intel_key(d) and i.report->>'site' like 'https://%' and sales_private.intel_input(ct) is not null;
  if role_name is not null then public_fields=public_fields||jsonb_build_object('website',role_name);end if;
 end if;
 if op='inspect' then return jsonb_build_object('fields',public_fields,'key',subj);end if;
 if op is distinct from 'reserve' or subj is distinct from (input->>'key') then raise exception 'Subject changed';end if;
 if method_name='search' then
  select * into strict cfg from public.sales_research_provider where organization_id=org for update;
  if cfg.connection_id is distinct from (input->>'connection')::uuid then raise exception 'Connection changed';end if;
  -- Serialize balance checking and reservation across all agents.
  select * into strict wallet from sales_private.web_allowance a where a.org=$1 for update;
  select coalesce(sum(coalesce(r.actual,r.reserved)),0) into spent from public.sales_research_runs r
    where r.organization_id=$1 and r.web_check_id is not null and r.created_at>=wallet.opened;
  if cap is null or cap<=0 or cap>least(250000,cfg.request_limit_microusd) or spent+cap>wallet.ceiling
   then return '{"outcome":"budget"}';end if;
 end if;
 insert into sales_private.web_checks(id,org_id,actor_id,subject_key,method) values(req,org,actor,subj,method_name);
 if method_name='search' then
  insert into public.sales_research_runs(id,organization_id,actor_id,web_check_id,mode,prompt_hash,reserved)
    values(req,org,actor,req,'research',input->>'fingerprint',cap);
 end if;
 return '{"dispatch":true}';
end $function$
;

create or replace function sales_private.queue_brief_refresh(maximum integer default 6,pilot boolean default false)
returns int language plpgsql security definer set search_path='' as $$
declare n int;
begin
 with candidates as materialized (
  select i.subject,i.org,i.pool,i.finished,i.report->>'version' v,sales_private.intel_input(i.subject) d
  from sales_private.intel i where i.state in ('ready','review','missing') and not i.owner_only
   and exists(select from sales_private.intel_batch b where b.org=i.org and b.enabled)
   and (not pilot or (i.pool and i.org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'))
 ), eligible as (
  select *,count(*) over(partition by org,d->>'phone') nphone from candidates where d?'phone'
 ), picked as (
  select subject from eligible where d?'website' and nphone=1
   and (not pilot or (d->>'city'='Austin' and d->>'industry'='HVAC'))
   and (v is distinct from '4' or finished<now()-interval '7 days'
    or (d->>'meeting'='true' and finished<now()-interval '24 hours'))
  order by (d->>'meeting'='true') desc,pool,finished nulls first,subject limit least(10,greatest(0,maximum))
 )
 update sales_private.intel i set brief_refresh=true,state='queued',tries=0,ticket=null
 from picked where i.subject=picked.subject and i.state in ('ready','review','missing') and not i.owner_only;
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function sales_private.queue_brief_refresh(integer,boolean) from public,authenticated,anon,anka_sales_only,service_role;

-- Extend the field allowlist without replacing concurrent personnel and assignment rules.
do $$
declare original text=pg_get_functiondef('public.sales_prospect_action'::regproc);
begin
 if strpos(original,'''listing_id'',''other_emails''')=0 then raise exception 'Check listing allowlist'; end if;
 execute replace(original,'''listing_id'',''other_emails''','''listing_id'',''listing_rating'',''listing_reviews'',''other_emails''');
end $$;
