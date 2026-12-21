-- Preserve the existing immutable approval history, including the authority used.
begin;
set local lock_timeout = '5s';
alter table public.pipeline_template_department_approvals
  add column approval_basis text not null default 'department_head'
    check (approval_basis in ('department_head','owner_no_active_head')),
  drop constraint pipeline_template_department__pipeline_template_version_id__key,
  add unique (pipeline_template_version_id, department_id, approved_by, approval_basis);
alter table public.pipeline_execution_definition_approvals
  add column approval_basis text not null default 'department_head'
    check (approval_basis in ('department_head','owner_no_active_head')),
  drop constraint pipeline_execution_definition_definition_id_department_id_a_key,
  add unique (definition_id, department_id, approved_by, approval_basis);

create function private.workflow_has_head(org uuid, dept text)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.organization_memberships m
    where m.organization_id = org and m.department_id = dept
      and m.member_kind = 'team' and m.status = 'active' and m.role = 'department_manager');
$$;
revoke all on function private.workflow_has_head(uuid,text) from public, anon, authenticated, service_role;

-- Return only the departments the signed-in owner can cover. No roster exposure.
create function public.workflow_owner_departments(p_organization_id uuid)
returns setof text language sql stable security definer set search_path = '' as $$
  select d.id from public.departments d
  join public.organizations o on o.id = d.organization_id and o.status = 'active'
  join public.organization_memberships m on m.organization_id = o.id
  where o.id = p_organization_id and m.user_id = auth.uid()
    and m.role = 'system_owner' and m.member_kind = 'team' and m.status = 'active'
    and not private.workflow_has_head(o.id,d.id);
$$;
revoke all on function public.workflow_owner_departments(uuid) from public, anon, authenticated, service_role;
grant execute on function public.workflow_owner_departments(uuid) to authenticated;

-- A missing membership has no row to lock. Serialize short review transactions
-- against concurrent roster changes, including first-time head appointments.
create function private.workflow_review_basis(org uuid, dept text)
returns text language plpgsql set search_path = '' as $$
declare
  basis text;
begin
  lock table public.organization_memberships in share mode;
  select case
    when m.role = 'department_manager' and m.department_id = dept then 'department_head'
    when m.role = 'system_owner' and not private.workflow_has_head(org,dept) then 'owner_no_active_head'
  end into basis
  from public.organizations o join public.organization_memberships m on m.organization_id = o.id
  where o.id = org and o.status = 'active' and m.user_id = auth.uid()
    and m.member_kind = 'team' and m.status = 'active'
  for share of o, m;
  if basis is null then
    raise exception 'Approval requires the active department head or, if vacant, the owner.' using errcode = '42501';
  end if;
  return basis;
