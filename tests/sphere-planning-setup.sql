-- Synthetic dependencies after the onboarding fixture. Deliberately empty
-- initial page inventory so a fixture cannot supply the first page for us.
create table public.service_catalog(id uuid primary key default gen_random_uuid(),organization_id uuid,slug text,name text,is_active boolean default true);
insert into public.service_catalog(organization_id,slug,name) select md5('org')::uuid,s,s from unnest(array[
  'setup_development_website_page_build','setup_marketing_social_calendar','setup_design_campaign_creative_direction','setup_content_content_editing']) s;
create table public.project_service_scopes(id uuid primary key default gen_random_uuid(),organization_id uuid, project_id uuid, service_id uuid,
 status text default 'proposed',revision bigint default 1,quantity integer,unique(project_id,service_id));
-- Stand-in for the existing N2 command, including the expected revision gate.
create function public.change_project_service_scope(p_org uuid,p_project uuid,p_request uuid,p_action text,p_scope uuid default null,
 p_service uuid default null,p_statement text default null,p_exclusions text default null,p_quantity integer default 1,p_owner uuid default null,
 p_start date default null,p_end date default null,p_expected_revision bigint default null)
returns jsonb language plpgsql set search_path='' as $$
declare s public.project_service_scopes;
begin
 if p_action='add' then
   insert into public.project_service_scopes(organization_id,project_id,service_id,quantity)
     values(p_org,p_project,p_service,p_quantity) returning * into s;
 elsif p_action='activate' then
   update public.project_service_scopes set status='active',revision=revision+1
    where organization_id=p_org and project_id=p_project and id=p_scope and revision=p_expected_revision returning * into strict s;
 else raise invalid_parameter_value; end if;
 return jsonb_build_object('scope_id',s.id,'revision',s.revision);
end;$$;
revoke all on function public.change_project_service_scope(uuid,uuid,uuid,text,uuid,uuid,text,text,integer,uuid,date,date,bigint) from public;
create table private.website_manual_pages(id uuid primary key,project_id uuid,organization_id uuid,page_path text,title text,intended_url text,
 page_state text,brief text,organic_mode text,targets jsonb,revision integer,updated_by uuid,unique(project_id,page_path));
create or replace function private.website_inventory_rows(uuid,uuid) returns setof jsonb language sql stable as $$
 select jsonb_build_object('id',m.id,'title',m.title,'path',m.page_path) from private.website_manual_pages m
 where m.organization_id=$1 and m.project_id=$2
 union all select jsonb_build_object('title','Homepage','path','/','id',md5('page')::uuid) where $2=md5('Joined')::uuid
$$;
alter table public.tasks add column if not exists priority text;
alter table private.marketing_activity_details add column if not exists draft_deadline date;
create table if not exists public.task_dependencies(organization_id uuid,project_id uuid,task_id uuid,
 depends_on_task_id uuid,dependency_type text default 'finish_to_start',created_by uuid);
