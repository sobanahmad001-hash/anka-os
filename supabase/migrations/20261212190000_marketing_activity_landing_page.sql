-- One optional launch destination on the existing activity. Calendar imports
-- update named schedule fields, so a later import preserves this selection.
alter table private.marketing_activity_details
  add column landing_page_id uuid,
  add column landing_page_revision bigint not null default 0;

create function public.marketing_activity_landing_page(
  p_org uuid, p_project uuid, p_kind text, p_card uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare activity jsonb; editable boolean := true;
begin
  activity := public.marketing_activity_card_state(p_org,p_project,p_kind,p_card);
  if activity is null then return null; end if;
  begin
    perform private.marketing_calendar_access(p_org,p_project,(activity->>'engagement_id')::uuid,true);
  exception when insufficient_privilege then editable := false;
  end;
  if exists(select from public.marketing_campaigns
    where id=(activity->>'campaign_id')::uuid and status in ('completed','cancelled')) then
    editable := false;
  end if;
  return jsonb_build_object('project_id',p_project,'record_kind',p_kind,'record_id',p_card,
    'page_id',activity->'landing_page_id','revision',activity->'landing_page_revision','can_write',editable);
end;
$$;

create function public.set_marketing_activity_landing_page(
  p_org uuid, p_project uuid, p_kind text, p_card uuid, p_page uuid, p_expected_revision bigint
) returns jsonb language plpgsql security definer set search_path='' as $$
declare activity private.marketing_activity_details; campaign_status text;
begin
  perform private.project_shared_chat_access(p_org,p_project,'marketing');
  perform private.work_asset_card(p_org,p_project,p_kind,p_card,false);
  select * into strict activity from private.marketing_activity_details
    where organization_id=p_org and project_id=p_project and record_kind=p_kind and record_id=p_card for update;
  perform private.marketing_calendar_access(p_org,p_project,activity.engagement_id,true);
  if activity.campaign_id is not null then
    select status into strict campaign_status from public.marketing_campaigns
      where organization_id=p_org and engagement_id=activity.engagement_id and id=activity.campaign_id for share;
    if campaign_status in ('completed','cancelled') then
      raise exception 'Reopen the campaign before changing its landing page' using errcode='22023';
    end if;
  end if;
  if p_page is not null then
    perform private.website_read_authorized(p_org,p_project);
    if not exists(select from private.website_inventory_rows(p_org,p_project) item where item->>'id'=p_page::text) then
      raise exception 'Choose a page from this project' using errcode='22023';
    end if;
  end if;
  if activity.landing_page_id is distinct from p_page then
    if activity.landing_page_revision is distinct from p_expected_revision then
      raise exception 'The landing page changed. Refresh before editing.' using errcode='40001';
    end if;
    update private.marketing_activity_details
      set landing_page_id=p_page,landing_page_revision=landing_page_revision+1
      where organization_id=p_org and project_id=p_project and record_kind=p_kind and record_id=p_card;
  end if;
  return public.marketing_activity_landing_page(p_org,p_project,p_kind,p_card);
end;
$$;
revoke all on function public.marketing_activity_landing_page(uuid,uuid,text,uuid),
  public.set_marketing_activity_landing_page(uuid,uuid,text,uuid,uuid,bigint) from public,anon;
grant execute on function public.marketing_activity_landing_page(uuid,uuid,text,uuid),
  public.set_marketing_activity_landing_page(uuid,uuid,text,uuid,uuid,bigint) to authenticated;
notify pgrst,'reload schema';
