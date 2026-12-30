-- Sales-only identity. No backfill from login, staff or contact records.
create table sales_private.personal_profiles (
 org uuid not null references public.organizations(id) on delete cascade,
 actor uuid not null references auth.users(id) on delete cascade,
 sales_name text not null check (length(sales_name)<=80 and sales_name !~ '[[:cntrl:]<>@]'),
 designation text not null check (length(designation)<=100 and designation !~ '[[:cntrl:]]'),
 include_in_signature boolean not null,
 primary key(org,actor),
 check (not include_in_signature or sales_name<>'' or designation<>'')
);
alter table sales_private.personal_profiles enable row level security;
revoke all on sales_private.personal_profiles from public,anon,authenticated,anka_sales_only,service_role;

-- Use the existing, permission-checked signature writer in the same transaction.
create function sales_private.personal_profile(org uuid,profile jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid=auth.uid(); p sales_private.personal_profiles; sig text;
begin
 perform sales_private.customer_role(org);
 if profile is not null then
  if jsonb_typeof(profile) is distinct from 'object'
   or jsonb_typeof(profile->'name') is distinct from 'string'
   or jsonb_typeof(profile->'designation') is distinct from 'string'
   or jsonb_typeof(profile->'include') is distinct from 'boolean'
   or jsonb_typeof(profile->'signature') is distinct from 'string'
   or profile-array['name','designation','include','signature']<>'{}'::jsonb
  then raise invalid_parameter_value; end if;
  insert into sales_private.personal_profiles(org,actor,sales_name,designation,include_in_signature)
   values(org,who,btrim(profile->>'name'),btrim(profile->>'designation'),(profile->>'include')::boolean)
   on conflict on constraint personal_profiles_pkey do update
    set sales_name=excluded.sales_name,designation=excluded.designation,include_in_signature=excluded.include_in_signature;
 end if;
 sig=public.sales_personal_signature(org,profile->>'signature');
 select * into p from sales_private.personal_profiles s where s.org=$1 and s.actor=who;
 return jsonb_build_object('name',coalesce(p.sales_name,''),'designation',coalesce(p.designation,''),
  'include',coalesce(p.include_in_signature,false),'signature',sig);
end $$;
revoke all on function sales_private.personal_profile(uuid,jsonb) from public,anon,service_role;
grant execute on function sales_private.personal_profile(uuid,jsonb) to authenticated,anka_sales_only;

-- Bind at definition time without granting schema usage to web clients.
create function public.sales_personal_profile(org uuid,profile jsonb default null)
returns jsonb language sql security invoker set search_path=''
return sales_private.personal_profile(org,profile);
revoke all on function public.sales_personal_profile(uuid,jsonb) from public,anon,service_role;
grant execute on function public.sales_personal_profile(uuid,jsonb) to authenticated,anka_sales_only;

-- Only the authenticated mail service can reserve. Keep the existing access,
-- suppression, idempotency and delivery controls in sales_mail_transport.
create function public.sales_profile_mail_reserve(org uuid,actor uuid,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result=public.sales_mail_transport(org,actor,'reserve',payload);
 if result ? 'duplicate' then return result; end if;
 return result||jsonb_build_object('sales_name',coalesce((
  select p.sales_name from sales_private.personal_profiles p where p.org=$1 and p.actor=$2
 ),''));
end $$;
revoke all on function public.sales_profile_mail_reserve(uuid,uuid,jsonb) from public,anon,authenticated,anka_sales_only,anka_design_only;
grant execute on function public.sales_profile_mail_reserve(uuid,uuid,jsonb) to service_role;
