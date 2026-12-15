begin;
set local lock_timeout='5s';
-- Source cards keep their original identity. One lock per source orders copy, design and review.
create table private.team_work_plan (
 project_id uuid not null references public.projects(id) on delete cascade,
 source_kind text not null, source_id uuid not null, assignee uuid, due date, priority text,
 primary key(project_id,source_kind,source_id)
);
create table private.team_review_events (
 request_id uuid primary key, project_id uuid not null references public.projects(id) on delete cascade,
 source_kind text not null, source_id uuid not null,
 copy_version uuid not null references private.work_content_versions(id),
 design_version uuid references public.deliverable_versions(id), actor uuid not null,
 action text not null, reason text, assigned_designer uuid, created_at timestamptz not null default now()
);
create index team_review_source on private.team_review_events(project_id,source_kind,source_id,created_at);
alter table private.team_work_plan enable row level security;
alter table private.team_review_events enable row level security;
revoke all on private.team_work_plan,private.team_review_events from public,anon,authenticated,anka_design_only;
alter table private.project_work_briefs
 add column copy_approved_version uuid references private.work_content_versions(id),
 add column approved_design_version uuid references public.deliverable_versions(id),
 add column change_target text check(change_target in ('copy','design')),
 add column change_assignee uuid,
 add column change_reason text;

-- Reuse the existing website receipt, including checksum validation. An unapproved
-- team version must not silently fall back to an older page receipt.
create or replace function public.website_page_content_state(p_org uuid,p_project uuid,p_page uuid,p_version uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare approvals jsonb; team private.project_work_briefs;
begin
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.work_asset_card(p_org,p_project,'page',p_page,false);
 select * into team from private.project_work_briefs where project_id=p_project and source_kind='page' and source_id=p_page;
 select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) into approvals from (
 select distinct on(v.id) v.id as version_id,v.title,v.version,m.id as approval_id,m.created_at as approved_at
 from private.work_content_versions v join private.work_asset_pins pin on pin.project_id=v.project_id and pin.asset_kind='content' and pin.asset_id=v.id and pin.card_kind='page' and pin.card_id=p_page
 join private.project_shared_chat_messages m on m.project_id=v.project_id and m.organization_id=p_org and m.channel='website' and m.role='user' and m.evidence->>'action'='website_content_approval' and m.evidence->>'page_id'=p_page::text and m.evidence->>'version_id'=v.id::text
 and m.evidence->>'checksum'=encode(extensions.digest(v.body,'sha256'),'hex')
 where v.project_id=p_project
 and (team.version_id is null or (v.id=team.version_id and team.copy_approved_version=v.id)) order by v.id,m.created_at desc,m.id desc
 )a;
 return jsonb_build_object('team_copy_version_id',team.version_id,'team_design',private.team_figma_selection(team),'approved',approvals,'selected_approval',(select a from jsonb_array_elements(approvals)a where a->>'version_id'=p_version::text),'can_approve',coalesce(team.ready,true) and ((team.version_id is not null and private.team_manager_allowed(p_org,p_project,auth.uid()))
 or exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid())));
