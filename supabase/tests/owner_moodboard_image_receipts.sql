-- Run after the candidate migration inside a transaction which is rolled back.
-- This fixture deliberately supplies a synthetic completed provider receipt; it never calls a provider.
do $$
declare p public.projects; e public.engagements; actor uuid; card uuid:=gen_random_uuid(); other_card uuid:=gen_random_uuid();
 service uuid:=gen_random_uuid(); brief uuid:=gen_random_uuid(); version uuid:=gen_random_uuid(); job uuid:=gen_random_uuid(); op uuid:=gen_random_uuid();
 output text; checksum text:=repeat('a',64); result jsonb; denied boolean; count_before int; stream uuid;
begin
 select * into strict p from public.projects where id='0524ae9f-409e-4189-b1ed-1be33f638649';
 select * into strict e from public.engagements where project_id=p.id;
 actor:=p.owner_id;output:=job::text||':0';
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('session_replication_role','replica',true);
 insert into public.engagement_services(id,organization_id,engagement_id,service_id,activated_by,status)
 values(service,p.organization_id,e.id,'0222e932-1066-53c8-9aeb-589b0e1facc6',actor,'active');
 insert into public.work_items(id,organization_id,engagement_id,brand_id,project_id,title,created_by)
 values(card,p.organization_id,e.id,e.brand_id,p.id,'Synthetic Mood board',actor),(other_card,p.organization_id,e.id,e.brand_id,p.id,'Synthetic reuse card',actor);
 insert into public.brand_deliverable_cards(work_item_id,organization_id,project_id,engagement_service_id,deliverable_id,stage,next_action,intake_evidence,brand_kind)
 values(card,p.organization_id,p.id,service,gen_random_uuid(),'brief','Review synthetic image','','mood_board');
 insert into public.design_creative_briefs(id,organization_id,engagement_id,brand_id,engagement_service_id,engagement_work_item_id,visibility,created_by,updated_by)
 values(brief,p.organization_id,e.id,e.brand_id,service,card,'official',actor,actor);
 insert into public.design_creative_brief_versions(id,organization_id,creative_brief_id,version_number,content,content_checksum,validation_snapshot,operation_key,created_by)
 values(version,p.organization_id,brief,1,'{}',checksum,'{"valid":true}',gen_random_uuid(),actor);
 insert into private.design_media_generation_jobs(id,organization_id,actor_id,operation_key,quote_id,request,prompt,status,output_manifest)
 values(job,p.organization_id,actor,op,gen_random_uuid(),jsonb_build_object('organization_id',p.organization_id,'provider','higgsfield','context',jsonb_build_object('kind','engagement','id',e.id,'service_id',service),'creative_brief_version_id',version,'output_count',1),
 'Synthetic fixture only','ready',jsonb_build_array(jsonb_build_object('id',output,'checksum',checksum,'mime_type','image/png','byte_length',12,'extension','png')));
 perform set_config('session_replication_role','origin',true);
 perform set_config('role','authenticated',true);
 stream:=public.ensure_brand_design_workstream(p.id,service);
 if public.ensure_brand_design_workstream(p.id,service)<>stream then raise exception 'Workstream retry created a duplicate';end if;
 result:=public.moodboard_image_command(p.organization_id,p.id,card,'record',op,output,checksum);
 if jsonb_array_length(result)<>1 or result->0->>'approved_at' is not null then raise exception 'Saved image must reopen unapproved';end if;
 perform public.moodboard_image_command(p.organization_id,p.id,card,'record',op,output,checksum);
 reset role;
 select count(*) into count_before from private.moodboard_image_outputs where job_id=job;
 if count_before<>1 then raise exception 'Record retry duplicated original';end if;
 denied:=false;begin perform public.moodboard_image_command(p.organization_id,p.id,other_card,'reuse',op,output,checksum);exception when others then denied:=true;end;
 if not denied then raise exception 'Unapproved reuse was accepted';end if;
 perform public.moodboard_image_command(p.organization_id,p.id,card,'approve',op,output,checksum);
 perform public.moodboard_image_command(p.organization_id,p.id,card,'approve',op,output,checksum);
 perform public.moodboard_image_command(p.organization_id,p.id,other_card,'reuse',op,output,checksum);
 result:=public.moodboard_image_command(p.organization_id,p.id,other_card,'reuse',op,output,checksum);
 if jsonb_array_length(result)<>1 or result->0->>'output_id'<>output or result->0->>'approved_at' is null then raise exception 'Reuse did not reopen approved original';end if;
 if (select count(*) from private.moodboard_image_owner_approvals where output_id=output)<>1 or (select count(*) from private.moodboard_image_card_uses where output_id=output)<>2 then raise exception 'Approval or reuse retry duplicated receipts';end if;
 denied:=false;begin perform public.moodboard_image_command(p.organization_id,p.id,card,'approve',op,output,repeat('b',64));exception when others then denied:=true;end;
 if not denied then raise exception 'Changed checksum was accepted';end if;
 denied:=false;begin perform public.moodboard_image_command(p.organization_id,gen_random_uuid(),other_card,'reuse',op,output,checksum);exception when others then denied:=true;end;
 if not denied then raise exception 'Cross-project reuse was accepted';end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 denied:=false;begin perform public.moodboard_image_command(p.organization_id,p.id,card,'read');exception when others then denied:=true;end;
 if not denied then raise exception 'Nonmember read was accepted';end if;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 update public.projects set owner_id=null where id=p.id;
 denied:=false;begin perform public.moodboard_image_command(p.organization_id,p.id,card,'approve',op,output,checksum);exception when others then denied:=true;end;
 if not denied then raise exception 'Former owner receipt replay was accepted';end if;
 if has_function_privilege('anon','public.moodboard_image_command(uuid,uuid,uuid,text,uuid,text,text)','execute') then raise exception 'Anonymous execute granted';end if;
 raise notice 'PASS: exact original record/reopen/retry, approval/retry, reuse/retry, changed checksum, cross-project, nonmember and former-owner denial';
end;$$;
