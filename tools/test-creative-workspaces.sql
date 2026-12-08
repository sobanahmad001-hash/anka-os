\set ON_ERROR_STOP on
begin;
set local session_replication_role=replica;
do $$
declare org uuid:='01000000-0000-4000-8000-000000000001';project uuid:='01000000-0000-4000-8000-000000000002';eng uuid:='01000000-0000-4000-8000-000000000003';svc uuid:='01000000-0000-4000-8000-000000000004';catalog uuid:='01000000-0000-4000-8000-000000000005';campaign uuid:='01000000-0000-4000-8000-000000000006';actor uuid:='01000000-0000-4000-8000-000000000007';job uuid:='01000000-0000-4000-8000-000000000008';request uuid:='01000000-0000-4000-8000-000000000009';frames jsonb;first jsonb;again jsonb;
begin
insert into auth.users(id) values(actor);
insert into public.organizations(id,name,slug) values(org,'QA fixture','qa-reel');
insert into public.organization_memberships(organization_id,user_id,role,department_id) values(org,actor,'contributor','design');
insert into public.projects(id,organization_id,name,owner_id) values(project,org,'QA',actor);
insert into public.clients(id,organization_id,name) values(catalog,org,'QA client');
insert into public.brands(id,organization_id,client_id,name) values(catalog,org,catalog,'QA brand');
insert into public.engagements(id,organization_id,project_id,legacy_project_id,client_id,brand_id,name,created_by) values(eng,org,project,project,catalog,catalog,'QA',actor);
insert into public.service_catalog(id,organization_id,department_id,name,slug) values(catalog,org,'design','QA','qa_design');
insert into public.engagement_services(id,organization_id,engagement_id,service_id,status,activated_by) values(svc,org,eng,catalog,'active',actor);
insert into public.marketing_campaigns(id,organization_id,engagement_id,brand_id,name,created_by,updated_by,planned_channels) values(campaign,org,eng,catalog,'QA',actor,actor,array['social']);
insert into public.design_creative_briefs(id,organization_id,engagement_id,brand_id,engagement_service_id,created_by,updated_by) values(catalog,org,eng,catalog,svc,actor,actor);
insert into public.design_creative_brief_versions(id,organization_id,creative_brief_id,version_number,content,content_checksum,validation_snapshot,operation_key,created_by) values(catalog,org,catalog,1,'{}',repeat('f',64),'{}',catalog,actor);
insert into private.design_media_generation_jobs(id,organization_id,actor_id,operation_key,quote_id,prompt,status,request,output_manifest) values(job,org,actor,job,job,'QA','ready',jsonb_build_object('creative_brief_version_id',catalog,'context',jsonb_build_object('kind','engagement','id',eng,'service_id',svc)),jsonb_build_array(jsonb_build_object('id','one','checksum',repeat('a',64),'mime_type','image/png'),jsonb_build_object('id','two','checksum',repeat('b',64),'mime_type','video/mp4')));
end;$$;
set local session_replication_role=origin;
set local role authenticated;
set local request.jwt.claim.sub='01000000-0000-4000-8000-000000000007';
do $$
declare org uuid:='01000000-0000-4000-8000-000000000001'; project uuid:='01000000-0000-4000-8000-000000000002'; eng uuid:='01000000-0000-4000-8000-000000000003'; svc uuid:='01000000-0000-4000-8000-000000000004'; campaign uuid:='01000000-0000-4000-8000-000000000006'; job uuid:='01000000-0000-4000-8000-000000000008'; request uuid:='01000000-0000-4000-8000-000000000009'; first jsonb; again jsonb; video jsonb; source jsonb;
begin
 first:=public.create_marketing_creative_conversation(org,project,eng,svc,campaign,request,'image','First image');
 again:=public.create_marketing_creative_conversation(org,project,eng,svc,campaign,request,'image','First image');
 if first<>again then raise exception 'Exact retry changed conversation';end if;
 if jsonb_array_length(public.list_marketing_creative_conversations(org,project,svc,'image'))<>1 then raise exception 'Duplicate conversation';end if;
 begin perform public.create_marketing_creative_conversation(org,project,eng,svc,campaign,request,'video','First image');raise exception 'Changed retry accepted';exception when invalid_parameter_value then null;end;
 begin perform public.create_marketing_creative_conversation(org,project,eng,job,campaign,gen_random_uuid(),'image','Foreign service');raise exception 'Foreign service accepted';exception when insufficient_privilege then null;end;
 begin perform public.create_marketing_creative_conversation(org,job,eng,svc,campaign,gen_random_uuid(),'image','Foreign project');raise exception 'Foreign project accepted';exception when insufficient_privilege then null;end;
 source:=jsonb_build_object('job_id',job,'operation_key',job,'output_id','one','checksum',repeat('a',64));
 video:=public.create_marketing_creative_conversation(org,project,eng,svc,null,gen_random_uuid(),'video','Animate exact image',source);
 if video->'source'<>source or video->>'brief_id'=first->>'brief_id' then raise exception 'Handoff or independent brief failed';end if;
 if jsonb_array_length(public.list_marketing_creative_conversations(org,project,svc,'video'))<>1 then raise exception 'Mode history isolation failed';end if;
 begin perform public.create_marketing_creative_conversation(org,project,eng,svc,null,gen_random_uuid(),'video','Wrong checksum',source||jsonb_build_object('checksum',repeat('b',64)));raise exception 'Changed original accepted';exception when invalid_parameter_value then null;end;
 begin perform public.create_marketing_creative_conversation(org,project,eng,svc,null,gen_random_uuid(),'video','Wrong request',source||jsonb_build_object('operation_key',request));raise exception 'Changed operation accepted';exception when insufficient_privilege then null;end;
 raise notice 'PASS exact create/retry, changed retry, project/service isolation, independent briefs and exact image handoff';
end;$$;
reset role;
do $$begin
 if (select count(*) from public.design_creative_briefs where organization_id='01000000-0000-4000-8000-000000000001')<>3 then raise exception 'Canonical brief or conversation count changed';end if;
 if has_table_privilege('authenticated','private.marketing_creative_conversations','SELECT') then raise exception 'Private table exposed';end if;
 if has_function_privilege('anon','public.create_marketing_creative_conversation(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb)','EXECUTE') then raise exception 'Anonymous create exposed';end if;
end;$$;
update public.organization_memberships set department_id=null where organization_id='01000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$begin
 begin perform public.create_marketing_creative_conversation('01000000-0000-4000-8000-000000000001','01000000-0000-4000-8000-000000000002','01000000-0000-4000-8000-000000000003','01000000-0000-4000-8000-000000000004','01000000-0000-4000-8000-000000000006','01000000-0000-4000-8000-000000000009','image','First image');raise exception 'Revoked Design retry accepted';exception when insufficient_privilege then null;end;
 raise notice 'PASS current Design authority checked on retry';
end;$$;
reset role;
update public.organization_memberships set status='revoked' where organization_id='01000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$begin
 begin perform public.list_marketing_creative_conversations('01000000-0000-4000-8000-000000000001','01000000-0000-4000-8000-000000000002','01000000-0000-4000-8000-000000000004','image');raise exception 'Revoked read accepted';exception when insufficient_privilege then null;end;
 raise notice 'PASS revoked membership read denied';
end;$$;
rollback;
