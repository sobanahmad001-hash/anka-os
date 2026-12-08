\set ON_ERROR_STOP on
begin;
set local session_replication_role=replica;
insert into auth.users(id) values('02000000-0000-4000-8000-000000000007');
insert into public.organizations(id,name,slug) values('8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','Calendar QA','qa-calendar');
insert into public.departments(id,organization_id,name) values('marketing','8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','Marketing');
insert into public.organization_memberships(organization_id,user_id,role,department_id) values('8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','02000000-0000-4000-8000-000000000007','system_owner','marketing');
insert into public.projects(id,organization_id,name,owner_id) values('02000000-0000-4000-8000-000000000002','8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','QA','02000000-0000-4000-8000-000000000007'),('02000000-0000-4000-8000-00000000000d','8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','Other QA','02000000-0000-4000-8000-000000000007');
insert into public.clients(id,organization_id,name) values('02000000-0000-4000-8000-000000000005','8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','QA client');
insert into public.brands(id,organization_id,client_id,name) values('02000000-0000-4000-8000-000000000005','8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','02000000-0000-4000-8000-000000000005','QA brand');
insert into public.engagements(id,organization_id,project_id,legacy_project_id,client_id,brand_id,name,created_by) values('02000000-0000-4000-8000-000000000003','8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','02000000-0000-4000-8000-000000000002','02000000-0000-4000-8000-000000000002','02000000-0000-4000-8000-000000000005','02000000-0000-4000-8000-000000000005','QA','02000000-0000-4000-8000-000000000007');
insert into public.service_catalog(id,organization_id,department_id,name,slug) values('02000000-0000-4000-8000-000000000005','8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','marketing','QA','qa_marketing');
insert into public.engagement_services(id,organization_id,engagement_id,service_id,status,activated_by) values('02000000-0000-4000-8000-000000000004','8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','02000000-0000-4000-8000-000000000003','02000000-0000-4000-8000-000000000005','active','02000000-0000-4000-8000-000000000007');
set local session_replication_role=origin;
grant execute on function public.marketing_activity_state(uuid,uuid,uuid) to service_role;
set local role service_role;
set local request.jwt.claim.sub='02000000-0000-4000-8000-000000000007';
do $$
declare org uuid:='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25';project uuid:='02000000-0000-4000-8000-000000000002';eng uuid:='02000000-0000-4000-8000-000000000003';request uuid:='02000000-0000-4000-8000-000000000009';first jsonb;again jsonb;rows jsonb;campaign jsonb;snapshot jsonb;activity jsonb;updated jsonb;
begin
 perform set_config('request.jwt.claim.sub','',true);
 campaign:=public.save_marketing_calendar_campaign(org,project,eng,gen_random_uuid(),'{"name":"Listing launch","starts_on":"2026-11-01","ends_on":"2026-11-30","status":"planned"}'::jsonb,'02000000-0000-4000-8000-000000000007')->'campaign';
 rows:=jsonb_build_array(jsonb_build_object('key','blog-one','title','November article','channel','content','platform','','publish_date','2026-11-03','draft_deadline','2026-11-01','campaign_id',campaign->>'id','record_kind','engagement_work_item','record_id','','expected_version',null,'expected_metadata_version',0),jsonb_build_object('key','social-one','title','November social post','channel','social','platform','Instagram','publish_date','2026-11-03','draft_deadline','2026-11-02','campaign_id',campaign->>'id','record_kind','engagement_work_item','record_id','','expected_version',null,'expected_metadata_version',0));
 first:=public.apply_marketing_activity_batch(org,project,eng,request,rows,'02000000-0000-4000-8000-000000000007');
 again:=public.apply_marketing_activity_batch(org,project,eng,request,rows,'02000000-0000-4000-8000-000000000007');
 if first<>again then raise exception 'Retry changed receipt';end if;
 perform set_config('request.jwt.claim.sub','02000000-0000-4000-8000-000000000007',true);
 snapshot:=public.marketing_activity_state(org,project,eng);
 if jsonb_array_length(snapshot->'activities')<>2 then raise exception 'Expected exactly two canonical cards';end if;
 if exists(select from jsonb_array_elements(snapshot->'activities')x where x->>'publish_date'<>'2026-11-03') then raise exception 'Same-day dates changed';end if;
 begin perform public.apply_marketing_activity_batch(org,project,eng,gen_random_uuid(),rows,'02000000-0000-4000-8000-000000000007');raise exception 'Reimport created duplicates';exception when serialization_failure then null;end;
 select x into activity from jsonb_array_elements(snapshot->'activities')x where x->>'key'='blog-one';
 update public.work_items set start_date='2026-11-02' where id=(activity->>'record_id')::uuid;
 select x into activity from jsonb_array_elements(public.marketing_activity_state(org,project,eng)->'activities')x where x->>'key'='blog-one';
 begin
  perform public.apply_marketing_activity_batch(org,project,eng,gen_random_uuid(),jsonb_build_array((rows->0)||jsonb_build_object('record_id',activity->>'record_id','expected_version',activity->'row_version','expected_metadata_version',activity->'metadata_version','publish_date','2026-11-01')),'02000000-0000-4000-8000-000000000007');
  raise exception 'Earlier publish date silently removed start date';
 exception when invalid_parameter_value then null;end;
 updated:=(rows->0)||jsonb_build_object('record_id',activity->>'record_id','expected_version',activity->'row_version','expected_metadata_version',activity->'metadata_version','publish_date','2026-12-03','title','Updated article');
 first:=public.apply_marketing_activity_batch(org,project,eng,gen_random_uuid(),jsonb_build_array(updated),'02000000-0000-4000-8000-000000000007');
 snapshot:=public.marketing_activity_state(org,project,eng);
 if not exists(select from jsonb_array_elements(snapshot->'activities')x where x->>'record_id'=activity->>'record_id' and x->>'title'='Updated article' and x->>'publish_date'='2026-12-03') then raise exception 'Canonical edit did not reopen';end if;
 if not exists(select from public.work_items where id=(activity->>'record_id')::uuid and start_date='2026-11-02') then raise exception 'Existing Work start date was changed';end if;
 begin perform public.apply_marketing_activity_batch(org,project,eng,gen_random_uuid(),jsonb_build_array(updated),'02000000-0000-4000-8000-000000000007');raise exception 'Stale edit accepted';exception when serialization_failure then null;end;
 begin perform public.marketing_activity_state(org,'02000000-0000-4000-8000-00000000000d',eng);raise exception 'Foreign project accepted';exception when insufficient_privilege then null;end;
 first:=public.save_marketing_calendar_campaign(org,project,eng,gen_random_uuid(),jsonb_build_object('id',campaign->>'id','name','Listing launch','starts_on','2026-11-01','ends_on','2026-11-30','status','completed','expected_updated_at',campaign->>'updated_at'),'02000000-0000-4000-8000-000000000007');
 snapshot:=public.marketing_activity_state(org,project,eng);
 if jsonb_array_length(snapshot->'activities')<>2 or snapshot->'campaigns'->0->>'closed_at' is null then raise exception 'Closing lost history or did not persist';end if;
 raise notice 'PASS two November 3 activities, exact retry, duplicate reimport denied, cross-month canonical edit, stale edit denied, cross-project denial, closed campaign retains outstanding work';
