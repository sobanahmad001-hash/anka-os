-- Additive, private state. No campaign, allocation, job or spend is seeded.
create table sales_private.supply_campaigns(
 id uuid primary key default gen_random_uuid(), org uuid not null references public.organizations,
 pipeline uuid not null references public.sales_pipelines, author uuid not null,
 spec jsonb not null, budget numeric(12,2) not null check(budget>=0),
 status text not null check(status in ('pending','returned','approved','live','paused')),
 revision integer not null default 1, started timestamptz, history jsonb not null default '[]'
);
create index supply_org on sales_private.supply_campaigns(org);
create table sales_private.supply_costs(
 id uuid primary key, campaign uuid not null references sales_private.supply_campaigns,
 amount numeric(13,3) not null check(amount>0), actor uuid, note text not null,
 job uuid unique references sales_private.lead_searches, logged timestamptz not null default now()
);
create table sales_private.supply_links(
 prospect uuid primary key references sales_private.prospects,
 campaign uuid not null references sales_private.supply_campaigns, source text not null,
 decision text not null, reviewer uuid not null, approved_at timestamptz not null default now()
);
-- Existing inbound and recycled contacts stay in the CRM and never become new inventory.
create table sales_private.supply_existing(
 campaign uuid not null references sales_private.supply_campaigns, contact uuid not null references public.sales_records,
 reviewer uuid not null, source text not null, reason text not null, reviewed timestamptz not null default now(),
 primary key(campaign,contact)
);
alter table sales_private.supply_existing enable row level security;
revoke all on sales_private.supply_existing from public,anon,authenticated,anka_sales_only,service_role;
create index supply_by_campaign on sales_private.supply_links(campaign);
alter table sales_private.supply_campaigns enable row level security;
alter table sales_private.supply_costs enable row level security;
alter table sales_private.supply_links enable row level security;
revoke all on sales_private.supply_campaigns,sales_private.supply_costs,sales_private.supply_links from public,anon,authenticated,anka_sales_only,service_role;

create function sales_private.supply_used(c uuid) returns numeric
language sql stable security definer set search_path='' as $$
 select coalesce(sum(greatest(k.amount,j.actual_usd)),0) from sales_private.supply_costs k
 left join sales_private.lead_searches j on j.id=k.job where k.campaign=c
$$;

create function sales_private.supply_fit(p sales_private.prospects,c sales_private.supply_campaigns) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(p.org_id=c.org and c.status='live' and p.contact_id is null
 and p.state in ('ready','review') and p.person->>'industry'=c.spec->>'sector'
 and lower(trim(p.person->>'city'))=lower(c.spec->>'city')
 and (coalesce(c.spec->>'region','')='' or coalesce(nullif(upper(p.person->>'region'),''),
 substring(upper(p.person->>'address') from '[, ]([A-Z]{2})[ ,]+[0-9]{5}'))=c.spec->>'region')
 and nullif(trim(p.person->>'hold_reason'),'') is null and lower(coalesce(p.person->>'review_group',''))<>'hold'
 and not sales_private.prospect_blocked(p.person)
 and not sales_private.sales_stopped(p.org_id,null,p.person,'phone')
 and sales_private.call_number(coalesce(nullif(trim(p.person->>'main_phone'),''),p.person->>'direct_phone')) is not null
 and jsonb_array_length(p.evidence)>0 and cardinality(p.match_keys)>0
 and not exists(select from sales_private.prospects x where x.org_id=p.org_id and x.id<>p.id and x.match_keys && p.match_keys)
 and not exists(select from public.sales_records r where r.organization_id=p.org_id and r.kind='contact'
 and sales_private.prospect_keys(r.details) && p.match_keys),false)
$$;

