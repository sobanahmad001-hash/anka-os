-- Bulk email data has no client table grants. Calendars read a role-scoped projection.
create table sales_private.reach_people (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations,
  address text not null, evidence text not null, consent_at timestamptz not null,
  revoked_at timestamptz, recorded_by uuid not null references auth.users, unique(org_id,address)
);
create table sales_private.reach_campaigns (
  id uuid primary key, org_id uuid not null references public.organizations, project_id uuid not null references public.projects,
  revision integer not null default 1, title text not null, sender text not null, subject text not null, body text not null,
  audience uuid[] not null, approved_revision integer, approved_by uuid references auth.users,
  state text not null default 'draft' check(state in ('draft','approved','scheduled','preparing','sending','accepted','unknown','blocked','cancelled')),
  due_at timestamptz, zone text, attempt uuid, started_at timestamptz, provider_id text, reason text,
  created_by uuid not null references auth.users, updated_at timestamptz not null default now()
);
create table sales_private.reach_approvals (
  campaign_id uuid not null references sales_private.reach_campaigns, revision integer not null, approved_by uuid not null,
  approved_at timestamptz not null default now(), snapshot jsonb not null, primary key(campaign_id,revision)
);
alter table sales_private.reach_approvals enable row level security;
revoke all on sales_private.reach_approvals from public,anon,authenticated,anka_sales_only;
create index reach_campaigns_due on sales_private.reach_campaigns(due_at) where state='scheduled';
create table sales_private.reach_dispatches (
  attempt uuid primary key, campaign_id uuid not null references sales_private.reach_campaigns, org_id uuid not null,
  revision integer not null, addresses text[] not null, instant timestamptz not null, provider_id text not null unique,
  state text not null check(state in ('sending','accepted','unknown'))
);
alter table sales_private.reach_people enable row level security;
alter table sales_private.reach_campaigns enable row level security;
alter table sales_private.reach_dispatches enable row level security;
revoke all on sales_private.reach_people,sales_private.reach_campaigns,sales_private.reach_dispatches from public,anon,authenticated,anka_sales_only;

create function sales_private.reach_eligible(org uuid, selected uuid[]) returns text[]
language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(p.address order by p.address),'{}') from sales_private.reach_people p
  where p.org_id=org and p.id=any(selected) and p.revoked_at is null and p.consent_at<=now()
    and not exists(select from sales_private.prospects z where z.org_id=org and (z.state='blocked' or sales_private.prospect_blocked(z.person))
      and ('e:'||p.address)=any(z.match_keys))
    and not exists(select from public.sales_records r where r.organization_id=org and r.kind='contact'
      and sales_private.prospect_blocked(r.details) and ('e:'||p.address)=any(sales_private.prospect_keys(r.details)))
$$;
revoke all on function sales_private.reach_eligible(uuid,uuid[]) from public,anon,authenticated,anka_sales_only;

create function public.sales_email_campaign(org uuid, op text, input jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); c sales_private.reach_campaigns; pid uuid; ids uuid[]; row_data jsonb;
  cid uuid; addr text; proof text; consent_time timestamptz; scheduled timestamptz; timezone_name text;
