-- Synthetic rollback-only integration fixture. Run in a test Sphere organization
-- with one eligible designer, one restricted marketing manager and no writer.
begin;
do $context$
declare org uuid; manager uuid; owner_id uuid;
begin
 select id into strict org from public.organizations where slug='anka-sphere';
 select user_id into strict manager from private.active_team_managers where organization_id=org;
 select user_id into strict owner_id from public.organization_memberships where organization_id=org and status='active' and role='system_owner' limit 1;
 perform set_config('test.org',org::text,true);
 perform set_config('test.owner',owner_id::text,true);
 perform set_config('test.manager',manager::text,true);
 perform set_config('test.designer',(select user_id::text from public.organization_memberships where organization_id=org and department_id='design' and role='contributor' and status='active' limit 1),true);
end;$context$;
do $setup$
declare m uuid:=gen_random_uuid();e uuid:=gen_random_uuid();
begin
 perform set_config('test.second',m::text,true);
 perform set_config('test.writer',e::text,true);
 insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
 values(m,m::text||'@example.invalid','{"workspace_scope":"design","project_team":true,"marketing_manager":true}','{}',now(),now()),
 (e,e::text||'@example.invalid','{}','{}',now(),now());
 insert into public.organization_memberships(organization_id,user_id,member_kind,role,status,department_id)
 values(current_setting('test.org')::uuid,m,'team','contributor','active','marketing'),(current_setting('test.org')::uuid,e,'team','contributor','active','design');
 insert into private.marketing_manager_grants(organization_id,user_id,granted_by) values(current_setting('test.org')::uuid,m,current_setting('test.owner')::uuid);
end;$setup$;
set local role anka_design_only; select set_config('request.jwt.claims',jsonb_build_object('role','anka_design_only','sub',current_setting('test.manager'))::text,true); set local request.path='/rpc/marketing_manager_projects'; select public.hybrid_oauth_api_guard();
select set_config('test.project',public.marketing_manager_projects('create',gen_random_uuid(),null,jsonb_build_object('name','Routing test '||left(gen_random_uuid()::text,8)))->>'project_id',true);

do $init$
declare p uuid:=current_setting('test.project')::uuid; v jsonb; s jsonb; res jsonb; c uuid; a jsonb; q jsonb;
begin
 perform set_config('request.path','/rpc/sphere_production',true);
 perform public.hybrid_oauth_api_guard();
 v:='{"answers":{"name":"Example","offers":"Testing","audience":"Testers","goal":"Release","limits":"Test only"},"status":{"name":"Observed","offers":"Confirmed","audience":"Confirmed","goal":"Confirmed","limits":"Confirmed"},"summary":"Testing the manager discovery process","approver":"Manager","models":[],"tracks":["custom"],"foundation":{},"sources":{}}'::jsonb;
 perform public.sphere_production(p,'draft',jsonb_build_object('request',gen_random_uuid(),'revision',0,'draft',v));
 q:=jsonb_build_object('activate',true,'timezone','UTC','objectives','Verify shared work','services','["custom"]'::jsonb,'items',jsonb_build_array(
 jsonb_build_object('type','task','service','custom','title','Copy only','needs_design',false,'due',current_date+5),
 jsonb_build_object('type','task','service','custom','title','Creative graphic','needs_design',true,'due',current_date+6)));
 perform set_config('request.path','/rpc/sphere_plan',true);perform public.hybrid_oauth_api_guard();
 res:=public.sphere_plan(p,'apply',q,gen_random_uuid());
 perform set_config('test.card',res#>>'{items,0,id}',true);perform set_config('test.design',res#>>'{items,1,id}',true);
 perform set_config('request.path','/rpc/sphere_production',true);perform public.hybrid_oauth_api_guard();
 s:=public.sphere_production(p);
 perform public.sphere_production(p,'activate',jsonb_build_object('request',gen_random_uuid(),'revision',1,'stamp',s->'stamp','draft',v,'items','[]'::jsonb));
end;$init$;
set local request.path='/rpc/my_team_queue';
select public.hybrid_oauth_api_guard();
do $queue$ declare r jsonb; begin
 select x into strict r from jsonb_array_elements(public.my_team_queue())j,jsonb_array_elements(j->'cards')x where j->>'project_id'=current_setting('test.project') and x->>'id'=current_setting('test.card');
 if r->>'shared_manager' is distinct from 'true' or r->>'assignee' is not null then raise exception 'manager fallback missing';end if;
end;$queue$;
reset role;
set local role anka_design_only; select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.second'),'role','anka_design_only')::text,true);
set local request.path='/rpc/my_team_queue';
select public.hybrid_oauth_api_guard();
do $queue$ declare r jsonb; begin
 select x into strict r from jsonb_array_elements(public.my_team_queue())j,jsonb_array_elements(j->'cards')x where j->>'project_id'=current_setting('test.project') and x->>'id'=current_setting('test.card');
 if r->>'shared_manager' is distinct from 'true' or r->>'assignee' is not null then raise exception 'manager fallback missing';end if;
end;$queue$;
set local request.path='/rpc/project_role_work';
select public.hybrid_oauth_api_guard();
do $act$ declare p uuid:=current_setting('test.project')::uuid; c uuid;v uuid;a uuid;design boolean;w jsonb;
begin
 foreach c in array array[current_setting('test.card')::uuid,current_setting('test.design')::uuid] loop
   v:=gen_random_uuid();a:=gen_random_uuid();design:=c=current_setting('test.design')::uuid;
   perform public.project_role_work(p,'submit','project_task',c,v,null,jsonb_build_object('copy','Test brief','instructions','Use current guidance','needs_design',design));
   perform public.project_role_work(p,'approve_copy','project_task',c,a,v,'{}');
   perform public.project_role_work(p,'approve_copy','project_task',c,a,v,'{}');
   w:=public.project_role_work(p,'read','project_task',c);
   if design and (w->>'designer' is null or w->>'task' is null) then raise exception 'design handoff absent';end if;
   if not design and w->>'approved' is distinct from v::text then raise exception 'approval missing';end if;
 end loop;
end;$act$;
reset role;
set local role anka_design_only; select set_config('request.jwt.claims',jsonb_build_object('role','anka_design_only','sub',current_setting('test.manager'))::text,true); set local request.path='/rpc/my_team_queue'; select public.hybrid_oauth_api_guard();
do $result$ declare x jsonb;begin
 select z into strict x from jsonb_array_elements(public.my_team_queue())j,jsonb_array_elements(j->'cards')z where j->>'project_id'=current_setting('test.project') and z->>'id'=current_setting('test.card');
 if x->>'approved' is distinct from 'true' or x->>'shared_manager'='true' then raise exception 'not synchronized';end if;
 begin perform public.project_role_work(current_setting('test.project')::uuid,'approve_copy','project_task',current_setting('test.card')::uuid,gen_random_uuid(),(public.project_role_work(current_setting('test.project')::uuid,'read','project_task',current_setting('test.card')::uuid)->>'version')::uuid,'{}');raise exception 'double approval';exception when serialization_failure then null;end;
end;$result$;
reset role;
set local role anka_design_only; select set_config('request.jwt.claims',jsonb_build_object('role','anka_design_only','sub',current_setting('test.designer'))::text,true); set local request.path='/rpc/my_team_queue'; select public.hybrid_oauth_api_guard();
select 1/(count(*)=1)::int as single_designer_handoff from jsonb_array_elements(public.my_team_queue())j,jsonb_array_elements(j->'designs') d where j->>'project_id'=current_setting('test.project') and d->>'source_id'=current_setting('test.design');
rollback;
