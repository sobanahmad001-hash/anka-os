begin;
set local lock_timeout='5s';
create table private.marketing_activity_details (
 organization_id uuid not null, project_id uuid not null, engagement_id uuid not null,
 record_kind text not null check(record_kind in ('project_task','engagement_work_item')),record_id uuid not null,
 activity_key text not null, channel text not null check(channel in ('content','social','email')),platform text not null default '',
 draft_deadline date,campaign_id uuid references public.marketing_campaigns(id),revision bigint not null default 1,
 primary key(organization_id,record_kind,record_id),unique(organization_id,project_id,activity_key),
 foreign key(project_id,organization_id) references public.projects(id,organization_id),
 foreign key(engagement_id,organization_id) references public.engagements(id,organization_id)
);
create table private.marketing_calendar_requests (
 request_id uuid primary key,organization_id uuid not null,project_id uuid not null,actor_id uuid not null,
 payload jsonb not null,result jsonb not null,created_at timestamptz not null default now()
);
alter table private.marketing_activity_details enable row level security;
alter table private.marketing_calendar_requests enable row level security;
revoke all on private.marketing_activity_details,private.marketing_calendar_requests from public,anon,authenticated,service_role;
create trigger marketing_calendar_receipt_immutable before update or delete on private.marketing_calendar_requests for each row execute function private.n1b_preserve_receipt();

create function private.marketing_calendar_access(p_org uuid,p_project uuid,p_engagement uuid,p_write boolean,p_actor uuid default auth.uid())
returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.n1c_set_actor(p_actor);
 if auth.uid() is not null then perform private.project_shared_chat_access(p_org,p_project,'marketing');end if;
 if auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 perform private.n1c_require_scope(p_org,p_project,p_actor);
 perform 1 from public.engagements where id=p_engagement and organization_id=p_org and project_id=p_project for share;
 if not found then raise insufficient_privilege;end if;
 if p_write then
  perform 1 from public.organization_memberships where organization_id=p_org and user_id=p_actor and status='active' and member_kind='team'
   and (role in ('system_owner','operations_admin','executive') or department_id='marketing') for share;
  if not found and not private.n1c_can_assign_department(p_org,p_project,'marketing',p_actor) then raise insufficient_privilege;end if;
 end if;
end;$$;

create function public.marketing_activity_state(p_org uuid,p_project uuid,p_engagement uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare editable boolean:=true;rows jsonb;campaigns jsonb;
begin
 perform private.marketing_calendar_access(p_org,p_project,p_engagement,false);
 begin perform private.marketing_calendar_access(p_org,p_project,p_engagement,true);exception when insufficient_privilege then editable:=false;end;
 select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) into rows from (
  select 'engagement_work_item'::text record_kind,w.id record_id,w.title,w.row_version,w.status,w.due_date publish_date,
   coalesce(d.activity_key,'') key,coalesce(d.channel,'') channel,coalesce(d.platform,'') platform,d.draft_deadline,d.campaign_id,coalesce(d.revision,0) metadata_version
  from public.work_items w left join private.marketing_activity_details d on d.organization_id=w.organization_id and d.record_kind='engagement_work_item' and d.record_id=w.id
  where w.organization_id=p_org and w.project_id=p_project and w.engagement_id=p_engagement and w.department_id='marketing' and w.deleted_at is null
  union all
  select 'project_task',t.id,t.title,t.row_version,t.status,t.due_date,coalesce(d.activity_key,''),coalesce(d.channel,''),coalesce(d.platform,''),d.draft_deadline,d.campaign_id,coalesce(d.revision,0)
  from public.tasks t left join private.marketing_activity_details d on d.organization_id=t.organization_id and d.record_kind='project_task' and d.record_id=t.id
  where t.organization_id=p_org and t.project_id=p_project and t.department_id='marketing' and t.archived_at is null
 )r;
 select coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object('closed_at',case when c.status in ('completed','cancelled') then c.updated_at end)),'[]'::jsonb) into campaigns
 from public.marketing_campaigns c where organization_id=p_org and engagement_id=p_engagement;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'engagement_id',p_engagement,'can_write',editable,'activities',rows,'campaigns',campaigns);
end;$$;

