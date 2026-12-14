begin;

-- A calendar activity can go to several accounts. Each account has its own approval and receipt.
create table private.marketing_destination_deliveries (
  id uuid primary key, organization_id uuid not null, project_id uuid not null, engagement_id uuid not null,
  record_kind text not null, record_id uuid not null, destination text not null check(length(destination) between 1 and 180),
  mode text not null check(mode in ('manual','review','automatic')), caption text not null check(length(caption) <= 12000),
  creative_link_id uuid references private.marketing_creative_work_links(id), facebook_page_id text,
  due_at timestamptz not null, timezone text not null,
  state text not null default 'planned' check(state in ('planned','sending','unknown','scheduled','submitted','delivered')),
  revision integer not null default 1, attempt_id uuid, remote_id text, result_url text,
  approved_by uuid not null references auth.users(id), delivered_at timestamptz, updated_at timestamptz not null default now(),
  foreign key(organization_id,record_kind,record_id) references private.marketing_activity_details(organization_id,record_kind,record_id)
);
create unique index marketing_destination_account on private.marketing_destination_deliveries
  (organization_id,project_id,record_kind,record_id,lower(destination));
create table private.marketing_facebook_publish_accounts (
  organization_id uuid not null, project_id uuid primary key, page_id text not null check(page_id ~ '^[0-9]{1,32}$'),
  page_name text not null, ciphertext text not null, iv text not null,
  connected_by uuid not null references auth.users(id), connected_at timestamptz not null default now(),
  foreign key(project_id,organization_id) references public.projects(id,organization_id)
);
alter table private.marketing_destination_deliveries enable row level security;
alter table private.marketing_facebook_publish_accounts enable row level security;
revoke all on private.marketing_destination_deliveries,private.marketing_facebook_publish_accounts from public,anon,authenticated,service_role;

create function private.marketing_delivery_slot(p_org uuid,p_project uuid,p_kind text,p_card uuid)
returns table(day date,zone text,can_publish boolean) language sql stable set search_path='' as $$
  select card.due_date,coalesce(nullif(p.planning_timezone,''),nullif(c.default_timezone,''),'UTC'),
    p.archived_at is null and card.status not in ('cancelled','archived') and
    (a.campaign_id is null or mc.status not in ('completed','cancelled')) and exists (
      select from public.engagement_services es join public.service_catalog sc on sc.id=es.service_id
      where es.engagement_id=a.engagement_id and es.organization_id=p_org and es.status='active' and sc.department_id='marketing' and sc.is_active)
  from private.marketing_activity_details a join public.projects p on p.id=a.project_id and p.organization_id=a.organization_id
  left join public.clients c on c.id=p.client_id and c.organization_id=p_org
  left join public.marketing_campaigns mc on mc.id=a.campaign_id and mc.organization_id=p_org
  cross join lateral (
    select t.due_date,t.status::text from public.tasks t where p_kind='project_task' and t.organization_id=p_org and t.project_id=p_project and t.id=p_card and t.archived_at is null
    union all select w.due_date,w.status::text from public.work_items w where p_kind='engagement_work_item' and w.organization_id=p_org and w.project_id=p_project and w.engagement_id=a.engagement_id and w.id=p_card and w.deleted_at is null
  ) card
  where a.organization_id=p_org and a.project_id=p_project and a.record_kind=p_kind and a.record_id=p_card;
$$;

create function private.marketing_delivery_photo(p_org uuid,p_project uuid,p_kind text,p_card uuid,p_link uuid,p_actor uuid)
returns jsonb language sql stable set search_path='' as $$
 select media.value from private.marketing_creative_work_links l
 join private.marketing_activity_details a on a.organization_id=l.organization_id and a.project_id=l.project_id and a.record_kind=l.target_kind and a.record_id=l.target_id
 join private.design_media_generation_jobs j on j.organization_id=l.organization_id and j.actor_id=l.actor_id and j.id::text=l.source->>'job_id'
 cross join lateral jsonb_array_elements(j.output_manifest) media
 where l.id=p_link and l.actor_id=p_actor and l.organization_id=p_org and l.project_id=p_project and l.target_kind=p_kind and l.target_id=p_card and l.source->>'kind'='original'
 and j.status='ready' and j.request->'context'->>'id'=a.engagement_id::text and media.value->>'id'=l.source->>'output_id' and media.value->>'checksum'=l.source->>'checksum'
 and media.value->>'mime_type' in ('image/jpeg','image/png') and media.value->>'bucket'='design-generated-media'
 and media.value->>'path' like p_org::text||'/private/'||p_actor::text||'/media/'||j.id::text||'/%';
