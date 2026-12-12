-- Policies are opt-in. Only individually approved private prospects can be claimed.
create table sales_private.acquisition_policies (
  org_id uuid not null references public.organizations,
  agent_id uuid not null references auth.users,
  batch_id uuid not null,
  sector text not null check (sector in ('HVAC','U.S. Real Estate')),
  city text not null check (length(trim(city)) between 1 and 100),
  timezone text not null,
  weekdays integer[] not null,
  normal_limit integer not null check (normal_limit between 1 and 1000),
  interest_threshold integer not null check (interest_threshold between 1 and 1000),
  reduced_limit integer not null check (reduced_limit between 0 and normal_limit),
  enabled boolean not null,
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  primary key(org_id,agent_id)
);
create table sales_private.acquisition_grants (
  prospect_id uuid primary key references sales_private.prospects,
  contact_id uuid unique not null references public.sales_records,
  org_id uuid not null,
  agent_id uuid not null,
  granted_at timestamptz not null default now()
);
create index sales_acquisition_agent_day on sales_private.acquisition_grants(org_id,agent_id,granted_at);
alter table sales_private.acquisition_policies enable row level security;
alter table sales_private.acquisition_grants enable row level security;
revoke all on sales_private.acquisition_policies,sales_private.acquisition_grants from public,anon,authenticated,anka_sales_only;

create function public.sales_acquisition_team(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Sales manager required'; end if;
  return jsonb_build_object(
    'agents',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'label',a.label,'policy',to_jsonb(p)) order by a.label),'[]')
      from sales_private.contact_agents(org) a left join sales_private.acquisition_policies p on p.org_id=org and p.agent_id=a.id),
    'batches',public.sales_prospect_list(org,null));
end $$;

create function public.sales_acquisition_configure(org uuid, agent uuid, policy jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare days integer[]; selected_batch uuid=(policy->>'batch_id')::uuid;
begin
  if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Sales manager required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
  if not exists(select from sales_private.contact_agents(org) a where a.id=agent) then raise exception 'Choose an active agent'; end if;
  if not exists(select from sales_private.prospects p where p.org_id=org and p.batch=selected_batch)
    then raise exception 'Choose a batch in your organization'; end if;
  if not exists(select from pg_catalog.pg_timezone_names where name=policy->>'timezone') then raise exception 'Unknown time zone'; end if;
  select array_agg(distinct v::int) into days from jsonb_array_elements_text(policy->'weekdays') v;
  if days is null or not days <@ array[1,2,3,4,5,6,7] then raise exception 'Choose working days'; end if;
  insert into sales_private.acquisition_policies values(org,agent,selected_batch,policy->>'sector',trim(policy->>'city'),policy->>'timezone',
    days,(policy->>'normal_limit')::int,(policy->>'interest_threshold')::int,(policy->>'reduced_limit')::int,
    (policy->>'enabled')::boolean,auth.uid(),now())
  on conflict(org_id,agent_id) do update set batch_id=excluded.batch_id,sector=excluded.sector,city=excluded.city,
    timezone=excluded.timezone,weekdays=excluded.weekdays,normal_limit=excluded.normal_limit,interest_threshold=excluded.interest_threshold,
    reduced_limit=excluded.reduced_limit,enabled=excluded.enabled,changed_by=excluded.changed_by,changed_at=now();
end $$;

create function public.sales_acquisition_status(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid=auth.uid(); policy sales_private.acquisition_policies; claimed int; interested int; allowance int; local_day date;
begin
  if public.sales_invited_role(org) is distinct from 'rep' then raise exception 'Sales agent required'; end if;
  select * into policy from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=actor;
  if not found or not policy.enabled then return jsonb_build_object('enabled',false,'remaining',0); end if;
  local_day=(now() at time zone policy.timezone)::date;
  select count(*) into claimed from sales_private.acquisition_grants g where g.org_id=org and g.agent_id=actor
    and g.granted_at >= (local_day::timestamp at time zone policy.timezone)
    and g.granted_at < ((local_day+1)::timestamp at time zone policy.timezone);
  select count(*) into interested from public.sales_records r
  cross join lateral (select a.id, a.occurred_at, coalesce(a.details->>'outcome',split_part(a.summary,' · ',1)) as disposition
    from public.sales_activities a where a.record_id=r.id and coalesce(a.details->>'outcome',split_part(a.summary,' · ',1))
    in ('Interested','Appointment booked','Not interested') order by a.occurred_at desc,a.id desc limit 1) latest
  where r.organization_id=org and r.owner_id=actor and r.kind='contact' and not r.archived
    and not sales_private.prospect_blocked(r.details) and latest.disposition='Interested'
    and exists(select from public.sales_tasks t where t.record_id=r.id and t.completed_at is null and t.assignee_id=actor
      and (t.activity_id=latest.id or t.due_at>=latest.occurred_at and t.title<>'Initial call'));
  allowance=case when not extract(isodow from local_day)::int=any(policy.weekdays) then 0
    when interested>=policy.interest_threshold then policy.reduced_limit else policy.normal_limit end;
  return jsonb_build_object('enabled',true,'allowance',allowance,'claimed',claimed,'remaining',greatest(0,allowance-claimed),
    'interested',interested,'city',policy.city,'sector',policy.sector,'day',local_day,'timezone',policy.timezone);
end $$;

create function public.sales_acquisition_claim(org uuid, request_id uuid, quantity integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); policy sales_private.acquisition_policies; available int; candidate sales_private.prospects;
  prior sales_private.prospect_requests; crm_keys jsonb; fingerprint text; acquired int=0; result jsonb; contact uuid; company uuid; firm text; phone text;
begin
  if public.sales_invited_role(org) is distinct from 'rep' then raise exception 'Sales agent required'; end if;
  if quantity is null or quantity not between 1 and 1000 or request_id is null then raise exception 'Choose 1 to 1,000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
  fingerprint='acquisition:'||quantity;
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
    where available>0 and p.org_id=org and p.batch=policy.batch_id and p.state='ready' and p.contact_id is null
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
        'acquisition_source','Manager-approved pool'))) returning id into contact;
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

revoke all on function public.sales_acquisition_team(uuid),public.sales_acquisition_configure(uuid,uuid,jsonb),
  public.sales_acquisition_status(uuid),public.sales_acquisition_claim(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.sales_acquisition_team(uuid),public.sales_acquisition_configure(uuid,uuid,jsonb),
  public.sales_acquisition_status(uuid),public.sales_acquisition_claim(uuid,uuid,integer) to anka_sales_only;

-- Resume public website checks only for records the requesting agent still owns.
create function public.sales_acquisition_web_queue(org uuid) returns setof uuid
language plpgsql stable security definer set search_path='' as $$
begin
  if public.sales_invited_role(org) is distinct from 'rep' then raise exception 'Sales agent required'; end if;
  return query select r.id from sales_private.acquisition_grants g
    join public.sales_records r on r.id=g.contact_id and r.organization_id=g.org_id
    where g.org_id=org and g.agent_id=auth.uid() and r.owner_id=auth.uid() and not r.archived
      and not sales_private.prospect_blocked(r.details) and nullif(trim(r.details->>'website'),'') is not null
      and not exists(select from sales_private.web_checks w where w.org_id=org and w.method='site'
        and starts_with(w.subject_key,'contact:'||r.id||':'))
    order by g.granted_at,r.id;
end $$;
revoke all on function public.sales_acquisition_web_queue(uuid) from public,anon,authenticated;
grant execute on function public.sales_acquisition_web_queue(uuid) to anka_sales_only;
