-- Synthetic dependencies for tests/team-release.mjs. Run after marketing-manager-setup.
alter table public.organizations add column slug text;
update public.organizations set slug='anka-sphere' where id=md5('org')::uuid;
create table public.clients(
  id uuid primary key default gen_random_uuid(),organization_id uuid,name text,email text,company text,
  industry text,status text default 'active',notes text,owner_id uuid
);
insert into public.clients(id,organization_id,name) values(md5('client')::uuid,md5('org')::uuid,'Client');
alter table public.agency_clients alter column id set default gen_random_uuid(),
  add column legal_name text,add column primary_email text,add column website_url text,
  add column status text default 'active', add column industry text, add column created_by uuid,
  add column owner_id uuid, add column legacy_client_id uuid;
alter table public.brands alter column id set default gen_random_uuid(),add column is_default boolean default false,
  add column website_url text,add column description text,add column created_by uuid;
-- Mirror the existing canonical command's signature, shape and identity linkage.
create function public.create_commercial_client(p_org uuid,p_name text,p_brand text,p_legal text,p_email text,p_site text)
returns jsonb language plpgsql set search_path='' as $$
declare c uuid; a uuid; b uuid;
begin
  insert into public.clients(organization_id,name,email,company,owner_id) values(p_org,p_name,p_email,p_name,auth.uid()) returning id into c;
  insert into public.agency_clients(organization_id,name,canonical_client_id,legacy_client_id,primary_email,website_url)
    values(p_org,p_name,c,c,p_email,p_site) returning id into a;
  insert into public.brands(organization_id,client_id,name,status,is_default,created_by,website_url)
    values(p_org,a,p_brand,'active',true,auth.uid(),p_site) returning id into b;
  return jsonb_build_object('canonical_client',jsonb_build_object('id',c),'client',jsonb_build_object('id',a),'brand',jsonb_build_object('id',b));
end; $$;
revoke all on function public.create_commercial_client(uuid,text,text,text,text,text) from public;