$$;
revoke all on function private.marketing_delivery_slot(uuid,uuid,text,uuid),private.marketing_delivery_photo(uuid,uuid,text,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function public.marketing_destination_state(p_org uuid,p_project uuid,p_kind text,p_card uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare activity jsonb; writable boolean:=true; account jsonb; slot record;
begin
  activity:=public.marketing_activity_card_state(p_org,p_project,p_kind,p_card);
  if activity is null then raise exception 'Calendar entry unavailable' using errcode='42501'; end if;
  begin
    perform private.marketing_calendar_access(p_org,p_project,(activity->>'engagement_id')::uuid,true);
    perform private.work_asset_card(p_org,p_project,p_kind,p_card,true);
  exception when insufficient_privilege then writable:=false; end;
  select jsonb_build_object('page_id',page_id,'name',page_name) into account from private.marketing_facebook_publish_accounts where organization_id=p_org and project_id=p_project;
  select * into strict slot from private.marketing_delivery_slot(p_org,p_project,p_kind,p_card);
  return jsonb_build_object('project_id',p_project,'record_id',p_card,'timezone',slot.zone,'date',slot.day,'can_publish',writable and slot.can_publish,
    'can_write',writable,'can_connect',private.n1c_require_scope(p_org,p_project,auth.uid()) in ('system_owner','operations_admin','executive'),
    'account',account,'creatives',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'title',l.title,'format',l.format,'source',l.source,'service_id',l.service_id,
      'facebook_photo',private.marketing_delivery_photo(p_org,p_project,p_kind,p_card,l.id,auth.uid()) is not null) order by l.created_at)
      from private.marketing_creative_work_links l where l.organization_id=p_org and l.project_id=p_project and l.target_kind=p_kind and l.target_id=p_card),'[]'::jsonb),
    'deliveries',coalesce((select jsonb_agg(to_jsonb(d)-'attempt_id' order by d.due_at,d.destination)
      from private.marketing_destination_deliveries d where d.organization_id=p_org and d.project_id=p_project and d.record_kind=p_kind and d.record_id=p_card),'[]'::jsonb));
end;$$;

