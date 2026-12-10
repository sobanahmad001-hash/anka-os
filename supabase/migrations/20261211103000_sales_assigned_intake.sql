alter table public.sales_records add column created_by uuid references auth.users(id) default auth.uid();
-- Historical creation identity is unknown. Avoid attributing older records to a later owner.
create function public.sales_agent_totals(org uuid)
returns table(agent_id uuid,agent_name text,added bigint,assigned bigint)
language plpgsql stable security definer set search_path='' as $$
begin
 if public.sales_admin(org) is not true and public.sales_invited_role(org) is distinct from 'manager'
 and public.sales_role(org) is distinct from 'manager' then raise exception 'Sales manager required'; end if;
 return query with agents as (
 select i.user_id from sales_private.invitations i where i.organization_id=org and i.access_level='rep' and i.user_id is not null
 union select a.user_id from public.sales_access a join public.organization_memberships m using(organization_id,user_id)
 where a.organization_id=org and a.access_level='rep' and m.status='active' and m.member_kind='team')
 select u.id,coalesce(nullif(p.full_name,''),u.email)::text,
 (select count(*) from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived and r.created_by=u.id),
 (select count(*) from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived and r.owner_id=u.id)
 from agents a join auth.users u on u.id=a.user_id left join public.profiles p on p.id=u.id order by 2,1;
end $$;
revoke all on function public.sales_agent_totals(uuid) from public,anon;
grant execute on function public.sales_agent_totals(uuid) to authenticated,anka_sales_only;

create function public.sales_assigned_intake(org uuid, assignee uuid, entries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); role_name text=public.sales_role(org); item jsonb; person text; firm text; email text; phone text; sector text; company_id uuid; contact_id uuid; added integer=0; skipped integer=0;
begin
 if actor is null or assignee is null or role_name is null or role_name not in ('rep','admin','manager') then raise exception 'Sales access required'; end if;
 if role_name='rep' then
  if assignee<>actor or jsonb_array_length(entries)<>1 then raise exception 'Add your own contact';end if;
 elsif not exists(select from public.sales_agent_totals(org) a where a.agent_id=assignee) then raise exception 'Select an active Sales agent';end if;
 if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 1000 or octet_length(entries::text)>2000000 then raise exception 'Use 1 to 1000 rows per batch';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 for item in select value from jsonb_array_elements(entries) loop
  person=trim(item->>'name'); firm=trim(item->>'company');email=lower(trim(item->>'email'));phone=trim(item->>'phone');sector=trim(item->>'industry');
  if nullif(person,'') is null or length(person)>300 or length(firm)>300 or length(email)>254 or length(phone)>60 or coalesce(sector,'') not in ('HVAC','U.S. Real Estate') then raise exception 'Check the contact name, company, phone, email and industry';end if;
  if role_name<>'rep' and coalesce(email,'')='' and coalesce(phone,'')='' then raise exception 'Imported contacts need an email or phone';end if;
  if exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived and
    ((email<>'' and lower(trim(r.details->>'email'))=email) or (length(regexp_replace(phone,'[^0-9]','','g'))>=7 and regexp_replace(r.details->>'phone','[^0-9]','','g')=regexp_replace(phone,'[^0-9]','','g') and lower(trim(r.name))=lower(person)))) then skipped=skipped+1;continue;end if;
  company_id=null;
  if nullif(firm,'') is not null then
   select r.id into company_id from public.sales_records r where r.organization_id=org and r.owner_id=assignee and r.kind='company' and not r.archived and lower(trim(r.name))=lower(firm) order by r.created_at limit 1;
   if company_id is null then insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'company',firm,assignee,jsonb_build_object('industry',sector)) returning id into company_id;end if;
  end if;
  insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'contact',person,assignee,jsonb_strip_nulls(jsonb_build_object('email',email,'phone',phone,'industry',sector,'company_name',nullif(firm,'')))) returning id into contact_id;
  if company_id is not null then insert into public.sales_relations(record_id,related_id,relation) values(contact_id,company_id,'company');end if;
  added=added+1;
 end loop;
 return jsonb_build_object('added',added,'skipped',skipped,'contact_id',case when added=1 then contact_id end);
end $$;
revoke all on function public.sales_assigned_intake(uuid,uuid,jsonb) from public,anon;
grant execute on function public.sales_assigned_intake(uuid,uuid,jsonb) to authenticated,anka_sales_only;
