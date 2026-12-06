begin;
do $test$
declare p uuid;o uuid;a uuid;m uuid;pg jsonb;w uuid;req uuid:=gen_random_uuid();bid uuid:=gen_random_uuid();rid uuid:=gen_random_uuid();aid uuid:=gen_random_uuid();input jsonb;v jsonb;again jsonb;before_rows jsonb;other uuid;
begin
 select pr.id,pr.organization_id,mem.user_id into strict p,o,a from public.projects pr join public.organization_memberships mem on mem.organization_id=pr.organization_id and mem.role='system_owner' and mem.status='active' where pr.archived_at is null and exists(select from public.engagements e where e.project_id=pr.id) and exists(select from private.website_inventory_rows(pr.organization_id,pr.id)x where x->>'url' like 'http%') limit 1;
 perform set_config('request.jwt.claim.sub',a::text,true);
 update public.projects set owner_id=a where id=p;
 select id into strict m from public.context_chat_organization_models where organization_id=o and revoked_at is null limit 1;
 select x into strict pg from private.website_inventory_rows(o,p)x where x->>'url' like 'http%' limit 1;
 insert into public.work_items(organization_id,engagement_id,brand_id,project_id,title,created_by) select o,e.id,e.brand_id,p,'Disposable design fixture',a from public.engagements e where e.project_id=p limit 1 returning id into w;
 insert into private.website_page_work_links values(p,(pg->>'id')::uuid,'engagement_work_item',w,false) on conflict do nothing;
 select jsonb_agg(x) into before_rows from private.website_inventory_rows(o,p)x;
 insert into private.work_content_versions(id,project_id,document_id,version,title,body,author) values(bid,p,bid,1,'Fixture board',E'Fixture\n{"title":"Fixture threshold","version":1}',a);
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence) values
 (rid,o,p,'website',a,'Saved fixture research','assistant',jsonb_build_object('input',jsonb_build_object('kind','page_research','page_id',pg->>'id'),'research',jsonb_build_object('status','pending_review'))),
 (aid,o,p,'branding',a,'Owner approval · '||bid::text||' · approved for editable Figma handoff','user','{}'),
 (gen_random_uuid(),o,p,'branding',a,'Editable Figma handoff completed · Fixture threshold v1 · https://www.figma.com/design/fixture123456/?node-id=1-2','user','{}');
 input:=jsonb_build_object('kind','page_design','page_id',pg->>'id','expected_revision',pg->'revision','work_item_id',w,'board_version_id',bid,'approval_id',aid,'research_reply_id',rid,'figma_file_key','fixture123456','figma_node_id','1:2');
 v:=public.prepare_project_shared_ai(o,p,'website',req,'Create the design using saved sources',m,input);
 again:=public.prepare_project_shared_ai(o,p,'website',req,'Create the design using saved sources',m,input);
 if v<>again then raise exception 'Replay changed identity';end if;
 again:=public.read_project_shared_ai_execution(o,(v->>'message_id')::uuid);
 if again->'design_binding'->'sources'->'research'->>'reply_id'<>rid::text or position('Saved fixture research' in again->>'prompt')=0 then raise exception 'Source binding missing';end if;
 begin perform public.prepare_project_shared_ai(o,p,'website',gen_random_uuid(),'Design',m,input||'{"expected_revision":-1}');raise exception 'Stale source accepted'; exception when raise_exception then if sqlerrm<>'Page changed; reopen before designing' then raise;end if;end;
 begin perform private.website_page_design_binding(o,p,input||'{"figma_node_id":"999:9"}');raise exception 'Wrong frame accepted';exception when raise_exception then if sqlerrm<>'Verified Figma handoff receipt required' then raise;end if;end;
 v:=private.website_page_design_binding(o,p,input-'figma_file_key'-'figma_node_id');
 if v#>>'{sources,moodboard,source_mode}' is distinct from 'native' or v#>>'{sources,moodboard,version_id}' is distinct from bid::text or v#>>'{sources,research,reply_id}' is distinct from rid::text or v#>'{sources,moodboard}' ? 'figma_node_id' then raise exception 'Native design lost source identity';end if;
 begin perform private.website_page_design_binding(o,p,input-'figma_node_id');raise exception 'Incomplete Figma input accepted';exception when raise_exception then if sqlerrm<>'Exact design source selection required' then raise;end if;end;
 begin perform private.website_page_design_binding(o,p,(input-'figma_node_id'-'figma_file_key')||jsonb_build_object('approval_id',gen_random_uuid()));raise exception 'Unapproved native source accepted';exception when no_data_found then null;end;
 select id into strict other from public.projects where organization_id=o and id<>p and archived_at is null limit 1;
 begin perform public.read_website_page_design(o,other,(pg->>'id')::uuid);raise exception 'Foreign page accepted';exception when insufficient_privilege then null;end;
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence) values(gen_random_uuid(),o,p,'website',a,'Fixture saved design','assistant',jsonb_build_object('input',input,'design',jsonb_build_object('status','pending_review','proposal',jsonb_build_object('fixture',true))));
 if jsonb_array_length(public.read_website_page_design(o,p,(pg->>'id')::uuid))<>1 then raise exception 'Saved design not reopened';end if;
 if before_rows<>(select jsonb_agg(x) from private.website_inventory_rows(o,p)x) then raise exception 'Page mutated';end if;
 if has_function_privilege('anon','public.read_website_page_design(uuid,uuid,uuid)','execute') then raise exception 'Anonymous access';end if;
 raise notice 'PASS exact saved sources, replay, stale page, wrong Figma frame, foreign page isolation, save/reload, no page mutation, grants';
end;$test$;
rollback;
