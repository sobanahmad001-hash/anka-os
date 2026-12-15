set local lock_timeout='5s';

-- Sphere Onboarding
-- Sphere onboarding uses the existing restricted RPC and canonical client/project commands.
-- No grants, manager bindings, projects, accounts, or publication permissions are seeded.
create table private.sphere_setup_progress (
  organization_id uuid not null references public.organizations(id),
  actor_id uuid not null references auth.users(id),
  revision bigint not null check(revision>0), draft jsonb not null,
  saved_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,actor_id),
  check(jsonb_typeof(draft)='object' and octet_length(draft::text)<=131072)
);
create table private.sphere_client_receipts (
  organization_id uuid not null references public.organizations(id),
  actor_id uuid not null references auth.users(id),
  request_id uuid not null, action text not null check(action in ('create_client','add_brand')),
  input_hash bytea not null, result jsonb not null, created_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,actor_id,request_id)
);
alter table private.sphere_setup_progress enable row level security;
alter table private.sphere_client_receipts enable row level security;
revoke all on private.sphere_setup_progress,private.sphere_client_receipts from public,anon,authenticated,anka_design_only,service_role;

-- Guard the authoritative row, including writes from old forms and command wrappers.
-- Only newly inserted projects and activation transitions in the Sphere tenant are affected.
-- Project edits, archival and other tenants keep their existing authorization.
create function private.sphere_guard_project_setup() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if tg_op='UPDATE' and (new.status is distinct from 'active' or old.status='active') then return new; end if;
  if not exists(select from public.organizations o where o.id=new.organization_id and o.slug='anka-sphere') then
    return new;
  end if;
  if actor is null or auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null then
    raise exception 'Project setup requires a dedicated Marketing Manager account.' using errcode='42501';
  end if;
  perform 1 from private.active_team_managers g where g.organization_id=new.organization_id and g.user_id=actor for share;
  if not found then raise insufficient_privilege; end if;
  if tg_op='INSERT' then
    if new.status is distinct from 'planning' or new.owner_id is distinct from actor then
      raise exception 'Start a planning draft in the manager workspace.' using errcode='42501'; end if;
  else
    if old.status is distinct from 'planning' or old.archived_at is not null or new.archived_at is not null
      or not private.bound_marketing_manager(new.organization_id,new.id,actor)
      or not exists(select from private.n2_project_commands c where c.organization_id=new.organization_id
        and c.project_id=new.id and c.actor_id=actor and c.command='activate' and c.transaction_id=txid_current())
      then raise exception 'Only the assigned manager can activate a planning draft.' using errcode='42501'; end if;
  end if;
  if new.engagement_type='internal' and new.client_id is not null then
    raise exception 'Internal work cannot have a client.' using errcode='22023'; end if;
  return new;
end;$$;
revoke all on function private.sphere_guard_project_setup() from public,anon,authenticated,anka_design_only,service_role;
create trigger sphere_manager_setup before insert or update of status on public.projects
for each row execute function private.sphere_guard_project_setup();

create function private.sphere_domain(value text) returns text
language sql immutable strict set search_path='' as $$
  select nullif(rtrim(regexp_replace(regexp_replace(lower(trim(value)),
    '^(https?://)?(www[.])?', ''), '([/?#].*|:[0-9]+)$', ''),'.'),'')
$$;
revoke all on function private.sphere_domain(text) from public,anon,authenticated,anka_design_only,service_role;

