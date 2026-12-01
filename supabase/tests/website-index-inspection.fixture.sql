begin;
do $fixture$
declare p uuid;o uuid;a uuid;c uuid;other uuid;page_id uuid;page_url text;ctx jsonb;receipt jsonb;revision integer;
begin
 select pr.id,pr.organization_id,m.user_id into strict p,o,a from public.projects pr join public.organization_memberships m on m.organization_id=pr.organization_id and m.role='system_owner' and m.status='active'
 where pr.archived_at is null and exists(select from private.website_inventory_rows(pr.organization_id,pr.id)x where x->>'url' like 'http%') limit 1;
 select id into strict other from public.projects where organization_id=o and id<>p and archived_at is null limit 1;
 perform set_config('request.jwt.claim.sub',a::text,true);
 select (x->>'id')::uuid,x->>'url' into strict page_id,page_url from private.website_inventory_rows(o,p)x where x->>'url' like 'http%' limit 1;
 insert into public.integration_connections(organization_id,provider,display_name,status,public_config,created_by)
 values(o,'google_search_console','Disposable inspection test','verified','{"site_url":"sc-domain:example.com"}',a) returning id into c;
 insert into public.integration_connection_departments(connection_id,organization_id,department_id,created_by) values(c,o,'development',a);
 insert into public.integration_oauth_credentials(connection_id,organization_id,provider,access_token_ciphertext,access_token_iv,refresh_token_ciphertext,refresh_token_iv,access_token_expires_at,granted_scopes)
 values(c,o,'google_search_console','fixture','fixture','fixture','fixture',now()+interval '1 hour',array['https://www.googleapis.com/auth/webmasters.readonly']);
 revision:=(public.gsc_settings(o,p)->>'revision')::integer;
 perform public.gsc_bind(o,p,c,'sc-domain:example.com',revision);
 ctx:=public.website_index_inspection_scope(o,p,page_id);
 if ctx->>'url' is distinct from page_url then raise exception 'Wrong page URL';end if;
 perform public.commit_website_index_inspection(o,p,page_id,ctx,'{"state":"ready","verdict":"NEUTRAL","lastCrawlTime":"2026-11-01T00:00:00Z"}');
 receipt:=public.website_index_inspection(o,p,page_id);
 if receipt->'result'->>'verdict' is distinct from 'NEUTRAL' or receipt->>'recheck' is distinct from 'false' or receipt->>'observedAt' is null then raise exception 'Saved receipt did not reopen';end if;
 begin
  perform public.commit_website_index_inspection(o,p,page_id,ctx||'{"url":"https://other.example/"}','{"state":"ready"}');
  raise exception 'Changed URL accepted';
 exception when raise_exception then if sqlerrm<>'Page or binding changed' then raise;end if;end;
 begin
  perform public.website_index_inspection(o,other,page_id);raise exception 'Foreign page accepted';
 exception when no_data_found or insufficient_privilege then null;end;
 if has_function_privilege('authenticated','public.commit_website_index_inspection(uuid,uuid,uuid,jsonb,jsonb)','execute') or has_function_privilege('anon','public.website_index_inspection(uuid,uuid,uuid)','execute') then raise exception 'Inspection grants too broad';end if;
 update private.gsc_property_bindings b set revision=b.revision+1 where project_id=p;
 if public.website_index_inspection(o,p,page_id)->>'recheck' is distinct from 'true' then raise exception 'Old binding certified current';end if;
 raise notice 'PASS inspection persistence, dates, changed URL, cross-project isolation, grants, binding invalidation';
end;$fixture$;
rollback;
