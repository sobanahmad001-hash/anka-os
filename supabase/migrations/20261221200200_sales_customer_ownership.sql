-- Existing contact and company records remain canonical. A relationship grants
-- no access to their legacy notes, provider actions, deals or raw details.
create table sales_private.customer_relationships (
 id uuid primary key default gen_random_uuid(),
 org uuid not null references public.organizations(id),
 contact uuid not null references public.sales_records(id),
 pipeline uuid not null references public.sales_pipelines(id),
 agent uuid not null references auth.users(id),
 territory text not null,
 hold boolean not null default false,
 promise text, due timestamptz,
 revision bigint not null default 1,
 unique(org,contact,pipeline),
 check ((promise is null)=(due is null) and (due is null or isfinite(due)))
);
create index customer_work on sales_private.customer_relationships(org,agent,due);
create table sales_private.customer_events (
 relationship uuid not null references sales_private.customer_relationships(id),
 revision bigint not null,
 actor uuid not null, request uuid not null, payload jsonb not null,
 saved timestamptz not null default clock_timestamp(),
 primary key(relationship,revision), unique(actor,request)
);
alter table sales_private.customer_relationships enable row level security;
alter table sales_private.customer_events enable row level security;
revoke all on sales_private.customer_relationships,sales_private.customer_events
 from public,anon,authenticated,anka_sales_only,service_role;

create function sales_private.customer_role(o uuid) returns text
language plpgsql stable security definer set search_path='' as $$
declare lvl text=sales_private.business_role(o,auth.uid());
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or
    coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
    or coalesce(lvl,'') not in ('rep','manager','admin')
    or (lvl='admin' and not sales_private.business_admin(o))
 then raise insufficient_privilege; end if;
 return lvl;
end $$;

-- The legacy admin merge already locks both contacts. Follow an approved merge
-- without mixing histories. Refuse collisions or archiving an open promise.
create function sales_private.customer_archive() returns trigger
language plpgsql security definer set search_path='' as $$
declare kept uuid;
begin
 if old.kind='contact' and not old.archived and new.archived then
  select kept_id into kept from public.sales_merges where source_id=old.id;
  if kept is not null and exists(select from public.sales_records where id=kept and
    organization_id=old.organization_id and kind='contact' and not archived) then
   if exists(select from sales_private.customer_relationships a join sales_private.customer_relationships b
    on a.org=b.org and a.pipeline=b.pipeline where a.contact=old.id and b.contact=kept)
   then raise exception 'Review business ownership before merging these contacts'; end if;
   update sales_private.customer_relationships set contact=kept,revision=revision+1 where contact=old.id;
  elsif exists(select from sales_private.customer_relationships where contact=old.id and due is not null)
  then raise exception 'Review outstanding work before archiving this contact'; end if;
 end if;
 return new;
end $$;
revoke all on function sales_private.customer_archive() from public,anon,authenticated,anka_sales_only,service_role;
create trigger customer_archive before update of archived on public.sales_records
 for each row execute function sales_private.customer_archive();

create function sales_private.customer_territory(o uuid,u uuid) returns text
language sql stable security definer set search_path='' as $$
 select coalesce((select concat_ws(' · ',sector,city,generation_state)
   from sales_private.acquisition_policies where org_id=o and agent_id=u and enabled),'No active territory')
$$;

