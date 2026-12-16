begin;
set local lock_timeout='5s';

-- One attestation from the Figma reader, followed by a human submission and a
-- separate review decision. The recorder is never attributed as the Figma author.
create table private.external_page_designs (
 request_id uuid primary key, project_id uuid not null references public.projects,
 page_id uuid not null, copy_id uuid not null references private.work_content_versions,
 original_id uuid not null references private.project_shared_chat_messages,
 recorder uuid not null references auth.users, reference jsonb not null,
 checked_at timestamptz not null default clock_timestamp(),
 design_id uuid unique references public.deliverable_versions
);
alter table private.external_page_designs enable row level security;
revoke all on private.external_page_designs from public,anon,authenticated,anka_design_only,service_role;

create function public.page_figma_reference(p_project uuid,p_page uuid,p_build uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org uuid; b private.project_work_briefs; original jsonb; ref jsonb; body text;
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or not private.sphere_page_copy_owner(p_project,auth.uid()) then raise insufficient_privilege;end if;
 select organization_id into strict org from public.projects where id=p_project;
 select * into b from private.project_work_briefs where project_id=p_project and source_kind='page' and source_id=p_page;
 if b.ready is not true or b.detail->>'needs_design' is distinct from 'true'
    or b.copy_approved_version is distinct from b.version_id or b.change_target is not null then
    raise exception 'Submit and approve the current page copy before recording an external design.';end if;
 select v.body into strict body from private.work_content_versions v where v.project_id=p_project and v.id=b.version_id;
 original:=private.website_figma_bound_source(org,p_project,p_page,p_build);
 if p_build is distinct from (select m.id from private.project_shared_chat_messages m where m.project_id=p_project
   and m.organization_id=org and m.channel='website' and m.evidence->>'page_id'=p_page::text
   and m.evidence->>'action'='website_figma_build' order by m.created_at desc,m.id desc limit 1)
   or original#>>'{evidence,build,executable}' is distinct from 'true'
   or not exists(select from private.project_shared_chat_messages a where a.project_id=p_project and a.organization_id=org
     and a.role='user' and a.channel='website' and a.evidence->>'action'='website_figma_build_approval'
     and a.evidence->>'page_id'=p_page::text and a.evidence->>'version_id'=p_build::text
     and a.evidence->>'checksum'=original#>>'{evidence,checksum}') then raise exception 'Select the latest reviewed Figma source for this page.';end if;
 ref:=original#>'{evidence,build,source}';
 if coalesce(ref->>'file_key','') !~ '^[a-zA-Z0-9]{1,160}$' or coalesce(ref->>'desktop_id','') !~ '^[0-9]+:[0-9]+$'
   or coalesce(ref->>'mobile_id','') !~ '^[0-9]+:[0-9]+$' or ref->>'desktop_id' is not distinct from ref->>'mobile_id'
   then raise exception 'The reviewed source needs its original frame pair.';end if;
 return jsonb_build_object('page',p_page,'original',p_build,'copy',b.version_id,'checksum',original#>>'{evidence,checksum}',
  'file',ref->>'file_key','desktop',ref->>'desktop_id','mobile',ref->>'mobile_id','version',ref->>'file_version',
  'copy_text',body,'saved_desktop',private.sphere_figma_transcript(original#>'{evidence,build,frames,desktop}'),
  'saved_mobile',private.sphere_figma_transcript(original#>'{evidence,build,frames,mobile}'));
end;$$;

-- The Edge reader supplies only the exact bounded identities it checked against
-- the file and the approved transcript, after authenticating the recorder.
create function public.attest_page_figma_reference(p_project uuid,p_page uuid,p_copy uuid,p_build uuid,p_actor uuid,p_request uuid,p_reference jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare r private.external_page_designs;
begin
 if auth.role() is distinct from 'service_role' or not private.sphere_page_copy_owner(p_project,p_actor) then raise insufficient_privilege;end if;
 if p_request is null or jsonb_typeof(p_reference) is distinct from 'object' or octet_length(p_reference::text)>2000
    or not p_reference?&array['mode','file','desktop','mobile','version','checksum','copy_checksum','desktop_checksum','mobile_checksum']
    or coalesce(p_reference->>'mode','') not in ('saved','current') or coalesce(p_reference->>'version','')!~'^[A-Za-z0-9_-]{1,160}$'
    or exists(select from unnest(array['checksum','copy_checksum','desktop_checksum','mobile_checksum']) k
       where coalesce(p_reference->>k,'') !~ '^[0-9a-f]{64}$')
    then raise invalid_parameter_value;end if;
 insert into private.external_page_designs(request_id,project_id,page_id,copy_id,original_id,recorder,reference)
 values(p_request,p_project,p_page,p_copy,p_build,p_actor,p_reference) on conflict(request_id) do nothing;
 select * into strict r from private.external_page_designs where request_id=p_request;
 if (r.project_id,r.page_id,r.copy_id,r.original_id,r.recorder,r.reference) is distinct from
   (p_project,p_page,p_copy,p_build,p_actor,p_reference) then raise exception 'Original external design request changed.';end if;
end;$$;

create function private.external_page_design_owner(v uuid,a uuid)
returns boolean language sql stable set search_path='' as $$
 select auth.role()='authenticated' and auth.uid()=a and auth.jwt()->>'client_id' is null and exists (
   select from private.external_page_designs r
   join private.project_work_briefs b on b.project_id=r.project_id and b.source_kind='page' and b.source_id=r.page_id
    and b.ready and b.change_target is null and b.version_id=r.copy_id and b.copy_approved_version=r.copy_id
   join private.design_assignment_sources d on d.project_id=b.project_id and d.source_kind=b.source_kind and d.source_id=b.source_id
   join private.design_card_versions cv on cv.project_id=d.project_id and cv.card_kind='project_task' and cv.card_id=d.task_id and cv.version_id=v
   where r.design_id=v and r.recorder=a and private.sphere_page_copy_owner(r.project_id,a)
    and not exists(select from private.design_card_versions newer join public.deliverable_versions n on n.id=newer.version_id
      join public.deliverable_versions selected on selected.id=v
      where newer.project_id=d.project_id and newer.card_kind='project_task' and newer.card_id=d.task_id and n.version_number>selected.version_number))
$$;

create function public.record_page_figma_design(p_project uuid,p_page uuid,p_request uuid,p_client_required boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); r private.external_page_designs; current_ref jsonb; org uuid;
 task_id_ uuid; task_ public.tasks; stream uuid; deliverable uuid; v uuid; desktop text; mobile text; note text;
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or not private.sphere_page_copy_owner(p_project,actor) then raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,'page',p_page),0));
 select * into strict r from private.external_page_designs where project_id=p_project and page_id=p_page and request_id=p_request and recorder=actor for update;
 if r.design_id is not null then
   if (select client_approval_required from public.deliverable_versions where id=r.design_id) is distinct from p_client_required then raise exception 'Client review choice changed.';end if;
   return r.design_id;
 end if;
 if r.checked_at<now()-interval '15 minutes' or p_client_required is null then raise exception 'Check the original Figma frames again.';end if;
 perform 1 from private.project_work_briefs where project_id=p_project and source_kind='page' and source_id=p_page for update;
 current_ref:=public.page_figma_reference(p_project,p_page,r.original_id);
 if p_client_required is false and exists(select from private.project_work_briefs b where b.project_id=p_project
   and b.source_kind='page' and b.source_id=p_page and b.detail->>'client_approval_required'='true') then
   raise exception 'The page brief requires client approval.';end if;
 if r.reference->>'mode'='saved' and current_ref->>'version' is distinct from r.reference->>'version' then
   raise exception 'The saved version changed.';end if;
 if (current_ref->>'copy',current_ref->>'file',current_ref->>'desktop',current_ref->>'mobile',current_ref->>'checksum',
      encode(sha256(convert_to(current_ref->>'copy_text','UTF8')),'hex')) is distinct from
    (r.copy_id::text,r.reference->>'file',r.reference->>'desktop',r.reference->>'mobile',r.reference->>'checksum',r.reference->>'copy_checksum')
   then raise exception 'The Work copy or original frame mapping changed.';end if;
 select organization_id into strict org from public.projects where id=p_project;
 select s.task_id into task_id_ from private.design_assignment_sources s where s.project_id=p_project and s.source_kind='page' and s.source_id=p_page;
 if task_id_ is null then
   insert into public.tasks(organization_id,project_id,user_id,created_by,department_id,title,status)
   values(org,p_project,actor,actor,'design','Review external page design','ready') returning id into task_id_;
   insert into private.design_assignment_sources values(p_project,'page',p_page,task_id_);
 end if;
 select * into strict task_ from public.tasks where id=task_id_ and project_id=p_project and department_id='design'
   and archived_at is null and status not in ('done','cancelled') for update;
 if exists(select from private.design_card_versions where project_id=p_project and card_kind='project_task' and card_id=task_id_)
   then raise exception 'This assignment already has design work. Open its current version for review.';end if;
 insert into public.workstreams(organization_id,project_id,department_id,name) values(org,p_project,'design','Design card submissions')
 on conflict(project_id,department_id,name) do nothing;
 select id into strict stream from public.workstreams where project_id=p_project and department_id='design' and name='Design card submissions' and status in ('active','planned');
 insert into public.deliverables(organization_id,project_id,workstream_id,title,created_by)
 values(org,p_project,stream,task_.title,actor) returning id into deliverable;
 desktop:='https://www.figma.com/design/'||(r.reference->>'file')||'?node-id='||replace(r.reference->>'desktop',':','-')||'&version-id='||(r.reference->>'version');
 mobile:='https://www.figma.com/design/'||(r.reference->>'file')||'?node-id='||replace(r.reference->>'mobile',':','-')||'&version-id='||(r.reference->>'version');
 note:='External Figma design recorded for review against the approved page copy.';
 v:=(public.create_governed_deliverable_version(org,deliverable,task_.title,note,null,
    jsonb_build_object('preview_url',desktop,'source_card',task_id_,'source_card_kind','project_task'),p_client_required,p_request)->>'deliverable_version_id')::uuid;
 insert into private.design_card_versions values(p_request,p_project,'project_task',task_id_,v,actor,jsonb_build_object('external',p_request));
 insert into private.project_team_design_inputs values(v,r.copy_id);
 insert into private.design_page_frame_pairs values(v,desktop,mobile);
 insert into private.work_asset_pins(project_id,card_kind,card_id,asset_kind,asset_id,created_by)
  values(p_project,'page',p_page,'version',v,actor),(p_project,'project_task',task_id_,'version',v,actor);
 update private.external_page_designs set design_id=v where request_id=p_request;
 perform public.submit_governed_deliverable_version(org,v,(select state_version from public.deliverable_versions where id=v),actor,p_request);
 return v;
end;$$;
revoke all on function public.page_figma_reference(uuid,uuid,uuid),public.attest_page_figma_reference(uuid,uuid,uuid,uuid,uuid,uuid,jsonb),
 private.external_page_design_owner(uuid,uuid),public.record_page_figma_design(uuid,uuid,uuid,boolean) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.page_figma_reference(uuid,uuid,uuid),public.record_page_figma_design(uuid,uuid,uuid,boolean) to authenticated;
grant execute on function public.attest_page_figma_reference(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;

-- The recorder may be the nominated reviewer only for this attested external
-- design. The standard review still records a separate decision and rationale.
do $patch$
declare fn text; anchor text;
begin
 fn:=pg_get_functiondef('private.p7_set_assignment(uuid,uuid,uuid,uuid,uuid,text)'::regprocedure);
 anchor:='if not private.p7_eligible_reviewer(p_org,c.project_id,c.department_id,c.created_by,c.owner_id,p_reviewer) then';
 if strpos(fn,anchor)=0 then raise exception 'Missing governed reviewer nomination';end if;
 execute replace(fn,anchor,replace(anchor,' then',' and not private.external_page_design_owner(p_version,p_reviewer) then'));
 fn:=pg_get_functiondef('public.review_governed_deliverable_version(uuid,uuid,bigint,text,text,jsonb,uuid)'::regprocedure);
 anchor:='or not private.p7_eligible_reviewer(p_organization_id,c.project_id,c.department_id,c.created_by,c.deliverable_owner_id,actor) then';
 if strpos(fn,anchor)=0 then raise exception 'Missing governed review decision';end if;
 execute replace(fn,anchor,replace(anchor,' then',' and not private.external_page_design_owner(p_deliverable_version_id,actor) then'));
 fn:=pg_get_functiondef('private.verify_team_figma_source(uuid,uuid,jsonb)'::regprocedure);
 anchor:='design:=private.team_figma_selection(brief);';
 if strpos(fn,anchor)=0 then raise exception 'Missing immutable design source guard';end if;
 execute replace(fn,anchor,anchor||$v$
 if exists(select from private.external_page_designs d where d.design_id=brief.approved_design_version
    and d.reference->>'version' is distinct from p_source->>'file_version') then
   raise exception 'Figma version changed since the external design review.';end if;
 $v$);
end;$patch$;
notify pgrst,'reload schema';
commit;
