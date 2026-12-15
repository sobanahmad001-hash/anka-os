-- Marketing managers use the existing restricted contributor token. The owner
-- grants project creation here. Management additionally requires an active N1
-- binding for the exact project. Installation provisions no people or projects.
create table private.marketing_manager_grants (
 organization_id uuid not null references public.organizations(id),
 user_id uuid not null references auth.users(id),
 granted_by uuid not null references auth.users(id),
 granted_at timestamptz not null default clock_timestamp(),
 revoked_by uuid references auth.users(id),
 revoked_at timestamptz,
 primary key (organization_id,user_id,granted_at),
 check ((revoked_by is null)=(revoked_at is null))
);
create unique index team_manager_active_grant on private.marketing_manager_grants(user_id) where revoked_at is null;
alter table private.marketing_manager_grants enable row level security;
revoke all on private.marketing_manager_grants from public,anon,authenticated,anka_design_only,service_role;

-- The live grant matters even for JWTs issued before a revocation.
create view private.active_team_managers as
 select g.organization_id,g.user_id from private.marketing_manager_grants g
 join auth.users u on u.id=g.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
 join public.organizations o on o.id=g.organization_id and o.status='active'
 join public.organization_memberships m on m.organization_id=g.organization_id and m.user_id=g.user_id
 where g.revoked_at is null and m.member_kind='team' and m.role='contributor' and m.status='active';
revoke all on private.active_team_managers from public,anon,authenticated,anka_design_only,service_role;

create function private.bound_marketing_manager(p_org uuid,p_project uuid,p_actor uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists (
  select from private.active_team_managers g
  join public.project_manager_bindings b using(organization_id,user_id)
  join public.projects p on p.id=b.project_id and p.organization_id=b.organization_id
  where g.organization_id=p_org and g.user_id=p_actor and b.project_id=p_project and b.status='active'
    and p.archived_at is null
 )
$$;

create function private.team_manager_allowed(p_org uuid,p_project uuid,p_actor uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_actor is null or auth.role() is null or auth.jwt()->>'client_id' is not null then return false;end if;
 if auth.role() is distinct from 'service_role' and p_actor is distinct from auth.uid() then return false;end if;
 if auth.role()='anka_design_only' or exists (
   select from auth.users u where u.id=p_actor and u.raw_app_meta_data->>'workspace_scope'='design'
 ) then
  return auth.role() in ('anka_design_only','service_role') and private.bound_marketing_manager(p_org,p_project,p_actor);
 end if;
 if auth.role() in ('authenticated','service_role') then
  return private.n1c_can_assign(p_org,p_project,p_actor);
 end if;
 return false;
end;$$;
revoke all on function private.bound_marketing_manager(uuid,uuid,uuid),private.team_manager_allowed(uuid,uuid,uuid)
 from public,anon,authenticated,anka_design_only,service_role;

-- List and change grants from the owner account only. Restricted workspace
-- routing survives revocation so it cannot accidentally confer broad access.
create function public.marketing_manager_access(p_org uuid,p_email text default null,p_enabled boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); candidate uuid; scope text;
begin
 if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null then
  raise insufficient_privilege;
 end if;
 perform 1 from public.organization_memberships m join public.organizations o on o.id=m.organization_id
 where o.id=p_org and o.status='active' and m.user_id=actor and m.member_kind='team'
   and m.status='active' and m.role='system_owner' for share of m,o;
 if not found then raise insufficient_privilege; end if;
 if p_email is not null or p_enabled is not null then
  if p_enabled is null or nullif(trim(p_email),'') is null then raise exception 'Choose a staff account and an access action.'; end if;
  select u.id,u.raw_app_meta_data->>'workspace_scope' into strict candidate,scope
  from auth.users u where lower(u.email)=lower(trim(p_email)) and u.id<>actor
   and (exists (select from public.organization_memberships m where m.organization_id=p_org and m.user_id=u.id)
     or exists (select from private.marketing_manager_grants g where g.organization_id=p_org and g.user_id=u.id and g.revoked_at is null))
   for update;
  if p_enabled then
   perform 1 from public.organization_memberships m where m.user_id=candidate and m.organization_id=p_org
     and m.member_kind='team' and m.role='contributor' and m.status='active' for share;
   if not found or (scope is not null and scope<>'design') or exists (
    select from public.organization_memberships m where m.user_id=candidate and m.status='active' and m.organization_id<>p_org
   ) then raise exception 'Choose an active, dedicated contributor in this organization.' using errcode='42501';end if;
   insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
   values(p_org,candidate,actor) on conflict (user_id) where revoked_at is null do nothing;
   if not exists(select from private.marketing_manager_grants where organization_id=p_org and user_id=candidate and revoked_at is null)
    then raise insufficient_privilege;end if;
   update auth.users set raw_app_meta_data=coalesce(raw_app_meta_data,'{}')||
    '{"workspace_scope":"design","project_team":true,"marketing_manager":true}'::jsonb where id=candidate;
  else
   update private.marketing_manager_grants set revoked_at=clock_timestamp(),revoked_by=actor
    where organization_id=p_org and user_id=candidate and revoked_at is null;
   if found then update auth.users set raw_app_meta_data=raw_app_meta_data-'marketing_manager' where id=candidate;end if;
  end if;
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('email',u.email,'id',u.id,'projects',(
   select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'project_id',b.project_id)),'[]'::jsonb) from public.project_manager_bindings b where b.user_id=g.user_id and b.organization_id=p_org and b.status='active'
 )) order by u.email) from private.marketing_manager_grants g join auth.users u on u.id=g.user_id
 where g.organization_id=p_org and g.revoked_at is null),'[]'::jsonb);
