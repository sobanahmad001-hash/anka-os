-- One normal Design task per source. The original page, guideline and calendar entry keep their own lifecycle.
create table private.design_assignment_sources (
 project_id uuid not null references public.projects,
 source_kind text not null,
 source_id uuid not null,
 task_id uuid not null unique references public.tasks,
 primary key(project_id,source_kind,source_id)
);
create table private.design_page_frame_pairs (
 version_id uuid primary key references public.deliverable_versions,
 desktop_url text, mobile_url text
);
alter table private.design_assignment_sources enable row level security;
alter table private.design_page_frame_pairs enable row level security;
revoke all on private.design_assignment_sources, private.design_page_frame_pairs from public,anon,authenticated,anka_design_only;

create function private.design_page_reference(p_project uuid,p_page uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('desktop','https://www.figma.com/design/'||(s->>'file_key')||'?node-id='||replace(s->>'desktop_id',':','-'),
 'mobile','https://www.figma.com/design/'||(s->>'file_key')||'?node-id='||replace(s->>'mobile_id',':','-'),
 'desktop_width',s->'desktop_width','mobile_width',s->'mobile_width') from (
 select evidence#>'{build,source}' s from private.project_shared_chat_messages
 where project_id=p_project and evidence->>'action'='website_figma_build' and evidence->>'page_id'=p_page::text
 order by created_at desc,id desc limit 1) x
 where s->>'file_key' ~ '^[a-zA-Z0-9]+$' and s->>'desktop_id' ~ '^[0-9]+:[0-9]+$' and s->>'mobile_id' ~ '^[0-9]+:[0-9]+$'
 and s->>'mobile_id'<>s->>'desktop_id'
$$;
revoke all on function private.design_page_reference(uuid,uuid) from public,anon,authenticated,anka_design_only;

create function public.source_design_assignment(p_project uuid,p_kind text,p_source uuid,p_designer uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); org uuid; label text; activity jsonb; candidates jsonb; task uuid; assigned uuid; version jsonb;
 allowed boolean; page_reference jsonb;
begin
 if auth.role() is distinct from 'authenticated' or actor is null or not coalesce(private.can_access_project(p_project),false) then raise insufficient_privilege; end if;
 select organization_id into strict org from public.projects where id=p_project and archived_at is null;
 perform private.n1c_require_scope(org,p_project,actor);
 if p_kind='page' then
   perform private.work_asset_card(org,p_project,'page',p_source,p_designer is not null);
   select row->>'title' into strict label from private.website_inventory_rows(org,p_project) row where row->>'id'=p_source::text;
   page_reference:=private.design_page_reference(p_project,p_source);
 elsif p_kind in ('engagement_work_item','project_task') then
   activity:=public.marketing_activity_card_state(org,p_project,p_kind,p_source);
   if activity is null then raise exception 'Calendar entry unavailable' using errcode='42501'; end if;
   if p_designer is not null then
     perform private.marketing_calendar_access(org,p_project,(activity->>'engagement_id')::uuid,true);
     perform private.work_asset_card(org,p_project,p_kind,p_source,true);
   end if;
   if p_kind='project_task' then select title into strict label from public.tasks where id=p_source and project_id=p_project;
   else select title into strict label from public.work_items where id=p_source and organization_id=org; end if;
 elsif p_source=p_project then
   label:=case p_kind when 'guideline_general' then 'General brand guidelines' when 'guideline_website' then 'Website brand guidelines'
     when 'guideline_marketing' then 'Marketing brand guidelines' when 'guideline_foundation' then 'Brand foundation'
     when 'guideline_mood-board' then 'Mood board' when 'guideline_logo-suite' then 'Logo suite'
     when 'guideline_color_type' then 'Colors & typography' when 'guideline_brand_imagery' then 'Photography & imagery'
     when 'guideline_brand_graphics' then 'Icons & graphics' end;
 end if;
 if label is null then raise exception 'Design source unavailable' using errcode='22023'; end if;
 allowed:=private.n1c_can_assign_department(org,p_project,'design',actor);
 if allowed then
   select coalesce(jsonb_agg(jsonb_build_object('id',g.user_id,'name',coalesce(nullif(p.full_name,''),u.email)) order by p.full_name,g.user_id),'[]')
   into candidates from private.project_design_queue_members g join auth.users u on u.id=g.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
   join public.organization_memberships m on m.organization_id=org and m.user_id=g.user_id and m.member_kind='team' and m.role='contributor' and m.department_id='design' and m.status='active'
   left join public.profiles p on p.id=g.user_id where g.project_id=p_project;
 end if;
 if p_designer is not null then
   if allowed is not true or not exists(select 1 from jsonb_array_elements(candidates)c where c->>'id'=p_designer::text) then raise insufficient_privilege; end if;
   perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,p_kind,p_source),0));
 end if;
 select a.task_id,t.assigned_to into task,assigned from private.design_assignment_sources a join public.tasks t on t.id=a.task_id
 where a.project_id=p_project and a.source_kind=p_kind and a.source_id=p_source;
 if p_designer is not null and task is null then
   insert into public.tasks(organization_id,project_id,user_id,created_by,department_id,assigned_to,title,status)
   values(org,p_project,actor,actor,'design',p_designer,left('Design · '||label,240),'ready') returning id into task;
   insert into private.design_assignment_sources values(p_project,p_kind,p_source,task);
   assigned:=p_designer;
 elsif p_designer is not null and p_designer is distinct from assigned then
   raise exception 'This source already has a design task. Change its assignee through task management.' using errcode='40001';
 end if;
 select jsonb_build_object('id',v.id,'number',v.version_number,'status',v.review_status,'note',v.change_summary,
   'figma',v.preview_metadata->>'preview_url','desktop',fp.desktop_url,'mobile',fp.mobile_url,'filename',f.file_name,'file_path',f.storage_path)
 into version from private.design_card_versions b join public.deliverable_versions v on v.id=b.version_id and v.project_id=p_project
 left join private.design_page_frame_pairs fp on fp.version_id=v.id
 left join public.files f on f.id=v.file_id and f.project_id=p_project and f.archived_at is null and f.storage_bucket='work-card-files'
 where b.project_id=p_project and b.card_kind='project_task' and b.card_id=task order by v.version_number desc limit 1;
 return jsonb_build_object('can_assign',allowed,'designers',coalesce(candidates,'[]'::jsonb),'task',task,'assignee',assigned,
 'assignee_name',(select full_name from public.profiles where id=assigned),'version',version,'reference',page_reference);