-- Read through a single projection. Filter before computing counts, search,
-- history and paging. Do not return contact IDs, receipt data or sibling links.
create function public.sales_relationships(org uuid, target uuid default null, query_text text default '', page_num int default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org); result jsonb;
begin
 if page_num is null or page_num not between 0 and 100000 or length(query_text)>150 then raise invalid_parameter_value; end if;
 with visible as materialized (
  select x.id,x.revision,x.territory,x.due,x.promise,x.hold,p.name business,c.name,
   coalesce(f.name,c.details->>'company_name') company,
   case when lvl<>'rep' then coalesce(nullif(trim(pr.full_name),''),u.email::text,'Former agent') end as owner_label,
   sales_private.sales_stopped(x.org,c.id,c.details,'phone') phone_stop,
   sales_private.sales_stopped(x.org,c.id,c.details,'email') email_stop,
   sales_private.sales_declined(c.id) declined
  from sales_private.customer_relationships x
  join public.sales_records c on c.id=x.contact and c.organization_id=x.org and c.kind='contact' and not c.archived
  join public.sales_pipelines p on p.id=x.pipeline and p.organization_id=x.org
  left join public.sales_relations l on l.record_id=c.id and l.relation='company'
  left join public.sales_records f on f.id=l.related_id and f.organization_id=x.org and f.kind='company' and not f.archived
  left join auth.users u on u.id=x.agent left join public.profiles pr on pr.id=x.agent
  where x.org=$1 and (target is null or x.id=target)
   and (lvl='admin' or (lvl='manager' and 'manage'=any(sales_private.business_rights(x.org,x.pipeline,auth.uid())))
     or (lvl='rep' and x.agent=auth.uid()))
 ), matched as (
  select * from visible where strpos(lower(concat_ws(' ',name,company,business,territory,owner_label)),lower(trim(coalesce(query_text,''))))>0
 ), page as (select * from matched order by due nulls last,name,id limit 25 offset page_num*25)
 select jsonb_build_object('total',(select count(*) from matched),'rows',coalesce((
  select jsonb_agg(to_jsonb(v)||jsonb_build_object('history',case when target is not null then (
   select jsonb_agg(jsonb_build_object('at',e.saved,'op',e.payload->>'op','channel',e.payload->>'channel','direction',e.payload->>'direction','note',e.payload->>'note',
      'due',e.payload->>'due','territory',e.payload->>'territory') order by e.revision desc)
   from sales_private.customer_events e where e.relationship=v.id
  ) end) order by v.due nulls last,v.name,v.id) from page v),'[]'::jsonb)) into result;
 return result;
end $$;

