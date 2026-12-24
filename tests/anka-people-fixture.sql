-- Only run with psql in a disposable, empty PostgreSQL 17 database.
\set ON_ERROR_STOP 1
begin;
create schema auth;create schema private;create schema sales_private;
 create role anon;create role authenticated;create role anka_sales_only;create role anka_design_only;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
 create function auth.role() returns text language sql stable as $$select 'authenticated'::text$$;
 create table auth.users(id uuid,email text,deleted_at timestamptz,banned_until timestamptz,raw_app_meta_data jsonb);
 create table organizations(id uuid,slug text,status text);
 create table profiles(id uuid,full_name text);
 create table organization_memberships(organization_id uuid,user_id uuid,member_kind text,role text,status text,department_id text);
 create table sales_private.invitations(organization_id uuid,user_id uuid,access_level text);
 create table sales_access(organization_id uuid,user_id uuid,access_level text);
 create table projects(id uuid,organization_id uuid,name text,archived_at timestamptz);
 create table work_items(id uuid,organization_id uuid,project_id uuid,assignee_id uuid,title text,status text,due_date date,updated_at timestamptz,deleted_at timestamptz);
 create table tasks(id uuid,organization_id uuid,project_id uuid,assigned_to uuid,title text,status text,due_date date,updated_at timestamptz,archived_at timestamptz);
 create table private.team_work_plan(project_id uuid,assignee uuid);
 create table sales_records(id uuid,organization_id uuid,kind text,owner_id uuid,archived boolean default false);
 create table sales_tasks(assignee_id uuid,record_id uuid,completed_at timestamptz);
 create table sales_private.sales_meetings(org uuid,closer uuid,starts timestamptz,state text);
 create table private.active_team_managers(user_id uuid);
 create table private.writers(id uuid);
 create function private.delivery_writers(uuid,uuid) returns table(id uuid) language sql as $$select id from private.writers$$;
\ir ../supabase/migrations/20261220215723_anka_people_links.sql
\ir anka-people.sql
alter table auth.users add column email_confirmed_at timestamptz, add column last_sign_in_at timestamptz;
 alter table sales_private.invitations add column email text,add column invitation_nonce uuid default gen_random_uuid(), add column expires_at timestamptz default now()+interval '24 hours',add column invited_by uuid;
 create table sales_private.business_grants(member uuid,org uuid,rights text[]);
 create table auth.sessions(id uuid,user_id uuid,not_after timestamptz);

 select set_config('test.actor','',true);
 select set_config('request.headers','{}',true);
\ir ../supabase/migrations/20261224150100_people_sales_review.sql
do $$begin perform public.people_sales_review();raise exception 'missing auth accepted';exception when insufficient_privilege then null;end$$;
 select set_config('request.headers',jsonb_build_object('x-anka-people',repeat('a',64))::text,true);
 update auth.users set email_confirmed_at=now(),last_sign_in_at=now(),raw_app_meta_data='{"workspace_scope":"sales"}' where email='staff@example.invalid';
 update sales_private.invitations set email='staff@example.invalid';
 do $$begin assert jsonb_array_length(public.people_sales_review()->'candidates')=1;end$$;
create or replace function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('session_id',nullif(current_setting('test.sid',true),''))$$;
\ir ../supabase/migrations/20261224150200_people_sales_access.sql
\ir people-sales-access.sql
rollback;