exception when no_data_found or too_many_rows then
 raise exception 'Choose an existing contributor in this organization.' using errcode='42501';
end;$$;
revoke all on function public.marketing_manager_access(uuid,text,boolean) from public,anon,anka_design_only,service_role;
grant execute on function public.marketing_manager_access(uuid,text,boolean) to authenticated;

-- Maintain existing specialist review and prevent self-review. A manager may
-- review only team outputs in their own bound projects, never unrelated work.
create or replace function private.p7_eligible_reviewer(
 p_org uuid,p_project uuid,p_department text,p_creator uuid,p_owner uuid,p_reviewer uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 return p_reviewer is distinct from p_creator and p_reviewer is distinct from p_owner
  and (private.n1e_specialist_authority(p_org,p_project,p_department,p_reviewer)
   or (p_department in ('content','marketing','design') and private.bound_marketing_manager(p_org,p_project,p_reviewer)));
end;$$;

-- Keep N2's canonical draft, engagement, binding and immutable command receipt.
-- Only the restricted wrapper below may call this path on behalf of a manager.
create or replace function public.create_draft_project(
  p_organization_id uuid, p_request_id uuid, p_name text, p_description text,
  p_engagement_type text, p_client_id uuid, p_brand_id uuid, p_manager_id uuid,
  p_start_date date, p_due_date date, p_scope_statement text, p_exclusions text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  project_id uuid;
  engagement_id uuid;
  agency_id uuid;
  manager_binding_id uuid;
  payload jsonb;
  receipt private.n2_project_commands%rowtype;
  result jsonb;
begin
  if auth.role()='anka_design_only' then
    actor := auth.uid();
    if actor is null or auth.jwt()->>'client_id' is not null or p_manager_id is distinct from actor then
      raise insufficient_privilege;
    end if;
    perform 1 from private.active_team_managers g where g.organization_id=p_organization_id and g.user_id=actor for share;
    if not found then raise insufficient_privilege;end if;
  else
    actor := private.n1b_require_admin(p_organization_id);
  end if;
  if p_request_id is null or nullif(trim(coalesce(p_name,'')),'') is null
    or length(trim(p_name)) > 240 or p_engagement_type is null
    or p_engagement_type not in ('internal','project','retainer')
    or (p_start_date is not null and p_due_date is not null and p_due_date < p_start_date) then
    raise exception 'Complete valid draft-project inputs required.' using errcode='22023';
  end if;
  if p_engagement_type='internal' then
    if p_client_id is not null or p_brand_id is not null then
      raise exception 'Internal Work cannot select client or brand.' using errcode='22023';
    end if;
  else
    if p_client_id is null or p_brand_id is null then
      raise exception 'Client and brand are required for a client draft.' using errcode='22023';
    end if;
    select a.id into agency_id from public.agency_clients a
      join public.brands b on b.client_id=a.id and b.organization_id=a.organization_id
      where a.canonical_client_id=p_client_id and a.organization_id=p_organization_id
        and b.id=p_brand_id and b.status='active' for share of a,b;
    if not found then raise exception 'Same-organization client and brand required.' using errcode='42501'; end if;
  end if;
  if p_manager_id is not null then
    perform 1 from public.organization_memberships m where m.organization_id=p_organization_id
      and m.user_id=p_manager_id and m.member_kind='team' and m.status='active' for share;
    if not found then raise exception 'Initial PM must be an active same-organization team member.' using errcode='42501'; end if;
  end if;
  payload := jsonb_build_object('name',trim(p_name),'description',trim(coalesce(p_description,'')),
    'engagement_type',p_engagement_type,'client_id',p_client_id,'brand_id',p_brand_id,
      'manager_id',p_manager_id,'start_date',p_start_date,'due_date',p_due_date,
    'scope',trim(coalesce(p_scope_statement,'')),'exclusions',trim(coalesce(p_exclusions,'')));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_organization_id::text || ':' || actor::text || ':' || p_request_id::text, 0));
  select * into receipt from private.n2_project_commands
    where organization_id=p_organization_id and actor_id=actor and request_id=p_request_id;
  if found then
    if receipt.command <> 'create_draft' or receipt.payload is distinct from payload then
      raise exception 'Request ID already used with different inputs.' using errcode='23505';
    end if;
    if auth.role()='anka_design_only' and not private.bound_marketing_manager(p_organization_id,receipt.project_id,actor) then
      raise insufficient_privilege;
    end if;
    return receipt.result || jsonb_build_object('replayed',true);
  end if;
  insert into public.projects(organization_id,client_id,name,description,engagement_type,status,
    owner_id,start_date,due_date,scope_statement,exclusions,portal_visible)
  values(p_organization_id,p_client_id,trim(p_name),trim(coalesce(p_description,'')),
    p_engagement_type,'planning',coalesce(p_manager_id,actor),p_start_date,p_due_date,
    trim(coalesce(p_scope_statement,'')),trim(coalesce(p_exclusions,'')),false)
  returning id into project_id;
  if p_engagement_type <> 'internal' then
    insert into public.engagements(organization_id,client_id,brand_id,project_id,legacy_project_id,
      name,engagement_type,objective,status,lead_owner_id,start_date,target_date,created_by)
    values(p_organization_id,agency_id,p_brand_id,project_id,project_id,
      trim(p_name),p_engagement_type,trim(coalesce(p_description,'')),'planning',
      coalesce(p_manager_id,actor),p_start_date,p_due_date,actor)
    returning id into engagement_id;
  end if;
  if p_manager_id is not null then
    insert into public.project_manager_bindings(organization_id,user_id,project_id,source,source_details)
    values(p_organization_id,p_manager_id,project_id,'explicit',
      jsonb_build_object('actor_id',actor,'request_id',p_request_id,'setup','n2_draft'))
    returning id into manager_binding_id;
  end if;
  result := jsonb_build_object('organization_id',p_organization_id,'project_id',project_id,
    'engagement_id',engagement_id,'manager_binding_id',manager_binding_id,
    'status','planning','request_id',p_request_id,'replayed',false);
  insert into private.n2_project_commands(organization_id,actor_id,request_id,command,payload,result,project_id)
    values(p_organization_id,actor,p_request_id,'create_draft',payload,result,project_id);
  return result;