end;$$;
reset role;
do $$begin
 if (select count(*) from public.work_items where project_id='02000000-0000-4000-8000-000000000002')<>2 then raise exception 'Duplicate canonical cards';end if;
 if has_table_privilege('authenticated','private.marketing_activity_details','SELECT') or has_function_privilege('anon','public.apply_marketing_activity_batch(uuid,uuid,uuid,uuid,jsonb,uuid)','EXECUTE') or has_function_privilege('authenticated','public.apply_marketing_activity_batch(uuid,uuid,uuid,uuid,jsonb,uuid)','EXECUTE') then raise exception 'Private boundary exposed';end if;
end;$$;
set local session_replication_role=replica;
insert into public.tasks(id,organization_id,project_id,user_id,title,department_id,status) values('02000000-0000-4000-8000-00000000000b','8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','02000000-0000-4000-8000-000000000002','02000000-0000-4000-8000-000000000007','Legacy article','marketing','ready');
set local session_replication_role=origin;
set local role service_role;
do $$declare result jsonb;begin
 result:=public.apply_marketing_activity_batch('8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','02000000-0000-4000-8000-000000000002','02000000-0000-4000-8000-000000000003',gen_random_uuid(),'[{"record_kind":"project_task","record_id":"02000000-0000-4000-8000-00000000000b","key":"legacy-task","title":"Revised legacy article","channel":"content","platform":"","publish_date":"2026-11-03","draft_deadline":"","campaign_id":"","expected_version":1,"expected_metadata_version":0}]','02000000-0000-4000-8000-000000000007');
 if not exists(select from public.tasks where id='02000000-0000-4000-8000-00000000000b' and title='Revised legacy article' and due_date='2026-11-03') then raise exception 'Legacy task edit did not reopen';end if;
 raise notice 'PASS existing Project Task title/date updated on same canonical ID';
end;$$;
reset role;
update public.organization_memberships set role='contributor',department_id=null where organization_id='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25';
set local role authenticated;
do $$begin
 if (public.marketing_activity_state('8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','02000000-0000-4000-8000-000000000002','02000000-0000-4000-8000-000000000003')->>'can_write')::boolean then raise exception 'Read-only actor can write';end if;
 begin perform public.apply_marketing_activity_batch('8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','02000000-0000-4000-8000-000000000002','02000000-0000-4000-8000-000000000003',gen_random_uuid(),'[{}]','02000000-0000-4000-8000-000000000007');raise exception 'Read-only write accepted';exception when insufficient_privilege then null;end;
 raise notice 'PASS read-only actor can read but cannot mutate';
end;$$;
reset role;
update public.organization_memberships set status='revoked' where organization_id='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25';
set local role authenticated;
do $$begin
 begin perform public.marketing_activity_state('8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25','02000000-0000-4000-8000-000000000002','02000000-0000-4000-8000-000000000003');raise exception 'Revoked actor accepted';exception when insufficient_privilege then null;end;
 raise notice 'PASS revoked access denied';
end;$$;
rollback;
