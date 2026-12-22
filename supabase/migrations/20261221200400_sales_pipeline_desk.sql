-- The pipeline is the business key. No guessed services or routing defaults.
create table sales_private.service_catalog (
 org uuid not null references public.organizations(id),
 pipeline uuid primary key references public.sales_pipelines(id),
 services text[] not null, receiver uuid not null references auth.users(id),
 revision bigint not null default 1, changed_by uuid not null, changed_at timestamptz not null default now()
);
create table sales_private.proposal_versions (
 org uuid not null, pipeline uuid not null references public.sales_pipelines(id),
 deal uuid not null references public.sales_records(id), version bigint not null,
 author uuid not null, request uuid not null, content text not null,
 saved timestamptz not null default clock_timestamp(),
 primary key(deal,version),unique(author,request)
);
alter table sales_private.service_catalog enable row level security;
alter table sales_private.proposal_versions enable row level security;
revoke all on sales_private.service_catalog,sales_private.proposal_versions from public,anon,authenticated,anka_sales_only,service_role;

create function public.sales_save_catalog(org uuid,scope_id uuid,items text[],receiver_id uuid,expected bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare next_rev bigint; normalized text[];
begin
 if sales_private.customer_role(org)<>'admin' or not exists(
  select from public.sales_pipelines where id=scope_id and organization_id=org)
  or not exists(select from public.organization_memberships where organization_id=org
    and user_id=receiver_id and member_kind='team' and status='active')
 then raise insufficient_privilege;end if;
 normalized=array(select distinct trim(s) from unnest(items) s order by 1);
 if cardinality(normalized) not between 1 and 50 or exists(
  select from unnest(normalized) v where v is null or length(v) not between 1 and 120 or v~'[[:cntrl:]]')
 then raise exception 'Check service names';end if;
 if expected=0 then
  insert into sales_private.service_catalog(org,pipeline,services,receiver,changed_by)
   values(org,scope_id,normalized,receiver_id,auth.uid()) on conflict do nothing returning revision into next_rev;
 else
  update sales_private.service_catalog c set services=normalized,receiver=receiver_id,revision=c.revision+1,
   changed_by=auth.uid(),changed_at=clock_timestamp() where c.org=$1 and c.pipeline=scope_id and c.revision=expected
   returning revision into next_rev;
 end if;
 if next_rev is null then raise serialization_failure;end if;
 return next_rev;
end $$;

-- Called inside the same transaction as the existing approved handoff.
-- Keep one receipt per deal, including the return and correction history.
alter table sales_private.delivery_intake add column review_revision integer not null default 0,
 add column return_reason text, add column correction text, add column review_history jsonb not null default '[]';

-- Preserve project eligibility and the existing primary key on deal.
create function sales_private.delivery_route() returns trigger
language plpgsql security definer set search_path='' as $$
declare recipient uuid; service_name text; business_name text;
begin
 select sc.receiver,d.details->>'service',p.name into recipient,service_name,business_name
 from public.sales_records d join public.sales_stages s on s.id=d.stage_id
 join public.sales_pipelines p on p.id=s.pipeline_id and p.organization_id=d.organization_id
 join sales_private.service_catalog sc on sc.pipeline=p.id and sc.org=d.organization_id
 where d.id=new.deal and d.organization_id=new.org and d.kind='deal';
 if found then
  if recipient is distinct from new.receiver then raise exception 'Choose the configured business recipient';end if;
  new.package=new.package||jsonb_build_object('business',business_name,'service',service_name);
 end if;
 return new;
end $$;
create trigger delivery_route before insert on sales_private.delivery_intake
 for each row execute function sales_private.delivery_route();

create function sales_private.pipeline_manager(o uuid,b uuid,u uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(sales_private.business_role(o,u)='admin' or
  (sales_private.business_role(o,u)='manager' and ('manage'=any(sales_private.business_rights(o,b,u))
   or not exists(select from sales_private.service_catalog where org=o and pipeline=b))),false)
$$;
-- An explicit relationship must belong to the rep acting on this business.
create function sales_private.pipeline_assigned(o uuid,b uuid,c uuid,u uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select not exists(select from sales_private.customer_relationships x where x.org=o and x.pipeline=b
  and x.contact=c and (x.agent<>u or x.hold))
$$;

create function public.sales_save_proposal(org uuid,opportunity uuid,expected bigint,request_id uuid,body text)
returns bigint language plpgsql security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org); d public.sales_records; b uuid; last_version bigint;
 prior sales_private.proposal_versions;
begin
 if request_id is null or body is null or length(trim(body)) not between 1 and 12000 then raise invalid_parameter_value;end if;
 select * into d from public.sales_records where id=opportunity and organization_id=org and kind='deal' and not archived for update;
 if not found or d.owner_id is distinct from auth.uid() then raise insufficient_privilege;end if;
 select s.pipeline_id into b from public.sales_stages s join public.sales_pipelines p on p.id=s.pipeline_id
  where s.id=d.stage_id and p.organization_id=org and s.outcome='open' and not s.retired;
 if b is null or not (sales_private.pipeline_manager(org,b,auth.uid()) or
  'proposal'=any(sales_private.business_rights(org,b,auth.uid()))) or not exists(
   select from sales_private.sales_meetings m join public.sales_records c on c.id=m.contact and c.organization_id=m.org and not c.archived
    where m.org=$1 and m.business_pipeline=b and m.deal=opportunity and m.state='held' and m.closer=auth.uid()
    and (lvl<>'rep' or (c.owner_id=auth.uid() and sales_private.pipeline_assigned($1,b,c.id,auth.uid()))))
 then raise insufficient_privilege;end if;
 select * into prior from sales_private.proposal_versions v where v.author=auth.uid() and v.request=request_id;
 if found then
  if prior.deal<>opportunity or prior.content<>body then raise invalid_parameter_value;end if;
  return prior.version;
 end if;
 select coalesce(max(version),0) into last_version from sales_private.proposal_versions where deal=opportunity;
 if expected is distinct from last_version then raise serialization_failure;end if;
 insert into sales_private.proposal_versions(org,pipeline,deal,version,author,request,content)
  values(org,b,opportunity,last_version+1,auth.uid(),request_id,body);
 return last_version+1;
end $$;

-- Keep meeting, task, outcome and retry handling in the existing command.
alter function public.sales_work_action(uuid,uuid,jsonb) set schema sales_private;
revoke all on function sales_private.sales_work_action(uuid,uuid,jsonb) from public,anon,authenticated,anka_sales_only,service_role;
create function public.sales_work_action(target uuid,request_id uuid,p jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare c public.sales_records; m sales_private.sales_meetings; b uuid; lvl text;
 op text=p->>'op'; catalog sales_private.service_catalog; result uuid; u uuid=auth.uid(); dest uuid;
begin
 if op is null or auth.jwt()->>'client_id' is not null or u is null then raise insufficient_privilege;end if;
 if op not in ('book','move','accept','held','missed','confirm','cancel','qualify','decision','request_handoff') then
  return sales_private.sales_work_action(target,request_id,p);
 end if;
 select * into c from public.sales_records where id=target and kind='contact' and not archived for update;
 if not found then raise insufficient_privilege;end if;
 lvl=sales_private.customer_role(c.organization_id);
 if op='book' then b=nullif(p->>'pipeline','')::uuid;
 else
  select * into m from sales_private.sales_meetings where contact=target and id=(p->>'meeting')::uuid and org=c.organization_id for update;
  if not found then raise insufficient_privilege;end if;
  b=m.business_pipeline;
 end if;
 if b is null and op='book' and exists(select from public.sales_pipelines where organization_id=c.organization_id)
 then raise exception 'Choose the business first';end if;
 if b is not null then
  if (lvl='rep' and (c.owner_id is distinct from u or not sales_private.pipeline_assigned(c.organization_id,b,target,u)))
    or (lvl<>'rep' and not sales_private.pipeline_manager(c.organization_id,b,u))
  then raise insufficient_privilege;end if;
  if op in ('book','move') then
   dest=(p->>'owner')::uuid;
   if dest is distinct from u and not sales_private.pipeline_manager(c.organization_id,b,dest)
   then raise insufficient_privilege;end if;
  end if;
 end if;
 if exists(select from sales_private.sales_commands x where x.actor=u and x.request=request_id)
 then return sales_private.sales_work_action(target,request_id,p);end if;
 if op='qualify' then
  select * into catalog from sales_private.service_catalog sc where sc.org=c.organization_id and sc.pipeline=b for share;
  if found and (not coalesce(p->>'service'=any(catalog.services),false)
   or (p->>'catalog_revision')::bigint is distinct from catalog.revision)
  then raise exception 'Check the current service catalog';end if;
  if nullif(p->>'deal','') is not null and (exists(select from public.sales_relations rel
   where rel.record_id=(p->>'deal')::uuid and rel.relation='contact' and rel.related_id<>target)
   or exists(select from sales_private.sales_meetings other
   where other.deal=(p->>'deal')::uuid and other.id<>m.id and (other.contact<>target or other.business_pipeline is distinct from b)))
  then raise exception 'Choose a deal for this customer and business';end if;
 end if;
 result=sales_private.sales_work_action(target,request_id,p);
 if op='qualify' and catalog.pipeline is not null then
  update public.sales_records d set details=d.details||jsonb_build_object('service',p->>'service','catalog_revision',catalog.revision)
   where d.id=(select deal from sales_private.sales_meetings where id=m.id);
 end if;
 return result;
end $$;

-- Scoped deal projection. Never send a rep the manager's rollups or roster.
create function public.sales_pipeline_desk(org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org); u uuid=auth.uid(); result jsonb;
begin
 with scopes as materialized (
  select p.id,p.name,g.rights,sc.services,sc.revision,sc.receiver
  from public.sales_pipelines p
  cross join lateral (select sales_private.business_rights($1,p.id,u) rights) g
  left join sales_private.service_catalog sc on sc.org=p.organization_id and sc.pipeline=p.id
  where p.organization_id=$1 and (lvl<>'manager' or 'manage'=any(g.rights))
 ), meetings as materialized (
  select m.* from sales_private.sales_meetings m
  join scopes b on b.id=m.business_pipeline
  join public.sales_records c on c.id=m.contact and c.organization_id=m.org and not c.archived and c.kind='contact'
  where m.org=$1 and (lvl<>'rep' or (m.closer=u and c.owner_id=u and 'pricing'=any(b.rights)
    and sales_private.pipeline_assigned($1,b.id,m.contact,u)))
 ), qualified as materialized (
  select distinct on (d.id) d.id,d.name,d.owner_id,d.details,m.contact,m.business_pipeline,s.outcome,m.id meeting,
   m.handoff_requested_at,m.revision
  from meetings m join public.sales_records d on d.id=m.deal and d.organization_id=m.org and not d.archived and d.kind='deal'
  join public.sales_stages s on s.id=d.stage_id and s.pipeline_id=m.business_pipeline
  where m.state='held' and (lvl<>'rep' or d.owner_id=u)
  order by d.id,m.handoff_requested_at desc nulls last,m.starts desc,m.id
 )
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',b.id,'name',b.name,'rights',b.rights,'services',coalesce(b.services,'{}'),'revision',coalesce(b.revision,0),
  'receiver',case when lvl='admin' then b.receiver end,
  'closers',(select coalesce(jsonb_agg(candidate),'[]') from (
   select user_id candidate from public.organization_memberships where organization_id=$1
   union select user_id from sales_private.invitations where organization_id=$1
  ) a where sales_private.pipeline_manager($1,b.id,candidate)),
  'summary',case when lvl<>'rep' then jsonb_build_object(
   'held',(select count(*) from meetings m where m.business_pipeline=b.id and m.state='held'),
   'pending',(select count(*) from meetings m where m.business_pipeline=b.id and m.state='pending'),
   'promises',(select count(*) from sales_private.customer_relationships x where x.org=$1 and x.pipeline=b.id and x.due is not null),
   'manual',(select count(*) from sales_private.customer_events e join sales_private.customer_relationships x on x.id=e.relationship
     where x.org=$1 and x.pipeline=b.id and e.payload->>'op'='interaction')
  ) end,
  'deals',(select coalesce(jsonb_agg(jsonb_build_object(
    'id',q.id,'name',q.name,'owner',q.owner_id,'state',q.outcome,'contact',q.contact,'meeting',q.meeting,'revision',q.revision,
    'amount',q.details->>'amount','currency',q.details->>'currency','scope',q.details->>'description','service',q.details->>'service',
    'decision',q.details->>'decision','qualified',true,'requested',q.handoff_requested_at,
    'delivery_revision',di.review_revision,'return_reason',di.return_reason,
    'delivery',case when di.accepted_at is not null then 'Accepted' when di.return_reason is not null then 'Returned' when di.deal is not null then 'Awaiting acceptance' end,
    'due',(select min(t.due_at) from public.sales_tasks t where t.record_id=q.id and t.completed_at is null),
    'proposal',case when lvl<>'rep' or 'proposal'=any(b.rights) then (
      select jsonb_build_object('version',v.version,'content',v.content,'saved',v.saved)
      from sales_private.proposal_versions v where v.deal=q.id and v.org=$1 and v.pipeline=b.id order by v.version desc limit 1) end
  ) order by q.name,q.id),'[]') from qualified q left join sales_private.delivery_intake di on di.deal=q.id and di.org=$1
  where q.business_pipeline=b.id)
 ) order by b.name,b.id),'[]') into result from scopes b;
 return result;