end; $$;

create or replace function public.project_work_members(p_project uuid,p_email text default null,p_lanes text[] default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid; candidate uuid; department text; account_scope text; actor uuid:=auth.uid();
begin
 select organization_id into strict org from public.projects where id=p_project and archived_at is null;
 if private.team_manager_allowed(org,p_project,actor) is not true then raise insufficient_privilege; end if;
 if p_email is not null then
  if p_lanes is null or not (p_lanes <@ array['content','design','marketing']) or array_position(p_lanes,null) is not null then raise exception 'Choose valid project roles'; end if;
  select u.id,m.department_id,u.raw_app_meta_data->>'workspace_scope' into candidate,department,account_scope
   from auth.users u join public.organization_memberships m on m.user_id=u.id and m.organization_id=org
   where lower(u.email)=lower(trim(p_email)) and m.member_kind='team' and m.role='contributor' and m.status='active' for update of u,m;
  if candidate is null or candidate=actor or exists (
   select from private.active_team_managers g where g.user_id=candidate
  ) or (account_scope is not null and account_scope<>'design') or exists(
   select from public.organization_memberships m where m.user_id=candidate and m.status='active'
   and (m.organization_id<>org or m.role<>'contributor' or m.member_kind<>'team')) or exists(
   select from public.project_manager_bindings b where b.user_id=candidate and b.status='active') then
   raise exception 'Select an existing dedicated contributor in this organization.'; end if;
  if 'design'=any(p_lanes) and department is distinct from 'design' then raise exception 'Choose a contributor in the Design department for Design access.'; end if;
  if account_scope is null and cardinality(p_lanes)>0 and (auth.role()='anka_design_only' or private.n1c_require_scope(org,p_project,actor) not in ('system_owner','operations_admin')) then
    raise exception 'An organization administrator sets up the first restricted login.' using errcode='42501';end if;
  if cardinality(p_lanes)>0 then update auth.users set raw_app_meta_data=coalesce(raw_app_meta_data,'{}')||'{"workspace_scope":"design","project_team":true}'::jsonb where id=candidate;end if;
  delete from private.project_work_roles where project_id=p_project and user_id=candidate;
  insert into private.project_work_roles select distinct p_project,candidate,value from unnest(p_lanes) value where value in ('content','marketing');
  if 'design'=any(p_lanes) then insert into private.project_design_queue_members(project_id,user_id) values(p_project,candidate) on conflict do nothing;
  else delete from private.project_design_queue_members where project_id=p_project and user_id=candidate;end if;
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('email',x.email,'lanes',x.lanes) order by x.email) from
  (select u.email,array_agg(g.lane order by g.lane) lanes from (
   select user_id,lane from private.project_work_roles where project_id=p_project union all
   select user_id,'design' from private.project_design_queue_members where project_id=p_project) g
   join auth.users u on u.id=g.user_id group by u.id,u.email) x),'[]');
