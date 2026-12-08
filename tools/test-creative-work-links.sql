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
insert into public.projects(id,organization_id,name,owner_id) values('01000000-0000-4000-8000-00000000000d',org,'Other QA',actor);
insert into public.tasks(id,organization_id,project_id,user_id,title,department_id,status) values('01000000-0000-4000-8000-00000000000b',org,project,actor,'Unscheduled post','marketing','ready'),('01000000-0000-4000-8000-00000000000c',org,'01000000-0000-4000-8000-00000000000d',actor,'Other project post','marketing','ready');
end;$$;
set local session_replication_role=origin;
set local role authenticated;
set local request.jwt.claim.sub='01000000-0000-4000-8000-000000000007';
do $$
declare org uuid:='01000000-0000-4000-8000-000000000001'; project uuid:='01000000-0000-4000-8000-000000000002'; eng uuid:='01000000-0000-4000-8000-000000000003'; svc uuid:='01000000-0000-4000-8000-000000000004'; campaign uuid:='01000000-0000-4000-8000-000000000006'; job uuid:='01000000-0000-4000-8000-000000000008'; request uuid:='01000000-0000-4000-8000-000000000009'; card uuid:='01000000-0000-4000-8000-00000000000b'; source jsonb; first jsonb; again jsonb; composition jsonb;
begin
 source:=jsonb_build_object('kind','original','job_id',job,'output_id','one','checksum',repeat('a',64));
 first:=public.link_marketing_creative_to_work(org,project,request,'project_task',card,source);
 again:=public.link_marketing_creative_to_work(org,project,request,'project_task',card,source);
 if first<>again then raise exception 'Exact link retry changed';end if;
 again:=public.link_marketing_creative_to_work(org,project,gen_random_uuid(),'project_task',card,source);
 if first<>again then raise exception 'Duplicate link created with new request';end if;
 if jsonb_array_length(public.list_marketing_creative_work_links(org,project))<>1 then raise exception 'Duplicate link count';end if;
 begin perform public.link_marketing_creative_to_work(org,project,gen_random_uuid(),'project_task','01000000-0000-4000-8000-00000000000c',source);raise exception 'Foreign target accepted';exception when insufficient_privilege then null;end;
 begin perform public.link_marketing_creative_to_work(org,project,gen_random_uuid(),'project_task',card,source||jsonb_build_object('checksum',repeat('b',64)));raise exception 'Wrong original accepted';exception when invalid_parameter_value then null;end;
 begin perform public.link_marketing_creative_to_work(org,project,request,'project_task',card,jsonb_build_object('kind','original','job_id',job,'output_id','two','checksum',repeat('b',64)));raise exception 'Changed retry accepted';exception when invalid_parameter_value then null;end;
 composition:=public.save_marketing_creative_composition(org,project,eng,svc,campaign,gen_random_uuid(),'Saved still','still',jsonb_build_array(jsonb_build_object('job_id',job,'output_id','one','checksum',repeat('a',64))),1000);
 source:=jsonb_build_object('kind','composition','id',composition->>'id');
 first:=public.link_marketing_creative_to_work(org,project,gen_random_uuid(),'project_task',card,source);
 again:=public.link_marketing_creative_to_work(org,project,gen_random_uuid(),'project_task',card,source);
 if first<>again or jsonb_array_length(public.list_marketing_creative_work_links(org,project))<>2 then raise exception 'Saved version identity or deduplication failed';end if;
 raise notice 'PASS exact original and composition, same/new-request deduplication, foreign target and changed retry rejection';
end;$$;
reset role;
do $$begin
 if exists(select 1 from public.tasks where id='01000000-0000-4000-8000-00000000000b' and (due_date is not null or row_version<>1)) then raise exception 'Link changed post scheduling';end if;
 if has_table_privilege('authenticated','private.marketing_creative_work_links','SELECT') or has_function_privilege('anon','public.link_marketing_creative_to_work(uuid,uuid,uuid,text,uuid,jsonb)','EXECUTE') then raise exception 'Private API boundary exposed';end if;
 raise notice 'PASS unscheduled date and card revision preserved; private table and anonymous access denied';
end;$$;
update public.organization_memberships set department_id=null where organization_id='01000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$begin
 begin perform public.link_marketing_creative_to_work('01000000-0000-4000-8000-000000000001','01000000-0000-4000-8000-000000000002','01000000-0000-4000-8000-000000000009','project_task','01000000-0000-4000-8000-00000000000b',jsonb_build_object('kind','original','job_id','01000000-0000-4000-8000-000000000008','output_id','one','checksum',repeat('a',64)));raise exception 'Revoked writer recovered receipt';exception when insufficient_privilege then null;end;
 raise notice 'PASS current Design authority on receipt retry';
end;$$;
reset role;
update public.organization_memberships set status='revoked' where organization_id='01000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$begin
 begin perform public.list_marketing_creative_work_links('01000000-0000-4000-8000-000000000001','01000000-0000-4000-8000-000000000002');raise exception 'Revoked reader accepted';exception when insufficient_privilege then null;end;
 raise notice 'PASS revoked project read denied';
end;$$;
rollback;
