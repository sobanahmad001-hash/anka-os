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
  if op='latest' or j.outcome in ('pending','charge_unknown') or j.id is distinct from (input->>'replace')::uuid
    or j.started>now()-interval '1 minute' then return prior;end if;
 end if;
 if op='latest' then return '{"outcome":"new"}';end if;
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
revoke all on function public.sales_web_service(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.sales_web_service(uuid,uuid,text,jsonb) to service_role;