end;$$;

grant execute on function public.project_work_members(uuid,text,text[]) to anka_design_only;

create or replace function public.my_project_work_roles() returns table(project_id uuid,project_name text,lanes text[])
language sql stable security definer set search_path='' as $$
 select p.id,p.name::text,array_agg(distinct g.lane order by g.lane)
 from (select project_id,user_id,lane from private.project_work_roles union all
 select project_id,user_id,'design' from private.project_design_queue_members union all
 select b.project_id,b.user_id,lane from private.active_team_managers a
 join public.project_manager_bindings b using(organization_id,user_id)
 cross join unnest(array['content','marketing','manager']) lane
 where b.status='active' and b.user_id=auth.uid()) g
 join public.projects p on p.id=g.project_id and p.archived_at is null
 join public.organizations o on o.id=p.organization_id and o.status='active'
 join public.organization_memberships m on m.user_id=g.user_id and m.organization_id=p.organization_id
 and m.status='active' and m.member_kind='team' and m.role='contributor' and (g.lane<>'design' or m.department_id='design')
 join auth.users u on u.id=g.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
 where g.user_id=auth.uid() and auth.role()='anka_design_only' and auth.jwt()->>'client_id' is null group by p.id,p.name order by p.name,p.id
$$;

create function public.marketing_manager_projects(p_action text default 'list',p_request uuid default null,
 p_project uuid default null,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); org uuid; work_type text;
