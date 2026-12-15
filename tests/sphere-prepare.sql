-- Disposable combined release fixture. No HTTP calls, keys, accounts or paid APIs.
create schema net;
create table net.requests(id bigint generated always as identity, payload jsonb);
create function net.http_post(url text,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$
  insert into net.requests(payload) values(body) returning id
$$;
alter table public.integration_connections add column if not exists secret_name text;
create table public.ai_runs(
 id uuid default gen_random_uuid(), organization_id uuid,user_id uuid,capability text,status text,
 context_chat_conversation_id uuid,context_chat_message_id uuid,context_chat_model_configuration_id uuid,
 provider text,model text,input_text text,output_text text,context_manifest jsonb,
 latency_ms integer,input_tokens integer,output_tokens integer,estimated_cost_microusd bigint,human_decision text
);
create table private.ai_execution_step_budget_reservations(
 organization_id uuid,context_chat_message_id uuid unique,status text,actual_cost_microusd bigint,ai_run_id uuid
);
create function public.reserve_context_chat_budget(uuid,uuid,uuid,uuid,uuid,bigint) returns jsonb language plpgsql as $$
begin
 insert into private.ai_execution_step_budget_reservations values($1,$3,'reserved',null,null);
 return '{"status":"reserved"}';
end;$$;
create function public.claim_context_chat_dispatch(uuid,uuid,uuid,uuid,text) returns jsonb language sql as $$
 select jsonb_build_object('claim_id',gen_random_uuid(),'status','claimed','model_configuration_id',md5('model')::uuid,'must_not_submit',false)
$$;
create function public.reconcile_context_chat_budget(uuid,uuid,text,bigint,uuid,text) returns jsonb language plpgsql as $$
begin
 update private.ai_execution_step_budget_reservations set status=$3,actual_cost_microusd=$4,ai_run_id=$5
 where organization_id=$1 and context_chat_message_id=$2;
 if not found then raise invalid_parameter_value;end if;
 return jsonb_build_object('status',$3);
end;$$;
-- LAB FIXTURE END
-- Simulate the pilot as active internal work, with no external customer.
update public.projects set engagement_type='internal',client_id=null where id=md5('Joined')::uuid;
delete from public.engagements where project_id=md5('Joined')::uuid;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
select public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',true);
insert into public.project_manager_bindings(organization_id,user_id,project_id)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('Joined')::uuid);
insert into public.integration_connections(id,organization_id,status,provider,secret_name)
 values(md5('connector')::uuid,md5('org')::uuid,'verified','openai','ANKA_OPENAI_TEST');
insert into public.context_chat_organization_models values(md5('model')::uuid,'gpt-6-luna',md5('connector')::uuid,md5('org')::uuid,null);
do $$
declare p uuid:=md5('Joined')::uuid; owner_id uuid:=md5('mm_owner')::uuid; w uuid:=md5('both')::uuid; m uuid:=md5('mm_manager')::uuid;
 org uuid:=md5('org')::uuid; v uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); scope uuid:=gen_random_uuid();
 id1 uuid:=gen_random_uuid(); id2 uuid:=gen_random_uuid(); attach uuid; current_job private.sphere_prep_jobs;
 setup jsonb:=jsonb_build_object('brand',v,'cap',10000,'days',1,'model',md5('model')::uuid); result jsonb;
 ref text:='aaaaaaaaaaaaaaaaaaaa'; req jsonb; token uuid; idx integer:=0;
