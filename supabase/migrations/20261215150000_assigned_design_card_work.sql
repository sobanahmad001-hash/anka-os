-- Use the original card, private file store and governed internal review workflow.
create table private.design_card_versions (
 request_id uuid primary key,
 project_id uuid not null references public.projects,
 card_kind text not null check (card_kind in ('work_item','project_task')),
 card_id uuid not null,
 version_id uuid not null unique references public.deliverable_versions,
 author_id uuid not null,
 input jsonb not null
);
create index design_card_version_history on private.design_card_versions(project_id,card_kind,card_id);
alter table private.design_card_versions enable row level security;
revoke all on private.design_card_versions from public,anon,authenticated,anka_design_only;

create function private.design_card_assignment(p_project uuid,p_kind text,p_card uuid)
returns table(org uuid,title text,card_status text) language sql stable security definer set search_path='' as $$
 select p.organization_id,c.title,c.status from private.project_design_queue_members g
 join public.projects p on p.id=g.project_id and p.archived_at is null
 join public.organizations o on o.id=p.organization_id and o.status='active'
 join public.organization_memberships m on m.organization_id=o.id and m.user_id=g.user_id and m.member_kind='team'
   and m.role='contributor' and m.department_id='design' and m.status='active'
 join auth.users u on u.id=g.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
 cross join lateral (
   select w.title,w.status::text from public.work_items w where p_kind='work_item'
     and w.organization_id=o.id and w.project_id=p.id and w.id=p_card and w.assignee_id=g.user_id
     and w.department_id='design' and w.deleted_at is null
   union all
   select t.title,t.status::text from public.tasks t where p_kind='project_task'
     and t.organization_id=o.id and t.project_id=p.id and t.id=p_card and t.assigned_to=g.user_id
     and t.department_id='design' and t.archived_at is null
 ) c where g.user_id=auth.uid() and p.id=p_project
$$;
revoke all on function private.design_card_assignment(uuid,text,uuid) from public,anon,authenticated;

-- Bind the object to one project, uploader, card and digest. Recheck assignment for every object access.
create function private.design_card_file_allowed(p_name text,p_write boolean) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare parts text[]:=string_to_array(p_name,'/'); uuid_pattern constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
 if cardinality(parts) is distinct from 6 or parts[2]!~uuid_pattern or parts[3]<>'design'
    or parts[1]!~uuid_pattern or parts[5]!~uuid_pattern or parts[6]!~'^[0-9a-f]{64}$' then return false;end if;
 if not exists(select from private.design_card_assignment(parts[1]::uuid,parts[4],parts[5]::uuid)
   where not p_write or card_status not in ('done','cancelled')) then return false;end if;
 if parts[2]=auth.uid()::text then return true;end if;
 return not p_write and exists(select from private.design_card_versions b join public.deliverable_versions v on v.id=b.version_id
   join public.files f on f.id=v.file_id and f.project_id=b.project_id and f.archived_at is null
   where b.project_id=parts[1]::uuid and b.card_kind=parts[4] and b.card_id=parts[5]::uuid and f.storage_path=p_name and f.storage_bucket='work-card-files');
end;$$;
revoke all on function private.design_card_file_allowed(text,boolean) from public,anon,authenticated;
grant execute on function private.design_card_file_allowed(text,boolean) to anka_design_only;
grant usage on schema storage to anka_design_only;
grant insert,select on storage.objects to anka_design_only;
-- PUBLIC object policies may also apply to this role. The restrictive policy always limits them.
create policy designer_card_object_boundary on storage.objects as restrictive for all to anka_design_only
 using (bucket_id='work-card-files' and private.design_card_file_allowed(name,false))
 with check (bucket_id='work-card-files' and private.design_card_file_allowed(name,true));
create policy designer_card_object_insert on storage.objects for insert to anka_design_only with check(true);
create policy designer_card_object_read on storage.objects for select to anka_design_only using(true);