create function public.apply_marketing_activity_batch(p_org uuid,p_project uuid,p_engagement uuid,p_request uuid,p_rows jsonb,p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare payload jsonb;prior private.marketing_calendar_requests;row jsonb;meta private.marketing_activity_details;w public.work_items;t public.tasks;
 result jsonb:='[]';id uuid;kind text;publish date;deadline date;campaign uuid;key text;new_record boolean;
begin
 perform private.marketing_calendar_access(p_org,p_project,p_engagement,true,p_actor);
 if p_request is null or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>100000 then raise exception 'Bounded reviewed activity batch required';end if;
 payload:=jsonb_build_object('engagement_id',p_engagement,'rows',p_rows);
 perform pg_advisory_xact_lock(hashtextextended('marketing-calendar:'||p_org::text||p_project::text,0));
 select * into prior from private.marketing_calendar_requests where request_id=p_request;
 if found then
  if prior.organization_id<>p_org or prior.project_id<>p_project or prior.actor_id<>p_actor or prior.payload<>payload then raise exception 'Original request differs';end if;
  for row in select value from jsonb_array_elements(prior.result->'rows') loop
   if row->>'record_kind'='engagement_work_item' then
    perform 1 from public.work_items x where x.id=(row->>'record_id')::uuid and x.organization_id=p_org and x.project_id=p_project and x.deleted_at is null and (private.n1c_can_assign_department(p_org,p_project,'marketing',p_actor) or x.created_by=p_actor or x.assignee_id=p_actor) for share;
   else
    perform 1 from public.tasks x where x.id=(row->>'record_id')::uuid and x.organization_id=p_org and x.project_id=p_project and x.archived_at is null and (private.n1c_can_assign_department(p_org,p_project,'marketing',p_actor) or x.user_id=p_actor or x.assigned_to=p_actor) for share;
   end if;
   if not found then raise insufficient_privilege;end if;
  end loop;
  return prior.result;
 end if;
 if (select count(distinct coalesce(nullif(x->>'record_id',''),x->>'key')) from jsonb_array_elements(p_rows)x)<>jsonb_array_length(p_rows) then raise exception 'Distinct activity identities required';end if;
 for row in select value from jsonb_array_elements(p_rows) loop
  if row-array['key','title','channel','platform','publish_date','draft_deadline','campaign_id','record_kind','record_id','expected_version','expected_metadata_version']<>'{}'::jsonb
   or length(btrim(coalesce(row->>'title',''))) not between 1 and 200 or coalesce(row->>'channel','') not in ('content','social','email')
   or length(coalesce(row->>'platform',''))>80 or (row->>'channel'='social' and btrim(coalesce(row->>'platform',''))='') then raise exception 'Invalid activity';end if;
  publish:=nullif(row->>'publish_date','')::date;deadline:=nullif(row->>'draft_deadline','')::date;campaign:=nullif(row->>'campaign_id','')::uuid;
  if deadline>publish then raise exception 'Draft deadline follows publication date';end if;
  if campaign is not null then
   perform 1 from public.marketing_campaigns c where c.id=campaign and c.organization_id=p_org and c.engagement_id=p_engagement and c.status not in ('completed','cancelled') for share;
   if not found then raise exception 'Campaign unavailable or closed';end if;
  end if;
  id:=nullif(row->>'record_id','')::uuid;kind:=coalesce(nullif(row->>'record_kind',''),'engagement_work_item');key:=nullif(row->>'key','');
  if key is null and id is not null then key:=kind||':'||id::text;end if;
  if coalesce(key,'')!~'^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$' or kind not in ('project_task','engagement_work_item') then raise exception 'Stable activity identity required';end if;
  select * into meta from private.marketing_activity_details where organization_id=p_org and project_id=p_project and activity_key=key;
  if found and (id is null or id<>meta.record_id or kind<>meta.record_kind) then raise exception 'Activity already exists; refresh and review the existing card' using errcode='40001';end if;
  new_record:=id is null;
  if new_record then
   if kind<>'engagement_work_item' then raise exception 'New activities use canonical Work items';end if;
   w:=public.save_work_item(p_work_item_id=>null,p_engagement_id=>p_engagement,p_title=>btrim(row->>'title'),p_description=>'Created from reviewed Marketing calendar batch.',p_work_item_type=>'task',p_priority=>'medium',p_status=>'not_started',p_assignee_id=>null,p_department_id=>'marketing',p_linked_artifact_id=>null,p_linked_artifact_version_id=>null,p_linked_engagement_stage_instance_id=>null,p_start_date=>null,p_due_date=>publish,p_position=>0,p_parent_work_item_id=>null,p_actor_id=>p_actor,p_created_via=>'manual');
   id:=w.id;
  elsif kind='engagement_work_item' then
   select x.* into w from public.work_items x where x.id=(row->>'record_id')::uuid and x.organization_id=p_org and x.project_id=p_project and x.engagement_id=p_engagement and x.department_id='marketing' and x.deleted_at is null for update;
   if not found then raise insufficient_privilege;end if;
   if w.row_version is distinct from (row->>'expected_version')::bigint then raise exception 'Card changed; refresh before confirming' using errcode='40001';end if;
   if w.status in ('done','completed','cancelled') then raise exception 'Completed activity is retained read-only';end if;
   if w.due_date is distinct from publish and publish is not null then
    perform public.schedule_marketing_calendar_entry(p_org,p_project,p_engagement,gen_random_uuid(),kind,w.id,w.row_version,case when w.start_date<=publish then w.start_date end,publish,p_actor);
    select * into w from public.work_items x where x.id=(row->>'record_id')::uuid;
   elsif w.due_date is distinct from publish then raise exception 'Use the Work card to remove a schedule';end if;
   w:=public.save_work_item(w.id,w.engagement_id,btrim(row->>'title'),w.description,w.work_item_type,w.priority,w.status,w.assignee_id,w.department_id,w.linked_artifact_id,w.linked_artifact_version_id,w.linked_engagement_stage_instance_id,w.start_date,w.due_date,w.position,w.parent_work_item_id,p_actor,w.created_via);
  else
   select x.* into t from public.tasks x where x.id=(row->>'record_id')::uuid and x.organization_id=p_org and x.project_id=p_project and x.department_id='marketing' and x.archived_at is null for update;
   if not found then raise insufficient_privilege;end if;
   if t.row_version is distinct from (row->>'expected_version')::bigint then raise exception 'Card changed; refresh before confirming' using errcode='40001';end if;
   if (private.n1c_can_assign_department(p_org,p_project,'marketing',p_actor) or t.user_id=p_actor or t.assigned_to=p_actor) is not true then raise insufficient_privilege;end if;
   if t.due_date is distinct from publish then perform public.schedule_marketing_calendar_entry(p_org,p_project,p_engagement,gen_random_uuid(),kind,t.id,t.row_version,null,publish,p_actor);end if;
   if btrim(row->>'title')<>t.title then update public.tasks set title=btrim(row->>'title') where tasks.id=t.id;end if;
  end if;
  select d.* into meta from private.marketing_activity_details d where d.organization_id=p_org and d.record_kind=kind and d.record_id=id for update;
  if coalesce(meta.revision,0) is distinct from coalesce((row->>'expected_metadata_version')::bigint,0) then raise exception 'Calendar details changed; refresh' using errcode='40001';end if;
  if meta.activity_key is not null and meta.activity_key<>key then raise exception 'Keep the original activity key';end if;
  insert into private.marketing_activity_details(organization_id,project_id,engagement_id,record_kind,record_id,activity_key,channel,platform,draft_deadline,campaign_id)
  values(p_org,p_project,p_engagement,kind,id,key,row->>'channel',coalesce(row->>'platform',''),deadline,campaign)
  on conflict(organization_id,record_kind,record_id) do update set channel=excluded.channel,platform=excluded.platform,draft_deadline=excluded.draft_deadline,campaign_id=excluded.campaign_id,revision=marketing_activity_details.revision+1;
  result:=result||jsonb_build_array(jsonb_build_object('record_kind',kind,'record_id',id,'created',new_record));
 end loop;
 result:=jsonb_build_object('request_id',p_request,'organization_id',p_org,'project_id',p_project,'rows',result);
 insert into private.marketing_calendar_requests values(p_request,p_org,p_project,p_actor,payload,result,now());
 return result;
end;$$;

create function public.save_marketing_calendar_campaign(p_org uuid,p_project uuid,p_engagement uuid,p_request uuid,p_input jsonb,p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.engagements;c public.marketing_campaigns;prior private.marketing_calendar_requests;payload jsonb;result jsonb;
begin
 perform private.marketing_calendar_access(p_org,p_project,p_engagement,true,p_actor);
 if p_request is null or p_input-array['id','name','starts_on','ends_on','status','expected_updated_at']<>'{}'::jsonb or length(btrim(coalesce(p_input->>'name',''))) not between 1 and 180 or coalesce(p_input->>'status','') not in ('planned','active','completed') then raise exception 'Reviewed campaign required';end if;
 payload:=jsonb_build_object('campaign',p_input,'engagement_id',p_engagement);
 perform pg_advisory_xact_lock(hashtextextended('marketing-calendar:'||p_org::text||p_project::text,0));
 select * into prior from private.marketing_calendar_requests where request_id=p_request;
 if found then
  if prior.organization_id<>p_org or prior.project_id<>p_project or prior.actor_id<>p_actor or prior.payload<>payload then raise exception 'Original request differs';end if;
  return prior.result;
 end if;
 select * into strict e from public.engagements where id=p_engagement;
 if nullif(p_input->>'id','') is null then
  insert into public.marketing_campaigns(organization_id,engagement_id,brand_id,name,planned_channels,starts_on,ends_on,status,created_by,updated_by)
  values(p_org,p_engagement,e.brand_id,btrim(p_input->>'name'),array['content','social','email'],nullif(p_input->>'starts_on','')::date,nullif(p_input->>'ends_on','')::date,p_input->>'status',p_actor,p_actor) returning * into c;
 else
  select * into c from public.marketing_campaigns where id=(p_input->>'id')::uuid and organization_id=p_org and engagement_id=p_engagement for update;
  if not found then raise insufficient_privilege;end if;
  if c.updated_at is distinct from (p_input->>'expected_updated_at')::timestamptz then raise exception 'Campaign changed; refresh' using errcode='40001';end if;
  update public.marketing_campaigns set name=btrim(p_input->>'name'),starts_on=nullif(p_input->>'starts_on','')::date,ends_on=nullif(p_input->>'ends_on','')::date,status=p_input->>'status',updated_by=p_actor where id=c.id returning * into c;
 end if;
 result:=jsonb_build_object('request_id',p_request,'organization_id',p_org,'project_id',p_project,'campaign',to_jsonb(c));
 insert into private.marketing_calendar_requests values(p_request,p_org,p_project,p_actor,payload,result,now());
 return result;
end;$$;
create function public.marketing_activity_card_state(p_org uuid,p_project uuid,p_kind text,p_card uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare detail private.marketing_activity_details;campaign_name text;
begin
 perform private.project_shared_chat_access(p_org,p_project,'marketing');
 perform private.work_asset_card(p_org,p_project,p_kind,p_card,false);
 select * into detail from private.marketing_activity_details where organization_id=p_org and project_id=p_project and record_kind=p_kind and record_id=p_card;
 if not found then return null;end if;
 select name into campaign_name from public.marketing_campaigns where id=detail.campaign_id;
 return to_jsonb(detail)||jsonb_build_object('campaign_name',campaign_name);
end;$$;
revoke all on function public.marketing_activity_card_state(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketing_activity_card_state(uuid,uuid,text,uuid) to authenticated;
revoke all on function private.marketing_calendar_access(uuid,uuid,uuid,boolean,uuid) from public,anon,authenticated,service_role;
revoke all on function public.marketing_activity_state(uuid,uuid,uuid),public.apply_marketing_activity_batch(uuid,uuid,uuid,uuid,jsonb,uuid),public.save_marketing_calendar_campaign(uuid,uuid,uuid,uuid,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketing_activity_state(uuid,uuid,uuid) to authenticated;
grant execute on function public.apply_marketing_activity_batch(uuid,uuid,uuid,uuid,jsonb,uuid),public.save_marketing_calendar_campaign(uuid,uuid,uuid,uuid,jsonb,uuid) to service_role;
notify pgrst,'reload schema';
commit;
