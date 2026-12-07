-- Disposable PostgreSQL fixture only, with dependency adapters supplied separately.
begin;
do $$declare o uuid:='30000000-0000-4000-8000-000000000001';p uuid:='30000000-0000-4000-8000-000000000002';e uuid:='30000000-0000-4000-8000-000000000003';a uuid:='30000000-0000-4000-8000-000000000004';page uuid:='30000000-0000-4000-8000-000000000005';card uuid:='30000000-0000-4000-8000-000000000006';reply uuid:='30000000-0000-4000-8000-000000000007';target uuid:='30000000-0000-4000-8000-000000000008';approval uuid:='30000000-0000-4000-8000-000000000009';sid uuid:='30000000-0000-4000-8000-000000000010';qa uuid:='30000000-0000-4000-8000-000000000011';pub uuid:='30000000-0000-4000-8000-000000000012';m jsonb;proof jsonb;selection jsonb;r jsonb;
begin
 insert into auth.users values(a);insert into public.projects(id,organization_id,owner_id) values(p,o,a);insert into public.engagements values(e,p,o);insert into public.work_items values(card,e,o,null);
 insert into private.website_publication_targets values(target,o,p,e,target,'https://fixture.example.test');
 insert into private.hybrid_wordpress_draft_targets(id,organization_id,project_id,card_kind,card_id,user_id) values(target,o,p,'engagement_work_item',card,a);
 insert into private.website_page_work_links values(p,page,'engagement_work_item',card);
 insert into private.test_pages values(p,jsonb_build_object('id',page,'revision',1,'url','https://fixture.example.test/advisory/'));
 m:=jsonb_build_object('schema','anka-page-design-publication-v1','scope',jsonb_build_object('organization_id',o,'project_id',p,'page_id',page,'work_item_id',card,'page_revision',1,'page_url','https://fixture.example.test/advisory/'),'reply_id',reply,'payload_checksum',repeat('a',64),'draft_approval_id',approval,'reviewed_images','[]'::jsonb,'target_id',target,'site_id',target,'origin','https://fixture.example.test','source_draft',jsonb_build_object('post_id',30,'version',repeat('b',64)),'page',jsonb_build_object('path','/advisory','title','Fixture','post_content','fixture','blocks_sha256',repeat('c',64)),'renderer','anka-native-desktop-mobile-v1');
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence) values(reply,o,p,'website',a,'fixture','assistant',jsonb_build_object('design',jsonb_build_object('status','pending_review','scope',m->'scope','payload_checksum',m->>'payload_checksum')));
 insert into private.website_design_draft_approvals(id,organization_id,project_id,page_id,reply_id,payload_checksum,desktop_url,mobile_url,approved_by,target_id) values(approval,o,p,page,reply,repeat('a',64),'https://www.figma.com/design/fixture/a?node-id=1-1','https://www.figma.com/design/fixture/a?node-id=1-2',a,target);
 proof:=jsonb_build_object('manifest',m,'source_sha256',encode(extensions.digest(private.website_design_json(m),'sha256'),'hex'),'renderer_sha256',repeat('d',64));
 r:=public.record_website_design_publication_source(o,p,e,a,sid,proof);
 if r is distinct from public.record_website_design_publication_source(o,p,e,a,sid,proof) then raise exception 'Source retry differed';end if;
 begin perform public.accept_website_design_publication_qa(o,p,e,a,sid,qa,false,true,'evidence');raise exception 'Unchecked QA admitted';exception when raise_exception then if sqlerrm='Unchecked QA admitted' then raise;end if;end;
 perform public.accept_website_design_publication_qa(o,p,e,a,sid,qa,true,true,'Desktop and mobile fixture verified');
 begin perform public.approve_website_design_publication(o,p,e,a,qa,pub,false);raise exception 'Unchecked approval admitted';exception when raise_exception then if sqlerrm='Unchecked approval admitted' then raise;end if;end;
 r:=public.approve_website_design_publication(o,p,e,a,qa,pub,true);
 if r is distinct from public.approve_website_design_publication(o,p,e,a,qa,pub,true) then raise exception 'Approval retry differed';end if;
 selection:=jsonb_build_array(jsonb_build_object('source_kind','website_design','source_id',sid,'qa_receipt_id',qa,'approval_id',pub));
 r:=public.get_website_publication_sources(o,p,e,a,selection);
 if r->'pages'->0->'release_approval'->>'id'<>pub::text or r->>'site_version_id'<>reply::text then raise exception 'Exact source approval missing';end if;
 if jsonb_array_length(public.get_website_design_publication_status(o,p,e,a,page,reply)->'sources')<>1 then raise exception 'Source duplicated';end if;
 begin perform public.get_website_publication_sources(o,p,e,target,selection);raise exception 'Foreign actor admitted';exception when insufficient_privilege then null;end;
 update private.test_pages set data=jsonb_set(data,'{revision}','2') where project_id=p;
 begin perform public.get_website_publication_sources(o,p,e,a,selection);raise exception 'Stale page admitted';exception when serialization_failure then null;end;
 if has_function_privilege('authenticated','public.approve_website_design_publication(uuid,uuid,uuid,uuid,uuid,uuid,boolean)','execute') or not has_function_privilege('service_role','public.approve_website_design_publication(uuid,uuid,uuid,uuid,uuid,uuid,boolean)','execute') then raise exception 'Publication ACL differs';end if;
 if public.get_website_publication_sources(o,p,e,a,'[]')<>'{"legacy":true}'::jsonb then raise exception 'Legacy source changed';end if;
 raise notice 'PASS exact source, QA, approval, retries, scope, stale page, ACL and legacy routing';
end$$;
rollback;

