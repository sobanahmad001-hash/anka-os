begin;
set local lock_timeout='5s';

-- Both design sources use the existing immutable QA, publication and rollback journal.
alter function private.website_design_publication_current(uuid,uuid,uuid,uuid,uuid)
 rename to website_native_publication_current;
create function private.website_design_publication_current(o uuid,p uuid,e uuid,a uuid,sid uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.website_design_publication_sources; m jsonb; source jsonb; design jsonb; target jsonb; images jsonb;
 claims text:=current_setting('request.jwt.claims',true);
begin
 perform private.website_publication_actor(o,p,e,a);
 select * into s from private.website_design_publication_sources where id=sid and organization_id=o
  and project_id=p and engagement_id=e and created_by=a;
 if not found then raise insufficient_privilege; end if;
 m:=s.proof->'manifest';
 if m->>'renderer' is distinct from 'anka-figma-blocks-v1' then
  return private.website_native_publication_current(o,p,e,a,sid);
 end if;
 if auth.role() is distinct from 'service_role' then raise insufficient_privilege;end if;
 target:=public.get_website_publication_target(o,p,e,a,s.target_id,null)->'target';
 -- Re-run the existing user-level file, page, active draft grant and owner approval checks.
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
 source:=public.website_figma_execution_source(o,p,s.page_id,s.reply_id,(m->>'draft_approval_id')::uuid);
 perform set_config('request.jwt.claims',coalesce(claims,''),true);
 design:=source#>'{source,evidence}';
 select coalesce(jsonb_agg(jsonb_build_object('id',x->'id','checksum',x->'checksum') order by n),'[]')
  into images from jsonb_array_elements(design#>'{build,assets}') with ordinality as assets(x,n);
 if design->>'checksum' is distinct from m->>'payload_checksum' or images is distinct from m->'reviewed_images'
  or design->'page_revision' is distinct from m#>'{scope,page_revision}' or design->>'page_url' is distinct from m#>>'{scope,page_url}'
  or design->>'work_item_id' is distinct from m#>>'{scope,work_item_id}'
  or design#>>'{build,executable}' is distinct from 'true' or m#>>'{scope,page_id}' is distinct from s.page_id::text
  or target->>'site_id' is distinct from m->>'site_id' or target->>'base_url' is distinct from m->>'origin'
  or source#>>'{grant,site_id}' is distinct from m->>'site_id' or source#>>'{grant,base_url}' is distinct from m->>'origin'
  or not exists(select from public.work_items w where w.id::text=design->>'work_item_id' and w.organization_id=o and w.engagement_id=e and w.deleted_at is null)
  or exists(select from private.project_shared_chat_messages newer join private.project_shared_chat_messages original on original.id=s.reply_id
    where newer.project_id=p and newer.organization_id=o and newer.channel='website' and newer.evidence->>'action'='website_figma_build'
    and newer.evidence->>'page_id'=s.page_id::text and (newer.created_at,newer.id)>(original.created_at,original.id))
 then raise exception 'The Figma page, approved assets or destination changed. Review the current source.' using errcode='40001';end if;
 return to_jsonb(s);
end;$$;
revoke all on function private.website_design_publication_current(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function public.website_figma_publication_context(p_org uuid,p_project uuid,p_page uuid,p_reply uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb;e uuid;
begin
 s:=private.website_figma_source(p_org,p_project,p_page,p_reply);
 if not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null)
 then raise insufficient_privilege;end if;
 select w.engagement_id into strict e from public.work_items w join public.engagements g on g.id=w.engagement_id and g.organization_id=w.organization_id
 where w.id::text=s#>>'{evidence,work_item_id}' and w.organization_id=p_org and g.project_id=p_project and w.deleted_at is null;
 perform private.website_publication_actor(p_org,p_project,e,auth.uid());
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'engagement_id',e,'page_id',p_page,'reply_id',p_reply);
end;$$;
revoke all on function public.website_figma_publication_context(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.website_figma_publication_context(uuid,uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
