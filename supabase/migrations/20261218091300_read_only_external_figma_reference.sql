begin;
set local lock_timeout='5s';

-- Preview uses a single snapshot. The authenticated organization owner already
-- meets the current team/member requirements of the locking write guards.
create function private.owner_figma_reference_snapshot(p_org uuid,p_project uuid,p_page uuid,p_build uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare original jsonb;
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or private.sphere_page_copy_owner(p_project,auth.uid()) is not true
   or private.can_access_project(p_project) is not true then raise insufficient_privilege;end if;
 select to_jsonb(m) into strict original
 from private.project_shared_chat_messages m
 join public.projects p on p.id=m.project_id and p.organization_id=m.organization_id
 join private.work_figma_files f on f.project_id=p.id and f.revision::text=m.evidence->>'binding_revision'
   and f.connection_id::text=m.evidence->>'connection_id' and f.file_key=m.evidence#>>'{build,source,file_key}'
 where m.id=p_build and m.organization_id=p_org and m.project_id=p_project and m.channel='website'
 and m.evidence->>'action'='website_figma_build' and m.evidence->>'page_id'=p_page::text
 and exists(select from private.work_figma_choices(p_org,p_project) c where c.id=f.connection_id and c.file_key=f.file_key)
 and exists(select from private.website_inventory_rows(p_org,p_project) page
  where page->>'id'=p_page::text and page->'revision'=m.evidence->'page_revision'
    and page->>'url'=m.evidence->>'page_url')
 and exists(select from private.website_page_work_links w where w.project_id=p_project and w.page_id=p_page
   and w.kind='engagement_work_item' and w.work_id::text=m.evidence->>'work_item_id');
 return original;
exception when no_data_found then
 raise exception 'The page, its Work card or the selected Figma connection changed. Reopen the page design.' using errcode='42501';
end;$$;
revoke all on function private.owner_figma_reference_snapshot(uuid,uuid,uuid,uuid)
 from public,anon,authenticated,anka_design_only,service_role;

do $patch$
declare fn text; anchor text;
begin
 fn:=pg_get_functiondef('public.page_figma_reference(uuid,uuid,uuid)'::regprocedure);
 anchor:='original:=private.website_figma_bound_source(org,p_project,p_page,p_build);';
 if strpos(fn,anchor)=0 then raise exception 'Missing external frame read boundary';end if;
 execute replace(fn,anchor,'original:=private.owner_figma_reference_snapshot(org,p_project,p_page,p_build);');

 -- Keep the original member/project/website/page locking checks when recording
 -- a new human submission. Replay has its existing receipt and owner checks.
 fn:=pg_get_functiondef('public.record_page_figma_design(uuid,uuid,uuid,boolean)'::regprocedure);
 anchor:='current_ref:=public.page_figma_reference(p_project,p_page,r.original_id);';
 if strpos(fn,anchor)=0 then raise exception 'Missing external frame submission boundary';end if;
 execute replace(fn,anchor,$body$perform private.website_figma_bound_source(
   (select organization_id from public.projects where id=p_project),p_project,p_page,r.original_id);
 $body$||anchor);
end;$patch$;
notify pgrst,'reload schema';
commit;
