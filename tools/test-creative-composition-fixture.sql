\set ON_ERROR_STOP on
-- Synthetic contract fixture only. Real project auth/RLS acceptance remains separate.
create schema auth;create schema private;
create role anon;create role authenticated;create role service_role;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('qa.actor',true),'')::uuid$$;
create table public.organizations(id uuid primary key);
create table public.projects(id uuid primary key);
create table public.engagements(id uuid primary key,organization_id uuid,project_id uuid);
create table public.service_catalog(id uuid primary key,department_id text,is_active boolean);
create table public.engagement_services(id uuid primary key,organization_id uuid,engagement_id uuid,service_id uuid,status text);
create table public.marketing_campaigns(id uuid primary key,organization_id uuid,engagement_id uuid);
create table private.design_media_generation_jobs(id uuid primary key,organization_id uuid,actor_id uuid,status text,request jsonb,output_manifest jsonb);
create function private.project_shared_chat_access(uuid,uuid,text) returns void language plpgsql as $$begin
 if auth.uid() is null or current_setting('qa.allowed',true) is distinct from 'yes' or $1<>'00000000-0000-4000-8000-000000000001'::uuid or $2<>'00000000-0000-4000-8000-000000000002'::uuid then raise insufficient_privilege;end if;
end;$$;
create function private.require_design_media_history(uuid,uuid,jsonb) returns void language plpgsql as $$begin
 if $2 is distinct from auth.uid() or current_setting('qa.design',true) is distinct from 'yes' then raise insufficient_privilege;end if;
end;$$;
