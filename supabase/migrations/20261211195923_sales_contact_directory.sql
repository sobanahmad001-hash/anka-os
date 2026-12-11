-- Existing records keep their owner and creator. Only private contacts can await assignment.
alter table public.sales_records alter column owner_id drop not null;
alter table public.sales_records add constraint sales_unassigned_private_contact check
  (owner_id is not null or (kind='contact' and visibility='private'));

create or replace function public.sales_check_record() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' and auth.uid() is not null then new.created_by=auth.uid();
 elsif tg_op='UPDATE' then new.created_by=old.created_by;
 end if;
 if new.owner_id is null then
  if (tg_op='INSERT' or old.owner_id is not null) and coalesce(public.sales_role(new.organization_id),'') not in ('admin','manager') then
   raise exception 'Manager required for unassigned contacts';end if;
 elsif not exists(select from public.organization_memberships where organization_id=new.organization_id and user_id=new.owner_id and status='active' and member_kind='team')
 and not exists(select from sales_private.invitations where organization_id=new.organization_id and user_id=new.owner_id and access_level in ('rep','manager')) then
  raise exception 'Choose an active team member';
 end if;
 new.updated_at=clock_timestamp();return new;
end $$;

create function sales_private.contact_agents(org uuid) returns table(id uuid,label text)
language sql stable security definer set search_path='' as $$
 select distinct u.id,coalesce(nullif(trim(p.full_name),''),u.email)::text
 from auth.users u left join public.profiles p on p.id=u.id
 where u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) and u.last_sign_in_at is not null
 and (exists(select from sales_private.invitations i where i.organization_id=org and i.user_id=u.id and i.access_level='rep')
 or (not exists(select from sales_private.invitations i where i.organization_id=org and i.user_id=u.id) and exists(select from public.sales_access a join public.organization_memberships m using(organization_id,user_id)
 where a.organization_id=org and a.user_id=u.id and a.access_level='rep' and m.status='active' and m.member_kind='team'))) order by 2,1
$$;
revoke all on function sales_private.contact_agents(uuid) from public,anon,authenticated,anka_sales_only;

create function public.sales_contact_intake(org uuid,entries jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); role_name text=public.sales_role(org); dest uuid; item jsonb; person text; firm text; email text; phone text; sector text;
 added int=0; skipped int=0; contact uuid; company uuid; keys text[];
begin
 if actor is null or coalesce(role_name,'') not in ('admin','manager','rep') then raise exception 'Sales access required';end if;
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
  if sales_private.prospect_blocked(item) or exists(select from sales_private.prospects p where p.org_id=org and p.match_keys&&keys)
  or exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and
  ((email is not null and lower(trim(r.details->>'email'))=email) or (phone is not null and length(regexp_replace(phone,'[^0-9]','','g'))>=7 and right(regexp_replace(r.details->>'phone','[^0-9]','','g'),10)=right(regexp_replace(phone,'[^0-9]','','g'),10) and (r.archived or lower(trim(r.name))=lower(person) or sales_private.prospect_blocked(r.details)))
   or (email is null and phone is null and lower(trim(r.name))=lower(person) and coalesce(lower(trim(r.details->>'company_name')),'')=coalesce(lower(firm),'')))) then skipped=skipped+1;continue;end if;
  company=null;
  if firm is not null and dest is not null then
   select id into company from public.sales_records r where r.organization_id=org and r.kind='company' and r.owner_id=dest and not r.archived and lower(trim(r.name))=lower(firm) order by r.created_at,id limit 1;
   if company is null then insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'company',firm,dest,jsonb_strip_nulls(jsonb_build_object('industry',sector))) returning id into company;end if;
  end if;
  insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'contact',person,dest,jsonb_strip_nulls(jsonb_build_object('industry',sector,'company_name',firm,'email',email,'phone',phone))) returning id into contact;
  if company is not null then insert into public.sales_relations(record_id,related_id,relation) values(contact,company,'company');end if;
  added=added+1;
 end loop;
 return jsonb_build_object('added',added,'skipped',skipped,'contact_id',case when added=1 then contact end);