create function public.sales_supply(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org);
begin
 if org is distinct from '8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' or lvl not in ('manager','admin') then raise insufficient_privilege;end if;
 perform public.sales_prospect_list(org,null);
 return jsonb_build_object('role',lvl,
 'businesses',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name)
 from public.sales_pipelines where organization_id=$1 and sales_private.pipeline_manager($1,id,auth.uid())),'[]'),
 'campaigns',coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object(
 'mine',c.author=auth.uid(),'committed',sales_private.supply_used(c.id),
 'logged',(select coalesce(sum(case when k.job is null then k.amount else j.actual_usd end),0)
 from sales_private.supply_costs k left join sales_private.lead_searches j on j.id=k.job where k.campaign=c.id),
 'pendingCosts',(select count(*) from sales_private.supply_costs k join sales_private.lead_searches j on j.id=k.job where k.campaign=c.id and j.actual_usd is null)
 ) order by c.started desc nulls first,c.id) from sales_private.supply_campaigns c where c.org=$1 and sales_private.pipeline_manager($1,c.pipeline,auth.uid())),'[]'),
 'policies',coalesce((select jsonb_agg(jsonb_build_object('id',a.agent_id,'weekdays',a.weekdays,'capacity',
 case when (sales_private.lead_day($1,a.agent_id)->>'interested')::int>=a.interest_threshold then a.reduced_limit else a.normal_limit end))
 from sales_private.acquisition_policies a where a.org_id=$1 and a.enabled),'[]'),
 'existing',coalesce((select jsonb_agg(jsonb_build_object('campaign',l.campaign,'contact',l.contact,'source',l.source,'since',l.reviewed))
 from sales_private.supply_existing l join sales_private.supply_campaigns c on c.id=l.campaign where c.org=$1 and sales_private.pipeline_manager($1,c.pipeline,auth.uid())),'[]'),
 'stock',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'revision',p.revision,'batch',p.batch,'state',p.state,
 'name',coalesce(p.person->>'company',p.person->>'name'),'campaign',l.campaign,'contact',p.contact_id,
 'since',l.approved_at,'region',coalesce(nullif(upper(p.person->>'region'),''),substring(upper(p.person->>'address') from '[, ]([A-Z]{2})[ ,]+[0-9]{5}')),
 'source',coalesce(l.source,p.evidence->0->>'source'),'eligible',case when p.state='ready' then sales_private.supply_fit(p,c) else false end)
 order by p.created_at,p.id) from sales_private.prospects p left join sales_private.supply_links l on l.prospect=p.id
 left join sales_private.supply_campaigns c on c.id=l.campaign and c.org=p.org_id where p.org_id=$1 and (l.prospect is null or sales_private.pipeline_manager($1,c.pipeline,auth.uid()))),'[]'));
end $$;

create function public.sales_supply_change(org uuid,operation text,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org); actor uuid=auth.uid(); c sales_private.supply_campaigns;
 s jsonb=payload->'spec'; cost numeric; next_status text; msg text=trim(coalesce(payload->>'note',''));
 ev jsonb; d jsonb; keys text[]; key_id uuid=(payload->>'id')::uuid;