begin
 if private.sphere_prepare_tick(ref)<>0 then raise exception 'Baseline unexpected';end if;
 if has_function_privilege('anka_design_only','public.sphere_prep_worker(uuid,uuid,text,jsonb)','execute')
   or has_function_privilege('authenticated','private.sphere_prepare_tick(text)','execute') then raise exception 'Unexpected execution access'; end if;
 begin perform public.sphere_prepare(p,'enable',setup);raise exception 'Missing brand';
 exception when raise_exception then if sqlerrm='Missing brand' then raise;end if;end;
 insert into private.work_content_versions(id,project_id,document_id,version,title,body,author)
 values(v,p,v,1,'Guidelines','Only company A',w);
 insert into private.project_work_briefs(project_id,source_kind,source_id,version_id,detail,ready,approved_version,approved_by)
 values(p,'guideline_general',p,v,'{}',true,v,m)
 on conflict(project_id,source_kind,source_id) do update set version_id=v,approved_version=v,ready=true,approved_by=m;
 perform set_config('fixture.uid',m::text,true);
 perform set_config('fixture.role','anka_design_only',true);
 begin perform public.sphere_prepare(p,'enable',setup);raise exception 'Manager self granted';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',owner_id::text,true);
 perform set_config('fixture.role','authenticated',true);
 if private.sphere_prep_probe(ref)<>1 or private.sphere_prep_probe(ref)<>0 then raise exception 'Bad probe count';end if;
 select payload into req from net.requests;
 if req-array['job','token','check']<>'{}'::jsonb or req->>'check'<>'true' then raise exception 'Probe exposed data';end if;
 begin perform public.sphere_prep_check((req->>'job')::uuid,(req->>'token')::uuid,'open');raise exception 'Unauthorized probe';exception when insufficient_privilege then null;end;
 perform set_config('fixture.role','service_role',true);
 begin perform public.sphere_prep_check((req->>'job')::uuid,gen_random_uuid(),'open');raise exception 'Probe token ignored';exception when insufficient_privilege then null;end;
 if public.sphere_prep_check((req->>'job')::uuid,(req->>'token')::uuid,'open')->>'status' is distinct from 'check' then raise exception 'No probe opening';end if;
 perform public.sphere_prep_check((req->>'job')::uuid,(req->>'token')::uuid,'finish','{"status":"configured"}');
 begin perform public.sphere_prep_check((req->>'job')::uuid,(req->>'token')::uuid,'open');raise exception 'Replay';exception when insufficient_privilege then null;end;
 delete from net.requests;
 perform set_config('fixture.role','authenticated',true);
 result:=public.sphere_prepare(p,'enable',setup||'{"single_draft":true}'::jsonb);
 if result#>>'{policy,single_draft}' is distinct from 'true' or
   result->'readiness'->'checks'->(md5('model')::uuid::text)->>'status' is distinct from 'configured'
   or result#>>'{readiness,manager}' is distinct from 'true' then raise exception 'Missing readiness %',result;end if;
 insert into public.project_service_scopes(id,organization_id,project_id,service_id,status) values(scope,org,p,gen_random_uuid(),'active');
 insert into private.sphere_plan_receipts(request_id,project_id,actor,input,result) values(r,p,m,'{"objectives":"First draft"}','{}');
 perform set_config('fixture.uid',m::text,true);
 perform set_config('fixture.role','anka_design_only',true);
 foreach attach in array array[id1,id2] loop
  idx:=idx+1;
  insert into public.tasks(id,project_id,organization_id,title,status,assigned_to,department_id)
  values(attach,p,org,'Assignment '||idx,'ready',w,'content');
  insert into private.sphere_plan_items(project_id,source_kind,source_id,item_type,request_id,position,service_scope_id,brief,needs_design,review_owner)
  values(p,'project_task',attach,'task',r,idx,scope,'Test brief',true,m);
  perform public.set_team_work_plan(p,'project_task',attach,w,current_date,'normal',0);
 end loop;
 update auth.users set raw_app_meta_data='{}' where id=m;
 if private.sphere_prepare_tick(ref)<>0 then raise exception 'Revoked manager generated work';end if;
 update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=m;
 if private.sphere_prepare_tick(ref)<>1 or private.sphere_prepare_tick(ref)<>0 then
  raise exception 'Unexpected scheduler activity %',public.sphere_prepare(p);end if;
 if exists(select from net.requests where payload-array['job','token']<>'{}'::jsonb) then raise exception 'Network leaked context';end if;
 select * into strict current_job from private.sphere_prep_jobs where source_id=id1;
 token:=current_job.token;
 begin perform public.sphere_prep_worker(current_job.id,token,'open');raise exception 'Manager accessed worker';exception when insufficient_privilege then null;end;
 perform set_config('fixture.role','service_role',true);
 begin perform public.sphere_prep_worker(current_job.id,gen_random_uuid(),'open');raise exception 'Wrong challenge';exception when insufficient_privilege then null;end;
 result:=public.sphere_prep_worker(current_job.id,token,'open');
 if result->>'prompt' not like '%Only company A%' or result->>'prompt' not like '%Test brief%' then raise exception 'Missing sources';end if;
 req:=jsonb_build_object('model','gpt-6-luna','maximum',10001,'hash',encode(sha256(convert_to(result->>'prompt','UTF8')),'hex'));
 if public.sphere_prep_worker(current_job.id,token,'claim',req)->>'status' is distinct from 'blocked' then raise exception 'Over cap';end if;
 perform set_config('fixture.uid',owner_id::text,true);
 perform set_config('fixture.role','authenticated',true);
 perform public.sphere_prepare(p,'retry',jsonb_build_object('id',current_job.id));
 if private.sphere_prepare_tick(ref)<>1 then raise exception 'Preflight did not repeat';end if;
 select * into strict current_job from private.sphere_prep_jobs where source_id=id1;
 token:=current_job.token;
 perform set_config('fixture.role','service_role',true);
 req:=req||'{"maximum":9000}'::jsonb;
 result:=public.sphere_prep_worker(current_job.id,token,'claim',req);
 if result->>'status' is distinct from 'claimed' then raise exception 'No claim % %',result,(select reason from private.sphere_prep_jobs where source_id=id1);end if;
 if public.sphere_prep_worker(current_job.id,token,'claim',req)->>'status' is distinct from 'closed' then raise exception 'Duplicate dispatch';end if;
 result:=public.sphere_prep_worker(current_job.id,token,'finish',jsonb_build_object(
  'cost',2100,'text','{"copy":"New copy","instructions":"Design","gaps":"Check claims"}','response_id','fake','model','gpt-6-luna'));
 if result->>'status' is distinct from 'saved' then raise exception 'Missing draft % %',result,(select reason from private.sphere_prep_jobs where source_id=id1);end if;
 if not exists(select from private.project_work_briefs b join private.work_content_versions c on c.id=b.version_id
   where b.project_id=p and b.source_id=id1 and c.body='New copy' and not b.ready and b.approved_version is null)
  or not exists(select from private.sphere_prep_jobs where source_id=id1 and cost=2100 and checks ? 'Missing CTA')
  then raise exception 'Unapproved draft or flags missing';end if;
 if private.sphere_prepare_tick(ref)<>0 or exists(select from private.sphere_prep_jobs where source_id=id2)
   then raise exception 'Trial ran twice';end if;
 perform set_config('fixture.role','authenticated',true);
 if public.sphere_prepare(p)->>'trial_used' is distinct from 'true' then raise exception 'Trial receipt missing';end if;
 -- Continue the original multi-draft regression on this disposable fixture.
 update private.sphere_prep_policy set single_draft=false where project_id=p;
 perform set_config('fixture.role','service_role',true);
 if private.sphere_prepare_tick(ref)<>1 then raise exception 'Missing next assignment';end if;
 select * into strict current_job from private.sphere_prep_jobs where source_id=id2;
 token:=current_job.token;
 req:=req||jsonb_build_object('maximum',7900,'hash',encode(sha256(convert_to(current_job.context_data::text,'UTF8')),'hex'));
 if public.sphere_prep_worker(current_job.id,token,'claim',req)->>'status' is distinct from 'claimed' then raise exception 'No second claim';end if;
 perform public.sphere_prep_worker(current_job.id,token,'unknown');
 if private.sphere_prepare_tick(ref)<>0 or not exists(select from private.sphere_prep_jobs where source_id=id2 and state='unknown')
  then raise exception 'Uncertain result retried';end if;
 perform set_config('fixture.role','authenticated',true);
 if public.sphere_prepare(p)->>'spent' is distinct from '10000' then raise exception 'Uncertain hold lost';end if;
end;$$;
