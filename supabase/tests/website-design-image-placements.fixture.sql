begin;
do $test$
declare org uuid:=gen_random_uuid();project uuid:=gen_random_uuid();page uuid:=gen_random_uuid();reply uuid:=gen_random_uuid();
 actor uuid:=gen_random_uuid();card uuid:=gen_random_uuid();job uuid:=gen_random_uuid();out_id text:=job::text||':0';
 sha text:=repeat('a',64);img text:=repeat('b',64);saved jsonb;result jsonb;
begin
 insert into public.projects(id,organization_id,owner_id) values(project,org,actor);
 insert into public.work_items(id,project_id,organization_id) values(card,project,org);
 insert into private.project_shared_chat_messages(id) values(reply);
 insert into private.design_media_generation_jobs(id,organization_id,actor_id,status) values(job,org,actor,'ready');
 insert into private.moodboard_image_outputs(organization_id,project_id,source_card_id,job_id,output_id,checksum,recorded_by)
 values(org,project,card,job,out_id,img,actor);
 perform set_config('request.jwt.claim.sub',actor::text,true);
 result:=public.website_design_image_placements(org,project,page,reply,sha);
 if result->'options' <> '[]'::jsonb then raise exception 'Unapproved output offered';end if;
 insert into private.moodboard_image_owner_approvals(organization_id,output_id,checksum) values(org,out_id,img);
 saved:=public.save_website_design_image_placement(org,project,page,reply,sha,'lead',out_id,img,'A courtyard',null);
 if saved#>>'{placements,0,output_id}' is distinct from out_id then raise exception 'Placement missing';end if;
 if saved <> public.save_website_design_image_placement(org,project,page,reply,sha,'lead',out_id,img,'A courtyard',null)
 or saved <> public.website_design_image_placements(org,project,page,reply,sha) then raise exception 'Reopen/retry changed';end if;
 begin perform public.save_website_design_image_placement(org,project,page,reply,sha,'lead',out_id,img,'Changed',null);
 raise exception 'BAD stale write';exception when raise_exception then if sqlerrm='BAD stale write' then raise;end if;end;
 begin perform public.save_website_design_image_placement(org,project,page,reply,sha,'other',out_id,img,'Changed',null);
 raise exception 'BAD unknown placement';exception when raise_exception then if sqlerrm='BAD unknown placement' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 if public.website_design_image_placements(org,project,page,reply,sha)->'options' <> '[]'::jsonb then raise exception 'Foreign actor saw gated original';end if;
 begin perform public.save_website_design_image_placement(org,project,page,reply,sha,'lead',out_id,img,'Changed',null);
 raise exception 'BAD nonowner';exception when insufficient_privilege then null;end;
 raise notice 'PASS unapproved, owner, exact selection, reopen, duplicate-free retry, stale write, unknown slot and foreign actor';
end;$test$;
rollback;