begin
 if org is distinct from '8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' then raise insufficient_privilege;end if;
 if octet_length(payload::text)>10000 or length(msg)>500 then raise invalid_parameter_value;end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 ev=jsonb_build_object('at',now(),'actor',actor,'action',operation,'note',msg);
 if operation='contribute' and lvl in ('manager','rep') then
  d=jsonb_build_object('company',trim(payload->>'company'),'city',trim(payload->>'city'),'industry',payload->>'sector',
   'main_phone',trim(payload->>'phone'),'research',msg,'region',upper(trim(payload->>'region')));
  keys=sales_private.prospect_keys(d);
  if coalesce(length(d->>'company'),0)=0 or coalesce(length(d->>'city'),0)=0 or msg=''
   or coalesce(d->>'industry','') not in ('HVAC','U.S. Real Estate') or sales_private.call_number(d->>'main_phone') is null
   or coalesce(payload->>'url','') !~* '^https?://[^[:space:]/]+[^[:space:]]*$' or keys is null then raise exception 'Check company, territory, evidence and phone';end if;
  -- Return the same acknowledgement for duplicates and restricted records. Never reveal another agent’s contact.
  if not exists(select from sales_private.prospects p where p.org_id=$1 and p.match_keys && keys)
   and not exists(select from public.sales_records r where r.organization_id=$1 and r.kind='contact' and sales_private.prospect_keys(r.details) && keys)
   and not sales_private.sales_stopped(org,null,d,'phone') then
   insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state,history)
   values(org,gen_random_uuid(),'Team research · '||current_date,d,keys,jsonb_build_array(jsonb_build_object(
   'source','Team research','url',payload->>'url','date',current_date)),'review',jsonb_build_array(ev));
  end if;
  return actor;
 end if;
 if org is distinct from '8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' or lvl not in ('manager','admin') then raise insufficient_privilege;end if;
 perform public.sales_prospect_list(org,null);
 if operation in ('hold','release') and msg<>'' then
  update sales_private.prospects p set state=case operation when 'release' then 'review' else 'hold' end,
   history=p.history||jsonb_build_array(ev||jsonb_build_object('prior_reason',p.person->>'hold_reason')),
   person=case operation when 'release' then p.person-'hold_reason'-'review_group' else p.person||jsonb_build_object('hold_reason',msg) end,
   revision=revision+1
   where p.org_id=$1 and p.id=key_id and p.revision=(payload->>'revision')::int and p.contact_id is null
   and p.state=case operation when 'release' then 'hold' else 'review' end
   and not sales_private.prospect_blocked(p.person);
  if not found then raise exception 'Check the prospect status and refresh.';end if;
  return key_id;
 end if;
 if operation='propose' then
  if lvl<>'manager' or key_id is null then raise insufficient_privilege;end if;
  if exists(select from sales_private.supply_campaigns x where x.id=key_id and x.org=$1 and x.author=actor and x.spec=s) then return key_id;end if;
  c.id=key_id;c.author=actor;c.org=org;c.history='[]';c.revision=0;
 else
  select * into strict c from sales_private.supply_campaigns x where x.org=$1 and x.id=key_id for update;
  if not sales_private.pipeline_manager(org,c.pipeline,actor) then raise insufficient_privilege;end if;
  if c.revision is distinct from (payload->>'revision')::int then raise exception 'Campaign changed. Refresh and review.';end if;
 end if;
 if operation='link' and c.status='live' and msg<>'' and payload->>'source' in ('Inbound','Recycled','Existing contact') then
  perform 1 from public.sales_records r where r.id=(payload->>'contact')::uuid and r.organization_id=$1
   and not r.archived and r.kind='contact' and r.owner_id is not distinct from (payload->>'owner')::uuid
   and not sales_private.prospect_blocked(r.details) and not sales_private.sales_declined(r.id)
   and not sales_private.sales_stopped($1,r.id,r.details,'phone')
   and not exists(select from sales_private.contact_inactivity i where i.contact=r.id and i.restored_at is null)
   and not exists(select from sales_private.customer_relationships h where h.contact=r.id and h.hold)
   and not exists(select from sales_private.supply_links l join sales_private.prospects p on p.id=l.prospect
    join sales_private.supply_campaigns y on y.id=l.campaign where p.contact_id=r.id and y.pipeline=c.pipeline)
   and not exists(select from sales_private.supply_existing x join sales_private.supply_campaigns y on y.id=x.campaign
    where x.contact=r.id and y.pipeline=c.pipeline) for update;
  if not found then raise exception 'Check current owner, restrictions or existing business attribution.';end if;
  insert into sales_private.supply_existing(campaign,contact,reviewer,source,reason)
   values(c.id,(payload->>'contact')::uuid,actor,payload->>'source',msg);
  return c.id;
 end if;
 if operation='propose' or (operation='revise' and c.status='returned' and c.author=actor and lvl='manager') then
  if jsonb_typeof(s) is distinct from 'object' or exists(select from unnest(array['title','service','goal','audience','city','sector','sources','limits']) f
    where jsonb_typeof(s->f) is distinct from 'string' or length(trim(s->>f)) not between 1 and 500)
   or s->>'sector' not in ('HVAC','U.S. Real Estate') or coalesce(s->>'region','') !~ '^([A-Z]{2})?$'
   or coalesce(s->>'budget','') !~ '^[0-9]{1,9}([.][0-9]{1,2})?$'
   or coalesce(s->>'automatic','') not in ('yes','no') or s->>'city'<>trim(s->>'city') or not exists(select from public.sales_pipelines b where b.id=(s->>'pipeline')::uuid and b.organization_id=$1 and sales_private.pipeline_manager($1,b.id,actor))
   then raise exception 'Complete the strategy, business and USD budget.';end if;
  c.pipeline=(s->>'pipeline')::uuid;c.spec=s;c.budget=(s->>'budget')::numeric;next_status='pending';
  ev=ev||jsonb_build_object('proposal',s);
 elsif operation in ('approve','return') and c.status='pending' and lvl='admin' and sales_private.business_admin(org) and actor<>c.author then
  if operation='return' and msg='' then raise exception 'Give the manager a reason';end if;
  next_status=case operation when 'approve' then 'approved' else 'returned' end;
 elsif operation='launch' and lvl='manager' and c.status in ('approved','paused') then
  if c.spec->>'automatic'='yes' and exists(select from sales_private.supply_campaigns x where x.org=$1 and x.id<>c.id and x.status='live' and x.spec->>'automatic'='yes'
    and lower(x.spec->>'city')=lower(c.spec->>'city') and x.spec->>'sector'=c.spec->>'sector'
    and (coalesce(x.spec->>'region','')='' or coalesce(c.spec->>'region','')='' or x.spec->>'region'=c.spec->>'region'))
  then raise exception 'Pause the overlapping territory campaign before switching.';end if;
  next_status='live';c.started=coalesce(c.started,now());
 elsif operation='pause' and c.status='live' then next_status='paused';
 elsif operation='cost' and c.status='live' and lvl='manager' and msg<>'' and payload->>'amount' ~ '^[0-9]{1,9}([.][0-9]{1,2})?$' then
  cost=(payload->>'amount')::numeric;
  if cost<=0 or cost+sales_private.supply_used(c.id)>c.budget then raise exception 'Amount outside the approved budget';end if;
  insert into sales_private.supply_costs(id,campaign,amount,actor,note) values((payload->>'request')::uuid,c.id,cost,actor,msg);
  ev=ev||jsonb_build_object('amount',cost);next_status=c.status;
 else raise insufficient_privilege;end if;
 c.history=c.history||jsonb_build_array(ev);
 if operation='propose' then
  insert into sales_private.supply_campaigns(id,org,pipeline,author,spec,budget,status,history)
  values(c.id,org,c.pipeline,c.author,c.spec,c.budget,next_status,c.history);
 else
  update sales_private.supply_campaigns set status=next_status,revision=c.revision+1,history=c.history,
   spec=c.spec,pipeline=c.pipeline,budget=c.budget,started=c.started where id=c.id;
 end if;
 return c.id;
