-- Disposable fixture only. Run after tools/figma-build-db-bootstrap.sql and
-- actual commit_website_figma_builds / website_page_content_state functions.
begin;
insert into public.projects values('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','55555555-5555-4555-8555-555555555555',null);
insert into private.test_pages values('22222222-2222-4222-8222-222222222222','{"id":"33333333-3333-4333-8333-333333333333","revision":1,"url":"https://isolated.invalid/page/","title":"Page"}'),('22222222-2222-4222-8222-222222222222','{"id":"33333333-3333-4333-8333-333333333334","revision":1,"url":"https://isolated.invalid/other/","title":"Other"}');
insert into private.website_page_work_links values('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','engagement_work_item','44444444-4444-4444-8444-444444444444');
insert into private.test_figma values('22222222-2222-4222-8222-222222222222','{"revision":1,"file":{"id":"77777777-7777-4777-8777-777777777777","file_key":"FixtureFile"}}');
insert into private.work_content_versions values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222','Old copy',1,'Original wording'),('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab','22222222-2222-4222-8222-222222222222','New copy',2,'Newer wording');
insert into private.work_asset_pins values('22222222-2222-4222-8222-222222222222','content','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','page','33333333-3333-4333-8333-333333333333'),('22222222-2222-4222-8222-222222222222','content','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab','page','33333333-3333-4333-8333-333333333333');
insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence)
select case when version=1 then 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid else 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc'::uuid end,'11111111-1111-4111-8111-111111111111',project_id,'website','55555555-5555-4555-8555-555555555555','Approved','user',jsonb_build_object('action','website_content_approval','page_id','33333333-3333-4333-8333-333333333333','version_id',id,'checksum',encode(extensions.digest(body,'sha256'),'hex')) from private.work_content_versions;
do $$declare o uuid:='11111111-1111-4111-8111-111111111111';p uuid:='22222222-2222-4222-8222-222222222222';actor uuid:='55555555-5555-4555-8555-555555555555';page uuid:='33333333-3333-4333-8333-333333333333';v uuid:='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';copy jsonb;items jsonb;result jsonb;evidence jsonb;begin
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor)::text,true);
 if public.website_page_content_state(o,p,page,v)->'selected_approval'->>'version_id'<>v::text then raise exception 'Exact old approval was not reopened';end if;
 if public.website_page_content_state(o,p,'33333333-3333-4333-8333-333333333334',v)->'selected_approval'<>'null'::jsonb then raise exception 'Approval leaked to another page';end if;
 if jsonb_array_length(public.website_page_content_state(o,p,page,v)->'approved')<>2 then raise exception 'Approved version history missing';end if;
 copy:=jsonb_build_object('version_id',v,'approval_id','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','checksum',encode(extensions.digest('Original wording','sha256'),'hex'));
 items:=jsonb_build_array(jsonb_build_object('id','cccccccc-cccc-4ccc-8ccc-cccccccccccc','page_id',page,'previous',null,'build',jsonb_build_object('schema','anka.figma-website-build.v1','renderer','anka-figma-blocks-v1','source',jsonb_build_object('file_key','FixtureFile','file_version','figma-v1','content',copy))));
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 result:=public.commit_website_figma_builds(o,p,actor,1,items);
 evidence:=result->0->'evidence';
 if evidence#>'{build,source,content}' is distinct from copy then raise exception 'Stored copy identity changed';end if;
 if evidence->>'checksum' is distinct from encode(extensions.digest((evidence-'checksum')::text,'sha256'),'hex') then raise exception 'Build checksum excludes copy link';end if;
 perform public.commit_website_figma_builds(o,p,actor,1,items);
 if(select count(*) from private.project_shared_chat_messages m where m.evidence->>'action'='website_figma_build')<>1 then raise exception 'Retry duplicated build';end if;
 begin
  perform public.commit_website_figma_builds(o,p,actor,1,jsonb_set(items,'{0,build,source,content,checksum}',to_jsonb(repeat('a',64))));
  raise exception 'TEST changed copy checksum retry accepted';
 exception when others then if sqlerrm like 'TEST%' then raise;end if;end;
 begin
  perform public.commit_website_figma_builds(o,p,actor,1,jsonb_set(items,'{0,build,source,content,version_id}','"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab"'));
  raise exception 'TEST changed copy version retry accepted';
 exception when others then if sqlerrm like 'TEST%' then raise;end if;end;
 raise notice 'PASS 8 copy storage/approval assertions: exact older approval, page isolation, history, stored link, full checksum, identical retry, changed checksum and changed version rejection';
end$$;
rollback;
