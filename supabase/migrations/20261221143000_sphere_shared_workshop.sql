-- Shared Project Work is a projection. Assignment, editing and release RPCs
-- continue to use their original grants. Never expand private.team_threads:
-- other RPCs use that function to authorize private draft recovery.
create or replace function private.sphere_shared_sources(p uuid)
returns table(kind text,id uuid,title text,task uuid)
language plpgsql stable security invoker set search_path='' as $$
declare org uuid;
begin
 if auth.role() is distinct from 'anka_design_only' or auth.uid() is null or auth.jwt()->>'client_id' is not null
  or not exists(select from public.my_project_work_roles() r where r.project_id=p and r.lanes && array['manager','content','marketing','design'])
  then raise insufficient_privilege; end if;
 select organization_id into strict org from public.projects where projects.id=p and archived_at is null;
 return query
 with sources as materialized (select * from private.project_work_sources(org,p,true,true)),
 assignments as materialized (
   select t.id,t.title::text,d.source_kind,d.source_id
   from public.tasks t left join private.design_assignment_sources d on d.task_id=t.id and d.project_id=p
   where t.project_id=p and t.organization_id=org and t.archived_at is null and t.department_id='design'
 )
 select s.kind,s.id,s.label,a.id from sources s left join assignments a on a.source_kind=s.kind and a.source_id=s.id
 union all
 select coalesce(a.source_kind,'design_assignment'),coalesce(a.source_id,a.id),a.title,a.id from assignments a
 where a.source_kind is null or (a.source_kind like 'guideline\_%' and a.source_id=p
     and not exists(select from sources s where s.kind=a.source_kind and s.id=a.source_id))
 union all
 select 'work_item',w.id,w.title::text,null::uuid from public.work_items w
 where w.project_id=p and w.organization_id=org and w.department_id='design' and w.deleted_at is null;
end;$$;