-- Keep email, domain, CRM and invitation details off the manager directory.
-- The manager grant already authorizes the organization's client and brand names.
create function private.sphere_client_directory(p_org uuid,p_query jsonb default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  with candidates as (
    select c.id,a.id as agency_id,a.name,
      array_remove(array[
        case when nullif(btrim(p_query->>'name'),'') is not null and (
          strpos(lower(a.name),lower(btrim(p_query->>'name')))>0 or
          strpos(lower(c.name),lower(btrim(p_query->>'name')))>0 or
          strpos(lower(a.legal_name),lower(btrim(p_query->>'name')))>0) then 'name' end,
        case when nullif(btrim(p_query->>'email'),'') is not null and
          lower(btrim(p_query->>'email')) in (lower(btrim(a.primary_email)),lower(btrim(c.email))) then 'email' end,
        case when private.sphere_domain(p_query->>'domain')=private.sphere_domain(a.website_url)
          or b.by_domain then 'domain' end,
        case when b.by_name then 'brand' end
      ],null) as reasons,coalesce(b.brands,'[]'::jsonb) as brands
    from public.agency_clients a join public.clients c on c.organization_id=a.organization_id and c.id=a.canonical_client_id
    left join lateral (
      select jsonb_agg(jsonb_build_object('id',br.id,'name',br.name) order by br.name,br.id) as brands,
        bool_or(private.sphere_domain(p_query->>'domain')=private.sphere_domain(br.website_url)) as by_domain,
        bool_or(strpos(lower(br.name),lower(nullif(btrim(p_query->>'brand_name'),'')))>0) as by_name
      from public.brands br where br.organization_id=p_org and br.client_id=a.id and br.status='active'
    ) b on true
    where a.organization_id=p_org and a.status in ('active','prospect') and c.status in ('active','lead')
  )
  select coalesce(jsonb_agg(to_jsonb(d) order by d.name,d.id),'[]'::jsonb) from candidates d
  where p_query is null or cardinality(d.reasons)>0
$$;
revoke all on function private.sphere_client_directory(uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;

-- Called only after the grant and membership checks in marketing_manager_projects.
create function private.sphere_onboard_client(p_org uuid,p_action text,p_request uuid,p_input jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  actor uuid:=auth.uid(); receipt private.sphere_client_receipts;
  label text:=btrim(p_input->>'name'); brand_label text:=btrim(p_input->>'brand_name');
  email text:=lower(nullif(btrim(p_input->>'email'),''));
  domain text:=private.sphere_domain(p_input->>'domain'); canonical uuid; agency uuid; brand uuid;
  input_hash bytea:=sha256(convert_to(p_input::text,'UTF8')); result jsonb; matches jsonb; reused boolean:=false;
begin
  if p_request is null or coalesce(length(label),0) not between 1 and 200 or octet_length(p_input::text)>4096 then
    raise exception 'Use a stable request ID and a name of up to 200 characters.' using errcode='22023'; end if;
  -- Serialize duplicate checks and inserts across managers within one organization.
  perform pg_advisory_xact_lock(hashtextextended('sphere-client:'||p_org::text,0));
  select * into receipt from private.sphere_client_receipts r
    where r.organization_id=p_org and r.actor_id=actor and r.request_id=p_request;
  if found then
    if receipt.action<>p_action or receipt.input_hash is distinct from input_hash then
      raise exception 'This request ID was already used with different client details.' using errcode='23505'; end if;
    return receipt.result||jsonb_build_object('replayed',true);
  end if;
  if p_action='create_client' then
    if coalesce(length(brand_label),0) not between 1 and 200 or length(email)>254
      or email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
      or (nullif(btrim(p_input->>'domain'),'') is not null and
        (domain is null or length(domain)>253 or domain !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z][a-z0-9-]{1,62}$')) then
      raise exception 'Check the brand name, email and website domain.' using errcode='22023'; end if;
    matches:=private.sphere_client_directory(p_org,p_input);
    if exists(select from jsonb_array_elements(matches) m cross join lateral jsonb_array_elements(m->'brands') b
        where lower(btrim(m->>'name'))=lower(label) and lower(btrim(b->>'name'))=lower(brand_label)) then
      raise exception 'This client and brand already match. Choose the existing client and brand.' using errcode='23505';
    end if;
    if matches<>'[]'::jsonb and p_input->'confirm_distinct' is distinct from 'true'::jsonb then
      raise exception 'Review possible matches and choose an existing client or confirm a distinct client.' using errcode='23505'; end if;
    result:=public.create_commercial_client(p_org,label,brand_label,'',email,'https://'||domain);
    canonical:=(result#>>'{canonical_client,id}')::uuid;
    agency:=(result#>>'{client,id}')::uuid;
    brand:=(result#>>'{brand,id}')::uuid;
  elsif p_action='add_brand' then
    canonical:=(p_input->>'client_id')::uuid;
    select a.id into agency from public.agency_clients a join public.clients c on c.id=a.canonical_client_id and c.organization_id=a.organization_id
      where a.organization_id=p_org and c.id=canonical and a.status in ('active','prospect') and c.status in ('active','lead') for update of a;
    if not found then raise insufficient_privilege; end if;
    select b.id into brand from public.brands b where b.organization_id=p_org and b.client_id=agency
      and lower(btrim(b.name))=lower(label) order by (b.status='active') desc,b.id limit 1 for share;
    if found then
      reused:=true;
      if not exists(select from public.brands b where b.id=brand and b.status='active') then
        raise exception 'An inactive brand already uses this name. Ask an administrator to review.' using errcode='23505'; end if;
    else
      insert into public.brands(organization_id,client_id,name,status,is_default,created_by)
        values(p_org,agency,label,'active',false,actor) returning id into brand;
    end if;
  else raise invalid_parameter_value;
  end if;
  if not exists(select from public.agency_clients a join public.brands b on b.organization_id=a.organization_id and b.client_id=a.id
      where a.organization_id=p_org and a.canonical_client_id=canonical and a.id=agency and b.id=brand and b.status='active')
    then raise exception 'Client or brand link failed validation.'; end if;
  result:=jsonb_build_object('client_id',canonical,'agency_id',agency,'brand_id',brand,
    'reused',reused,'request_id',p_request,'replayed',false);
  insert into private.sphere_client_receipts(organization_id,actor_id,request_id,action,input_hash,result)
    values(p_org,actor,p_request,p_action,input_hash,result);
  return result;
end;$$;
revoke all on function private.sphere_onboard_client(uuid,text,uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;

create or replace function public.marketing_manager_projects(p_action text default 'list',p_request uuid default null,
 p_project uuid default null,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); org uuid; work_type text; progress private.sphere_setup_progress;
  projects jsonb; staff jsonb; missing integer; draft jsonb; base_revision bigint;
begin
  if actor is null or auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null then
    raise insufficient_privilege;
  end if;
  select g.organization_id into org from private.active_team_managers g where g.user_id=actor for share;
  if not found then raise insufficient_privilege;end if;
  if jsonb_typeof(p_input) is distinct from 'object' then raise invalid_parameter_value;end if;

  if p_action='create' then
    work_type:=coalesce(p_input->>'type','internal');
    if work_type<>'internal' then
      perform 1 from public.clients c join public.agency_clients a on a.organization_id=c.organization_id and a.canonical_client_id=c.id
        join public.brands b on b.organization_id=c.organization_id and b.client_id=a.id
        where c.id=(p_input->>'client_id')::uuid and c.organization_id=org and b.id=(p_input->>'brand_id')::uuid
          and c.status in ('active','lead') and a.status in ('active','prospect') and b.status='active'
        for share of c,a,b;
      if not found then raise insufficient_privilege; end if;
    end if;
    return public.create_draft_project(org,p_request,p_input->>'name',p_input->>'description',work_type,
      (p_input->>'client_id')::uuid,(p_input->>'brand_id')::uuid,actor,
      (p_input->>'start_date')::date,(p_input->>'due_date')::date,p_input->>'scope',p_input->>'exclusions');
  elsif p_action='activate' then
    if not private.bound_marketing_manager(org,p_project,actor) then raise insufficient_privilege;end if;
    perform 1 from public.projects p where p.organization_id=org and p.id=p_project and p.archived_at is null
      and ((p.engagement_type='internal' and p.client_id is null and not exists(
        select from public.engagements e where e.project_id=p.id and e.organization_id=org))
        or (p.engagement_type<>'internal' and exists(
          select from public.engagements e
          join public.agency_clients a on a.id=e.client_id and a.organization_id=e.organization_id
          join public.clients c on c.id=a.canonical_client_id and c.organization_id=a.organization_id
          join public.brands b on b.id=e.brand_id and b.client_id=a.id and b.organization_id=e.organization_id
          where e.project_id=p.id and e.organization_id=org and c.id=p.client_id
            and a.status in ('active','prospect') and c.status in ('active','lead') and b.status='active'
            and e.status in ('planning','active') and e.status=p.status for share of e,a,b,c
        ))) for update;
    if not found then raise exception 'Review the project client, brand and engagement before activation.'; end if;
    return public.activate_draft_project(org,p_project,p_request);
  elsif p_action='search_clients' then
    if octet_length(p_input::text)>4096 then raise invalid_parameter_value; end if;
    return jsonb_build_object('matches',private.sphere_client_directory(org,p_input));
  elsif p_action in ('create_client','add_brand') then
    return private.sphere_onboard_client(org,p_action,p_request,p_input);
  elsif p_action='save_setup' then
    draft:=p_input->'draft'; base_revision:=(p_input->>'revision')::bigint;
    if jsonb_typeof(draft) is distinct from 'object' or octet_length(draft::text)>131072
      or base_revision is null or base_revision<0 then
      raise exception 'Choose a setup revision and a draft of at most 128 KiB.' using errcode='22023'; end if;
    if draft->>'projectId' is not null and not private.bound_marketing_manager(org,(draft->>'projectId')::uuid,actor)
      then raise insufficient_privilege; end if;
    perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',org,actor),7001));
    select * into progress from private.sphere_setup_progress s where s.organization_id=org and s.actor_id=actor for update;
    if progress.draft is not distinct from draft then
      return jsonb_build_object('draft',draft,'revision',progress.revision);
    end if;
    if base_revision<>coalesce(progress.revision,0) then
      raise exception 'Setup changed in another session. Reopen the latest setup before saving.' using errcode='40001';end if;
    insert into private.sphere_setup_progress(organization_id,actor_id,revision,draft) values(org,actor,base_revision+1,draft)
      on conflict(organization_id,actor_id) do update set revision=excluded.revision,draft=excluded.draft,saved_at=clock_timestamp();
    return jsonb_build_object('draft',draft,'revision',base_revision+1);
  elsif p_action='list' then
    select * into progress from private.sphere_setup_progress s where s.organization_id=org and s.actor_id=actor;
    -- A stored setup can contain work titles or staff details. A revoked binding hides
    -- the draft, while retaining the revision so a new setup can safely supersede it.
    if progress.draft->>'projectId' is not null and not private.bound_marketing_manager(org,(progress.draft->>'projectId')::uuid,actor)
      then progress.draft:='{}'::jsonb; end if;
    -- Match project_work_members eligibility. Never convert an account while reading readiness.
    with eligible as (
      select u.id,u.email,coalesce(nullif(f.full_name,''),u.email) as name,
        coalesce(m.department_id='design',false) as design,
        u.raw_app_meta_data->>'workspace_scope' as scope
      from public.organization_memberships m join auth.users u on u.id=m.user_id
      left join public.profiles f on f.id=u.id
      where m.organization_id=org and m.member_kind='team' and m.status='active' and m.role='contributor'
        and u.id<>actor and nullif(u.email,'') is not null
        and not exists(select from private.active_team_managers g where g.user_id=u.id)
        and not exists(select from public.project_manager_bindings b where b.user_id=u.id and b.status='active')
        and not exists(select from public.organization_memberships x where x.user_id=u.id and x.status='active'
          and (x.organization_id<>org or x.role<>'contributor' or x.member_kind<>'team'))
    )
    select coalesce(jsonb_agg(to_jsonb(e)-'scope' order by e.name,e.id) filter(where e.scope='design'),'[]'::jsonb),
      count(*) filter(where e.scope is null) into staff,missing from eligible e;
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',p.id,'name',p.name,'status',p.status,'due_date',p.due_date,'start_date',p.start_date,
      'type',p.engagement_type,'client_id',p.client_id,'engagement_id',e.id,'brand_id',e.brand_id,
      'manager_bound',true,'writers',roles.writers,'marketers',roles.marketers,'designers',roles.designers
    ) order by p.name,p.id),'[]'::jsonb) into projects
    from public.projects p join public.project_manager_bindings b on b.project_id=p.id and b.organization_id=p.organization_id
    left join lateral (
      select link.id,link.brand_id from public.engagements link where link.organization_id=org and link.project_id=p.id
        and link.status in ('planning','active') order by (link.status=p.status) desc,link.id limit 1
    ) e on true
    left join lateral (
      select count(*) filter(where g.lane='content') as writers,count(*) filter(where g.lane='marketing') as marketers,
        count(*) filter(where g.lane='design' and (member->>'design')::boolean) as designers
      from (select user_id,lane from private.project_work_roles where project_id=p.id
        union all select user_id,'design' from private.project_design_queue_members where project_id=p.id) g
      join jsonb_array_elements(staff) member on member->>'id'=g.user_id::text
    ) roles on true
    where p.organization_id=org and p.archived_at is null and b.user_id=actor and b.status='active';
    return jsonb_build_object('projects',projects,'clients',private.sphere_client_directory(org),
      'readiness',jsonb_build_object('account',true,'grant',true,'bound_projects',jsonb_array_length(projects),
        'eligible_staff',staff,'needs_admin',missing),
      'setup',jsonb_build_object('revision',coalesce(progress.revision,0),'draft',coalesce(progress.draft,'{}'::jsonb)));
  end if;
  raise exception 'Unknown project action.';
end;$$;
revoke all on function public.marketing_manager_projects(text,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketing_manager_projects(text,uuid,uuid,jsonb) to anka_design_only;
notify pgrst,'reload schema';

-- Sphere Planning
-- Manager planning is a single atomic operation. Keep the chosen service scope,
-- page inventory, task ownership and review records in their canonical stores.



create table private.sphere_plan_receipts (
 request_id uuid primary key, project_id uuid not null references public.projects(id) on delete cascade,
 actor uuid not null references auth.users(id), input jsonb not null, result jsonb not null,
 period_start date, period_end date, created_at timestamptz not null default clock_timestamp(),
 unique(project_id,request_id), unique(project_id,period_start)
);
create table private.sphere_plan_items (
 project_id uuid not null, source_kind text not null, source_id uuid not null,
 item_type text not null check(item_type in ('page','activity','task')),
 request_id uuid not null, position integer not null, service_scope_id uuid not null,
 brief text not null, needs_design boolean not null, review_owner uuid not null references auth.users(id),
 channel text, depends_kind text, depends_id uuid,
 primary key(project_id,source_kind,source_id),
 unique(project_id,request_id,position),
 foreign key(project_id,request_id) references private.sphere_plan_receipts(project_id,request_id) on delete cascade,
 foreign key(project_id,depends_kind,depends_id) references private.sphere_plan_items(project_id,source_kind,source_id)
);
alter table private.sphere_plan_receipts enable row level security;
alter table private.sphere_plan_items enable row level security;
revoke all on private.sphere_plan_receipts,private.sphere_plan_items from public,anon,authenticated,anka_design_only,service_role;

-- Resolve planned dependencies by original source, including page-to-task links.
-- Verification is supplied by the execution migration. Never infer completion
-- from copy approval, scheduling or an unconfirmed delivery.
create function private.sphere_dependency_blocked(p_project uuid,p_kind text,p_source uuid)
returns boolean language plpgsql stable set search_path='' as $$
declare requirement private.sphere_plan_items;
begin
 select * into requirement from private.sphere_plan_items i
 where i.project_id=p_project and i.source_kind=p_kind and i.source_id=p_source;
 if requirement.depends_id is null then return false; end if;
 return private.sphere_execution_verified(p_project,requirement.depends_kind,requirement.depends_id) is not true;
end;$$;
revoke all on function private.sphere_dependency_blocked(uuid,text,uuid) from public,anon,authenticated,anka_design_only,service_role;

-- Marketing mappings still own engagement activities. Internal calendar items
-- have a real project task but no client or engagement. Generic tasks never
-- acquire an activity mapping or inherit channel delivery rights.
create or replace function private.project_work_sources(p_org uuid,p_project uuid,p_content boolean,p_marketing boolean)
returns table(kind text,id uuid,label text) language plpgsql stable security definer set search_path='' as $$
begin
 if p_content then
  return query select 'guideline_general'::text,p_project,'General brand guidelines'::text;
  return query select 'page'::text,(r->>'id')::uuid,coalesce(nullif(r->>'title',''),r->>'path') from private.website_inventory_rows(p_org,p_project) r;
 end if;
 if p_content or p_marketing then
  return query select d.record_kind,d.record_id,coalesce(t.title,w.title)::text from private.marketing_activity_details d
  left join public.tasks t on d.record_kind='project_task' and t.id=d.record_id and t.project_id=p_project and t.department_id='marketing' and t.archived_at is null
  left join public.work_items w on d.record_kind='engagement_work_item' and w.id=d.record_id and w.project_id=p_project and w.department_id='marketing' and w.deleted_at is null
  where d.organization_id=p_org and d.project_id=p_project and coalesce(t.id,w.id) is not null;
  return query select i.source_kind,i.source_id,t.title::text
    from private.sphere_plan_items i join public.tasks t on t.id=i.source_id and t.project_id=i.project_id
    where i.project_id=p_project and i.source_kind='project_task' and t.organization_id=p_org and t.archived_at is null
     and ((i.item_type='activity' and t.department_id='marketing') or (i.item_type='task' and t.department_id='content' and p_content))
     and not exists(select from private.marketing_activity_details d where d.organization_id=p_org and d.project_id=p_project
       and d.record_kind=i.source_kind and d.record_id=i.source_id);
 end if;
end;$$;

create function private.sphere_sync_assignment() returns trigger language plpgsql set search_path='' as $$
begin
 if new.source_kind='project_task' and new.assignee is distinct from old.assignee
    and exists(select from private.sphere_plan_items i where i.project_id=new.project_id
      and i.source_kind=new.source_kind and i.source_id=new.source_id) then
   update public.tasks t set assigned_to=new.assignee where t.project_id=new.project_id and t.id=new.source_id
    and t.archived_at is null and t.assigned_to is not distinct from old.assignee;
   if not found then raise exception 'Task assignment changed. Reconcile the task owner before reassigning.' using errcode='40001'; end if;
 end if;
 return new;
end;$$;
revoke all on function private.sphere_sync_assignment() from public,anon,authenticated,anka_design_only,service_role;
create trigger sphere_sync_assignment after update of assignee on private.team_work_plan
 for each row execute function private.sphere_sync_assignment();

create function private.sphere_services(p_org uuid)
returns table(code text,label text,service_id uuid,item_type text) language sql stable set search_path='' as $$
 select v.code,v.label,c.id,v.item_type from (values
  ('website','Website','setup_development_website_page_build','page'),
  ('organic','Organic marketing','setup_marketing_social_calendar','activity'),
  ('creative','Creative','setup_design_campaign_creative_direction','task'),
  ('custom','Custom work','setup_content_content_editing','task')
 ) as v(code,label,slug,item_type)
 left join public.service_catalog c on c.organization_id=p_org and c.slug=v.slug and c.is_active
$$;
revoke all on function private.sphere_services(uuid) from public,anon,authenticated,anka_design_only,service_role;

create function public.sphere_plan(p_project uuid,p_action text,p_input jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); org uuid; project public.projects; previous private.sphere_plan_receipts;
 receipt_result jsonb; first_day date; last_day date; item jsonb; result jsonb:='[]'; scope_map jsonb:='{}'; activation jsonb;
 svc record; scope_id uuid; scope_status text; command jsonb; engagement uuid;
 pos integer:=0; dependency integer; dep jsonb; source uuid; kind text; typ text; title text;
 owner_id uuid; review_id uuid; due date; event_day date; priority text; slug text; channel text; brief text;
begin
 if auth.role() is distinct from 'anka_design_only' or actor is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 select m.organization_id into org from private.active_team_managers m
 join public.project_manager_bindings b on b.organization_id=m.organization_id and b.user_id=m.user_id
 where m.user_id=actor and b.project_id=p_project and b.status='active' for share;
 if not found then raise insufficient_privilege; end if;
 select * into project from public.projects p where p.id=p_project and p.organization_id=org and p.archived_at is null;
 if not found then raise insufficient_privilege; end if;
 if p_action='list' then
   return jsonb_build_object('type',project.engagement_type,'status',project.status,
    'writers',coalesce((select jsonb_agg(to_jsonb(w) order by w.name,w.id) from private.team_copy_owners(org,p_project) w),'[]'),
    'reviewers',coalesce((select jsonb_agg(jsonb_build_object('id',b.user_id,'name',coalesce(nullif(f.full_name,''),u.email)))
      from public.project_manager_bindings b join private.active_team_managers m using(organization_id,user_id)
      join auth.users u on u.id=b.user_id left join public.profiles f on f.id=b.user_id
      where b.organization_id=org and b.project_id=p_project and b.status='active'),'[]'),
    'services',(select jsonb_agg(jsonb_build_object('id',s.code,'name',s.label,'scope_name',c.name,'available',
     s.service_id is not null and (sc.id is null or sc.status='active'),'status',sc.status,'scope_id',sc.id) order by s.code)
     from private.sphere_services(org) s left join public.service_catalog c on c.id=s.service_id left join public.project_service_scopes sc on sc.project_id=p_project
      and sc.organization_id=org and sc.service_id=s.service_id),
    'pages',coalesce((select jsonb_agg(jsonb_build_object('id',r->'id','title',coalesce(nullif(r->>'title',''),r->>'path'),
      'slug',r->>'path','planned',exists(select from private.team_work_plan a where a.project_id=p_project and a.source_kind='page'
       and a.source_id=(r->>'id')::uuid)) order by r->>'path') from private.website_inventory_rows(org,p_project) r),'[]'),
    'periods',coalesce((select jsonb_agg(jsonb_build_object('start',a.period_start,'end',a.period_end,
      'renewal',a.input->>'renewal','request_id',a.request_id) order by a.period_start desc)
       from private.sphere_plan_receipts a where a.project_id=p_project and a.period_start is not null),'[]'),
    'plans',coalesce((select jsonb_agg(a.result||jsonb_build_object('input',a.input) order by a.created_at desc)
      from private.sphere_plan_receipts a where a.project_id=p_project),'[]'));
 end if;
 if p_action is distinct from 'apply' or p_request is null or jsonb_typeof(p_input) is distinct from 'object'
    or octet_length(p_input::text)>262144 then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,3192));
 select * into project from public.projects p where p.id=p_project and p.organization_id=org and p.archived_at is null for update;
 if not found or not private.bound_marketing_manager(org,p_project,actor) then raise insufficient_privilege; end if;
 select * into previous from private.sphere_plan_receipts where request_id=p_request;
 if found then
   if (previous.actor,previous.project_id,previous.input) is distinct from (actor,p_project,p_input)
     then raise exception 'Plan request already used. Reopen the original plan.' using errcode='23505'; end if;
   return previous.result;
 end if;

 if jsonb_typeof(p_input->'items') is distinct from 'array' or jsonb_array_length(p_input->'items') not between 1 and 50
    or jsonb_typeof(p_input->'services') is distinct from 'array' or jsonb_array_length(p_input->'services') not between 1 and 4
    or length(trim(coalesce(p_input->>'objectives',''))) not between 1 and 4000
    or length(coalesce(p_input->>'exclusions',''))>4000
    or not exists(select from pg_timezone_names z where z.name=p_input->>'timezone') then
   raise exception 'Check the objective, services, timezone and assignments (1 to 50 per plan).' using errcode='22023';
 end if;
 if project.engagement_type='retainer' then
   first_day:=(p_input->>'period_start')::date; last_day:=(p_input->>'period_end')::date;
   if first_day is null or last_day is null or not isfinite(first_day) or not isfinite(last_day) or last_day<first_day
    or coalesce(p_input->>'renewal','') not in ('manual','pause') then raise exception 'Set retainer dates and renewal choice.';end if;
   select * into previous from private.sphere_plan_receipts r where r.project_id=p_project
    and r.period_start<=last_day and r.period_end>=first_day;
   if found then
     if previous.input-'activate'=p_input-'activate' then return previous.result; end if;
     raise exception 'Overlapping retainer period. Reopen the saved work.' using errcode='23505';
   end if;
 elsif p_input ?| array['period_start','period_end','renewal'] then raise exception 'Only retainers have periods.'; end if;

 if project.status='planning' and p_input->'activate'='true'::jsonb then
   activation:=public.marketing_manager_projects('activate',p_request,p_project);
 end if;
 if not exists(select from public.projects p where p.id=p_project and p.organization_id=org and p.status='active') then
   raise exception 'Confirm activation before applying this plan.';
 end if;
 if project.engagement_type='internal' then
   if project.client_id is not null or exists(select from public.engagements e where e.project_id=p_project) then
     raise exception 'Internal projects cannot have client bindings.'; end if;
 else
   select e.id into strict engagement from public.engagements e
    join public.agency_clients a on a.id=e.client_id and a.organization_id=e.organization_id
    join public.clients c on c.id=a.canonical_client_id and c.organization_id=a.organization_id
    join public.brands b on b.id=e.brand_id and b.client_id=a.id and b.organization_id=e.organization_id
    where e.project_id=p_project and e.organization_id=org and e.status='active'
      and a.canonical_client_id=project.client_id and b.status='active' and a.status in ('active','prospect')
      and c.status in ('active','lead') for share of e,a,b,c;
 end if;
 -- Call the existing N2 commands under the verified manager identity. Never
 -- silently resume paused scopes or select unapproved proposed services.
 for svc in select s.*,q.quantity,q.last_due from private.sphere_services(org) s
   join (select x->>'service' code,count(*)::integer quantity,max((x->>'due')::date) last_due
     from jsonb_array_elements(p_input->'items') x group by 1) q using(code) order by s.code
 loop
   if svc.service_id is null or not ((p_input->'services') ? svc.code) then raise exception 'Service setup is missing for %.',svc.label; end if;
   select sc.id,sc.status into scope_id,scope_status from public.project_service_scopes sc
     where sc.organization_id=org and sc.project_id=p_project and sc.service_id=svc.service_id for update;
   if not found then
     command:=public.change_project_service_scope(org,p_project,gen_random_uuid(),'add',null,svc.service_id,
       trim(p_input->>'objectives'),coalesce(p_input->>'exclusions',''),svc.quantity,actor,first_day,svc.last_due);
     scope_id:=(command->>'scope_id')::uuid;
     perform public.change_project_service_scope(org,p_project,gen_random_uuid(),'activate',scope_id,
       p_expected_revision=>(command->>'revision')::bigint);
   elsif scope_status<>'active' then raise exception 'Resolve the existing % service status before adding work.',svc.label;
   end if;
   scope_map:=scope_map||jsonb_build_object(svc.code,scope_id);
 end loop;
 if exists(select from jsonb_array_elements_text(p_input->'services') code where (scope_map ? code) is not true) then
   raise exception 'Every selected service needs a matching assignment.'; end if;

 insert into private.sphere_plan_receipts(project_id,actor,request_id,input,result,period_start,period_end)
 values(p_project,actor,p_request,p_input,'{}',first_day,last_day);
 for item in select value from jsonb_array_elements(p_input->'items') loop
   typ:=item->>'type'; title:=trim(item->>'title'); brief:=coalesce(item->>'brief','');
   owner_id:=nullif(item->>'assignee','')::uuid;
   review_id:=coalesce(nullif(item->>'review_owner','')::uuid,actor);
   priority:=coalesce(item->>'priority','normal'); due:=(item->>'due')::date;
   channel:=case when typ='activity' then coalesce(item->>'channel','social') end;
   event_day:=case when typ='activity' then coalesce((item->>'event_date')::date,due) else due end;
   if not exists(select from private.sphere_services(org) s where s.code=item->>'service' and s.item_type=typ)
     or coalesce(length(title),0) not between 1 and 160 or length(brief)>4000 or due is null
     or not isfinite(due) or not isfinite(event_day) or event_day<due or due<first_day or event_day>last_day
     or priority not in ('normal','high','urgent') or channel not in ('social','content')
     or (item?'needs_design' and jsonb_typeof(item->'needs_design') is distinct from 'boolean') then
     raise exception 'Check type, title, deadline, period and channel for assignment %.',pos+1 using errcode='22023';
   end if;
   if (owner_id is not null and not exists(select from private.team_copy_owners(org,p_project) w where w.id=owner_id))
     or not private.bound_marketing_manager(org,p_project,review_id) then raise insufficient_privilege; end if;
   dependency:=(item->>'depends_on')::integer;
   if dependency<0 or dependency>=pos then raise exception 'Choose an earlier assignment as the prerequisite.' using errcode='22023'; end if;
   dep:=result->dependency;
   source:=gen_random_uuid();
   if typ='page' then
     kind:='page';
     if nullif(item->>'page_id','') is not null then
       source:=(item->>'page_id')::uuid;
       select coalesce(nullif(r->>'title',''),r->>'path') into title from private.website_inventory_rows(org,p_project) r
         where r->>'id'=source::text;
       if not found then raise exception 'Choose a page from this project.' using errcode='42501'; end if;
       if exists(select from private.team_work_plan a where a.project_id=p_project and a.source_kind='page' and a.source_id=source)
         or exists(select from private.project_work_briefs b where b.project_id=p_project and b.source_kind='page' and b.source_id=source)
         then raise exception 'Page already has work. Open the existing assignment.' using errcode='23505';end if;
     else
       slug:=trim(item->>'slug');
       if coalesce(length(slug),0) not between 1 and 120 or slug!~'^[A-Za-z0-9_./-]+$' or slug like '%//%' or slug~'(^|/)[.]{1,2}(/|$)'
          then raise exception 'Use a relative page path without query, fragment or traversal.' using errcode='22023'; end if;
       slug:='/'||lower(trim(both '/' from slug));
       if exists(select from private.website_inventory_rows(org,p_project) r where lower(trim(both '/' from r->>'path'))=trim(both '/' from slug))
         then raise exception 'Page path is already registered. Select the existing page.' using errcode='23505';end if;
       insert into private.website_manual_pages(id,project_id,organization_id,page_path,title,intended_url,page_state,brief,organic_mode,targets,revision,updated_by)
         values(source,p_project,org,slug,title,'','new',brief,'undecided','[]',1,actor);
     end if;
   else
     kind:='project_task';
     insert into public.tasks(id,organization_id,project_id,user_id,created_by,department_id,assigned_to,title,status,due_date,description,priority)
       values(source,org,p_project,actor,actor,case when typ='activity' then 'marketing' else 'content' end,owner_id,title,
        'ready',event_day,brief,case when priority='normal' then 'medium' else priority end);
     if typ='activity' and engagement is not null then
       insert into private.marketing_activity_details(organization_id,project_id,engagement_id,record_kind,record_id,activity_key,channel,draft_deadline)
         values(org,p_project,engagement,kind,source,'team:'||source,channel,due);
     end if;
     if dep->>'kind'='project_task' then
       insert into public.task_dependencies(organization_id,project_id,task_id,depends_on_task_id,created_by)
        values(org,p_project,source,(dep->>'id')::uuid,actor);
     end if;
   end if;
   insert into private.sphere_plan_items(project_id,source_kind,source_id,item_type,request_id,position,service_scope_id,
     brief,needs_design,review_owner,channel,depends_kind,depends_id)
    values(p_project,kind,source,typ,p_request,pos,(scope_map->>(item->>'service'))::uuid,brief,
     coalesce((item->>'needs_design')::boolean,typ<>'task'),review_id,channel,dep->>'kind',(dep->>'id')::uuid);
   perform public.set_team_work_plan(p_project,kind,source,owner_id,due,priority,0);
   result:=result||jsonb_build_array(jsonb_build_object('kind',kind,'id',source,'title',title,'type',typ));
   pos:=pos+1;
 end loop;
 receipt_result:=jsonb_build_object('request_id',p_request,'project_id',p_project,'items',result,'services',scope_map,'activation',activation);
 update private.sphere_plan_receipts set result=receipt_result where request_id=p_request;
 return receipt_result;
end;$$;
revoke all on function public.sphere_plan(uuid,text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.sphere_plan(uuid,text,jsonb,uuid) to anka_design_only;

-- Extend only the restricted role route list. Preserve unrelated OAuth guards.
do $guard$
declare
 body text:=pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
 anchor text:='''/rpc/set_team_work_plan''';
begin
 if position(anchor in body)=0 then raise exception 'Missing work plan guard';end if;
 if position('''/rpc/sphere_plan''' in body)=0 then
   execute replace(body,anchor,anchor||',''/rpc/sphere_plan''');
 end if;
end;$guard$;
notify pgrst,'reload schema';

-- Sphere Execution
-- Extend the existing scoped queue. No project, source, grant, or proof is created on installation.



-- Stage names reflect evidence, not permission to publish. During staged rollout a
-- missing verifier leaves the parent open, even after a child has been completed.
create function private.sphere_execution_state(p_project uuid,p_kind text,p_source uuid)
returns text language plpgsql stable set search_path='' as $$
declare
 b private.project_work_briefs; item_type text; manual text; result text;
begin
 select * into b from private.project_work_briefs where project_id=p_project and source_kind=p_kind and source_id=p_source;
 if b.approved_version is null or b.approved_version is distinct from b.version_id then return null; end if;
 if p_kind='page' then
   if to_regprocedure('private.sphere_website_state(uuid,uuid)') is not null then
     result:=private.sphere_website_state(p_project,p_source);
   end if;
   return coalesce(result,'implementation');
 end if;
 select i.item_type into item_type from private.sphere_plan_items i
 where i.project_id=p_project and i.source_kind=p_kind and i.source_id=p_source;
 if b.approved_design_version is not null and exists(
   select from public.deliverable_versions dv where dv.project_id=p_project and dv.id=b.approved_design_version
    and dv.client_approval_required and dv.review_status not in ('client_approved','delivered_published')
 ) then return 'client'; end if;
 if p_kind='guideline_general' or item_type='task' or (item_type='activity' and not exists(
   select from private.marketing_activity_details a where a.project_id=p_project and a.record_kind=p_kind
    and a.record_id=p_source and a.channel='social'
 )) then return 'verified'; end if;
 if exists(select from private.marketing_destination_deliveries d where d.project_id=p_project
     and d.record_kind=p_kind and d.record_id=p_source and d.state in ('unknown','sending','submitted')) then
   return 'reconcile';
 end if;
 if exists(select from private.marketing_destination_deliveries d where d.project_id=p_project
     and d.record_kind=p_kind and d.record_id=p_source and (d.team_copy,d.team_design)
     is distinct from (b.version_id,b.approved_design_version)) then
   return 'stale';
 end if;
 if to_regprocedure('private.sphere_manual_state(uuid,text,uuid)') is not null then
   manual:=private.sphere_manual_state(p_project,p_kind,p_source);
 end if;
 if manual is not null then return manual; end if;
 if exists(select from private.marketing_destination_deliveries d
    where d.project_id=p_project and d.record_kind=p_kind and d.record_id=p_source and d.team_copy is not null
      and not exists(select from private.marketing_facebook_publish_accounts fb where fb.project_id=p_project
        and fb.organization_id=d.organization_id and fb.page_id=d.facebook_page_id)) then return 'stale'; end if;
 if not exists(select from private.marketing_facebook_publish_accounts fb where fb.project_id=p_project)
    then return 'implementation'; end if;
 select case when bool_and(d.state='delivered' and d.delivered_at is not null) then 'verified'
   when bool_or(d.state='planned') then 'release'
   when bool_or(d.state='scheduled') then 'scheduled'
   when count(*)>0 then 'verification' else 'package' end into result
 from private.marketing_destination_deliveries d
 where d.project_id=p_project and d.record_kind=p_kind and d.record_id=p_source;
 return result;
end;$$;

create function private.sphere_execution_verified(p_project uuid,p_kind text,p_source uuid)
returns boolean language sql stable set search_path='' as $$
 select coalesce(private.sphere_execution_state(p_project,p_kind,p_source)='verified',false);
$$;

-- Existing dependencies refer to native task/work-item IDs. A governed source
-- needs its own proof even when a child or its native work row is marked done.
create function private.sphere_blocker(p_project uuid,p_kind text,p_source uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 prereq record; org uuid; description text; person text;
begin
 select organization_id into org from public.projects where id=p_project and archived_at is null;
 if org is null then return jsonb_build_object('title','Project unavailable','owner','Manager'); end if;
 select depends_kind,depends_id into prereq from private.sphere_plan_items
  where project_id=p_project and source_kind=p_kind and source_id=p_source;
 if prereq.depends_id is not null and not private.sphere_execution_verified(p_project,prereq.depends_kind,prereq.depends_id) then
   select s.label into description from private.project_work_sources(org,p_project,true,true) s
    where s.kind=prereq.depends_kind and s.id=prereq.depends_id;
   select w.name into person from private.team_work_plan a
    join private.team_copy_owners(org,p_project) w on w.id=a.assignee
    left join private.project_work_briefs b using(project_id,source_kind,source_id)
    where a.project_id=p_project and a.source_kind=prereq.depends_kind and a.source_id=prereq.depends_id and not coalesce(b.ready,false);
   return jsonb_build_object('kind',prereq.depends_kind,'id',prereq.depends_id,
      'title',coalesce(description,'Prerequisite unavailable'),'owner',coalesce(person,'Manager'));
 end if;
 if p_kind='project_task' then
   select d.depends_on_task_id as id,t.title,f.full_name as owner into prereq
    from public.task_dependencies d left join public.tasks t on t.project_id=p_project and t.organization_id=org
     and t.id=d.depends_on_task_id and t.archived_at is null
    left join public.profiles f on f.id=t.assigned_to
    where d.project_id=p_project and d.organization_id=org and d.task_id=p_source
    and not coalesce(case
      when d.dependency_type='start_to_start' then t.status in ('in_progress','ready_for_review','changes_required','done')
      when exists(select from private.sphere_plan_items i where i.project_id=p_project and i.source_kind='project_task' and i.source_id=t.id)
        or exists(select from private.project_work_briefs b where b.project_id=p_project and b.source_kind='project_task' and b.source_id=t.id)
      then private.sphere_execution_verified(p_project,'project_task',t.id)
      else t.status='done' end,false)
    order by d.depends_on_task_id limit 1;
 elsif p_kind in ('engagement_work_item','work_item') then
   select d.depends_on_work_item_id as id,t.title,f.full_name as owner into prereq
    from public.work_item_dependencies d join public.work_items w on w.id=d.work_item_id and w.project_id=p_project and w.organization_id=org
    left join public.work_items t on t.id=d.depends_on_work_item_id and t.project_id=p_project and t.organization_id=org and t.deleted_at is null
    left join public.profiles f on f.id=t.assignee_id
    where d.organization_id=org and d.work_item_id=p_source
    and not coalesce(case when exists(select from private.project_work_briefs b where b.project_id=p_project and b.source_kind='engagement_work_item' and b.source_id=t.id)
      then private.sphere_execution_verified(p_project,'engagement_work_item',t.id) else t.status='done' end,false)
    order by d.depends_on_work_item_id limit 1;
 else return null; end if;
 if prereq.id is null then return null; end if;
 return jsonb_build_object('title',coalesce(prereq.title,'Prerequisite unavailable'),'owner',coalesce(nullif(prereq.owner,''),'Manager'));
end;$$;

create function private.sphere_can_write(p_project uuid,p_kind text,p_source uuid)
returns boolean language sql stable set search_path='' as $$
 select exists(select from public.projects p where p.id=p_project and p.archived_at is null
   and (private.team_manager_allowed(p.organization_id,p_project,auth.uid()) or (
     auth.role()='anka_design_only' and auth.jwt()->>'client_id' is null and exists(
      select from private.team_work_plan a join private.team_copy_owners(p.organization_id,p_project) w on w.id=a.assignee
      where a.project_id=p_project and a.source_kind=p_kind and a.source_id=p_source and a.assignee=auth.uid()
     )))
   and exists(select from private.project_work_sources(p.organization_id,p_project,true,true) s where s.kind=p_kind and s.id=p_source)
   and private.sphere_blocker(p_project,p_kind,p_source) is null)
$$;

-- One deterministic coordinator for each stage. The role responsible for
-- resolving a release gate does not acquire destination rights by owning it.
create function private.sphere_next_owner(p_project uuid,p_kind text,p_source uuid)
returns uuid language plpgsql stable set search_path='' as $$
declare org uuid; reviewer uuid; b private.project_work_briefs; assignee_id uuid; producer uuid; submitted boolean; nominated uuid; awaiting_design_review boolean;
 stage text; destination jsonb; publisher uuid;
begin
 select organization_id into org from public.projects where id=p_project and archived_at is null;
 if org is null or private.sphere_blocker(p_project,p_kind,p_source) is not null then return null; end if;
 select * into b from private.project_work_briefs where project_id=p_project and source_kind=p_kind and source_id=p_source;
 if b.approved_version is not null then
   stage:=private.sphere_execution_state(p_project,p_kind,p_source);
   if stage='verified' then return null; end if;
   if stage in ('release','package','verification','scheduled','manual','reconcile','stale') and
      to_regprocedure('private.sphere_release_context(uuid,text,uuid)') is not null and
      to_regprocedure('private.sphere_permitted(uuid,text,uuid,uuid,timestamptz)') is not null then
     destination:=private.sphere_release_context(p_project,p_kind,p_source);
     select g.user_id into publisher from private.active_team_managers g
       where g.organization_id=org and private.sphere_permitted(p_project,destination->>'provider',
         (destination->>'target')::uuid,g.user_id) order by g.user_id limit 1;
     if publisher is not null then return publisher; end if;
   end if;
 end if;
 select g.user_id into reviewer from private.active_team_managers g
  join public.project_manager_bindings m using(organization_id,user_id)
  left join private.sphere_plan_items i on i.project_id=m.project_id and i.source_kind=p_kind and i.source_id=p_source
  left join private.work_content_versions v on v.project_id=p_project and v.id=b.version_id
  where g.organization_id=org and m.project_id=p_project and m.status='active'
   and not (coalesce(b.ready,false) and b.copy_approved_version is distinct from b.version_id and v.author=g.user_id)
  order by (i.review_owner=g.user_id) desc nulls last,g.user_id limit 1;
 if not coalesce(b.ready,false) or b.change_target='copy' then
   select w.id into assignee_id from private.team_work_plan a join private.team_copy_owners(org,p_project) w on w.id=a.assignee
    where a.project_id=p_project and a.source_kind=p_kind and a.source_id=p_source;
   return coalesce(assignee_id,reviewer);
 end if;
 if b.approved_version=b.version_id or (p_kind='page' and b.copy_approved_version is distinct from b.version_id)
    or not coalesce((b.detail->>'needs_design')::boolean,false) then return reviewer; end if;
 select t.assigned_to,v.matches,v.reviewer_id,v.awaiting into producer,submitted,nominated,awaiting_design_review from private.design_assignment_sources a
  join public.tasks t on t.project_id=p_project and t.organization_id=org and t.id=a.task_id and t.archived_at is null and t.status not in ('done','cancelled')
  join private.project_design_queue_members g on g.project_id=p_project and g.user_id=t.assigned_to
  join public.organization_memberships m on m.organization_id=org and m.user_id=g.user_id and m.status='active' and m.role='contributor'
    and m.department_id='design' and m.member_kind='team'
  join auth.users u on u.id=m.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
  left join lateral (
    select ra.reviewer_id,dv.review_status='ready_for_internal_review' as awaiting,
      i.copy_version=b.version_id and dv.review_status in ('ready_for_internal_review','ready_for_client_review','client_reviewing','client_approved','delivered_published') as matches
    from private.design_card_versions x join public.deliverable_versions dv on dv.id=x.version_id and dv.project_id=p_project
    left join private.project_team_design_inputs i on i.design_version=dv.id
    left join public.deliverable_review_assignments ra on ra.deliverable_version_id=dv.id and ra.status='current'
    where x.project_id=p_project and x.card_kind='project_task' and x.card_id=t.id order by dv.version_number desc limit 1
  ) v on true
  where a.project_id=p_project and a.source_kind=p_kind and a.source_id=p_source;
 if producer is not null and (b.change_target='design' or not coalesce(submitted,false)) then return producer; end if;
 if submitted and awaiting_design_review then
   if private.bound_marketing_manager(org,p_project,nominated) and not exists(
     select from private.work_content_versions v where v.id=b.version_id and v.author=nominated
       and b.copy_approved_version is distinct from b.version_id
   ) then return nominated; end if;
   return null;
 end if;
 return reviewer;
end;$$;

revoke all on function private.sphere_execution_state(uuid,text,uuid),private.sphere_execution_verified(uuid,text,uuid),
 private.sphere_blocker(uuid,text,uuid),private.sphere_next_owner(uuid,text,uuid),private.sphere_can_write(uuid,text,uuid)
 from public,anon,authenticated,anka_design_only,service_role;

-- Preserve all previous receipt, stale-version and workspace checks. The wrapper
-- narrows write access, including callers that bypass the visible queue.
alter function public.project_role_work(uuid,text,text,uuid,uuid,uuid,jsonb) set schema private;
alter function private.project_role_work(uuid,text,text,uuid,uuid,uuid,jsonb) rename to sphere_role_v1;
revoke all on function private.sphere_role_v1(uuid,text,text,uuid,uuid,uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;
create function public.project_role_work(p_project uuid,p_action text default 'list',p_kind text default null,p_source uuid default null,
 p_request uuid default null,p_previous uuid default null,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare item private.sphere_plan_items; result jsonb; current_status text; guard jsonb;
begin
 if p_action not in ('read','save','submit','review','approve_copy','assign','changes_copy','changes_design') then
   return private.sphere_role_v1(p_project,p_action,p_kind,p_source,p_request,p_previous,p_input);
 end if;
 perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,p_kind,p_source),0));
 if p_action in ('save','submit') then
   perform 1 from private.team_work_plan where project_id=p_project and source_kind=p_kind and source_id=p_source for update;
   if private.sphere_can_write(p_project,p_kind,p_source) is not true then
     raise exception 'An active assignment and completed prerequisites are required.' using errcode='42501';
   end if;
 end if;
 -- Resolve access through the existing read before disclosing prerequisite data.
 if p_action in ('review','approve_copy','assign','changes_copy','changes_design') then
   guard:=private.sphere_role_v1(p_project,'read',p_kind,p_source);
   if (guard->>'manager')::boolean is not true then raise insufficient_privilege; end if;
   if p_action in ('review','approve_copy') and exists(
     select from private.project_work_briefs b join private.work_content_versions v on v.id=b.version_id and v.project_id=b.project_id
      where b.project_id=p_project and b.source_kind=p_kind and b.source_id=p_source and v.author=auth.uid()
        and b.version_id=p_previous and b.copy_approved_version is distinct from b.version_id
   ) then raise exception 'A different eligible manager must approve your copy.' using errcode='42501'; end if;
   if p_action in ('review','approve_copy') and private.sphere_blocker(p_project,p_kind,p_source) is not null then
     raise exception 'Complete the prerequisite before approving.' using errcode='23514';
   end if;
 end if;
 result:=private.sphere_role_v1(p_project,p_action,p_kind,p_source,p_request,p_previous,p_input);
 select * into item from private.sphere_plan_items where project_id=p_project and source_kind=p_kind and source_id=p_source;
 if p_action='read' then
   if result->>'version' is null and item.source_id is not null then
     result:=result||jsonb_build_object('detail',jsonb_build_object('instructions',coalesce(item.brief,''),'needs_design',item.needs_design));
   end if;
   return result||jsonb_build_object('editable',coalesce((result->>'editable')::boolean,false) and private.sphere_can_write(p_project,p_kind,p_source));
 end if;
 -- Only plan-created ordinary tasks follow the internal artifact lifecycle.
 -- Replayed historical receipts cannot advance or reopen a newer task.
 if (item.item_type='task' or (item.item_type='activity' and not exists(
    select from private.marketing_activity_details d where d.project_id=p_project and d.record_kind=p_kind
     and d.record_id=p_source and d.channel='social'
  ))) and p_kind='project_task' and exists(
   select from private.project_work_briefs b where b.project_id=p_project and b.source_kind=p_kind and b.source_id=p_source
    and b.version_id=case when p_action in ('save','submit') then p_request else p_previous end
    and (p_action in ('save','submit') or (p_action='review' and b.approved_version=b.version_id)
        or (p_action='changes_copy' and b.change_target='copy') or (p_action='changes_design' and b.change_target='design'))
 ) then
   select status into strict current_status from public.tasks where project_id=p_project and id=p_source and archived_at is null for update;
   if current_status in ('cancelled','blocked','backlog') then raise exception 'Resolve the native task status first.'; end if;
   if p_action in ('save','submit') then
     if current_status in ('ready','changes_required','done') or (p_action='save' and current_status='ready_for_review') then
       update public.tasks set status='in_progress' where id=p_source and project_id=p_project;
     end if;
     if p_action='submit' then
       update public.tasks set status='ready_for_review' where id=p_source and project_id=p_project and status='in_progress';
     end if;
   elsif p_action='review' then
     if current_status='changes_required' then
       update public.tasks set status='ready_for_review' where id=p_source and project_id=p_project;
     end if;
     update public.tasks set status='done' where id=p_source and project_id=p_project and status='ready_for_review';
     if not found and current_status<>'done' then raise exception 'Submit the current artifact before acceptance.'; end if;
   elsif p_action in ('changes_copy','changes_design') then
     update public.tasks set status='changes_required' where id=p_source and project_id=p_project and status='ready_for_review';
   end if;
 end if;
 return result;
end;$$;
revoke all on function public.project_role_work(uuid,text,text,uuid,uuid,uuid,jsonb) from public,anon,service_role;
grant execute on function public.project_role_work(uuid,text,text,uuid,uuid,uuid,jsonb) to authenticated,anka_design_only;

-- Enforce blocked briefs for design save and submission at the same advisory lock.
alter function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text,uuid) set schema private;
alter function private.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text,uuid) rename to sphere_design_v1;
revoke all on function private.sphere_design_v1(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text,uuid)
 from public,anon,authenticated,anka_design_only,service_role;
create function public.design_card_workspace(p_project uuid,p_kind text,p_card uuid,p_action text default 'read',
 p_request uuid default null,p_previous uuid default null,p_note text default '',p_figma text default '',
 p_digest text default null,p_filename text default null,p_keep_file boolean default false,p_reviewer uuid default null,
 p_desktop text default null,p_mobile text default null,p_copy uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source private.design_assignment_sources; result jsonb; blocked boolean;
begin
 if auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null or
   not exists(select from private.design_card_assignment(p_project,p_kind,p_card)) then raise insufficient_privilege; end if;
 if p_kind='project_task' then
   select * into source from private.design_assignment_sources where project_id=p_project and task_id=p_card;
 end if;
 if source.task_id is not null then
   perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,source.source_kind,source.source_id),0));
 end if;
 blocked:=private.sphere_blocker(p_project,p_kind,p_card) is not null or
   (source.task_id is not null and private.sphere_blocker(p_project,source.source_kind,source.source_id) is not null);
 if blocked and p_action in ('save','submit') then raise exception 'Complete the prerequisite before starting design.' using errcode='23514'; end if;
 result:=private.sphere_design_v1(p_project,p_kind,p_card,p_action,p_request,p_previous,p_note,p_figma,p_digest,p_filename,
    p_keep_file,p_reviewer,p_desktop,p_mobile,p_copy);
 if blocked and p_action='read' then result:=result||'{"brief_blocked":true}'::jsonb; end if;
 return result;
end;$$;
revoke all on function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text,uuid)
 to anka_design_only;

