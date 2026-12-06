-- Disposable current-schema fixture only. Caller wraps migration and this test in ROLLBACK.
do $$
declare p public.projects;e public.engagements;actor uuid;card uuid:='797f0863-82fb-43e9-b01a-6dd9113d054f';service uuid:=gen_random_uuid();
 brief uuid:=gen_random_uuid();version uuid:=gen_random_uuid();connection uuid:=gen_random_uuid();pilot_grant uuid;request jsonb;prepared jsonb;quote jsonb;acceptance jsonb;job jsonb;again jsonb;op uuid:=gen_random_uuid();old_job uuid:=gen_random_uuid();prior_count int;
begin
 select * into strict p from public.projects where id='0524ae9f-409e-4189-b1ed-1be33f638649';
 select * into strict e from public.engagements where project_id=p.id;actor:=p.owner_id;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('session_replication_role','replica',true);
 update public.projects set id='a4556902-376b-4c5f-b1ca-f1b5a9fadb90',status='active' where id=p.id;
 update public.engagements set legacy_project_id='a4556902-376b-4c5f-b1ca-f1b5a9fadb90',project_id='a4556902-376b-4c5f-b1ca-f1b5a9fadb90' where id=e.id;
 p.id:='a4556902-376b-4c5f-b1ca-f1b5a9fadb90';
 update public.engagements set status='active' where id=e.id;
 insert into public.engagement_services(id,organization_id,engagement_id,service_id,activated_by,status)
 values(service,p.organization_id,e.id,'0222e932-1066-53c8-9aeb-589b0e1facc6',actor,'active');
 insert into public.work_items(id,organization_id,engagement_id,brand_id,project_id,title,created_by)
 values(card,p.organization_id,e.id,e.brand_id,p.id,'Synthetic scoped image',actor);
 insert into public.brand_deliverable_cards(work_item_id,organization_id,project_id,engagement_service_id,deliverable_id,stage,next_action,intake_evidence,brand_kind)
 values(card,p.organization_id,p.id,service,gen_random_uuid(),'brief','Review synthetic image','','mood_board');
 insert into public.design_creative_briefs(id,organization_id,engagement_id,brand_id,engagement_service_id,engagement_work_item_id,visibility,created_by,updated_by,current_version_id,frozen_version_id)
 values(brief,p.organization_id,e.id,e.brand_id,service,card,'official',actor,actor,version,version);
 insert into public.design_creative_brief_versions(id,organization_id,creative_brief_id,version_number,content,content_checksum,validation_snapshot,operation_key,created_by)
 values(version,p.organization_id,brief,1,'{"title":"Synthetic image","purpose":"Test","audience":"QA","instructions":"Synthetic local-only interior image"}',repeat('a',64),'{"valid":true}',gen_random_uuid(),actor);
 insert into public.integration_connections(id,organization_id,provider,display_name,secret_name,status,created_by)
 values(connection,p.organization_id,'higgsfield','No credential synthetic','ANKA_HIGGSFIELD_LOCAL_QA_NO_CREDENTIAL','verified',actor);
 insert into private.ai_execution_budget_limits(organization_id,monthly_limit_microusd,spend_guard_mode)
 values(p.organization_id,1000000000,'local_monthly_cap') on conflict(organization_id) do update set monthly_limit_microusd=1000000000,spend_guard_mode='local_monthly_cap';
 insert into private.design_media_generation_jobs(id,organization_id,actor_id,operation_key,quote_id,request,prompt,status)
 values(old_job,p.organization_id,actor,gen_random_uuid(),gen_random_uuid(),'{}','Synthetic historical job','outcome_unknown');
 insert into private.ai_execution_budget_reservations(organization_id,actor_id,cycle_month,design_media_job_id,max_cost_microusd,status,outcome_evidence,reconciled_at)
 values(p.organization_id,actor,(date_trunc('month',now())-interval '1 month')::date,old_job,10000,'uncertain','Synthetic unresolved history',clock_timestamp());
 insert into private.design_media_test_budgets(organization_id) values(p.organization_id) on conflict do nothing;
 request:=jsonb_build_object('organization_id',p.organization_id,'context',jsonb_build_object('kind','engagement','id',e.id,'service_id',service),'creative_brief_version_id',version,'connector_connection_id',connection,'provider','higgsfield','model_id','ideogram/v4.0','settings','{"aspect_ratio":"16:9","rendering_speed":"DEFAULT"}'::jsonb,'output_count',1,'input_versions','[]'::jsonb,'prompt_checksum',repeat('0',64));
 -- Synthetic administrative seed, not a hosted grant activation.
 insert into private.moodboard_image_pilot_grants(organization_id,project_id,actor_id,card_id,brief_version_id,connection_id,expires_at,authorization_evidence)
 values(p.organization_id,p.id,actor,card,version,connection,clock_timestamp()+interval '1 hour','Synthetic disposable owner authorization') returning id into pilot_grant;
 perform set_config('session_replication_role','origin',true);
 if private.moodboard_image_pilot_id(p.organization_id,actor,request)<>pilot_grant then raise exception 'Exact grant not matched';end if;
 if private.moodboard_image_pilot_id(p.organization_id,gen_random_uuid(),request) is not null then raise exception 'Wrong actor accepted';end if;
 if private.moodboard_image_pilot_id(p.organization_id,actor,request||'{"output_count":2}'::jsonb) is not null then raise exception 'Multiple images accepted';end if;
 if private.moodboard_image_pilot_id(p.organization_id,actor,request||'{"model_id":"kling-video/v3.0/std/text-to-video"}'::jsonb) is not null then raise exception 'Video accepted';end if;
 if private.moodboard_image_pilot_id(p.organization_id,actor,request||jsonb_build_object('creative_brief_version_id',gen_random_uuid())) is not null then raise exception 'Other brief accepted';end if;
 prepared:=public.prepare_design_media_request(p.organization_id,actor,request);request:=prepared->'request';
 -- Losing the current project ownership removes the exception immediately.
 update public.projects set owner_id=null where id=p.id;
 if private.moodboard_image_pilot_id(p.organization_id,actor,request) is not null then raise exception 'Former owner retained exception';end if;
 update public.projects set owner_id=actor where id=p.id;
 perform public.configure_design_media_reference_rate(p.organization_id,actor,'higgsfield','ideogram/v4.0',request->'settings',31000,'https://open.higgsfield.ai/models/ideogram/v4.0/playground',clock_timestamp(),clock_timestamp()+interval '1 hour');
 if jsonb_array_length(public.read_design_media_readiness(p.organization_id,actor,request)->'configurations')<>1 then raise exception 'First grant price rules changed'; end if;
 perform public.configure_design_media_reference_rate(p.organization_id,actor,'higgsfield','ideogram/v4.0',request->'settings',30000,'https://open.higgsfield.ai/models/ideogram/v4.0/playground',clock_timestamp(),clock_timestamp()+interval '1 hour');
 if jsonb_array_length(public.read_design_media_readiness(p.organization_id,actor,request)->'configurations')<>1 then raise exception 'Historical cost blocked scoped readiness';end if;
 if public.read_design_media_readiness(p.organization_id,actor,request||'{"settings":{"aspect_ratio":"1:1","rendering_speed":"DEFAULT"}}'::jsonb)->>'reason'<>'reconciliation' then raise exception 'Unrelated configuration bypassed history';end if;
 quote:=public.quote_design_media_request(p.organization_id,actor,request);
 acceptance:=jsonb_build_object('generate',true,'quote_id',quote->>'id','request_checksum',quote->>'request_checksum','total_max_charge_microusd',30000,'accept_estimated_price_risk',true);
 job:=public.claim_design_media_generation(p.organization_id,actor,op,(quote->>'id')::uuid,request,prepared->>'prompt',acceptance);
 again:=public.claim_design_media_generation(p.organization_id,actor,op,(quote->>'id')::uuid,request,prepared->>'prompt',acceptance);
 if job->>'must_not_submit'<>'false' or again->>'must_not_submit'<>'true' or job->>'id'<>again->>'id' then raise exception 'Replay dispatches duplicate';end if;
 begin
  perform public.claim_design_media_generation(p.organization_id,actor,gen_random_uuid(),(quote->>'id')::uuid,request,prepared->>'prompt',acceptance);
  raise exception 'Second operation accepted';
 exception when unique_violation then null;end;
 if (select count(*) from private.moodboard_image_pilot_uses where grant_id=pilot_grant)<>1 then raise exception 'Duplicate usage';end if;
 if not exists(select 1 from private.ai_execution_budget_reservations where design_media_job_id=old_job and status='uncertain' and actual_cost_microusd is null and outcome_evidence='Synthetic unresolved history') then raise exception 'Historical record changed';end if;
 perform public.record_design_media_generation(p.organization_id,actor,(job->>'id')::uuid,(job->>'claim_id')::uuid,'outcome_unknown',null);
 if not exists(select 1 from private.ai_execution_budget_reservations where design_media_job_id=(job->>'id')::uuid and status='uncertain' and actual_cost_microusd is null) then raise exception 'Unknown usage lost';end if;
 if public.read_design_media_readiness(p.organization_id,actor,request)->>'reason'<>'pilot_consumed' then raise exception 'Used pilot still offers new request';end if;
 if has_function_privilege('authenticated','public.authorize_moodboard_image_pilot(uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,text)','execute') then raise exception 'Unprivileged enrollment granted';end if;
 perform public.reconcile_design_media_budget(p.organization_id,(job->>'id')::uuid,actor,(job->>'claim_id')::uuid,31000,'Synthetic provider billing evidence for rollback test only');
 again:=public.reconcile_design_media_budget(p.organization_id,(job->>'id')::uuid,actor,(job->>'claim_id')::uuid,31000,'Synthetic provider billing evidence for rollback test only');
 if again->>'idempotent_replay'<>'true' then raise exception 'Later measured usage reconciliation replay failed';end if;

 -- Exercise the owner RPC with a second frozen version on the actual pilot identifiers
 -- in this rollback-only fixture. The initial grant and its use must be conserved.
 declare
  warm_id constant uuid := 'b7a97c49-f3b7-41b5-9094-51423946950e';
  deadline timestamptz := clock_timestamp()+interval '30 minutes';
  warm_grant uuid; warm_request jsonb; warm_quote jsonb; warm_job jsonb;
 begin
  perform set_config('session_replication_role','replica',true);
  insert into public.design_creative_brief_versions(id,organization_id,creative_brief_id,version_number,content,content_checksum,validation_snapshot,operation_key,created_by)
   select warm_id,organization_id,creative_brief_id,2,content||'{"title":"Synthetic courtyard"}'::jsonb,repeat('b',64),validation_snapshot,gen_random_uuid(),created_by
    from public.design_creative_brief_versions where id=version;
  update public.design_creative_briefs set current_version_id=warm_id,frozen_version_id=warm_id where id=brief;
  perform set_config('session_replication_role','origin',true);
  warm_grant:=public.authorize_moodboard_image_pilot(p.organization_id,p.id,actor,card,warm_id,connection,deadline,'Synthetic warm courtyard owner authorization');
  if warm_grant=pilot_grant or warm_grant is distinct from public.authorize_moodboard_image_pilot(p.organization_id,p.id,actor,card,warm_id,connection,deadline,'Synthetic warm courtyard owner authorization') then raise exception 'Repeat authorization did not reopen'; end if;
  warm_request:=request||jsonb_build_object('creative_brief_version_id',warm_id);
  if private.moodboard_image_pilot_id(p.organization_id,actor,warm_request) is not null then raise exception 'Warm landscape request accepted'; end if;
  warm_request:=jsonb_set(warm_request,'{settings,aspect_ratio}','"1:1"');
  prepared:=public.prepare_design_media_request(p.organization_id,actor,warm_request); warm_request:=prepared->'request';
  if private.moodboard_image_pilot_id(p.organization_id,actor,warm_request) is distinct from warm_grant or private.moodboard_image_pilot_id(p.organization_id,actor,request) is not null then raise exception 'Cross-version authorization'; end if;
  perform public.configure_design_media_reference_rate(p.organization_id,actor,'higgsfield','ideogram/v4.0',warm_request->'settings',31000,'https://open.higgsfield.ai/models/ideogram/v4.0/playground',clock_timestamp(),clock_timestamp()+interval '1 hour');
  if public.read_design_media_readiness(p.organization_id,actor,warm_request)->>'reason' is distinct from 'pricing' then raise exception 'Over-cap rate visible'; end if;
  perform public.configure_design_media_reference_rate(p.organization_id,actor,'higgsfield','ideogram/v4.0',warm_request->'settings',30000,'https://open.higgsfield.ai/models/ideogram/v4.0/playground',clock_timestamp(),clock_timestamp()+interval '1 hour');
  warm_quote:=public.quote_design_media_request(p.organization_id,actor,warm_request);
  acceptance:=jsonb_build_object('generate',true,'quote_id',warm_quote->>'id','request_checksum',warm_quote->>'request_checksum','total_max_charge_microusd',30000,'accept_estimated_price_risk',true);
  op:=gen_random_uuid();
  warm_job:=public.claim_design_media_generation(p.organization_id,actor,op,(warm_quote->>'id')::uuid,warm_request,prepared->>'prompt',acceptance);
  again:=public.claim_design_media_generation(p.organization_id,actor,op,(warm_quote->>'id')::uuid,warm_request,prepared->>'prompt',acceptance);
  if warm_job->>'must_not_submit'<>'false' or again->>'must_not_submit'<>'true' or warm_job->>'id'<>again->>'id' then raise exception 'Duplicate warm dispatch'; end if;
  if (select count(*) from private.moodboard_image_pilot_uses where grant_id in (pilot_grant,warm_grant))<>2 then raise exception 'Historical usage lost'; end if;
  if public.read_design_media_readiness(p.organization_id,actor,warm_request)->>'reason' is distinct from 'pilot_consumed' then raise exception 'Second warm dispatch offered'; end if;
 end;
 raise notice 'PASS scoped prior-cost exception, exact actor/version/image, single use, replay, preserved history and unknown usage';
end;$$;