end $$;

create function public.sales_assign_unassigned(org uuid,ids uuid[],agent uuid) returns int
language plpgsql security definer set search_path='' as $$
declare rec public.sales_records; linked public.sales_records; firm text; company uuid; changed int=0;
begin
 if auth.uid() is null or coalesce(public.sales_role(org),'') not in ('admin','manager') then raise exception 'Manager required';end if;
 if coalesce(cardinality(ids),0) not between 1 and 1000 or not exists(select from sales_private.contact_agents(org) a where a.id=agent) then raise exception 'Choose available contacts and an active agent';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 for rec in select r.* from public.sales_records r where r.id=any(ids) and r.organization_id=org and r.kind='contact' and not r.archived and r.owner_id is null order by r.id for update loop
  if sales_private.prospect_blocked(rec.details) then raise exception 'Suppressed contact cannot be assigned';end if;
  update public.sales_records set owner_id=agent where id=rec.id;
  select c.* into linked from public.sales_relations l join public.sales_records c on c.id=l.related_id where l.record_id=rec.id and l.relation='company' and c.organization_id=org and c.kind='company';
  firm=coalesce(nullif(trim(linked.name),''),nullif(trim(rec.details->>'company_name'),''));company=null;
  if firm is not null then
   select r.id into company from public.sales_records r where r.organization_id=org and r.owner_id=agent and r.kind='company' and not r.archived and lower(trim(r.name))=lower(firm) order by r.created_at,r.id limit 1;
   if company is null then insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'company',firm,agent,jsonb_strip_nulls(jsonb_build_object('industry',rec.details->>'industry','website',coalesce(rec.details->>'company_website',linked.details->>'website')))) returning id into company;end if;
   if linked.id is distinct from company then
    delete from public.sales_relations where record_id=rec.id and relation='company' and related_id=linked.id;
    insert into public.sales_relations(record_id,related_id,relation) values(rec.id,company,'company');
   end if;
  end if;
  changed=changed+1;
 end loop;
 if changed<>cardinality(ids) then raise exception 'Selection changed. Refresh and select unassigned contacts again.';end if;
 return changed;