-- Unmatched native work stays read-only. Reconcile exact IDs, never infer a
-- match from similar titles, create replacement work, or promote a child.
create function private.sphere_unmapped(p_project uuid,p_org uuid,p_cards jsonb)
returns jsonb language sql stable set search_path='' as $$
 with native as (
   select 'project_task' as kind,t.id,t.title,t.status,t.department_id,t.due_date,t.assigned_to as person,
     null::uuid as parent,null::text as page_key,null::text as page_path
    from public.tasks t where t.project_id=p_project and t.organization_id=p_org and t.archived_at is null
      and t.department_id in ('content','marketing','design','development')
      and not exists(select from private.design_assignment_sources x where x.project_id=p_project and x.task_id=t.id
        and exists(select from jsonb_array_elements(p_cards) c where c->>'kind'=x.source_kind and c->>'id'=x.source_id::text))
   union all
   select 'engagement_work_item',w.id,w.title,w.status,w.department_id,w.due_date,w.assignee_id,
      w.parent_work_item_id,w.linked_page_key,w.linked_page_path
    from public.work_items w where w.project_id=p_project and w.organization_id=p_org and w.deleted_at is null
      and w.department_id in ('content','marketing','design','development')
 )
 select coalesce(jsonb_agg(jsonb_build_object('kind',n.kind,'id',n.id,'title',n.title,'item_type','legacy',
    'department',n.department_id,'status',n.status,'deadline',n.due_date,'parent_id',n.parent,'page_key',n.page_key,'page_path',n.page_path,
    'owner_name',f.full_name,'dependency',private.sphere_blocker(p_project,n.kind,n.id))
    order by n.department_id,n.title,n.id),'[]'::jsonb)
 from native n left join public.profiles f on f.id=n.person
 where not exists(select from jsonb_array_elements(p_cards) c where c->>'kind'=n.kind and c->>'id'=n.id::text)
