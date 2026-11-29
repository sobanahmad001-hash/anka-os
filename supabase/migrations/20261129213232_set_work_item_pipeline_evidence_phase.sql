-- The JWT-protected work-items function supplies the verified human actor.
create function public.set_work_item_pipeline_evidence_phase(
  p_org uuid, p_project uuid, p_engagement uuid, p_item uuid, p_actor uuid,
  p_expected_version bigint, p_phase_key text
) returns jsonb
language plpgsql security definer set search_path = '' as $command$
declare
  item public.work_items%rowtype;
begin
  if p_actor is null or private.n6_project_configuration_authorized(p_org,p_project,p_actor) is distinct from true then
    raise exception 'Current project configuration authority required' using errcode='42501';
  end if;
  perform private.n1c_set_actor(p_actor);
  perform 1 from public.engagements
    where id=p_engagement and project_id=p_project and organization_id=p_org
      and status in ('planning','active') for share;
  if not found then
    raise exception 'Current project engagement required' using errcode='42501';
  end if;
  select w.* into item from public.work_items w
    where w.id=p_item and w.organization_id=p_org and w.engagement_id=p_engagement
      and w.project_id=p_project and w.deleted_at is null for update;
  if not found then
    raise exception 'Current project work card required' using errcode='42501';
  end if;
  if p_expected_version is null or p_expected_version < 1 then
    raise exception 'Expected card version required' using errcode='22023';
  end if;
  if p_phase_key is not null and not exists (
    select 1 from jsonb_array_elements(private.project_stage_phase_catalog()) phase where phase->>'key'=p_phase_key
  ) then
    raise exception 'Unknown evidence phase' using errcode='22023';
  end if;
  if item.pipeline_evidence_phase_key is distinct from p_phase_key then
    if item.row_version <> p_expected_version then
      raise exception 'This card changed. Reopen it before linking evidence.' using errcode='40001';
    end if;
    update public.work_items set pipeline_evidence_phase_key=p_phase_key
      where id=item.id returning * into item;
  end if;
  return jsonb_build_object('id',item.id,'phase_key',item.pipeline_evidence_phase_key,'row_version',item.row_version);
end;
$command$;
revoke all on function public.set_work_item_pipeline_evidence_phase(uuid,uuid,uuid,uuid,uuid,bigint,text)
  from public,anon,authenticated;
grant execute on function public.set_work_item_pipeline_evidence_phase(uuid,uuid,uuid,uuid,uuid,bigint,text)
  to service_role;
