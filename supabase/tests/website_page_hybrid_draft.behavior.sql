-- Disposable, fully migrated database only. Run as its fixture administrator.
-- Required psql -v inputs: org, project, page, other_page, actor, work_card,
-- task_card, oauth_client, oauth_session. The actor must be authorized to write
-- the project/page and both work cards. other_page belongs to another project.
-- oauth_session must be an unexpired session for actor and oauth_client.
-- The test modifies fixture data only and always ends with ROLLBACK.
\set ON_ERROR_STOP on
begin;

create temporary table page_draft_fixture(
 org uuid, project uuid, page uuid, other_page uuid, actor uuid,
 work_card uuid, task_card uuid, oauth_client uuid, oauth_session uuid
) on commit drop;
insert into page_draft_fixture values (
 :'org', :'project', :'page', :'other_page', :'actor',
 :'work_card', :'task_card', :'oauth_client', :'oauth_session'
);

create function pg_temp.use_page_draft_claims(p_actor uuid, p_role text,
 p_client uuid default null, p_session uuid default null)
returns void language plpgsql as $$
begin
 perform set_config('request.jwt.claim.sub',coalesce(p_actor::text,''),true);
 perform set_config('request.jwt.claim.role',p_role,true);
 perform set_config('request.jwt.claims',jsonb_strip_nulls(jsonb_build_object(
  'sub',p_actor,'role',p_role,'client_id',p_client,'session_id',p_session
 ))::text,true);
end;$$;

do $$
declare
 f page_draft_fixture;
 first_id uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid();
 first_result jsonb; replay jsonb; result jsonb;
 versions_before bigint; approvals_before bigint;