$$;
revoke all on function private.sphere_unmapped(uuid,uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;

alter function public.my_team_queue() set schema private;
alter function private.my_team_queue() rename to sphere_queue_v1;
revoke all on function private.sphere_queue_v1() from public,anon,authenticated,anka_design_only,service_role;
create function public.my_team_queue() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 project jsonb; p uuid; org uuid; card jsonb; cards jsonb; designs jsonb; result jsonb:='[]'; manager boolean;
 k text; s uuid; i private.sphere_plan_items; item_type text; next_owner uuid; blocker jsonb; stage text; task uuid;
begin
 for project in select * from jsonb_array_elements(private.sphere_queue_v1()) loop
   p:=(project->>'project_id')::uuid;
   select organization_id into strict org from public.projects where id=p and archived_at is null;
   manager:=(project->'lanes')?'manager';
   cards:='[]'; designs:='[]';
   for card in select * from jsonb_array_elements(project->'cards') loop
     k:=card->>'kind'; s:=(card->>'id')::uuid;
     select * into i from private.sphere_plan_items where project_id=p and source_kind=k and source_id=s;
     select task_id into task from private.design_assignment_sources where project_id=p and source_kind=k and source_id=s;
     item_type:=coalesce(i.item_type,case
       when k in ('page','guideline_general') and card->>'copy_number' is null and card->>'revision'='0' and task is null then 'inventory'
       when k in ('project_task','engagement_work_item') then 'activity'
       else k end);
     if item_type='inventory' then
       if manager then cards:=cards||jsonb_build_array(card||'{"item_type":"inventory"}'::jsonb); end if;
       continue;
     end if;
     blocker:=private.sphere_blocker(p,k,s);
     next_owner:=private.sphere_next_owner(p,k,s);
     stage:=private.sphere_execution_state(p,k,s);
     if card->>'designer' is not null and not exists(
        select from private.project_design_queue_members g join public.organization_memberships m on m.user_id=g.user_id and m.organization_id=org
         join auth.users u on u.id=m.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
        where g.project_id=p and g.user_id=(card->>'designer')::uuid and m.status='active' and m.role='contributor'
           and m.member_kind='team' and m.department_id='design'
     ) then card:=card||'{"designer":null,"designer_name":null,"designer_removed":true}'::jsonb; end if;
     cards:=cards||jsonb_build_array(card||jsonb_build_object(
       'item_type',item_type,'brief',i.brief,'public_activity',exists(
         select from private.marketing_activity_details d where d.project_id=p and d.record_kind=k and d.record_id=s and d.channel='social'
       ),'depends_kind',i.depends_kind,'depends_id',i.depends_id,
       'needs_design',coalesce((card->>'needs_design')::boolean,i.needs_design),
       'calendar_date',case when item_type='activity' then card->>'calendar_date' end,
       'dependency',blocker,'execution_state',stage,'design_task',task,
       'next_owner',next_owner,'next_owner_name',(select f.full_name from public.profiles f where f.id=next_owner)));
   end loop;
   if manager then cards:=cards||private.sphere_unmapped(p,org,cards); end if;
   for card in select * from jsonb_array_elements(project->'designs') loop
     k:=card->>'kind'; s:=(card->>'id')::uuid;
     blocker:=private.sphere_blocker(p,k,s);
     if card->>'source_id' is not null then
       k:=card->>'source_kind'; s:=(card->>'source_id')::uuid;
       blocker:=coalesce(blocker,private.sphere_blocker(p,k,s));
       card:=card||jsonb_build_object('next_owner',private.sphere_next_owner(p,k,s));
     end if;
     designs:=designs||jsonb_build_array(card||jsonb_build_object('dependency',blocker));
   end loop;
   result:=result||jsonb_build_array(project||jsonb_build_object('cards',cards,'designs',designs));
 end loop;
 return result;
end;$$;
revoke all on function public.my_team_queue() from public,anon,authenticated,service_role;
grant execute on function public.my_team_queue() to anka_design_only;
notify pgrst,'reload schema';

-- Sphere Recovery
-- Private, recoverable text only. Versions, approvals and sends are never
-- created by this endpoint. Tombstones prevent a delayed tab from overwriting
-- a change made on another device.
create table private.sphere_drafts (
 actor uuid not null references auth.users(id) on delete cascade,
 project_id uuid not null references public.projects(id) on delete cascade,
 kind text not null, source_id uuid not null, slot text not null
   check(slot in ('form','reason','design','shared','private')),
 stamp text, body jsonb, token uuid not null, saved_at timestamptz not null default clock_timestamp(),
 primary key(actor,project_id,kind,source_id,slot)
);
alter table private.sphere_drafts enable row level security;
revoke all on private.sphere_drafts from public,anon,authenticated,anka_design_only,service_role;

create function public.sphere_private_draft(
 p_actor uuid,p_project uuid,p_kind text,p_source uuid,p_slot text,
 p_action text default 'read',p_previous uuid default null,p_stamp text default null,p_body jsonb default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare row_data private.sphere_drafts; allowed boolean:=false; manager boolean; conflict boolean:=false;
begin
 if auth.uid() is null or p_actor is distinct from auth.uid() or auth.jwt()->>'client_id' is not null
    or auth.role() is distinct from 'anka_design_only' or p_kind is null or p_source is null or p_project is null
    or p_action is null or p_action not in ('read','save','clear') then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_actor,p_project,p_kind,p_source,p_slot),543));
 -- Revalidate live membership, source identity and assignment for each access,
 -- including stale JWTs after reassignment. Never rely on the previous read.
 if p_slot='design' then
   allowed:=exists(select from private.design_card_assignment(p_project,p_kind,p_source));
 elsif p_slot='form' then
   allowed:=private.sphere_can_write(p_project,p_kind,p_source)
     and exists(select from private.team_threads(p_project) t where t.kind=p_kind and t.id=p_source and t.can_write_copy);
 elsif p_slot in ('reason','shared','private') then
   select t.manager into manager from private.team_threads(p_project) t where
     (t.kind=p_kind and t.id=p_source) or (p_kind='design_assignment' and t.task=p_source);
   allowed:=found and (p_slot<>'reason' or manager);
 end if;
 if allowed is not true then raise insufficient_privilege; end if;
 select * into row_data from private.sphere_drafts
   where actor=p_actor and project_id=p_project and kind=p_kind and source_id=p_source and slot=p_slot;
 if p_action<>'read' then
   if row_data.token is distinct from p_previous then
     conflict:=true;
   elsif p_action='clear' then
     if row_data.body is not null then
       update private.sphere_drafts set body=null,stamp=null,token=gen_random_uuid(),saved_at=clock_timestamp()
        where actor=p_actor and project_id=p_project and kind=p_kind and source_id=p_source and slot=p_slot
        returning * into row_data;
     end if;
   else
     if p_stamp is null or length(p_stamp) not between 1 and 2048 or p_body is null
       or octet_length(p_body::text)>524288
       then raise exception 'Invalid private draft.' using errcode='22023';end if;
     if p_slot in ('form','design') then
       if jsonb_typeof(p_body)<>'object' then raise exception 'Invalid text fields.' using errcode='22023'; end if;
       if exists(select from jsonb_each(p_body) x where not (
         (p_slot='form' and x.key='needs_design' and jsonb_typeof(x.value)='boolean') or
         (jsonb_typeof(x.value) in ('string','null') and (
           (p_slot='form' and x.key in ('copy','instructions','keywords','seo_title','seo_description','cta'))
            or (p_slot='design' and x.key in ('note','figma','desktop','mobile','attachment'))))))
         then raise exception 'Unsupported draft field.' using errcode='22023'; end if;
     elsif jsonb_typeof(p_body)<>'string' or length(p_body#>>'{}')>4000 then
       raise exception 'Invalid private text.' using errcode='22023';
     end if;
     insert into private.sphere_drafts(actor,project_id,kind,source_id,slot,stamp,body,token)
      values(p_actor,p_project,p_kind,p_source,p_slot,p_stamp,p_body,gen_random_uuid())
      on conflict (actor,project_id,kind,source_id,slot) do update
       set stamp=excluded.stamp,body=excluded.body,token=excluded.token,saved_at=clock_timestamp()
       returning * into row_data;
   end if;
 end if;
 return jsonb_build_object('token',row_data.token,'stamp',row_data.stamp,'body',row_data.body,
                          'saved_at',row_data.saved_at,'conflict',conflict);
end;$$;
revoke all on function public.sphere_private_draft(uuid,uuid,text,uuid,text,text,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.sphere_private_draft(uuid,uuid,text,uuid,text,text,uuid,text,jsonb) to anka_design_only;

-- Store only typed work coordinates. Titles, owner names and preview details
-- are taken from the recipient's currently authorized queue, never an old notice.
create table private.sphere_handoffs (
 id uuid primary key default gen_random_uuid(), recipient uuid not null references auth.users(id) on delete cascade,
 project_id uuid not null references public.projects(id) on delete cascade,
 kind text not null, source_id uuid not null, event text not null, signature text not null,
 created_at timestamptz not null default clock_timestamp(), read_at timestamptz,
 resolved_at timestamptz, retired_at timestamptz
);
create unique index sphere_handoff_current on private.sphere_handoffs(project_id,kind,source_id) where retired_at is null;
create index sphere_handoff_recipient on private.sphere_handoffs(recipient,created_at desc) where retired_at is null;
alter table private.sphere_handoffs enable row level security;
revoke all on private.sphere_handoffs from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_route(p_project uuid,p_kind text,p_source uuid)
returns void language plpgsql security definer set search_path='' as $$
declare recipient_id uuid; state_key text; event_name text; evt uuid; review_id uuid; prior private.sphere_handoffs;
begin
 if p_project is null or p_kind is null or p_source is null then return; end if;
 perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,p_kind,p_source),547));
 select * into prior from private.sphere_handoffs
   where project_id=p_project and kind=p_kind and source_id=p_source and retired_at is null;
 if exists(select from private.team_work_plan where project_id=p_project and source_kind=p_kind and source_id=p_source)
   or exists(select from private.project_work_briefs where project_id=p_project and source_kind=p_kind and source_id=p_source) then
   recipient_id:=private.sphere_next_owner(p_project,p_kind,p_source);
 end if;
 if recipient_id is not null then
   select a.id,a.action into evt,event_name from private.team_activity a
     where a.project_id=p_project and a.kind=p_kind and a.source_id=p_source and a.action<>'copy_saved'
     order by a.created_at desc,a.id desc limit 1;
   select r.request_id into review_id from private.team_review_events r
     where r.project_id=p_project and r.source_kind=p_kind and r.source_id=p_source
     order by r.created_at desc,r.request_id desc limit 1;
   state_key:=concat_ws('/',recipient_id,evt,review_id,private.sphere_execution_state(p_project,p_kind,p_source));
   if prior.signature=state_key then return; end if;
 end if;
 if prior.id is not null then
   update private.sphere_handoffs set retired_at=clock_timestamp(),resolved_at=coalesce(resolved_at,clock_timestamp())
    where id=prior.id;
 end if;
 if recipient_id is not null then
   insert into private.sphere_handoffs(recipient,project_id,kind,source_id,event,signature)
   values(recipient_id,p_project,p_kind,p_source,coalesce(event_name,'assigned'),state_key);
 end if;