end;$$;
create or replace function public.approve_website_page_content(p_org uuid,p_project uuid,p_page uuid,p_version uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v private.work_content_versions; receipt private.project_shared_chat_messages; payload jsonb; team private.project_work_briefs;
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or not exists(
   select from public.projects where id=p_project and organization_id=p_org and archived_at is null
 ) then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,'page',p_page),0));
 select * into team from private.project_work_briefs where project_id=p_project and source_kind='page' and source_id=p_page;
 if team.version_id is not null and (not team.ready or team.version_id is distinct from p_version) then
   raise exception 'Reopen the submitted team copy.' using errcode='40001';
 end if;
 if team.version_id is not null and private.team_manager_allowed(p_org,p_project,auth.uid()) is true then
   if not exists(select from private.website_inventory_rows(p_org,p_project) r where r->>'id'=p_page::text) then raise insufficient_privilege; end if;
 else
   perform private.project_shared_chat_access(p_org,p_project,'website');
   perform private.website_write_authorized(p_org,p_project);
   perform private.work_asset_card(p_org,p_project,'page',p_page,true);
   if not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid()) then raise insufficient_privilege; end if;
 end if;
 if p_request is null then raise exception 'Original request required'; end if;
 select * into strict v from private.work_content_versions where id=p_version and project_id=p_project;
 if not exists(select from private.work_asset_pins where project_id=p_project and card_kind='page' and card_id=p_page and asset_kind='content' and asset_id=p_version) then raise exception 'Select a draft attached to this page'; end if;
 payload:=jsonb_build_object('action','website_content_approval','page_id',p_page,'version_id',p_version,'checksum',encode(extensions.digest(v.body,'sha256'),'hex'),'title',v.title);
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,824));
 select * into receipt from private.project_shared_chat_messages where id=p_request;
 if found then
  if receipt.organization_id<>p_org or receipt.project_id<>p_project or receipt.author_id<>auth.uid() or receipt.evidence is distinct from payload then raise exception 'Original approval request differs'; end if;
  return to_jsonb(receipt);
 end if;
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence)
 values(p_request,p_org,p_project,'website',auth.uid(),'Approved exact page Content version '||p_version::text||' for Page design. No publication approval.','user',payload) returning * into receipt;
 update private.project_work_briefs set copy_approved_version=p_version,
   approved_version=case when not (detail->>'needs_design')::boolean then p_version else approved_version end,
   approved_by=case when not (detail->>'needs_design')::boolean then auth.uid() else approved_by end
 where project_id=p_project and source_kind='page' and source_id=p_page and version_id=p_version;
 return to_jsonb(receipt);
end;$$;

