begin;
do $test$
declare org uuid:=gen_random_uuid();proj uuid:=gen_random_uuid();page uuid:=gen_random_uuid();reply uuid:=gen_random_uuid();site uuid:=gen_random_uuid();actor uuid:=gen_random_uuid();sha text:=repeat('a',64);
 card uuid:='11111111-1111-4111-8111-111111111111'; proof jsonb; result jsonb;
begin
 insert into public.projects(id,organization_id,owner_id) values(proj,org,actor);
 insert into private.project_shared_chat_messages values(reply);
 insert into public.organization_memberships values(org,actor,'active','team','system_owner');
 insert into private.hybrid_wordpress_draft_targets values(proj,org,actor,'engagement_work_item',card,null,now(),actor,site,'https://site.example');
 perform set_config('request.jwt.claim.sub',actor::text,true);
 proof:=jsonb_build_object('site_id',site,'origin','https://site.example','attachment_id',44,'url','https://site.example/media/a.png','mime_type','image/png','checksum',repeat('c',64),'byte_length',500);
 result:=public.save_website_design_site_image(org,proj,page,reply,sha,'lead',proof,'Garden',null);
 if result#>>'{placements,0,output_id}' is distinct from 'wordpress:'||site::text||':44' then raise exception 'Incorrect site selection';end if;
 if result<>public.save_website_design_site_image(org,proj,page,reply,sha,'lead',proof,'Garden',null)
 or result<>public.website_design_image_placements(org,proj,page,reply,sha) then raise exception 'Retry or reopen changed';end if;
 begin perform public.save_website_design_site_image(org,proj,page,reply,sha,'lead',jsonb_set(proof,'{origin}','"https://foreign.example"'),'Garden',null);
 raise exception 'BAD foreign origin';exception when raise_exception then if sqlerrm='BAD foreign origin' then raise;end if;end;
 begin perform public.save_website_design_site_image(org,proj,page,reply,sha,'lead',proof,'Another',null);
 raise exception 'BAD stale change';exception when raise_exception then if sqlerrm='BAD stale change' then raise;end if;end;
 raise notice 'PASS exact site selection, retry, historical source, reopen, stale change and foreign origin';
end;$test$;
rollback;