end;$$;
revoke all on function private.sphere_route(uuid,text,uuid) from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_record_handoff() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='team_activity' then
   perform private.sphere_route(new.project_id,new.kind,new.source_id);
 else
   perform private.sphere_route(new.project_id,new.source_kind,new.source_id);
 end if;
 return new;
end;$$;
revoke all on function private.sphere_record_handoff() from public,anon,authenticated,anka_design_only,service_role;
create trigger sphere_plan_handoff after insert or update of assignee on private.team_work_plan
 for each row execute function private.sphere_record_handoff();
create trigger sphere_activity_handoff after insert on private.team_activity
 for each row execute function private.sphere_record_handoff();
create trigger sphere_revision_handoff after update of change_target on private.project_work_briefs
 for each row when (old.change_target is distinct from new.change_target)
 execute function private.sphere_record_handoff();
create trigger sphere_decision_handoff after insert on private.team_review_events
 for each row execute function private.sphere_record_handoff();

create function public.sphere_handoffs(p_action text default 'list',p_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); item record; q jsonb; visible uuid[]:='{}'; notice_id uuid;
begin
 if auth.role() is distinct from 'anka_design_only' or actor is null or auth.jwt()->>'client_id' is not null
    or p_action is null or p_action not in ('list','read','resolve') then raise insufficient_privilege; end if;
 q:=public.my_team_queue();
 -- Reconcile after changes to dependencies, role assignments or eligibility.
 -- Design work maps to its parent, but the UI opens the assigned design card.
 for item in
  select distinct (p->>'project_id')::uuid as project_id, coalesce(c->>'source_kind',c->>'kind') as kind,
     coalesce(c->>'source_id',c->>'id')::uuid as source_id
  from jsonb_array_elements(q) p
  cross join lateral jsonb_array_elements(coalesce(p->'cards','[]')||coalesce(p->'designs','[]')) c
  where c->>'next_owner'=actor::text and c->>'dependency' is null
  order by 1,2,3
 loop
   perform private.sphere_route(item.project_id,item.kind,item.source_id);
   select h.id into notice_id from private.sphere_handoffs h where h.recipient=actor and h.retired_at is null
    and h.project_id=item.project_id and h.kind=item.kind and h.source_id=item.source_id;
   if found then visible:=array_append(visible,notice_id);end if;
 end loop;
 if p_action in ('read','resolve') then
   update private.sphere_handoffs set read_at=coalesce(read_at,clock_timestamp()),
     resolved_at=case when p_action='resolve' then coalesce(resolved_at,clock_timestamp()) else resolved_at end
     where id=p_id and recipient=actor and id=any(visible) and retired_at is null;
   if not found then raise insufficient_privilege; end if;
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'project',h.project_id,'kind',h.kind,'source',h.source_id,
    'created',h.created_at,'read',h.read_at) order by h.created_at desc),'[]') from private.sphere_handoffs h
   where h.recipient=actor and h.retired_at is null and h.resolved_at is null and h.id=any(visible));
