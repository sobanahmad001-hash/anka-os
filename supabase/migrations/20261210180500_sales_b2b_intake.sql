create table public.sales_intake_research(
  company_id uuid primary key references public.sales_records(id),
  request_id uuid not null default gen_random_uuid() unique,
  state text not null default 'pending' check(state in ('pending','complete','review')),
  message text not null default ''
);
alter table public.sales_intake_research enable row level security;
revoke all on public.sales_intake_research from public,anon,authenticated;
grant select,insert on public.sales_intake_research to authenticated;
grant update(state,message) on public.sales_intake_research to authenticated;
create policy sales_intake_jobs on public.sales_intake_research for all to authenticated using(public.sales_can_edit(company_id)) with check(public.sales_can_edit(company_id));
create function public.sales_b2b_import(org uuid, contact_name text, business text, industry text, website text, email text, phone text, preview boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  person text=trim(contact_name); firm text=trim(business); address text=lower(trim(email));
  site text=trim(website); domain text; company_ids uuid[]; people uuid[]; cid uuid; pid uuid; matched boolean;
begin
  if coalesce(public.sales_role(org),'') not in ('admin','rep') then raise exception 'Sales write access required'; end if;
  if coalesce(person,'')='' or coalesce(firm,'')='' or coalesce(industry,'') not in ('HVAC','U.S. Real Estate') then raise exception 'Name, business and industry required'; end if;
  if length(site)>0 and site !~* '^https://[a-z0-9.-]+\.[a-z]{2,}(/[^[:space:]]*)?$' then raise exception 'Review the company website'; end if;
  domain=regexp_replace(split_part(lower(site),'/',3),'^www\.','');
  perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
  select array_agg(id) into company_ids from public.sales_records r where r.organization_id=org and not r.archived and r.kind='company'
    and (lower(trim(r.name))=lower(firm) or (domain<>'' and regexp_replace(split_part(lower(r.details->>'website'),'/',3),'^www\.','')=domain));
  if cardinality(company_ids)>1 then raise exception 'Review multiple matching businesses'; end if;
  cid=company_ids[1];
  if cid is not null and not public.sales_can_edit(cid) then raise exception 'Business match requires administrator review';end if;
  if cid is not null and exists(select from public.sales_records r where r.id=cid and
    ((coalesce(r.details->>'industry','') not in ('',industry)) or
     (domain<>'' and coalesce(r.details->>'website','')<>'' and regexp_replace(split_part(lower(r.details->>'website'),'/',3),'^www\.','')<>domain))) then raise exception 'Review business industry or website conflict'; end if;
  select array_agg(distinct r.id) into people from public.sales_records r where r.organization_id=org and not r.archived and r.kind='contact'
    and ((address<>'' and lower(trim(r.details->>'email'))=address) or
         (lower(trim(r.name))=lower(person) and exists(select from public.sales_relations l where l.record_id=r.id and l.related_id=cid and l.relation='company')));
  if cardinality(people)>1 then raise exception 'Review multiple matching people'; end if;
  pid=people[1]; matched=pid is not null;
  if matched and not public.sales_can_edit(pid) then raise exception 'Contact match requires administrator review'; end if;
  if matched and (exists(select from public.sales_relations l where l.record_id=pid and l.relation='company' and l.related_id is distinct from cid)
     or exists(select from public.sales_records r where r.id=pid and (lower(trim(r.name))<>lower(person) or (address<>'' and coalesce(r.details->>'email','')<>'' and lower(trim(r.details->>'email'))<>address)))) then raise exception 'Review contact identity or existing company link'; end if;
  if preview is distinct from false then return jsonb_build_object('status',case when matched then 'Existing contact' else 'New contact' end||' · '||case when cid is null then 'new business' else 'existing business' end); end if;
  if cid is null then
    insert into public.sales_records(organization_id,kind,name,details) values(org,'company',firm,jsonb_build_object('website',site,'industry',industry)) returning id into cid;
  end if;
  update public.sales_records r set details=r.details||jsonb_strip_nulls(jsonb_build_object(
    'website',case when coalesce(r.details->>'website','')='' then nullif(site,'') end,
    'industry',case when coalesce(r.details->>'industry','')='' then industry end))
    where r.id=cid and ((coalesce(r.details->>'website','')='' and site<>'') or coalesce(r.details->>'industry','')='');
  if pid is null then
    insert into public.sales_records(organization_id,kind,name,details) values(org,'contact',person,jsonb_build_object('email',address,'phone',trim(phone),'status','Initial contact')) returning id into pid;
  end if;
  if matched then
    update public.sales_records r set details=r.details||jsonb_strip_nulls(jsonb_build_object(
      'email',case when coalesce(r.details->>'email','')='' then nullif(address,'') end,
      'phone',case when coalesce(r.details->>'phone','')='' then nullif(trim(phone),'') end))
    where r.id=pid and ((coalesce(r.details->>'email','')='' and address<>'') or (coalesce(r.details->>'phone','')='' and trim(phone)<>''));
  end if;
  if not exists(select from public.sales_relations where record_id=pid and related_id=cid and relation='company') then
    insert into public.sales_relations(record_id,related_id,relation) values(pid,cid,'company');
  end if;
  if public.sales_can_edit(cid) then
    insert into public.sales_intake_research(company_id) values(cid) on conflict do nothing;
  end if;
  return jsonb_build_object('status',case when matched then 'Matched existing contact' else 'Imported' end,'company',cid,'contact',pid);
end $$;
revoke all on function public.sales_b2b_import(uuid,text,text,text,text,text,text,boolean) from public,anon;
grant execute on function public.sales_b2b_import(uuid,text,text,text,text,text,text,boolean) to authenticated;
create function public.sales_lead_call(request_id uuid,contact uuid,company uuid,body jsonb,stage text)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid; brief_id uuid; handoff_id uuid; existing public.sales_activities; snapshot jsonb;
begin
  if not coalesce(public.sales_can_edit(contact) and public.sales_can_edit(company),false) or not exists(select from public.sales_relations where record_id=contact and related_id=company and relation='company') then raise exception 'Assigned linked contact required'; end if;
  if stage is null or stage not in ('Initial contact','Follow-up','Meeting scheduled','Qualified handoff','Disqualified') then raise exception 'Choose a lead stage';end if;
  if stage in ('Meeting scheduled','Qualified handoff') and nullif(trim(body->>'appointment'),'') is null then raise exception 'Appointment details required';end if;
  if coalesce(body->>'activity','')='' then
    saved=public.sales_research_save(request_id,company,'call',body||jsonb_build_object('contact',contact,'stage',stage));
  else
    if nullif(trim(body->>'next'),'') is null or nullif(trim(body->>'outcome'),'') is null or nullif(body->>'due','') is null or octet_length(body::text)>48000 then raise exception 'Outcome, next action and deadline required';end if;
    select * into strict existing from public.sales_activities where id=(body->>'activity')::uuid and record_id=contact and kind='Call' and details->>'source'='CallHippo' for update;
    snapshot=body||jsonb_build_object('contact',contact,'stage',stage,'activity_id',existing.id,'at',existing.occurred_at);
    if exists(select from public.sales_research_entries where id=request_id) then
      if not exists(select from public.sales_research_entries where id=request_id and company_id=company and author_id=auth.uid() and kind='call' and payload=snapshot) then raise exception 'Changed call retry';end if;
    else
      if exists(select from public.sales_tasks where activity_id=existing.id) then raise exception 'Follow-up already recorded for this call';end if;
      insert into public.sales_research_entries(id,company_id,kind,payload) values(request_id,company,'call',snapshot);
      insert into public.sales_activity_links(activity_id,record_id) values(existing.id,company) on conflict do nothing;
      insert into public.sales_tasks(record_id,activity_id,assignee_id,title,due_at) values(contact,existing.id,auth.uid(),body->>'next',(body->>'due')::timestamptz);
      update public.sales_activities set details=details||jsonb_build_object('rep_outcome',body->>'outcome','confirmed_answer',body->>'answer','participants',body->>'speaker') where id=existing.id;
    end if;
    saved=request_id;
  end if;
  update public.sales_records set details=jsonb_set(details,'{status}',to_jsonb(stage)) where id=contact and kind='contact';
  if stage='Qualified handoff' then
    if nullif(trim(body->>'speaker'),'') is null or nullif(trim(body->>'answer'),'') is null then raise exception 'Record the prospect name and actual answer for handoff'; end if;
    select id into brief_id from public.sales_research_entries where company_id=company and kind='brief' order by created_at desc limit 1;
    if brief_id is null then raise exception 'Review and save the company brief before founder handoff'; end if;
    handoff_id=md5('founder-handoff:'||request_id::text)::uuid;
    perform public.sales_research_save(handoff_id,company,'handoff',jsonb_build_object('appointment',body->>'appointment','brief_id',brief_id,'call_id',saved));
  end if;
  return saved;
end $$;
revoke all on function public.sales_lead_call(uuid,uuid,uuid,jsonb,text) from public,anon;
grant execute on function public.sales_lead_call(uuid,uuid,uuid,jsonb,text) to authenticated;