begin
 select * into strict f from page_draft_fixture;
 perform pg_temp.use_page_draft_claims(f.actor,'authenticated');
 perform private.work_asset_card(f.org,f.project,'page',f.page,true);
 perform private.work_asset_card(f.org,f.project,'engagement_work_item',f.work_card,true);
 perform private.work_asset_card(f.org,f.project,'project_task',f.task_card,true);

 -- Preconditions distinguish a real OAuth grant test from an earlier auth denial.
 if not exists(select from auth.sessions where id=f.oauth_session
  and user_id=f.actor and oauth_client_id=f.oauth_client
  and (not_after is null or not_after>now()))
 then raise exception 'Fixture needs a current matching OAuth session';end if;
 if not exists(select from private.website_inventory_rows(f.org,f.project) r
  where r->>'id'=f.page::text)
 then raise exception 'Fixture page missing';end if;
 if exists(select from private.website_inventory_rows(f.org,f.project) r
  where r->>'id'=f.other_page::text)
 then raise exception 'Foreign-page fixture must be outside the target project';end if;

 -- This migration must not change the function ACL.
 if not has_function_privilege('authenticated',
   'public.save_hybrid_work_draft(uuid,uuid,text,uuid,uuid,uuid,text,text)','execute')
 or not has_function_privilege('hybrid_mcp',
   'public.save_hybrid_work_draft(uuid,uuid,text,uuid,uuid,uuid,text,text)','execute')
 or has_function_privilege('anon',
   'public.save_hybrid_work_draft(uuid,uuid,text,uuid,uuid,uuid,text,text)','execute')
 or has_function_privilege('service_role',
   'public.save_hybrid_work_draft(uuid,uuid,text,uuid,uuid,uuid,text,text)','execute')
 then raise exception 'Draft RPC privilege boundary changed';end if;

 select count(*) into versions_before from private.work_content_versions where project_id=f.project;
 select count(*) into approvals_before from private.project_shared_chat_messages
 where project_id=f.project and evidence->>'action'='website_content_approval';

 first_result:=public.save_hybrid_work_draft(f.org,f.project,'page',f.page,
  first_id,null,'Fixture homepage','First exact page copy');
 if first_result->>'version_id' is distinct from first_id::text
 or first_result->>'card_kind' is distinct from 'page' or first_result->>'state' is distinct from 'draft'
 or first_result->>'card_id' is distinct from f.page::text
 then raise exception 'Native page save receipt differs';end if;
 if (public.work_content_version(f.org,f.project,first_id))->>'body' is distinct from 'First exact page copy'
 then raise exception 'Native page draft cannot reopen';end if;

 replay:=public.save_hybrid_work_draft(f.org,f.project,'page',f.page,
  first_id,null,'Fixture homepage','First exact page copy');
 if replay is distinct from first_result then raise exception 'Identical retry changed receipt';end if;
 if (select count(*) from private.work_content_versions where project_id=f.project)<>versions_before+1
 then raise exception 'Identical retry created another version';end if;

 result:=public.save_hybrid_work_draft(f.org,f.project,'page',f.page,
  second_id,first_id,'Fixture homepage','Second exact page copy');
 if (result->>'version_number')::integer is distinct from 2
 or result->>'document_id' is distinct from first_result->>'document_id'
 or (select body from private.work_content_versions where id=first_id) is distinct from 'First exact page copy'
 then raise exception 'Immutable document history changed';end if;
 replay:=public.retry_work_content_save(f.org,f.project,'page',f.page,first_id);
 if replay is distinct from first_result then raise exception 'Saved page request recovery changed receipt';end if;

 begin
  perform public.save_hybrid_work_draft(f.org,f.project,'page',f.page,
   gen_random_uuid(),first_id,'Fixture homepage','Stale edit');
  raise exception 'Stale page edit was accepted';
 exception when serialization_failure then null;end;
 begin
  perform public.save_hybrid_work_draft(f.org,f.project,'page',f.page,
   first_id,null,'Fixture homepage','Changed original request');
  raise exception 'Changed payload reused an existing request';
 exception when raise_exception then
  if sqlerrm<>'Save request conflicts with an existing revision' then raise;end if;
 end;
 begin
  perform public.save_hybrid_work_draft(f.org,f.project,'page',f.other_page,
   gen_random_uuid(),null,'Foreign page','Must not save');
  raise exception 'Foreign page was accepted';
 exception when insufficient_privilege then null;end;
 begin
  perform public.save_hybrid_work_draft(f.org,f.project,'page',f.page,
   null,null,'Missing request','Must not save');
  raise exception 'Null request was accepted';
 exception when invalid_parameter_value then null;end;
 begin
  perform public.save_hybrid_work_draft(f.org,f.project,'website_page',f.page,
   gen_random_uuid(),null,'Wrong kind','Must not save');
  raise exception 'Unknown card kind was accepted';
 exception when invalid_parameter_value then null;end;

 perform pg_temp.use_page_draft_claims(null,'anon');
 begin
  perform public.save_hybrid_work_draft(f.org,f.project,'page',f.page,
   gen_random_uuid(),null,'Anonymous','Must not save');
  raise exception 'Anonymous page save was accepted';
 exception when insufficient_privilege then null;end;
 perform pg_temp.use_page_draft_claims(f.actor,'authenticated',f.oauth_client,f.oauth_session);
 begin
  perform public.save_hybrid_work_draft(f.org,f.project,'page',f.page,
   gen_random_uuid(),null,'OAuth token with native role','Must not save');
  raise exception 'OAuth client bypassed the native session guard';
 exception when insufficient_privilege then null;end;

 -- Use the normal grant function and a real fixture OAuth session.
 perform pg_temp.use_page_draft_claims(f.actor,'authenticated');
 perform public.set_hybrid_oauth_grant(f.oauth_client,f.org,f.project,true,false);
 perform pg_temp.use_page_draft_claims(f.actor,'hybrid_mcp',f.oauth_client,f.oauth_session);
 perform private.require_hybrid_oauth_grant(f.org,f.project,true);
 begin
  perform public.save_hybrid_work_draft(f.org,f.project,'page',f.page,
   gen_random_uuid(),null,'OAuth page','Must not save');
  raise exception 'OAuth grant was widened to pages';
 exception when invalid_parameter_value then null;end;

 -- Both previously supported OAuth card kinds still work.
 result:=public.save_hybrid_work_draft(f.org,f.project,'engagement_work_item',f.work_card,
  gen_random_uuid(),null,'OAuth Work fixture','Allowed existing Work kind');
 if result->>'card_kind' is distinct from 'engagement_work_item' then raise exception 'OAuth Work kind regressed';end if;
 result:=public.save_hybrid_work_draft(f.org,f.project,'project_task',f.task_card,
  gen_random_uuid(),null,'OAuth Task fixture','Allowed existing Task kind');
 if result->>'card_kind' is distinct from 'project_task' then raise exception 'OAuth Task kind regressed';end if;

 perform pg_temp.use_page_draft_claims(f.actor,'authenticated');
 perform public.set_hybrid_oauth_grant(f.oauth_client,f.org,f.project,false,false);
 perform pg_temp.use_page_draft_claims(f.actor,'hybrid_mcp',f.oauth_client,f.oauth_session);
 begin
  perform public.save_hybrid_work_draft(f.org,f.project,'engagement_work_item',f.work_card,
   gen_random_uuid(),null,'Read-only grant','Must not save');
  raise exception 'Read-only OAuth grant permitted a save';
 exception when insufficient_privilege then null;end;

 if (select count(*) from private.work_content_versions where project_id=f.project)<>versions_before+4
 then raise exception 'Rejected saves persisted or successful saves were lost';end if;
 if (select count(*) from private.work_asset_pins where project_id=f.project
  and card_kind='page' and card_id=f.page and asset_kind='content'
  and asset_id in(first_id,second_id))<>2
 then raise exception 'Native page drafts lost their exact pins';end if;
 if (select count(*) from private.project_shared_chat_messages where project_id=f.project
  and evidence->>'action'='website_content_approval')<>approvals_before
 then raise exception 'Saving a draft created an approval';end if;
end;$$;

rollback;