end;$$;
revoke all on function public.sphere_handoffs(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.sphere_handoffs(text,uuid) to anka_design_only;

do $patch$
declare current_guard text:=pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
begin
 if strpos(current_guard,'''/rpc/team_work_collaboration''')=0 then raise exception 'Team route missing in API guard'; end if;
 execute replace(current_guard,'''/rpc/team_work_collaboration''',
    '''/rpc/team_work_collaboration'',''/rpc/sphere_private_draft'',''/rpc/sphere_handoffs''');
end;$patch$;
notify pgrst,'reload schema';

-- Sphere Publishers
-- No implicit grants. A binding, a role and the explicit destination grant must all survive.
create table private.sphere_publishers(
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id),
 provider text not null check(provider in ('wordpress','facebook')), target_id uuid not null,
 manager_id uuid not null references auth.users(id), binding_id uuid not null,
 granted_by uuid not null references auth.users(id), granted_at timestamptz not null default clock_timestamp(),
 revoked_by uuid, revoked_at timestamptz, check(manager_id<>granted_by)
);
create unique index sphere_active_publisher on private.sphere_publishers(project_id,provider,target_id,manager_id) where revoked_at is null;
alter table private.sphere_publishers enable row level security;
revoke all on private.sphere_publishers from public,anon,authenticated,anka_design_only,service_role;

create view private.sphere_destinations as
 select t.project_id,'wordpress'::text as provider,t.id target_id,t.base_url as label
 from private.website_publication_targets t join public.integration_connections c
 on c.id=t.connection_id and c.organization_id=t.organization_id and c.updated_at=t.connection_revision
 where c.archived_at is null and c.status='verified' and c.provider='wordpress'
 and not exists(select from private.website_publication_targets n where n.project_id=t.project_id
     and n.connection_id=t.connection_id and n.version_number>t.version_number)
 union all
 select project_id,'facebook',md5(page_id)::uuid,page_name||' · '||page_id from private.marketing_facebook_publish_accounts;
create view private.sphere_eligible_managers as
 select b.organization_id,b.project_id,b.id binding_id,b.user_id,m.role from public.project_manager_bindings b
 join public.projects p on p.id=b.project_id and p.organization_id=b.organization_id and p.archived_at is null
 join public.organizations o on o.id=b.organization_id and o.status='active'
 join public.organization_memberships m on m.organization_id=b.organization_id and m.user_id=b.user_id
 where b.status='active' and m.status='active' and m.member_kind='team'
 and (m.role in ('system_owner','operations_admin') or private.bound_marketing_manager(b.organization_id,b.project_id,b.user_id));
revoke all on private.sphere_destinations,private.sphere_eligible_managers from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_permitted(p_project uuid,p_provider text,p_target uuid,p_actor uuid,p_since timestamptz default null)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from private.sphere_publishers g
 join private.sphere_destinations d using(project_id,provider,target_id)
 join private.sphere_eligible_managers m on m.binding_id=g.binding_id and m.user_id=g.manager_id and m.project_id=g.project_id
 where g.project_id=p_project and g.provider=p_provider and g.target_id=p_target and g.manager_id=p_actor
 and g.revoked_at is null and (p_since is null or g.granted_at<=p_since))
$$;
revoke all on function private.sphere_permitted(uuid,text,uuid,uuid,timestamptz) from public,anon,authenticated,anka_design_only,service_role;
create function public.sphere_can_publish(p_project uuid,p_provider text,p_target uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and auth.role() in ('authenticated','anka_design_only') and auth.jwt()->>'client_id' is null
 and private.sphere_permitted(p_project,p_provider,p_target,auth.uid())
$$;
revoke all on function public.sphere_can_publish(uuid,text,uuid) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.sphere_can_publish(uuid,text,uuid) to authenticated,anka_design_only;

create function public.sphere_publishing_access(p_project uuid,p_action text default 'list',p_manager uuid default null,
 p_provider text default null,p_target uuid default null,p_grant uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); binding uuid;
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or not exists(
  select from public.projects p join public.organization_memberships m on m.organization_id=p.organization_id
  join public.organizations o on o.id=m.organization_id
  where p.id=p_project and o.status='active' and m.user_id=actor and m.role='system_owner' and m.member_kind='team' and m.status='active')
 then raise insufficient_privilege;end if;
 if p_action='grant' then
  select binding_id into binding from private.sphere_eligible_managers where project_id=p_project and user_id=p_manager;
  if p_manager=actor or binding is null or not exists(select from private.sphere_destinations where project_id=p_project
   and provider=p_provider and target_id=p_target) then raise insufficient_privilege; end if;
  insert into private.sphere_publishers(project_id,provider,target_id,manager_id,binding_id,granted_by)
    values(p_project,p_provider,p_target,p_manager,binding,actor) on conflict do nothing;
 elsif p_action='revoke' then
  update private.sphere_publishers set revoked_by=actor,revoked_at=clock_timestamp()
   where project_id=p_project and id=p_grant and revoked_at is null;
 elsif p_action is distinct from 'list' then raise invalid_parameter_value;end if;
 return jsonb_build_object(
 'destinations',coalesce((select jsonb_agg(to_jsonb(d)) from private.sphere_destinations d where d.project_id=p_project),'[]'),
 'managers',coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'email',u.email,'role',m.role))
   from private.sphere_eligible_managers m join auth.users u on u.id=m.user_id where m.project_id=p_project and m.user_id<>actor),'[]'),
 'grants',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'email',u.email,'provider',g.provider,'manager',g.manager_id,
    'target',g.target_id,'label',d.label,'effective',private.sphere_permitted(p_project,g.provider,g.target_id,g.manager_id)))
    from private.sphere_publishers g join auth.users u on u.id=g.manager_id
    left join private.sphere_destinations d using(project_id,provider,target_id)
    where g.project_id=p_project and g.revoked_at is null),'[]'));
