begin;
set local lock_timeout='5s';

-- Figma builds use the existing immutable Website message/version store.
-- Only the authenticated Edge importer can attest to Figma provider content.
create function public.commit_website_figma_builds(p_org uuid,p_project uuid,p_actor uuid,p_revision bigint,p_sources jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb; settings jsonb; page jsonb; previous uuid; saved private.project_shared_chat_messages; payload jsonb; result jsonb:='[]'; work uuid; old_claims text;
begin
 if auth.role() is distinct from 'service_role' or p_actor is null then raise insufficient_privilege; end if;
 if jsonb_typeof(p_sources) is distinct from 'array' or jsonb_array_length(p_sources) not between 1 and 24 or octet_length(p_sources::text)>2000000 then raise exception 'Bounded page batch required'; end if;
 old_claims:=current_setting('request.jwt.claims',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated')::text,true);
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_write_authorized(p_org,p_project);
 perform pg_advisory_xact_lock(hashtextextended(p_project::text,89));
 settings:=public.work_figma_settings(p_org,p_project);
 if (settings->>'revision')::bigint is distinct from p_revision or settings->'file'->>'file_key' is null then raise exception 'Figma project binding changed'; end if;
 if (select count(distinct x->>'page_id') from jsonb_array_elements(p_sources)x)<>jsonb_array_length(p_sources) then raise exception 'Duplicate page mapping'; end if;
 for s in select * from jsonb_array_elements(p_sources) loop
  page:=null;work:=null;
  select x into page from private.website_inventory_rows(p_org,p_project)x where x->>'id'=s->>'page_id';
  if page is null then raise insufficient_privilege; end if;
  perform private.work_asset_card(p_org,p_project,'page',(s->>'page_id')::uuid,true);
  select l.work_id into work from private.website_page_work_links l where l.project_id=p_project and l.page_id=(s->>'page_id')::uuid and l.kind='engagement_work_item';
  if work is null then raise exception 'This inventory page needs its canonical Work card before importing'; end if;
  perform private.work_asset_card(p_org,p_project,'engagement_work_item',work,true);
  if s#>>'{build,schema}' is distinct from 'anka.figma-website-build.v1' or s#>>'{build,renderer}' is distinct from 'anka-figma-blocks-v1'
   or s#>>'{build,source,file_key}' is distinct from settings#>>'{file,file_key}' or coalesce(s#>>'{build,source,file_version}','')='' then raise exception 'Provider source required'; end if;
  payload:=jsonb_build_object('action','website_figma_build','page_id',s->>'page_id','previous',s->'previous','page_revision',page->'revision','page_url',page->>'url','page_title',coalesce(page->>'title',page->>'path'),'work_item_id',work,'binding_revision',p_revision,'connection_id',settings#>>'{file,id}','build',s->'build');
  payload:=payload||jsonb_build_object('checksum',encode(extensions.digest(payload::text,'sha256'),'hex'));
  select * into saved from private.project_shared_chat_messages where id=(s->>'id')::uuid;
  if found then
   if saved.organization_id<>p_org or saved.project_id<>p_project or saved.author_id<>p_actor or saved.evidence is distinct from payload then raise exception 'Original import request differs'; end if;
  else
   select m.id into previous from private.project_shared_chat_messages m where m.organization_id=p_org and m.project_id=p_project and m.channel='website' and m.evidence->>'action'='website_figma_build' and m.evidence->>'page_id'=s->>'page_id' order by m.created_at desc,m.id desc limit 1;
   if previous is distinct from nullif(s->>'previous','')::uuid then raise exception 'Page design source changed; reopen before importing'; end if;
   insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence)
   values((s->>'id')::uuid,p_org,p_project,'website',p_actor,'Figma source version saved for page '||coalesce(page->>'title',page->>'path')||'. Review desktop, mobile and conversion limitations before draft execution.','assistant',payload) returning * into saved;
  end if;
  result:=result||jsonb_build_array(to_jsonb(saved));
 end loop;
 perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 return result;
end;$$;
revoke all on function public.commit_website_figma_builds(uuid,uuid,uuid,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.commit_website_figma_builds(uuid,uuid,uuid,bigint,jsonb) to service_role;

create function public.read_website_figma_builds(p_org uuid,p_project uuid,p_page uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_read_authorized(p_org,p_project);
 if p_page is not null then perform private.work_asset_card(p_org,p_project,'page',p_page,false); end if;
 return (select coalesce(jsonb_agg(to_jsonb(m) order by m.created_at desc,m.id desc),'[]') from private.project_shared_chat_messages m where m.organization_id=p_org and m.project_id=p_project and m.channel='website' and m.evidence->>'action' in ('website_figma_build','website_figma_build_approval','website_figma_build_receipt') and (p_page is null or m.evidence->>'page_id'=p_page::text));
end;$$;

create function public.read_website_figma_build_request(p_org uuid,p_project uuid,p_ids uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or coalesce(cardinality(p_ids),0) not between 1 and 24 then raise insufficient_privilege; end if;
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_read_authorized(p_org,p_project);
 return(select coalesce(jsonb_agg(to_jsonb(m)),'[]') from private.project_shared_chat_messages m where m.organization_id=p_org and m.project_id=p_project and m.channel='website' and m.evidence->>'action'='website_figma_build' and m.id=any(p_ids));
end;$$;
revoke all on function public.read_website_figma_build_request(uuid,uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.read_website_figma_build_request(uuid,uuid,uuid[]) to authenticated;

create function private.website_figma_source(p_org uuid,p_project uuid,p_page uuid,p_version uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source private.project_shared_chat_messages; page jsonb; settings jsonb;
begin
 perform public.read_website_figma_builds(p_org,p_project,p_page);
 select * into strict source from private.project_shared_chat_messages where id=p_version and organization_id=p_org and project_id=p_project and channel='website' and evidence->>'action'='website_figma_build' and evidence->>'page_id'=p_page::text;
 select x into page from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_page::text;
 settings:=public.work_figma_settings(p_org,p_project);
 if page is null or source.evidence->'page_revision' is distinct from page->'revision' or source.evidence->>'page_url' is distinct from page->>'url'
  or source.evidence->'binding_revision' is distinct from settings->'revision' or source.evidence#>>'{build,source,file_key}' is distinct from settings#>>'{file,file_key}' or source.evidence->>'connection_id' is distinct from settings#>>'{file,id}' then raise exception 'Page or Figma connection changed; import and review again'; end if;
 if not exists(select from private.website_page_work_links where project_id=p_project and page_id=p_page and kind='engagement_work_item' and work_id::text=source.evidence->>'work_item_id') then raise insufficient_privilege; end if;
 return to_jsonb(source);
exception when no_data_found then raise insufficient_privilege;
end;$$;

create function public.website_figma_draft_target(p_org uuid,p_project uuid,p_page uuid,p_version uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb; target private.hybrid_wordpress_draft_targets; destination jsonb;
begin
 source:=private.website_figma_source(p_org,p_project,p_page,p_version);
 perform private.website_write_authorized(p_org,p_project);
 if auth.uid() is null or not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege; end if;
 select * into strict target from private.hybrid_wordpress_draft_targets t where t.organization_id=p_org and t.project_id=p_project and t.card_kind='engagement_work_item' and t.card_id::text=source#>>'{evidence,work_item_id}' and t.user_id=auth.uid() and t.revoked_at is null and private.website_design_active_draft_grant(t) and t.verified_at<=now() and t.verified_at>now()-interval '7 days';
 destination:=jsonb_build_object('target_id',target.id,'base_url',target.base_url,'site_id',target.site_id,'card_id',target.card_id,'draft_only',true);
 return destination||jsonb_build_object('checksum',encode(extensions.digest(destination::text,'sha256'),'hex'));
exception when no_data_found then raise exception 'A verified draft target for this page is required';
end;$$;

create function public.approve_website_figma_build(p_org uuid,p_project uuid,p_page uuid,p_version uuid,p_request uuid,p_checksum text,p_target uuid,p_destination_checksum text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb; target private.hybrid_wordpress_draft_targets; payload jsonb; saved private.project_shared_chat_messages;
begin
 source:=private.website_figma_source(p_org,p_project,p_page,p_version);
 perform private.website_write_authorized(p_org,p_project);
 if auth.uid() is null or not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege; end if;
 if source#>>'{evidence,checksum}' is distinct from p_checksum or source#>>'{evidence,build,executable}' is distinct from 'true' then raise exception 'Resolve unsupported layers before approving this version'; end if;
 if public.website_figma_draft_target(p_org,p_project,p_page,p_version)->>'checksum' is distinct from p_destination_checksum then raise exception 'Draft destination changed; reopen and review it again'; end if;
 select * into strict target from private.hybrid_wordpress_draft_targets t where t.id=p_target and t.organization_id=p_org and t.project_id=p_project and t.card_kind='engagement_work_item' and t.card_id::text=source#>>'{evidence,work_item_id}' and t.user_id=auth.uid() and t.revoked_at is null and private.website_design_active_draft_grant(t) and t.verified_at<=now() and t.verified_at>now()-interval '7 days';
 payload:=jsonb_build_object('action','website_figma_build_approval','page_id',p_page,'version_id',p_version,'checksum',p_checksum,'target_id',target.id,'destination_checksum',p_destination_checksum,'renderer','anka-figma-blocks-v1');
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,824));
 select * into saved from private.project_shared_chat_messages where id=p_request;
 if found then
  if saved.project_id<>p_project or saved.organization_id<>p_org or saved.author_id<>auth.uid() or saved.evidence is distinct from payload then raise exception 'Original approval request differs'; end if;
 else
  insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence) values(p_request,p_org,p_project,'website',auth.uid(),'Owner reviewed both Figma breakpoints and conversion limitations. Exact saved version approved for editable WordPress draft only.','user',payload) returning * into saved;
 end if;
 return to_jsonb(saved);
exception when no_data_found then raise exception 'A verified draft target for this page is required';
end;$$;

create function public.website_figma_execution_source(p_org uuid,p_project uuid,p_page uuid,p_version uuid,p_approval uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb; approval private.project_shared_chat_messages; target private.hybrid_wordpress_draft_targets;
begin
 source:=private.website_figma_source(p_org,p_project,p_page,p_version);
 perform private.website_write_authorized(p_org,p_project);
 if not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege; end if;
 select * into strict approval from private.project_shared_chat_messages where id=p_approval and project_id=p_project and organization_id=p_org and author_id=auth.uid() and role='user' and evidence->>'action'='website_figma_build_approval' and evidence->>'version_id'=p_version::text and evidence->>'page_id'=p_page::text and evidence->>'checksum'=source#>>'{evidence,checksum}' and created_at>now()-interval '24 hours';
 if public.website_figma_draft_target(p_org,p_project,p_page,p_version)->>'checksum' is distinct from approval.evidence->>'destination_checksum' then raise exception 'Approved draft destination changed'; end if;
 select * into strict target from private.hybrid_wordpress_draft_targets t where t.id=(approval.evidence->>'target_id')::uuid and t.project_id=p_project and t.organization_id=p_org and t.card_kind='engagement_work_item' and t.card_id::text=source#>>'{evidence,work_item_id}' and t.user_id=auth.uid() and t.revoked_at is null and private.website_design_active_draft_grant(t) and t.verified_at<=now() and t.verified_at>now()-interval '7 days'
 and exists(select from public.organization_memberships m where m.organization_id=p_org and m.user_id=t.verified_by and m.member_kind='team' and m.status='active' and m.role in ('system_owner','operations_admin'));
 perform private.work_asset_card(p_org,p_project,target.card_kind,target.card_id,true);
 return jsonb_build_object('source',source,'approval',to_jsonb(approval),'grant',jsonb_build_object('organization_id',p_org,'project_id',p_project,'card_kind',target.card_kind,'card_id',target.card_id,'target_id',target.id,'base_url',target.base_url,'site_id',target.site_id,'draft_only',true));
exception when no_data_found then raise insufficient_privilege;
end;$$;
revoke all on function private.website_figma_source(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.read_website_figma_builds(uuid,uuid,uuid),public.website_figma_draft_target(uuid,uuid,uuid,uuid),public.approve_website_figma_build(uuid,uuid,uuid,uuid,uuid,text,uuid,text),public.website_figma_execution_source(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_website_figma_builds(uuid,uuid,uuid),public.website_figma_draft_target(uuid,uuid,uuid,uuid),public.approve_website_figma_build(uuid,uuid,uuid,uuid,uuid,text,uuid,text),public.website_figma_execution_source(uuid,uuid,uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
