-- Disposable combined Sphere fixture. Install the same N1 task assignment
-- guard as the planning suite before this test. Simulate a non-user cron call.
grant usage on schema private to service_role;
create or replace function auth.uid() returns uuid language sql as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
insert into public.departments(organization_id,id) values(md5('org')::uuid,'content') on conflict do nothing;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
set local role authenticated;
select public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',true);
reset role;
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $tests$
declare
 p uuid; req uuid:=gen_random_uuid(); writer uuid:=md5('both')::uuid; payload jsonb; result jsonb; id uuid;
 today date:=(clock_timestamp() at time zone 'UTC')::date;
begin
 p:=(public.marketing_manager_projects('create',gen_random_uuid(),null,'{"name":"Repeat QA"}')->>'project_id')::uuid;
 perform set_config('fixture.repeat_project',p::text,true);
 perform public.project_work_members(p,'both@example.test',array['content','marketing']);
 payload:=jsonb_build_object('activate',true,'timezone','UTC','objectives','Repeat tasks','services','["organic","custom"]'::jsonb,
 'items',jsonb_build_array(
   jsonb_build_object('type','task','service','custom','title','Prepare','due',today-7,'assignee',writer),
   jsonb_build_object('type','activity','service','organic','title','Post','due',today-6,'event_date',today-5,
     'campaign_id','forget','tracking_link','https://example.invalid/','depends_on',0)));
 result:=public.sphere_plan(p,'apply',payload,req);
 if jsonb_array_length(public.sphere_recurrence(p)->'schedules')<>0 then raise exception 'Implicit enrollment';end if;
 payload:=jsonb_build_object('cycles',2,'cadence','weekly','template',req,'first',today);
 req:=gen_random_uuid();
 begin perform public.sphere_recurrence(p,'enable',payload,req);raise exception 'Missing opt-in accepted';
   exception when raise_exception then if sqlerrm not like 'Confirm a limit%' then raise;end if;end;
 payload:=payload||'{"consent":true}';
 result:=public.sphere_recurrence(p,'enable',payload,req);
 id:=(result->>'id')::uuid;
 perform set_config('fixture.repeat_schedule',id::text,true);
 if public.sphere_recurrence(p,'enable',payload,req) is distinct from result then raise exception 'Duplicate command';end if;
 begin perform public.sphere_recurrence(p,'enable',payload||'{"cycles":3}',req);raise exception 'Changed replay accepted';
   exception when unique_violation then null;end;
 perform public.sphere_recurrence(p,'pause',jsonb_build_object('id',id,'revision',1),gen_random_uuid());
 if public.sphere_recurrence(p)#>>'{schedules,0,status}'<>'paused' then raise exception 'Pause lost';end if;
 perform set_config('fixture.uid',writer::text,true);
 begin perform public.sphere_recurrence(p);raise exception 'Writer gained access';exception when insufficient_privilege then null;end;
end;$tests$;
reset role;
select set_config('fixture.uid','',true);
set local role service_role;
do $$begin if private.sphere_recurrence_tick()<>0 then raise exception 'Paused run';end if;end;$$;
reset role;
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
set local role anka_design_only;
select public.sphere_recurrence(current_setting('fixture.repeat_project')::uuid,'resume',
  jsonb_build_object('id',current_setting('fixture.repeat_schedule'),'revision',2,'consent',true),gen_random_uuid());
