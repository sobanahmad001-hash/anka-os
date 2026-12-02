begin;
do $test$
declare p uuid;o uuid;a uuid;m uuid;pg jsonb;other uuid;req uuid:=gen_random_uuid();input jsonb;v jsonb;again jsonb;before_rows jsonb;after_rows jsonb;
begin
 select pr.id,pr.organization_id,mem.user_id into strict p,o,a from public.projects pr join public.organization_memberships mem on mem.organization_id=pr.organization_id and mem.role='system_owner' and mem.status='active'
 where pr.archived_at is null and exists(select from private.website_inventory_rows(pr.organization_id,pr.id)x where x->>'url' like 'http%') limit 1;
 perform set_config('request.jwt.claim.sub',a::text,true);
 select id into strict m from public.context_chat_organization_models where organization_id=o and revoked_at is null limit 1;
 select x into strict pg from private.website_inventory_rows(o,p)x where x->>'url' like 'http%' limit 1;
 select jsonb_agg(x) into before_rows from private.website_inventory_rows(o,p)x;
 input:=jsonb_build_object('kind','page_research','page_id',pg->>'id','expected_revision',pg->'revision','locale','en-PK');
 v:=public.prepare_project_shared_ai(o,p,'website',req,'Research competitors and propose a brief',m,input);
 again:=public.prepare_project_shared_ai(o,p,'website',req,'Research competitors and propose a brief',m,input);
 if v<>again then raise exception 'Replay created another request'; end if;
 again:=public.read_project_shared_ai_execution(o,(v->>'message_id')::uuid);
 if again->'input'<>input or position('gsc' in again->>'prompt')=0 or position('captured_at' in again->>'prompt')=0 then raise exception 'Missing scoped dated baseline';end if;
 begin
  perform public.prepare_project_shared_ai(o,p,'website',gen_random_uuid(),'Research',m,input||'{"expected_revision":-1}');raise exception 'Stale revision accepted';
 exception when raise_exception then if sqlerrm<>'Page changed; reopen before research' then raise;end if;end;
 select id into strict other from public.projects where organization_id=o and id<>p and archived_at is null limit 1;
 begin
  perform public.read_website_page_research(o,other,(pg->>'id')::uuid);raise exception 'Foreign page accepted';
 exception when insufficient_privilege then null;end;
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence)
 values(gen_random_uuid(),o,p,'website',a,'Fixture cited proposal','assistant',jsonb_build_object('action','ai_reply','input',input,'research',jsonb_build_object('status','pending_review','observed_at',clock_timestamp())));
 if jsonb_array_length(public.read_website_page_research(o,p,(pg->>'id')::uuid))<>1 then raise exception 'Saved proposal did not reopen';end if;
 select jsonb_agg(x) into after_rows from private.website_inventory_rows(o,p)x;
 if before_rows<>after_rows then raise exception 'Research mutated page records';end if;
 if has_function_privilege('anon','public.read_website_page_research(uuid,uuid,uuid)','execute') then raise exception 'Anonymous research access';end if;
 raise notice 'PASS scoped baseline, idempotent replay, stale revision, cross-project isolation, saved proposal reopen, no page writes, grants';
end;$test$;
rollback;