-- A version must be saved against the brief that was open on the designer's screen.
-- The former trigger picked whichever copy happened to be current at insert time.
drop trigger bind_team_design_input on private.design_card_versions;
drop function private.bind_team_design_input();
alter function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text) set schema private;
alter function private.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text) rename to design_card_frames;
revoke all on function private.design_card_frames(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text) from public,anon,authenticated,anka_design_only;
create function public.design_card_workspace(p_project uuid,p_kind text,p_card uuid,p_action text default 'read',
 p_request uuid default null,p_previous uuid default null,p_note text default '',p_figma text default '',
 p_digest text default null,p_filename text default null,p_keep_file boolean default false,p_reviewer uuid default null,
 p_desktop text default null,p_mobile text default null,p_copy uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare src private.design_assignment_sources; brief private.project_work_briefs; result jsonb; v uuid;
begin
 if auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null
   or not exists(select from private.design_card_assignment(p_project,p_kind,p_card)) then raise insufficient_privilege; end if;
 if p_kind='project_task' then
   select * into src from private.design_assignment_sources where project_id=p_project and task_id=p_card;
 end if;
 if src.task_id is not null then
   perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,src.source_kind,src.source_id),0));
   select * into brief from private.project_work_briefs where project_id=p_project and source_kind=src.source_kind and source_id=src.source_id;
 end if;
 if p_action in ('save','submit') then
   if brief.version_id is distinct from p_copy or (brief.version_id is not null and
     (not brief.ready or not (brief.detail->>'needs_design')::boolean or
     (src.source_kind='page' and brief.copy_approved_version is distinct from p_copy))) then
     raise exception 'Copy changed or is awaiting approval. Reopen the assignment.' using errcode='40001';
   end if;
   if p_action='submit' and p_copy is not null and not exists(
     select from private.project_team_design_inputs where design_version=p_previous and copy_version=p_copy
   ) then raise exception 'Save a new design for this copy first.' using errcode='40001'; end if;
 end if;
 result:=private.design_card_frames(p_project,p_kind,p_card,p_action,p_request,p_previous,p_note,p_figma,
    p_digest,p_filename,p_keep_file,p_reviewer,p_desktop,p_mobile);
 if brief.version_id is null then return result; end if;
 if p_action='read' then
   if not brief.ready or not (brief.detail->>'needs_design')::boolean then
     return result||jsonb_build_object('brief_blocked',true);
   end if;
   return result||jsonb_build_object('brief',(
     select jsonb_build_object('copy',v.body,'version',v.id,'number',v.version,'detail',brief.detail,
       'approved',brief.copy_approved_version=v.id,'reason',brief.change_reason,'kind',src.source_kind,'source',src.source_id,
       'matches',exists(select from private.project_team_design_inputs i where i.design_version=(result#>>'{version,id}')::uuid and i.copy_version=v.id))
     from private.work_content_versions v where v.id=brief.version_id
   ));
 elsif p_action='save' then
   v:=(result->>'saved')::uuid;
   insert into private.project_team_design_inputs values(v,p_copy) on conflict do nothing;
   if not found then
     if not exists(select from private.project_team_design_inputs where design_version=v and copy_version=p_copy) then
       raise exception 'Conflicting design copy version.' using errcode='40001';
     end if;
     return result;
   end if;
   update private.project_work_briefs set approved_version=null,approved_by=null,approved_design_version=null
     where project_id=p_project and source_kind=src.source_kind and source_id=src.source_id;
 elsif p_action='submit' then
   update private.project_work_briefs set change_reason=null,change_target=null,change_assignee=null
     where project_id=p_project and source_kind=src.source_kind and source_id=src.source_id and change_target='design';
 end if;
 return result;
end;$$;
revoke all on function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text,uuid) to anka_design_only;

create or replace function public.project_role_work(p_project uuid,p_action text default 'list',p_kind text default null,p_source uuid default null,
 p_request uuid default null,p_previous uuid default null,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid; actor uuid:=auth.uid(); manager boolean:=false; lanes text[]; can_write boolean; brief private.project_work_briefs;
 prior private.work_content_versions; label text; ready boolean; design jsonb; task uuid; assigned uuid; candidates jsonb; planned uuid; chosen uuid; requires_design boolean;
 reason text; seen uuid; previous_event private.team_review_events; target text;
begin
 select p.organization_id into strict org from public.projects p join public.organizations o on o.id=p.organization_id and o.status='active' where p.id=p_project and p.archived_at is null;
 if actor is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 manager:=private.team_manager_allowed(org,p_project,actor) is true;
 if auth.role()='authenticated' then
  if not manager then raise insufficient_privilege;end if;
  lanes:=array['content','marketing'];
 elsif auth.role()='anka_design_only' then
  select r.lanes into lanes from public.my_project_work_roles() r where r.project_id=p_project;
  if lanes is null then raise insufficient_privilege;end if;
 else raise insufficient_privilege;end if;
 if p_action='design_briefs' then
  if not ('design'=any(lanes)) then raise insufficient_privilege;end if;
  return coalesce((select jsonb_agg(jsonb_build_object('kind',b.source_kind,'id',b.source_id,'title',v.title,'copy',v.body,'detail',b.detail,'task',s.task_id) order by v.title)
   from private.project_work_briefs b join private.work_content_versions v on v.id=b.version_id left join private.design_assignment_sources s
   on s.project_id=b.project_id and s.source_kind=b.source_kind and s.source_id=b.source_id
   where b.project_id=p_project and exists(select from private.design_card_assignment(p_project,'project_task',s.task_id)) and b.ready and (b.detail->>'needs_design')::boolean),'[]');
 end if;
 if not (lanes && array['content','marketing']) then raise insufficient_privilege;end if;
 if p_action='list' then
  return coalesce((select jsonb_agg(jsonb_build_object('kind',s.kind,'id',s.id,'title',s.label,'status',case
   when b.change_target is not null then 'Changes requested' when b.approved_version=b.version_id then 'Reviewed' when b.ready and (b.detail->>'needs_design')::boolean then 'In design'
   when b.ready then 'Ready for review' when b.version_id is not null then 'Writing' else 'Open' end) order by s.kind,s.label,s.id)
   from private.project_work_sources(org,p_project,'content'=any(lanes),'marketing'=any(lanes)) s left join private.project_work_briefs b
   on b.project_id=p_project and b.source_kind=s.kind and b.source_id=s.id),'[]');
 end if;
 if p_action='calendar' then
  if not ('marketing'=any(lanes)) or p_request is null then raise insufficient_privilege;end if;
  if length(btrim(coalesce(p_input->>'title',''))) not between 1 and 240 or coalesce(p_input->>'channel','') not in ('social','email','content')
   or coalesce(p_input->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Add a title, channel and date.';end if;
  perform 1 from public.engagements e where e.project_id=p_project and e.organization_id=org and e.id=(p_input->>'engagement')::uuid;
  if not found then raise exception 'Choose an engagement for this calendar.';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,534));
  if exists(select from public.tasks where id=p_request) then
   if not exists(select from public.tasks t join private.marketing_activity_details d on d.record_id=t.id and d.record_kind='project_task'
    where t.id=p_request and t.project_id=p_project and t.created_by=actor and t.due_date=(p_input->>'date')::date and t.title=btrim(p_input->>'title') and d.channel=p_input->>'channel' and d.engagement_id=(p_input->>'engagement')::uuid)
    then raise exception 'Conflicting calendar request';end if;
  else
   insert into public.tasks(id,organization_id,project_id,user_id,created_by,department_id,title,status,due_date)
   values(p_request,org,p_project,actor,actor,'marketing',btrim(p_input->>'title'),'ready',(p_input->>'date')::date);
   insert into private.marketing_activity_details(organization_id,project_id,engagement_id,record_kind,record_id,activity_key,channel)
   values(org,p_project,(p_input->>'engagement')::uuid,'project_task',p_request,'team:'||p_request,p_input->>'channel');
  end if;
  return to_jsonb(p_request);
 end if;
 if p_action='engagements' and 'marketing'=any(lanes) then
  return coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',coalesce(to_jsonb(e)->>'title',to_jsonb(e)->>'name',e.id::text)) order by e.id) from public.engagements e where e.project_id=p_project and e.organization_id=org),'[]');
 end if;
 select s.label into strict label from private.project_work_sources(org,p_project,'content'=any(lanes),'marketing'=any(lanes)) s where s.kind=p_kind and s.id=p_source;
 perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,p_kind,p_source),0));
 select * into brief from private.project_work_briefs where project_id=p_project and source_kind=p_kind and source_id=p_source;
 select * into prior from private.work_content_versions where id=brief.version_id;
 select jsonb_build_object('id',v.id,'status',v.review_status,'figma',v.preview_metadata->>'preview_url','desktop',fp.desktop_url,'mobile',fp.mobile_url,
  'number',v.version_number,'state',v.state_version,'note',v.change_summary,'file_path',case when manager and f.storage_bucket='work-card-files' then f.storage_path end,'filename',f.file_name,'copy',i.copy_version) into design
 from private.design_assignment_sources s join private.design_card_versions d on d.project_id=s.project_id and d.card_kind='project_task' and d.card_id=s.task_id
 join public.deliverable_versions v on v.id=d.version_id left join private.project_team_design_inputs i on i.design_version=v.id
 left join private.design_page_frame_pairs fp on fp.version_id=v.id left join public.files f on f.id=v.file_id and f.project_id=p_project and f.archived_at is null
 where s.project_id=p_project and s.source_kind=p_kind and s.source_id=p_source order by v.version_number desc limit 1;
 can_write:='content'=any(lanes);
 select a.task_id,t.assigned_to into task,assigned from private.design_assignment_sources a
 join public.tasks t on t.id=a.task_id and t.project_id=p_project and t.archived_at is null
 where a.project_id=p_project and a.source_kind=p_kind and a.source_id=p_source;
 select assignee into planned from private.team_work_plan where project_id=p_project and source_kind=p_kind and source_id=p_source;
 can_write:=can_write and (manager or planned is null or planned=actor);
 requires_design:=coalesce((brief.detail->>'needs_design')::boolean,false);
 if manager and p_action in ('assign','read') then
   select coalesce(jsonb_agg(jsonb_build_object('id',g.user_id,'name',coalesce(nullif(p.full_name,''),u.email)) order by g.user_id),'[]')
   into candidates from private.project_design_queue_members g join auth.users u on u.id=g.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
   join public.organization_memberships m on m.organization_id=org and m.user_id=g.user_id and m.member_kind='team' and m.role='contributor' and m.department_id='design' and m.status='active'
   left join public.profiles p on p.id=g.user_id where g.project_id=p_project;
 end if;
 if p_action in ('review','approve_copy','changes_copy','changes_design','assign') then
  if not manager then raise insufficient_privilege; end if;
  if p_request is null then raise exception 'A review request id is required.'; end if;
  seen:=(p_input->>'design_version')::uuid;
  reason:=nullif(btrim(p_input->>'reason'),'');
  if p_action='assign' then chosen:=(p_input->>'designer')::uuid; end if;
  select * into previous_event from private.team_review_events where request_id=p_request;
  if found then
    if (previous_event.project_id,previous_event.source_kind,previous_event.source_id,previous_event.actor,previous_event.action,
      previous_event.copy_version,previous_event.design_version,previous_event.reason,previous_event.assigned_designer)
      is distinct from (p_project,p_kind,p_source,actor,p_action,p_previous,seen,reason,chosen) then raise exception 'Conflicting decision retry.'; end if;
    return jsonb_build_object('request',p_request,'version',p_previous,'action',p_action);
  end if;
  if not coalesce(brief.ready,false) or brief.version_id is distinct from p_previous
    or (requires_design and (design->>'id')::uuid is distinct from seen) then
    raise exception 'Reopen the current copy and design before deciding.' using errcode='40001';
  end if;
  if not requires_design and seen is not null then raise exception 'This review has no design.'; end if;
  if p_action='assign' then
    if assigned is distinct from (p_input->>'previous_designer')::uuid then
      raise exception 'Designer changed. Reopen the assignment.' using errcode='40001';
    end if;
    if not requires_design or not exists(select from jsonb_array_elements(candidates) c where c->>'id'=chosen::text)
      then raise insufficient_privilege; end if;
    if task is not null then
      update public.tasks set assigned_to=chosen where project_id=p_project and id=task and department_id='design'
        and archived_at is null and status not in ('done','cancelled');
      if not found then raise exception 'Design task is closed.'; end if;
      update private.project_work_briefs set change_assignee=chosen where project_id=p_project and source_kind=p_kind and source_id=p_source and change_target='design';
    end if;
    insert into private.team_review_events(request_id,project_id,source_kind,source_id,actor,action,copy_version,design_version,reason,assigned_designer)
     values(p_request,p_project,p_kind,p_source,actor,p_action,p_previous,seen,reason,chosen);
  else
    if p_action in ('changes_copy','changes_design') then
      target:=case when p_action='changes_copy' then 'copy' else 'design' end;
      if reason is null or length(reason)>4000 then raise exception 'Give a change reason of up to 4,000 characters.'; end if;
      if target='design' and (not requires_design or seen is null or design->>'status'<>'ready_for_internal_review')
        then raise exception 'Choose a submitted design.'; end if;
    end if;
    if p_action='review' and requires_design and
       ((design->>'copy')::uuid is distinct from p_previous or coalesce(design->>'status','') not in
       ('ready_for_internal_review','ready_for_client_review','client_reviewing','client_approved','delivered_published')) then
       raise exception 'Review the submitted design made from this copy.'; end if;
    if p_action='review' and requires_design and p_kind='page' and brief.copy_approved_version is distinct from p_previous
      then raise exception 'Approve page copy before reviewing its design.'; end if;
    if p_action<>'approve_copy' and requires_design and design->>'status'='ready_for_internal_review' then
      perform public.review_governed_deliverable_version(org,seen,(design->>'state')::bigint,
        case when target is null then 'approved' else 'changes_required' end,coalesce(reason,'Approved linked design'),
        jsonb_build_object('copy_version',p_previous),p_request);
    end if;
    if target is not null then
      update private.project_work_briefs set approved_version=null,approved_by=null,approved_design_version=null,
        change_reason=reason,change_target=target,change_assignee=case when target='copy' then coalesce(planned,prior.author) else assigned end,
        ready=target='design',copy_approved_version=case when target='design' then copy_approved_version end
        where project_id=p_project and source_kind=p_kind and source_id=p_source;
    else
      if p_kind='page' and brief.copy_approved_version is distinct from p_previous then
        perform public.approve_website_page_content(org,p_project,p_source,p_previous,p_request);
      end if;
      update private.project_work_briefs set copy_approved_version=p_previous
        where project_id=p_project and source_kind=p_kind and source_id=p_source;
      if p_action='review' or not requires_design then
        update private.project_work_briefs set approved_version=p_previous,approved_by=actor,approved_design_version=seen,
          change_reason=null,change_assignee=null,change_target=null
          where project_id=p_project and source_kind=p_kind and source_id=p_source;
      end if;
    end if;
    insert into private.team_review_events(request_id,project_id,source_kind,source_id,actor,action,copy_version,design_version,reason)
     values(p_request,p_project,p_kind,p_source,actor,p_action,p_previous,seen,reason);
    return jsonb_build_object('request',p_request,'version',p_previous,'action',p_action);
  end if;
 elsif p_action in ('save','submit') then
  if not can_write or p_request is null then raise insufficient_privilege;end if;
  if coalesce(length(btrim(p_input->>'copy')),0) not between 1 and 100000 or jsonb_typeof(p_input->'needs_design') is distinct from 'boolean'
   or octet_length(p_input::text)>450000 then raise exception 'Add the copy and design requirement.';end if;
  ready:=p_action='submit';
  if ready and (p_input->>'needs_design')::boolean and nullif(btrim(p_input->>'instructions'),'') is null then raise exception 'Add a brief for the designer.';end if;
  if brief.version_id=p_request and prior.author=actor and prior.previous_id is not distinct from p_previous and brief.detail=p_input-'copy' and prior.body=p_input->>'copy' and brief.ready=ready then return to_jsonb(p_request);end if;
  if brief.version_id is distinct from p_previous then raise exception 'Another teammate saved a version. Reopen before editing.' using errcode='40001';end if;
  if design->>'status'='ready_for_internal_review' and design->>'copy' is not null then raise exception 'Ask the reviewer to return the submitted design before changing copy.';end if;
  insert into private.work_content_versions(id,project_id,document_id,version,title,body,previous_id,author)
  values(p_request,p_project,coalesce(prior.document_id,p_request),coalesce(prior.version,0)+1,label,p_input->>'copy',p_previous,actor);
  if p_kind<>'guideline_general' then
   insert into private.work_asset_pins(project_id,card_kind,card_id,asset_kind,asset_id,created_by) values(p_project,p_kind,p_source,'content',p_request,actor);
   insert into private.work_card_primary(project_id,card_kind,card_id,asset_kind,asset_id) values(p_project,p_kind,p_source,'content',p_request)
   on conflict(project_id,card_kind,card_id) do update set asset_id=excluded.asset_id
   where private.work_card_primary.asset_kind='content' and private.work_card_primary.asset_id=p_previous;
  end if;
  insert into private.project_work_briefs(project_id,source_kind,source_id,version_id,detail,ready) values(p_project,p_kind,p_source,p_request,p_input-'copy',ready)
  on conflict(project_id,source_kind,source_id) do update set version_id=excluded.version_id,detail=excluded.detail,ready=excluded.ready,
    approved_by=null,approved_version=null,copy_approved_version=null,approved_design_version=null,
    change_reason=case when not excluded.ready then project_work_briefs.change_reason end,
    change_target=case when not excluded.ready then project_work_briefs.change_target end,
    change_assignee=case when not excluded.ready then project_work_briefs.change_assignee end;
 elsif p_action is distinct from 'read' then raise exception 'Unknown work action';end if;
 if chosen is not null and task is null then
   insert into public.tasks(organization_id,project_id,user_id,created_by,department_id,assigned_to,title,status)
   values(org,p_project,actor,actor,'design',chosen,left('Design · '||label,240),'ready') returning id into task;
   insert into private.design_assignment_sources values(p_project,p_kind,p_source,task);
 end if;
 if p_action='assign' then return jsonb_build_object('request',p_request,'version',p_previous,'action',p_action); end if;
 if p_action<>'read' then return to_jsonb(p_request); end if;
 return jsonb_build_object('version',brief.version_id,'number',prior.version,'approved',brief.approved_version,'ready',coalesce(brief.ready,false),
 'title',label,'copy',coalesce(prior.body,''),'detail',brief.detail,'design',case when manager or brief.approved_design_version=(design->>'id')::uuid then design end,
 'editable',can_write,'manager',manager,'copy_approved',brief.copy_approved_version,'change_reason',brief.change_reason,
 'change_target',brief.change_target,'task',task,'designer',assigned,'designers',case when manager then candidates end,
 'website_access',auth.role()='authenticated','receipt',case when p_kind='page' and brief.copy_approved_version=brief.version_id then
 (select m.id from private.project_shared_chat_messages m where m.organization_id=org and m.project_id=p_project and m.channel='website'
 and m.evidence->>'action'='website_content_approval' and m.evidence->>'version_id'=brief.version_id::text and m.evidence->>'page_id'=p_source::text
 order by m.created_at desc,m.id desc limit 1) end);
end;$$;
notify pgrst,'reload schema';
commit;