end $$;

-- Confine the new workflow to the Anka Sales tenant. Preserve the existing
-- transaction, request receipts, match checks, grants and notes-only importer.
create function sales_private.supply_guard(p sales_private.prospects, op text, v jsonb, batch jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare c sales_private.supply_campaigns; dest uuid=(v->>'agent')::uuid; reason text=trim(coalesce(v->>'reason',''));
begin
 if sales_private.customer_role(p.org_id) not in ('manager','admin') then raise insufficient_privilege;end if;
 select * into c from sales_private.supply_campaigns x where x.org=p.org_id and x.id=(v->>'campaign')::uuid and x.status='live' for update;
 if not found or not sales_private.pipeline_manager(p.org_id,c.pipeline,auth.uid()) then raise exception 'Choose a live, owner-approved campaign.';end if;
 if op='approve' then
  if length(reason) not between 1 and 500 or not sales_private.supply_fit(p,c) then raise exception 'Check reason, duplicates, restrictions, evidence and territory. Holds cannot be approved.';end if;
  insert into sales_private.supply_links(prospect,campaign,source,decision,reviewer)
   values(p.id,c.id,coalesce(p.evidence->0->>'source','Unknown'),reason,auth.uid());
 else
  if exists(select from sales_private.supply_links l where l.prospect=p.id and l.campaign<>c.id) or
   not exists(select from sales_private.acquisition_policies a where a.org_id=p.org_id and a.agent_id=dest and a.enabled
   and a.sector=c.spec->>'sector' and lower(trim(a.city))=lower(c.spec->>'city')
   and (coalesce(c.spec->>'region','')='' or a.generation_state=c.spec->>'region')
   and (coalesce(nullif(upper(p.person->>'region'),''),substring(upper(p.person->>'address') from '[, ]([A-Z]{2})[ ,]+[0-9]{5}'),a.generation_state) is not distinct from a.generation_state))
   or sales_private.business_role(p.org_id,dest) is distinct from 'rep' then raise exception 'Choose an available agent with a matching territory.';end if;
  if op='assign' then
   if not sales_private.supply_fit(p,c) or not exists(select from sales_private.supply_links where prospect=p.id and campaign=c.id)
    or (select count(*) from jsonb_array_elements(batch) x where (x->>'agent')::uuid=dest)>
    coalesce((sales_private.lead_day(p.org_id,dest)->>'remaining')::integer,0)
   then raise exception 'Campaign, restrictions or daily allowance changed. Refresh the split.';end if;
  else
   if length(reason) not between 1 and 500 or exists(select from sales_private.supply_links where prospect=p.id and campaign<>c.id)
    or lower(trim(p.person->>'city')) is distinct from lower(c.spec->>'city') or p.person->>'industry' is distinct from c.spec->>'sector'
    or sales_private.sales_declined(p.contact_id)
    or exists(select from sales_private.contact_inactivity i where i.contact=p.contact_id and i.restored_at is null)
    or exists(select from sales_private.customer_relationships r where r.contact=p.contact_id and (r.hold or r.due is not null))
    or exists(select from sales_private.sales_meetings m where m.contact=p.contact_id and m.state in ('accepted','pending'))
    or exists(select from public.sales_records r where r.id=p.contact_id and sales_private.sales_stopped(p.org_id,r.id,r.details,'phone'))
   then raise exception 'Check transfer reason, campaign, restrictions and outstanding work before moving.';end if;
  end if;
 end if;
end $$;

do $migration$
declare f text=pg_get_functiondef('public.sales_prospect_action(uuid,uuid,text,jsonb,text)'::regprocedure);
 inactive text=pg_get_functiondef('public.sales_change_inactivity(uuid,jsonb,text,text,text,uuid)'::regprocedure);
 anchor text='select coalesce(jsonb_object_agg(k,v),''{}'') into lookup';
begin
 if position(anchor in f)=0 or position('d=p.person;' in f)=0 or position('if operation=''move'' and (' in inactive)=0 then raise exception 'Check the current Sales procedures';end if;
 -- Validate the complete batch before a single grant is consumed.
 execute replace(replace(f,anchor,$new$
 if org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' and action in ('approve','assign','reassign') then
  for item in select value from jsonb_array_elements(items) order by value->>'id' loop
   select * into strict p from sales_private.prospects z where z.org_id=org and z.id=(item->>'id')::uuid for update;
   if p.revision is distinct from (item->>'revision')::int then raise exception 'Refresh the changed batch';end if;
   perform sales_private.supply_guard(p,action,item,items);
  end loop;
 end if;
 $new$||anchor),'d=p.person;',$new$d=p.person;
 if action in ('approve','assign','reassign') and org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' then
  note=note||jsonb_build_object('campaign',item->>'campaign','reason',item->>'reason');
  if action='assign' then
   d=d||jsonb_build_object('lead_campaign',item->>'campaign','acquisition_source',p.evidence->0->>'source',
    'prospect_zone',coalesce(nullif(d->>'prospect_zone',''),(select a.timezone from sales_private.acquisition_policies a where a.org_id=org and a.agent_id=(item->>'agent')::uuid)));
  end if;
 end if;$new$);
 execute replace(inactive,'if operation=''move'' and (',$new$
 if operation='restore' and org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' and not mgr
 then raise exception 'Ask a manager to review and restore this contact.';end if;
 if operation='move' and ($new$);
end $migration$;

-- Charge automatic discovery at reservation time under the same transaction lock.
create function sales_private.supply_reserve() returns trigger
language plpgsql security definer set search_path='' as $$
declare c sales_private.supply_campaigns;
begin
 if new.org_id<>'8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended(new.org_id::text||'sales-b2b-intake',0));
 select * into c from sales_private.supply_campaigns x where x.org=new.org_id and x.status='live'
 and x.spec->>'automatic'='yes' and x.spec->>'sector'=new.criteria->>'industry'
 and lower(x.spec->>'city')=lower(new.criteria->>'city')
 and (coalesce(x.spec->>'region','')='' or x.spec->>'region'=new.criteria->>'state') for update;
 if not found or sales_private.supply_used(c.id)+new.reserved_mills/1000.0>c.budget then
  if new.criteria->>'mode'='auto' and tg_when='BEFORE' then return null;end if;
  raise exception 'Automatic research needs an active strategy and available budget.';end if;
 if tg_when='BEFORE' then return new;end if;
 insert into sales_private.supply_costs(id,campaign,amount,job,note)
 values(new.id,c.id,new.reserved_mills/1000.0,new.id,'Discovery reservation');
 return new;
end $$;
create trigger supply_check before insert on sales_private.lead_searches for each row execute function sales_private.supply_reserve();
create trigger supply_reserve after insert on sales_private.lead_searches for each row execute function sales_private.supply_reserve();
revoke all on function sales_private.supply_used(uuid),sales_private.supply_fit(sales_private.prospects,sales_private.supply_campaigns),
 sales_private.supply_guard(sales_private.prospects,text,jsonb,jsonb),sales_private.supply_reserve(),
 public.sales_supply(uuid),public.sales_supply_change(uuid,text,jsonb)
 from public,anon,authenticated,anka_sales_only,service_role;
grant execute on function public.sales_supply(uuid), public.sales_supply_change(uuid,text,jsonb) to authenticated,anka_sales_only;
notify pgrst,'reload schema';