end;
$$;
revoke all on function private.workflow_review_basis(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.approve_pipeline_execution_definition(p_definition_id uuid, p_department_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  basis text;
  actor uuid := (select auth.uid());
  definition public.pipeline_execution_definitions;
  approval_id uuid;
begin
  if actor is null or p_definition_id is null or p_department_id is null then
    raise exception 'Authenticated definition and department are required.' using errcode = '22023';
  end if;
  select * into definition from public.pipeline_execution_definitions
    where id = p_definition_id for update;
  if not found then
    raise exception 'Execution definition is unavailable.' using errcode = 'P0002';
  end if;
  basis := private.workflow_review_basis(definition.organization_id, p_department_id);
  if not exists (
    select 1 from jsonb_array_elements(definition.steps) step(value)
    where step.value ->> 'department_id' = p_department_id
  ) then
    raise exception 'Department has no step in this definition.' using errcode = '22023';
  end if;
  select id into approval_id from public.pipeline_execution_definition_approvals
    where definition_id = definition.id and department_id = p_department_id
      and approved_by = actor and approval_basis = basis;
  if found then
    return jsonb_build_object('approval_id', approval_id, 'idempotent_replay', true);
  end if;
  if exists (select 1 from public.pipeline_execution_publications
    where definition_id = definition.id) then
    raise exception 'Published definition cannot receive another approval.' using errcode = '55000';
  end if;
  insert into public.pipeline_execution_definition_approvals(
    organization_id, definition_id, department_id, approved_by, approval_basis
  ) values (definition.organization_id, definition.id, p_department_id, actor, basis)
  returning id into approval_id;
  return jsonb_build_object('approval_id', approval_id,
    'idempotent_replay', false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.approve_pipeline_template_version_department(p_pipeline_template_version_id uuid, p_department_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  basis text;
  v_actor uuid := (select auth.uid());
  v_version public.pipeline_template_versions;
  v_approval public.pipeline_template_department_approvals;
  v_department_count integer;
  v_inserted boolean := false;
begin
  if v_actor is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  select * into v_version from public.pipeline_template_versions
    where id = p_pipeline_template_version_id;
  if not found then
    raise exception 'Pipeline template version not found.' using errcode = 'P0002';
  end if;
  -- Serialize approval against publication of the same template.
  perform 1 from public.pipeline_templates
    where id = v_version.pipeline_template_id and organization_id = v_version.organization_id
    for share;
  basis := private.workflow_review_basis(v_version.organization_id, p_department_id);
  select count(distinct service.department_id) into v_department_count
    from public.pipeline_template_version_services item
    join public.service_catalog service
      on service.id = item.service_id and service.organization_id = item.organization_id
    where item.pipeline_template_version_id = v_version.id;
  if (v_department_count < 2 and not exists (
    select 1 from public.pipeline_templates where id = v_version.pipeline_template_id and left(slug,7) = 'sphere_'
  )) or not exists (
    select 1 from public.pipeline_template_version_services item
    join public.service_catalog service
      on service.id = item.service_id and service.organization_id = item.organization_id
    where item.pipeline_template_version_id = v_version.id
      and service.department_id = p_department_id
  ) then
    raise exception 'An affected department in a reviewable version is required.'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from public.pipeline_template_publications
    where pipeline_template_version_id = v_version.id
  ) then
    raise exception 'Published versions cannot receive a new department approval.'
      using errcode = '55000';
  end if;
  insert into public.pipeline_template_department_approvals (
    organization_id, pipeline_template_id, pipeline_template_version_id,
    department_id, approved_by, approval_basis
  ) values (
    v_version.organization_id, v_version.pipeline_template_id, v_version.id,
    p_department_id, v_actor, basis
  ) on conflict (pipeline_template_version_id, department_id, approved_by, approval_basis) do nothing
    returning * into v_approval;
  v_inserted := found;
  if not v_inserted then
    select * into v_approval from public.pipeline_template_department_approvals
      where pipeline_template_version_id = v_version.id
        and department_id = p_department_id and approved_by = v_actor and approval_basis = basis;
  end if;
  return jsonb_build_object(
    'approval_id', v_approval.id,
    'pipeline_template_version_id', v_version.id,
    'department_id', p_department_id,
    'idempotent_replay', not v_inserted
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.publish_pipeline_execution_definition(p_definition_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  definition public.pipeline_execution_definitions;
  existing public.pipeline_execution_publications;
  affected_department text;
  new_id uuid;
begin
  if actor is null or p_definition_id is null then
    raise exception 'Authenticated definition is required.' using errcode = '22023';
  end if;
  select * into definition from public.pipeline_execution_definitions
    where id = p_definition_id for update;
  if not found then
    raise exception 'Execution definition is unavailable.' using errcode = 'P0002';
  end if;
  perform 1 from public.organizations organization
    join public.organization_memberships membership
      on membership.organization_id = organization.id
    where organization.id = definition.organization_id and organization.status = 'active'
      and membership.user_id = actor and membership.member_kind = 'team'
      and membership.status = 'active'
      and membership.role in ('system_owner', 'operations_admin')
    for share of organization, membership;
  if not found then
    raise exception 'Current owner or operations publication authority is required.' using errcode = '42501';
  end if;
  select * into existing from public.pipeline_execution_publications
    where definition_id = definition.id;
  if found then
    return jsonb_build_object('publication_id', existing.id,
      'idempotent_replay', true);
  end if;
  if exists (
    select 1 from jsonb_array_elements(definition.steps) step(value)
    left join public.pipeline_template_publications preset
      on preset.id = definition.preset_publication_id
     and preset.organization_id = definition.organization_id
    left join public.pipeline_template_version_services selection
      on selection.pipeline_template_version_id = preset.pipeline_template_version_id
     and selection.organization_id = definition.organization_id
     and selection.service_id = (step.value ->> 'service_id')::uuid
    left join public.service_catalog service
      on service.id = selection.service_id
     and service.organization_id = definition.organization_id
     and service.department_id = (step.value ->> 'department_id')
     and service.is_active
    where service.id is null
  ) then
    raise exception 'A definition service is no longer available.' using errcode = '55000';
  end if;
  if encode(extensions.digest(convert_to(definition.steps::text, 'UTF8'), 'sha256'), 'hex')
       <> definition.steps_sha256 then
    raise exception 'Execution definition integrity failed.' using errcode = '55000';
  end if;
  lock table public.organization_memberships in share mode;
  for affected_department in
    select distinct step.value ->> 'department_id'
      from jsonb_array_elements(definition.steps) step(value)
  loop
    perform 1 from public.pipeline_execution_definition_approvals approval
      join public.organization_memberships membership
        on membership.organization_id = approval.organization_id
       and membership.user_id = approval.approved_by
      where approval.definition_id = definition.id
        and approval.department_id = affected_department
        and membership.member_kind = 'team' and membership.status = 'active'
        and (
          (approval.approval_basis = 'department_head' and membership.role = 'department_manager'
            and membership.department_id = affected_department)
          or (approval.approval_basis = 'owner_no_active_head' and membership.role = 'system_owner'
            and not private.workflow_has_head(approval.organization_id, affected_department))
        )
      for share of membership;
    if not found then
      raise exception 'Every affected department needs a current head or eligible owner approval.'
        using errcode = '42501';
    end if;
  end loop;
  insert into public.pipeline_execution_publications(
    organization_id, definition_id, published_by
  ) values (definition.organization_id, definition.id, actor)
  returning id into new_id;
  return jsonb_build_object('publication_id', new_id,
    'steps_sha256', definition.steps_sha256, 'idempotent_replay', false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.publish_pipeline_template_version(p_pipeline_template_version_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_version public.pipeline_template_versions;
  v_publication public.pipeline_template_publications;
  v_service_ids uuid[];
  v_manifest jsonb;
  v_rule_sha256 text;
  v_publication_number integer;
  v_departments text[];
  v_department text;
  v_selected_service uuid;
begin
  if v_actor_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_version
  from public.pipeline_template_versions version
  where version.id = p_pipeline_template_version_id;
  if not found then
    raise exception 'Pipeline template version not found.' using errcode = 'P0002';
  end if;
  if not private.has_active_pipeline_template_role(
    v_version.organization_id,
    array['system_owner', 'operations_admin']
  ) then
    raise exception 'Only a System Owner or Operations Admin can publish pipeline templates.'
      using errcode = '42501';
  end if;

  perform 1 from public.pipeline_templates template
  where template.id = v_version.pipeline_template_id
    and template.organization_id = v_version.organization_id
  for update;

  -- Hold current publisher authority through publication and replay. This
  -- also serializes a concurrent membership revocation after the template lock.
  perform 1 from public.organizations organization
    join public.organization_memberships membership
      on membership.organization_id = organization.id
    where organization.id = v_version.organization_id
      and organization.status = 'active'
      and membership.user_id = v_actor_id
      and membership.member_kind = 'team'
      and membership.status = 'active'
      and membership.role in ('system_owner', 'operations_admin')
    for share of organization, membership;
  if not found then
    raise exception 'Current System Owner or Operations Admin authority is required.'
      using errcode = '42501';
  end if;

  -- An existing publication remains replay-safe after current authority is
  -- rechecked; concurrent publishers serialize on the template row.
  select * into v_publication
  from public.pipeline_template_publications publication
  where publication.pipeline_template_version_id = v_version.id;
  if found then
    return jsonb_build_object(
      'pipeline_template_publication_id', v_publication.id,
      'pipeline_template_version_id', v_version.id,
      'publication_number', v_publication.publication_number,
      'published_rule_sha256', v_publication.published_rule_sha256,
      'idempotent_replay', true
    );
  end if;

  select array_agg(item.service_id order by item.position)
    into v_service_ids
  from public.pipeline_template_version_services item
  where item.pipeline_template_version_id = v_version.id;
  if coalesce(cardinality(v_service_ids), 0) = 0 then
    raise exception 'Pipeline template version has no services.' using errcode = '22023';
  end if;
  -- Lock every selected catalogue row in deterministic ID order before
  -- availability, affected-department, and manifest reads. A concurrent
  -- reassignment or retirement must finish first and be revalidated, or wait
  -- until this publication transaction commits with its validated snapshot.
  for v_selected_service in
    select item.service_id from public.pipeline_template_version_services item
    where item.pipeline_template_version_id = v_version.id
    order by item.service_id
  loop
    perform 1 from public.service_catalog service
      where service.id = v_selected_service
        and service.organization_id = v_version.organization_id
      for share;
    if not found then
      raise exception 'Pipeline template contains an unavailable service.'
        using errcode = '22023';
    end if;
  end loop;

  if exists (
    select 1 from unnest(v_service_ids) selected(service_id)
    left join public.service_catalog service
      on service.id = selected.service_id
     and service.organization_id = v_version.organization_id
     and service.is_active
    where service.id is null
  ) then
    raise exception 'Pipeline template contains an unavailable service.' using errcode = '22023';
  end if;

  -- Sphere presets also require a recorded decision for a single department.
  select array_agg(distinct service.department_id order by service.department_id)
    into v_departments
  from public.pipeline_template_version_services item
  join public.service_catalog service
    on service.id = item.service_id and service.organization_id = item.organization_id
  where item.pipeline_template_version_id = v_version.id;
  if coalesce(cardinality(v_departments), 0) > 1 or exists (
    select 1 from public.pipeline_templates where id = v_version.pipeline_template_id and left(slug,7) = 'sphere_'
  ) then
    lock table public.organization_memberships in share mode;
    foreach v_department in array v_departments loop
      perform 1
      from public.pipeline_template_department_approvals approval
      join public.organization_memberships membership
        on membership.organization_id = approval.organization_id
       and membership.user_id = approval.approved_by
      where approval.organization_id = v_version.organization_id
        and approval.pipeline_template_version_id = v_version.id
        and approval.department_id = v_department
        and membership.member_kind = 'team'
        and membership.status = 'active'
        and (
          (approval.approval_basis = 'department_head' and membership.role = 'department_manager'
            and membership.department_id = v_department)
          or (approval.approval_basis = 'owner_no_active_head' and membership.role = 'system_owner'
            and not private.workflow_has_head(approval.organization_id, v_department))
        )
      for share of membership;
      if not found then
        raise exception 'Current approval for department % is required for this exact preset version.', v_department
          using errcode = '42501';
      end if;
    end loop;
  end if;
  v_manifest := private.pipeline_rule_manifest(v_version.organization_id, v_service_ids);
  v_rule_sha256 := encode(extensions.digest(
    convert_to(v_manifest::text, 'UTF8'), 'sha256'
  ), 'hex');

  select coalesce(max(publication.publication_number), 0) + 1
    into v_publication_number
  from public.pipeline_template_publications publication
  where publication.pipeline_template_id = v_version.pipeline_template_id;

  insert into public.pipeline_template_publications (
    organization_id, pipeline_template_id, pipeline_template_version_id,
    publication_number, published_rule_manifest, published_rule_sha256,
    published_by
  ) values (
    v_version.organization_id, v_version.pipeline_template_id, v_version.id,
    v_publication_number, v_manifest, v_rule_sha256, v_actor_id
  ) returning * into v_publication;

  return jsonb_build_object(
    'pipeline_template_publication_id', v_publication.id,
    'pipeline_template_version_id', v_version.id,
    'publication_number', v_publication.publication_number,
    'published_rule_sha256', v_publication.published_rule_sha256,
    'idempotent_replay', false
  );
end;
$function$
;

commit;
