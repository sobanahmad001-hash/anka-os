begin;

CREATE OR REPLACE FUNCTION private.website_figma_bound_source(p_org uuid, p_project uuid, p_page uuid, p_version uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare source private.project_shared_chat_messages; page jsonb; settings jsonb;
begin
 -- A single-page execution needs the same access checks as the inventory. Reading every
 -- historical design and its image bytes here made the media verification calls time out.
 if auth.uid() is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_read_authorized(p_org,p_project);
 if p_page is not null then perform private.work_asset_card(p_org,p_project,'page',p_page,false); end if;
 select * into strict source from private.project_shared_chat_messages where id=p_version and organization_id=p_org and project_id=p_project and channel='website' and evidence->>'action'='website_figma_build' and evidence->>'page_id'=p_page::text;
 select x into page from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_page::text;
 settings:=public.work_figma_settings(p_org,p_project);
 if page is null or source.evidence->'page_revision' is distinct from page->'revision' or source.evidence->>'page_url' is distinct from page->>'url'
  or source.evidence->'binding_revision' is distinct from settings->'revision' or source.evidence#>>'{build,source,file_key}' is distinct from settings#>>'{file,file_key}' or source.evidence->>'connection_id' is distinct from settings#>>'{file,id}' then raise exception 'Page or Figma connection changed; import and review again'; end if;
 if not exists(select from private.website_page_work_links where project_id=p_project and page_id=p_page and kind='engagement_work_item' and work_id::text=source.evidence->>'work_item_id') then raise insufficient_privilege; end if;
 return to_jsonb(source);
exception when no_data_found then raise insufficient_privilege;
end;$function$;

commit;