begin
 if actor is null or auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null then
  raise insufficient_privilege;
 end if;
 select g.organization_id into org from private.active_team_managers g where g.user_id=actor for share;
 if not found then raise insufficient_privilege;end if;
 if p_action='create' then
  work_type:=coalesce(p_input->>'type','internal');
  return public.create_draft_project(org,p_request,p_input->>'name',p_input->>'description',work_type,
   (p_input->>'client_id')::uuid,(p_input->>'brand_id')::uuid,actor,
   (p_input->>'start_date')::date,(p_input->>'due_date')::date,p_input->>'scope',p_input->>'exclusions');
 elsif p_action='activate' then
  if not private.bound_marketing_manager(org,p_project,actor) then raise insufficient_privilege;end if;
  -- N2's original project trigger applies only to authenticated sessions.
  -- Recheck client and brand ownership here before restricted activation.
  perform 1 from public.projects p where p.organization_id=org and p.id=p_project and p.archived_at is null
   and (p.engagement_type='internal' or exists(
    select from public.engagements e
    join public.agency_clients a on a.id=e.client_id and a.organization_id=e.organization_id
    join public.brands b on b.id=e.brand_id and b.client_id=a.id and b.organization_id=e.organization_id
    where e.project_id=p.id and e.organization_id=org and a.canonical_client_id=p.client_id
     and b.status='active' and e.status in ('planning','active') and e.status=p.status for share of e,a,b
   )) for update;
  if not found then raise exception 'Review the project client, brand and engagement before activation.';end if;
  return public.activate_draft_project(org,p_project,p_request);
 elsif p_action='list' then
  return jsonb_build_object('projects',coalesce((select jsonb_agg(jsonb_build_object(
   'id',p.id,'name',p.name,'status',p.status,'due_date',p.due_date) order by p.name,p.id)
   from public.projects p join public.project_manager_bindings b on b.project_id=p.id and b.organization_id=p.organization_id
   where p.organization_id=org and p.archived_at is null and b.user_id=actor and b.status='active'),'[]'::jsonb),
   'clients',coalesce((select jsonb_agg(jsonb_build_object('id',a.canonical_client_id,'name',a.name,
    'brands',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name)
     from public.brands b where b.organization_id=org and b.client_id=a.id and b.status='active'),'[]'::jsonb)) order by a.name)
     from public.agency_clients a where a.organization_id=org and a.canonical_client_id is not null),'[]'::jsonb));
 end if;
 raise exception 'Unknown project action.';
end;$$;
revoke all on function public.marketing_manager_projects(text,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketing_manager_projects(text,uuid,uuid,jsonb) to anka_design_only;

-- Each operation independently validates the user and project. Do not expose
-- the generic project, messaging, approval, storage or delivery endpoints.
create or replace function public.hybrid_oauth_api_guard() returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.role()='anka_design_only' then
    if auth.jwt()->>'client_id' is not null or
       coalesce(current_setting('request.path',true),'') not in ('/rpc/my_project_design_queues','/rpc/design_card_workspace','/rpc/my_project_work_roles','/rpc/project_role_work',
        '/rpc/marketing_manager_projects','/rpc/project_work_members','/rpc/my_team_queue','/rpc/set_team_work_plan',
        '/rpc/team_work_collaboration','/rpc/team_work_unread','/rpc/team_marketing_delivery') then
      raise insufficient_privilege;
    end if;
  elsif auth.uid() is not null and exists(
    select 1 from auth.users u where u.id=auth.uid() and u.raw_app_meta_data->>'workspace_scope'='design'
  ) then
    raise exception 'Refresh your design workspace session' using errcode='42501';
  elsif auth.jwt()->>'client_id' is not null or auth.role()='hybrid_mcp' then
    if auth.role()<>'hybrid_mcp' or coalesce(current_setting('request.path',true),'') not in
      ('/rpc/hybrid_mcp_context','/rpc/save_hybrid_work_draft','/rpc/hybrid_wordpress_draft_scope') then
      raise insufficient_privilege;
    end if;
  end if;
end;
$$;
notify pgrst,'reload schema';