end $$;
create function public.sales_contact_directory(org uuid, industry text default '', owner_filter text default '', creator_filter text default '', page_num int default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare who uuid=auth.uid(); access text=public.sales_role(org); result jsonb;
begin
 if who is null or coalesce(access,'') not in ('rep','manager','admin') then raise exception 'Sales access required';end if;
 if page_num not between 0 and 100000 then raise exception 'Invalid page';end if;
 with visible as materialized (
 select r.id,r.name,r.details,r.owner_id,r.created_by,
 coalesce(nullif(trim(r.details->>'industry'),''),'Uncategorized') sector,
 coalesce(r.owner_id::text,'unassigned') owner_key,coalesce(r.created_by::text,'unknown') creator_key
 from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived and (access in ('admin','manager') or r.owner_id=who)
 ), people as materialized (
 select u.id::text key,coalesce(nullif(trim(p.full_name),''),u.email,'Former team member') label
 from (select created_by id from visible union select owner_id from visible) v join auth.users u on u.id=v.id left join public.profiles p on p.id=u.id
 ), matched as materialized (
 select * from visible where (industry='' or sector=industry) and (owner_filter='' or owner_key=owner_filter) and (creator_filter='' or creator_key=creator_filter)
 ), page as (select * from matched order by name,id limit 30 offset (coalesce(page_num,0)*30))
 select jsonb_build_object(
 'batch_ids',case when access in ('manager','admin') and owner_filter='unassigned' then (select coalesce(jsonb_agg(id order by name,id),'[]') from (select id,name from matched order by name,id limit 1000) b) else '[]'::jsonb end,
 'total',(select count(*) from visible),'matched',(select count(*) from matched),
 'sectors',(select coalesce(jsonb_agg(jsonb_build_object('key',sector,'count',n) order by sector),'[]') from (select sector,count(*) n from visible group by sector)s),
 'people',(select coalesce(jsonb_object_agg(key,label),'{}') from people),
 'owners',(select coalesce(jsonb_object_agg(owner_key,n),'{}') from (select owner_key,count(*) n from visible group by owner_key)s),
 'creators',(select coalesce(jsonb_object_agg(creator_key,n),'{}') from (select creator_key,count(*) n from visible group by creator_key)s),
 'agents',case when access in ('admin','manager') then (select coalesce(jsonb_agg(to_jsonb(a) order by a.label,a.id),'[]') from sales_private.contact_agents(org) a) else '[]'::jsonb end,
 'rows',(select coalesce(jsonb_agg(to_jsonb(page) order by name,id),'[]') from page)
 ) into result;
 return result;
end $$;
revoke all on function public.sales_contact_directory(uuid,text,text,text,int),public.sales_assign_unassigned(uuid,uuid[],uuid),public.sales_contact_intake(uuid,jsonb) from public,anon;
grant execute on function public.sales_contact_directory(uuid,text,text,text,int),public.sales_assign_unassigned(uuid,uuid[],uuid),public.sales_contact_intake(uuid,jsonb) to authenticated,anka_sales_only;

-- Preserve the advanced import and research workflows, defaulting only new admin contacts to unassigned.
CREATE OR REPLACE FUNCTION public.sales_b2b_import(org uuid, contact_name text, business text, industry text, website text, email text, phone text, preview boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'contact',person,case when public.sales_role(org)='rep' then auth.uid() end,jsonb_build_object('industry',industry,'company_name',firm,'company_website',site,'email',address,'phone',trim(phone),'status','Initial contact')) returning id into pid;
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
end $function$;
CREATE OR REPLACE FUNCTION public.sales_import_row(org uuid, record_kind text, file_key text, row_number integer, record_name text, fields jsonb, company uuid, contact uuid, allow_duplicate boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare saved uuid;actor uuid=auth.uid();permission text=public.sales_role(org);
begin
 if permission is null or permission not in ('admin','rep') then raise exception 'Sales write access required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||actor::text||file_key||row_number::text,0));
 select i.record_id into saved from public.sales_import_rows i where i.organization_id=org and i.user_id=actor and i.file_key=sales_import_row.file_key and i.row_number=sales_import_row.row_number;
 if found then return jsonb_build_object('status','already imported');end if;
 if not coalesce(allow_duplicate,false) and exists(select from public.sales_records r where r.organization_id=org and r.kind=record_kind and lower(trim(r.name))=lower(trim(record_name)) and (permission='admin' or r.owner_id=actor or r.visibility='team')) then return jsonb_build_object('status','possible duplicate');end if;
 if company is not null and (record_kind not in ('contact','deal') or not exists(select from public.sales_records r where r.id=company and r.kind='company' and r.organization_id=org and (permission='admin' or r.owner_id=actor or r.visibility='team'))) then raise exception 'Company link unavailable';end if;
 if contact is not null and (record_kind<>'deal' or not exists(select from public.sales_records r where r.id=contact and r.kind='contact' and r.organization_id=org and (permission='admin' or r.owner_id=actor or r.visibility='team'))) then raise exception 'Contact link unavailable';end if;
 insert into public.sales_records(organization_id,kind,name,details,owner_id) values(org,record_kind,record_name,fields,case when record_kind='contact' and permission='admin' then null else actor end) returning id into saved;
 if company is not null then insert into public.sales_relations values(saved,company,'company');end if;
 if contact is not null then insert into public.sales_relations values(saved,contact,'contact');end if;
 insert into public.sales_import_rows values(org,actor,file_key,row_number,saved);
 return jsonb_build_object('status','imported');
end $function$;