end $$;

create function public.sales_catalog_team(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if sales_private.customer_role(org)<>'admin' then raise insufficient_privilege;end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'label',coalesce(nullif(p.full_name,''),u.email))
  order by p.full_name,u.id),'[]') from public.organization_memberships m join auth.users u on u.id=m.user_id
  left join public.profiles p on p.id=m.user_id where m.organization_id=$1 and m.member_kind='team' and m.status='active'
  and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()));
end $$;
revoke all on function sales_private.delivery_route(),sales_private.pipeline_manager(uuid,uuid,uuid),
 sales_private.pipeline_assigned(uuid,uuid,uuid,uuid),public.sales_save_catalog(uuid,uuid,text[],uuid,bigint),
 public.sales_catalog_team(uuid),public.sales_pipeline_desk(uuid),public.sales_save_proposal(uuid,uuid,bigint,uuid,text),
 public.sales_work_action(uuid,uuid,jsonb) from public,anon,authenticated,anka_sales_only,service_role;
grant execute on function public.sales_catalog_team(uuid),public.sales_save_catalog(uuid,uuid,text[],uuid,bigint) to authenticated;
grant execute on function public.sales_pipeline_desk(uuid),public.sales_save_proposal(uuid,uuid,bigint,uuid,text),
 public.sales_work_action(uuid,uuid,jsonb) to authenticated,anka_sales_only;