create function public.save_marketing_destination(p_org uuid,p_project uuid,p_kind text,p_card uuid,p_id uuid,p_revision integer,p_request uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare card jsonb; current_row private.marketing_destination_deliveries; account private.marketing_facebook_publish_accounts;
  link private.marketing_creative_work_links; prior private.marketing_calendar_requests; payload jsonb; due_time timestamp; zone text; selected_mode text; target text; slot record;
begin
  card:=public.marketing_activity_card_state(p_org,p_project,p_kind,p_card);
  if card is null or p_id is null or p_request is null or p_input is null then raise exception 'Calendar entry and request required'; end if;
  perform private.marketing_calendar_access(p_org,p_project,(card->>'engagement_id')::uuid,true);
  perform private.work_asset_card(p_org,p_project,p_kind,p_card,true);
  payload:=jsonb_build_object('operation','destination','card',p_card,'kind',p_kind,'id',p_id,'revision',p_revision,'input',p_input);
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  select * into prior from private.marketing_calendar_requests where request_id=p_request;
  if found then
    if (prior.organization_id,prior.project_id,prior.actor_id,prior.payload) is distinct from (p_org,p_project,auth.uid(),payload) then raise exception 'Different request' using errcode='22023'; end if;
    return prior.result;
  end if;
  select * into current_row from private.marketing_destination_deliveries where id=p_id for update;
  if found and (current_row.organization_id,current_row.project_id,current_row.record_kind,current_row.record_id) is distinct from (p_org,p_project,p_kind,p_card) then raise insufficient_privilege; end if;
  if coalesce(current_row.revision,0) is distinct from p_revision then raise exception 'Delivery changed. Reopen it before editing.' using errcode='40001'; end if;
  if p_input->>'action'='record' then
    if current_row.id is null or (current_row.state not in ('planned','unknown','scheduled','submitted') and not(current_row.state='sending' and current_row.updated_at<now()-interval '10 minutes')) or coalesce(p_input->>'url','') !~ '^https://[^[:space:]/]+(/[^[:space:]]*)?$' or length(p_input->>'url')>2048 then
      raise exception 'A published HTTPS link is required' using errcode='22023'; end if;
    update private.marketing_destination_deliveries set state='delivered',result_url=p_input->>'url',delivered_at=now(),revision=revision+1,updated_at=now()
      where id=p_id returning * into current_row;
  elsif p_input->>'action'='plan' then
    if current_row.id is not null and current_row.state<>'planned' then raise exception 'A submitted delivery cannot be replaced' using errcode='40001';end if;
    selected_mode:=p_input->>'mode';zone:=p_input->>'timezone';target:=trim(p_input->>'destination');
    if coalesce(p_input->>'local_time','') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' or not exists(select from pg_catalog.pg_timezone_names where name=zone) then raise exception 'Valid local time and timezone required' using errcode='22023';end if;
    due_time:=(p_input->>'local_time')::timestamp;
    select * into strict slot from private.marketing_delivery_slot(p_org,p_project,p_kind,p_card);
    if slot.day is null or slot.day is distinct from ((due_time at time zone zone) at time zone slot.zone)::date then raise exception 'Choose a time on the calendar entry date, or change the entry date first' using errcode='22023';end if;
    if (due_time at time zone zone) at time zone zone is distinct from due_time then raise exception 'Local time is skipped by a clock change' using errcode='22023';end if;
    if nullif(p_input->>'creative_link_id','') is not null then
      select * into link from private.marketing_creative_work_links where id=(p_input->>'creative_link_id')::uuid and organization_id=p_org and project_id=p_project and target_kind=p_kind and target_id=p_card;
      if not found then raise exception 'Select a creative already linked to this entry' using errcode='22023';end if;
    end if;
    if selected_mode='automatic' or (selected_mode='review' and p_input->>'page_id' is not null) then
      if slot.can_publish is not true then raise exception 'Activate Marketing for this project and use an open campaign before scheduling' using errcode='22023';end if;
      select * into account from private.marketing_facebook_publish_accounts where project_id=p_project and organization_id=p_org and page_id=p_input->>'page_id';
      if not found then raise exception 'Authorize a Facebook Page first' using errcode='22023';end if;
      if link.id is not null and private.marketing_delivery_photo(p_org,p_project,p_kind,p_card,link.id,auth.uid()) is null then raise exception 'Facebook photo delivery needs a retained PNG or JPEG you own' using errcode='22023';end if;
      if nullif(trim(p_input->>'caption'),'') is null and link.id is null then raise exception 'Add a caption or photo' using errcode='22023';end if;
      target:='Facebook · '||account.page_name;
    end if;
    insert into private.marketing_destination_deliveries(id,organization_id,project_id,engagement_id,record_kind,record_id,destination,mode,caption,creative_link_id,facebook_page_id,due_at,timezone,approved_by)
      values(p_id,p_org,p_project,(card->>'engagement_id')::uuid,p_kind,p_card,target,selected_mode,coalesce(p_input->>'caption',''),link.id,account.page_id,due_time at time zone zone,zone,auth.uid())
      on conflict(id) do update set destination=excluded.destination,mode=excluded.mode,caption=excluded.caption,creative_link_id=excluded.creative_link_id,
         facebook_page_id=excluded.facebook_page_id,due_at=excluded.due_at,timezone=excluded.timezone,approved_by=excluded.approved_by,revision=marketing_destination_deliveries.revision+1,updated_at=now()
      where marketing_destination_deliveries.revision=p_revision and marketing_destination_deliveries.project_id=p_project and marketing_destination_deliveries.record_id=p_card
      returning * into current_row;
    if current_row.id is null then raise exception 'Delivery changed' using errcode='40001';end if;
  else raise exception 'Invalid delivery action' using errcode='22023';end if;
  insert into private.marketing_calendar_requests values(p_request,p_org,p_project,auth.uid(),payload,to_jsonb(current_row)-'attempt_id',now());
  return to_jsonb(current_row)-'attempt_id';
end;$$;

-- The provider secret only crosses the service boundary, after the signed-in actor was verified.
create function public.set_marketing_facebook_account(p_org uuid,p_project uuid,p_actor uuid,p_page text,p_name text,p_cipher text,p_iv text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if private.n1c_require_scope(p_org,p_project,p_actor) not in ('system_owner','operations_admin','executive') then raise insufficient_privilege;end if;
  if p_page is null then delete from private.marketing_facebook_publish_accounts where organization_id=p_org and project_id=p_project;return;end if;
  if nullif(trim(p_name),'') is null or nullif(p_cipher,'') is null or nullif(p_iv,'') is null then raise exception 'Incomplete publishing connection';end if;
  insert into private.marketing_facebook_publish_accounts(organization_id,project_id,page_id,page_name,ciphertext,iv,connected_by)
    values(p_org,p_project,p_page,left(p_name,120),p_cipher,p_iv,p_actor)
    on conflict(project_id) do update set page_id=excluded.page_id,page_name=excluded.page_name,ciphertext=excluded.ciphertext,iv=excluded.iv,connected_by=p_actor,connected_at=now();
end;$$;

create function public.begin_marketing_facebook_delivery(p_org uuid,p_project uuid,p_kind text,p_card uuid,p_id uuid,p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d private.marketing_destination_deliveries; activity jsonb; slot record;
begin
  activity:=public.marketing_activity_card_state(p_org,p_project,p_kind,p_card);
  if activity is null then raise insufficient_privilege;end if;
  perform private.marketing_calendar_access(p_org,p_project,(activity->>'engagement_id')::uuid,true);
  perform private.work_asset_card(p_org,p_project,p_kind,p_card,true);
  select * into strict d from private.marketing_destination_deliveries where id=p_id and organization_id=p_org and project_id=p_project and record_id=p_card and record_kind=p_kind for update;
  if d.mode not in ('automatic','review') or d.facebook_page_id is null or d.approved_by<>auth.uid() then raise insufficient_privilege;end if;
  if d.state<>'planned' then return jsonb_build_object('state',d.state);end if;
  select * into strict slot from private.marketing_delivery_slot(p_org,p_project,p_kind,p_card);
  if slot.can_publish is not true or slot.day is distinct from (d.due_at at time zone slot.zone)::date then raise exception 'Review the current calendar date, service and campaign before publishing' using errcode='22023';end if;
  if d.revision<>p_revision then raise exception 'Review the current revision' using errcode='40001';end if;
  if d.mode='automatic' and (d.due_at<now()+interval '10 minutes' or d.due_at>now()+interval '75 days') then raise exception 'Choose a Facebook time between 10 minutes and 75 days from now' using errcode='22023';end if;
  if d.mode='review' and (d.due_at at time zone d.timezone)::date>(now() at time zone d.timezone)::date then raise exception 'Review this delivery on its planned day' using errcode='22023';end if;
  if not exists(select from private.marketing_facebook_publish_accounts where organization_id=p_org and project_id=p_project and page_id=d.facebook_page_id) then raise exception 'The connected Page changed' using errcode='22023';end if;
  update private.marketing_destination_deliveries set state='sending',attempt_id=gen_random_uuid(),revision=revision+1,updated_at=now() where id=p_id returning * into d;
  return jsonb_build_object('state','reserved','claim',d.attempt_id);
end;$$;

create function public.marketing_facebook_dispatch_context(p_org uuid,p_project uuid,p_id uuid,p_claim uuid,p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d private.marketing_destination_deliveries; ac private.marketing_facebook_publish_accounts; output jsonb;
begin
  perform private.n1c_require_scope(p_org,p_project,p_actor);
  select * into strict d from private.marketing_destination_deliveries where id=p_id and project_id=p_project and organization_id=p_org and attempt_id=p_claim and approved_by=p_actor and state='sending';
  if not exists(select from private.marketing_delivery_slot(p_org,p_project,d.record_kind,d.record_id) s where s.can_publish and s.day=(d.due_at at time zone s.zone)::date) then raise insufficient_privilege;end if;
  select * into strict ac from private.marketing_facebook_publish_accounts where organization_id=p_org and project_id=p_project and page_id=d.facebook_page_id;
  if d.creative_link_id is not null then
    output:=private.marketing_delivery_photo(p_org,p_project,d.record_kind,d.record_id,d.creative_link_id,p_actor);
    if output is null then raise exception 'The approved photo is unavailable';end if;
  end if;
  return jsonb_build_object('caption',d.caption,'due_at',d.due_at,'mode',d.mode,'page_id',ac.page_id,'ciphertext',ac.ciphertext,'iv',ac.iv,'image',output);
end;$$;

create function public.finish_marketing_facebook_delivery(p_id uuid,p_claim uuid,p_state text,p_remote_id text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_state not in ('scheduled','submitted','planned','unknown') or (p_state in ('scheduled','submitted') and coalesce(p_remote_id,'')!~'^[0-9_]{1,100}$') then raise exception 'Invalid provider result';end if;
  update private.marketing_destination_deliveries set state=p_state,remote_id=p_remote_id,revision=revision+1,updated_at=now()
    where id=p_id and attempt_id=p_claim and state='sending';
  if not found then raise exception 'Delivery claim changed';end if;
end;$$;

create function public.marketing_facebook_result_context(p_org uuid,p_project uuid,p_kind text,p_card uuid,p_id uuid,p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare context jsonb;
begin
  perform private.n1c_require_scope(p_org,p_project,p_actor);
  select jsonb_build_object('remote_id',d.remote_id,'page_id',a.page_id,'ciphertext',a.ciphertext,'iv',a.iv) into strict context
    from private.marketing_destination_deliveries d join private.marketing_facebook_publish_accounts a on a.organization_id=d.organization_id and a.project_id=d.project_id and a.page_id=d.facebook_page_id
    where d.id=p_id and d.organization_id=p_org and d.project_id=p_project and d.record_kind=p_kind and d.record_id=p_card and d.state in ('scheduled','submitted');
  return context;
end;$$;
create function public.verify_marketing_facebook_result(p_id uuid,p_remote_id text,p_url text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if coalesce(p_url,'')!~'^https://([a-zA-Z0-9-]+\.)*facebook\.com/[^[:space:]]+' then raise exception 'Verified Facebook permalink required';end if;
  update private.marketing_destination_deliveries set state='delivered',result_url=p_url,delivered_at=now(),updated_at=now(),revision=revision+1
    where id=p_id and remote_id=p_remote_id and state in ('scheduled','submitted');
end;$$;
revoke all on function public.marketing_facebook_result_context(uuid,uuid,text,uuid,uuid,uuid),public.verify_marketing_facebook_result(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.marketing_facebook_result_context(uuid,uuid,text,uuid,uuid,uuid),public.verify_marketing_facebook_result(uuid,text,text) to service_role;

revoke all on function public.marketing_destination_state(uuid,uuid,text,uuid),public.save_marketing_destination(uuid,uuid,text,uuid,uuid,integer,uuid,jsonb),public.begin_marketing_facebook_delivery(uuid,uuid,text,uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.marketing_destination_state(uuid,uuid,text,uuid),public.save_marketing_destination(uuid,uuid,text,uuid,uuid,integer,uuid,jsonb),public.begin_marketing_facebook_delivery(uuid,uuid,text,uuid,uuid,integer) to authenticated;
revoke all on function public.set_marketing_facebook_account(uuid,uuid,uuid,text,text,text,text),public.marketing_facebook_dispatch_context(uuid,uuid,uuid,uuid,uuid),public.finish_marketing_facebook_delivery(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.set_marketing_facebook_account(uuid,uuid,uuid,text,text,text,text),public.marketing_facebook_dispatch_context(uuid,uuid,uuid,uuid,uuid),public.finish_marketing_facebook_delivery(uuid,uuid,text,text) to service_role;

create function public.calendar_entry_from_marketing_creative(p_org uuid,p_project uuid,p_engagement uuid,p_request uuid,p_source jsonb,p_title text,p_platform text,p_day date,p_campaign uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; saved jsonb;
begin
  if auth.uid() is null or p_request is null or p_day is null or nullif(trim(p_platform),'') is null then raise exception 'Choose a calendar date and platform' using errcode='22023';end if;
  result:=public.apply_marketing_activity_batch(p_org,p_project,p_engagement,p_request,jsonb_build_array(jsonb_build_object(
    'key','creative-'||p_request::text,'title',p_title,'channel','social','platform',p_platform,'publish_date',p_day,'campaign_id',p_campaign,
    'record_kind','engagement_work_item','expected_metadata_version',0)),auth.uid());
  saved:=public.link_marketing_creative_to_work(p_org,p_project,p_request,'engagement_work_item',(result->'rows'->0->>'record_id')::uuid,p_source);
  return saved;
end;$$;
revoke all on function public.calendar_entry_from_marketing_creative(uuid,uuid,uuid,uuid,jsonb,text,text,date,uuid) from public,anon,authenticated,service_role;
grant execute on function public.calendar_entry_from_marketing_creative(uuid,uuid,uuid,uuid,jsonb,text,text,date,uuid) to authenticated;
create function public.marketing_destination_summary(p_org uuid,p_project uuid,p_engagement uuid)
returns table(record_kind text,record_id uuid,total bigint,delivered bigint,scheduled bigint,due_review bigint)
language plpgsql security definer set search_path='' as $$
begin
  perform private.marketing_calendar_access(p_org,p_project,p_engagement,false);
  return query select d.record_kind,d.record_id,count(*),count(*) filter(where d.state='delivered'),
    count(*) filter(where d.state='scheduled'),count(*) filter(where d.state='planned' and d.mode='review' and d.due_at<=now())
    from private.marketing_destination_deliveries d where d.organization_id=p_org and d.project_id=p_project and d.engagement_id=p_engagement
    group by d.record_kind,d.record_id;
end;$$;
revoke all on function public.marketing_destination_summary(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketing_destination_summary(uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
