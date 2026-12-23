-- Additive. The existing work board remains the authority for contact visibility.
create table sales_private.campaign_items(
 id uuid primary key default gen_random_uuid(),
 org uuid not null references public.organizations(id),
 pipeline uuid not null references public.sales_pipelines(id),
 contact uuid not null references public.sales_records(id),
 campaign text not null check(length(campaign) between 1 and 100),
 role text not null default '', location text not null default '', posted text not null default '',
 url text not null default '', source text not null, sheet text not null, sheet_row text not null,
 created_by uuid not null, created_at timestamptz not null default now()
);
create unique index campaign_item_key on sales_private.campaign_items
 (org,pipeline,contact,lower(campaign),lower(role),lower(location),url);
create index campaign_contact on sales_private.campaign_items(contact);
alter table sales_private.campaign_items enable row level security;
revoke all on sales_private.campaign_items from public,anon,authenticated,anka_sales_only,service_role;

create function sales_private.campaign_access(o uuid,b uuid,actor uuid,lvl text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.sales_pipelines p where p.id=b and p.organization_id=o and
  (case when lvl='rep' then cardinality(sales_private.business_rights(o,b,actor))>0
    or not exists(select from sales_private.service_catalog s where s.org=o and s.pipeline=b)
   else sales_private.pipeline_manager(o,b,actor) end))
$$;
revoke all on function sales_private.campaign_access(uuid,uuid,uuid,text) from public,anon,authenticated,anka_sales_only,service_role;

create function public.sales_focus_board(org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org); actor uuid=auth.uid(); board jsonb=public.sales_work_board(org);
begin
 return board || (
 with visible as materialized (select (value->>'id')::uuid id from jsonb_array_elements(board->'rows')),
 scope as materialized (select p.id,p.name from public.sales_pipelines p where p.organization_id=$1 and sales_private.campaign_access($1,p.id,actor,lvl)),
 logs as (select a.record_id, count(*) filter(where a.kind='Call' and a.details->>'direction' in ('out','outgoing')) attempts,
  bool_or(a.kind='Call' and a.details->>'source' in ('Telnyx','CallHippo') and a.details->>'direction' in ('out','outgoing') and a.details->>'outcome'='completed' and a.details->>'duration_seconds' ~ '^[1-9][0-9]*$') connected,
  max(a.occurred_at) filter(where a.kind in ('Call','Email','WhatsApp','LinkedIn','Meeting','Text','SMS')) touched
  from public.sales_activities a join visible v on v.id=a.record_id group by a.record_id)
 select jsonb_build_object(
 'campaignBusinesses',coalesce((select jsonb_agg(s order by name) from scope s),'[]'),
 'signals',coalesce((select jsonb_agg(to_jsonb(i)-'org'-'created_by' || jsonb_build_object('business',s.name) order by i.created_at,i.id)
   from sales_private.campaign_items i join visible v on v.id=i.contact join scope s on s.id=i.pipeline
   where i.org=$1 and (lvl<>'rep' or sales_private.pipeline_assigned($1,i.pipeline,i.contact,actor))),'[]'),
 'metrics',coalesce((select jsonb_object_agg(record_id,to_jsonb(l)-'record_id') from logs l),'{}'),
 'focusViews',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'settings',settings) order by name)
   from public.sales_views where user_id=actor and organization_id=$1 and kind='contact' and settings->>'type'='focus-v1'),'[]')
 ));
end $$;

create function public.sales_focus_view(org uuid,label text,criteria jsonb,remove_id uuid default null)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform sales_private.customer_role(org);
 if remove_id is not null then
  delete from public.sales_views where id=remove_id and user_id=auth.uid() and organization_id=$1 and kind='contact' and settings->>'type'='focus-v1';
  return;
 end if;
 if jsonb_typeof(criteria) is distinct from 'object' or octet_length(criteria::text)>3000 or nullif(trim(label),'') is null then raise exception 'Check list name and filters';end if;
 insert into public.sales_views(organization_id,user_id,kind,name,settings)
 values(org,auth.uid(),'contact',trim(label),criteria||'{"type":"focus-v1"}');
end $$;

-- Exact channel and company matches may add another opening. A weak or
-- conflicting match goes back to review without disclosing a different owner.
create function public.sales_campaign_intake(org uuid,business uuid,entries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org); actor uuid=auth.uid(); item jsonb; cid uuid; candidates uuid[];
 c public.sales_records; res jsonb; reasons jsonb='[]'; added int=0; skipped int=0; saved uuid;
 name_key text; campaign_name text; source_name text; review boolean;
