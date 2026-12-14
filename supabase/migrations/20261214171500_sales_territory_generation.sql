alter table sales_private.acquisition_policies add column generation_state text,
  add column generation_enabled boolean not null default false;

create table sales_private.lead_searches (
 id uuid primary key, org_id uuid not null references public.organizations, agent uuid not null references auth.users,
 batch_id uuid not null unique default gen_random_uuid(), criteria jsonb not null, created_at timestamptz not null default now(), phase text not null default 'reserved',
 run_id text unique, result jsonb, actual_usd numeric, reserved_mills int not null check(reserved_mills between 6 and 120)
);
create index lead_searches_agent on sales_private.lead_searches(org_id,agent,created_at);
create table sales_private.extra_leads (
 org_id uuid not null, agent uuid not null, work_day date not null, requested int not null check(requested between 1 and 1000),
 decision text not null default 'pending', decided_by uuid, primary key(org_id,agent,work_day)
);
alter table sales_private.lead_searches enable row level security;
alter table sales_private.extra_leads enable row level security;
revoke all on sales_private.lead_searches,sales_private.extra_leads from public,anon,authenticated,anka_sales_only;

alter function public.sales_acquisition_status(uuid) set schema sales_private;
revoke all on function sales_private.sales_acquisition_status(uuid) from public,anon,authenticated,anka_sales_only;
create function public.sales_acquisition_status(org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s jsonb=sales_private.sales_acquisition_status(org); p sales_private.acquisition_policies;
 x sales_private.extra_leads; n int; spent int; job uuid;
begin
 if not (s->>'enabled')::boolean then return s; end if;
 select * into strict p from sales_private.acquisition_policies where org_id=org and agent_id=auth.uid();
 select * into x from sales_private.extra_leads where org_id=org and agent=auth.uid() and work_day=(s->>'day')::date;
 n=least(20,(s->>'allowance')::int);
 if extract(isodow from (s->>'day')::date)::int=any(p.weekdays) and x.decision='approved' then n=n+x.requested; end if;
 select coalesce(sum(reserved_mills),0) into spent from sales_private.lead_searches where org_id=org and agent=auth.uid()
   and created_at >= (date_trunc('day',now() at time zone 'UTC') at time zone 'UTC');
 select id into job from sales_private.lead_searches where org_id=org and agent=auth.uid()
   and phase in ('reserved','starting','running','staged') order by created_at desc limit 1;
 return s||jsonb_build_object('allowance',n,'remaining',greatest(0,n-(s->>'claimed')::int),'generation',p.generation_enabled,
 'state',p.generation_state,'search_listings_left',greatest(0,(120-spent)/6),'job',job,'extra',x.decision);
end $$;

create function public.sales_generation_configure(org uuid, agent uuid, policy jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare selected_batch uuid; region text=upper(trim(policy->>'state')); days int[];
begin
 if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Sales manager required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 if not exists(select from sales_private.contact_agents(org) a where a.id=agent) then raise exception 'Choose an active agent'; end if;
 if coalesce(trim(policy->>'city'),'') !~ '^[[:alnum:]][[:alnum:] .’''-]{0,79} or region<>all(string_to_array('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY',' ')) then raise exception 'Choose a US state'; end if;
 if not exists(select from pg_catalog.pg_timezone_names where name=policy->>'timezone') then raise exception 'Unknown time zone'; end if;
 select array_agg(distinct v::int) into days from jsonb_array_elements_text(policy->'weekdays') v;
 if days is null or not days <@ array[1,2,3,4,5,6,7] then raise exception 'Choose working days';end if;
 selected_batch=nullif(policy->>'batch_id','')::uuid;
 if selected_batch is not null and not exists(select from sales_private.prospects where org_id=org and prospects.batch=selected_batch)
   and not exists(select from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=agent and p.batch_id=selected_batch)
   then raise exception 'Unknown source batch';end if;
 insert into sales_private.acquisition_policies(org_id,agent_id,batch_id,sector,city,timezone,weekdays,normal_limit,interest_threshold,reduced_limit,enabled,changed_by,generation_state,generation_enabled)
 values(org,agent,coalesce(selected_batch,gen_random_uuid()),policy->>'sector',trim(policy->>'city'),policy->>'timezone',days,20,
 (policy->>'interest_threshold')::int,least(20,(policy->>'reduced_limit')::int),(policy->>'enabled')::boolean,auth.uid(),region,(policy->>'generation_enabled')::boolean)
 on conflict(org_id,agent_id) do update set batch_id=excluded.batch_id,sector=excluded.sector,city=excluded.city,timezone=excluded.timezone,weekdays=excluded.weekdays,
 normal_limit=20,interest_threshold=excluded.interest_threshold,reduced_limit=excluded.reduced_limit,enabled=excluded.enabled,changed_by=auth.uid(),changed_at=now(),
 generation_state=excluded.generation_state,generation_enabled=excluded.generation_enabled;
end $$;

create function public.sales_extra_leads(org uuid,op text,quantity int default null,agent uuid default null,work_day date default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s jsonb; today date;
begin
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 if op='request' then
   s=public.sales_acquisition_status(org);
   if not (s->>'enabled')::boolean then raise exception 'Manager must assign a territory first'; end if;
   insert into sales_private.extra_leads values(org,auth.uid(),(s->>'day')::date,quantity,'pending',null) on conflict do nothing;
   return 'true';
 end if;
 if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Manager required';end if;
 if op='list' then return (select coalesce(jsonb_agg(jsonb_build_object('agent',x.agent,'label',a.label,'day',x.work_day,'quantity',x.requested)),'[]')
 from sales_private.extra_leads x join sales_private.contact_agents(org) a on a.id=x.agent join sales_private.acquisition_policies p on p.org_id=org and p.agent_id=x.agent
 where x.org_id=org and x.decision='pending' and x.work_day=(now() at time zone p.timezone)::date); end if;
 if op not in ('approved','declined') or op is null then raise exception 'Unknown decision';end if;
 select (now() at time zone timezone)::date into today from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=agent and enabled;
 update sales_private.extra_leads x set decision=op,decided_by=auth.uid() where x.org_id=org and x.agent=sales_extra_leads.agent and x.work_day=sales_extra_leads.work_day and x.work_day=today and x.decision='pending';
 if not found then raise exception 'Request no longer pending'; end if;return 'true';
end $$;
create function sales_private.claim_batch(org uuid, request_id uuid, quantity integer, source_batch uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); policy sales_private.acquisition_policies; available int; candidate sales_private.prospects;
  prior sales_private.prospect_requests; crm_keys jsonb; fingerprint text; acquired int=0; result jsonb; contact uuid; company uuid; firm text; phone text;
begin
  if public.sales_invited_role(org) is distinct from 'rep' then raise exception 'Sales agent required'; end if;
  if quantity is null or quantity not between 1 and 1000 or request_id is null then raise exception 'Choose 1 to 1,000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
  fingerprint=coalesce('generation:'||source_batch::text||':','acquisition:')||quantity;
  select * into prior from sales_private.prospect_requests q where q.org_id=org and q.request_id=$2;
  if found then
    if prior.actor<>actor or prior.fingerprint<>fingerprint then raise exception 'Request changed'; end if;
    return prior.result;
  end if;
  available=least(quantity,(public.sales_acquisition_status(org)->>'remaining')::int);
  select * into policy from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=actor;
  if available>0 then
    select coalesce(jsonb_object_agg(k,true),'{}') into crm_keys
      from public.sales_records r cross join lateral unnest(sales_private.prospect_keys(r.details)) k
      where r.organization_id=org and r.kind='contact';
  end if;
  for candidate in select p.* from sales_private.prospects p
    where available>0 and p.org_id=org and p.batch=coalesce(source_batch,policy.batch_id) and p.state='ready' and p.contact_id is null
      and p.person->>'industry'=policy.sector and lower(trim(p.person->>'city'))=lower(policy.city)
      and nullif(trim(p.person->>'company'),'') is not null and nullif(trim(p.person->>'hold_reason'),'') is null
      and lower(coalesce(p.person->>'review_group',''))<>'hold' and not sales_private.prospect_blocked(p.person)
      and jsonb_array_length(p.evidence)>0 and cardinality(p.match_keys)>0
      and not exists(select from sales_private.prospects other where other.org_id=org and other.id<>p.id and other.match_keys && p.match_keys)
    order by p.created_at,p.id
  loop
    exit when acquired>=available;
    phone=coalesce(sales_private.call_number(candidate.person->>'direct_phone'),sales_private.call_number(candidate.person->>'main_phone'));
    if phone is null or crm_keys ?| candidate.match_keys then continue; end if;
    firm=trim(candidate.person->>'company');
    insert into public.sales_records(organization_id,kind,name,owner_id,details)
      values(org,'contact',coalesce(nullif(candidate.person->>'name',''),nullif(candidate.person->>'owner',''),firm),actor,
      candidate.person||jsonb_strip_nulls(jsonb_build_object('phone',phone,'company_name',firm,'company_website',candidate.person->>'website',
        'email',coalesce(candidate.person->>'verified_email',candidate.person->>'public_email'),'prospect_sources',candidate.evidence,
        'brief',coalesce(nullif(candidate.person->>'brief',''),concat_ws(' ',firm||' · '||policy.city||'.',
          case when candidate.person ? 'owner_source' and candidate.person ? 'owner' then 'Owner evidence on file for '||(candidate.person->>'owner')||'.' else 'Owner unconfirmed.' end,
          case when policy.sector='HVAC' then 'Ask how dispatch tracks callbacks and warranty visits.' else 'Ask how new property inquiries are assigned and followed up.' end)),
        'acquisition_source',case when source_batch is null then 'Manager-approved pool' else 'Assigned territory search' end))) returning id into contact;
    select r.id into company from public.sales_records r where r.organization_id=org and r.owner_id=actor and r.kind='company'
      and not r.archived and lower(trim(r.name))=lower(firm) order by r.created_at limit 1;
    if company is null then
      insert into public.sales_records(organization_id,kind,name,owner_id,details)
        values(org,'company',firm,actor,jsonb_strip_nulls(jsonb_build_object('industry',policy.sector,'website',candidate.person->>'website'))) returning id into company;
    end if;
    insert into public.sales_relations(record_id,related_id,relation) values(contact,company,'company');
    insert into public.sales_tasks(record_id,assignee_id,title,due_at) values(contact,actor,'Initial call',now());
    insert into sales_private.acquisition_grants(prospect_id,contact_id,org_id,agent_id) values(candidate.id,contact,org,actor);
    update sales_private.prospects set state='assigned',contact_id=contact,revision=revision+1,
      history=history||jsonb_build_array(jsonb_build_object('action','claim','actor',actor,'at',now(),'request',request_id)) where id=candidate.id;
    acquired=acquired+1;
  end loop;
  result=jsonb_build_object('requested',quantity,'claimed',acquired,'available_before',available);
  insert into sales_private.prospect_requests values(org,request_id,actor,fingerprint,result);
  return result;
end $$;
revoke all on function sales_private.claim_batch(uuid,uuid,integer,uuid) from public,anon,authenticated,anka_sales_only;
create or replace function public.sales_acquisition_claim(org uuid, request_id uuid, quantity integer) returns jsonb language sql security definer set search_path='' as $$
 select sales_private.claim_batch(org,request_id,quantity,null)
$$;

create function public.sales_generation_request(org uuid,request_id uuid,quantity int) returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb; raw_limit int; j sales_private.lead_searches;
begin
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 s=public.sales_acquisition_status(org);
 if not coalesce((s->>'generation')::boolean,false) then raise exception 'Manager must enable discovery for your territory'; end if;
 select * into j from sales_private.lead_searches where id=request_id and org_id=org and agent=auth.uid();
 if found then return jsonb_build_object('id',j.id);end if;
 if s->>'job' is not null then return jsonb_build_object('id',s->>'job');end if;
 if quantity is null or quantity<=0 or quantity>least((s->>'remaining')::int,(s->>'search_listings_left')::int,20) then raise exception 'Quantity exceeds your lead allowance or daily search budget';end if;
 if not exists(select from sales_private.apify_connections where org_id=org) then raise exception 'Manager must connect Apify'; end if;
 insert into sales_private.lead_searches(id,org_id,agent,criteria,reserved_mills) values(request_id,org,auth.uid(),jsonb_build_object(
 'industry',s->>'sector','city',s->>'city','state',s->>'state','limit',quantity),quantity*6);
 return jsonb_build_object('id',request_id);
end $$;

create function public.sales_generation_service(org uuid,actor uuid,request_id uuid,op text,input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare j sales_private.lead_searches; p sales_private.acquisition_policies; credential text;
begin
 if not exists(select from sales_private.invitations i join auth.users u on u.id=i.user_id where i.organization_id=org and i.user_id=actor and i.access_level='rep'
   and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())) then raise exception 'Active Sales agent required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 select * into strict j from sales_private.lead_searches where id=request_id and org_id=org and agent=actor for update;
 if op='bind' and j.phase='starting' and input->>'runId' ~ '^[a-zA-Z0-9]{10,32}$' then
 update sales_private.lead_searches set phase='running',run_id=input->>'runId' where id=j.id;return '{"phase":"running"}';end if;
 select * into p from sales_private.acquisition_policies where org_id=org and agent_id=actor;
 if not coalesce(p.enabled and p.generation_enabled and p.sector=j.criteria->>'industry' and p.city=j.criteria->>'city' and p.generation_state=j.criteria->>'state',false) then
 update sales_private.lead_searches set phase='closed' where id=j.id and phase<>'done';return '{"phase":"closed"}';end if;
 if op='take' then
  if j.phase='reserved' and j.created_at::date<current_date then update sales_private.lead_searches set phase='closed' where id=j.id;return '{"phase":"closed"}';end if;
  if j.phase not in ('running','reserved') then return jsonb_build_object('phase',j.phase);end if;
  select v.decrypted_secret into strict credential from sales_private.apify_connections c join vault.decrypted_secrets v on v.id=c.secret where c.org_id=org;
  if j.phase='reserved' then update sales_private.lead_searches set phase='starting' where id=j.id;end if;
  return jsonb_build_object('phase',j.phase,'token',credential,'criteria',j.criteria,'runId',j.run_id);
 end if;
 if op='finish' and j.phase='running' then
  if input->>'status'='SUCCEEDED' then
   if jsonb_typeof(input->'items') is distinct from 'array' or jsonb_array_length(input->'items')>(j.criteria->>'limit')::int then raise exception 'Invalid provider results'; end if;
   update sales_private.lead_searches set phase='staged',result=input->'items',actual_usd=(input->>'cost')::numeric where id=j.id;
   return '{"phase":"staged"}';
  elsif input->>'status' in ('FAILED','TIMED-OUT','ABORTED') then
   update sales_private.lead_searches set phase='closed',actual_usd=(input->>'cost')::numeric where id=j.id;return '{"phase":"closed"}';end if;
 end if;
 return jsonb_build_object('phase',j.phase);
end $$;

create function public.sales_generation_collect(org uuid,request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare j sales_private.lead_searches; s jsonb; d jsonb; keys text[]; res jsonb; ready int=0;
begin
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 s=public.sales_acquisition_status(org);
 select * into strict j from sales_private.lead_searches where id=request_id and org_id=org and agent=auth.uid() for update;
 if j.phase='done' then return j.result;end if;
 if j.phase<>'staged' then raise exception 'Results unavailable';end if;
 if not coalesce((s->>'generation')::boolean and s->>'sector'=j.criteria->>'industry' and s->>'city'=j.criteria->>'city' and s->>'state'=j.criteria->>'state',false) then raise exception 'Territory changed';end if;
 for d in select value from jsonb_array_elements(j.result) loop
   keys=sales_private.prospect_keys(d);
   if d->>'review_group' is distinct from 'Review' or nullif(d->>'hold_reason','') is not null or coalesce(d->>'company','')='' or keys is null
      or lower(coalesce(d->>'category','')) <> all(case when s->>'sector'='HVAC' then array['hvac contractor','air conditioning contractor','air conditioning repair service','heating contractor'] else array['real estate agent','real estate agency','real estate broker','commercial real estate agency'] end)
      or d->>'industry' is distinct from s->>'sector' or lower(d->>'city') is distinct from lower(s->>'city') or sales_private.prospect_blocked(d)
      or sales_private.call_number(d->>'main_phone') is null or coalesce(d->>'source_url','') !~ '^https://'
      or exists(select from sales_private.prospects p where p.org_id=org and p.match_keys && keys)
      or exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and sales_private.prospect_keys(r.details) && keys)
      then continue;end if;
   insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state)
   values(org,j.batch_id,'Agent discovery · '||(s->>'city'),d,keys,jsonb_build_array(jsonb_build_object('source','Apify','url',d->>'source_url','date',d->>'source_date')),'ready');
   ready=ready+1;
 end loop;
 res=sales_private.claim_batch(org,j.id,(j.criteria->>'limit')::int,j.batch_id)||jsonb_build_object('eligible',ready,'phase','done','cost',j.actual_usd);
 update sales_private.lead_searches set result=res,phase='done' where id=j.id;
 return res;
end $$;

revoke all on function public.sales_generation_service(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_generation_service(uuid,uuid,uuid,text,jsonb) to service_role;
revoke all on function public.sales_generation_configure(uuid,uuid,jsonb),public.sales_generation_request(uuid,uuid,int),public.sales_generation_collect(uuid,uuid),public.sales_extra_leads(uuid,text,int,uuid,date),public.sales_acquisition_status(uuid) from public,anon,authenticated;
grant execute on function public.sales_generation_configure(uuid,uuid,jsonb),public.sales_generation_request(uuid,uuid,int),public.sales_generation_collect(uuid,uuid),public.sales_extra_leads(uuid,text,int,uuid,date),public.sales_acquisition_status(uuid) to anka_sales_only;
 then raise exception 'Choose a valid dialing city';end if;
 if region is null or region<>all(string_to_array('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY',' ')) then raise exception 'Choose a US state'; end if;
 if not exists(select from pg_catalog.pg_timezone_names where name=policy->>'timezone') then raise exception 'Unknown time zone'; end if;
 select array_agg(distinct v::int) into days from jsonb_array_elements_text(policy->'weekdays') v;
 if days is null or not days <@ array[1,2,3,4,5,6,7] then raise exception 'Choose working days';end if;
 selected_batch=nullif(policy->>'batch_id','')::uuid;
 if selected_batch is not null and not exists(select from sales_private.prospects where org_id=org and prospects.batch=selected_batch)
   and not exists(select from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=agent and p.batch_id=selected_batch)
   then raise exception 'Unknown source batch';end if;
 insert into sales_private.acquisition_policies(org_id,agent_id,batch_id,sector,city,timezone,weekdays,normal_limit,interest_threshold,reduced_limit,enabled,changed_by,generation_state,generation_enabled)
 values(org,agent,coalesce(selected_batch,gen_random_uuid()),policy->>'sector',trim(policy->>'city'),policy->>'timezone',days,20,
 (policy->>'interest_threshold')::int,least(20,(policy->>'reduced_limit')::int),(policy->>'enabled')::boolean,auth.uid(),region,(policy->>'generation_enabled')::boolean)
 on conflict(org_id,agent_id) do update set batch_id=excluded.batch_id,sector=excluded.sector,city=excluded.city,timezone=excluded.timezone,weekdays=excluded.weekdays,
 normal_limit=20,interest_threshold=excluded.interest_threshold,reduced_limit=excluded.reduced_limit,enabled=excluded.enabled,changed_by=auth.uid(),changed_at=now(),
 generation_state=excluded.generation_state,generation_enabled=excluded.generation_enabled;
end $$;

create function public.sales_extra_leads(org uuid,op text,quantity int default null,agent uuid default null,work_day date default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s jsonb; today date;
begin
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 if op='request' then
   s=public.sales_acquisition_status(org);
   if not (s->>'enabled')::boolean then raise exception 'Manager must assign a territory first'; end if;
   insert into sales_private.extra_leads values(org,auth.uid(),(s->>'day')::date,quantity,'pending',null) on conflict do nothing;
   return 'true';
 end if;
 if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Manager required';end if;
 if op='list' then return (select coalesce(jsonb_agg(jsonb_build_object('agent',x.agent,'label',a.label,'day',x.work_day,'quantity',x.requested)),'[]')
 from sales_private.extra_leads x join sales_private.contact_agents(org) a on a.id=x.agent join sales_private.acquisition_policies p on p.org_id=org and p.agent_id=x.agent
 where x.org_id=org and x.decision='pending' and x.work_day=(now() at time zone p.timezone)::date); end if;
 if op not in ('approved','declined') or op is null then raise exception 'Unknown decision';end if;
 select (now() at time zone timezone)::date into today from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=agent and enabled;
 update sales_private.extra_leads x set decision=op,decided_by=auth.uid() where x.org_id=org and x.agent=sales_extra_leads.agent and x.work_day=sales_extra_leads.work_day and x.work_day=today and x.decision='pending';
 if not found then raise exception 'Request no longer pending'; end if;return 'true';
end $$;
create function sales_private.claim_batch(org uuid, request_id uuid, quantity integer, source_batch uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); policy sales_private.acquisition_policies; available int; candidate sales_private.prospects;
  prior sales_private.prospect_requests; crm_keys jsonb; fingerprint text; acquired int=0; result jsonb; contact uuid; company uuid; firm text; phone text;
begin
  if public.sales_invited_role(org) is distinct from 'rep' then raise exception 'Sales agent required'; end if;
  if quantity is null or quantity not between 1 and 1000 or request_id is null then raise exception 'Choose 1 to 1,000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
  fingerprint=coalesce('generation:'||source_batch::text||':','acquisition:')||quantity;
  select * into prior from sales_private.prospect_requests q where q.org_id=org and q.request_id=$2;
  if found then
    if prior.actor<>actor or prior.fingerprint<>fingerprint then raise exception 'Request changed'; end if;
    return prior.result;
  end if;
  available=least(quantity,(public.sales_acquisition_status(org)->>'remaining')::int);
  select * into policy from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=actor;
  if available>0 then
    select coalesce(jsonb_object_agg(k,true),'{}') into crm_keys
      from public.sales_records r cross join lateral unnest(sales_private.prospect_keys(r.details)) k
      where r.organization_id=org and r.kind='contact';
  end if;
  for candidate in select p.* from sales_private.prospects p
    where available>0 and p.org_id=org and p.batch=coalesce(source_batch,policy.batch_id) and p.state='ready' and p.contact_id is null
      and p.person->>'industry'=policy.sector and lower(trim(p.person->>'city'))=lower(policy.city)
      and nullif(trim(p.person->>'company'),'') is not null and nullif(trim(p.person->>'hold_reason'),'') is null
      and lower(coalesce(p.person->>'review_group',''))<>'hold' and not sales_private.prospect_blocked(p.person)
      and jsonb_array_length(p.evidence)>0 and cardinality(p.match_keys)>0
      and not exists(select from sales_private.prospects other where other.org_id=org and other.id<>p.id and other.match_keys && p.match_keys)
    order by p.created_at,p.id
  loop
    exit when acquired>=available;
    phone=coalesce(sales_private.call_number(candidate.person->>'direct_phone'),sales_private.call_number(candidate.person->>'main_phone'));
    if phone is null or crm_keys ?| candidate.match_keys then continue; end if;
    firm=trim(candidate.person->>'company');
    insert into public.sales_records(organization_id,kind,name,owner_id,details)
      values(org,'contact',coalesce(nullif(candidate.person->>'name',''),nullif(candidate.person->>'owner',''),firm),actor,
      candidate.person||jsonb_strip_nulls(jsonb_build_object('phone',phone,'company_name',firm,'company_website',candidate.person->>'website',
        'email',coalesce(candidate.person->>'verified_email',candidate.person->>'public_email'),'prospect_sources',candidate.evidence,
        'brief',coalesce(nullif(candidate.person->>'brief',''),concat_ws(' ',firm||' · '||policy.city||'.',
          case when candidate.person ? 'owner_source' and candidate.person ? 'owner' then 'Owner evidence on file for '||(candidate.person->>'owner')||'.' else 'Owner unconfirmed.' end,
          case when policy.sector='HVAC' then 'Ask how dispatch tracks callbacks and warranty visits.' else 'Ask how new property inquiries are assigned and followed up.' end)),
        'acquisition_source',case when source_batch is null then 'Manager-approved pool' else 'Assigned territory search' end))) returning id into contact;
    select r.id into company from public.sales_records r where r.organization_id=org and r.owner_id=actor and r.kind='company'
      and not r.archived and lower(trim(r.name))=lower(firm) order by r.created_at limit 1;
    if company is null then
      insert into public.sales_records(organization_id,kind,name,owner_id,details)
        values(org,'company',firm,actor,jsonb_strip_nulls(jsonb_build_object('industry',policy.sector,'website',candidate.person->>'website'))) returning id into company;
    end if;
    insert into public.sales_relations(record_id,related_id,relation) values(contact,company,'company');
    insert into public.sales_tasks(record_id,assignee_id,title,due_at) values(contact,actor,'Initial call',now());
    insert into sales_private.acquisition_grants(prospect_id,contact_id,org_id,agent_id) values(candidate.id,contact,org,actor);
    update sales_private.prospects set state='assigned',contact_id=contact,revision=revision+1,
      history=history||jsonb_build_array(jsonb_build_object('action','claim','actor',actor,'at',now(),'request',request_id)) where id=candidate.id;
    acquired=acquired+1;
  end loop;
  result=jsonb_build_object('requested',quantity,'claimed',acquired,'available_before',available);
  insert into sales_private.prospect_requests values(org,request_id,actor,fingerprint,result);
  return result;
end $$;
revoke all on function sales_private.claim_batch(uuid,uuid,integer,uuid) from public,anon,authenticated,anka_sales_only;
create or replace function public.sales_acquisition_claim(org uuid, request_id uuid, quantity integer) returns jsonb language sql security definer set search_path='' as $$
 select sales_private.claim_batch(org,request_id,quantity,null)
$$;

create function public.sales_generation_request(org uuid,request_id uuid,quantity int) returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb; raw_limit int; j sales_private.lead_searches;
begin
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 s=public.sales_acquisition_status(org);
 if not coalesce((s->>'generation')::boolean,false) then raise exception 'Manager must enable discovery for your territory'; end if;
 select * into j from sales_private.lead_searches where id=request_id and org_id=org and agent=auth.uid();
 if found then return jsonb_build_object('id',j.id);end if;
 if s->>'job' is not null then return jsonb_build_object('id',s->>'job');end if;
 if quantity is null or quantity<=0 or quantity>least((s->>'remaining')::int,(s->>'search_listings_left')::int,20) then raise exception 'Quantity exceeds your lead allowance or daily search budget';end if;
 if not exists(select from sales_private.apify_connections where org_id=org) then raise exception 'Manager must connect Apify'; end if;
 insert into sales_private.lead_searches(id,org_id,agent,criteria,reserved_mills) values(request_id,org,auth.uid(),jsonb_build_object(
 'industry',s->>'sector','city',s->>'city','state',s->>'state','limit',quantity),quantity*6);
 return jsonb_build_object('id',request_id);
end $$;

create function public.sales_generation_service(org uuid,actor uuid,request_id uuid,op text,input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare j sales_private.lead_searches; p sales_private.acquisition_policies; credential text;
begin
 if not exists(select from sales_private.invitations i join auth.users u on u.id=i.user_id where i.organization_id=org and i.user_id=actor and i.access_level='rep'
   and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())) then raise exception 'Active Sales agent required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 select * into strict j from sales_private.lead_searches where id=request_id and org_id=org and agent=actor for update;
 if op='bind' and j.phase='starting' and input->>'runId' ~ '^[a-zA-Z0-9]{10,32}$' then
 update sales_private.lead_searches set phase='running',run_id=input->>'runId' where id=j.id;return '{"phase":"running"}';end if;
 select * into p from sales_private.acquisition_policies where org_id=org and agent_id=actor;
 if not coalesce(p.enabled and p.generation_enabled and p.sector=j.criteria->>'industry' and p.city=j.criteria->>'city' and p.generation_state=j.criteria->>'state',false) then
 update sales_private.lead_searches set phase='closed' where id=j.id and phase<>'done';return '{"phase":"closed"}';end if;
 if op='take' then
  if j.phase='reserved' and j.created_at::date<current_date then update sales_private.lead_searches set phase='closed' where id=j.id;return '{"phase":"closed"}';end if;
  if j.phase not in ('running','reserved') then return jsonb_build_object('phase',j.phase);end if;
  select v.decrypted_secret into strict credential from sales_private.apify_connections c join vault.decrypted_secrets v on v.id=c.secret where c.org_id=org;
  if j.phase='reserved' then update sales_private.lead_searches set phase='starting' where id=j.id;end if;
  return jsonb_build_object('phase',j.phase,'token',credential,'criteria',j.criteria,'runId',j.run_id);
 end if;
 if op='finish' and j.phase='running' then
  if input->>'status'='SUCCEEDED' then
   if jsonb_typeof(input->'items') is distinct from 'array' or jsonb_array_length(input->'items')>(j.criteria->>'limit')::int then raise exception 'Invalid provider results'; end if;
   update sales_private.lead_searches set phase='staged',result=input->'items',actual_usd=(input->>'cost')::numeric where id=j.id;
   return '{"phase":"staged"}';
  elsif input->>'status' in ('FAILED','TIMED-OUT','ABORTED') then
   update sales_private.lead_searches set phase='closed',actual_usd=(input->>'cost')::numeric where id=j.id;return '{"phase":"closed"}';end if;
 end if;
 return jsonb_build_object('phase',j.phase);
end $$;

create function public.sales_generation_collect(org uuid,request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare j sales_private.lead_searches; s jsonb; d jsonb; keys text[]; res jsonb; ready int=0;
begin
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 s=public.sales_acquisition_status(org);
 select * into strict j from sales_private.lead_searches where id=request_id and org_id=org and agent=auth.uid() for update;
 if j.phase='done' then return j.result;end if;
 if j.phase<>'staged' then raise exception 'Results unavailable';end if;
 if not coalesce((s->>'generation')::boolean and s->>'sector'=j.criteria->>'industry' and s->>'city'=j.criteria->>'city' and s->>'state'=j.criteria->>'state',false) then raise exception 'Territory changed';end if;
 for d in select value from jsonb_array_elements(j.result) loop
   keys=sales_private.prospect_keys(d);
   if d->>'review_group' is distinct from 'Review' or nullif(d->>'hold_reason','') is not null or coalesce(d->>'company','')='' or keys is null
      or lower(coalesce(d->>'category','')) <> all(case when s->>'sector'='HVAC' then array['hvac contractor','air conditioning contractor','air conditioning repair service','heating contractor'] else array['real estate agent','real estate agency','real estate broker','commercial real estate agency'] end)
      or d->>'industry' is distinct from s->>'sector' or lower(d->>'city') is distinct from lower(s->>'city') or sales_private.prospect_blocked(d)
      or sales_private.call_number(d->>'main_phone') is null or coalesce(d->>'source_url','') !~ '^https://'
      or exists(select from sales_private.prospects p where p.org_id=org and p.match_keys && keys)
      or exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and sales_private.prospect_keys(r.details) && keys)
      then continue;end if;
   insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state)
   values(org,j.batch_id,'Agent discovery · '||(s->>'city'),d,keys,jsonb_build_array(jsonb_build_object('source','Apify','url',d->>'source_url','date',d->>'source_date')),'ready');
   ready=ready+1;
 end loop;
 res=sales_private.claim_batch(org,j.id,(j.criteria->>'limit')::int,j.batch_id)||jsonb_build_object('eligible',ready,'phase','done','cost',j.actual_usd);
 update sales_private.lead_searches set result=res,phase='done' where id=j.id;
 return res;
end $$;

revoke all on function public.sales_generation_service(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_generation_service(uuid,uuid,uuid,text,jsonb) to service_role;
revoke all on function public.sales_generation_configure(uuid,uuid,jsonb),public.sales_generation_request(uuid,uuid,int),public.sales_generation_collect(uuid,uuid),public.sales_extra_leads(uuid,text,int,uuid,date),public.sales_acquisition_status(uuid) from public,anon,authenticated;
grant execute on function public.sales_generation_configure(uuid,uuid,jsonb),public.sales_generation_request(uuid,uuid,int),public.sales_generation_collect(uuid,uuid),public.sales_extra_leads(uuid,text,int,uuid,date),public.sales_acquisition_status(uuid) to anka_sales_only;
