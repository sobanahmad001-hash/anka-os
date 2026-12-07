\set ON_ERROR_STOP on
do $$
declare org uuid:='00000000-0000-4000-8000-000000000001';project uuid:='00000000-0000-4000-8000-000000000002';eng uuid:='00000000-0000-4000-8000-000000000003';svc uuid:='00000000-0000-4000-8000-000000000004';catalog uuid:='00000000-0000-4000-8000-000000000005';campaign uuid:='00000000-0000-4000-8000-000000000006';actor uuid:='00000000-0000-4000-8000-000000000007';job uuid:='00000000-0000-4000-8000-000000000008';request uuid:='00000000-0000-4000-8000-000000000009';frames jsonb;first jsonb;again jsonb;
begin
 perform set_config('qa.actor',actor::text,true);perform set_config('qa.allowed','yes',true);perform set_config('qa.design','yes',true);
 insert into auth.users values(actor);insert into public.organizations values(org);insert into public.projects values(project);insert into public.engagements values(eng,org,project);insert into public.service_catalog values(catalog,'design',true);insert into public.engagement_services values(svc,org,eng,catalog,'active');insert into public.marketing_campaigns values(campaign,org,eng);
 insert into private.design_media_generation_jobs values(job,org,actor,'ready',jsonb_build_object('context',jsonb_build_object('kind','engagement','id',eng,'service_id',svc)),jsonb_build_array(jsonb_build_object('id','one','checksum',repeat('a',64),'mime_type','image/png'),jsonb_build_object('id','two','checksum',repeat('b',64),'mime_type','image/jpeg')));
 frames:=jsonb_build_array(jsonb_build_object('job_id',job,'output_id','one','checksum',repeat('a',64)),jsonb_build_object('job_id',job,'output_id','two','checksum',repeat('b',64)));
 first:=public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Test','carousel',frames,1000);
 again:=public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Test','carousel',frames,1000);
 if first<>again or (select count(*) from private.marketing_creative_compositions)<>1 then raise exception 'duplicate retry';end if;
 if public.list_marketing_creative_compositions(org,project)->0->'frames'<>frames then raise exception 'reopen changed order';end if;
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Changed','carousel',frames,1000);raise exception 'changed retry accepted';exception when invalid_parameter_value then null;end;
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,job,request,'Test','carousel',frames,1000);raise exception 'foreign campaign accepted';exception when insufficient_privilege then null;end;
 begin perform public.save_marketing_creative_composition(org,project,eng,catalog,campaign,request,'Test','carousel',frames,1000);raise exception 'wrong service accepted';exception when insufficient_privilege then null;end;
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Test','video',frames,1000);raise exception 'wrong format accepted';exception when invalid_parameter_value then null;end;
 perform set_config('qa.design','no',true);
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Test','carousel',frames,1000);raise exception 'revoked Design retry accepted';exception when insufficient_privilege then null;end;
 perform set_config('qa.allowed','no',true);
 begin perform public.list_marketing_creative_compositions(org,project);raise exception 'revoked project read accepted';exception when insufficient_privilege then null;end;
 raise notice 'PASS: save, exact retry, one row, reopen order, changed retry, foreign campaign, wrong service, wrong format, revoked Design retry and revoked project read';
end;$$;