begin
 if not sales_private.campaign_access(org,business,actor,lvl) then raise insufficient_privilege; end if;
 if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 25 or octet_length(entries::text)>200000
 then raise exception 'Check import batch';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 for item in select value from jsonb_array_elements(entries) loop
  cid=null;review=false;
  campaign_name=nullif(trim(item->>'campaign'),'');
  source_name=coalesce(nullif(trim(item->>'source'),''),'Direct intake');
  if campaign_name is null or length(campaign_name)>100 or length(item->>'role')>160 or length(item->>'location')>160
   or length(item->>'source_url')>500 or length(source_name)>200 then raise exception 'Check campaign, role, location or source';end if;
  if item ? 'target' then
   if lvl='rep' then raise insufficient_privilege;end if;
   cid=(item->>'target')::uuid;
   if cid is null then raise insufficient_privilege;end if;
  else
   if length(regexp_replace(coalesce(item->>'phone',''),'[^0-9]','','g'))<7 and coalesce(item->>'email','') !~ '^[^ @]+@[^ @]+[.][^ @]+$'
    then raise exception 'Research a contact channel first';end if;
   name_key=lower(trim(coalesce(nullif(trim(item->>'company'),''),item->>'name')));
   select array_agg(r.id) into candidates from public.sales_records r
    where r.organization_id=$1 and r.kind='contact' and
    (sales_private.prospect_keys(r.details)&&sales_private.prospect_keys(item)
     or (nullif(trim(item->>'company'),'') is not null and lower(trim(coalesce(nullif(r.details->>'company_name',''),r.name)))=name_key));
   if cardinality(candidates)=1 then cid=candidates[1];
   elsif cardinality(candidates)>1 then review=true;
   else
    res=public.sales_contact_intake(org,jsonb_build_array(item||jsonb_build_object('source',source_name)));
    cid=(res->>'contact_id')::uuid;
    review=cid is null;
   end if;
  end if;
  if not review then
   select * into c from public.sales_records r where r.id=cid and r.organization_id=$1 and r.kind='contact'
    and not r.archived and (lvl<>'rep' or r.owner_id=actor) for update;
   review=not found;
   if not review then
    review=sales_private.sales_declined(cid) or sales_private.sales_stopped(org,cid,c.details,'phone')
     or sales_private.sales_stopped(org,cid,c.details,'email')
     or (lvl='rep' and not sales_private.pipeline_assigned(org,business,cid,actor));
    if not (item ? 'target') and cardinality(candidates)=1 then
     review=review or lower(trim(coalesce(nullif(c.details->>'company_name',''),c.name))) is distinct from name_key
      or not coalesce(sales_private.sales_keys(c.details)&&sales_private.sales_keys(item),false)
      or not coalesce(sales_private.sales_keys(item)<@sales_private.sales_keys(c.details),false)
      or sales_private.sales_stopped(org,null,item,'phone') or sales_private.sales_stopped(org,null,item,'email');
    end if;
   end if;
  end if;
  if review is distinct from false then
   skipped=skipped+1; reasons=reasons||jsonb_build_array(jsonb_build_object('row',added+skipped,'reason','Review duplicate, access or restriction'));continue;
  end if;
  insert into sales_private.campaign_items(org,pipeline,contact,campaign,role,location,posted,url,source,sheet,sheet_row,created_by)
  values(org,business,cid,campaign_name,coalesce(trim(item->>'role'),''),coalesce(trim(item->>'location'),''),
   left(coalesce(item->>'posted',''),80),coalesce(trim(item->>'source_url'),''),source_name,left(coalesce(item->>'sheet',''),300),left(coalesce(item->>'row',''),10),actor)
  on conflict do nothing returning id into saved;
  if saved is null then
   skipped=skipped+1; reasons=reasons||jsonb_build_array(jsonb_build_object('row',added+skipped,'reason','Already linked'));
  else added=added+1;end if;
 end loop;
 return jsonb_build_object('added',added,'skipped',skipped,'reasons',reasons);
end $$;
revoke all on function public.sales_focus_board(uuid),public.sales_focus_view(uuid,text,jsonb,uuid),public.sales_campaign_intake(uuid,uuid,jsonb)
 from public,anon,authenticated,anka_sales_only,service_role;
grant execute on function public.sales_focus_board(uuid),public.sales_focus_view(uuid,text,jsonb,uuid),public.sales_campaign_intake(uuid,uuid,jsonb)
 to authenticated,anka_sales_only;
notify pgrst,'reload schema';

create function public.sales_campaign_businesses(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org);
begin
 return (select coalesce(jsonb_agg(jsonb_build_object('name',p.name,'id',p.id) order by p.name),'[]')
 from public.sales_pipelines p where p.organization_id=$1 and sales_private.campaign_access($1,p.id,auth.uid(),lvl));
end $$;
revoke all on function public.sales_campaign_businesses(uuid) from public,anon,authenticated,anka_sales_only,service_role;
grant execute on function public.sales_campaign_businesses(uuid) to authenticated,anka_sales_only;
