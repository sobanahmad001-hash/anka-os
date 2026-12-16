begin;
set local lock_timeout='5s';

-- Use the original editable text and disclosure labels, in the same pre-order as
-- the block renderer. Images, markup, links and styling are never returned as HTML.
create function private.sphere_figma_transcript(frame jsonb)
returns jsonb language sql immutable set search_path='' as $$
 with recursive layers(node,path) as (
   select frame,array[]::bigint[]
   union all
   select child,path||i from layers cross join lateral
     jsonb_array_elements(node->'children') with ordinality as children(child,i)
 )
 select coalesce(jsonb_agg(case when node->>'kind'='disclosure' then node->>'summary' else node->>'text' end
   order by path),'[]') from layers where node->>'kind' in ('disclosure','heading','paragraph')
$$;

create function private.sphere_draft_owner(p uuid,t uuid)
returns boolean language sql stable set search_path='' as $$
 select auth.role()='authenticated' and auth.uid() is not null and auth.jwt()->>'client_id' is null
   and exists(select from public.projects where id=p and owner_id=auth.uid() and archived_at is null)
   and public.sphere_can_publish(p,'wordpress',t) is true
$$;

-- An assignment remains a real dependency even if someone later unchecks "needs design".
create function private.sphere_draft_design_complete(p uuid,c uuid,s jsonb)
returns boolean language sql stable set search_path='' as $$
 select not exists(select from private.design_assignment_sources d where d.project_id=p and d.source_kind='page' and d.source_id=c
   and not exists(select from private.design_card_versions cv
     join public.deliverable_versions v on v.id=cv.version_id and v.project_id=p
     join private.project_team_design_inputs i on i.design_version=v.id and i.copy_version::text=s->>'copy'
     where cv.project_id=p and cv.card_kind='project_task' and cv.card_id=d.task_id and v.id::text=s->>'design'
       and v.review_status in ('ready_for_client_review','client_reviewing','client_approved','delivered_published')
       and (v.client_approval_required is not true or v.review_status in ('client_approved','delivered_published'))
       and not exists(select from private.design_card_versions later join public.deliverable_versions n on n.id=later.version_id
         where later.project_id=p and later.card_kind='project_task' and later.card_id=d.task_id and n.version_number>v.version_number)))
$$;

