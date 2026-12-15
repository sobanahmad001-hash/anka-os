-- Additional schema used by the disposable #562 fixture. All changes roll back.
alter table public.project_manager_bindings add column organization_id uuid,
 add column project_id uuid,add column id uuid default gen_random_uuid(),
 add column source text,add column source_details jsonb,alter column status set default 'active';
create unique index fixture_pm on public.project_manager_bindings(organization_id,user_id,project_id) where status='active';
alter table public.projects alter column id set default gen_random_uuid(),add column description text,
 add column engagement_type text, add column status text default 'active',add column start_date date,
 add column due_date date,add column scope_statement text,add column exclusions text,add column portal_visible boolean;
alter table public.engagements alter column id set default gen_random_uuid(),add column legacy_project_id uuid,
 add column engagement_type text,add column client_id uuid,add column brand_id uuid,add column objective text,
 add column status text,add column lead_owner_id uuid,add column start_date date,add column target_date date,add column created_by uuid;
create table public.agency_clients(id uuid,organization_id uuid,name text,canonical_client_id uuid);
create table public.brands(id uuid,organization_id uuid,client_id uuid,name text,status text);
create table private.n2_project_commands(organization_id uuid,actor_id uuid,request_id uuid,command text,
 payload jsonb,result jsonb,project_id uuid,transaction_id bigint default txid_current(),primary key(organization_id,actor_id,request_id));
create function private.n1e_specialist_authority(uuid,uuid,text,uuid) returns boolean language sql as $$select $4=md5('reviewer')::uuid$$;
insert into auth.users(id,email) select md5(n)::uuid,n||'@example.test' from unnest(array['mm_owner','mm_manager','mm_staff']) n;
insert into public.organization_memberships select md5('org')::uuid,md5(n)::uuid,'team',
 case when n='mm_owner' then 'system_owner' else 'contributor' end,'marketing','active' from unnest(array['mm_owner','mm_manager','mm_staff']) n;