begin
  if actor is null or coalesce(public.sales_role(org),'') not in ('manager','admin') then
    if op='calendar' then return '[]'; end if;
    raise exception 'Authorized Sales manager, admin or owner required' using errcode='42501';
  end if;
  if op='dashboard' then return jsonb_build_object(
    'projects',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name),'[]') from public.projects p where p.organization_id=org and p.archived_at is null),
    'campaigns',(select coalesce(jsonb_agg(to_jsonb(v) order by v.updated_at desc),'[]') from
      (select id,project_id,revision,title,sender,subject,body,audience,approved_revision,state,due_at,zone,reason,updated_at
       from sales_private.reach_campaigns where org_id=org order by updated_at desc limit 200) v),
    'people',(select coalesce(jsonb_agg(to_jsonb(v) order by v.address),'[]') from
      (select id,address,evidence,consent_at,revoked_at from sales_private.reach_people where org_id=org order by address limit 1000) v));
  end if;
  if op='calendar' then return (select coalesce(jsonb_agg(to_jsonb(v)),'[]') from
    (select id,title,state,due_at,zone,(due_at at time zone zone)::date as display_day from sales_private.reach_campaigns
     where org_id=org and project_id=(input->>'project')::uuid and due_at is not null and state not in ('draft','approved')) v); end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text||':reach',0));
  if op='consent' then
    addr=lower(trim(input->>'address')); proof=trim(input->>'evidence'); consent_time=(input->>'consent_at')::timestamptz;
    if coalesce(addr,'') !~ '^[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+[.][A-Za-z]+$' or length(addr)>254
      or coalesce(length(proof),0) not between 3 and 1000 or consent_time is null or consent_time>now() then raise exception 'Document consent, address and date'; end if;
    insert into sales_private.reach_people(org_id,address,evidence,consent_at,recorded_by) values(org,addr,proof,consent_time,actor)
      on conflict(org_id,address) do nothing;
    return '{}';
  elsif op='unsubscribe' then
    update sales_private.reach_people set revoked_at=coalesce(revoked_at,now()) where id=(input->>'person')::uuid and org_id=org;
    return '{}';
  end if;
  cid=(input->>'id')::uuid;
  select * into c from sales_private.reach_campaigns z where z.org_id=org and z.id=cid for update;
  if op='save' then
    if cid is null then raise exception 'Campaign ID required'; end if;
    if c.id is not null and (c.revision is distinct from (input->>'revision')::int or c.state not in ('draft','approved','blocked','cancelled'))
      then raise exception 'Refresh the campaign before editing'; end if;
    pid=(input->>'project')::uuid;
    if not exists(select from public.projects p where p.id=pid and p.organization_id=org and p.archived_at is null)
      then raise exception 'Choose a project in this organization'; end if;
    select array_agg(distinct i::uuid order by i::uuid) into ids from jsonb_array_elements_text(input->'audience') i;
    if coalesce(cardinality(ids),0) not between 1 and 500 or cardinality(sales_private.reach_eligible(org,ids))<>cardinality(ids)
      then raise exception 'Choose up to 500 eligible, consented addresses'; end if;
    addr=lower(trim(input->>'sender'));
    if coalesce(length(trim(input->>'title')),0) not between 1 and 180 or coalesce(length(trim(input->>'body')),0) not between 1 and 32000
      or coalesce(length(trim(input->>'subject')),0) not between 1 and 240 or input->>'subject' ~ '[[:cntrl:]]'
      or coalesce(addr,'') !~ '^[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+[.][A-Za-z]+$' then raise exception 'Check campaign content and sender'; end if;
    if c.id is null then
      insert into sales_private.reach_campaigns(id,org_id,project_id,title,sender,subject,body,audience,created_by)
        values(cid,org,pid,input->>'title',addr,input->>'subject',input->>'body',ids,actor);
    else
      update sales_private.reach_campaigns set project_id=pid,title=input->>'title',sender=addr,subject=input->>'subject',body=input->>'body',
        audience=ids,state='draft',approved_revision=null,approved_by=null,revision=revision+1,due_at=null,zone=null,attempt=null,
        provider_id=null,reason=null,updated_at=now() where id=cid;
    end if;
    return '{}';
  end if;
  if c.id is null or c.revision is distinct from (input->>'revision')::int then raise exception 'Campaign changed or unavailable'; end if;
  if op='approve' and c.state='draft' then
    if cardinality(sales_private.reach_eligible(org,c.audience))<>cardinality(c.audience) then raise exception 'Audience changed'; end if;
    insert into sales_private.reach_approvals(campaign_id,revision,approved_by,snapshot)
      values(c.id,c.revision,actor,jsonb_build_object('sender',c.sender,'subject',c.subject,'body',c.body,
        'addresses',sales_private.reach_eligible(org,c.audience),'project',c.project_id));
    update sales_private.reach_campaigns set state='approved',approved_by=actor,approved_revision=revision,updated_at=now() where id=cid;
  elsif op='schedule' and c.state in ('approved','scheduled') and c.approved_revision=c.revision then
    timezone_name=input->>'zone';
    if not exists(select from pg_timezone_names where name=timezone_name) then raise exception 'Choose a valid time zone'; end if;
    scheduled=(input->>'local_time')::timestamp at time zone timezone_name;
    if scheduled is null or scheduled<=now() or extract(isodow from scheduled at time zone 'America/Chicago')>5
      or scheduled at time zone timezone_name<>(input->>'local_time')::timestamp then raise exception 'Choose a future weekday and valid local time'; end if;
    update sales_private.reach_campaigns set state='scheduled',due_at=scheduled,zone=timezone_name,updated_at=now() where id=cid;
  elsif op='cancel' and c.state in ('approved','scheduled','preparing') then
    update sales_private.reach_campaigns set state='cancelled',attempt=null,updated_at=now() where id=cid;
  else raise exception 'Action unavailable in this campaign state'; end if;
  return '{}';