reset role;
select set_config('fixture.uid','',true);
set local role service_role;
select private.sphere_recurrence_tick();
select private.sphere_recurrence_tick();
reset role;
do $$
declare p uuid:=current_setting('fixture.repeat_project')::uuid;r private.sphere_repeats;
begin
 select * into strict r from private.sphere_repeats where project_id=p;
 if r.status<>'active' or r.remaining<>1 or (select count(*) from public.tasks where project_id=p)<>4
    or (select count(*) from private.sphere_plan_receipts where project_id=p)<>2 then raise exception 'Generation failed %',r; end if;
 if not exists(select from private.sphere_plan_receipts where project_id=p and result?'schedule'
    and not (input#>'{items,1}' ?| array['tracking_link','campaign_id']) and input#>>'{items,1,event_date}'=(r.anchor+2)::text) then raise exception 'Wrong shifted dates or copied marketing metadata';end if;
 if (select count(*) from public.task_dependencies where project_id=p)<>2 then raise exception 'Missing dependencies';end if;
 if not exists(select from private.sphere_handoffs where project_id=p and recipient=md5('both')::uuid) then raise exception 'No assignment alert';end if;
 if has_function_privilege('anka_design_only','private.sphere_recurrence_tick()','execute') then raise exception 'Exposed ticker';end if;
 update private.sphere_repeats set next_day=r.anchor-1 where id=r.id;
end;$$;
set local role service_role;
select private.sphere_recurrence_tick();
reset role;
do $$begin
 if not exists(select from private.sphere_repeats where status='attention' and event like 'Missed start%') then raise exception 'Missing late alert'; end if;
 update private.sphere_repeats set next_day=anchor,status='active';
 update public.project_manager_bindings set status='revoked' where project_id=current_setting('fixture.repeat_project')::uuid;
end;$$;
set local role service_role;
select private.sphere_recurrence_tick();
reset role;
do $$begin
 if (select count(*) from public.tasks where project_id=current_setting('fixture.repeat_project')::uuid)<>4
   or not exists(select from private.sphere_repeats where status='attention' and event like 'Delegating manager access changed%') then raise exception 'Manager revocation ignored';end if;
end;$$;

-- Client project. Preserve the original page, carry the dependency and shift
-- calendar work into a fresh period without copying prior releases or approvals.
insert into public.agency_clients(id,organization_id,name,canonical_client_id)
 values(md5('agency')::uuid,md5('org')::uuid,'Repeat client',md5('client')::uuid);
insert into public.brands(id,organization_id,client_id,name,status)
 values(md5('brand')::uuid,md5('org')::uuid,md5('agency')::uuid,'Repeat brand','active');
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
set local role anka_design_only;
do $$
declare p uuid; req uuid:=gen_random_uuid(); today date:=(clock_timestamp() at time zone 'UTC')::date; plan jsonb;
begin
 p:=(public.marketing_manager_projects('create',gen_random_uuid(),null,jsonb_build_object('name','Repeat retainer','type','retainer',
   'client_id',md5('client')::uuid,'brand_id',md5('brand')::uuid))->>'project_id')::uuid;
 perform set_config('fixture.repeat_client',p::text,true);
 plan:=public.sphere_plan(p,'apply',jsonb_build_object('services','["website","organic"]'::jsonb,'activate',true,
    'objectives','Production','timezone','UTC','period_start',today-14,'period_end',today-1,'renewal','manual',
    'items',jsonb_build_array(
      jsonb_build_object('type','page','service','website','title','Page','slug','/offer/','due',today-13),
      jsonb_build_object('type','activity','service','organic','title','Client post','due',today-10,'event_date',today-9,'depends_on',0))),req);
 perform public.sphere_recurrence(p,'enable',jsonb_build_object('cycles',1,'first',today,'template',req,'consent',true),gen_random_uuid());
end;$$;
reset role;
select set_config('fixture.uid','',true);
set local role service_role;
select private.sphere_recurrence_tick();
select private.sphere_recurrence_tick();
reset role;
do $$
declare p uuid:=current_setting('fixture.repeat_client')::uuid; r private.sphere_repeats;
begin
 select * into strict r from private.sphere_repeats where project_id=p;
 if r.status<>'completed' or r.remaining<>0 or (select count(*) from private.sphere_plan_receipts where project_id=p)<>2
   or (select count(*) from private.website_manual_pages where project_id=p)<>1 then raise exception 'Retainer cycle failed %',r;end if;
 if not exists(select from private.sphere_plan_receipts a join private.sphere_plan_items i using(project_id,request_id)
    join private.marketing_activity_details d on d.project_id=i.project_id and d.record_id=i.source_id
    where a.project_id=p and a.period_start=r.anchor and a.period_end=r.anchor+13 and i.position=0 and i.depends_kind='page'
      and d.draft_deadline=r.anchor+4 and d.engagement_id is not null)
 then raise exception 'Calendar date or earlier page dependency lost';end if;
end;$$;
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
set local role anka_design_only;
do $$
declare p uuid:=current_setting('fixture.repeat_client')::uuid; job jsonb;
begin
  job:=public.sphere_recurrence(p)#>'{schedules,0}';
  perform public.sphere_recurrence(p,'renew',jsonb_build_object('id',job->'id','revision',job->'revision','cycles',3,'consent',true),gen_random_uuid());
  if public.sphere_recurrence(p)#>>'{schedules,0,remaining}'<>'3' then raise exception 'Renewal failed'; end if;
end;$$;
reset role;