-- Deal links and CSV exports use the same scope as the business view.
-- An unconfigured legacy pipeline retains its current RLS policies.
create function public.sales_visible_stage(o uuid,stage uuid,owner_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select not exists(select from public.sales_stages s join sales_private.service_catalog cat
   on cat.pipeline=s.pipeline_id and cat.org=o where s.id=stage)
 or sales_private.pipeline_manager(o,(select pipeline_id from public.sales_stages where id=stage),auth.uid())
 or (owner_id=auth.uid() and 'pricing'=any(sales_private.business_rights(o,
    (select pipeline_id from public.sales_stages where id=stage),auth.uid())))
$$;
revoke all on function public.sales_visible_stage(uuid,uuid,uuid) from public,anon;
grant execute on function public.sales_visible_stage(uuid,uuid,uuid) to authenticated,anka_sales_only;
create policy sales_scope_deal_reads on public.sales_records as restrictive for select to authenticated,anka_sales_only
 using(kind<>'deal' or public.sales_visible_stage(organization_id,stage_id,owner_id));

-- Reuse the existing Workshop handoff, invite and kickoff checks exactly.
alter function public.sales_delivery(text,uuid,jsonb) set schema sales_private;
revoke all on function sales_private.sales_delivery(text,uuid,jsonb)
 from public,anon,authenticated,anka_sales_only,anka_design_only,service_role;
create function public.sales_delivery(op text,target uuid default null,input jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare d public.sales_records; result jsonb; receiver_id uuid;
 packet sales_private.delivery_intake; note text=nullif(btrim(input->>'reason'),''); pipeline_id uuid;
 actor uuid=auth.uid();
begin
 if op='inbox' then return sales_private.sales_delivery(op,target,input);end if;
 if op in ('return','correct','accept') then
  if actor is null or auth.jwt()->>'client_id' is not null or coalesce(auth.jwt()->>'role','') not in ('anka_design_only','authenticated','anka_sales_only') then raise insufficient_privilege;end if;
  select * into strict packet from sales_private.delivery_intake i where i.deal=target for update;
  select * into strict d from public.sales_records r where r.id=target and r.organization_id=packet.org and r.kind='deal' and not r.archived;
  select s.pipeline_id into strict pipeline_id from public.sales_stages s where s.id=d.stage_id and s.outcome='won';
  if op='correct' then
   if auth.jwt()->>'role'='anka_design_only' or not coalesce(public.sales_visible_stage(d.organization_id,d.stage_id,d.owner_id),false)
    or not coalesce(public.sales_role(d.organization_id)='admin' or
      (actor=d.owner_id and 'handoff'=any(sales_private.business_rights(d.organization_id,pipeline_id,actor))),false)
    then raise insufficient_privilege; end if;
  elsif packet.receiver is distinct from actor then raise insufficient_privilege; end if;
  if not exists(select from private.sphere_eligible_managers e where e.project_id=packet.project and e.user_id=packet.receiver and e.organization_id=packet.org)
    or exists(select from sales_private.service_catalog sc where sc.org=packet.org and sc.pipeline=pipeline_id and sc.receiver is distinct from packet.receiver)
    then raise insufficient_privilege;end if;
  if coalesce((input->>'revision')::integer,0)<>packet.review_revision or
     (op='correct')<>(packet.return_reason is not null) then
    raise exception 'Delivery changed. Refresh the current version.' using errcode='40001';end if;
  if op='accept' then return sales_private.sales_delivery(op,target,input);end if;
  if packet.accepted_at is not null or note is null or length(note)>1500 then raise exception 'Check the delivery status and reason';end if;
  update sales_private.delivery_intake set
   return_reason=case when op='return' then note end,
   correction=case when op='correct' then note else correction end,
   review_revision=review_revision+1,
   review_history=review_history||jsonb_build_array(jsonb_build_object('action',op,'actor',actor,'note',note,'at',now()))
   where deal=target;
  return jsonb_build_object('saved',true,'revision',packet.review_revision+1);
 end if;
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
 then raise insufficient_privilege;end if;
 select * into d from public.sales_records where id=target and kind='deal' and not archived for update;
 if not found or not public.sales_visible_stage(d.organization_id,d.stage_id,d.owner_id) then raise insufficient_privilege;end if;
 result=sales_private.sales_delivery(op,target,input);
 if op='details' then
  select sc.receiver into receiver_id from public.sales_stages s join sales_private.service_catalog sc
    on sc.pipeline=s.pipeline_id and sc.org=d.organization_id where s.id=d.stage_id;
  result=result||jsonb_build_object('configured_receiver',receiver_id,'approval_notes',
   (select jsonb_agg(cmd.payload->>'note' order by m.handoff_requested_at) from sales_private.sales_meetings m
    join sales_private.sales_commands cmd on cmd.contact=m.contact and cmd.actor=m.closer
    and cmd.payload->>'meeting'=m.id::text and cmd.payload->>'op'='request_handoff'
    where m.org=d.organization_id and m.deal=d.id and m.handoff_requested_at is not null));
 end if;
 return result;
end $$;
revoke all on function public.sales_delivery(text,uuid,jsonb) from public,anon;
grant execute on function public.sales_delivery(text,uuid,jsonb) to authenticated,anka_sales_only,anka_design_only;