-- Manager review uses only existing directory contacts. Flag matching keys,
-- never auto-merge, auto-assign, or expose candidate history to the agent.
create function public.sales_relationship_review(org uuid, contact_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org); team jsonb; c public.sales_records; matches jsonb;
begin
 if lvl='rep' then raise insufficient_privilege; end if;
 team=public.sales_business_team(org);
 if jsonb_array_length(team->'pipelines')=0 then raise insufficient_privilege; end if;
 if contact_id is not null then
  select * into c from public.sales_records where id=contact_id and organization_id=org and kind='contact' and not archived;
  if not found then raise insufficient_privilege; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'company',m.details->>'company_name') order by m.id),'[]')
  into matches from (select r.id,r.name,r.details from public.sales_records r
   where r.organization_id=org and r.kind='contact' and not r.archived and r.id<>contact_id
    and sales_private.sales_keys(c.details) && sales_private.sales_keys(r.details) order by r.id limit 11) m;
 end if;
 return jsonb_build_object('pipelines',(select jsonb_agg(jsonb_build_object('id',p->>'id','name',p->>'name'))
   from jsonb_array_elements(team->'pipelines') p),
   'matches',matches,'name',c.name,'agents',coalesce((
    select jsonb_agg(jsonb_build_object('id',m->>'id','label',m->>'label',
      'territory',sales_private.customer_territory(org,(m->>'id')::uuid)) order by m->>'label')
    from jsonb_array_elements(team#>'{pipelines,0,members}') m
    where m->>'role'='rep' and (m->>'eligible')::boolean
   ),'[]'));
end $$;

create function public.sales_relationship_action(org uuid, request_id uuid, body jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
 lvl text=sales_private.customer_role(org); actor_id uuid=auth.uid();
 op text=body->>'op'; message text=nullif(trim(body->>'note'),'');
 x sales_private.customer_relationships; c public.sales_records; receipt sales_private.customer_events;
 manages boolean; agent_id uuid; area text; deadline timestamptz;
begin
 if request_id is null or message is null or length(message)>2000 or octet_length(body::text)>16000
   or coalesce(op,'') not in ('assign','transfer','note','interaction','promise','resolve','hold','release')
 then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor_id::text||request_id::text,0));
 select * into receipt from sales_private.customer_events e where e.actor=actor_id and e.request=request_id;
 if found and receipt.payload<>body then raise invalid_parameter_value; end if;
 if op='assign' and receipt.request is null then
  if lvl='rep' then raise insufficient_privilege; end if;
  x.contact=(body->>'contact')::uuid;
  x.pipeline=(body->>'pipeline')::uuid;
 else
  select * into x from sales_private.customer_relationships r
    where r.org=$1 and r.id=coalesce(receipt.relationship,(body->>'id')::uuid) for update;
  if not found then raise insufficient_privilege; end if;
 end if;
 manages=lvl='admin' or (lvl='manager' and 'manage'=any(sales_private.business_rights(org,x.pipeline,actor_id)));
 if not (manages or (lvl='rep' and x.agent=actor_id))
   or not exists(select from public.sales_pipelines where id=x.pipeline and organization_id=org)
 then raise insufficient_privilege; end if;
 select * into c from public.sales_records where id=x.contact and organization_id=org and kind='contact' and not archived for share;
 if not found then raise insufficient_privilege; end if;
 if receipt.request is not null then return x.id; end if;
 if op<>'assign' and x.revision is distinct from (body->>'revision')::bigint then raise serialization_failure; end if;
 if op in ('assign','transfer') then
  if not manages then raise insufficient_privilege; end if;
  agent_id=(body->>'agent')::uuid;
  if sales_private.business_role(org,agent_id) is distinct from 'rep' or agent_id=actor_id
    or (op='assign' and (sales_private.sales_declined(c.id) or
       (sales_private.sales_stopped(org,c.id,c.details,'phone') and sales_private.sales_stopped(org,c.id,c.details,'email'))))
  then raise insufficient_privilege; end if;
  area=sales_private.customer_territory(org,agent_id);
  if area is distinct from body->>'territory' then raise serialization_failure; end if;
  if op='assign' then
   perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
   if jsonb_array_length(coalesce(body->'reviewed','[]'))>10 then raise invalid_parameter_value; end if;
   if coalesce(body->'reviewed','[]') is distinct from (select coalesce(jsonb_agg(m->>'id' order by m->>'id'),'[]')
    from jsonb_array_elements(public.sales_relationship_review(org,c.id)->'matches') m)
   then raise serialization_failure; end if;
   insert into sales_private.customer_relationships(org,contact,pipeline,agent,territory)
   values(org,c.id,x.pipeline,agent_id,area) returning * into x;
  else
   x.agent=agent_id;
   x.territory=area;
  end if;
 elsif op='interaction' then
  if coalesce(body->>'channel','') not in ('LinkedIn','WhatsApp','Call','Email','Meeting')
    or coalesce(body->>'direction','') not in ('incoming','outgoing') then raise invalid_parameter_value;end if;
 elsif op='promise' then
  deadline=(body->>'due')::timestamptz;
  if x.hold or sales_private.sales_declined(c.id) or
    (sales_private.sales_stopped(org,c.id,c.details,'phone') and sales_private.sales_stopped(org,c.id,c.details,'email'))
  then raise insufficient_privilege; end if;
  if deadline is null or not isfinite(deadline) or deadline<=now() or x.due is not null then raise invalid_parameter_value; end if;
  x.promise=message; x.due=deadline;
 elsif op='resolve' then
  if x.due is null then raise invalid_parameter_value; end if;
  x.promise=null; x.due=null;
 elsif op='hold' then
  x.hold=true;
 elsif op='release' then
  if not manages then raise insufficient_privilege; end if;
  x.hold=false;
 end if;
 if op<>'assign' then
  update sales_private.customer_relationships r set agent=x.agent,territory=x.territory,hold=x.hold,
   promise=x.promise,due=x.due,revision=x.revision+1 where r.id=x.id returning * into x;
 end if;
 insert into sales_private.customer_events(relationship,revision,actor,request,payload)
  values(x.id,x.revision,actor_id,request_id,body);
 return x.id;