create function public.sphere_reviewed_draft(p_project uuid,p_page uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 s jsonb; src private.website_design_publication_sources; q private.website_design_publication_qa;
 a private.website_design_publication_approvals; m jsonb; current_source jsonb; build jsonb;
 work_copy jsonb; seo jsonb; left_frame jsonb; right_frame jsonb; actor uuid:=auth.uid();
 b private.project_work_briefs; assignment jsonb; copy_matches boolean;
begin
 if auth.role() is distinct from 'authenticated' or actor is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 perform public.project_role_work(p_project,'read','page',p_page);
 s:=private.sphere_release_context(p_project,'page',p_page);
 if private.sphere_draft_owner(p_project,(s->>'target')::uuid) is not true then raise insufficient_privilege;end if;
 select * into src from private.website_design_publication_sources where id=(s#>>'{source,id}')::uuid
   and project_id=p_project and target_id=(s->>'target')::uuid and created_by=actor;
 if src.id is null then return null;end if;
 m:=src.proof->'manifest';
 select * into q from private.website_design_publication_qa where id=(s#>>'{source,qa}')::uuid
   and source_id=src.id and created_by=actor and created_at>now()-interval '24 hours';
 select * into a from private.website_design_publication_approvals where id=(s#>>'{source,approval}')::uuid
   and qa_id=q.id and created_by=actor and created_at>now()-interval '24 hours';
 if a.id is null or m->>'renderer' is distinct from 'anka-figma-blocks-v1'
   or m#>>'{scope,page_url}' is distinct from s->>'url' or m->>'origin' is distinct from s->>'destination'
   or m#>>'{source_draft,post_id}' is distinct from s#>>'{paired,post}'
   or nullif(m#>>'{source_draft,version}','') is null then return null;end if;
 -- This reads an existing signed design for comparison, including before Work
 -- had a copy. Its current private grant is checked transactionally on adoption.
 current_source:=private.website_figma_bound_source(src.organization_id,p_project,src.page_id,src.reply_id);
 build:=current_source#>'{evidence,build}';
 if current_source#>>'{evidence,checksum}' is distinct from m->>'payload_checksum'
   or build->'executable' is distinct from 'true'::jsonb or exists (
     select from private.project_shared_chat_messages original join private.project_shared_chat_messages newer
       on newer.project_id=original.project_id and newer.organization_id=original.organization_id
       and newer.channel='website' and newer.evidence->>'action'='website_figma_build' and newer.evidence->>'page_id'=src.page_id::text
       and (newer.created_at,newer.id)>(original.created_at,original.id) where original.id=src.reply_id
   ) then return null;end if;
 left_frame:=private.sphere_figma_transcript(build#>'{frames,desktop}'); right_frame:=private.sphere_figma_transcript(build#>'{frames,mobile}');
 if jsonb_array_length(left_frame)=0 or jsonb_array_length(right_frame)=0 then return null;end if;
 select jsonb_build_object('id',id,'body',body) into work_copy from private.work_content_versions where id=(s->>'copy')::uuid and project_id=p_project;
 select coalesce(btrim(regexp_replace(work_copy->>'body','[[:space:]]+',' ','g'))=
   btrim(regexp_replace(string_agg(line,' ' order by n),'[[:space:]]+',' ','g')),false)
   into copy_matches from jsonb_array_elements_text(left_frame) with ordinality lines(line,n);
 select * into b from private.project_work_briefs where project_id=p_project and source_kind='page' and source_id=p_page;
 assignment:=private.team_figma_selection(b);
 select jsonb_build_object('id',id,'title',fields->>'title','description',fields->>'description') into seo
   from private.page_seo_versions where id=(s->>'seo')::uuid and project_id=p_project and page_id=p_page and page_url=s->>'url';
 return jsonb_build_object('desktop',left_frame,'mobile',right_frame,'copy',work_copy,'copy_matches',copy_matches,'seo',seo,'source',src.id,'qa',q.id,'approval',a.id,
   'post',s#>'{paired,post}','draft_version',m#>'{source_draft,version}','blocks_sha256',m#>'{page,blocks_sha256}',
   'review_note',q.evidence,'package',s->'package','target',s->'target','eligible',coalesce(
     copy_matches and s->>'state'='qa' and s->>'approval' is not null and s->>'seo_matches'='true'
     and private.sphere_blocker(p_project,'page',p_page) is null and private.sphere_draft_design_complete(p_project,p_page,s)
     and exists(select from private.team_review_events r join private.work_content_versions v on v.id=r.copy_version and v.project_id=r.project_id
       where r.project_id=p_project and r.source_kind='page' and r.source_id=p_page and r.actor<>v.author
       and r.copy_version=(s->>'copy')::uuid and r.request_id=(s->>'approval')::uuid and r.action in ('review','approve_copy'))
     and (assignment is null or (assignment->>'status'='approved' and assignment->>'file_key'=build#>>'{source,file_key}'
       and assignment->>'desktop_id'=build#>>'{source,desktop_id}' and assignment->>'mobile_id'=build#>>'{source,mobile_id}'))
     and (build#>>'{source,content,version_id}' is null or build#>>'{source,content,version_id}'=s->>'copy'),false));
end;$$;
revoke all on function private.sphere_figma_transcript(jsonb),private.sphere_draft_owner(uuid,uuid),
 private.sphere_draft_design_complete(uuid,uuid,jsonb),public.sphere_reviewed_draft(uuid,uuid)
 from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.sphere_reviewed_draft(uuid,uuid) to authenticated;

-- On previously unlinked builds only, an immutable Work QA receipt may supply
-- the missing copy identity to the normal team checker. The original design
-- returned to the caller and the insert trigger both retain their exact bytes.
create or replace function private.website_figma_source(p_org uuid,p_project uuid,p_page uuid,p_version uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare src jsonb; ref jsonb; s jsonb; qa jsonb; copy_sha text;
begin
 src:=private.website_figma_bound_source(p_org,p_project,p_page,p_version);
 ref:=src#>'{evidence,build,source}';
 if ref#>>'{content,version_id}' is null and exists(select from private.project_work_briefs
    where project_id=p_project and source_kind='page' and source_id=p_page) then
   s:=private.sphere_release_context(p_project,'page',p_page);
   qa:=s#>'{evidence,qa}';
   if qa->>'method'='signed_wordpress_draft' and qa->>'actor'=auth.uid()::text
     and private.sphere_draft_owner(p_project,(s->>'target')::uuid) and s->>'approved'='true'
     and s->>'client'='false' and s->>'hold'='false' and private.sphere_blocker(p_project,'page',p_page) is null
     and (qa->>'source',qa->>'qa',qa->>'approval',qa->>'copy',qa->>'seo') is not distinct from
         (s#>>'{source,id}',s#>>'{source,qa}',s#>>'{source,approval}',s->>'copy',s->>'seo')
     and exists(select from private.website_design_publication_sources r
       join private.website_design_publication_qa checked on checked.source_id=r.id and checked.id=(qa->>'qa')::uuid
       join private.website_design_publication_approvals signed on signed.qa_id=checked.id and signed.id=(qa->>'approval')::uuid
       where r.id=(qa->>'source')::uuid and signed.created_by=auth.uid() and checked.created_by=auth.uid()
       and least(checked.created_at,signed.created_at)>now()-interval '24 hours'
       and r.reply_id=p_version and r.organization_id=p_org and r.project_id=p_project and r.page_id=p_page and r.created_by=auth.uid()
       and r.proof#>>'{manifest,payload_checksum}'=src#>>'{evidence,checksum}') then
     select encode(sha256(convert_to(body,'UTF8')),'hex') into strict copy_sha from private.work_content_versions
       where project_id=p_project and id=(qa->>'copy')::uuid;
     ref:=jsonb_set(ref,'{content}',jsonb_build_object('version_id',qa->>'copy','checksum',copy_sha,'design_version_id',s->>'design'));
   end if;
 end if;
 perform private.verify_team_figma_source(p_project,p_page,ref);
 return src;
end;$$;

do $migration$
declare fn text; anchor text;
begin
 fn:=pg_get_functiondef('public.sphere_delivery_evidence(uuid,text,uuid,text,jsonb)'::regprocedure);
 anchor:='jsonb_build_object(''manager'',manager,''granted'',granted';
 if strpos(fn,anchor)=0 then raise exception 'Missing delivery reader';end if;
 fn:=replace(fn,anchor,'jsonb_build_object(''can_review_signed_draft'',p_kind=''page'' and granted and private.sphere_draft_owner(p_project,target),''manager'',manager,''granted'',granted');
 anchor:='elsif p_action=''qa'' and p_kind=''page'' and s->>''state''=''qa'' then';
 if strpos(fn,anchor)=0 then raise exception 'Missing Work QA action';end if;
 fn:=replace(fn,anchor,$new$
 elsif p_action='qa' and p_kind='page' and p_input->>'method'='signed_wordpress_draft' then
   fields:=public.sphere_reviewed_draft(p_project,p_card);
   if fields->'eligible' is distinct from 'true'::jsonb
     or (p_input @> '{"checks":{"wording":true,"desktop":true,"mobile":true,"forms":true,"links":true,"fonts":true,"media":true,"seo_saved":true}}') is not true
     or (fields->>'source',fields->>'qa',fields->>'approval',fields#>>'{copy,id}',fields#>>'{seo,id}')
         is distinct from (p_input->>'source',p_input->>'qa',p_input->>'approval',p_input->>'copy',p_input->>'seo')
     then raise exception 'Review the current signed draft, approved copy, assigned design and saved SEO first.';end if;
   proof:=jsonb_build_object('method','signed_wordpress_draft','note',note,'source',fields->'source','qa',fields->'qa',
     'approval',fields->'approval','copy',fields#>'{copy,id}','seo',fields#>'{seo,id}','draft',fields->'post',
     'draft_version',fields->'draft_version','blocks_sha256',fields->'blocks_sha256','checks',p_input->'checks',
     'seo_evidence','saved_in_anka','live_seo_verification','required');
 $new$||anchor);
 anchor:='return jsonb_build_object(''id'',req);';
 if strpos(fn,anchor)=0 then raise exception 'Missing delivery receipt';end if;
 fn:=replace(fn,anchor,$new$
 if proof->>'method'='signed_wordpress_draft' then
   -- The receipt is visible in this transaction only. If the ordinary owner
   -- execution check fails, its new QA record rolls back with it.
   select public.website_figma_execution_source(org,p_project,r.page_id,r.reply_id,
     (r.proof#>>'{manifest,draft_approval_id}')::uuid) into strict fields
     from private.website_design_publication_sources r where r.id=(s#>>'{source,id}')::uuid;
   if fields#>>'{grant,post_id}' is distinct from s#>>'{paired,post}' or fields#>>'{grant,target_id}' is distinct from s#>>'{paired,draft}'
     or fields#>>'{grant,base_url}' is distinct from s->>'destination' or fields#>>'{grant,site_id}' is distinct from (
       select r.proof#>>'{manifest,site_id}' from private.website_design_publication_sources r where r.id=(s#>>'{source,id}')::uuid)
     then raise exception 'The approved private draft or its destination changed.';end if;
 end if;
 $new$||anchor);
 execute fn;
 -- Invalidate adopted QA and its dependent authorization when an assignment is
 -- outstanding. Ordinary HTML QA and existing release/dependency holds are intact.
 fn:=pg_get_functiondef('private.sphere_release_context(uuid,text,uuid)'::regprocedure);
 anchor:='if authz is not null and not private.sphere_permitted';
 if strpos(fn,anchor)=0 then raise exception 'Missing release authorization boundary';end if;
 execute replace(fn,anchor,$new$if k='page' and audit#>>'{qa,method}'='signed_wordpress_draft'
   and not private.sphere_draft_design_complete(p,c,info) then audit:=audit-'qa'-'authorize'; authz:=null; end if;
 $new$||anchor);
 -- The owner enters the existing exact-source publication controls. Keep the
 -- delegated staging-only transport separate. Both routes still require live SEO.
 fn:=pg_get_functiondef('public.sphere_wordpress_readiness(uuid,uuid,uuid)'::regprocedure);
 anchor:='s#>>''{evidence,qa,preview,digest}'' is null';
 if strpos(fn,anchor)=0 then raise exception 'Missing page readiness QA check';end if;
 execute replace(fn,anchor,'('||anchor||' and s#>>''{evidence,qa,method}'' is distinct from ''signed_wordpress_draft'')');
end;$migration$;
notify pgrst,'reload schema';
commit;