end;$$;
revoke all on function public.source_design_assignment(uuid,text,uuid,uuid) from public,anon,anka_design_only;
grant execute on function public.source_design_assignment(uuid,text,uuid,uuid) to authenticated;

-- Retain the governed version, file and review implementation behind its existing public endpoint.
alter function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid) set schema private;
revoke all on function private.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid) from public,anon,authenticated,anka_design_only;
create function public.design_card_workspace(p_project uuid,p_kind text,p_card uuid,p_action text default 'read',
 p_request uuid default null,p_previous uuid default null,p_note text default '',p_figma text default '',
 p_digest text default null,p_filename text default null,p_keep_file boolean default false,p_reviewer uuid default null,
 p_desktop text default null,p_mobile text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare src private.design_assignment_sources; result jsonb; v uuid; pair private.design_page_frame_pairs;
 d text[]; m text[]; pat constant text:='^https://(www[.])?figma[.]com/(design|file|proto)/([a-zA-Z0-9]+)(/[^?#[:space:]]*)?[?]([^#[:space:]]*&)?node-id=([0-9]+)(:|-|%3[Aa])([0-9]+)(&[^#[:space:]]*)?(#[^[:space:]]*)?$';
begin
 if auth.role() is distinct from 'anka_design_only' then raise insufficient_privilege; end if;
 if p_kind='project_task' then select * into src from private.design_assignment_sources where project_id=p_project and task_id=p_card; end if;
 if src.source_kind='page' and p_action='save' then
   p_desktop:=nullif(trim(p_desktop),''); p_mobile:=nullif(trim(p_mobile),'');
   d:=regexp_match(p_desktop,pat); m:=regexp_match(p_mobile,pat);
   if (p_desktop is not null and (d is null or length(p_desktop)>2000 or strpos(p_desktop,chr(92))>0))
      or (p_mobile is not null and (m is null or length(p_mobile)>2000 or strpos(p_mobile,chr(92))>0))
      or (d is not null and m is not null and (d[3]<>m[3] or (d[6],d[8])=(m[6],m[8]))) then
     raise exception 'Select distinct desktop and mobile frames from the same Figma file.' using errcode='22023';
   end if;
   p_figma:=coalesce(p_desktop,p_mobile,'');
 elsif src.source_kind='page' and p_action='submit' then
   select * into pair from private.design_page_frame_pairs where version_id=p_previous;
   if (pair.desktop_url is null or pair.mobile_url is null) and
     (pair.desktop_url is not null or pair.mobile_url is not null or not exists(select from public.deliverable_versions where id=p_previous and project_id=p_project and file_id is not null))
   then raise exception 'Attach both Figma frames or a design file before requesting review.'; end if;
 end if;
 result:=private.design_card_workspace(p_project,p_kind,p_card,p_action,p_request,p_previous,p_note,p_figma,p_digest,p_filename,p_keep_file,p_reviewer);
 if p_action='read' and src.source_kind='page' then
    select * into pair from private.design_page_frame_pairs where version_id=(result#>>'{version,id}')::uuid;
    return result||jsonb_build_object('source_kind','page','desktop',pair.desktop_url,'mobile',pair.mobile_url,'reference',private.design_page_reference(p_project,src.source_id));
 elsif p_action='save' and src.task_id is not null then
   v:=(result->>'saved')::uuid;
   if src.source_kind='page' then
     insert into private.design_page_frame_pairs values(v,p_desktop,p_mobile) on conflict do nothing;
     select * into strict pair from private.design_page_frame_pairs where version_id=v;
     if (pair.desktop_url,pair.mobile_url) is distinct from (p_desktop,p_mobile) then raise exception 'Conflicting frame save request'; end if;
   end if;
   if src.source_kind in ('page','engagement_work_item','project_task') then
     insert into private.work_asset_pins(project_id,card_kind,card_id,asset_kind,asset_id,created_by)
     values(p_project,src.source_kind,src.source_id,'version',v,auth.uid()) on conflict do nothing;
   end if;
 end if;
 return result;
end;$$;
revoke all on function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text) from public,anon,authenticated;
grant execute on function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid,text,text) to anka_design_only;
notify pgrst,'reload schema';