-- Only shared deliverables, approved guidance and discussion attachments.
-- Copy text loads on selection. Personal drafts, AI turns, notes and provider
-- details are never included in a library result.
create or replace function private.sphere_workshop_library(p uuid,k text,source uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 result jsonb; guide jsonb; d private.delivery_sources; brand private.delivery_brand;
begin
 if not exists(select from public.my_project_work_roles() r where r.project_id=p)
    or k is null or source is null or (k='library' and source<>p) then raise insufficient_privilege; end if;
 select ds.* into d from private.delivery_sources ds join private.work_figma_files f
    on f.project_id=p and f.revision=ds.revision and f.file_key=ds.file_key
    join public.integration_connections c on c.id=f.connection_id and c.status='verified' and c.archived_at is null
    where ds.project_id=p;
 select * into brand from private.delivery_brand where project_id=p order by version desc limit 1;
 select jsonb_strip_nulls(jsonb_build_object('summary',left(l.active->>'summary',3000),'revision',l.revision,
    'services',(select string_agg(replace(t,'_',' '),', ') from jsonb_array_elements_text(l.active->'tracks') t),
    'direction',left(l.decisions#>>'{2,note}',1500),'identity',left(l.decisions#>>'{3,note}',1500),
    'search',left(l.decisions#>>'{4,note}',1500),'system',left(l.decisions#>>'{5,note}',1500)))
 into guide from private.sphere_production_log l where l.project_id=p and l.active<>'{}' order by l.revision desc limit 1;
 with visible as materialized (select t.* from private.sphere_shared_sources(p) t
      where k='library' or (t.kind=k and t.id=source)),
 discussion as materialized (
   select m.*,m.actor<>auth.uid() and m.seq>coalesce(r.seen,0) as unread from private.team_discussion m
   join visible t on t.kind=m.kind and t.id=m.source_id
   left join private.team_reads r on r.project_id=p and r.kind=m.kind and r.source_id=m.source_id and r.actor=auth.uid()
   where m.project_id=p
 ), counts as (
   select m.kind,m.source_id,count(*) filter(where m.unread) unread,
     count(*) filter(where m.unread and m.mention=auth.uid()) mentions,
     max(m.created_at) updated,(array_agg(left(m.body,150) order by m.seq desc))[1] excerpt
   from discussion m group by m.kind,m.source_id
 ), attachments as (
   select m.kind,m.source_id,jsonb_agg(jsonb_build_object('name',f.filename,'bytes',f.bytes,
     'path',f.path,'created',m.created_at,'owner',a.full_name) order by m.seq desc,f.position) files
   from discussion m join private.workshop_files f on f.discussion=m.id and f.question is null
   left join public.profiles a on a.id=m.actor group by m.kind,m.source_id
 )
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'kind',s.kind,'id',s.id,'title',s.title,'writer',w.full_name,'designer',a.full_name,'due',plan.due,
    'channel',coalesce(i.channel,ma.channel),'brief',case when k<>'library' then left(i.brief,3000) end,
    'unread',coalesce(m.unread,0),'mentions',coalesce(m.mentions,0),'updated',m.updated,
    'files',coalesce(f.files,'[]'),'excerpt',m.excerpt,
    'frames',case when s.kind='page' then private.sphere_frame_choice(d,s.id) end,
    'copy',case when v.id is not null and b.ready then jsonb_build_object(
       'number',v.version,'approved',coalesce(b.copy_approved_version=v.id or b.approved_version=v.id,false),
       'owner',author.full_name,'keywords',b.detail->>'keywords','seo_title',b.detail->>'seo_title',
       'seo_description',b.detail->>'seo_description','body',case when k<>'library' then v.body end,
       'instructions',case when k<>'library' then b.detail->>'instructions' end,'cta',b.detail->>'cta') end,
    'history',case when k<>'library' and b.version_id is not null then (
     select jsonb_agg(to_jsonb(h) order by h.number desc) from (
       select prior.version as number,prior.body,prior.created_at as created
       from private.work_content_versions head
       join private.work_content_versions prior on prior.project_id=head.project_id and prior.document_id=head.document_id
       where head.project_id=p and head.id=b.version_id and prior.version<head.version
         and exists(select from private.team_activity a where a.project_id=p and a.kind=s.kind
           and a.source_id=s.id and a.action='copy_submitted' and a.version_number=prior.version)
       order by prior.version desc limit 5
     ) h) end,
    'design',art.data
 )) order by s.title,s.kind,s.id),'[]'::jsonb) into result
 from visible s
 left join counts m on m.kind=s.kind and m.source_id=s.id
 left join attachments f on f.kind=s.kind and f.source_id=s.id
 left join private.team_work_plan plan on plan.project_id=p and plan.source_kind=s.kind and plan.source_id=s.id
 left join private.sphere_plan_items i on i.project_id=p and i.source_kind=s.kind and i.source_id=s.id
 left join private.marketing_activity_details ma on ma.project_id=p and ma.record_kind=s.kind and ma.record_id=s.id
 left join public.profiles w on w.id=plan.assignee
 left join public.tasks t on t.id=s.task and t.project_id=p
 left join public.work_items wi on s.kind='work_item' and wi.id=s.id and wi.project_id=p
 left join public.profiles a on a.id=coalesce(t.assigned_to,wi.assignee_id)
 left join private.project_work_briefs b on b.project_id=p and b.source_kind=s.kind and b.source_id=s.id
 left join private.work_content_versions v on v.project_id=p and v.id=b.version_id and b.ready
 left join public.profiles author on author.id=v.author
 left join lateral (
    select jsonb_build_object('number',dv.version_number,'status',dv.review_status,'owner',u.full_name,
      'approved',coalesce(b.approved_design_version=dv.id and b.approved_version=v.id and vi.copy_version=v.id,false),
      'stale',vi.copy_version is not null and vi.copy_version is distinct from v.id,
      'desktop',fp.desktop_url,'mobile',fp.mobile_url,'figma',dv.preview_metadata->>'preview_url',
      'filename',ff.file_name,'path',case when private.team_file_read(ff.storage_path) then ff.storage_path end) as data
    from private.design_card_versions dc join public.deliverable_versions dv on dv.id=dc.version_id and dv.project_id=p
    left join private.project_team_design_inputs vi on vi.design_version=dv.id
    left join private.design_page_frame_pairs fp on fp.version_id=dv.id
    left join public.profiles u on u.id=dc.author_id
    left join public.files ff on ff.id=dv.file_id and ff.project_id=p and ff.archived_at is null and ff.storage_bucket='work-card-files'
    where dc.project_id=p and ((dc.card_kind='project_task' and dc.card_id=s.task)
      or (s.kind='work_item' and dc.card_kind='work_item' and dc.card_id=s.id))
      and dv.review_status in ('ready_for_internal_review','ready_for_client_review','client_reviewing','client_approved','delivered_published')
    order by dv.version_number desc limit 1
 ) art on true;
 if k<>'library' and jsonb_array_length(result)<>1 then raise insufficient_privilege; end if;
 return jsonb_build_object('project',p,'items',result,'guide',guide,'file',d.file_key,'version',d.file_version,
   'brand',case when brand.version is not null then case when d.project_id=p and private.brand_current(brand,d)
     then jsonb_build_object('version',brand.version,'guide',brand.guide) else '{"stale":true}'::jsonb end end);
end;$$;
revoke all on function private.sphere_shared_sources(uuid),private.sphere_workshop_library(uuid,text,uuid)
 from public,anon,authenticated,anka_design_only,service_role;

-- Keep the existing API guard, request identifiers, attachment validation,
-- author-only private questions and review checks. Reject unexpected drift.
do $migration$
declare src text; a text; b text;
begin
 src:=pg_get_functiondef('public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure);
 for a,b in select * from (values
 ($a$  if topic then
    if actor is null$a$,$b$  if p_action='library' then
    return private.sphere_workshop_library(p_project,p_kind,p_source);
  end if;
  if topic then
    if actor is null$b$),
 ($a$  if not found then raise insufficient_privilege; end if;
  end if;
  select p.organization_id,p.name$a$,$b$  if not found then
    if p_action is null or p_action not in ('read','seen','post','prepare','execution','recover') then raise insufficient_privilege;end if;
    select s.kind,s.id,s.title,s.task,false as can_write_copy,false as manager into item
      from private.sphere_shared_sources(p_project) s where s.kind=p_kind and s.id=p_source;
    if not found then raise insufficient_privilege;end if;
  end if;
  end if;
  select p.organization_id,p.name$b$),
 ($a$and (g.lane='content' or item.kind in ('engagement_work_item','project_task'))
        and item.kind in ('page','guideline_general','engagement_work_item','project_task')$a$,$b$and g.lane in ('content','marketing')$b$),
 ($a$and g.project_id=p_project and g.user_id=m.user_id and (
           exists(select from public.tasks t where t.id=item.task and t.assigned_to=m.user_id)
           or (item.kind='work_item' and exists(select from public.work_items w where w.id=item.id and w.assignee_id=m.user_id)))$a$,
 $b$and g.project_id=p_project and g.user_id=m.user_id$b$)
 ) patches(old,new) loop
  if cardinality(string_to_array(src,a))<>2 then raise exception 'Check collaboration before applying Workshop changes: %',left(a,40);end if;
  src:=replace(src,a,b);
 end loop;
 execute src;
 -- This extension is only for shared discussion objects. A private upload
 -- retains all prior author and assignment checks, including after reassignment.
 src:=pg_get_functiondef('private.workshop_object_allowed(text,boolean)'::regprocedure);
 a:='return exists(select from private.team_threads(msg.project_id) t where t.kind=msg.kind and t.id=msg.source_id);';
 if cardinality(string_to_array(src,a))<>2 then raise exception 'Review Workshop storage policy';end if;
 execute replace(src,a,$q$if parts[3]='post' then
   if not exists(select from public.my_project_work_roles() r where r.project_id=msg.project_id)
     then return false;end if;
   return exists(select from private.sphere_shared_sources(msg.project_id) s where s.kind=msg.kind and s.id=msg.source_id);
 end if;
 $q$||a);
 -- Reuse the existing read policy. A submitted design may be opened by
 -- current project teammates. Work in progress and archived objects stay private.
 src:=pg_get_functiondef('private.team_file_read(text)'::regprocedure);
 a:='select auth.uid() is not null and auth.role()';
 if cardinality(string_to_array(src,a))<>2 then raise exception 'Review shared design access';end if;
 execute replace(src,a,$q$select (auth.role()='anka_design_only' and auth.uid() is not null
  and auth.jwt()->>'client_id' is null and exists (
   select from public.files f
   join public.deliverable_versions v on v.file_id=f.id and v.project_id=f.project_id
   join private.design_card_versions dc on dc.version_id=v.id and dc.project_id=v.project_id
   join public.my_project_work_roles() r on r.project_id=f.project_id
   where f.storage_path=p_path and f.archived_at is null and f.storage_bucket='work-card-files'
     and v.review_status in ('ready_for_internal_review','ready_for_client_review','client_reviewing','client_approved','delivered_published')
     and exists(select from private.sphere_shared_sources(r.project_id) t
       where (dc.card_kind='project_task' and dc.card_id=t.task)
          or (dc.card_kind='work_item' and t.kind='work_item' and dc.card_id=t.id))
 )) or auth.uid() is not null and auth.role()$q$);
 -- A project conversation uses exactly the same frame choices as Library.
 src:=pg_get_functiondef('private.sphere_workshop_frames(uuid,uuid)'::regprocedure);
 a:='from private.team_threads(p) t';
 if cardinality(string_to_array(src,a))<>2 then raise exception 'Review Workshop Figma scope';end if;
 execute replace(src,a,'from private.sphere_shared_sources(p) t');
end;$migration$;