end $$;
revoke all on function public.sales_email_campaign(uuid,text,jsonb) from public,anon;
grant execute on function public.sales_email_campaign(uuid,text,jsonb) to authenticated,anka_sales_only;

-- Only the private worker supplies its clock and delivery receipt.
create function public.sales_reach_worker(org uuid, op text, tick timestamptz, input jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare c sales_private.reach_campaigns; addresses text[]; used_daily int; used_monthly int; unique_monthly int;
  today date=(tick at time zone 'America/Chicago')::date; token uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(org::text||':reach',0));
  if op='claim' then
    update sales_private.reach_campaigns set state='blocked',reason='Preparation interrupted. Review before retrying.'
      where org_id=org and state='preparing' and started_at<tick-interval '15 minutes';
    select * into c from sales_private.reach_campaigns z where z.org_id=org and z.state='scheduled' and z.due_at<=tick
      order by z.due_at,z.id limit 1 for update;
    if not found then return '{}'; end if;
    token=gen_random_uuid();
    update sales_private.reach_campaigns set state='preparing',attempt=token,started_at=tick,updated_at=tick where id=c.id;
  elsif op='reconcile' then
    select * into c from sales_private.reach_campaigns z where z.org_id=org and z.state in ('sending','unknown') and z.provider_id is not null
      and z.started_at<=tick-interval '2 minutes' order by z.updated_at,z.id limit 1;
    if not found then return '{}';end if;
    update sales_private.reach_campaigns set updated_at=tick where id=c.id;
    return jsonb_build_object('id',c.id,'attempt',c.attempt,'provider_id',c.provider_id);
  else
    token=(input->>'attempt')::uuid;
    select * into c from sales_private.reach_campaigns z where z.org_id=org and z.id=(input->>'id')::uuid and z.attempt=token for update;
    if not found then return '{"state":"inactive"}';end if;
  end if;
  if op='settle' and c.state in ('sending','unknown') then
    if coalesce(input->>'state','') not in ('accepted','unknown') then raise exception 'Unsupported receipt';end if;
    update sales_private.reach_dispatches set state=input->>'state' where attempt=token;
    update sales_private.reach_campaigns set state=input->>'state',updated_at=tick where id=c.id;
    return jsonb_build_object('state',input->>'state');
  end if;
  if op not in ('claim','dispatch','block') or (op<>'claim' and c.state<>'preparing') then return '{"state":"inactive"}'; end if;
  addresses=sales_private.reach_eligible(org,c.audience);
  if op='block' or c.approved_revision is distinct from c.revision or extract(isodow from today)>5 or cardinality(addresses)<>cardinality(c.audience) then
    update sales_private.reach_campaigns set state='blocked',reason=case when op='block' then 'Provider preparation or audience verification failed.'
      else 'Schedule, approval or consent changed. Review before sending.' end,updated_at=tick where id=c.id;
    return '{"state":"blocked"}';
  end if;
  if op='claim' then return jsonb_build_object('id',c.id,'attempt',token,'title',c.title,'subject',c.subject,'body',c.body,'sender',c.sender,'addresses',addresses,'revision',c.revision); end if;
  select coalesce(sum(cardinality(d.addresses)) filter(where (d.instant at time zone 'America/Chicago')::date=today),0),
         coalesce(sum(cardinality(d.addresses)),0) into used_daily,used_monthly from sales_private.reach_dispatches d where d.org_id=org
         and date_trunc('month',d.instant at time zone 'America/Chicago')=date_trunc('month',today::timestamp);
  select count(distinct email) into unique_monthly from (select unnest(addresses) email union all select unnest(d.addresses)
    from sales_private.reach_dispatches d where d.org_id=org and date_trunc('month',d.instant at time zone 'America/Chicago')=date_trunc('month',today::timestamp)) recipients;
  if used_daily+cardinality(addresses)>500 or used_monthly+cardinality(addresses)>3500 or unique_monthly>500
    or input->'addresses' is distinct from to_jsonb(addresses) or nullif(input->>'provider_id','') is null then
    update sales_private.reach_campaigns set state='blocked',reason='Sending limit or approved audience mismatch.',updated_at=tick where id=c.id;
    return '{"state":"blocked"}';
  end if;
  insert into sales_private.reach_dispatches values(token,c.id,org,c.revision,addresses,tick,input->>'provider_id','sending');
  update sales_private.reach_campaigns set state='sending',provider_id=input->>'provider_id',started_at=tick,updated_at=tick where id=c.id;
  return '{"state":"sending"}';
end $$;
revoke all on function public.sales_reach_worker(uuid,text,timestamptz,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_reach_worker(uuid,text,timestamptz,jsonb) to service_role;
