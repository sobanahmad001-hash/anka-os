-- The public review and commit paths continue to use sales_prospect_action.
-- A plan is computed without changing ownership or contacting a provider.
CREATE OR REPLACE FUNCTION sales_private.lead_base(org uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare policy sales_private.acquisition_policies; claimed int; interested int; allowance int; local_day date;
begin
  select * into policy from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=actor;
  if not found or not policy.enabled then return jsonb_build_object('enabled',false,'remaining',0); end if;
  local_day=(now() at time zone policy.timezone)::date;
  select count(*) into claimed from sales_private.acquisition_grants g where g.org_id=org and g.agent_id=actor
    and g.granted_at >= (local_day::timestamp at time zone policy.timezone)
    and g.granted_at < ((local_day+1)::timestamp at time zone policy.timezone);
  select count(*) into interested from public.sales_records r
  cross join lateral (select a.id, a.occurred_at, coalesce(sales_private.business_outcome(a.details),split_part(a.summary,' · ',1)) as disposition
    from public.sales_activities a where a.record_id=r.id and coalesce(sales_private.business_outcome(a.details),split_part(a.summary,' · ',1))
    in ('Interested','Appointment booked','Not interested') order by a.occurred_at desc,a.id desc limit 1) latest
  where r.organization_id=org and r.owner_id=actor and r.kind='contact' and not r.archived
    and not sales_private.prospect_blocked(r.details) and latest.disposition='Interested'
    and exists(select from public.sales_tasks t where t.record_id=r.id and t.completed_at is null and t.assignee_id=actor
      and (t.activity_id=latest.id or t.due_at>=latest.occurred_at and t.title<>'Initial call'));
  allowance=case when not extract(isodow from local_day)::int=any(policy.weekdays) then 0
    when interested>=policy.interest_threshold then policy.reduced_limit else policy.normal_limit end;
  return jsonb_build_object('enabled',true,'allowance',allowance,'claimed',claimed,'remaining',greatest(0,allowance-claimed),
    'interested',interested,'city',policy.city,'sector',policy.sector,'day',local_day,'timezone',policy.timezone);
end $function$
;
revoke all on function sales_private.lead_base(uuid,uuid) from public,anon,authenticated,anka_sales_only,service_role;

CREATE OR REPLACE FUNCTION sales_private.lead_day(org uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb=sales_private.lead_base(org,actor); p sales_private.acquisition_policies;
 x sales_private.extra_leads; n int; spent int; job uuid;
begin
 if not (s->>'enabled')::boolean then return s; end if;
 select * into strict p from sales_private.acquisition_policies where org_id=org and agent_id=actor;
 select * into x from sales_private.extra_leads where org_id=org and agent=actor and work_day=(s->>'day')::date;
 n=(s->>'allowance')::int;
 if extract(isodow from (s->>'day')::date)::int=any(p.weekdays) and x.decision='approved' then n=n+x.requested; end if;
 select coalesce(sum(reserved_mills),0) into spent from sales_private.lead_searches where org_id=org and agent=actor
   and created_at >= (date_trunc('day',now() at time zone 'UTC') at time zone 'UTC');
 select id into job from sales_private.lead_searches where org_id=org and agent=actor
   and phase in ('reserved','starting','running','staged') order by created_at desc limit 1;
 return s||jsonb_build_object('allowance',n,'remaining',greatest(0,n-(s->>'claimed')::int),'generation',p.generation_enabled,
 'state',p.generation_state,'search_listings_left',greatest(0,(120-spent)/6),'job',job,'extra',x.decision);
end $function$
;
revoke all on function sales_private.lead_day(uuid,uuid) from public,anon,authenticated,anka_sales_only,service_role;

create or replace function public.sales_acquisition_status(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if public.sales_invited_role(org) is distinct from 'rep' then raise exception 'Sales agent required'; end if;
 return sales_private.lead_day(org,auth.uid());
end $$;

create or replace function sales_private.lead_plan(o uuid) returns jsonb
language sql stable security definer set search_path='' as $$
with team as materialized (
 select a.id,a.label,p.sector,lower(trim(p.city)) city,p.generation_state region,
        sales_private.lead_day(o,a.id) as stats
 from sales_private.contact_agents(o) a
 join sales_private.invitations i on i.user_id=a.id and i.organization_id=o and i.access_level='rep'
 left join sales_private.acquisition_policies p on p.org_id=o and p.agent_id=a.id
), slots as (
 select t.id,t.sector,t.city,t.region,
 row_number() over(partition by t.sector,t.city,t.region order by n+(t.stats->>'claimed')::int,t.id) as rank
 from team t cross join lateral generate_series(1,(t.stats->>'remaining')::int) n
), existing as materialized (
 select distinct unnest(sales_private.prospect_keys(r.details)) k
 from public.sales_records r where r.organization_id=o and r.kind='contact'
), territories as (
 select distinct sector,city,region from slots where region is not null
), stock as materialized (
 select p.id,p.batch,p.state,t.sector,t.city,t.region,
 row_number() over(partition by t.sector,t.city,t.region order by (p.state='ready') desc,
   (nullif(trim(p.person->>'website'),'') is not null) desc,
   (nullif(trim(p.person->>'public_email'),'') is not null) desc,p.created_at,p.id) as rank
 from sales_private.prospects p join territories t
 on p.person->>'industry'=t.sector and lower(trim(p.person->>'city'))=t.city
 and coalesce(nullif(upper(p.person->>'region'),''),substring(upper(p.person->>'address') from '[, ]([A-Z]{2})[ ,]+[0-9]{5}'))=t.region
 where p.org_id=o and p.state in ('review','ready') and p.contact_id is null
 and nullif(trim(p.person->>'company'),'') is not null and nullif(trim(p.person->>'hold_reason'),'') is null
 and lower(coalesce(p.person->>'review_group',''))<>'hold'
 and not sales_private.prospect_blocked(p.person) and not sales_private.sales_stopped(o,null,p.person,'phone')
 and sales_private.call_number(coalesce(nullif(trim(p.person->>'main_phone'),''),p.person->>'direct_phone')) is not null
 and jsonb_array_length(p.evidence)>0 and cardinality(p.match_keys)>0
 and not exists(select from sales_private.prospects x where x.org_id=o and x.id<>p.id and x.match_keys && p.match_keys)
 and not exists(select from existing e where e.k=any(p.match_keys))
), picks as (
 select s.id agent, p.id,p.batch,p.state,p.rank from stock p join slots s using (sector,city,region,rank)
)
select coalesce(jsonb_agg(t.stats||jsonb_build_object('id',t.id,'label',t.label,
 'items',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'batch',p.batch,'state',p.state) order by p.rank)
 from picks p where p.agent=t.id),'[]'::jsonb),
 'phase',(select j.phase from sales_private.lead_searches j where j.org_id=o and j.agent=t.id order by j.created_at desc limit 1)
 ) order by t.label,t.id),'[]'::jsonb) from team t
