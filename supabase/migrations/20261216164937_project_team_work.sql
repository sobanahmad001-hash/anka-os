-- Project-scoped contributor lanes. No existing identity or grant is changed on installation.
create table private.project_work_roles (
 project_id uuid not null references public.projects(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 lane text not null check (lane in ('content','marketing')), primary key(project_id,user_id,lane)
);
create table private.project_work_briefs (
 project_id uuid not null references public.projects(id) on delete cascade,
 source_kind text not null, source_id uuid not null,
 version_id uuid not null references private.work_content_versions(id), detail jsonb not null,
 ready boolean not null, approved_version uuid, approved_by uuid,
 primary key(project_id,source_kind,source_id)
);
alter table private.project_work_roles enable row level security;
alter table private.project_work_briefs enable row level security;
revoke all on private.project_work_roles,private.project_work_briefs from public,anon,authenticated,anka_design_only;

create function public.project_work_members(p_project uuid,p_email text default null,p_lanes text[] default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid; candidate uuid; department text; account_scope text; actor uuid:=auth.uid();
begin
 select organization_id into strict org from public.projects where id=p_project and archived_at is null;
 if auth.role() is distinct from 'authenticated' or actor is null or auth.jwt()->>'client_id' is not null or
   not private.n1c_can_assign(org,p_project,actor) then raise insufficient_privilege; end if;
 if p_email is not null then
  if p_lanes is null or not (p_lanes <@ array['content','design','marketing']) or array_position(p_lanes,null) is not null then raise exception 'Choose valid project roles'; end if;
  select u.id,m.department_id,u.raw_app_meta_data->>'workspace_scope' into candidate,department,account_scope
   from auth.users u join public.organization_memberships m on m.user_id=u.id and m.organization_id=org
   where lower(u.email)=lower(trim(p_email)) and m.member_kind='team' and m.role='contributor' and m.status='active' for update of u,m;
  if candidate is null or candidate=actor or (account_scope is not null and account_scope<>'design') or exists(
   select from public.organization_memberships m where m.user_id=candidate and m.status='active'
   and (m.organization_id<>org or m.role<>'contributor' or m.member_kind<>'team')) or exists(
   select from public.project_manager_bindings b where b.user_id=candidate and b.status='active') then
   raise exception 'Select an existing dedicated contributor in this organization.'; end if;
  if 'design'=any(p_lanes) and department is distinct from 'design' then raise exception 'Choose a contributor in the Design department for Design access.'; end if;
  if account_scope is null and cardinality(p_lanes)>0 and private.n1c_require_scope(org,p_project,actor) not in ('system_owner','operations_admin') then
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
revoke all on function public.project_work_members(uuid,text,text[]) from public,anon,anka_design_only;
grant execute on function public.project_work_members(uuid,text,text[]) to authenticated;

create function public.my_project_work_roles() returns table(project_id uuid,project_name text,lanes text[])
language sql stable security definer set search_path='' as $$
 select p.id,p.name::text,array_agg(g.lane order by g.lane)
 from (select project_id,user_id,lane from private.project_work_roles union all
 select project_id,user_id,'design' from private.project_design_queue_members) g
 join public.projects p on p.id=g.project_id and p.archived_at is null
 join public.organizations o on o.id=p.organization_id and o.status='active'
 join public.organization_memberships m on m.user_id=g.user_id and m.organization_id=p.organization_id
 and m.status='active' and m.member_kind='team' and m.role='contributor' and (g.lane<>'design' or m.department_id='design')
 join auth.users u on u.id=g.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
 where g.user_id=auth.uid() and auth.role()='anka_design_only' and auth.jwt()->>'client_id' is null group by p.id,p.name order by p.name,p.id
$$;
revoke all on function public.my_project_work_roles() from public,anon,authenticated;
grant execute on function public.my_project_work_roles() to anka_design_only;

create function private.project_work_sources(p_org uuid,p_project uuid,p_content boolean,p_marketing boolean)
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
 end if;
end;$$;
revoke all on function private.project_work_sources(uuid,uuid,boolean,boolean) from public,anon,authenticated,anka_design_only;

create table private.project_team_design_inputs (
 design_version uuid primary key references public.deliverable_versions(id),
 copy_version uuid not null references private.work_content_versions(id)
);
alter table private.project_team_design_inputs enable row level security;
revoke all on private.project_team_design_inputs from public,anon,authenticated,anka_design_only;
create function private.bind_team_design_input() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.card_kind='project_task' then
  update private.project_work_briefs b set approved_version=null,approved_by=null from private.design_assignment_sources s
   where s.task_id=new.card_id and s.project_id=new.project_id and (b.project_id,b.source_kind,b.source_id)=(s.project_id,s.source_kind,s.source_id)
   and b.approved_version is not null and (b.detail->>'needs_design')::boolean;
  insert into private.project_team_design_inputs
  select new.version_id,b.version_id from private.design_assignment_sources s join private.project_work_briefs b
  using(project_id,source_kind,source_id) where s.task_id=new.card_id and s.project_id=new.project_id and b.ready;
 end if;
 return new;
end;$$;
revoke all on function private.bind_team_design_input() from public,anon,authenticated,anka_design_only;
create trigger bind_team_design_input after insert on private.design_card_versions for each row execute function private.bind_team_design_input();

create function public.project_role_work(p_project uuid,p_action text default 'list',p_kind text default null,p_source uuid default null,
 p_request uuid default null,p_previous uuid default null,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid; actor uuid:=auth.uid(); manager boolean:=false; lanes text[]; can_write boolean; brief private.project_work_briefs;
 prior private.work_content_versions; label text; ready boolean; reply jsonb; design jsonb; attachment_kind text;
begin
 select p.organization_id into strict org from public.projects p join public.organizations o on o.id=p.organization_id and o.status='active' where p.id=p_project and p.archived_at is null;
 if actor is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 if auth.role()='authenticated' then
  manager:=private.n1c_can_assign(org,p_project,actor);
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
   where b.project_id=p_project and b.ready and (b.detail->>'needs_design')::boolean),'[]');
 end if;
 if not (lanes && array['content','marketing']) then raise insufficient_privilege;end if;
 if p_action='list' then
  return coalesce((select jsonb_agg(jsonb_build_object('kind',s.kind,'id',s.id,'title',s.label,'status',case
   when b.approved_version=b.version_id then 'Reviewed' when b.ready and (b.detail->>'needs_design')::boolean then 'In design'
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
  'filename',f.file_name,'copy',i.copy_version) into design
 from private.design_assignment_sources s join private.design_card_versions d on d.project_id=s.project_id and d.card_kind='project_task' and d.card_id=s.task_id
 join public.deliverable_versions v on v.id=d.version_id left join private.project_team_design_inputs i on i.design_version=v.id
 left join private.design_page_frame_pairs fp on fp.version_id=v.id left join public.files f on f.id=v.file_id and f.project_id=p_project and f.archived_at is null
 where s.project_id=p_project and s.source_kind=p_kind and s.source_id=p_source order by v.version_number desc limit 1;
 can_write:='content'=any(lanes);
 if p_action='review' then
  if not manager then raise insufficient_privilege;end if;
  if not coalesce(brief.ready,false) or brief.version_id is distinct from p_previous then raise exception 'Reopen the current submitted copy.';end if;
  if (brief.detail->>'needs_design')::boolean and ((design->>'copy')::uuid is distinct from p_previous or
   coalesce(design->>'status','') not in ('ready_for_client_review','client_reviewing','client_approved','delivered_published')) then
   raise exception 'Complete internal review of the design made from this copy first.';end if;
  update private.project_work_briefs set approved_version=p_previous,approved_by=actor where project_id=p_project and source_kind=p_kind and source_id=p_source;
  brief.approved_version:=p_previous;
 elsif p_action in ('save','submit') then
  if not can_write or p_request is null then raise insufficient_privilege;end if;
  if coalesce(length(btrim(p_input->>'copy')),0) not between 1 and 100000 or jsonb_typeof(p_input->'needs_design') is distinct from 'boolean'
   or octet_length(p_input::text)>450000 then raise exception 'Add the copy and design requirement.';end if;
  ready:=p_action='submit';
  if ready and (p_input->>'needs_design')::boolean and nullif(btrim(p_input->>'instructions'),'') is null then raise exception 'Add a brief for the designer.';end if;
  if brief.version_id=p_request and prior.author=actor and prior.previous_id is not distinct from p_previous and brief.detail=p_input-'copy' and prior.body=p_input->>'copy' and brief.ready=ready then return to_jsonb(p_request);end if;
  if brief.version_id is distinct from p_previous then raise exception 'Another teammate saved a version. Reopen before editing.' using errcode='40001';end if;
  insert into private.work_content_versions(id,project_id,document_id,version,title,body,previous_id,author)
  values(p_request,p_project,coalesce(prior.document_id,p_request),coalesce(prior.version,0)+1,label,p_input->>'copy',p_previous,actor);
  if p_kind<>'guideline_general' then
   insert into private.work_asset_pins(project_id,card_kind,card_id,asset_kind,asset_id,created_by) values(p_project,p_kind,p_source,'content',p_request,actor);
   insert into private.work_card_primary(project_id,card_kind,card_id,asset_kind,asset_id) values(p_project,p_kind,p_source,'content',p_request)
   on conflict(project_id,card_kind,card_id) do update set asset_id=excluded.asset_id
   where private.work_card_primary.asset_kind='content' and private.work_card_primary.asset_id=p_previous;
  end if;
  insert into private.project_work_briefs(project_id,source_kind,source_id,version_id,detail,ready) values(p_project,p_kind,p_source,p_request,p_input-'copy',ready)
  on conflict(project_id,source_kind,source_id) do update set version_id=excluded.version_id,detail=excluded.detail,ready=excluded.ready,approved_by=null,approved_version=null;
  return to_jsonb(p_request);
 elsif p_action<>'read' then raise exception 'Unknown work action';end if;
 return jsonb_build_object('version',brief.version_id,'approved',brief.approved_version,'ready',coalesce(brief.ready,false),
 'title',label,'copy',coalesce(prior.body,''),'detail',brief.detail,'design',design,'editable',can_write,'manager',manager);
end;$$;
revoke all on function public.project_role_work(uuid,text,text,uuid,uuid,uuid,jsonb) from public,anon;
grant execute on function public.project_role_work(uuid,text,text,uuid,uuid,uuid,jsonb) to authenticated,anka_design_only;

create or replace function public.hybrid_oauth_api_guard() returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.role()='anka_design_only' then
    if auth.jwt()->>'client_id' is not null or
       coalesce(current_setting('request.path',true),'') not in ('/rpc/my_project_design_queues','/rpc/design_card_workspace','/rpc/my_project_work_roles','/rpc/project_role_work') then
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