create function public.design_card_workspace(p_project uuid,p_kind text,p_card uuid,p_action text default 'read',
 p_request uuid default null,p_previous uuid default null,p_note text default '',p_figma text default '',
 p_digest text default null,p_filename text default null,p_keep_file boolean default false,p_reviewer uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); card record; prior record; latest uuid; target uuid; stream uuid; file_id uuid;
 receipt jsonb; result jsonb; object_path text; obj storage.objects; request_input jsonb; retry private.design_card_versions;
 attachment_kind text:=case p_kind when 'work_item' then 'engagement_work_item' else 'project_task' end;
begin
 if p_action not in ('read','save','submit') or p_action is null or auth.role() is distinct from 'anka_design_only' then
   raise insufficient_privilege;end if;
 if p_action<>'read' then
   -- Serialize with assignment changes and concurrent versions for this one card.
   if p_kind='work_item' then perform 1 from public.work_items where id=p_card and project_id=p_project and assignee_id=actor for update;
   elsif p_kind='project_task' then perform 1 from public.tasks where id=p_card and project_id=p_project and assigned_to=actor for update;end if;
   perform 1 from private.project_design_queue_members where project_id=p_project and user_id=actor for share;
 end if;
 select * into card from private.design_card_assignment(p_project,p_kind,p_card);
 if not found then raise exception 'This card is no longer assigned to you.' using errcode='42501';end if;
 select v.*,d.id as target_id into prior from private.design_card_versions b
 join public.deliverable_versions v on v.id=b.version_id and v.project_id=b.project_id
 join public.deliverables d on d.id=v.deliverable_id and d.project_id=b.project_id
 where b.project_id=p_project and b.card_kind=p_kind and b.card_id=p_card
 order by v.version_number desc limit 1;
 latest:=prior.id;
 if p_action<>'read' and (p_request is null or card.card_status in ('done','cancelled')) then
   raise exception 'This card is closed or the request is missing.' using errcode='22023';end if;
 if p_action='save' then
   p_note:=trim(coalesce(p_note,''));p_figma:=trim(coalesce(p_figma,''));
   if length(p_note)>4000 or length(p_figma)>2000 or (p_figma<>'' and
      (p_figma !~ '^https://(www[.])?figma[.]com/(design|file|proto)/[A-Za-z0-9]+([/?#][^[:space:]]*)?$' or strpos(p_figma,chr(92))>0)) then
     raise exception 'Use a Figma design, file or prototype link and a note of up to 4,000 characters.' using errcode='22023';end if;
   request_input:=jsonb_build_array(p_previous,p_note,p_figma,p_digest,p_filename,p_keep_file);
   select * into retry from private.design_card_versions where request_id=p_request;
   if found then
     if (retry.author_id,retry.project_id,retry.card_kind,retry.card_id,retry.input) is distinct from
        (actor,p_project,p_kind,p_card,request_input) then raise exception 'Conflicting save request';end if;
     return jsonb_build_object('saved',retry.version_id);
   end if;
   if latest is distinct from p_previous then raise exception 'The design changed. Reopen the card.' using errcode='40001';end if;
   if prior.review_status='ready_for_internal_review' then raise exception 'This version is awaiting review.';end if;
   if p_digest is not null then
     if p_digest !~ '^[0-9a-f]{64}$' or coalesce(length(trim(p_filename)),0) not between 1 and 240 then raise exception 'Invalid upload';end if;
     object_path:=concat_ws('/',p_project,actor,'design',p_kind,p_card,p_digest);
     select * into strict obj from storage.objects where bucket_id='work-card-files' and name=object_path and owner_id=actor::text for share;
     insert into public.files(organization_id,project_id,storage_bucket,storage_path,file_name,mime_type,size_bytes,checksum,visibility,uploaded_by)
      values(card.org,p_project,obj.bucket_id,obj.name,trim(p_filename),obj.metadata->>'mimetype',(obj.metadata->>'size')::bigint,p_digest,'internal_only',actor)
      on conflict(storage_bucket,storage_path) do nothing;
     select id into strict file_id from public.files where project_id=p_project and storage_bucket=obj.bucket_id and storage_path=obj.name and archived_at is null;
   elsif p_keep_file then file_id:=prior.file_id;end if;
   if file_id is null and p_figma='' and p_note='' then raise exception 'Add a file, Figma link or work note.';end if;
   target:=prior.target_id;
   if target is null then
     select id into stream from public.workstreams where project_id=p_project and organization_id=card.org
       and department_id='design' and status in ('active','planned') order by (status='active') desc,created_at,id limit 1;
     if stream is null then
       insert into public.workstreams(organization_id,project_id,department_id,name)
       values(card.org,p_project,'design','Design card submissions') on conflict(project_id,department_id,name) do nothing;
       select id into strict stream from public.workstreams where project_id=p_project and department_id='design' and name='Design card submissions' and status in ('active','planned');
     end if;
     insert into public.deliverables(organization_id,project_id,workstream_id,title,created_by)
       values(card.org,p_project,stream,left(card.title,240),actor) returning id into target;
   end if;
   receipt:=public.create_governed_deliverable_version(card.org,target,left(card.title,240),p_note,file_id,
     jsonb_strip_nulls(jsonb_build_object('preview_url',nullif(p_figma,''),'source_card',p_card,'source_card_kind',attachment_kind)),false,p_request);
   latest:=(receipt->>'deliverable_version_id')::uuid;
   insert into private.design_card_versions values(p_request,p_project,p_kind,p_card,latest,actor,request_input);
   insert into private.work_asset_pins(project_id,card_kind,card_id,asset_kind,asset_id,created_by)
     values(p_project,attachment_kind,p_card,'version',latest,actor);
   return jsonb_build_object('saved',latest);
 elsif p_action='submit' then
   if latest is null or latest is distinct from p_previous or prior.created_by<>actor then raise exception 'Save your current version before submitting.';end if;
   if prior.file_id is null and nullif(prior.preview_metadata->>'preview_url','') is null then raise exception 'Add a design file or Figma link before submitting.';end if;
   -- A successful retry must refer to the same version and reviewer.
   if prior.review_status='ready_for_internal_review' and exists(select from public.deliverable_review_assignments a
     where a.deliverable_version_id=latest and a.reviewer_id=p_reviewer and a.status='current') then return jsonb_build_object('submitted',latest);end if;
   perform public.submit_governed_deliverable_version(card.org,latest,prior.state_version,p_reviewer,p_request);
   return jsonb_build_object('submitted',latest);
 end if;
 if latest is null then return jsonb_build_object('version',null,'reviewers','[]'::jsonb);end if;
 select jsonb_build_object('version',jsonb_build_object('id',latest,'number',prior.version_number,'note',prior.change_summary,
    'figma',prior.preview_metadata->>'preview_url','filename',(select file_name from public.files where id=prior.file_id),
    'file_path',(select storage_path from public.files where id=prior.file_id and archived_at is null),
    'created_by',prior.created_by,'status',prior.review_status),
    'reviewers',coalesce((select jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.full_name))
      from public.list_deliverable_reviewer_candidates(card.org,latest) r where prior.review_status='in_production' and prior.created_by=actor),'[]'::jsonb)) into result;
 return result;
end;$$;
revoke all on function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.design_card_workspace(uuid,text,uuid,text,uuid,uuid,text,text,text,text,boolean,uuid) to anka_design_only;

create or replace function public.hybrid_oauth_api_guard() returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.role()='anka_design_only' then
    if auth.jwt()->>'client_id' is not null or
       coalesce(current_setting('request.path',true),'') not in ('/rpc/my_project_design_queues','/rpc/design_card_workspace') then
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