end;$$;
revoke all on function public.sphere_publishing_access(uuid,text,uuid,text,uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.sphere_publishing_access(uuid,text,uuid,text,uuid,uuid) to authenticated;

-- A revoked role or binding cannot silently reactivate a publication grant.
create function private.sphere_revoke_grants() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='project_manager_bindings' then
  if tg_op='DELETE' or new.status is distinct from 'active' or new.user_id<>old.user_id or new.project_id<>old.project_id then
   update private.sphere_publishers set revoked_at=clock_timestamp(),revoked_by=auth.uid() where binding_id=old.id and revoked_at is null;
  end if;
 elsif tg_table_name='marketing_manager_grants' then
  update private.sphere_publishers set revoked_at=clock_timestamp(),revoked_by=auth.uid() where manager_id=old.user_id and revoked_at is null;
 elsif tg_op='DELETE' or new.page_id is distinct from old.page_id then
  update private.sphere_publishers set revoked_at=clock_timestamp(),revoked_by=auth.uid() where project_id=old.project_id
    and provider='facebook' and target_id=md5(old.page_id)::uuid and revoked_at is null;
 end if;
 return null;
end;$$;
revoke all on function private.sphere_revoke_grants() from public;
create trigger sphere_unbind after delete or update on public.project_manager_bindings for each row execute function private.sphere_revoke_grants();
create trigger sphere_ungrant after delete or update of revoked_at on private.marketing_manager_grants for each row execute function private.sphere_revoke_grants();
create trigger sphere_disconnect after delete or update of page_id on private.marketing_facebook_publish_accounts for each row execute function private.sphere_revoke_grants();

-- All legacy and current Facebook writers go through the same reservation boundary.
alter table private.marketing_destination_deliveries add column team_authorized_at timestamptz;
create function private.sphere_guard_schedule() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.state='sending' or (new.state='planned' and new.team_copy is not null and
  (tg_op='INSERT' or new.team_authorization is distinct from old.team_authorization)) then
  if new.state='planned' then new.team_authorized_at:=clock_timestamp();end if;
  if new.team_copy is null or new.team_delegated or new.team_authorization is null or
    not public.sphere_can_publish(new.project_id,'facebook',md5(new.facebook_page_id)::uuid) or
    (new.state='sending' and (old.team_authorized_at is null or new.team_dispatcher is distinct from auth.uid() or
      not private.sphere_permitted(new.project_id,'facebook',md5(new.facebook_page_id)::uuid,new.approved_by,old.team_authorized_at)))
  then raise exception 'A project manager with access to this Facebook Page must approve and schedule the exact team package.' using errcode='42501';end if;
 end if;
 return new;
end;$$;
revoke all on function private.sphere_guard_schedule() from public;
create trigger sphere_guard_schedule before insert or update on private.marketing_destination_deliveries for each row execute function private.sphere_guard_schedule();

do $migration$
declare def text; anchor text;
begin
 def:=pg_get_functiondef('public.team_marketing_delivery(uuid,text,uuid,text,jsonb)'::regprocedure);
 anchor:=$a$'can_publish',slot.can_publish and channel='social'$a$;
 if strpos(def,anchor)=0 then raise exception 'Delivery state changed';end if;
 execute replace(def,anchor,anchor||$a$,'publisher',public.sphere_can_publish(p_project,'facebook',md5(ac.page_id)::uuid)$a$);
 def:=pg_get_functiondef('public.team_facebook_context(uuid,uuid,text,uuid,uuid,uuid,uuid)'::regprocedure);
 anchor:='if not manager and not (d.team_delegated and private.team_marketer(p_org,p_project,p_actor)) then';
 if strpos(def,anchor)=0 then raise exception 'Dispatch context changed';end if;
 execute replace(def,anchor,$a$if not manager or not private.sphere_permitted(p_project,'facebook',md5(d.facebook_page_id)::uuid,p_actor)
   or (p_claim is not null and (d.team_authorized_at is null or d.team_delegated or not private.sphere_permitted(p_project,'facebook',md5(d.facebook_page_id)::uuid,d.approved_by,d.team_authorized_at))) then$a$);
end;$migration$;

-- A client review requirement is a release blocker even when an internal reviewer approved.
do $package$
declare def text; anchor text:='and b.approved_by is not null';
begin
 def:=pg_get_functiondef('private.team_package(uuid,text,uuid)'::regprocedure);
 if strpos(def,anchor)=0 then raise exception 'Package selection changed';end if;
 execute replace(def,anchor,anchor||$guard$ and private.sphere_blocker(p_project,p_kind,p_card) is null and (v.client_approval_required is not true or v.review_status in ('client_approved','delivered_published'))$guard$);
end;$package$;

-- The plan's calendar timezone follows the individual activity through authorization,
-- reservation and verification. No change to the project's existing timezone or older calendars.
alter function private.marketing_delivery_slot(uuid,uuid,text,uuid) rename to sphere_existing_slot;
revoke all on function private.sphere_existing_slot(uuid,uuid,text,uuid) from public,anon,authenticated,anka_design_only,service_role;
create function private.marketing_delivery_slot(p_org uuid,p_project uuid,p_kind text,p_card uuid)
returns table(day date,zone text,can_publish boolean) language sql stable set search_path='' as $$
 select s.day,coalesce(r.input->>'timezone',s.zone),s.can_publish
 from private.sphere_existing_slot(p_org,p_project,p_kind,p_card) s
 left join private.sphere_plan_items i on i.project_id=p_project and i.source_kind=p_kind and i.source_id=p_card and i.item_type='activity'
 left join private.sphere_plan_receipts r on r.project_id=i.project_id and r.request_id=i.request_id
$$;
revoke all on function private.marketing_delivery_slot(uuid,uuid,text,uuid) from public,anon,authenticated,anka_design_only,service_role;

-- Sphere Delivery Evidence
-- Immutable attestations against the original brief, QA, destination and receipts.
-- No parallel task, publication command, credential store or second dispatch path.
create table private.sphere_release_evidence(
 request_id uuid primary key,
 project_id uuid not null references public.projects(id),
 source_kind text not null, source_id uuid not null,
 package text not null, target_id uuid,
 action text not null check(action in ('seo','qa','authorize','receipt','verify')),
 actor uuid not null references auth.users(id), input_digest text not null,
 proof jsonb not null, created_at timestamptz not null default clock_timestamp()
);
create index sphere_evidence_by_package on private.sphere_release_evidence(project_id,source_kind,source_id,package,created_at);
alter table private.sphere_release_evidence enable row level security;
revoke all on private.sphere_release_evidence from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_release_context(p uuid,k text,c uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 org uuid; b private.project_work_briefs; body text; v public.deliverable_versions; f public.files;
 page jsonb; url text; target uuid; base text; paired jsonb; source jsonb; seo private.page_seo_versions;
 hold boolean:=false; client boolean:=false; supported boolean:=false; pending boolean:=false;
 info jsonb; stamp text; stage text; audit jsonb; authz timestamptz; cmd jsonb;
 fb private.marketing_facebook_publish_accounts; slot record; desired jsonb; approved boolean; event_id uuid;
begin
 select organization_id into org from public.projects where id=p and archived_at is null;
 select * into b from private.project_work_briefs where project_id=p and source_kind=k and source_id=c;
 select cv.body into body from private.work_content_versions cv where cv.id=b.version_id and cv.project_id=p;
 approved:=coalesce(b.ready and b.approved_version=b.version_id and b.copy_approved_version=b.version_id
   and b.approved_by is not null and b.change_target is null and nullif(btrim(body),'') is not null,false);
 select request_id into event_id from private.team_review_events where project_id=p and source_kind=k and source_id=c
   and copy_version=b.version_id and action in ('approve_copy','review') and design_version is not distinct from b.approved_design_version
   order by created_at desc,request_id desc limit 1;
 if (b.detail->>'needs_design')::boolean then
   select d.* into v from public.deliverable_versions d
     join private.project_team_design_inputs i on i.design_version=d.id and i.copy_version=b.version_id
     join private.design_card_versions dv on dv.version_id=d.id and dv.project_id=p and dv.card_kind='project_task'
     join private.design_assignment_sources s on s.task_id=dv.card_id and s.project_id=p and s.source_kind=k and s.source_id=c
     where d.project_id=p and d.id=b.approved_design_version and d.review_status in
       ('ready_for_client_review','client_reviewing','client_approved','delivered_published');
   if v.id is null then approved:=false;end if;
   client:=coalesce(v.client_approval_required and v.review_status not in ('client_approved','delivered_published'),false);
   select * into f from public.files where id=v.file_id and project_id=p and storage_bucket='work-card-files'
     and archived_at is null and checksum ~ '^[0-9a-f]{64}$' and size_bytes>0;
 end if;
 info:=jsonb_build_object('copy',b.version_id,'approval',event_id,'design',v.id,'media',f.checksum,'file',f.id,'mime',f.mime_type,'bytes',f.size_bytes,
   'filename',f.file_name,'approved',approved,'client',client);
 if k='page' then
   select x into page from private.website_inventory_rows(org,p) x where x->>'id'=c::text;
   url:=page->>'url';
   hold:=coalesce(c='f32b29d5-702d-48c2-8d9e-13c047fd2f2b' or page->>'sourceId'='f32b29d5-702d-48c2-8d9e-13c047fd2f2b'
     or (p='90d76f02-69a6-47e2-b77e-7bac5adf6f2c' and page->>'path'='/'),false);
   select t.id,t.base_url into target,base from private.website_publication_targets t
     join public.integration_connections i on i.id=t.connection_id and i.organization_id=org and i.archived_at is null and i.updated_at=t.connection_revision and i.status='verified' and i.provider='wordpress'
     where t.project_id=p and t.organization_id=org and (url=t.base_url or starts_with(url,t.base_url||'/'))
     and not exists(select from private.website_publication_targets z where z.project_id=p and z.connection_id=t.connection_id and z.version_number>t.version_number)
     order by length(t.base_url) desc,t.created_at desc,t.id limit 1;
   select * into seo from private.page_seo_versions where project_id=p and page_id=c order by version desc limit 1;
   desired:=jsonb_build_object('canonical',null,'indexing',null,'schema',null,'breadcrumbs',null)||
     case when seo.page_url=url then seo.fields else '{}'::jsonb end||
     jsonb_build_object('title',nullif(btrim(b.detail->>'seo_title'),''),'description',nullif(btrim(b.detail->>'seo_description'),''));
   select jsonb_build_object('post',d.post_id,'draft',d.draft_target,'path',d.path) into paired
     from private.website_paired_page_drafts d where d.publication_target=target and d.page_id in (c,(page->>'sourceId')::uuid)
       and d.post_id>0 order by d.post_id desc limit 1;
   select h.entry into source from (
     select s.created_at,jsonb_build_object('id',s.id,'qa',q.id,'approval',a.id,'checksum',s.proof->>'source_sha256') entry
     from private.website_design_publication_sources s
     left join lateral (select * from private.website_design_publication_qa where source_id=s.id order by created_at desc,id desc limit 1) q on true
     left join lateral (select * from private.website_design_publication_approvals where qa_id=q.id order by created_at desc,id desc limit 1) a on true
     where s.organization_id=org and s.project_id=p and s.page_id in (c,(page->>'sourceId')::uuid) and s.target_id=target
     union all
     select r.created_at,jsonb_build_object('id',r.id,'qa',q.id,'approval',case when a.decision='approved' then a.id end,'checksum',r.review_sha256)
     from private.website_staging_runs r
     join private.website_publication_targets t on t.id=target and t.engagement_id=r.engagement_id
     left join lateral (select * from private.website_qa_acceptances where run_id=r.id and project_id=p order by created_at desc,id desc limit 1) q on true
     left join lateral (select * from public.artifact_approvals where artifact_version_id=q.artifact_version_id and organization_id=org order by approved_at desc,id desc limit 1) a on true
     where r.organization_id=org and r.project_id=p and r.page_id in (c,(page->>'sourceId')::uuid)
   ) h order by h.created_at desc,h.entry->>'id' desc limit 1;
   info:=info||jsonb_build_object('provider','wordpress','url',url,'destination',base,'target',target,'paired',paired,
     'seo',seo.id,'seo_number',seo.version,'seo_fields',desired,'seo_url_changed',seo.id is not null and seo.page_url is distinct from url,'keywords',b.detail->>'keywords',
     'seo_matches',coalesce(seo.page_url=url and seo.fields=desired and desired->>'title' is not null and desired->>'description' is not null,false),
     'hold',hold,'source',source);
 elsif k in ('project_task','engagement_work_item') and exists(
   select from private.marketing_activity_details where organization_id=org and project_id=p and record_kind=k and record_id=c and channel='social') then
   select * into fb from private.marketing_facebook_publish_accounts where organization_id=org and project_id=p;
   select * into slot from private.marketing_delivery_slot(org,p,k,c);
   target:=md5(fb.page_id)::uuid;
   supported:=private.team_package(p,k,c) is not null and char_length(body)<=12000;
   select exists(select from private.marketing_destination_deliveries d where d.project_id=p and d.record_kind=k and d.record_id=c
     and d.state in ('sending','unknown','submitted','scheduled','delivered')) into pending;
   info:=info||jsonb_build_object('provider','facebook','account',fb.page_id,'destination',fb.page_name,'target',target,
     'day',slot.day,'timezone',slot.zone,'automatic',supported,'manual',coalesce(approved and not supported and v.id is not null and f.id is not null and f.mime_type ~ '^(image|video)/',false),
     'connected',coalesce(slot.can_publish and slot.day is not null and target is not null,false));
 else return null; end if;
 stamp:=encode(sha256(convert_to(info::text,'UTF8')),'hex');
 select coalesce(jsonb_object_agg(action,proof||jsonb_build_object('id',request_id,'actor',actor,'at',created_at) order by created_at,request_id),'{}'),
   max(created_at) filter(where action='authorize') into audit,authz
   from private.sphere_release_evidence where project_id=p and source_kind=k and source_id=c and package=stamp;
 if authz is not null and not private.sphere_permitted(p,info->>'provider',target,(audit#>>'{authorize,actor}')::uuid,authz)
   then audit:=audit-'authorize';end if;
 if k='page' and authz is not null then
   select jsonb_build_object('id',co.id,'review',rv.id,'state',coalesce(res.outcome,'unknown'),'backup',res.receipt->>'backup_snapshot_sha256') into cmd
     from private.website_publication_commands co join private.website_publication_reviews rv on rv.id=co.review_id
     left join private.website_publication_results res on res.command_id=co.id
     where rv.target_id=target and rv.kind='publication' and co.created_at>=authz and rv.source_selection @>
       jsonb_build_array(jsonb_build_object('qa_receipt_id',source->>'qa','approval_id',source->>'approval'))
     order by co.created_at desc,co.id desc limit 1;
 end if;
 stage:=case when hold then 'hold' when not approved then 'implementation' when client then 'client'
   when k='page' then case
     when target is null or paired is null or source->>'qa' is null or source->>'approval' is null or (info->>'seo_matches')::boolean is not true then 'implementation'
     when not audit?'qa' then 'qa'
     when cmd->>'state'='unknown' then 'reconcile'
     when cmd->>'state'='succeeded' and cmd->>'backup' is not null then
       case when audit#>>'{verify,command}'=cmd->>'id' then 'verified' else 'verification' end
     else 'release' end
   when supported then 'automatic'
   when pending then 'reconcile'
   when audit?'verify' then 'verified'
   when audit?'receipt' then 'verification'
   when (info->>'manual')::boolean then 'manual' else 'implementation' end;
 return info||jsonb_build_object('package',stamp,'evidence',audit,'state',stage,'command',cmd,'pending',pending);
end;$$;

create function private.sphere_website_state(p_project uuid,p_page uuid)
returns text language sql stable set search_path='' as $$
 select private.sphere_release_context(p_project,'page',p_page)->>'state'
$$;
create function private.sphere_manual_state(p_project uuid,p_kind text,p_card uuid)
returns text language sql stable set search_path='' as $$
 select case when (s->>'manual')::boolean or (s->>'client')::boolean then s->>'state' end
 from private.sphere_release_context(p_project,p_kind,p_card) s
$$;

-- Resolve the registered page back to its original team inventory card.
create function private.sphere_page_context(p_project uuid,p_page uuid)
returns jsonb language sql stable set search_path='' as $$
 select private.sphere_release_context(p_project,'page',(i->>'id')::uuid)
 from public.projects p cross join lateral private.website_inventory_rows(p.organization_id,p_project) i
 where p.id=p_project and (i->>'id'=p_page::text or i->>'sourceId'=p_page::text)
   and private.sphere_blocker(p_project,'page',(i->>'id')::uuid) is null
 order by (i->>'id'=p_page::text) desc limit 1
$$;
create function private.sphere_page_ready(p_project uuid,p_page uuid,p_target uuid,p_qa uuid,p_approval uuid)
returns boolean language sql stable set search_path='' as $$
 select coalesce(s->>'state'='release' and s->>'target'=p_target::text and s#>>'{evidence,authorize,id}' is not null
   and s#>>'{source,qa}'=p_qa::text and s#>>'{source,approval}'=p_approval::text,false)
 from private.sphere_page_context(p_project,p_page) s
$$;
create function private.sphere_page_ready(p_project uuid,p_page uuid,p_target uuid)
returns boolean language sql stable set search_path='' as $$
 select coalesce(s->>'state'='release' and s->>'target'=p_target::text and s#>>'{evidence,authorize,id}' is not null,false)
 from private.sphere_page_context(p_project,p_page) s
$$;
-- After a command is reserved, the transport may only recheck that same review.
create function private.sphere_page_ready(p_project uuid,p_page uuid,p_target uuid,p_qa uuid,p_approval uuid,p_review uuid)
returns boolean language sql stable set search_path='' as $$
 select coalesce((s->>'state'='release' or (s->>'state'='reconcile' and s#>>'{command,review}'=p_review::text))
   and s->>'target'=p_target::text and s#>>'{evidence,authorize,id}' is not null
   and s#>>'{source,qa}'=p_qa::text and s#>>'{source,approval}'=p_approval::text,false)
 from private.sphere_page_context(p_project,p_page) s
$$;
create function private.sphere_seo_ready(p_project uuid,p_page uuid,p_target uuid,p_version uuid)
returns boolean language sql stable set search_path='' as $$
 select coalesce(s->>'target'=p_target::text and s->>'seo'=p_version::text and s->>'seo_url_changed'='false' and s->>'state' not in ('hold','client','reconcile')
   and (s->>'copy' is null or (s->>'approved'='true' and s#>>'{evidence,authorize,id}' is not null)),false)
 from private.sphere_page_context(p_project,p_page) s
$$;

create function public.sphere_delivery_evidence(p_project uuid,p_kind text,p_card uuid,
 p_action text default 'read',p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); org uuid; manager boolean; granted boolean; s jsonb; target uuid;
 req uuid; digest text; prior private.sphere_release_evidence; note text; proof jsonb:='{}';
 fields jsonb; raw text; approved text; link text; published timestamptz; acct text;
begin
 if actor is null or auth.jwt()->>'client_id' is not null or auth.role() not in ('authenticated','anka_design_only')
   or p_kind is null or p_kind not in ('page','project_task','engagement_work_item')
   then raise insufficient_privilege;end if;
 -- Revalidate source visibility, live role bindings and the same lock as team editing.
 perform public.project_role_work(p_project,'read',p_kind,p_card);
 select organization_id into strict org from public.projects where id=p_project and archived_at is null;
 manager:=private.team_manager_allowed(org,p_project,actor) is true;
 if p_action is distinct from 'read' then
   if p_action is null or p_action not in ('seo','qa','authorize','receipt','verify')
     or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>262144
     or p_input->>'request' is null then raise invalid_parameter_value;end if;
   if not manager and not (p_action='qa' and p_kind='page' and exists(
     select from private.team_work_plan where project_id=p_project and source_kind=p_kind and source_id=p_card and assignee=actor))
     then raise insufficient_privilege;end if;
   perform pg_advisory_xact_lock(hashtextextended(p_project::text||':'||p_card::text,0));
   perform from private.project_work_briefs where project_id=p_project and source_kind=p_kind and source_id=p_card for share;
   if p_kind<>'page' then
     perform from private.marketing_destination_deliveries where project_id=p_project and record_kind=p_kind and record_id=p_card for update;
   end if;
 end if;
 s:=private.sphere_release_context(p_project,p_kind,p_card);
 if s is null then
   if p_action='read' then return null;end if;
   raise insufficient_privilege;
 end if;
 target:=(s->>'target')::uuid;
 granted:=manager and target is not null and public.sphere_can_publish(p_project,s->>'provider',target) is true;
 if p_action='read' then
   return s||jsonb_build_object('manager',manager,'granted',granted,'can_qa',manager or exists(
     select from private.team_work_plan where project_id=p_project and source_kind=p_kind and source_id=p_card and assignee=actor));
 end if;
 if p_action in ('authorize','receipt','verify') and not granted then raise insufficient_privilege;end if;
 req:=(p_input->>'request')::uuid;
 digest:=encode(sha256(convert_to(p_input::text,'UTF8')),'hex');
 select * into prior from private.sphere_release_evidence where request_id=req;
 if found then
   if (prior.project_id,prior.source_kind,prior.source_id,prior.action,prior.actor,prior.input_digest)
     is distinct from (p_project,p_kind,p_card,p_action,actor,digest) then raise exception 'Conflicting evidence request.';end if;
   return jsonb_build_object('id',req,'replayed',true);
 end if;
 if s->>'package' is distinct from p_input->>'package' or s->>'target' is distinct from p_input->>'target'
   then raise exception 'The version or destination changed. Reopen delivery.' using errcode='40001';end if;
 if private.sphere_blocker(p_project,p_kind,p_card) is not null then
   raise exception 'Complete outstanding dependencies before delivery.';
 end if;
 if s->>'approved' is distinct from 'true' or s->>'client'='true' or s->>'hold'='true'
   then raise exception 'Review the current version, client decision or release hold.';end if;
 if s->>'pending'='true' or s->>'state'='reconcile'
   then raise exception 'Reconcile the existing provider attempt first.';end if;
 if s#>array['evidence',p_action] is not null then raise exception 'Already recorded. Reopen delivery.' using errcode='40001';end if;
 note:=btrim(p_input->>'note');
 if p_action in ('qa','verify') and (jsonb_typeof(p_input->'note') is distinct from 'string' or length(coalesce(note,'')) not between 10 and 2000)
   then raise exception 'Add a verification note of 10–2,000 characters.';end if;
 if p_action='seo' and p_kind='page' then
   fields:=s->'seo_fields';
   if s->>'seo_matches'='true' or s->>'seo_url_changed'='true' or s->>'url' is null or s->>'url' !~ '^https://[a-zA-Z0-9.-]+(:[0-9]+)?(/[^#[:space:]]*)?$'
     or length(coalesce(fields->>'title','')) not between 1 and 240 or length(coalesce(fields->>'description','')) not between 1 and 600
     or concat(fields->>'title',fields->>'description') ~ '[[:cntrl:]<>]' or octet_length(fields::text)>16000
     then raise exception 'Review page URL, SEO title and description before preparing metadata.';end if;
   -- Same advisory lock and canonical revision stream as save_website_page_seo_change.
   insert into private.page_seo_versions(id,organization_id,project_id,page_id,page_url,version,fields,created_by)
    values(req,org,p_project,p_card,s->>'url',coalesce((s->>'seo_number')::integer,0)+1,fields,actor);
   proof:=jsonb_build_object('seo',req);
 elsif p_action='qa' and p_kind='page' and s->>'state'='qa' then
   if not p_input @> '{"checks":{"private":true,"desktop":true,"mobile":true,"forms":true,"links":true,"seo":true,"media":true}}'
     then raise exception 'Complete every staging check.';end if;
   raw:=btrim(regexp_replace(p_input->>'rendered','[[:space:]]+',' ','g'));
   select btrim(regexp_replace(body,'[[:space:]]+',' ','g')) into approved from private.work_content_versions
     where project_id=p_project and id=(s->>'copy')::uuid;
   if jsonb_typeof(p_input->'rendered') is distinct from 'string' or raw is null or raw is distinct from approved then raise exception 'Rendered copy differs from the approved content.';end if;
   proof:=jsonb_build_object('note',note,'rendered_sha256',encode(sha256(convert_to(raw,'UTF8')),'hex'),
      'qa',s#>>'{source,qa}','draft',s#>>'{paired,post}','seo',s->>'seo','checks',true);
 elsif p_action='authorize' and p_input->'confirmed'='true' and
    ((s->>'state'='release' and p_kind='page' and s#>>'{evidence,qa,id}'=p_input->>'qa')
     or (s->>'state'='manual' and s->>'connected'='true')) then
   proof:=jsonb_build_object('approval',s->>'approval','qa',s#>>'{source,qa}','release_approval',s#>>'{source,approval}',
     'copy',s->>'copy','design',s->>'design','seo',s->>'seo','media',s->>'media');
 elsif p_action='receipt' and p_kind<>'page' and s->>'state'='manual' and s->>'connected'='true'
       and s#>>'{evidence,authorize,id}'=p_input->>'authorization' then
   link:=btrim(p_input->>'url'); acct:=s->>'account'; published:=(p_input->>'published')::timestamptz;
   if acct is distinct from p_input->>'account' or acct !~ '^[0-9]+$' or length(coalesce(link,'')) not between 20 and 500
     or link !~ ('^https://(www[.])?facebook[.]com/(reel/[0-9]+|'||acct||'/(posts|videos|reels)/[A-Za-z0-9_-]+)/?$')
     or published is null or not isfinite(published) or published>clock_timestamp()
     or published<(s#>>'{evidence,authorize,at}')::timestamptz
     or (published at time zone (s->>'timezone'))::date is distinct from (s->>'day')::date
     then raise exception 'Check the Facebook link, Page ID and exact publication time against the approved day.';end if;
   proof:=jsonb_build_object('url',link,'published',published,'account',acct,'authorization',p_input->>'authorization',
     'copy',s->>'copy','design',s->>'design');
 elsif p_action='verify' and s->>'state'='verification' and p_input @> '{"checked":true}' then
   if p_kind='page' then
     if p_input->>'command' is distinct from s#>>'{command,id}' or p_input->>'url' is distinct from s->>'url'
       then raise exception 'Inspect the exact released page and command.';end if;
     proof:=jsonb_build_object('note',note,'url',s->>'url','command',s#>>'{command,id}');
   else
     if p_input->>'receipt' is distinct from s#>>'{evidence,receipt,id}' or p_input->>'account' is distinct from s->>'account'
       or p_input->>'url' is distinct from s#>>'{evidence,receipt,url}'
       then raise exception 'Check the account and original receipt.';end if;
     proof:=jsonb_build_object('note',note,'receipt',p_input->>'receipt','url',p_input->>'url','method','manager_inspection');
   end if;
 else raise exception 'Reopen the delivery and complete its prerequisites first.';end if;
 insert into private.sphere_release_evidence(request_id,project_id,source_kind,source_id,package,target_id,action,actor,input_digest,proof)
   values(req,p_project,p_kind,p_card,s->>'package',target,p_action,actor,digest,proof);
 return jsonb_build_object('id',req);
end;$$;

revoke all on function private.sphere_release_context(uuid,text,uuid),private.sphere_website_state(uuid,uuid),
 private.sphere_manual_state(uuid,text,uuid),private.sphere_page_context(uuid,uuid),
 private.sphere_page_ready(uuid,uuid,uuid,uuid,uuid,uuid),private.sphere_page_ready(uuid,uuid,uuid,uuid,uuid),private.sphere_page_ready(uuid,uuid,uuid),
 private.sphere_seo_ready(uuid,uuid,uuid,uuid),public.sphere_delivery_evidence(uuid,text,uuid,text,jsonb)
 from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.sphere_delivery_evidence(uuid,text,uuid,text,jsonb) to authenticated,anka_design_only;

do $guard$
declare src text:=pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
begin
 if position('''/rpc/team_marketing_delivery''' in src)=0 then raise exception 'Unrecognized team RPC boundary'; end if;
 if position('''/rpc/sphere_delivery_evidence''' in src)=0 then
   execute replace(src,'''/rpc/team_marketing_delivery''','''/rpc/team_marketing_delivery'',''/rpc/sphere_delivery_evidence''');
 end if;
end;$guard$;
notify pgrst,'reload schema';

-- Sphere Dispatch
-- Called on admission and immediately before transport, after all remote reads.
create function public.sphere_wordpress_dispatch(p_project uuid,p_actor uuid,p_target uuid,
 p_review uuid default null,p_page uuid default null,p_version uuid default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare r private.website_publication_reviews; item jsonb;
begin
 if auth.role() is distinct from 'service_role' or not private.sphere_permitted(p_project,'wordpress',p_target,p_actor) then
  raise exception 'A project manager with publishing rights for this site is required.' using errcode='42501';end if;
 if p_review is null then
  if p_page is null or p_version is null or private.sphere_seo_ready(p_project,p_page,p_target,p_version) is not true
    then raise exception 'The SEO version is not cleared for release.' using errcode='42501';end if;
 else
  select * into strict r from private.website_publication_reviews where id=p_review and target_id=p_target and created_by=p_actor;
  if not private.sphere_permitted(p_project,'wordpress',p_target,p_actor,r.created_at) then raise insufficient_privilege;end if;
  if r.kind='publication' then
   if coalesce(jsonb_array_length(r.snapshot->'pages'),0)=0 then raise insufficient_privilege;end if;
   for item in select value from jsonb_array_elements(r.snapshot->'pages') loop
    if private.sphere_page_ready(p_project,(item->>'page_id')::uuid,p_target,(item#>>'{qa,receipt_id}')::uuid,
      (item#>>'{release_approval,id}')::uuid,p_review) is not true then
     raise exception 'Review the staged page, exact versions and release hold in Sphere.' using errcode='42501';
    end if;
   end loop;
  elsif r.kind is distinct from 'rollback' then raise insufficient_privilege;end if;
 end if;
 return true;
end;$$;
revoke all on function public.sphere_wordpress_dispatch(uuid,uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,anka_design_only;
grant execute on function public.sphere_wordpress_dispatch(uuid,uuid,uuid,uuid,uuid,uuid) to service_role;
create function private.sphere_guard_command() returns trigger language plpgsql security definer set search_path='' as $$
declare t private.website_publication_targets;
begin
 select dest.* into strict t from private.website_publication_reviews r join private.website_publication_targets dest
  on r.target_id=dest.id where r.id=new.review_id;
 perform public.sphere_wordpress_dispatch(t.project_id,new.created_by,t.id,new.review_id);
 return new;
end;$$;
revoke all on function private.sphere_guard_command() from public;
create trigger sphere_command before insert on private.website_publication_commands
 for each row execute function private.sphere_guard_command();