end $$;

revoke all on function sales_private.customer_role(uuid),sales_private.customer_territory(uuid,uuid),
 public.sales_relationships(uuid,uuid,text,int),public.sales_relationship_review(uuid,uuid),
 public.sales_relationship_action(uuid,uuid,jsonb) from public,anon,authenticated,anka_sales_only,service_role;
grant execute on function public.sales_relationships(uuid,uuid,text,int),public.sales_relationship_review(uuid,uuid),
 public.sales_relationship_action(uuid,uuid,jsonb) to authenticated,anka_sales_only;

-- My Day gets a count without loading private notes or customer details.
create function public.sales_relationship_promises(org uuid) returns bigint
language plpgsql stable security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org);
begin
 return (select count(*) from sales_private.customer_relationships x
  join public.sales_records c on c.id=x.contact and c.organization_id=x.org and c.kind='contact' and not c.archived
  join public.sales_pipelines p on p.id=x.pipeline and p.organization_id=x.org
  where x.org=$1 and x.due is not null and (lvl='admin' or (lvl='rep' and x.agent=auth.uid())
    or (lvl='manager' and 'manage'=any(sales_private.business_rights(x.org,x.pipeline,auth.uid())))));
end $$;
revoke all on function public.sales_relationship_promises(uuid) from public,anon,authenticated,anka_sales_only,service_role;
grant execute on function public.sales_relationship_promises(uuid) to authenticated,anka_sales_only;

-- Use the existing contact key normalization even on a different upload or
-- renamed CSV. Never return an owner, business, linked record ID or reason.
create function sales_private.customer_match(o uuid, d jsonb) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from sales_private.customer_relationships x
  join public.sales_records c on c.id=x.contact and c.organization_id=x.org
  where x.org=o and sales_private.sales_keys(c.details) && sales_private.sales_keys(d))
$$;
revoke all on function sales_private.customer_match(uuid,jsonb) from public,anon,authenticated,anka_sales_only,service_role;

-- Preserve the row importer and its deal restrictions behind the key check.
alter function public.sales_import_row(uuid,text,text,integer,text,jsonb,uuid,uuid,boolean) set schema sales_private;
revoke all on function sales_private.sales_import_row(uuid,text,text,integer,text,jsonb,uuid,uuid,boolean)
 from public,anon,authenticated,anka_sales_only,service_role;
