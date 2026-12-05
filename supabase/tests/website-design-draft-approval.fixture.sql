begin;
do $test$
declare o uuid:=gen_random_uuid();p uuid:=gen_random_uuid();a uuid:=gen_random_uuid();pg uuid:=gen_random_uuid();w uuid:=gen_random_uuid();r uuid:=gen_random_uuid();t uuid:=gen_random_uuid();req uuid:=gen_random_uuid();d text:='https://www.figma.com/design/fixture123456/?node-id=1-2';m text:='https://www.figma.com/design/fixture123456/?node-id=1-3';v jsonb;x uuid;
begin
 insert into auth.users values(a);
 insert into public.projects values(p,o,a,null);
 insert into public.organization_memberships values(o,a,'team','active','system_owner');
 perform set_config('request.jwt.claim.sub',a::text,true);
 insert into private.test_pages values(p,jsonb_build_object('id',pg,'revision',5,'url','https://fixture.example/'));
 insert into private.website_page_work_links values(p,pg,'engagement_work_item',w);
 insert into private.project_shared_chat_messages values(r,o,p,'website',a,'Saved proposal','assistant',jsonb_build_object('design',jsonb_build_object('schema','website_page_design_proposal','schema_version',1,'status','pending_review','payload_checksum',repeat('a',64),'proposal','{}'::jsonb,'scope',jsonb_build_object('organization_id',o,'project_id',p,'page_id',pg,'page_revision',5,'page_url','https://fixture.example/','work_item_id',w))),now());
 insert into private.hybrid_wordpress_draft_targets values(t,o,p,'engagement_work_item',w,a,gen_random_uuid(),'https://fixture.example',a,now(),null);
 foreach x in array array[gen_random_uuid(),gen_random_uuid()] loop
 insert into private.work_asset_urls values(x,p,case when exists(select from private.work_asset_urls where project_id=p) then m else d end);
 insert into private.work_asset_pins values(p,'engagement_work_item',w,'link',x);end loop;
 v:=public.approve_website_design_draft(o,p,pg,r,req,repeat('a',64),d,m);
 if v<>public.approve_website_design_draft(o,p,pg,r,gen_random_uuid(),repeat('a',64),d,m) then raise exception 'Approval not idempotent';end if;
 if jsonb_array_length(public.read_website_design_draft(o,p,pg,r)->'approvals')<>1 then raise exception 'Approval reload failed';end if;
 if public.website_design_wordpress_scope(o,p,pg,r,req)->>'target_environment'<>'approved_design' then raise exception 'Scope missing';end if;
 if (select evidence->'design'->>'status' from private.project_shared_chat_messages where id=r)<>'pending_review' then raise exception 'Historical source overwritten';end if;
 begin perform public.approve_website_design_draft(o,p,pg,r,gen_random_uuid(),repeat('b',64),d,m);raise exception 'BAD checksum accepted';exception when raise_exception then if sqlerrm='BAD checksum accepted' then raise;end if;end;
 begin perform public.approve_website_design_draft(o,p,pg,r,gen_random_uuid(),repeat('a',64),d,'https://www.figma.com/design/foreign12345/?node-id=9-9');raise exception 'BAD foreign frame accepted';exception when raise_exception then if sqlerrm='BAD foreign frame accepted' then raise;end if;end;
 update private.test_pages set data=jsonb_set(data,'{revision}','6') where project_id=p;
 begin perform public.read_website_design_draft(o,p,pg,r);raise exception 'BAD stale page accepted';exception when raise_exception then if sqlerrm='BAD stale page accepted' then raise;end if;end;
 update private.test_pages set data=jsonb_set(data,'{revision}','5') where project_id=p;
 update private.hybrid_wordpress_draft_targets set revoked_at=now() where id=t;
 begin perform public.website_design_wordpress_scope(o,p,pg,r,req);raise exception 'BAD revoked target accepted';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin perform public.read_website_design_draft(o,p,pg,r);raise exception 'BAD foreign actor accepted';exception when insufficient_privilege then null;end;
 if has_function_privilege('anon','public.approve_website_design_draft(uuid,uuid,uuid,uuid,uuid,text,text,text)','execute') then raise exception 'Anonymous approval';end if;
 raise notice 'PASS approval, idempotency, reload, unchanged history, checksum/frame/page/actor isolation, revocation and grants';
end;$test$;
rollback;
