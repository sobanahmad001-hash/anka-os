-- Run with psql in a new, disposable Postgres database.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role authenticator;
create role supabase_auth_admin;
create schema private;
create schema auth;
create table auth.users(id uuid primary key,raw_app_meta_data jsonb);
create function auth.uid() returns uuid language sql as $$select current_setting('fixture.uid')::uuid$$;
create function auth.role() returns text language sql as $$select current_setting('fixture.role',true)$$;
create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
create function public.hybrid_oauth_api_guard() returns void language sql as $$select null::void$$;
create function public.hybrid_oauth_token_hook(event jsonb) returns jsonb language sql as $$select event$$;
create table public.organizations(id uuid primary key,status text);
create table public.projects(id uuid primary key,organization_id uuid,name text,archived_at timestamptz);
create table public.organization_memberships(organization_id uuid,user_id uuid,member_kind text,role text,department_id text,status text);
create table public.work_items(id uuid,organization_id uuid,project_id uuid,title text,status text,due_date date,assignee_id uuid,description text,department_id text,deleted_at timestamptz);
create table public.tasks(id uuid,organization_id uuid,project_id uuid,title text,status text,due_date date,assigned_to uuid,description text,department_id text,archived_at timestamptz);
\ir ../supabase/migrations/20261215140500_project_design_queue.sql

insert into auth.users values (md5('designer')::uuid);
insert into public.organizations values(md5('org')::uuid,'active');
insert into public.projects select md5(n)::uuid,md5('org')::uuid,n,null from unnest(array['Joined','Empty','Future']) n;
insert into public.organization_memberships values(md5('org')::uuid,md5('designer')::uuid,'team','contributor','design','active');
insert into private.project_design_queue_members select id,md5('designer')::uuid from public.projects where name<>'Future';
insert into public.work_items select gen_random_uuid(),md5('org')::uuid,md5('Joined')::uuid,n,'open',null,
  case when n='colleague' then md5('colleague')::uuid end,'brief','design',null from unnest(array['unassigned','colleague']) n;
insert into public.tasks values(gen_random_uuid(),md5('org')::uuid,md5('Joined')::uuid,'Design task','open',null,null,'brief','design',null);
insert into public.tasks values(gen_random_uuid(),md5('org')::uuid,md5('Joined')::uuid,'Sales task','open',null,null,'brief','sales',null);
select set_config('fixture.uid',md5('designer')::uuid::text,true);
set local role anka_design_only;
do $$
begin
 if (select count(*) from public.my_project_design_queues())<>2
    or (select jsonb_array_length(items) from public.my_project_design_queues() where project_name='Joined') is distinct from 3
    or (select items from public.my_project_design_queues() where project_name='Empty') is distinct from '[]'::jsonb
    or exists(select from public.my_project_design_queues() where project_name='Future' or items::text like '%Sales task%')
    or has_table_privilege(current_user,'public.tasks','select') then raise exception 'Queue isolation failed';end if;
end $$;
reset role;
delete from private.project_design_queue_members where project_id=md5('Joined')::uuid;
do $$
begin
 if exists(select from public.my_project_design_queues() where project_name='Joined') then raise exception 'Revocation failed';end if;
 if public.hybrid_oauth_token_hook('{"claims":{"app_metadata":{"workspace_scope":"design"}}}')#>>'{claims,role}' is distinct from 'anka_design_only' then raise exception 'Wrong scoped role';end if;
 if public.hybrid_oauth_token_hook('{"claims":{"role":"authenticated"}}')#>>'{claims,role}' is distinct from 'authenticated' then raise exception 'Unrelated role changed';end if;
end $$;
update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=md5('designer')::uuid;
select set_config('fixture.role','authenticated',true);
do $$
begin
  begin
    perform public.hybrid_oauth_api_guard();
    raise exception 'Older unrestricted role accepted';
  exception when insufficient_privilege then null;end;
  perform set_config('fixture.role','anka_design_only',true);
  perform set_config('request.path','/rpc/my_project_design_queues',true);
  perform public.hybrid_oauth_api_guard();
  perform set_config('request.path','/projects',true);
  begin
    perform public.hybrid_oauth_api_guard();
    raise exception 'Unrelated project route accepted';
  exception when insufficient_privilege then null;end;
end $$;
rollback;