create function public.sales_import_row(org uuid,record_kind text,file_key text,row_number integer,record_name text,
 fields jsonb,company uuid,contact uuid,allow_duplicate boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if record_kind='contact' then
  if auth.uid() is null or auth.jwt()->>'client_id' is not null or coalesce(public.sales_role(org),'') not in ('admin','rep')
  then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
  if sales_private.customer_match(org,fields) then return jsonb_build_object('status','Duplicate or restricted');end if;
 end if;
 return sales_private.sales_import_row(org,record_kind,file_key,row_number,record_name,fields,company,contact,allow_duplicate);
end $$;
revoke all on function public.sales_import_row(uuid,text,text,integer,text,jsonb,uuid,uuid,boolean) from public,anon,anka_sales_only;
grant execute on function public.sales_import_row(uuid,text,text,integer,text,jsonb,uuid,uuid,boolean) to authenticated;

-- Directory intake keeps its per-row skip counts and existing approval rules.
CREATE OR REPLACE FUNCTION public.sales_contact_intake(org uuid, entries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); role_name text=public.sales_role(org); dest uuid; item jsonb; person text; firm text; email text; phone text; sector text;
 reasons jsonb='[]'; added int=0; skipped int=0; contact uuid; company uuid; keys text[];
begin
 if actor is null or auth.jwt()->>'client_id' is not null or coalesce(role_name,'') not in ('admin','manager','rep') then raise exception 'Sales access required';end if;
 if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 1000 or octet_length(entries::text)>2000000 then raise exception 'Use 1 to 1,000 contacts';end if;
 dest=case when role_name='rep' then actor end;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 for item in select value from jsonb_array_elements(entries) loop
  person=trim(item->>'name');firm=nullif(trim(item->>'company'),'');email=nullif(lower(trim(item->>'email')),'');phone=nullif(trim(item->>'phone'),'');
  sector=nullif(trim(item->>'industry'),'');
  if coalesce(person,'')='' or length(person)>300 or length(firm)>300 or length(email)>254 or length(phone)>60 or length(sector)>80 then raise exception 'Check name, company, email, phone and industry';end if;
  if jsonb_array_length(entries)>1 and email is null and phone is null then raise exception 'Each imported contact needs an email or phone';end if;
  sector=case when lower(sector)='hvac' then 'HVAC' when lower(sector) in ('real estate','us real estate','u.s. real estate','us properties') then 'U.S. Real Estate' else sector end;
  keys=sales_private.prospect_keys(jsonb_build_object('email',email,'phone',phone));
  if sales_private.customer_match(org,item) then
  reasons=reasons||jsonb_build_array(jsonb_build_object('row',added+skipped+1,'reason','Duplicate or restricted'));
  skipped=skipped+1;continue;
 end if;
 if sales_private.sales_stopped(org,null,item,'phone') or sales_private.sales_stopped(org,null,item,'email') then
 reasons=reasons||jsonb_build_array(jsonb_build_object('row',added+skipped+1,'reason','Restricted'));skipped=skipped+1;continue;end if;
 if exists(select from sales_private.prospects p where p.org_id=org and p.match_keys&&keys)
  or exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and
  ((email is not null and lower(trim(r.details->>'email'))=email) or (phone is not null and length(regexp_replace(phone,'[^0-9]','','g'))>=7 and right(regexp_replace(r.details->>'phone','[^0-9]','','g'),10)=right(regexp_replace(phone,'[^0-9]','','g'),10) and (r.archived or lower(trim(r.name))=lower(person) or sales_private.prospect_blocked(r.details)))
   or (email is null and phone is null and lower(trim(r.name))=lower(person) and coalesce(lower(trim(r.details->>'company_name')),'')=coalesce(lower(firm),'')))) then reasons=reasons||jsonb_build_array(jsonb_build_object('row',added+skipped+1,'reason',case
 when role_name='rep' then 'Duplicate or restricted'
 when exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and r.archived and sales_private.sales_keys(r.details)&&keys) then 'Archived match'
 when exists(select from sales_private.prospects p where p.org_id=org and p.match_keys&&keys) then 'Private pool match' else 'Existing or restricted contact' end));
 skipped=skipped+1;continue;end if;
  company=null;
  if firm is not null and dest is not null then
   select id into company from public.sales_records r where r.organization_id=org and r.kind='company' and r.owner_id=dest and not r.archived and lower(trim(r.name))=lower(firm) order by r.created_at,id limit 1;
   if company is null then insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'company',firm,dest,jsonb_strip_nulls(jsonb_build_object('industry',sector))) returning id into company;end if;
  end if;
  insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'contact',person,dest,jsonb_strip_nulls(jsonb_build_object('industry',sector,'company_name',firm,'email',email,'phone',phone,'source',left(coalesce(nullif(trim(item->>'source'),''),'Direct intake'),200),'company_website',left(item->>'website',500),'company_source_url',left(item->>'source_url',500),'brief',left(item->>'brief',2000),'email_evidence',case when email is not null then 'Unverified' end))) returning id into contact;
  if company is not null then insert into public.sales_relations(record_id,related_id,relation) values(contact,company,'company');end if;
  added=added+1;
 end loop;
 return jsonb_build_object('reasons',reasons,'added',added,'skipped',skipped,'contact_id',case when added=1 then contact end);
end $function$
;
revoke all on function public.sales_contact_intake(uuid,jsonb) from public,anon;
grant execute on function public.sales_contact_intake(uuid,jsonb) to authenticated,anka_sales_only;
