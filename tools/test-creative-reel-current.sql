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
declare org uuid:='01000000-0000-4000-8000-000000000001';project uuid:='01000000-0000-4000-8000-000000000002';eng uuid:='01000000-0000-4000-8000-000000000003';svc uuid:='01000000-0000-4000-8000-000000000004';catalog uuid:='01000000-0000-4000-8000-000000000005';campaign uuid:='01000000-0000-4000-8000-000000000006';actor uuid:='01000000-0000-4000-8000-000000000007';job uuid:='01000000-0000-4000-8000-000000000008';request uuid:='01000000-0000-4000-8000-000000000009';frames jsonb;first jsonb;again jsonb;
begin
 frames:=jsonb_build_array(jsonb_build_object('job_id',job,'output_id','one','checksum',repeat('a',64),'aspect','9:16','fit','cover','duration_ms',2000,'start_ms',0,'caption','First'),jsonb_build_object('job_id',job,'output_id','two','checksum',repeat('b',64),'aspect','9:16','fit','contain','duration_ms',2000,'start_ms',0,'caption','Second'));
 first:=public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Test','reel',frames,1000);
 again:=public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Test','reel',frames,1000);
 if first<>again or jsonb_array_length(public.list_marketing_creative_compositions(org,project))<>1 then raise exception 'duplicate retry';end if;
 if public.list_marketing_creative_compositions(org,project)->0->'frames'<>frames then raise exception 'reopen changed order';end if;
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Changed','reel',frames,1000);raise exception 'changed retry accepted';exception when invalid_parameter_value then null;end;
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,job,request,'Test','reel',frames,1000);raise exception 'foreign campaign accepted';exception when insufficient_privilege then null;end;
 begin perform public.save_marketing_creative_composition(org,project,eng,catalog,campaign,request,'Test','reel',frames,1000);raise exception 'wrong service accepted';exception when insufficient_privilege then null;end;
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Test','video',frames,1000);raise exception 'wrong format accepted';exception when invalid_parameter_value then null;end;
 begin perform public.list_marketing_creative_compositions(org,job);raise exception 'cross-project read accepted';exception when insufficient_privilege then null;end;
 raise notice 'PASS authenticated save, exact retry, list count/order, conflicting retry, foreign campaign/service, wrong format, cross-project read';
end;$$;
reset role;
update public.organization_memberships set department_id=null where organization_id='01000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare org uuid:='01000000-0000-4000-8000-000000000001';project uuid:='01000000-0000-4000-8000-000000000002';eng uuid:='01000000-0000-4000-8000-000000000003';svc uuid:='01000000-0000-4000-8000-000000000004';catalog uuid:='01000000-0000-4000-8000-000000000005';campaign uuid:='01000000-0000-4000-8000-000000000006';actor uuid:='01000000-0000-4000-8000-000000000007';job uuid:='01000000-0000-4000-8000-000000000008';request uuid:='01000000-0000-4000-8000-000000000009';frames jsonb;first jsonb;again jsonb;
begin
 frames:=jsonb_build_array(jsonb_build_object('job_id',job,'output_id','one','checksum',repeat('a',64),'aspect','9:16','fit','cover','duration_ms',2000,'start_ms',0,'caption','First'),jsonb_build_object('job_id',job,'output_id','two','checksum',repeat('b',64),'aspect','9:16','fit','contain','duration_ms',2000,'start_ms',0,'caption','Second'));
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Test','reel',frames,1000);raise exception 'revoked Design retry accepted';exception when insufficient_privilege then null;end;
raise notice 'PASS revoked Design authority on exact retry';end;$$;
reset role;
update public.organization_memberships set status='revoked' where organization_id='01000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$begin
begin perform public.list_marketing_creative_compositions('01000000-0000-4000-8000-000000000001','01000000-0000-4000-8000-000000000002');raise exception 'revoked read accepted';exception when insufficient_privilege then null;end;
raise notice 'PASS revoked membership';end;$$;
rollback;