$$;
revoke all on function sales_private.lead_plan(uuid) from public,anon,authenticated,anka_sales_only,service_role;

create or replace function public.sales_lead_plan(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 -- Reuse the access check for the private manager inbox, including OAuth exclusions.
 perform public.sales_prospect_list(org,null);
 return sales_private.lead_plan(org);
end $$;
revoke all on function public.sales_lead_plan(uuid) from public,anon;
grant execute on function public.sales_lead_plan(uuid) to authenticated,anka_sales_only;

-- Agents request extra supply. Only a manager may release a batch.

create or replace function public.sales_acquisition_claim(org uuid,request_id uuid,quantity integer)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' then raise exception 'Your manager assigns reviewed leads. Refresh Sales to request more.';end if;
 return sales_private.claim_batch(org,request_id,quantity,null);
end $$;

CREATE OR REPLACE FUNCTION public.sales_generation_request(org uuid, request_id uuid, quantity integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb; raw_limit int; j sales_private.lead_searches;
begin
 if org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' then raise exception 'Automatic refill is managed in Team. Refresh Sales to request more.';end if;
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
end $function$
;

CREATE OR REPLACE FUNCTION public.sales_prospect_action(org uuid, request_id uuid, action text, items jsonb, label text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare plan jsonb; actor uuid=auth.uid(); prior sales_private.prospect_requests; lookup jsonb; p sales_private.prospects; rec public.sales_records;
 item jsonb; d jsonb; ev jsonb; keys text[]; hits uuid[]; reason text; fingerprint text; output jsonb; note jsonb;
 dest uuid; contact uuid; company uuid; old_owner uuid; firm text; title text; affected int=0; skipped jsonb='{}'; i int=0;
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or coalesce(auth.jwt()->>'role','') not in ('anka_sales_only','authenticated')
 or (public.sales_invited_role(org) is distinct from 'manager' and public.sales_role(org) is distinct from 'manager' and (public.sales_role(org) is distinct from 'admin' or public.has_organization_role(org,array['system_owner']) is not true)) then raise exception 'Sales manager required';end if;
 if public.sales_invited_role(org) is distinct from 'manager' and action not in ('approve','assign','reassign') then raise insufficient_privilege;end if;
 if request_id is null or action is null or action not in ('import','enrich','research','approve','suppress','assign','reassign')
 or jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 1000
 or octet_length(items::text)>5000000 then raise exception 'Choose 1 to 1,000 prospects';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 fingerprint=md5(jsonb_build_array(action,items,label)::text);
 select * into prior from sales_private.prospect_requests q where q.org_id=org and q.request_id=$2;
 if found then
  if prior.actor<>actor or prior.fingerprint<>fingerprint then raise exception 'Request changed';end if;
  return prior.result;
 end if;
 select coalesce(jsonb_object_agg(k,v),'{}') into lookup from (
  select k,jsonb_agg(jsonb_build_array(r.id,case when sales_private.prospect_blocked(r.details) then 3 when r.archived then 2 else 1 end)) v
  from public.sales_records r cross join lateral unnest(sales_private.prospect_keys(r.details)) k
  where r.organization_id=org and r.kind='contact' group by k
 ) snapshot;
 for item in select value from jsonb_array_elements(items) loop
  i=i+1;reason=null;old_owner=null;dest=null;company=null;
  note=jsonb_build_object('action',action,'actor',actor,'at',now());
  if action in ('import','enrich') then
   select coalesce(jsonb_object_agg(key,trim(value)),'{}') into d from jsonb_each_text(item)
   where nullif(trim(value),'') is not null and key in ('name','company','industry','category','region','review_group','hold_reason','listing_id','other_emails','license','licensee','license_status','permit','permit_date','website','place_id','city','address','owner','owner_source','main_phone','direct_phone','public_email','verified_email','verification_source','research','suppressed','do_not_call','do_not_contact','opt_out','dnc','unsubscribed','archived','suppression','blocked');
   if coalesce(item->>'source_url','') !~* '^https?://[^[:space:]/]+[^[:space:]]*$'
    or coalesce(item->>'source_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (item->>'source_date')::date>current_date
    or coalesce(item->>'source','') not in ('Apify','License','Permit','Anka','Hunter','Other')
    then raise exception 'Row % needs a source, URL and observation date',i;end if;
   if d ? 'owner' and coalesce(d->>'owner_source','') !~* '^https?://[^[:space:]]+$' then raise exception 'Row % needs independent owner evidence',i;end if;
   if d ? 'verified_email' and (coalesce(d->>'verification_source','') !~* '^https?://[^[:space:]]+$' or d->>'verified_email' !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') then raise exception 'Row % needs email verification evidence',i;end if;
   if item->>'source'='Hunter' then
    if action<>'enrich' or d ? 'owner' then raise exception 'Hunter is only for selected email enrichment';end if;
    d=jsonb_strip_nulls(jsonb_build_object('verified_email',d->>'verified_email','verification_source',d->>'verification_source','public_email',d->>'public_email'));
   end if;
   ev=jsonb_build_object('source',item->>'source','url',item->>'source_url','date',item->>'source_date','facts',d);
   keys=sales_private.prospect_keys(d);
   if keys is null then raise exception 'Row % needs a phone, email, license, place ID or website',i;end if;
   select array_agg(z.id) into hits from sales_private.prospects z where z.org_id=org and z.match_keys && keys;
   reason=sales_private.prospect_conflict(lookup,keys,null);
   if action='import' then
    if coalesce(d->>'company',d->>'name') is null or coalesce(d->>'industry','') not in ('HVAC','U.S. Real Estate') then raise exception 'Row % needs a company or name and industry',i;end if;
    if hits is not null then reason=coalesce(reason,'pool');end if;
    if sales_private.prospect_blocked(item) then
      update sales_private.prospects z set state='blocked',revision=revision+1,history=history||jsonb_build_array(note||jsonb_build_object('action','suppression match'))
       where z.org_id=org and z.id=any(hits) and z.state in ('review','ready');
    end if;
    if reason is null then
     insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state,history)
     values(org,$2,left(coalesce(nullif(trim(label),''),'Lead batch'),120),d,keys,jsonb_build_array(ev),
     case when sales_private.prospect_blocked(item) then 'blocked' when d->>'review_group'='Hold' then 'hold' else 'review' end,jsonb_build_array(note));
    elsif d ? 'listing_id' and not exists(select from sales_private.prospects z where z.org_id=org and z.person->>'listing_id'=d->>'listing_id') then
     insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state,history)
     values(org,$2,left(label,120),d||jsonb_build_object('hold_reason',reason||' match'),keys,jsonb_build_array(ev),'duplicate',jsonb_build_array(note));
    end if;
   else
    select * into strict p from sales_private.prospects z where z.org_id=org and z.id=(item->>'id')::uuid for update;
    if p.revision is distinct from (item->>'revision')::int then raise exception 'Refresh the batch before enrichment';end if;
    if p.state not in ('review','ready') then reason='unavailable';
    elsif exists(select from unnest(hits) h where h<>p.id) then reason='ambiguous';
    elsif item->>'source'='Hunter' and (p.person ? 'verified_email' or (p.person ? 'public_email' and lower(coalesce(d->>'verified_email',''))<>lower(p.person->>'public_email'))) then reason='skip_verified_or_mismatch';
    elsif item->>'source'<>'Hunter' and not (keys && p.match_keys) then reason='no_match';
    elsif p.evidence @> jsonb_build_array(ev) then reason='duplicate_source';end if;
    if reason is null then
     d=d||(p.person-'brief');
     update sales_private.prospects set person=d,match_keys=sales_private.prospect_keys(d),evidence=evidence||jsonb_build_array(ev),
       state=case when sales_private.prospect_blocked(item) then 'blocked' else 'review' end,revision=revision+1,history=history||jsonb_build_array(note)
       where id=p.id;
    end if;
   end if;
   if reason is not null then skipped=jsonb_set(skipped,array[reason],to_jsonb(coalesce((skipped->>reason)::int,0)+1));continue;end if;
  else
   select * into strict p from sales_private.prospects z where z.org_id=org and z.id=(item->>'id')::uuid for update;
   if p.revision is distinct from (item->>'revision')::int then raise exception 'Batch changed. Refresh before continuing.';end if;
   d=p.person;
   if p.state in ('blocked','duplicate') or sales_private.prospect_blocked(d) then raise exception 'Suppressed prospect';end if;
   if action='suppress' then
    if p.contact_id is not null then raise exception 'Assigned contacts must be reviewed in CRM';end if;
    update sales_private.prospects set state='blocked',revision=revision+1,history=history||jsonb_build_array(note) where id=p.id;
   elsif action='research' then
    if p.state not in ('review','ready','hold') then raise exception 'Research unassigned leads only'; end if;
    update sales_private.prospects set person=d||jsonb_build_object('brief',concat_ws(' ',
      coalesce(d->>'company',d->>'name')||coalesce(' · '||(d->>'city'),'')||'.',
      'License on file: '||(d->>'license')||coalesce(' ('||(d->>'license_status')||')','')||'.',
      'Permit listed: '||(d->>'permit')||coalesce(' on '||(d->>'permit_date'),'')||'.',
      case when d ? 'owner' then 'Owner evidence attached for '||(d->>'owner')||'.' else 'Owner unconfirmed. Ask who oversees operations.' end,
      d->>'research',
      case when d->>'industry'='HVAC' then 'Ask how dispatch tracks callbacks and warranty visits.' else 'Ask how new inquiries are assigned and followed up.' end)),
      history=history||jsonb_build_array(note),revision=revision+1 where id=p.id;
   elsif action='approve' then
    if p.state not in ('review','hold') or coalesce(d->>'main_phone',d->>'direct_phone',d->>'verified_email',d->>'public_email') is null
     or sales_private.prospect_conflict(lookup,p.match_keys,null) is not null then raise exception 'Review needs a reachable, unique prospect';end if;
    update sales_private.prospects set state='ready',revision=revision+1,history=history||jsonb_build_array(note) where id=p.id;
   else
    dest=(item->>'agent')::uuid;
    if action='assign' and item->>'suggested'='true' then
     if plan is null then plan=sales_private.lead_plan(org);end if;
     if not exists(select from jsonb_array_elements(plan) a cross join lateral jsonb_array_elements(a->'items') pick
       where a->>'id'=dest::text and pick->>'id'=p.id::text and pick->>'state'='ready')
     then raise exception 'Supply or capacity changed. Refresh the suggested split.';end if;
    end if;
    if not exists(select from sales_private.contact_agents(org) ca join sales_private.invitations a on ca.id=a.user_id where a.organization_id=org and a.user_id=dest and a.access_level='rep')
    then raise exception 'Choose a Sales agent with access';end if;
    if sales_private.prospect_conflict(lookup,p.match_keys,p.contact_id) is not null then raise exception 'Contact conflict. Review again.';end if;
    firm=d->>'company';title=coalesce(d->>'name',d->>'owner',firm);
    if action='assign' and (sales_private.sales_stopped(org,null,d,'phone') or sales_private.call_number(coalesce(nullif(trim(d->>'main_phone'),''),d->>'direct_phone')) is null)
     then raise exception 'Check calling restrictions and phone before assigning';end if;
    if action='assign' then
     if p.state<>'ready' or p.contact_id is not null then raise exception 'Approve each unassigned prospect first';end if;
     insert into public.sales_records(organization_id,kind,name,owner_id,details)
      values(org,'contact',title,dest,d||jsonb_strip_nulls(jsonb_build_object('phone',coalesce(nullif(trim(d->>'main_phone'),''),d->>'direct_phone'),
      'email',coalesce(nullif(trim(d->>'public_email'),''),d->>'verified_email'),'company_name',firm,'company_website',d->>'website','prospect_sources',p.evidence,
      'prospect_zone',coalesce(nullif(d->>'prospect_zone',''),(select pol.timezone from sales_private.acquisition_policies pol
       where pol.org_id=org and pol.agent_id=dest and lower(pol.city)=lower(trim(d->>'city'))
        and pol.generation_state=coalesce(nullif(upper(d->>'region'),''),substring(upper(d->>'address') from '[, ]([A-Z]{2})[ ,]+[0-9]{5}')))))))
      returning id into contact;
     insert into sales_private.acquisition_grants(prospect_id,contact_id,org_id,agent_id)
       values(p.id,contact,org,dest);
     -- Reviewed assignments should be available for the current shift.
     insert into public.sales_tasks(record_id,assignee_id,title,due_at,work_type)
      select contact,dest,'Initial call',now(),'first' where not exists(select from public.sales_tasks st where st.record_id=contact and st.completed_at is null);
     update public.sales_tasks st set due_at=now() where st.record_id=contact and st.work_type='first' and st.completed_at is null;
    else
     if p.state<>'assigned' then raise exception 'Only assigned leads can move';end if;
     select * into strict rec from public.sales_records where id=p.contact_id and organization_id=org and kind='contact' for update;
     if rec.archived or sales_private.prospect_blocked(rec.details) or rec.owner_id is distinct from (item->>'owner')::uuid or rec.owner_id=dest
      then raise exception 'Owner changed, archived, suppressed or already assigned';end if;
     contact=rec.id;old_owner=rec.owner_id;
     update public.sales_records set owner_id=dest where id=contact;
     update public.sales_tasks set assignee_id=dest where record_id=contact and assignee_id=old_owner and completed_at is null;
     delete from public.sales_relations where record_id=contact and relation='company';
    end if;
    if firm is not null then
     select r.id into company from public.sales_records r where r.organization_id=org and r.kind='company'
      and r.owner_id=dest and not r.archived and lower(trim(r.name))=lower(trim(firm)) order by r.created_at limit 1;
     if company is null then
      insert into public.sales_records(organization_id,kind,name,owner_id,details)
       values(org,'company',firm,dest,jsonb_strip_nulls(jsonb_build_object('industry',d->>'industry','website',d->>'website'))) returning id into company;
     end if;
     insert into public.sales_relations(record_id,related_id,relation) values(contact,company,'company');
    end if;
    update sales_private.prospects set state='assigned',revision=revision+1,contact_id=contact,
     history=history||jsonb_build_array(note||jsonb_build_object('from',old_owner,'to',dest)) where id=p.id;
   end if;
  end if;
  affected=affected+1;
 end loop;
 output=jsonb_build_object('changed',affected,'skipped',skipped,'request',request_id);
 insert into sales_private.prospect_requests values(org,request_id,actor,fingerprint,output);
 return output;
end $function$
;

CREATE OR REPLACE FUNCTION public.sales_generation_service(org uuid, actor uuid, request_id uuid, op text, input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j sales_private.lead_searches; p sales_private.acquisition_policies; credential text;
begin
 if not exists(select from sales_private.invitations i join auth.users u on u.id=i.user_id where i.organization_id=org and i.user_id=actor and i.access_level='rep'
   and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())) then raise exception 'Active Sales agent required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 select * into strict j from sales_private.lead_searches where id=request_id and org_id=org and agent=actor for update;
 if j.criteria->>'mode'='auto' and op='take' and current_setting('sales.refill_job',true) is distinct from j.id::text then raise exception 'Scheduled worker required';end if;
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
end $function$
;
-- Only cron creates automatic reservations. Tickets expire and are consumed before network work.
alter table sales_private.lead_searches add column dispatch_ticket uuid, add column dispatched_at timestamptz;
create unique index sales_refill_tickets on sales_private.lead_searches(dispatch_ticket) where dispatch_ticket is not null;

CREATE OR REPLACE FUNCTION sales_private.stage_refill(org uuid, request_id uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j sales_private.lead_searches; s jsonb; d jsonb; keys text[]; res jsonb; ready int=0;
begin
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 s=sales_private.lead_day(org,actor);
 select * into strict j from sales_private.lead_searches where id=request_id and org_id=org and agent=actor for update;
 if j.phase='done' then return j.result;end if;
 if j.phase<>'staged' then raise exception 'Results unavailable';end if;
 if not coalesce((s->>'generation')::boolean and s->>'sector'=j.criteria->>'industry' and s->>'city'=j.criteria->>'city' and s->>'state'=j.criteria->>'state',false) then
 update sales_private.lead_searches set phase='closed',result=null where id=j.id;
 return '{"phase":"closed"}';end if;
 for d in select value from jsonb_array_elements(j.result) loop
   keys=sales_private.prospect_keys(d);
   if d->>'review_group' is distinct from 'Review' or nullif(d->>'hold_reason','') is not null or coalesce(d->>'company','')='' or coalesce(cardinality(keys),0)=0 or sales_private.sales_stopped(org,null,d,'phone')
      or lower(coalesce(d->>'category','')) <> all(case when s->>'sector'='HVAC' then array['hvac contractor','air conditioning contractor','air conditioning repair service','heating contractor'] else array['real estate agent','real estate agency','real estate broker','commercial real estate agency'] end)
      or d->>'industry' is distinct from s->>'sector' or lower(d->>'city') is distinct from lower(s->>'city') or sales_private.prospect_blocked(d)
      or sales_private.call_number(d->>'main_phone') is null or coalesce(d->>'source_url','') !~ '^https://'
      or exists(select from sales_private.prospects p where p.org_id=org and p.match_keys && keys)
      or exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and sales_private.prospect_keys(r.details) && keys)
      then continue;end if;
   insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state)
   values(org,j.batch_id,'Auto discovery · '||(s->>'city'),d||jsonb_build_object('region',s->>'state'),keys,jsonb_build_array(jsonb_build_object('source','Apify','url',d->>'source_url','date',d->>'source_date')),'review');
   ready=ready+1;
 end loop;
 res=jsonb_build_object('claimed',0,'pending_review',ready,'eligible',ready,'phase','done','cost',j.actual_usd);
 update sales_private.lead_searches set result=res,phase='done' where id=j.id;
 return res;
end $function$
;
revoke all on function sales_private.stage_refill(uuid,uuid,uuid) from public,anon,authenticated,anka_sales_only,service_role;

create or replace function sales_private.dispatch_leads() returns void
language plpgsql security definer set search_path='' as $$
declare o uuid; a jsonb; j sales_private.lead_searches; qty int; ticket uuid;
 utc_start timestamptz=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
begin
 if not pg_try_advisory_xact_lock(hashtextextended('sales-dispatch-leads',0)) then return;end if;
 for o in select distinct org_id from sales_private.acquisition_policies where org_id='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' and enabled and generation_enabled
  union select org_id from sales_private.lead_searches where org_id='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' and criteria->>'mode'='auto' and phase in ('reserved','running','staged')
 loop
  if not pg_try_advisory_xact_lock(hashtextextended(o::text||'sales-b2b-intake',0)) then continue; end if;
  for j in select * from sales_private.lead_searches where org_id=o and phase='staged' and criteria->>'mode'='auto'
  loop
   perform sales_private.stage_refill(o,j.id,j.agent);
  end loop;
  if exists(select from sales_private.apify_connections where org_id=o) then
   for a in select value from jsonb_array_elements(sales_private.lead_plan(o))
   loop
    if not coalesce((a->>'generation')::boolean,false) or a->>'job' is not null
      or extract(hour from now() at time zone (a->>'timezone')) not between 7 and 16 then continue;end if;
    qty=least(20,(a->>'search_listings_left')::int,(a->>'remaining')::int-jsonb_array_length(a->'items'));
    if qty<=0 then continue;end if;
    -- One run for a territory per UTC day. Do not keep buying an identical empty result.
    if exists(select from sales_private.lead_searches l where l.org_id=o and
      (l.agent=(a->>'id')::uuid and l.created_at>=utc_start
        or l.criteria->>'industry'=a->>'sector' and lower(l.criteria->>'city')=lower(a->>'city')
         and l.criteria->>'state'=a->>'state' and (l.created_at>=utc_start or l.phase in ('reserved','starting','running','staged')
          or (l.created_at>=now()-interval '7 days' and l.criteria->>'mode'='auto' and (l.phase='closed' or l.result->>'pending_review'='0')))))
    then continue;end if;
    insert into sales_private.lead_searches(id,org_id,agent,criteria,reserved_mills)
      values(gen_random_uuid(),o,(a->>'id')::uuid,jsonb_build_object('industry',a->>'sector','city',a->>'city',
       'state',a->>'state','limit',qty,'mode','auto'),qty*6);
   end loop;
  end if;
  for j in select * from sales_private.lead_searches where org_id=o and phase in ('reserved','running')
    and criteria->>'mode'='auto' and (dispatched_at is null or dispatched_at<now()-interval '3 minutes') for update
  loop
   if (j.phase='reserved' and j.created_at<utc_start) or j.created_at<now()-interval '24 hours'
      or not exists(select from sales_private.contact_agents(o) c join sales_private.invitations i
       on i.organization_id=o and i.user_id=c.id and i.access_level='rep' where c.id=j.agent)
   then update sales_private.lead_searches set phase='closed',dispatch_ticket=null where id=j.id;continue;end if;
   ticket=gen_random_uuid();
   update sales_private.lead_searches set dispatch_ticket=ticket,dispatched_at=now() where id=j.id;
   perform net.http_post(url:='https://fhoxaogfjszftoqtnbav.supabase.co/functions/v1/sales-lead-refill',
     body:=jsonb_build_object('ticket',ticket),timeout_milliseconds:=75000);
  end loop;
 end loop;
end $$;
revoke all on function sales_private.dispatch_leads() from public,anon,authenticated,anka_sales_only,service_role;

create or replace function public.sales_refill_take(ticket uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j sales_private.lead_searches; a jsonb; work jsonb;
begin
 select * into j from sales_private.lead_searches where dispatch_ticket=ticket and criteria->>'mode'='auto';
 if not found then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended(j.org_id::text||'sales-b2b-intake',0));
 update sales_private.lead_searches set dispatch_ticket=null where dispatch_ticket=ticket
 and dispatched_at>now()-interval '2 minutes' and phase in ('reserved','running') returning * into j;
 if not found then return null;end if;
 if j.phase='reserved' then
  select value into a from jsonb_array_elements(sales_private.lead_plan(j.org_id)) where value->>'id'=j.agent::text;
  if a is null or not coalesce((a->>'generation')::boolean,false)
     or (a->>'remaining')::int-jsonb_array_length(a->'items')<(j.criteria->>'limit')::int
     or j.reserved_mills<>(j.criteria->>'limit')::int*6 or (j.criteria->>'limit')::int not between 1 and 20
     or j.created_at < (date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')
  then update sales_private.lead_searches set phase='closed' where id=j.id;return null;end if;
 end if;
 perform set_config('sales.refill_job',j.id::text,true);
 work=public.sales_generation_service(j.org_id,j.agent,j.id,'take','{}');
 return work||jsonb_build_object('org',j.org_id,'actor',j.agent,'request_id',j.id);
end $$;
revoke all on function public.sales_refill_take(uuid) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_refill_take(uuid) to service_role;
select cron.schedule('sales-lead-refill','*/5 * * * *','select sales_private.dispatch_leads()');
